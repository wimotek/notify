package api

import (
	"context"
	"fmt"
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
		if rel.Enabled {
			return true
		}
	}
	return false
}

func (s *Server) ensureWebPushChannelLocked() StoredChannel {
	for _, ch := range s.state.Channels {
		if ch.Type == "webpush" {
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
		if c.Enabled {
			activeChannels++
		}
	}
	healthyRelays := 0
	for _, rel := range s.state.Relays {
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
	totalRelays := len(s.state.Relays)
	s.mu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"platformName":          "notify",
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
	for _, ch := range s.state.Channels {
		if ch.Enabled && (len(allowedSet) == 0 || allowedSet[ch.Type]) {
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

	recentLogs := make([]DeliveryLog, 0)
	for _, l := range s.state.Logs {
		if l.UserID == user.ID {
			recentLogs = append(recentLogs, l)
			if len(recentLogs) >= 12 {
				break
			}
		}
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
		"recentLogs":  recentLogs,
		"recentQueue": recentQueue,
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
				"sendKey": raw,
				"user":    s.userDTOLocked(s.state.Users[i]),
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
				"apiKey": raw,
				"user":   s.userDTOLocked(s.state.Users[i]),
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
				hasSMTP := s.hasEnabledSMTPLocked()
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

func (s *Server) dispatchWebPushToUser(ctx context.Context, userID, title, content, priority, reqID string) (int, []DeliveryAttempt) {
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

	payloadBytes, err := channel.BuildWebPushPayload(title, content, priority, "/", reqID)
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
	content := getStr("content", "desp")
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
	s.dispatchForActor(w, r, *actor, "sendkey", title, content, priority, recipient, channels)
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

func (s *Server) handleSMTPQueue(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if r.URL.Path == "/api/smtp/queue/drain" {
		s.mu.Lock()
		processed := 0
		for i := range s.state.SMTPQueue {
			if s.state.SMTPQueue[i].Status == "queued" || s.state.SMTPQueue[i].Status == "retrying" {
				s.state.SMTPQueue[i].Status = "delivered"
				s.state.SMTPQueue[i].ProcessedAt = time.Now().UTC().Format(time.RFC3339)
				processed++
			}
		}
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "processed": processed})
		return
	}
	if strings.HasSuffix(r.URL.Path, "/retry") {
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/smtp/queue/"), "/retry")
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.SMTPQueue {
			if s.state.SMTPQueue[i].ID == id {
				s.state.SMTPQueue[i].RetryCount++
				s.state.SMTPQueue[i].Status = "queued"
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": s.state.SMTPQueue[i]})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Queue item not found")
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
	relays := append([]StoredSMTPRelay(nil), s.state.Relays...)
	strategy := s.cfg.SMTPStrategy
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

	okDeliver := true
	if req.ProcessImmediately == nil || *req.ProcessImmediately {
		poolRelays := make([]*smtppool.Relay, 0, len(relays))
		for _, rel := range relays {
			poolRelays = append(poolRelays, &smtppool.Relay{
				ID:                  rel.ID,
				Name:                rel.Name,
				Provider:            rel.Provider,
				Host:                rel.Host,
				Port:                rel.Port,
				Username:            rel.Username,
				Password:            rel.Password,
				FromAddress:         rel.FromAddress,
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
		pool := smtppool.NewPool(smtppool.Strategy(strategy), poolRelays)
		relayUsed, _, err := pool.Send(r.Context(), item.To, item.Subject, item.Body)
		item.ProcessedAt = time.Now().UTC().Format(time.RFC3339)
		if err == nil {
			item.Status = "delivered"
			item.RelayUsed = relayUsed
		} else {
			item.Status = "retrying"
			item.Error = err.Error()
			okDeliver = false
		}
	}

	s.mu.Lock()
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
