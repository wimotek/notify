package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/acme/notify/internal/channel"
	smtppool "github.com/acme/notify/internal/smtp"
)

func (s *Server) ensureUserCredentialsLocked(u *StoredUser) bool {
	changed := false
	now := time.Now().UTC().Format(time.RFC3339)
	if u.SendKeyHash == "" {
		_, prefix, masked, hash := generateSendKey()
		u.SendKeyPrefix = prefix
		u.SendKeyMasked = masked
		u.SendKeyHash = hash
		u.SendKeyCreatedAt = now
		changed = true
	}
	if u.WebhookTokenHash == "" {
		_, prefix, masked, hash := generateWebhookToken()
		u.WebhookTokenPrefix = prefix
		u.WebhookTokenMasked = masked
		u.WebhookTokenHash = hash
		u.WebhookTokenCreatedAt = now
		changed = true
	}
	if u.RoutingRules == nil {
		u.RoutingRules = []NotificationRoutingRule{}
	}
	if u.SMTPUsername == "" {
		u.SMTPUsername = u.Username
		changed = true
	}
	if u.SMTPPasswordHash == "" {
		_, prefix, masked, hash := generateSMTPPassword()
		u.SMTPPasswordPrefix = prefix
		u.SMTPPasswordMasked = masked
		u.SMTPPasswordHash = hash
		u.SMTPPasswordCreatedAt = now
		changed = true
	}
	return changed
}

func (s *Server) ensureVAPIDLocked() {
	changed := false
	if s.cfg.VAPIDSubject == "" || s.cfg.VAPIDSubject == "mailto:admin@notify.local" {
		if strings.HasPrefix(s.cfg.IssuerURL, "https://") {
			s.cfg.VAPIDSubject = s.cfg.IssuerURL
			changed = true
		} else if s.cfg.VAPIDSubject == "" {
			s.cfg.VAPIDSubject = "mailto:admin@notify.local"
			changed = true
		}
	}
	if s.cfg.VAPIDPublicKey == "" || s.cfg.VAPIDPrivateKey == "" {
		pub, priv := generateVAPIDKeyPair()
		if pub != "" && priv != "" {
			s.cfg.VAPIDPublicKey = pub
			s.cfg.VAPIDPrivateKey = priv
			changed = true
		}
	}
	if changed {
		_ = s.saveConfigLocked()
	}
}

func (s *Server) hasEnabledSMTPLocked() bool {
	for _, rel := range s.state.Relays {
		if rel.OwnerUserID == "" && rel.Enabled {
			return true
		}
	}
	return false
}

func (s *Server) hasEnabledSMTPForUserLocked(user StoredUser) bool {
	allowSys := canUseSystemSMTPLocked(user)
	for _, rel := range s.state.Relays {
		if !rel.Enabled {
			continue
		}
		if rel.OwnerUserID == user.ID {
			return true
		}
		if allowSys && rel.OwnerUserID == "" {
			return true
		}
	}
	return false
}

func (s *Server) ensureWebPushChannelLocked() StoredChannel {
	for _, ch := range s.state.Channels {
		if ch.OwnerUserID == "" && ch.Type == "webpush" {
			return ch
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	wp := StoredChannel{
		ID:      "ch_webpush_builtin",
		Name:    "Web Push (浏览器 / PWA)",
		Type:    "webpush",
		Enabled: true,
		Config: map[string]string{
			"protocol": "RFC 8291 / VAPID",
			"swPath":   "/sw.js",
		},
		CreatedAt: now,
	}
	s.state.Channels = append(s.state.Channels, wp)
	_ = s.saveStateLocked()
	return wp
}

func (s *Server) handlePublicOverview(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	s.mu.RLock()
	activeChannels := 0
	for _, c := range s.state.Channels {
		if c.OwnerUserID == "" && c.Enabled {
			activeChannels++
		}
	}
	healthyRelays := 0
	totalRelays := 0
	for _, rel := range s.state.Relays {
		if rel.OwnerUserID != "" {
			continue
		}
		totalRelays++
		if rel.Enabled && rel.Status == "healthy" {
			healthyRelays++
		}
	}
	groups := make([]map[string]any, 0, len(s.state.Groups))
	for _, g := range s.state.Groups {
		allowed := g.AllowedChannels
		if allowed == nil {
			allowed = []string{}
		}
		groups = append(groups, map[string]any{
			"id":              g.ID,
			"name":            g.Name,
			"description":     g.Description,
			"dailyQuota":      g.DailyQuota,
			"monthlyQuota":    g.MonthlyQuota,
			"rateLimitPerMin": g.RateLimitPerMin,
			"allowedChannels": allowed,
		})
	}
	inbound := s.cfg.SMTPInbound
	siteTitle := strings.TrimSpace(s.cfg.SiteTitle)
	if siteTitle == "" {
		siteTitle = "notify"
	}
	siteSubtitle := strings.TrimSpace(s.cfg.SiteSubtitle)
	s.mu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"platformName":          siteTitle,
		"siteTitle":             siteTitle,
		"siteSubtitle":          siteSubtitle,
		"activeChannelCount":    activeChannels,
		"supportedChannelCount": 10,
		"healthyRelayCount":     healthyRelays,
		"totalRelayCount":       totalRelays,
		"smtpInbound": map[string]any{
			"enabled":           inbound.Enabled,
			"host":              inbound.ListenHost,
			"starttlsPort":      inbound.StartTLSPort,
			"smtpsPort":         inbound.SMTPSPort,
			"senderRewriteMode": inbound.SenderRewriteMode,
		},
		"groups": groups,
	})
}

func (s *Server) buildUserPortalLocked(user StoredUser) map[string]any {
	s.ensureVAPIDLocked()
	s.ensureWebPushChannelLocked()
	var group UserGroup
	for _, g := range s.state.Groups {
		if g.ID == user.GroupID {
			group = g
			break
		}
	}
	if group.ID == "" && len(s.state.Groups) > 0 {
		group = s.state.Groups[0]
	}
	if group.AllowedChannels == nil {
		group.AllowedChannels = []string{}
	}

	allowedSet := map[string]bool{}
	for _, chType := range group.AllowedChannels {
		allowedSet[chType] = true
	}
	allowedChannels := make([]ChannelDTO, 0, len(s.state.Channels))
	configuredChannelsCount := 0
	for _, ch := range s.state.Channels {
		if ch.OwnerUserID != "" && ch.OwnerUserID != user.ID {
			continue
		}
		permitted := ch.OwnerUserID == user.ID || len(allowedSet) == 0 || allowedSet[ch.Type] || ch.Type == "webpush"
		if !permitted {
			continue
		}
		configuredChannelsCount++
		if ch.Enabled {
			allowedChannels = append(allowedChannels, toChannelDTO(ch))
		}
	}

	subs := make([]WebPushSubscriptionDTO, 0)
	for _, sub := range s.state.WebPushSubscriptions {
		if sub.UserID == user.ID {
			subs = append(subs, WebPushSubscriptionDTO{
				ID:            sub.ID,
				UserID:        sub.UserID,
				Endpoint:      sub.Endpoint,
				GatewayHost:   sub.GatewayHost,
				DeviceLabel:   sub.DeviceLabel,
				Browser:       sub.Browser,
				CreatedAt:     sub.CreatedAt,
				LastSuccessAt: sub.LastSuccessAt,
				LastError:     sub.LastError,
			})
		}
	}

	cutoff24h := time.Now().UTC().Add(-24 * time.Hour)
	sentToday := 0
	sentTotal := 0
	deliveredTotal := 0
	recentLogs := make([]DeliveryLog, 0)
	for _, l := range s.state.Logs {
		if l.UserID == user.ID {
			sentTotal++
			if l.Status == "delivered" {
				deliveredTotal++
			}
			if ts, err := time.Parse(time.RFC3339, l.CreatedAt); err == nil && ts.After(cutoff24h) {
				sentToday++
			}
			if len(recentLogs) < 12 {
				recentLogs = append(recentLogs, l)
			}
		}
	}
	successRate := 100.0
	if sentTotal > 0 {
		successRate = math.Round(float64(deliveredTotal)*1000/float64(sentTotal)) / 10
	}

	rules := user.RoutingRules
	if rules == nil {
		rules = []NotificationRoutingRule{}
	}
	activeRules := 0
	for _, r := range rules {
		if r.Enabled {
			activeRules++
		}
	}
	personalStats := PersonalPortalStats{
		SentToday:               sentToday,
		SentTotal:               sentTotal,
		SuccessRate:             successRate,
		ConfiguredChannelsCount: configuredChannelsCount,
		EnabledChannelsCount:    len(allowedChannels),
		WebPushDeviceCount:      len(subs),
		ActiveRoutingRulesCount: activeRules,
		TotalRoutingRulesCount:  len(rules),
	}

	recentQueue := make([]SMTPQueueItem, 0)
	for _, q := range s.state.SMTPQueue {
		if q.UserID == user.ID {
			recentQueue = append(recentQueue, q)
			if len(recentQueue) >= 12 {
				break
			}
		}
	}

	inbound := s.cfg.SMTPInbound
	smtpHost := inbound.ListenHost
	if smtpHost == "" || smtpHost == "0.0.0.0" {
		if u, err := url.Parse(s.cfg.IssuerURL); err == nil && u.Hostname() != "" {
			smtpHost = u.Hostname()
		} else {
			smtpHost = "localhost"
		}
	}

	return map[string]any{
		"user":            s.userDTOLocked(user),
		"group":           group,
		"allowedChannels": allowedChannels,
		"personalStats":   personalStats,
		"routingRules":    rules,
		"webhookInbound": map[string]any{
			"tokenMasked":      user.WebhookTokenMasked,
			"tokenPrefix":      user.WebhookTokenPrefix,
			"tokenCreatedAt":   user.WebhookTokenCreatedAt,
			"tokenExpiresAt":   user.WebhookTokenExpiresAt,
			"secretConfigured": strings.TrimSpace(user.WebhookSecret) != "",
		},
		"smtpInbound": map[string]any{
			"enabled":            inbound.Enabled,
			"host":               smtpHost,
			"starttlsPort":       inbound.StartTLSPort,
			"smtpsPort":          inbound.SMTPSPort,
			"username":           user.SMTPUsername,
			"passwordMasked":     user.SMTPPasswordMasked,
			"passwordConfigured": user.SMTPPasswordHash != "",
			"passwordCreatedAt":  user.SMTPPasswordCreatedAt,
			"passwordExpiresAt":  user.SMTPPasswordExpiresAt,
			"senderRewriteMode":  inbound.SenderRewriteMode,
		},
		"webPush": map[string]any{
			"vapidPublicKey": s.cfg.VAPIDPublicKey,
			"vapidSubject":   s.cfg.VAPIDSubject,
			"subscriptions":  subs,
		},
		"recentLogs":       recentLogs,
		"recentQueue":      recentQueue,
		"systemSmtpAccess": s.systemSMTPAccessForUserLocked(user),
	}
}

func (s *Server) handleMePortal(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	s.mu.Lock()
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			if s.ensureUserCredentialsLocked(&s.state.Users[i]) {
				_ = s.saveStateLocked()
			}
			user = s.state.Users[i]
			break
		}
	}
	payload := s.buildUserPortalLocked(user)
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) handleMePreferences(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req struct {
		PreferredChannels      []string          `json:"preferredChannels"`
		PersonalChannelTargets map[string]string `json:"personalChannelTargets"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			if req.PreferredChannels != nil {
				s.state.Users[i].PreferredChannels = req.PreferredChannels
			}
			if req.PersonalChannelTargets != nil {
				s.state.Users[i].PersonalChannelTargets = req.PersonalChannelTargets
			}
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusOK, map[string]any{
				"user":   s.userDTOLocked(s.state.Users[i]),
				"portal": s.buildUserPortalLocked(s.state.Users[i]),
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "User not found")
}

func (s *Server) handleMeRoutingRules(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req struct {
		RoutingRules []NotificationRoutingRule `json:"routingRules"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	sanitized := sanitizeRoutingRules(req.RoutingRules)
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			s.state.Users[i].RoutingRules = sanitized
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusOK, map[string]any{
				"routingRules": sanitized,
				"user":         s.userDTOLocked(s.state.Users[i]),
				"portal":       s.buildUserPortalLocked(s.state.Users[i]),
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "User not found")
}

func (s *Server) handleMeSendKeyTest(w http.ResponseWriter, r *http.Request) {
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
	var req struct {
		Title          string   `json:"title"`
		Content        string   `json:"content"`
		Priority       string   `json:"priority"`
		Recipient      string   `json:"recipient"`
		Channels       []string `json:"channels"`
		SourceTag      string   `json:"sourceTag"`
		SimulateSource string   `json:"simulateSource"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		writeError(w, http.StatusBadRequest, "Title is required")
		return
	}
	content := strings.TrimSpace(req.Content)
	if content == "" {
		content = title
	}
	priority := strings.TrimSpace(req.Priority)
	if priority == "" {
		priority = "normal"
	}
	ruleSource := strings.TrimSpace(req.SimulateSource)
	if ruleSource == "" {
		ruleSource = "sendkey"
	}
	s.dispatchForActorEx(w, r, user, "test", ruleSource, title, content, priority, strings.TrimSpace(req.Recipient), strings.TrimSpace(req.SourceTag), req.Channels)
}

func (s *Server) handleMeRotateWebhook(w http.ResponseWriter, r *http.Request) {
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
	var req struct {
		ExpiresInDays *int `json:"expiresInDays"`
	}
	_ = decodeJSON(r, &req)

	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			raw, prefix, masked, hash := generateWebhookToken()
			now := time.Now().UTC().Format(time.RFC3339)
			s.state.Users[i].WebhookTokenPrefix = prefix
			s.state.Users[i].WebhookTokenMasked = masked
			s.state.Users[i].WebhookTokenHash = hash
			s.state.Users[i].WebhookTokenCreatedAt = now
			s.state.Users[i].WebhookTokenExpiresAt = computeExpiryPointer(req.ExpiresInDays)
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusOK, map[string]any{
				"webhookToken": raw,
				"expiresAt":    s.state.Users[i].WebhookTokenExpiresAt,
				"user":         s.userDTOLocked(s.state.Users[i]),
				"portal":       s.buildUserPortalLocked(s.state.Users[i]),
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "User not found")
}

func (s *Server) handleMeWebhookSecret(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req struct {
		Secret string `json:"secret"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	secret := strings.TrimSpace(req.Secret)
	if secret != "" && len(secret) < 8 {
		writeError(w, http.StatusBadRequest, "Webhook signing secret must be at least 8 characters (or empty to disable)")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			s.state.Users[i].WebhookSecret = secret
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusOK, map[string]any{
				"secretConfigured": secret != "",
				"user":             s.userDTOLocked(s.state.Users[i]),
				"portal":           s.buildUserPortalLocked(s.state.Users[i]),
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "User not found")
}

func (s *Server) handleMeWebhookTest(w http.ResponseWriter, r *http.Request) {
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
	var bodyMap map[string]any
	if err := decodeJSON(r, &bodyMap); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	payloadMap := bodyMap
	if inner, ok := bodyMap["payload"].(map[string]any); ok {
		payloadMap = inner
	}
	title, content, priority, sourceTag, detectedFormat := normalizeWebhookPayload(payloadMap)
	anyOK, reqID, logs, errMsg := s.executeDispatchForActorEx(r.Context(), user, "test", "webhook", title, content, priority, "", sourceTag, nil)
	status := http.StatusOK
	if !anyOK {
		status = http.StatusUnprocessableEntity
	}
	resp := map[string]any{
		"ok":             anyOK,
		"requestId":      reqID,
		"detectedFormat": detectedFormat,
		"normalized": map[string]any{
			"title":     title,
			"content":   content,
			"priority":  priority,
			"sourceTag": sourceTag,
		},
		"logs": logs,
	}
	if errMsg != "" {
		resp["error"] = errMsg
	}
	writeJSON(w, status, resp)
}

func (s *Server) handleWebhookDispatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	token := strings.Trim(strings.TrimPrefix(r.URL.Path, "/webhook/"), "/")
	if token == "" {
		writeError(w, http.StatusUnauthorized, "Invalid or missing Webhook token")
		return
	}
	h := hashToken(token)
	s.mu.RLock()
	var actor *StoredUser
	for i := range s.state.Users {
		u := s.state.Users[i]
		if u.WebhookTokenHash == h && u.Status == "active" {
			if u.WebhookTokenExpiresAt != nil {
				if exp, err := time.Parse(time.RFC3339, *u.WebhookTokenExpiresAt); err == nil && time.Now().After(exp) {
					break
				}
			}
			cp := u
			actor = &cp
			break
		}
	}
	s.mu.RUnlock()
	if actor == nil {
		writeError(w, http.StatusUnauthorized, "Invalid, revoked, or expired Webhook token")
		return
	}

	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		writeError(w, http.StatusBadRequest, "Failed to read request body")
		return
	}
	if strings.TrimSpace(actor.WebhookSecret) != "" {
		headerSecret := r.Header.Get("X-Webhook-Secret")
		if headerSecret == "" {
			headerSecret = r.URL.Query().Get("secret")
		}
		sigHeader := r.Header.Get("X-Notify-Signature-256")
		if sigHeader == "" {
			sigHeader = r.Header.Get("X-Hub-Signature-256")
		}
		if !verifyWebhookSecret(actor.WebhookSecret, headerSecret, sigHeader, rawBody) {
			writeError(w, http.StatusUnauthorized, "Invalid webhook secret or HMAC-SHA256 signature")
			return
		}
	}

	var payloadMap map[string]any
	if len(strings.TrimSpace(string(rawBody))) > 0 {
		if jErr := json.Unmarshal(rawBody, &payloadMap); jErr != nil {
			payloadMap = map[string]any{
				"title":   "Webhook Notification",
				"content": strings.TrimSpace(string(rawBody)),
			}
		}
	}

	title, content, priority, sourceTag, detectedFormat := normalizeWebhookPayload(payloadMap)
	if qSource := strings.TrimSpace(r.URL.Query().Get("source")); qSource != "" {
		sourceTag = qSource
	}
	recipient := strings.TrimSpace(r.URL.Query().Get("recipient"))
	if recipient == "" {
		recipient = strFromMap(payloadMap, "recipient", "to")
	}
	var channels []string
	if chStr := strings.TrimSpace(r.URL.Query().Get("channels")); chStr != "" {
		for _, part := range strings.FieldsFunc(chStr, func(r rune) bool { return r == ',' || r == '|' }) {
			if p := strings.TrimSpace(part); p != "" {
				channels = append(channels, p)
			}
		}
	}

	anyOK, reqID, logs, errMsg := s.executeDispatchForActorEx(r.Context(), *actor, "webhook", "webhook", title, content, priority, recipient, sourceTag, channels)
	status := http.StatusOK
	if !anyOK {
		status = http.StatusUnprocessableEntity
	}
	resp := map[string]any{
		"ok":             anyOK,
		"requestId":      reqID,
		"detectedFormat": detectedFormat,
		"logs":           logs,
	}
	if errMsg != "" {
		resp["error"] = errMsg
	}
	writeJSON(w, status, resp)
}

func computeExpiryPointer(days *int) *string {
	if days == nil || *days <= 0 {
		return nil
	}
	exp := time.Now().UTC().Add(time.Duration(*days) * 24 * time.Hour).Format(time.RFC3339)
	return &exp
}

func (s *Server) handleMeRotateSendKey(w http.ResponseWriter, r *http.Request) {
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
	var req struct {
		ExpiresInDays *int `json:"expiresInDays"`
	}
	_ = decodeJSON(r, &req)

	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			raw, prefix, masked, hash := generateSendKey()
			now := time.Now().UTC().Format(time.RFC3339)
			s.state.Users[i].SendKeyPrefix = prefix
			s.state.Users[i].SendKeyMasked = masked
			s.state.Users[i].SendKeyHash = hash
			s.state.Users[i].SendKeyCreatedAt = now
			s.state.Users[i].SendKeyExpiresAt = computeExpiryPointer(req.ExpiresInDays)
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusOK, map[string]any{
				"sendKey":   raw,
				"expiresAt": s.state.Users[i].SendKeyExpiresAt,
				"user":      s.userDTOLocked(s.state.Users[i]),
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "User not found")
}

func (s *Server) handleMeRotateAPIKey(w http.ResponseWriter, r *http.Request) {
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
	var req struct {
		ExpiresInDays *int `json:"expiresInDays"`
	}
	_ = decodeJSON(r, &req)

	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			raw, prefix, masked, hash := generateAPIKey()
			now := time.Now().UTC().Format(time.RFC3339)
			s.state.Users[i].APIKeyPrefix = prefix
			s.state.Users[i].APIKeyMasked = masked
			s.state.Users[i].APIKeyHash = hash
			s.state.Users[i].APIKeyCreatedAt = now
			s.state.Users[i].APIKeyExpiresAt = computeExpiryPointer(req.ExpiresInDays)
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusOK, map[string]any{
				"apiKey":    raw,
				"expiresAt": s.state.Users[i].APIKeyExpiresAt,
				"user":      s.userDTOLocked(s.state.Users[i]),
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "User not found")
}

func (s *Server) handleMeSMTPCredentials(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if strings.HasSuffix(r.URL.Path, "/rotate-password") {
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var req struct {
			ExpiresInDays *int `json:"expiresInDays"`
		}
		_ = decodeJSON(r, &req)
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == user.ID {
				raw, prefix, masked, hash := generateSMTPPassword()
				now := time.Now().UTC().Format(time.RFC3339)
				s.state.Users[i].SMTPPasswordPrefix = prefix
				s.state.Users[i].SMTPPasswordMasked = masked
				s.state.Users[i].SMTPPasswordHash = hash
				s.state.Users[i].SMTPPasswordCreatedAt = now
				s.state.Users[i].SMTPPasswordExpiresAt = computeExpiryPointer(req.ExpiresInDays)
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{
					"smtpUsername": s.state.Users[i].SMTPUsername,
					"smtpPassword": raw,
					"expiresAt":    s.state.Users[i].SMTPPasswordExpiresAt,
					"user":         s.userDTOLocked(s.state.Users[i]),
				})
				return
			}
		}
		writeError(w, http.StatusNotFound, "User not found")
		return
	}

	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		SMTPUsername string `json:"smtpUsername"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	nextName := strings.TrimSpace(req.SMTPUsername)
	if len(nextName) < 3 || len(nextName) > 64 {
		writeError(w, http.StatusBadRequest, "SMTP username must be between 3 and 64 characters")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, other := range s.state.Users {
		if other.ID != user.ID && strings.EqualFold(other.SMTPUsername, nextName) {
			writeError(w, http.StatusBadRequest, "SMTP username is already in use")
			return
		}
	}
	for i := range s.state.Users {
		if s.state.Users[i].ID == user.ID {
			s.state.Users[i].SMTPUsername = nextName
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusOK, map[string]any{
				"smtpUsername": nextName,
				"user":         s.userDTOLocked(s.state.Users[i]),
				"portal":       s.buildUserPortalLocked(s.state.Users[i]),
			})
			return
		}
	}
	writeError(w, http.StatusNotFound, "User not found")
}

func (s *Server) handleWebPushVAPID(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	s.mu.Lock()
	s.ensureVAPIDLocked()
	pub := s.cfg.VAPIDPublicKey
	subj := s.cfg.VAPIDSubject
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"publicKey":  pub,
		"subject":    subj,
		"configured": pub != "",
	})
}

func (s *Server) handleMeWebPush(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	path := r.URL.Path
	switch {
	case path == "/api/me/webpush/subscriptions" && r.Method == http.MethodGet:
		s.mu.Lock()
		s.ensureVAPIDLocked()
		subs := s.listUserWebPushLocked(user.ID)
		pub := s.cfg.VAPIDPublicKey
		subj := s.cfg.VAPIDSubject
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"vapid": map[string]any{
				"publicKey":  pub,
				"subject":    subj,
				"configured": pub != "",
			},
			"subscriptions": subs,
		})

	case path == "/api/me/webpush/subscribe" && r.Method == http.MethodPost:
		var req struct {
			Subscription *struct {
				Endpoint string `json:"endpoint"`
				Keys     struct {
					P256dh string `json:"p256dh"`
					Auth   string `json:"auth"`
				} `json:"keys"`
			} `json:"subscription"`
			Endpoint          string `json:"endpoint"`
			DeviceLabel       string `json:"deviceLabel"`
			UserAgent         string `json:"userAgent"`
			AutoEnableChannel *bool  `json:"autoEnableChannel"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		endpoint := strings.TrimSpace(req.Endpoint)
		p256dh, auth := "", ""
		if req.Subscription != nil {
			endpoint = strings.TrimSpace(req.Subscription.Endpoint)
			p256dh = strings.TrimSpace(req.Subscription.Keys.P256dh)
			auth = strings.TrimSpace(req.Subscription.Keys.Auth)
		}
		if endpoint == "" || p256dh == "" || auth == "" {
			writeError(w, http.StatusBadRequest, "Valid push subscription endpoint and keys (p256dh, auth) are required")
			return
		}
		if err := channel.ValidatePublicURL(endpoint); err != nil {
			writeError(w, http.StatusBadRequest, "Push endpoint must be a valid public HTTPS URL")
			return
		}
		parsed, _ := url.Parse(endpoint)
		host := ""
		if parsed != nil {
			host = parsed.Hostname()
		}
		ua := strings.TrimSpace(req.UserAgent)
		if ua == "" {
			ua = r.UserAgent()
		}
		label := strings.TrimSpace(req.DeviceLabel)
		if label == "" {
			label = "Browser Device"
		}
		browser := "Browser"
		lowerUA := strings.ToLower(ua)
		switch {
		case strings.Contains(lowerUA, "edg"):
			browser = "Microsoft Edge"
		case strings.Contains(lowerUA, "chrome"):
			browser = "Chrome"
		case strings.Contains(lowerUA, "firefox"):
			browser = "Firefox"
		case strings.Contains(lowerUA, "safari"):
			browser = "Safari"
		}
		now := time.Now().UTC().Format(time.RFC3339)

		s.mu.Lock()
		var saved StoredWebPushSubscription
		updated := false
		for i := range s.state.WebPushSubscriptions {
			if s.state.WebPushSubscriptions[i].UserID == user.ID && s.state.WebPushSubscriptions[i].Endpoint == endpoint {
				s.state.WebPushSubscriptions[i].P256dh = p256dh
				s.state.WebPushSubscriptions[i].Auth = auth
				s.state.WebPushSubscriptions[i].DeviceLabel = label
				s.state.WebPushSubscriptions[i].Browser = browser
				s.state.WebPushSubscriptions[i].GatewayHost = host
				saved = s.state.WebPushSubscriptions[i]
				updated = true
				break
			}
		}
		if !updated {
			saved = StoredWebPushSubscription{
				ID:          "wp_" + randomHex(6),
				UserID:      user.ID,
				Endpoint:    endpoint,
				P256dh:      p256dh,
				Auth:        auth,
				GatewayHost: host,
				DeviceLabel: label,
				Browser:     browser,
				CreatedAt:   now,
			}
			s.state.WebPushSubscriptions = append(s.state.WebPushSubscriptions, saved)
		}
		if req.AutoEnableChannel == nil || *req.AutoEnableChannel {
			wpCh := s.ensureWebPushChannelLocked()
			if wpCh.Enabled {
				hasSMTP := s.hasEnabledSMTPForUserLocked(user)
				for i := range s.state.Users {
					if s.state.Users[i].ID == user.ID {
						nextPrefs := make([]string, 0, len(s.state.Users[i].PreferredChannels)+1)
						hasWP := false
						for _, pref := range s.state.Users[i].PreferredChannels {
							if pref == "smtp" && !hasSMTP {
								continue
							}
							if pref == wpCh.ID || pref == "webpush" {
								if !hasWP {
									nextPrefs = append(nextPrefs, wpCh.ID)
									hasWP = true
								}
								continue
							}
							nextPrefs = append(nextPrefs, pref)
						}
						if !hasWP {
							nextPrefs = append(nextPrefs, wpCh.ID)
						}
						s.state.Users[i].PreferredChannels = nextPrefs
						break
					}
				}
			}
		}
		_ = s.saveStateLocked()
		allSubs := s.listUserWebPushLocked(user.ID)
		s.mu.Unlock()

		writeJSON(w, http.StatusCreated, map[string]any{
			"subscription": WebPushSubscriptionDTO{
				ID:          saved.ID,
				UserID:      saved.UserID,
				Endpoint:    saved.Endpoint,
				GatewayHost: saved.GatewayHost,
				DeviceLabel: saved.DeviceLabel,
				Browser:     saved.Browser,
				CreatedAt:   saved.CreatedAt,
			},
			"subscriptions": allSubs,
		})

	case strings.HasPrefix(path, "/api/me/webpush/subscriptions/") && r.Method == http.MethodDelete:
		id := strings.Trim(strings.TrimPrefix(path, "/api/me/webpush/subscriptions/"), "/")
		s.mu.Lock()
		found := false
		next := make([]StoredWebPushSubscription, 0, len(s.state.WebPushSubscriptions))
		for _, sub := range s.state.WebPushSubscriptions {
			if sub.ID == id && sub.UserID == user.ID {
				found = true
				continue
			}
			next = append(next, sub)
		}
		if found {
			s.state.WebPushSubscriptions = next
			_ = s.saveStateLocked()
		}
		allSubs := s.listUserWebPushLocked(user.ID)
		s.mu.Unlock()
		if !found {
			writeError(w, http.StatusNotFound, "Web Push subscription not found")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "subscriptions": allSubs})

	case path == "/api/me/webpush/test" && r.Method == http.MethodPost:
		var req struct {
			Title    string `json:"title"`
			Content  string `json:"content"`
			Priority string `json:"priority"`
		}
		_ = decodeJSON(r, &req)
		title := strings.TrimSpace(req.Title)
		if title == "" {
			title = "Web Push Test Notification"
		}
		content := strings.TrimSpace(req.Content)
		if content == "" {
			content = title
		}
		priority := strings.TrimSpace(req.Priority)
		if priority == "" {
			priority = "high"
		}
		anyOK, reqID, logs, errMsg := s.executeDispatchForActor(r.Context(), user, "test", title, content, priority, "", []string{"webpush"})
		s.mu.RLock()
		subs := s.listUserWebPushLocked(user.ID)
		s.mu.RUnlock()
		status := http.StatusOK
		if !anyOK {
			status = http.StatusUnprocessableEntity
		}
		resp := map[string]any{
			"ok":            anyOK,
			"requestId":     reqID,
			"logs":          logs,
			"subscriptions": subs,
		}
		if errMsg != "" {
			resp["error"] = errMsg
		}
		writeJSON(w, status, resp)

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) dispatchWebPushToUser(ctx context.Context, userID, title, content, priority, reqID, source string) (int, []DeliveryAttempt) {
	now := time.Now().UTC().Format(time.RFC3339)

	s.mu.Lock()
	s.ensureVAPIDLocked()
	vapidPub := s.cfg.VAPIDPublicKey
	vapidPriv := s.cfg.VAPIDPrivateKey
	vapidSubj := s.cfg.VAPIDSubject
	userSubs := make([]StoredWebPushSubscription, 0)
	for _, sub := range s.state.WebPushSubscriptions {
		if sub.UserID == userID {
			userSubs = append(userSubs, sub)
		}
	}
	s.mu.Unlock()

	if len(userSubs) == 0 {
		return 0, []DeliveryAttempt{{
			Attempt:   1,
			Target:    "Web Push",
			Status:    "failed",
			LatencyMs: 0,
			Detail:    "No subscribed Web Push devices registered for this account",
			Timestamp: now,
		}}
	}

	payloadBytes, err := channel.BuildWebPushPayload(title, content, priority, "/", reqID, source)
	if err != nil {
		return 0, []DeliveryAttempt{{
			Attempt:   1,
			Target:    "Web Push",
			Status:    "failed",
			LatencyMs: 0,
			Detail:    "Failed to encode Web Push payload: " + err.Error(),
			Timestamp: now,
		}}
	}

	urgency := "normal"
	switch strings.ToLower(strings.TrimSpace(priority)) {
	case "critical", "high":
		urgency = "high"
	case "low":
		urgency = "low"
	}

	type subOutcome struct {
		id          string
		ok          bool
		shouldPrune bool
		detail      string
		ts          string
	}
	outcomes := make([]subOutcome, 0, len(userSubs))
	attempts := make([]DeliveryAttempt, 0, len(userSubs))
	deliveredCount := 0

	for idx, sub := range userSubs {
		res := channel.SendWebPush(ctx, channel.WebPushSubscription{
			Endpoint: sub.Endpoint,
			P256dh:   sub.P256dh,
			Auth:     sub.Auth,
		}, payloadBytes, channel.WebPushOptions{
			VAPIDPublicKey:  vapidPub,
			VAPIDPrivateKey: vapidPriv,
			VAPIDSubject:    vapidSubj,
			TTL:             3600,
			Urgency:         urgency,
		})
		ts := time.Now().UTC().Format(time.RFC3339)
		statusStr := "failed"
		if res.OK {
			statusStr = "success"
			deliveredCount++
		}
		targetLabel := sub.DeviceLabel
		if sub.GatewayHost != "" {
			targetLabel = fmt.Sprintf("%s (%s)", sub.DeviceLabel, sub.GatewayHost)
		}
		attempts = append(attempts, DeliveryAttempt{
			Attempt:   idx + 1,
			Target:    targetLabel,
			Status:    statusStr,
			LatencyMs: res.LatencyMs,
			Detail:    res.Detail,
			Timestamp: ts,
		})
		outcomes = append(outcomes, subOutcome{
			id:          sub.ID,
			ok:          res.OK,
			shouldPrune: res.ShouldPrune,
			detail:      res.Detail,
			ts:          ts,
		})
	}

	outcomeByID := make(map[string]subOutcome, len(outcomes))
	for _, o := range outcomes {
		outcomeByID[o.id] = o
	}

	s.mu.Lock()
	nextSubs := make([]StoredWebPushSubscription, 0, len(s.state.WebPushSubscriptions))
	for _, sub := range s.state.WebPushSubscriptions {
		o, hit := outcomeByID[sub.ID]
		if !hit {
			nextSubs = append(nextSubs, sub)
			continue
		}
		if o.shouldPrune {
			continue
		}
		if o.ok {
			sub.LastSuccessAt = o.ts
			sub.LastError = ""
		} else {
			sub.LastError = o.detail
		}
		nextSubs = append(nextSubs, sub)
	}
	s.state.WebPushSubscriptions = nextSubs
	_ = s.saveStateLocked()
	s.mu.Unlock()

	return deliveredCount, attempts
}

func (s *Server) listUserWebPushLocked(userID string) []WebPushSubscriptionDTO {
	out := make([]WebPushSubscriptionDTO, 0)
	for _, sub := range s.state.WebPushSubscriptions {
		if sub.UserID == userID {
			out = append(out, WebPushSubscriptionDTO{
				ID:            sub.ID,
				UserID:        sub.UserID,
				Endpoint:      sub.Endpoint,
				GatewayHost:   sub.GatewayHost,
				DeviceLabel:   sub.DeviceLabel,
				Browser:       sub.Browser,
				CreatedAt:     sub.CreatedAt,
				LastSuccessAt: sub.LastSuccessAt,
				LastError:     sub.LastError,
			})
		}
	}
	return out
}

func (s *Server) handleSendKeyDispatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	sendKey := strings.Trim(strings.TrimPrefix(r.URL.Path, "/send/"), "/")
	if sendKey == "" {
		writeError(w, http.StatusUnauthorized, "Invalid or missing Push Key")
		return
	}
	h := hashToken(sendKey)
	s.mu.RLock()
	var actor *StoredUser
	for i := range s.state.Users {
		u := s.state.Users[i]
		if u.SendKeyHash == h && u.Status == "active" {
			if u.SendKeyExpiresAt != nil {
				if exp, err := time.Parse(time.RFC3339, *u.SendKeyExpiresAt); err == nil && time.Now().After(exp) {
					break
				}
			}
			cp := u
			actor = &cp
			break
		}
	}
	s.mu.RUnlock()
	if actor == nil {
		writeError(w, http.StatusUnauthorized, "Invalid, revoked, or expired Push Key")
		return
	}

	bodyMap := map[string]any{}
	if r.Method == http.MethodPost && r.Body != nil {
		_ = decodeJSON(r, &bodyMap)
	}
	getStr := func(keys ...string) string {
		for _, k := range keys {
			if v, ok := bodyMap[k]; ok {
				if str := strings.TrimSpace(fmt.Sprint(v)); str != "" && str != "<nil>" {
					return str
				}
			}
			if qv := strings.TrimSpace(r.URL.Query().Get(k)); qv != "" {
				return qv
			}
		}
		return ""
	}
	title := getStr("title", "text")
	content := getStr("content", "desp", "body", "message", "msg", "description")
	if title == "" {
		writeError(w, http.StatusBadRequest, "Missing required parameter: title (or text)")
		return
	}
	if content == "" {
		content = title
	}
	priority := getStr("priority")
	if priority == "" {
		priority = "normal"
	}
	recipient := getStr("recipient")
	sourceTag := getStr("sourceTag", "source", "tag")
	var channels []string
	if rawCh, ok := bodyMap["channels"].([]any); ok {
		for _, item := range rawCh {
			if s := strings.TrimSpace(fmt.Sprint(item)); s != "" {
				channels = append(channels, s)
			}
		}
	} else if chStr := getStr("channels", "channel"); chStr != "" {
		for _, part := range strings.FieldsFunc(chStr, func(r rune) bool { return r == ',' || r == '|' }) {
			if p := strings.TrimSpace(part); p != "" {
				channels = append(channels, p)
			}
		}
	}
	s.dispatchForActorEx(w, r, *actor, "sendkey", "sendkey", title, content, priority, recipient, sourceTag, channels)
}

func (s *Server) handleSMTPInboundConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok || (user.Role != "super_admin" && user.Role != "admin") {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
		return
	}
	var req SMTPInboundConfig
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	s.mu.Lock()
	if req.ListenHost == "" {
		req.ListenHost = s.cfg.SMTPInbound.ListenHost
	}
	if req.StartTLSPort <= 0 {
		req.StartTLSPort = 2587
	}
	if req.SMTPSPort <= 0 {
		req.SMTPSPort = 2465
	}
	if req.SenderRewriteMode == "" {
		req.SenderRewriteMode = "force_relay_sender_preserve_reply_to"
	}
	if req.MaxQueueRetries <= 0 {
		req.MaxQueueRetries = 3
	}
	s.cfg.SMTPInbound = req
	_ = s.saveConfigLocked()
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"inboundConfig": req})
}

func (s *Server) handleSMTPAlertPolicy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok || (user.Role != "super_admin" && user.Role != "admin") {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
		return
	}
	var req RelayAlertPolicy
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	if req.AlertChannels == nil {
		req.AlertChannels = []string{}
	}
	if req.QuotaWarningPercent <= 0 {
		req.QuotaWarningPercent = 80
	}
	if req.CooldownMinutes <= 0 {
		req.CooldownMinutes = 15
	}
	s.mu.Lock()
	s.cfg.RelayAlertPolicy = req
	_ = s.saveConfigLocked()
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"alertPolicy": req})
}

func (s *Server) handleSMTPAlerts(w http.ResponseWriter, r *http.Request) {
	user, _, ok := s.authenticateRequest(r, false)
	if !ok || (user.Role != "super_admin" && user.Role != "admin") {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
		return
	}
	if r.URL.Path == "/api/smtp/alerts/test" && r.Method == http.MethodPost {
		now := time.Now().UTC().Format(time.RFC3339)
		s.mu.Lock()
		channels := append([]string(nil), s.cfg.RelayAlertPolicy.AlertChannels...)
		if channels == nil {
			channels = []string{}
		}
		alert := RelayIncidentAlert{
			ID:               "alrt_" + randomHex(6),
			Severity:         "warning",
			EventType:        "test_alert",
			Title:            "SMTP Relay Alert Policy Verification",
			Message:          "Test out-of-band incident alert triggered from SMTP Relay Pool console.",
			NotifiedChannels: channels,
			Acknowledged:     false,
			CreatedAt:        now,
		}
		s.state.RelayAlerts = append([]RelayIncidentAlert{alert}, s.state.RelayAlerts...)
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{"alert": alert})
		return
	}
	if strings.HasSuffix(r.URL.Path, "/ack") && r.Method == http.MethodPost {
		trimmed := strings.TrimPrefix(r.URL.Path, "/api/smtp/alerts/")
		id := strings.TrimSuffix(trimmed, "/ack")
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.RelayAlerts {
			if s.state.RelayAlerts[i].ID == id {
				s.state.RelayAlerts[i].Acknowledged = true
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"alert": s.state.RelayAlerts[i]})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Relay incident alert not found")
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "method not allowed")
}

func (s *Server) buildSMTPPoolLocked() *smtppool.Pool {
	poolRelays := make([]*smtppool.Relay, 0, len(s.state.Relays))
	for _, rel := range s.state.Relays {
		if rel.OwnerUserID != "" {
			continue
		}
		poolRelays = append(poolRelays, &smtppool.Relay{
			ID:                  rel.ID,
			Name:                rel.Name,
			Provider:            rel.Provider,
			Host:                rel.Host,
			Port:                rel.Port,
			Username:            rel.Username,
			Password:            rel.Password,
			FromAddress:         rel.FromAddress,
			FromName:            rel.FromName,
			TLSMode:             rel.TLSMode,
			Priority:            rel.Priority,
			Weight:              rel.Weight,
			DailyLimit:          rel.DailyLimit,
			MonthlyLimit:        rel.MonthlyLimit,
			UsedToday:           rel.UsedToday,
			UsedThisMonth:       rel.UsedThisMonth,
			DailyResetHourUTC:   rel.DailyResetHourUTC,
			DailyResetMinuteUTC: rel.DailyResetMinuteUTC,
			MonthlyResetDay:     rel.MonthlyResetDay,
			MaxRetries:          rel.MaxRetries,
			RetryBackoffMs:      rel.RetryBackoffMs,
			Enabled:             rel.Enabled,
		})
	}
	return smtppool.NewPool(smtppool.Strategy(s.cfg.SMTPStrategy), poolRelays)
}

func (s *Server) handleSMTPQueue(w http.ResponseWriter, r *http.Request) {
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

	switch r.URL.Path {
	case "/api/smtp/queue/batch-pause":
		var req struct {
			IDs []string `json:"ids"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		idSet := make(map[string]bool, len(req.IDs))
		for _, id := range req.IDs {
			idSet[id] = true
		}
		s.mu.Lock()
		updated := 0
		for i := range s.state.SMTPQueue {
			if idSet[s.state.SMTPQueue[i].ID] && (s.state.SMTPQueue[i].Status == "queued" || s.state.SMTPQueue[i].Status == "retrying") {
				s.state.SMTPQueue[i].Status = "paused"
				updated++
			}
		}
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "updated": updated})
		return

	case "/api/smtp/queue/batch-resume":
		var req struct {
			IDs []string `json:"ids"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		idSet := make(map[string]bool, len(req.IDs))
		for _, id := range req.IDs {
			idSet[id] = true
		}
		s.mu.Lock()
		updated := 0
		for i := range s.state.SMTPQueue {
			if idSet[s.state.SMTPQueue[i].ID] && s.state.SMTPQueue[i].Status == "paused" {
				s.state.SMTPQueue[i].Status = "queued"
				updated++
			}
		}
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "updated": updated})
		return

	case "/api/smtp/queue/batch-delete":
		var req struct {
			IDs []string `json:"ids"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		idSet := make(map[string]bool, len(req.IDs))
		for _, id := range req.IDs {
			idSet[id] = true
		}
		s.mu.Lock()
		next := make([]SMTPQueueItem, 0, len(s.state.SMTPQueue))
		deleted := 0
		for _, q := range s.state.SMTPQueue {
			if idSet[q.ID] {
				deleted++
				continue
			}
			next = append(next, q)
		}
		s.state.SMTPQueue = next
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "deleted": deleted})
		return

	case "/api/smtp/queue/drain":
		s.mu.RLock()
		pool := s.buildSMTPPoolLocked()
		pendingIDs := make([]string, 0)
		pendingItems := make([]SMTPQueueItem, 0)
		for _, q := range s.state.SMTPQueue {
			if q.Status == "queued" || q.Status == "retrying" {
				pendingIDs = append(pendingIDs, q.ID)
				pendingItems = append(pendingItems, q)
			}
		}
		s.mu.RUnlock()

		type drainResult struct {
			id        string
			ok        bool
			relayUsed string
			errMsg    string
			ts        string
		}
		results := make(map[string]drainResult, len(pendingIDs))
		processed, delivered, failed := 0, 0, 0
		for _, q := range pendingItems {
			processed++
			relayUsed, _, err := pool.Send(r.Context(), q.To, q.Subject, q.Body)
			ts := time.Now().UTC().Format(time.RFC3339)
			if err == nil {
				delivered++
				results[q.ID] = drainResult{id: q.ID, ok: true, relayUsed: relayUsed, ts: ts}
			} else {
				failed++
				results[q.ID] = drainResult{id: q.ID, ok: false, errMsg: err.Error(), ts: ts}
			}
		}

		s.mu.Lock()
		for i := range s.state.SMTPQueue {
			res, hit := results[s.state.SMTPQueue[i].ID]
			if !hit {
				continue
			}
			s.state.SMTPQueue[i].ProcessedAt = res.ts
			if res.ok {
				s.state.SMTPQueue[i].Status = "delivered"
				s.state.SMTPQueue[i].RelayUsed = res.relayUsed
				s.state.SMTPQueue[i].Error = ""
				for ri := range s.state.Relays {
					if s.state.Relays[ri].OwnerUserID == "" && s.state.Relays[ri].Name == res.relayUsed {
						s.state.Relays[ri].UsedToday++
						s.state.Relays[ri].UsedThisMonth++
						s.state.Relays[ri].LastUsedAt = res.ts
						break
					}
				}
			} else {
				s.state.SMTPQueue[i].RetryCount++
				s.state.SMTPQueue[i].Error = res.errMsg
				if s.state.SMTPQueue[i].MaxRetries > 0 && s.state.SMTPQueue[i].RetryCount >= s.state.SMTPQueue[i].MaxRetries {
					s.state.SMTPQueue[i].Status = "dead_letter"
				} else {
					s.state.SMTPQueue[i].Status = "retrying"
				}
			}
		}
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":        true,
			"processed": processed,
			"delivered": delivered,
			"failed":    failed,
		})
		return
	}

	if strings.HasSuffix(r.URL.Path, "/retry") {
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/smtp/queue/"), "/retry")
		s.mu.RLock()
		pool := s.buildSMTPPoolLocked()
		var target *SMTPQueueItem
		for i := range s.state.SMTPQueue {
			if s.state.SMTPQueue[i].ID == id {
				cp := s.state.SMTPQueue[i]
				target = &cp
				break
			}
		}
		s.mu.RUnlock()
		if target == nil {
			writeError(w, http.StatusNotFound, "Queue item not found")
			return
		}
		relayUsed, _, err := pool.Send(r.Context(), target.To, target.Subject, target.Body)
		now := time.Now().UTC().Format(time.RFC3339)

		s.mu.Lock()
		var updatedItem SMTPQueueItem
		for i := range s.state.SMTPQueue {
			if s.state.SMTPQueue[i].ID == id {
				s.state.SMTPQueue[i].RetryCount++
				s.state.SMTPQueue[i].ProcessedAt = now
				if err == nil {
					s.state.SMTPQueue[i].Status = "delivered"
					s.state.SMTPQueue[i].RelayUsed = relayUsed
					s.state.SMTPQueue[i].Error = ""
					for ri := range s.state.Relays {
						if s.state.Relays[ri].OwnerUserID == "" && s.state.Relays[ri].Name == relayUsed {
							s.state.Relays[ri].UsedToday++
							s.state.Relays[ri].UsedThisMonth++
							s.state.Relays[ri].LastUsedAt = now
							break
						}
					}
				} else {
					s.state.SMTPQueue[i].Status = "retrying"
					s.state.SMTPQueue[i].Error = err.Error()
				}
				updatedItem = s.state.SMTPQueue[i]
				break
			}
		}
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":        err == nil,
			"item":      updatedItem,
			"queueItem": updatedItem,
		})
		return
	}
	writeError(w, http.StatusNotFound, "Queue action not found")
}

func (s *Server) handleSMTPInboundSubmit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		SMTPUsername       string `json:"smtpUsername"`
		SMTPPassword       string `json:"smtpPassword"`
		ClientApp          string `json:"clientApp"`
		ClientFrom         string `json:"clientFrom"`
		ClientFromName     string `json:"clientFromName"`
		To                 string `json:"to"`
		Subject            string `json:"subject"`
		Body               string `json:"body"`
		ProcessImmediately *bool  `json:"processImmediately"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	var actor StoredUser
	authed := false
	if req.SMTPUsername != "" && req.SMTPPassword != "" {
		pwHash := hashToken(req.SMTPPassword)
		s.mu.RLock()
		for _, u := range s.state.Users {
			if strings.EqualFold(u.SMTPUsername, req.SMTPUsername) && u.SMTPPasswordHash == pwHash && u.Status == "active" {
				actor = u
				authed = true
				break
			}
		}
		s.mu.RUnlock()
	}
	if !authed {
		u, _, ok := s.authenticateRequest(r, true)
		if !ok {
			writeError(w, http.StatusUnauthorized, "Valid SMTP credentials, API Key, or active session required")
			return
		}
		actor = u
	}

	if strings.TrimSpace(req.ClientFrom) == "" || strings.TrimSpace(req.To) == "" || strings.TrimSpace(req.Subject) == "" || strings.TrimSpace(req.Body) == "" {
		writeError(w, http.StatusBadRequest, "clientFrom, to, subject, and body are required")
		return
	}

	s.mu.RLock()
	inbound := s.cfg.SMTPInbound
	personalRelays := make([]StoredSMTPRelay, 0)
	systemRelays := make([]StoredSMTPRelay, 0)
	for _, rel := range s.state.Relays {
		if rel.OwnerUserID == actor.ID {
			personalRelays = append(personalRelays, rel)
		} else if rel.OwnerUserID == "" {
			systemRelays = append(systemRelays, rel)
		}
	}
	allowSysSMTP := canUseSystemSMTPLocked(actor)
	systemStrategy := s.cfg.SMTPStrategy
	personalStrategy := actor.PersonalSMTPStrategy
	if personalStrategy == "" {
		personalStrategy = "failover"
	}
	s.mu.RUnlock()

	if !inbound.Enabled {
		writeError(w, http.StatusServiceUnavailable, "Inbound SMTP Gateway is currently disabled by administrator")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)
	app := strings.TrimSpace(req.ClientApp)
	if app == "" {
		app = "SMTP Client"
	}
	item := SMTPQueueItem{
		ID:             "smtq_" + randomHex(6),
		UserID:         actor.ID,
		Username:       actor.Username,
		ClientApp:      app,
		ClientFrom:     strings.TrimSpace(req.ClientFrom),
		ClientFromName: strings.TrimSpace(req.ClientFromName),
		To:             strings.TrimSpace(req.To),
		Subject:        strings.TrimSpace(req.Subject),
		Body:           req.Body,
		Status:         "queued",
		RetryCount:     0,
		MaxRetries:     inbound.MaxQueueRetries,
		CreatedAt:      now,
	}

	var usedRelayID string
	okDeliver := true
	if req.ProcessImmediately == nil || *req.ProcessImmediately {
		relayUsed, relayID, _, err := sendSMTPRelayPools(
			r.Context(),
			personalRelays,
			personalStrategy,
			systemRelays,
			systemStrategy,
			allowSysSMTP,
			item.To,
			item.Subject,
			item.Body,
		)
		item.ProcessedAt = time.Now().UTC().Format(time.RFC3339)
		if err == nil {
			item.Status = "delivered"
			item.RelayUsed = relayUsed
			usedRelayID = relayID
		} else {
			item.Status = "retrying"
			item.Error = err.Error()
			okDeliver = false
		}
	}

	s.mu.Lock()
	if usedRelayID != "" {
		for ri := range s.state.Relays {
			if s.state.Relays[ri].ID == usedRelayID {
				s.state.Relays[ri].UsedToday++
				s.state.Relays[ri].UsedThisMonth++
				s.state.Relays[ri].LastUsedAt = item.ProcessedAt
				break
			}
		}
	}
	s.state.SMTPQueue = append([]SMTPQueueItem{item}, s.state.SMTPQueue...)
	if len(s.state.SMTPQueue) > 200 {
		s.state.SMTPQueue = s.state.SMTPQueue[:200]
	}
	_ = s.saveStateLocked()
	s.mu.Unlock()

	status := http.StatusOK
	if !okDeliver {
		status = http.StatusUnprocessableEntity
	}
	writeJSON(w, status, map[string]any{"ok": okDeliver, "item": item})
}
