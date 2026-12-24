package oidc

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Config holds strictly the 4 standard OIDC / wimotek/OAuth parameters plus the registration toggle.
type Config struct {
	Issuer                   string
	ClientID                 string
	ClientSecret             string
	RedirectURI              string
	AllowNewUserRegistration bool
}

type DiscoveryDocument struct {
	Issuer                string `json:"issuer"`
	AuthorizationEndpoint string `json:"authorization_endpoint"`
	TokenEndpoint         string `json:"token_endpoint"`
	UserInfoEndpoint      string `json:"userinfo_endpoint"`
	JWKSURI               string `json:"jwks_uri"`
	EndSessionEndpoint    string `json:"end_session_endpoint"`
}

type UserInfo struct {
	Sub               string `json:"sub"`
	Email             string `json:"email"`
	Name              string `json:"name"`
	PreferredUsername string `json:"preferred_username"`
}

type Client struct {
	cfg        Config
	httpClient *http.Client
	mu         sync.RWMutex
	cachedDoc  *DiscoveryDocument
	cachedExp  time.Time
}

func NewClient(cfg Config) *Client {
	cfg.Issuer = strings.TrimRight(strings.TrimSpace(cfg.Issuer), "/")
	return &Client{
		cfg:        cfg,
		httpClient: &http.Client{Timeout: 10 * time.Second},
	}
}

func GeneratePKCE() (verifier string, challenge string, err error) {
	buf := make([]byte, 32)
	if _, err = rand.Read(buf); err != nil {
		return "", "", err
	}
	verifier = base64.RawURLEncoding.EncodeToString(buf)
	sum := sha256.Sum256([]byte(verifier))
	challenge = base64.RawURLEncoding.EncodeToString(sum[:])
	return verifier, challenge, nil
}

func (c *Client) Discover(ctx context.Context) (*DiscoveryDocument, error) {
	c.mu.RLock()
	if c.cachedDoc != nil && time.Now().Before(c.cachedExp) {
		doc := *c.cachedDoc
		c.mu.RUnlock()
		return &doc, nil
	}
	c.mu.RUnlock()

	if c.cfg.Issuer == "" {
		return nil, errors.New("OAUTH_ISSUER is not configured")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.cfg.Issuer+"/.well-known/openid-configuration", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("oidc discovery returned HTTP %d", resp.StatusCode)
	}

	var doc DiscoveryDocument
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		return nil, err
	}
	if doc.AuthorizationEndpoint == "" || doc.TokenEndpoint == "" || doc.UserInfoEndpoint == "" {
		return nil, errors.New("oidc discovery document missing required endpoints")
	}

	c.mu.Lock()
	c.cachedDoc = &doc
	c.cachedExp = time.Now().Add(15 * time.Minute)
	c.mu.Unlock()
	return &doc, nil
}

func (c *Client) BuildAuthorizeURL(ctx context.Context, state, codeChallenge, prompt string) (string, error) {
	return c.BuildAuthorizeURLWithOptions(ctx, state, codeChallenge, prompt, "")
}

func (c *Client) BuildAuthorizeURLWithOptions(ctx context.Context, state, codeChallenge, prompt, maxAge string) (string, error) {
	doc, err := c.Discover(ctx)
	if err != nil {
		return "", err
	}
	q := url.Values{}
	q.Set("client_id", c.cfg.ClientID)
	q.Set("redirect_uri", c.cfg.RedirectURI)
	q.Set("response_type", "code")
	q.Set("scope", "openid profile email")
	q.Set("state", state)
	q.Set("code_challenge", codeChallenge)
	q.Set("code_challenge_method", "S256")
	if prompt == "login" || prompt == "consent" || prompt == "select_account" {
		q.Set("prompt", prompt)
	}
	if maxAge == "0" {
		q.Set("max_age", "0")
	}
	return doc.AuthorizationEndpoint + "?" + q.Encode(), nil
}

func (c *Client) ExchangeCode(ctx context.Context, code, codeVerifier string) (string, error) {
	doc, err := c.Discover(ctx)
	if err != nil {
		return "", err
	}
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("client_id", c.cfg.ClientID)
	form.Set("code", code)
	form.Set("redirect_uri", c.cfg.RedirectURI)
	form.Set("code_verifier", codeVerifier)
	if c.cfg.ClientSecret != "" {
		form.Set("client_secret", c.cfg.ClientSecret)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, doc.TokenEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	bodyBuf := make([]byte, 4096)
	n, _ := resp.Body.Read(bodyBuf)
	rawBody := strings.TrimSpace(string(bodyBuf[:n]))

	var payload struct {
		AccessToken      string `json:"access_token"`
		Error            string `json:"error"`
		ErrorDescription string `json:"error_description"`
	}
	_ = json.Unmarshal([]byte(rawBody), &payload)
	if resp.StatusCode != http.StatusOK || payload.AccessToken == "" {
		reason := payload.ErrorDescription
		if reason == "" {
			reason = payload.Error
		}
		if reason == "" && rawBody != "" {
			if len(rawBody) > 160 {
				reason = rawBody[:160]
			} else {
				reason = rawBody
			}
		}
		return "", fmt.Errorf("token exchange failed (HTTP %d): %s", resp.StatusCode, reason)
	}
	return payload.AccessToken, nil
}

func (c *Client) FetchUserInfo(ctx context.Context, accessToken string) (*UserInfo, error) {
	doc, err := c.Discover(ctx)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, doc.UserInfoEndpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("userinfo returned HTTP %d", resp.StatusCode)
	}
	var info UserInfo
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return nil, err
	}
	if info.Sub == "" {
		return nil, errors.New("userinfo missing sub claim")
	}
	return &info, nil
}

func (c *Client) BuildLogoutURL(ctx context.Context, postLogoutRedirectURI string) (string, error) {
	doc, err := c.Discover(ctx)
	if err != nil || doc.EndSessionEndpoint == "" {
		return postLogoutRedirectURI, nil
	}
	q := url.Values{}
	q.Set("post_logout_redirect_uri", postLogoutRedirectURI)
	return doc.EndSessionEndpoint + "?" + q.Encode(), nil
}
