package api

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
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

func isSecureRequest(r *http.Request) bool {
	return r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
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
	redirectURI := strings.TrimSpace(s.cfg.OAuthRedirectURI)
	if issuer == "" || clientID == "" {
		return nil, "", fmt.Errorf("OAUTH_ISSUER and OAUTH_CLIENT_ID must be configured in System Settings or environment variables")
	}
	if redirectURI == "" {
		scheme := "http"
		if isSecureRequest(r) {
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

func (s *Server) createOAuthAuthorizeURL(w http.ResponseWriter, r *http.Request) (string, error) {
	s.mu.Lock()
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
	authURL, err := s.createOAuthAuthorizeURL(w, r)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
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
	authURL, err := s.createOAuthAuthorizeURL(w, r)
	if err != nil {
		renderOAuthCallbackHTML(w, http.StatusInternalServerError, "error", err.Error(), "/")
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
		renderOAuthCallbackHTML(w, http.StatusBadRequest, "error", msg, "/")
		return
	}
	if cfgErr != nil {
		renderOAuthCallbackHTML(w, http.StatusInternalServerError, "error", cfgErr.Error(), "/")
		return
	}

	accessToken, err := client.ExchangeCode(r.Context(), code, entry.CodeVerifier)
	if err != nil {
		renderOAuthCallbackHTML(w, http.StatusInternalServerError, "error", "Token exchange failed: "+err.Error(), "/")
		return
	}
	userInfo, err := client.FetchUserInfo(r.Context(), accessToken)
	if err != nil {
		renderOAuthCallbackHTML(w, http.StatusInternalServerError, "error", "Failed to retrieve OIDC userinfo: "+err.Error(), "/")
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
					renderOAuthCallbackHTML(w, http.StatusForbidden, "error", "Your linked local account is locked by administrator.", "/")
					return
				}
				u.LastLoginAt = now
				u.OIDCProvider = provider
				_ = s.saveStateLocked()
				token := s.createSessionLocked(u.ID)
				s.mu.Unlock()

				clearPendingBindCookie(w, r)
				setSessionCookie(w, r, token)
				renderOAuthCallbackHTML(w, http.StatusOK, "success", "", entry.ReturnTo)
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
	renderOAuthCallbackHTML(w, http.StatusOK, "pending_bind", "", entry.ReturnTo)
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

func renderOAuthCallbackHTML(w http.ResponseWriter, status int, outcome, errMsg, returnTo string) {
	payload := map[string]string{}
	statusText := "Authentication completed."
	switch outcome {
	case "success":
		payload["type"] = "OAUTH_AUTH_SUCCESS"
		statusText = "Sign-in succeeded. This window will close automatically."
	case "pending_bind":
		payload["type"] = "OAUTH_PENDING_BIND"
		statusText = "Account verification succeeded. Returning to complete account linking..."
	default:
		payload["type"] = "OAUTH_AUTH_ERROR"
		if errMsg == "" {
			errMsg = "Authentication failed"
		}
		payload["error"] = errMsg
		statusText = "Authentication failed. You can close this window and try again."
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
  <head><meta charset="utf-8" /><title>OAuth Callback</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#0f172a;background:#f8fafc;">
    <script>
      (function () {
        var msg = %s;
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = %s;
        }
      })();
    </script>
    <p>%s</p>
  </body>
</html>`, safeJSON, safeHref, statusText)
}
