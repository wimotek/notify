package api

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/acme/notify/internal/oidc"
	"golang.org/x/crypto/bcrypt"
)

const (
	oauthStateCookieName  = "oauth_state_nonce"
	pendingBindCookieName = "oauth_pending_bind"
)

func setNoStoreHeaders(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate, private")
	w.Header().Set("Pragma", "no-cache")
}

func normalizeRedirectURI(raw string) string {
	return strings.TrimRight(strings.TrimSpace(raw), "/")
}

func isMaskedSecretPlaceholder(raw string) bool {
	if raw == "" {
		return false
	}
	for _, r := range raw {
		if r != '•' && r != '*' {
			return false
		}
	}
	return true
}

func isSecureRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	if strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https") {
		return true
	}
	if strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Ssl")), "on") {
		return true
	}
	if strings.Contains(strings.ToLower(r.Header.Get("CF-Visitor")), `"https"`) {
		return true
	}
	if strings.Contains(strings.ToLower(r.Header.Get("Forwarded")), "proto=https") {
		return true
	}
	return false
}

func sanitizeReturnTo(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || !strings.HasPrefix(trimmed, "/") || strings.HasPrefix(trimmed, "//") || strings.Contains(trimmed, "\\") {
		return "/"
	}
	return trimmed
}

func (s *Server) buildOIDCClientLocked(r *http.Request) (*oidc.Client, string, error) {
	issuer := strings.TrimRight(strings.TrimSpace(s.cfg.OAuthIssuer), "/")
	clientID := strings.TrimSpace(s.cfg.OAuthClientID)
	redirectURI := normalizeRedirectURI(s.cfg.OAuthRedirectURI)
	if issuer == "" || clientID == "" {
		return nil, "", fmt.Errorf("OAUTH_ISSUER and OAUTH_CLIENT_ID must be configured in System Settings or environment variables")
	}
	if redirectURI == "" {
		scheme := "http"
		if isSecureRequest(r) || strings.HasPrefix(strings.ToLower(strings.TrimSpace(s.cfg.IssuerURL)), "https://") {
			scheme = "https"
		}
		if r.Host != "" {
			redirectURI = fmt.Sprintf("%s://%s/auth/callback", scheme, r.Host)
		} else {
			redirectURI = strings.TrimRight(s.cfg.IssuerURL, "/") + "/auth/callback"
		}
	}
	client := oidc.NewClient(oidc.Config{
		Issuer:                   issuer,
		ClientID:                 clientID,
		ClientSecret:             s.cfg.OAuthClientSecret,
		RedirectURI:              redirectURI,
		AllowNewUserRegistration: s.cfg.AllowNewUserReg,
	})
	return client, redirectURI, nil
}

func (s *Server) createOAuthAuthorizeURL(w http.ResponseWriter, r *http.Request, isTest bool) (string, error) {
	s.mu.Lock()
	if !isTest && !s.oauthEnabledLocked() {
		s.mu.Unlock()
		return "", fmt.Errorf("wimotek/OAuth 尚未在后台完成 Link 连通性测试并正式启用。")
	}
	client, _, err := s.buildOIDCClientLocked(r)
	if err != nil {
		s.mu.Unlock()
		return "", err
	}
	now := time.Now()
	for k, v := range s.oauthStates {
		if now.After(v.ExpiresAt) {
			delete(s.oauthStates, k)
		}
	}
	verifier, challenge, pkceErr := oidc.GeneratePKCE()
	if pkceErr != nil {
		s.mu.Unlock()
		return "", pkceErr
	}
	state := randomHex(32)
	nonce := randomHex(32)
	returnTo := sanitizeReturnTo(r.URL.Query().Get("returnTo"))
	s.oauthStates[state] = pendingOAuthState{
		NonceHash:    hashToken(nonce),
		CodeVerifier: verifier,
		ReturnTo:     returnTo,
		IsTest:       isTest,
		ExpiresAt:    now.Add(10 * time.Minute),
	}
	s.mu.Unlock()

	http.SetCookie(w, &http.Cookie{
		Name:     oauthStateCookieName,
		Value:    nonce,
		Path:     "/auth/callback",
		HttpOnly: true,
		Secure:   isSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   600,
	})

	prompt := strings.TrimSpace(r.URL.Query().Get("prompt"))
	maxAge := strings.TrimSpace(r.URL.Query().Get("max_age"))
	return client.BuildAuthorizeURLWithOptions(r.Context(), state, challenge, prompt, maxAge)
}

func (s *Server) handleAuthURL(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	isTest := r.URL.Query().Get("mode") == "test"
	if isTest {
		user, _, ok := s.authenticateRequest(r, false)
		if !ok || !isAdminUser(user) {
			writeError(w, http.StatusForbidden, "Administrator privileges required for OAuth popup test")
			return
		}
	}
	authURL, err := s.createOAuthAuthorizeURL(w, r, isTest)
	if err != nil {
		status := http.StatusBadRequest
		if isTest {
			status = http.StatusInternalServerError
		}
		writeError(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"url": authURL})
}

func (s *Server) handleOIDCLoginRedirect(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	authURL, err := s.createOAuthAuthorizeURL(w, r, false)
	if err != nil {
		renderOAuthCallbackHTML(w, http.StatusForbidden, "error", err.Error(), "/", nil)
		return
	}
	http.Redirect(w, r, authURL, http.StatusFound)
}

func (s *Server) handleOIDCCallback(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	errParam := strings.TrimSpace(r.URL.Query().Get("error"))
	errDesc := strings.TrimSpace(r.URL.Query().Get("error_description"))
	code := strings.TrimSpace(r.URL.Query().Get("code"))
	state := strings.TrimSpace(r.URL.Query().Get("state"))

	nonceVal := ""
	if c, err := r.Cookie(oauthStateCookieName); err == nil {
		nonceVal = c.Value
	}
	http.SetCookie(w, &http.Cookie{
		Name:     oauthStateCookieName,
		Value:    "",
		Path:     "/auth/callback",
		HttpOnly: true,
		Secure:   isSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})

	s.mu.Lock()
	entry, exists := s.oauthStates[state]
	if exists {
		delete(s.oauthStates, state)
	}
	client, _, cfgErr := s.buildOIDCClientLocked(r)
	s.mu.Unlock()

	validNonce := false
	if exists && nonceVal != "" && time.Now().Before(entry.ExpiresAt) {
		actual := hashToken(nonceVal)
		if subtle.ConstantTimeCompare([]byte(entry.NonceHash), []byte(actual)) == 1 {
			validNonce = true
		}
	}

	if errParam != "" || code == "" || !validNonce || entry.CodeVerifier == "" {
		msg := errDesc
		if msg == "" {
			msg = errParam
		}
		if msg == "" {
			msg = "Invalid or expired OAuth state"
		}
		renderOAuthCallbackHTML(w, http.StatusBadRequest, "error", msg, "/", nil)
		return
	}
	if cfgErr != nil {
		renderOAuthCallbackHTML(w, http.StatusInternalServerError, "error", cfgErr.Error(), "/", nil)
		return
	}

	accessToken, err := client.ExchangeCode(r.Context(), code, entry.CodeVerifier)
	if err != nil {
		if entry.IsTest {
			s.mu.Lock()
			s.cfg.OAuthVerified = false
			s.cfg.OAuthEnabled = false
			s.cfg.OAuthLastTestResult = &OAuthTestResult{
				Ok:       false,
				TestedAt: time.Now().UTC().Format(time.RFC3339),
				Mode:     "popup_auth",
				Checks: []OAuthTestCheck{
					{Name: "token_exchange", Ok: false, Detail: err.Error()},
				},
				Error: "Token exchange failed: " + err.Error(),
			}
			_ = s.saveConfigLocked()
			s.mu.Unlock()
		}
		renderOAuthCallbackHTML(w, http.StatusInternalServerError, "error", "Token exchange failed: "+err.Error(), "/", nil)
		return
	}
	userInfo, err := client.FetchUserInfo(r.Context(), accessToken)
	if err != nil {
		if entry.IsTest {
			s.mu.Lock()
			s.cfg.OAuthVerified = false
			s.cfg.OAuthEnabled = false
			s.cfg.OAuthLastTestResult = &OAuthTestResult{
				Ok:       false,
				TestedAt: time.Now().UTC().Format(time.RFC3339),
				Mode:     "popup_auth",
				Checks: []OAuthTestCheck{
					{Name: "token_exchange", Ok: true, Detail: "Authorization code exchanged successfully"},
					{Name: "userinfo", Ok: false, Detail: err.Error()},
				},
				Error: "Failed to retrieve OIDC userinfo: " + err.Error(),
			}
			_ = s.saveConfigLocked()
			s.mu.Unlock()
		}
		renderOAuthCallbackHTML(w, http.StatusInternalServerError, "error", "Failed to retrieve OIDC userinfo: "+err.Error(), "/", nil)
		return
	}

	if entry.IsTest {
		email := strings.TrimSpace(userInfo.Email)
		name := strings.TrimSpace(userInfo.Name)
		if name == "" {
			name = strings.TrimSpace(userInfo.PreferredUsername)
		}
		if name == "" {
			name = email
		}
		s.mu.Lock()
		s.cfg.OAuthVerified = true
		s.cfg.OAuthLastTestResult = &OAuthTestResult{
			Ok:       true,
			TestedAt: time.Now().UTC().Format(time.RFC3339),
			Mode:     "popup_auth",
			Checks: []OAuthTestCheck{
				{Name: "token_exchange", Ok: true, Detail: "Authorization code exchanged successfully"},
				{Name: "userinfo", Ok: true, Detail: "Verified identity: " + email},
			},
		}
		_ = s.saveConfigLocked()
		s.mu.Unlock()
		renderOAuthCallbackHTML(w, http.StatusOK, "test_success", "", entry.ReturnTo, map[string]string{
			"email": email,
			"name":  name,
			"sub":   userInfo.Sub,
		})
		return
	}

	provider := "wimotek"
	now := time.Now().UTC().Format(time.RFC3339)

	s.mu.Lock()
	for i := range s.state.Users {
		u := &s.state.Users[i]
		for _, oid := range u.OAuthIdentities {
			if oid.Provider == provider && oid.ProviderSub == userInfo.Sub {
				if u.Status != "active" {
					s.mu.Unlock()
					renderOAuthCallbackHTML(w, http.StatusForbidden, "error", "Your linked local account is locked by administrator.", "/", nil)
					return
				}
				u.LastLoginAt = now
				u.OIDCProvider = provider
				_ = s.saveStateLocked()
				token := s.createSessionLocked(u.ID)
				s.mu.Unlock()

				clearPendingBindCookie(w, r)
				setSessionCookie(w, r, token)
				renderOAuthCallbackHTML(w, http.StatusOK, "success", "", entry.ReturnTo, nil)
				return
			}
		}
	}

	// First-time OIDC user: store verified profile in single-use server-side pending cache (10 min TTL)
	nowTime := time.Now()
	for k, v := range s.pendingBinds {
		if nowTime.After(v.ExpiresAt) {
			delete(s.pendingBinds, k)
		}
	}
	email := strings.TrimSpace(userInfo.Email)
	if email == "" {
		email = userInfo.Sub + "@wimotek.local"
	}
	name := strings.TrimSpace(userInfo.Name)
	if name == "" {
		name = strings.TrimSpace(userInfo.PreferredUsername)
	}
	if name == "" {
		name = email
	}
	pendingID := randomHex(32)
	s.pendingBinds[pendingID] = pendingOAuthBind{
		Provider:    provider,
		ProviderSub: userInfo.Sub,
		Email:       email,
		Name:        name,
		ExpiresAt:   nowTime.Add(10 * time.Minute),
	}
	s.mu.Unlock()

	http.SetCookie(w, &http.Cookie{
		Name:     pendingBindCookieName,
		Value:    pendingID,
		Path:     "/",
		HttpOnly: true,
		Secure:   isSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   600,
	})
	renderOAuthCallbackHTML(w, http.StatusOK, "pending_bind", "", entry.ReturnTo, nil)
}

func clearPendingBindCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     pendingBindCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   isSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func (s *Server) getPendingBindFromRequestLocked(r *http.Request) (string, pendingOAuthBind, bool) {
	c, err := r.Cookie(pendingBindCookieName)
	if err != nil || c.Value == "" {
		return "", pendingOAuthBind{}, false
	}
	entry, ok := s.pendingBinds[c.Value]
	if !ok {
		return "", pendingOAuthBind{}, false
	}
	if time.Now().After(entry.ExpiresAt) {
		delete(s.pendingBinds, c.Value)
		return "", pendingOAuthBind{}, false
	}
	return c.Value, entry, true
}

func (s *Server) handleOAuthBind(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	ident := strings.TrimSpace(req.Username)
	if ident == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "Local username/email and password are required to link account")
		return
	}

	s.mu.Lock()
	pendingID, pending, ok := s.getPendingBindFromRequestLocked(r)
	if !ok {
		s.mu.Unlock()
		writeError(w, http.StatusBadRequest, "Pending OIDC verification expired. Please sign in with Unified SSO again.")
		return
	}

	// Enforce unique (provider, provider_sub)
	for _, u := range s.state.Users {
		for _, oid := range u.OAuthIdentities {
			if oid.Provider == pending.Provider && oid.ProviderSub == pending.ProviderSub {
				s.mu.Unlock()
				writeError(w, http.StatusConflict, "This Unified SSO identity is already linked to another account")
				return
			}
		}
	}

	now := time.Now().UTC().Format(time.RFC3339)
	for i := range s.state.Users {
		u := &s.state.Users[i]
		if !strings.EqualFold(u.Username, ident) && !strings.EqualFold(u.Email, ident) {
			continue
		}
		if u.Status != "active" {
			s.mu.Unlock()
			writeError(w, http.StatusForbidden, "Local account is locked")
			return
		}
		if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(req.Password)); err != nil {
			s.mu.Unlock()
			writeError(w, http.StatusUnauthorized, "Invalid local username or password")
			return
		}
		u.OAuthIdentities = append(u.OAuthIdentities, OAuthIdentity{
			ID:          "oid_" + randomHex(6),
			UserID:      u.ID,
			Provider:    pending.Provider,
			ProviderSub: pending.ProviderSub,
			Email:       pending.Email,
			LinkedAt:    now,
		})
		u.OIDCProvider = pending.Provider
		u.LastLoginAt = now
		delete(s.pendingBinds, pendingID)
		_ = s.saveStateLocked()
		token := s.createSessionLocked(u.ID)
		userDTO := s.userDTOLocked(*u)
		sysDTO := s.systemDTOLocked()
		s.mu.Unlock()

		clearPendingBindCookie(w, r)
		setSessionCookie(w, r, token)
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":     true,
			"token":  token,
			"user":   userDTO,
			"system": sysDTO,
		})
		return
	}
	s.mu.Unlock()
	writeError(w, http.StatusUnauthorized, "Invalid local username or password")
}

func (s *Server) handleOAuthRegister(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		DisplayName string `json:"displayName"`
		Username    string `json:"username"`
	}
	_ = decodeJSON(r, &req)

	s.mu.Lock()
	if !s.cfg.AllowNewUserReg {
		s.mu.Unlock()
		writeError(w, http.StatusForbidden, "registration_disabled")
		return
	}
	pendingID, pending, ok := s.getPendingBindFromRequestLocked(r)
	if !ok {
		s.mu.Unlock()
		writeError(w, http.StatusBadRequest, "Pending OIDC verification expired. Please sign in with Unified SSO again.")
		return
	}

	// Enforce unique (provider, provider_sub) and duplicate email -> 409 Conflict
	for _, u := range s.state.Users {
		for _, oid := range u.OAuthIdentities {
			if oid.Provider == pending.Provider && oid.ProviderSub == pending.ProviderSub {
				s.mu.Unlock()
				writeError(w, http.StatusConflict, "This Unified SSO identity is already linked to an account")
				return
			}
		}
		if strings.EqualFold(u.Email, pending.Email) {
			s.mu.Unlock()
			writeError(w, http.StatusConflict, "An account with this email already exists. Please use Bind Existing Account instead.")
			return
		}
	}

	baseUsername := strings.TrimSpace(req.Username)
	if baseUsername == "" {
		parts := strings.Split(pending.Email, "@")
		baseUsername = parts[0]
	}
	baseUsername = strings.ToLower(strings.ReplaceAll(baseUsername, " ", "_"))
	if len(baseUsername) < 3 {
		baseUsername = "user_" + randomHex(3)
	}
	username := baseUsername
	for suffix := 1; suffix < 50; suffix++ {
		taken := false
		for _, u := range s.state.Users {
			if strings.EqualFold(u.Username, username) {
				taken = true
				break
			}
		}
		if !taken {
			break
		}
		username = fmt.Sprintf("%s_%d", baseUsername, suffix)
	}

	displayName := strings.TrimSpace(req.DisplayName)
	if displayName == "" {
		displayName = pending.Name
	}

	groupID := ""
	for _, g := range s.state.Groups {
		if g.ID == "grp_starter" || strings.EqualFold(g.Slug, "starter") {
			groupID = g.ID
			break
		}
	}
	if groupID == "" && len(s.state.Groups) > 0 {
		groupID = s.state.Groups[len(s.state.Groups)-1].ID
	}

	now := time.Now().UTC().Format(time.RFC3339)
	_, apiPrefix, apiMasked, apiHash := generateAPIKey()
	_, sendPrefix, sendMasked, sendHash := generateSendKey()
	_, whkPrefix, whkMasked, whkHash := generateWebhookToken()
	_, smtpPrefix, smtpMasked, smtpHash := generateSMTPPassword()

	userID := "usr_" + randomHex(6)
	newUser := StoredUser{
		ID:                    userID,
		Username:              username,
		Email:                 pending.Email,
		DisplayName:           displayName,
		PasswordHash:          "",
		Role:                  "member", // Always non-admin role for self-registration
		GroupID:               groupID,
		PreferredChannels:     []string{},
		RoutingRules:          []NotificationRoutingRule{},
		AllowSystemSMTPPool:   false,
		PersonalSMTPStrategy:  "failover",
		APIKeyPrefix:          apiPrefix,
		APIKeyMasked:          apiMasked,
		APIKeyHash:            apiHash,
		APIKeyCreatedAt:       now,
		SendKeyPrefix:         sendPrefix,
		SendKeyMasked:         sendMasked,
		SendKeyHash:           sendHash,
		SendKeyCreatedAt:      now,
		WebhookTokenPrefix:    whkPrefix,
		WebhookTokenMasked:    whkMasked,
		WebhookTokenHash:      whkHash,
		WebhookTokenCreatedAt: now,
		SMTPUsername:          username,
		SMTPPasswordPrefix:    smtpPrefix,
		SMTPPasswordMasked:    smtpMasked,
		SMTPPasswordHash:      smtpHash,
		SMTPPasswordCreatedAt: now,
		Status:                "active",
		OIDCProvider:          pending.Provider,
		HasLocalPassword:      false,
		OAuthIdentities: []OAuthIdentity{
			{
				ID:          "oid_" + randomHex(6),
				UserID:      userID,
				Provider:    pending.Provider,
				ProviderSub: pending.ProviderSub,
				Email:       pending.Email,
				LinkedAt:    now,
			},
		},
		LastLoginAt: now,
		CreatedAt:   now,
	}

	s.state.Users = append(s.state.Users, newUser)
	delete(s.pendingBinds, pendingID)
	_ = s.saveStateLocked()
	token := s.createSessionLocked(newUser.ID)
	userDTO := s.userDTOLocked(newUser)
	sysDTO := s.systemDTOLocked()
	s.mu.Unlock()

	clearPendingBindCookie(w, r)
	setSessionCookie(w, r, token)
	writeJSON(w, http.StatusCreated, map[string]any{
		"ok":     true,
		"token":  token,
		"user":   userDTO,
		"system": sysDTO,
	})
}

func (s *Server) handleOAuthCancelPending(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if c, err := r.Cookie(pendingBindCookieName); err == nil && c.Value != "" {
		s.mu.Lock()
		delete(s.pendingBinds, c.Value)
		s.mu.Unlock()
	}
	clearPendingBindCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) resolveSLOLogoutURL(r *http.Request) string {
	s.mu.RLock()
	client, redirectURI, err := s.buildOIDCClientLocked(r)
	s.mu.RUnlock()
	if err != nil {
		return ""
	}
	postLogout := "/"
	if u, pErr := url.Parse(redirectURI); pErr == nil && u.Scheme != "" && u.Host != "" {
		postLogout = fmt.Sprintf("%s://%s/", u.Scheme, u.Host)
	}
	sloURL, err := client.BuildLogoutURL(r.Context(), postLogout)
	if err != nil || sloURL == postLogout {
		return ""
	}
	return sloURL
}

func (s *Server) handleOIDCLogoutRedirect(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	token := extractToken(r)
	if token != "" {
		s.mu.Lock()
		delete(s.sessions, token)
		s.mu.Unlock()
	}
	clearSessionCookie(w, r)
	clearPendingBindCookie(w, r)

	sloURL := s.resolveSLOLogoutURL(r)
	if sloURL != "" {
		http.Redirect(w, r, sloURL, http.StatusFound)
		return
	}
	http.Redirect(w, r, "/", http.StatusFound)
}

func (s *Server) applyOAuthPatchLocked(oauthPatch *oauthConfigPatch) bool {
	if oauthPatch == nil {
		return false
	}
	changed := false
	if oauthPatch.Issuer != nil {
		next := strings.TrimRight(strings.TrimSpace(*oauthPatch.Issuer), "/")
		if next != strings.TrimRight(strings.TrimSpace(s.cfg.OAuthIssuer), "/") {
			changed = true
		}
		s.cfg.OAuthIssuer = next
	}
	if oauthPatch.ClientID != nil {
		next := strings.TrimSpace(*oauthPatch.ClientID)
		if next != strings.TrimSpace(s.cfg.OAuthClientID) {
			changed = true
		}
		s.cfg.OAuthClientID = next
	}
	if oauthPatch.ClientSecret != nil {
		next := strings.TrimSpace(*oauthPatch.ClientSecret)
		if next != "" && !isMaskedSecretPlaceholder(next) {
			if next != s.cfg.OAuthClientSecret {
				changed = true
			}
			s.cfg.OAuthClientSecret = next
		}
	}
	if oauthPatch.RedirectURI != nil {
		next := normalizeRedirectURI(*oauthPatch.RedirectURI)
		if next != normalizeRedirectURI(s.cfg.OAuthRedirectURI) {
			changed = true
		}
		s.cfg.OAuthRedirectURI = next
	}
	if oauthPatch.AllowNewUserRegistration != nil {
		s.cfg.AllowNewUserReg = *oauthPatch.AllowNewUserRegistration
	}
	if changed {
		s.cfg.OAuthVerified = false
		s.cfg.OAuthEnabled = false
		s.cfg.OAuthLastTestResult = nil
	}
	return changed
}

type oauthConfigPatch struct {
	Issuer                   *string `json:"issuer"`
	ClientID                 *string `json:"clientId"`
	ClientSecret             *string `json:"clientSecret"`
	RedirectURI              *string `json:"redirectUri"`
	AllowNewUserRegistration *bool   `json:"allowNewUserRegistration"`
}

func (s *Server) handleSystemOAuthTest(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if !isAdminUser(user) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
		return
	}
	var req struct {
		OAuth *oauthConfigPatch `json:"oauth"`
	}
	_ = decodeJSON(r, &req)

	s.mu.Lock()
	if req.OAuth != nil {
		s.applyOAuthPatchLocked(req.OAuth)
		_ = s.saveConfigLocked()
	}
	issuer := strings.TrimRight(strings.TrimSpace(s.cfg.OAuthIssuer), "/")
	clientID := strings.TrimSpace(s.cfg.OAuthClientID)
	hasSecret := strings.TrimSpace(s.cfg.OAuthClientSecret) != ""
	redirectURI := strings.TrimSpace(s.cfg.OAuthRedirectURI)
	client, effectiveRedirect, cfgErr := s.buildOIDCClientLocked(r)
	if redirectURI == "" {
		redirectURI = effectiveRedirect
	}
	s.mu.Unlock()

	started := time.Now()
	testedAt := started.UTC().Format(time.RFC3339)
	checks := make([]OAuthTestCheck, 0, 5)
	result := OAuthTestResult{
		Ok:       false,
		TestedAt: testedAt,
		Mode:     "link_probe",
		Checks:   checks,
	}

	if cfgErr != nil || issuer == "" || clientID == "" {
		msg := "请先完整填写 OAUTH_ISSUER 与 OAUTH_CLIENT_ID"
		if cfgErr != nil {
			msg = cfgErr.Error()
		}
		result.Checks = append(result.Checks, OAuthTestCheck{Name: "config", Ok: false, Detail: msg})
		result.Error = msg
	} else {
		result.Checks = append(result.Checks, OAuthTestCheck{Name: "config", Ok: true, Detail: fmt.Sprintf("Client ID: %s · Redirect URI: %s", clientID, redirectURI)})
		if hasSecret {
			result.Checks = append(result.Checks, OAuthTestCheck{Name: "client_secret", Ok: true, Detail: "Client secret configured on server"})
		} else {
			result.Checks = append(result.Checks, OAuthTestCheck{Name: "client_secret", Ok: true, Detail: "Public PKCE mode (no client secret configured)"})
		}

		doc, dErr := client.Discover(r.Context())
		if dErr != nil {
			result.Checks = append(result.Checks, OAuthTestCheck{Name: "oidc_discovery", Ok: false, Detail: dErr.Error()})
			result.Error = "OIDC Discovery failed: " + dErr.Error()
		} else {
			result.IssuerResolved = doc.Issuer
			result.AuthorizationEndpoint = doc.AuthorizationEndpoint
			result.TokenEndpoint = doc.TokenEndpoint
			result.UserinfoEndpoint = doc.UserInfoEndpoint
			result.JWKSURI = doc.JWKSURI
			result.Checks = append(result.Checks, OAuthTestCheck{Name: "oidc_discovery", Ok: true, Detail: "Discovered endpoints from " + doc.Issuer})

			endpointsOK := doc.AuthorizationEndpoint != "" && doc.TokenEndpoint != "" && doc.UserInfoEndpoint != ""
			if endpointsOK {
				result.Checks = append(result.Checks, OAuthTestCheck{Name: "required_endpoints", Ok: true, Detail: "authorization / token / userinfo endpoints present"})
			} else {
				result.Checks = append(result.Checks, OAuthTestCheck{Name: "required_endpoints", Ok: false, Detail: "Missing required OIDC endpoints"})
				result.Error = "Discovery document missing required OIDC endpoints"
			}

			jwksOK := true
			if doc.JWKSURI != "" {
				httpClient := &http.Client{Timeout: 6 * time.Second}
				jReq, jReqErr := http.NewRequestWithContext(r.Context(), http.MethodGet, doc.JWKSURI, nil)
				if jReqErr != nil {
					jwksOK = false
					result.Checks = append(result.Checks, OAuthTestCheck{Name: "jwks", Ok: false, Detail: jReqErr.Error()})
					result.Error = "JWKS request error: " + jReqErr.Error()
				} else if jResp, jErr := httpClient.Do(jReq); jErr != nil {
					jwksOK = false
					result.Checks = append(result.Checks, OAuthTestCheck{Name: "jwks", Ok: false, Detail: jErr.Error()})
					result.Error = "JWKS endpoint unreachable: " + jErr.Error()
				} else {
					_ = jResp.Body.Close()
					if jResp.StatusCode >= 200 && jResp.StatusCode < 300 {
						result.Checks = append(result.Checks, OAuthTestCheck{Name: "jwks", Ok: true, Detail: fmt.Sprintf("JWKS reachable (HTTP %d)", jResp.StatusCode)})
					} else {
						jwksOK = false
						result.Checks = append(result.Checks, OAuthTestCheck{Name: "jwks", Ok: false, Detail: fmt.Sprintf("JWKS returned HTTP %d", jResp.StatusCode)})
						result.Error = fmt.Sprintf("JWKS returned HTTP %d", jResp.StatusCode)
					}
				}
			}

			probeOK := false
			if endpointsOK && jwksOK {
				_, challenge, pkceErr := oidc.GeneratePKCE()
				if pkceErr != nil {
					result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: false, Detail: pkceErr.Error()})
					result.Error = pkceErr.Error()
				} else {
					q := url.Values{}
					q.Set("client_id", clientID)
					q.Set("redirect_uri", redirectURI)
					q.Set("response_type", "code")
					q.Set("scope", "openid profile email")
					q.Set("state", "probe_"+randomHex(12))
					q.Set("code_challenge", challenge)
					q.Set("code_challenge_method", "S256")
					probeURL := doc.AuthorizationEndpoint + "?" + q.Encode()
					noRedirectClient := &http.Client{
						Timeout: 8 * time.Second,
						CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
							return http.ErrUseLastResponse
						},
					}
					pReq, pReqErr := http.NewRequestWithContext(r.Context(), http.MethodGet, probeURL, nil)
					if pReqErr != nil {
						result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: false, Detail: pReqErr.Error()})
						result.Error = pReqErr.Error()
					} else if pResp, pErr := noRedirectClient.Do(pReq); pErr != nil {
						result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: false, Detail: pErr.Error()})
						result.Error = "Authorization probe failed: " + pErr.Error()
					} else {
						rawBody, _ := io.ReadAll(io.LimitReader(pResp.Body, 4096))
						_ = pResp.Body.Close()
						switch {
						case pResp.StatusCode >= 300 && pResp.StatusCode < 400:
							loc := pResp.Header.Get("Location")
							locErr := ""
							if loc != "" {
								if parsedLoc, parseErr := url.Parse(loc); parseErr == nil {
									if ep := parsedLoc.Query().Get("error"); ep != "" {
										if ed := parsedLoc.Query().Get("error_description"); ed != "" {
											locErr = ep + ": " + ed
										} else {
											locErr = ep
										}
									}
								}
							}
							if locErr != "" {
								result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: false, Detail: "Provider rejected client_id/redirect_uri (" + locErr + ")"})
								result.Error = locErr
							} else {
								probeOK = true
								result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: true, Detail: fmt.Sprintf("HTTP %d — Provider accepted client_id & redirect_uri", pResp.StatusCode)})
							}
						case pResp.StatusCode >= 200 && pResp.StatusCode < 300:
							ct := strings.ToLower(pResp.Header.Get("Content-Type"))
							if strings.Contains(ct, "application/json") {
								var ep struct {
									Error            string `json:"error"`
									ErrorDescription string `json:"error_description"`
								}
								if json.Unmarshal(rawBody, &ep) == nil && ep.Error != "" {
									msg := ep.Error
									if ep.ErrorDescription != "" {
										msg += ": " + ep.ErrorDescription
									}
									result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: false, Detail: msg})
									result.Error = msg
								} else {
									probeOK = true
									result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: true, Detail: fmt.Sprintf("HTTP %d — Authorization endpoint accepted parameters", pResp.StatusCode)})
								}
							} else {
								probeOK = true
								result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: true, Detail: fmt.Sprintf("HTTP %d — Provider login page served cleanly", pResp.StatusCode)})
							}
						default:
							detail := fmt.Sprintf("HTTP %d", pResp.StatusCode)
							var ep struct {
								Error            string `json:"error"`
								ErrorDescription string `json:"error_description"`
								Message          string `json:"message"`
							}
							if json.Unmarshal(rawBody, &ep) == nil && (ep.ErrorDescription != "" || ep.Message != "" || ep.Error != "") {
								reason := ep.ErrorDescription
								if reason == "" {
									reason = ep.Message
								}
								if reason == "" {
									reason = ep.Error
								}
								detail = fmt.Sprintf("HTTP %d — %s", pResp.StatusCode, reason)
							}
							if strings.Contains(strings.ToLower(detail), "invalid client_id or redirect_uri") {
								detail += fmt.Sprintf(" — 请在 %s 应用 (%s) 回调白名单中精确添加 %s", issuer, clientID, redirectURI)
							}
							result.Checks = append(result.Checks, OAuthTestCheck{Name: "Authorization Link Probe", Ok: false, Detail: detail})
							result.Error = detail
						}
					}
				}
			}

			if endpointsOK && jwksOK && probeOK {
				result.Ok = true
			}
		}
	}
	result.LatencyMs = time.Since(started).Milliseconds()

	s.mu.Lock()
	resultCopy := result
	s.cfg.OAuthVerified = result.Ok
	if !result.Ok {
		s.cfg.OAuthEnabled = false
	}
	s.cfg.OAuthLastTestResult = &resultCopy
	_ = s.saveConfigLocked()
	sysDTO := s.systemDTOLocked()
	s.mu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     result.Ok,
		"result": result,
		"system": sysDTO,
	})
}

func (s *Server) handleSystemOAuthEnable(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if !isAdminUser(user) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
		return
	}
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	s.mu.Lock()
	if req.Enabled {
		if strings.TrimSpace(s.cfg.OAuthIssuer) == "" || strings.TrimSpace(s.cfg.OAuthClientID) == "" {
			s.mu.Unlock()
			writeError(w, http.StatusBadRequest, "请先完整填写 OAuth 配置")
			return
		}
		if !s.cfg.OAuthVerified {
			s.mu.Unlock()
			writeError(w, http.StatusConflict, "必须先通过 Link 连通性测试后才能正式启用 wimotek/OAuth 统一登录")
			return
		}
	}
	s.cfg.OAuthEnabled = req.Enabled
	_ = s.saveConfigLocked()
	sysDTO := s.systemDTOLocked()
	s.mu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"system": sysDTO,
	})
}

func renderOAuthCallbackHTML(w http.ResponseWriter, status int, outcome, errMsg, returnTo string, testProfile map[string]string) {
	payload := map[string]any{}
	statusText := "Authentication completed."
	switch outcome {
	case "success":
		payload["type"] = "OAUTH_AUTH_SUCCESS"
		statusText = "认证成功，正在返回控制台..."
	case "pending_bind":
		payload["type"] = "OAUTH_PENDING_BIND"
		statusText = "身份验证成功，正在返回完成账号绑定..."
	case "test_success":
		payload["type"] = "OAUTH_TEST_SUCCESS"
		if testProfile != nil {
			payload["profile"] = testProfile
		} else {
			payload["profile"] = nil
		}
		statusText = "wimotek/OAuth 弹窗授权测试成功！窗口将自动关闭。"
	default:
		payload["type"] = "OAUTH_AUTH_ERROR"
		if errMsg == "" {
			errMsg = "Authentication failed"
		}
		payload["error"] = errMsg
		statusText = "认证失败，您可以关闭此窗口后重试。"
	}

	rawJSON, _ := json.Marshal(payload)
	safeJSON := strings.ReplaceAll(string(rawJSON), "<", "\\u003c")
	hrefJSON, _ := json.Marshal(sanitizeReturnTo(returnTo))
	safeHref := strings.ReplaceAll(string(hrefJSON), "<", "\\u003c")

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	setNoStoreHeaders(w)
	w.WriteHeader(status)
	_, _ = fmt.Fprintf(w, `<!doctype html>
<html>
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>wimotek/OAuth Callback</title></head>
  <body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#0f172a;background:#f8fafc;">
    <div style="max-width:360px;text-align:center;padding:24px;border-radius:12px;background:#ffffff;border:1px solid #e2e8f0;box-shadow:0 4px 12px rgba(15,23,42,0.06);">
      <p style="margin:0;font-size:14px;line-height:1.5;">%s</p>
    </div>
    <script>
      (function () {
        var msg = %s;
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(msg, window.location.origin);
          setTimeout(function () { window.close(); }, 350);
        } else {
          window.location.href = %s;
        }
      })();
    </script>
  </body>
</html>`, statusText, safeJSON, safeHref)
}
