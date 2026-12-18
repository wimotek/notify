package api

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/acme/notify/internal/cache"
	"github.com/acme/notify/internal/channel"
	"github.com/acme/notify/internal/mcp"
	smtppool "github.com/acme/notify/internal/smtp"
	"golang.org/x/crypto/bcrypt"
)

// RegisterRoutes mounts all production REST, OAuth/OIDC, Push Key, Portal, Web Push & MCP API routes onto mux.
func (s *Server) RegisterRoutes(mux *http.ServeMux) {
	// Public marketing overview
	mux.HandleFunc("/api/public/overview", s.handlePublicOverview)

	// Setup wizard
	mux.HandleFunc("/api/setup/status", s.handleSetupStatus)
	mux.HandleFunc("/api/setup/test-db", s.handleSetupTestDB)
	mux.HandleFunc("/api/setup/test-redis", s.handleSetupTestRedis)
	mux.HandleFunc("/api/setup/complete", s.handleSetupComplete)

	// Auth & wimotek/OAuth (OIDC 1.0 + PKCE S256 + SLO)
	mux.HandleFunc("/login", s.handleOIDCLoginRedirect)
	mux.HandleFunc("/auth/callback", s.handleOIDCCallback)
	mux.HandleFunc("/auth/callback/", s.handleOIDCCallback)
	mux.HandleFunc("/logout", s.handleOIDCLogoutRedirect)
	mux.HandleFunc("/api/auth/status", s.handleAuthStatus)
	mux.HandleFunc("/api/auth/me", s.handleAuthMe)
	mux.HandleFunc("/api/auth/login", s.handleAuthLogin)
	mux.HandleFunc("/api/auth/logout", s.handleAuthLogout)
	mux.HandleFunc("/api/auth/url", s.handleAuthURL)
	mux.HandleFunc("/api/auth/oauth/bind", s.handleOAuthBind)
	mux.HandleFunc("/api/auth/oauth/register", s.handleOAuthRegister)
	mux.HandleFunc("/api/auth/oauth/cancel-pending", s.handleOAuthCancelPending)

	// User Self-Service Portal & Web Push
	mux.HandleFunc("/api/me/portal", s.handleMePortal)
	mux.HandleFunc("/api/me/preferences", s.handleMePreferences)
	mux.HandleFunc("/api/me/rotate-sendkey", s.handleMeRotateSendKey)
	mux.HandleFunc("/api/me/rotate-apikey", s.handleMeRotateAPIKey)
	mux.HandleFunc("/api/me/smtp-credentials", s.handleMeSMTPCredentials)
	mux.HandleFunc("/api/me/smtp-credentials/", s.handleMeSMTPCredentials)
	mux.HandleFunc("/api/webpush/vapid-public-key", s.handleWebPushVAPID)
	mux.HandleFunc("/api/me/webpush/", s.handleMeWebPush)

	// Zero-Header Push Key Webhook Ingestion
	mux.HandleFunc("/send/", s.handleSendKeyDispatch)

	// Dashboard & Logs
	mux.HandleFunc("/api/dashboard", s.handleDashboard)
	mux.HandleFunc("/api/logs", s.handleLogs)

	// Channels
	mux.HandleFunc("/api/channels", s.handleChannelsCollection)
	mux.HandleFunc("/api/channels/", s.handleChannelItem)

	// SMTP Relay Pool, Inbound Gateway, Alerts & Queue
	mux.HandleFunc("/api/smtp", s.handleSMTPCollection)
	mux.HandleFunc("/api/smtp/strategy", s.handleSMTPStrategy)
	mux.HandleFunc("/api/smtp/inbound-config", s.handleSMTPInboundConfig)
	mux.HandleFunc("/api/smtp/alert-policy", s.handleSMTPAlertPolicy)
	mux.HandleFunc("/api/smtp/alerts/", s.handleSMTPAlerts)
	mux.HandleFunc("/api/smtp/queue/", s.handleSMTPQueue)
	mux.HandleFunc("/api/smtp/", s.handleSMTPItem)
	mux.HandleFunc("/api/v1/smtp-inbound/submit", s.handleSMTPInboundSubmit)

	// Groups & Users
	mux.HandleFunc("/api/groups", s.handleGroupsCollection)
	mux.HandleFunc("/api/groups/", s.handleGroupItem)
	mux.HandleFunc("/api/users", s.handleUsersCollection)
	mux.HandleFunc("/api/users/", s.handleUserItem)

	// System & Backups & Redis Test
	mux.HandleFunc("/api/system", s.handleSystem)
	mux.HandleFunc("/api/system/backups", s.handleSystemBackup)
	mux.HandleFunc("/api/system/test-redis", s.handleSystemTestRedis)

	// Dispatch API & MCP JSON-RPC 2.0
	mux.HandleFunc("/api/v1/notify", s.handleNotifyDispatch)
	mux.HandleFunc("/api/mcp", s.handleMCP)

	// Catch-all JSON 404 for unknown /api/* paths
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "API endpoint not found")
	})
}

func (s *Server) handleDashboard(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	s.mu.RLock()
	defer s.mu.RUnlock()

	total := len(s.state.Logs)
	delivered := 0
	chCount := map[string]int{}
	for _, l := range s.state.Logs {
		if l.Status == "delivered" {
			delivered++
		}
		chCount[l.ChannelUsed]++
	}
	rate := 100.0
	if total > 0 {
		rate = float64(delivered) * 100.0 / float64(total)
	}
	activeChannels := 0
	for _, c := range s.state.Channels {
		if c.Enabled {
			activeChannels++
		}
	}
	healthyRelays, dailyUsed, dailyCap, monthlyUsed, monthlyCap := 0, 0, 0, 0, 0
	for _, rel := range s.state.Relays {
		if rel.Enabled && rel.Status == "healthy" {
			healthyRelays++
		}
		dailyUsed += rel.UsedToday
		dailyCap += rel.DailyLimit
		monthlyUsed += rel.UsedThisMonth
		monthlyCap += rel.MonthlyLimit
	}

	breakdown := make([]ChannelMixPoint, 0, len(chCount))
	for k, v := range chCount {
		breakdown = append(breakdown, ChannelMixPoint{Type: k, Count: v})
	}

	recent := make([]DeliveryLog, 0, 8)
	for i, l := range s.state.Logs {
		if i >= 8 {
			break
		}
		recent = append(recent, l)
	}
	queuedSMTP := 0
	for _, q := range s.state.SMTPQueue {
		if q.Status == "queued" || q.Status == "retrying" || q.Status == "processing" {
			queuedSMTP++
		}
	}
	unackAlerts := 0
	for _, a := range s.state.RelayAlerts {
		if !a.Acknowledged {
			unackAlerts++
		}
	}

	now := time.Now().UTC()
	hourly := make([]HourlyPoint, 0, 12)
	for i := 11; i >= 0; i-- {
		h := now.Add(-time.Duration(i) * time.Hour)
		hourly = append(hourly, HourlyPoint{Hour: h.Format("15:00"), Delivered: 0, Failed: 0})
	}
	for _, l := range s.state.Logs {
		if ts, err := time.Parse(time.RFC3339, l.CreatedAt); err == nil {
			lbl := ts.UTC().Format("15:00")
			for idx := range hourly {
				if hourly[idx].Hour == lbl {
					if l.Status == "delivered" {
						hourly[idx].Delivered++
					} else {
						hourly[idx].Failed++
					}
					break
				}
			}
		}
	}

	writeJSON(w, http.StatusOK, DashboardSummary{
		TotalSent24h:        total,
		SuccessRate:         rate,
		ActiveChannels:      activeChannels,
		HealthyRelays:       healthyRelays,
		TotalRelays:         len(s.state.Relays),
		DailySMTPUsed:       dailyUsed,
		DailySMTPCapacity:   dailyCap,
		MonthlySMTPUsed:     monthlyUsed,
		MonthlySMTPCapacity: monthlyCap,
		QueuedSMTPCount:     queuedSMTP,
		UnackRelayAlerts:    unackAlerts,
		HourlySeries:        hourly,
		ChannelBreakdown:    breakdown,
		RecentLogs:          recent,
	})
}

func (s *Server) handleLogs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))
	channelFilter := strings.TrimSpace(r.URL.Query().Get("channel"))
	sourceFilter := strings.TrimSpace(r.URL.Query().Get("source"))
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))

	s.mu.RLock()
	defer s.mu.RUnlock()

	out := make([]DeliveryLog, 0, len(s.state.Logs))
	isAdmin := user.Role == "super_admin" || user.Role == "admin"
	for _, l := range s.state.Logs {
		if !isAdmin && l.UserID != user.ID {
			continue
		}
		if statusFilter != "" && l.Status != statusFilter {
			continue
		}
		if channelFilter != "" && l.ChannelUsed != channelFilter {
			continue
		}
		if sourceFilter != "" && l.Source != sourceFilter {
			continue
		}
		if q != "" &&
			!strings.Contains(strings.ToLower(l.Title), q) &&
			!strings.Contains(strings.ToLower(l.Recipient), q) &&
			!strings.Contains(strings.ToLower(l.RequestID), q) {
			continue
		}
		out = append(out, l)
	}
	writeJSON(w, http.StatusOK, map[string]any{"logs": out})
}

func toChannelDTO(c StoredChannel) ChannelDTO {
	cfg := c.Config
	if cfg == nil {
		cfg = map[string]string{}
	}
	return ChannelDTO{
		ID:           c.ID,
		Name:         c.Name,
		Type:         c.Type,
		Enabled:      c.Enabled,
		IsDefault:    c.IsDefault,
		Config:       cfg,
		HasSecret:    c.SecretValue != "",
		LastTestedAt: c.LastTestedAt,
		LastStatus:   c.LastStatus,
		TotalSent:    c.TotalSent,
		CreatedAt:    c.CreatedAt,
	}
}

func (s *Server) handleChannelsCollection(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		s.mu.RLock()
		out := make([]ChannelDTO, 0, len(s.state.Channels))
		for _, c := range s.state.Channels {
			out = append(out, toChannelDTO(c))
		}
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{"channels": out})
	case http.MethodPost:
		var req struct {
			Name        string            `json:"name"`
			Type        string            `json:"type"`
			Enabled     *bool             `json:"enabled"`
			IsDefault   bool              `json:"isDefault"`
			Config      map[string]string `json:"config"`
			SecretValue string            `json:"secretValue"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.Type) == "" {
			writeError(w, http.StatusBadRequest, "Channel name and type are required")
			return
		}
		if err := channel.ValidateConfigURLs(req.Config); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		enabled := true
		if req.Enabled != nil {
			enabled = *req.Enabled
		}
		ch := StoredChannel{
			ID:          "ch_" + randomHex(6),
			Name:        strings.TrimSpace(req.Name),
			Type:        strings.TrimSpace(req.Type),
			Enabled:     enabled,
			IsDefault:   req.IsDefault,
			Config:      req.Config,
			SecretValue: req.SecretValue,
			CreatedAt:   time.Now().UTC().Format(time.RFC3339),
		}
		s.mu.Lock()
		if ch.IsDefault {
			for i := range s.state.Channels {
				s.state.Channels[i].IsDefault = false
			}
		}
		s.state.Channels = append(s.state.Channels, ch)
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{"channel": toChannelDTO(ch)})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleChannelItem(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/channels/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	id := parts[0]

	if len(parts) == 2 && parts[1] == "test" && r.Method == http.MethodPost {
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Channels {
			if s.state.Channels[i].ID == id {
				ch := &s.state.Channels[i]
				now := time.Now().UTC().Format(time.RFC3339)
				if ch.Type != "smtp" && ch.Type != "webpush" {
					if err := channel.DispatchChannel(r.Context(), ch.Type, ch.Config, ch.SecretValue, "[notify] Channel Verification", "Channel connectivity test from notify console.", "normal"); err != nil {
						ch.LastTestedAt = now
						ch.LastStatus = "error"
						_ = s.saveStateLocked()
						writeJSON(w, http.StatusOK, map[string]any{"ok": false, "detail": err.Error()})
						return
					}
				}
				ch.LastTestedAt = now
				ch.LastStatus = "ok"
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "detail": fmt.Sprintf("Channel %s verified", ch.Name)})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Channel not found")
		return
	}

	switch r.Method {
	case http.MethodPut:
		var req struct {
			Name        *string           `json:"name"`
			Enabled     *bool             `json:"enabled"`
			IsDefault   *bool             `json:"isDefault"`
			Config      map[string]string `json:"config"`
			SecretValue string            `json:"secretValue"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if err := channel.ValidateConfigURLs(req.Config); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Channels {
			if s.state.Channels[i].ID == id {
				ch := &s.state.Channels[i]
				if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
					ch.Name = strings.TrimSpace(*req.Name)
				}
				if req.Enabled != nil {
					ch.Enabled = *req.Enabled
				}
				if req.IsDefault != nil {
					if *req.IsDefault {
						for j := range s.state.Channels {
							s.state.Channels[j].IsDefault = false
						}
					}
					ch.IsDefault = *req.IsDefault
				}
				if req.Config != nil {
					ch.Config = req.Config
				}
				if req.SecretValue != "" {
					ch.SecretValue = req.SecretValue
				}
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"channel": toChannelDTO(*ch)})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Channel not found")
	case http.MethodDelete:
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Channels {
			if s.state.Channels[i].ID == id {
				s.state.Channels = append(s.state.Channels[:i], s.state.Channels[i+1:]...)
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"ok": true})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Channel not found")
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func toSMTPRelayDTO(rel StoredSMTPRelay) SMTPRelayDTO {
	return SMTPRelayDTO{
		ID:                  rel.ID,
		Name:                rel.Name,
		Provider:            rel.Provider,
		Host:                rel.Host,
		Port:                rel.Port,
		Username:            rel.Username,
		HasPassword:         rel.Password != "",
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
		ResetTimezone:       rel.ResetTimezone,
		LastDailyResetAt:    rel.LastDailyResetAt,
		LastMonthlyResetAt:  rel.LastMonthlyResetAt,
		MaxRetries:          rel.MaxRetries,
		RetryBackoffMs:      rel.RetryBackoffMs,
		Enabled:             rel.Enabled,
		Status:              rel.Status,
		ConsecutiveFailures: rel.ConsecutiveFailures,
		LastError:           rel.LastError,
		LastUsedAt:          rel.LastUsedAt,
	}
}

func (s *Server) handleSMTPCollection(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		s.mu.RLock()
		relays := make([]SMTPRelayDTO, 0, len(s.state.Relays))
		for _, rel := range s.state.Relays {
			relays = append(relays, toSMTPRelayDTO(rel))
		}
		alerts := make([]RelayIncidentAlert, 0, len(s.state.RelayAlerts))
		alerts = append(alerts, s.state.RelayAlerts...)
		queue := make([]SMTPQueueItem, 0, len(s.state.SMTPQueue))
		queue = append(queue, s.state.SMTPQueue...)
		strategy := s.cfg.SMTPStrategy
		inbound := s.cfg.SMTPInbound
		alertPolicy := s.cfg.RelayAlertPolicy
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"strategy":      strategy,
			"relays":        relays,
			"inboundConfig": inbound,
			"alertPolicy":   alertPolicy,
			"alerts":        alerts,
			"queue":         queue,
		})
	case http.MethodPost:
		var req StoredSMTPRelay
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.Host) == "" || req.Port <= 0 || strings.TrimSpace(req.FromAddress) == "" {
			writeError(w, http.StatusBadRequest, "Name, host, port, and sender address are required")
			return
		}
		req.ID = "smtp_" + randomHex(6)
		if req.Provider == "" {
			req.Provider = "custom"
		}
		if req.TLSMode == "" {
			req.TLSMode = "starttls"
		}
		if req.Priority <= 0 {
			req.Priority = 10
		}
		if req.Weight <= 0 {
			req.Weight = 1
		}
		if req.MonthlyResetDay < 1 || req.MonthlyResetDay > 28 {
			req.MonthlyResetDay = 1
		}
		if req.ResetTimezone == "" {
			req.ResetTimezone = "UTC"
		}
		if req.RetryBackoffMs <= 0 {
			req.RetryBackoffMs = 250
		}
		req.Status = "healthy"
		if !req.Enabled {
			req.Status = "disabled"
		}
		s.mu.Lock()
		s.state.Relays = append(s.state.Relays, req)
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{"relay": toSMTPRelayDTO(req)})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleSMTPStrategy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req struct {
		Strategy string `json:"strategy"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	if req.Strategy != "failover" && req.Strategy != "weighted_round_robin" && req.Strategy != "least_used" {
		writeError(w, http.StatusBadRequest, "Invalid SMTP routing strategy")
		return
	}
	s.mu.Lock()
	s.cfg.SMTPStrategy = req.Strategy
	_ = s.saveConfigLocked()
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"strategy": req.Strategy})
}

func (s *Server) handleSMTPItem(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/smtp/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	id := parts[0]

	if len(parts) == 2 && parts[1] == "test" && r.Method == http.MethodPost {
		s.mu.RLock()
		var target *StoredSMTPRelay
		for i := range s.state.Relays {
			if s.state.Relays[i].ID == id {
				cp := s.state.Relays[i]
				target = &cp
				break
			}
		}
		s.mu.RUnlock()
		if target == nil {
			writeError(w, http.StatusNotFound, "SMTP relay not found")
			return
		}
		pool := smtppool.NewPool(smtppool.StrategyFailover, []*smtppool.Relay{{
			ID:             target.ID,
			Name:           target.Name,
			Host:           target.Host,
			Port:           target.Port,
			Username:       target.Username,
			Password:       target.Password,
			FromAddress:    target.FromAddress,
			TLSMode:        target.TLSMode,
			Priority:       1,
			Weight:         1,
			MaxRetries:     0,
			RetryBackoffMs: 100,
			Enabled:        true,
		}})
		_, _, err := pool.Send(r.Context(), target.FromAddress, "[notify] SMTP Relay Verification", "SMTP relay connectivity test succeeded.")
		if err != nil {
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "detail": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "detail": fmt.Sprintf("SMTP relay %s (%s:%d) verified", target.Name, target.Host, target.Port)})
		return
	}

	switch r.Method {
	case http.MethodPut:
		var req map[string]any
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Relays {
			if s.state.Relays[i].ID == id {
				rel := &s.state.Relays[i]
				if v, ok := req["name"].(string); ok && strings.TrimSpace(v) != "" {
					rel.Name = strings.TrimSpace(v)
				}
				if v, ok := req["host"].(string); ok && strings.TrimSpace(v) != "" {
					rel.Host = strings.TrimSpace(v)
				}
				if v, ok := req["port"].(float64); ok && v > 0 {
					rel.Port = int(v)
				}
				if v, ok := req["username"].(string); ok {
					rel.Username = strings.TrimSpace(v)
				}
				if v, ok := req["password"].(string); ok && v != "" {
					rel.Password = v
				}
				if v, ok := req["fromAddress"].(string); ok && strings.TrimSpace(v) != "" {
					rel.FromAddress = strings.TrimSpace(v)
				}
				if v, ok := req["priority"].(float64); ok {
					rel.Priority = int(v)
				}
				if v, ok := req["weight"].(float64); ok {
					rel.Weight = int(v)
				}
				if v, ok := req["dailyLimit"].(float64); ok {
					rel.DailyLimit = int(v)
				}
				if v, ok := req["monthlyLimit"].(float64); ok {
					rel.MonthlyLimit = int(v)
				}
				if v, ok := req["enabled"].(bool); ok {
					rel.Enabled = v
					if v {
						rel.Status = "healthy"
					} else {
						rel.Status = "disabled"
					}
				}
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"relay": toSMTPRelayDTO(*rel)})
				return
			}
		}
		writeError(w, http.StatusNotFound, "SMTP relay not found")
	case http.MethodDelete:
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Relays {
			if s.state.Relays[i].ID == id {
				s.state.Relays = append(s.state.Relays[:i], s.state.Relays[i+1:]...)
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"ok": true})
				return
			}
		}
		writeError(w, http.StatusNotFound, "SMTP relay not found")
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleGroupsCollection(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		s.mu.RLock()
		out := make([]UserGroup, len(s.state.Groups))
		for i, g := range s.state.Groups {
			count := 0
			for _, u := range s.state.Users {
				if u.GroupID == g.ID {
					count++
				}
			}
			g.MemberCount = count
			out[i] = g
		}
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{"groups": out})
	case http.MethodPost:
		var req UserGroup
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if strings.TrimSpace(req.Name) == "" {
			writeError(w, http.StatusBadRequest, "Group name is required")
			return
		}
		req.ID = "grp_" + randomHex(6)
		if req.Slug == "" {
			req.Slug = strings.ToLower(strings.ReplaceAll(strings.TrimSpace(req.Name), " ", "-"))
		}
		if len(req.AllowedChannels) == 0 {
			req.AllowedChannels = []string{"smtp"}
		}
		req.CreatedAt = time.Now().UTC().Format(time.RFC3339)
		s.mu.Lock()
		s.state.Groups = append(s.state.Groups, req)
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{"group": req})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleGroupItem(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	id := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/groups/"), "/")
	if r.Method == http.MethodDelete {
		s.mu.Lock()
		defer s.mu.Unlock()
		if len(s.state.Groups) <= 1 {
			writeError(w, http.StatusBadRequest, "Cannot delete the last user group")
			return
		}
		for i := range s.state.Groups {
			if s.state.Groups[i].ID == id {
				s.state.Groups = append(s.state.Groups[:i], s.state.Groups[i+1:]...)
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"ok": true})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Group not found")
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "method not allowed")
}

func (s *Server) handleUsersCollection(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		s.mu.RLock()
		out := make([]UserAccountDTO, 0, len(s.state.Users))
		for _, u := range s.state.Users {
			out = append(out, s.userDTOLocked(u))
		}
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{"users": out})
	case http.MethodPost:
		var req struct {
			Username          string   `json:"username"`
			Email             string   `json:"email"`
			DisplayName       string   `json:"displayName"`
			Password          string   `json:"password"`
			Role              string   `json:"role"`
			GroupID           string   `json:"groupId"`
			PreferredChannels []string `json:"preferredChannels"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if strings.TrimSpace(req.Username) == "" || strings.TrimSpace(req.Email) == "" || len(req.Password) < 8 {
			writeError(w, http.StatusBadRequest, "Username, email, and password (min 8 chars) are required")
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Password hashing failed")
			return
		}
		rawKey, prefix, masked, keyHash := generateAPIKey()
		role := req.Role
		if role == "" {
			role = "member"
		}
		displayName := strings.TrimSpace(req.DisplayName)
		if displayName == "" {
			displayName = strings.TrimSpace(req.Username)
		}
		s.mu.Lock()
		groupID := req.GroupID
		if groupID == "" && len(s.state.Groups) > 0 {
			groupID = s.state.Groups[0].ID
		}
		u := StoredUser{
			ID:                "usr_" + randomHex(6),
			Username:          strings.TrimSpace(req.Username),
			Email:             strings.TrimSpace(req.Email),
			DisplayName:       displayName,
			PasswordHash:      string(hash),
			Role:              role,
			GroupID:           groupID,
			PreferredChannels: req.PreferredChannels,
			APIKeyPrefix:      prefix,
			APIKeyMasked:      masked,
			APIKeyHash:        keyHash,
			Status:            "active",
			OIDCProvider:      "local",
			HasLocalPassword:  true,
			OAuthIdentities:   []OAuthIdentity{},
			CreatedAt:         time.Now().UTC().Format(time.RFC3339),
		}
		s.state.Users = append(s.state.Users, u)
		_ = s.saveStateLocked()
		dto := s.userDTOLocked(u)
		s.mu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{"user": dto, "apiKey": rawKey})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleUserItem(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/users/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	id := parts[0]

	if len(parts) == 2 && parts[1] == "rotate-key" && r.Method == http.MethodPost {
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == id {
				rawKey, prefix, masked, keyHash := generateAPIKey()
				s.state.Users[i].APIKeyPrefix = prefix
				s.state.Users[i].APIKeyMasked = masked
				s.state.Users[i].APIKeyHash = keyHash
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"user": s.userDTOLocked(s.state.Users[i]), "apiKey": rawKey})
				return
			}
		}
		writeError(w, http.StatusNotFound, "User not found")
		return
	}

	if len(parts) == 3 && parts[1] == "identities" && r.Method == http.MethodDelete {
		identID := parts[2]
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == id {
				u := &s.state.Users[i]
				if !u.HasLocalPassword && len(u.OAuthIdentities) <= 1 {
					writeError(w, http.StatusBadRequest, "Cannot unlink sole login identity")
					return
				}
				next := make([]OAuthIdentity, 0, len(u.OAuthIdentities))
				for _, oid := range u.OAuthIdentities {
					if oid.ID != identID {
						next = append(next, oid)
					}
				}
				u.OAuthIdentities = next
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"user": s.userDTOLocked(*u)})
				return
			}
		}
		writeError(w, http.StatusNotFound, "User not found")
		return
	}

	if r.Method == http.MethodPut {
		var req struct {
			Status  string `json:"status"`
			GroupID string `json:"groupId"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == id {
				if req.Status == "active" || req.Status == "locked" {
					s.state.Users[i].Status = req.Status
				}
				if req.GroupID != "" {
					s.state.Users[i].GroupID = req.GroupID
				}
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"user": s.userDTOLocked(s.state.Users[i])})
				return
			}
		}
		writeError(w, http.StatusNotFound, "User not found")
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "method not allowed")
}

func (s *Server) handleSystem(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		s.mu.Lock()
		s.scanBackupsLocked()
		sys := s.systemDTOLocked()
		backups := make([]BackupRecord, 0, len(s.state.Backups))
		backups = append(backups, s.state.Backups...)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"system": sys, "backups": backups})
	case http.MethodPut:
		var req struct {
			IssuerURL           *string `json:"issuerUrl"`
			RedisAddr           *string `json:"redisAddr"`
			RedisUsername       *string `json:"redisUsername"`
			RedisPassword       *string `json:"redisPassword"`
			RedisDB             *int    `json:"redisDb"`
			RedisTLS            *bool   `json:"redisTls"`
			BackupRetentionDays *int    `json:"backupRetentionDays"`
			BackupIntervalHours *int    `json:"backupIntervalHours"`
			OAuth               *struct {
				Issuer                   string `json:"issuer"`
				ClientID                 string `json:"clientId"`
				ClientSecret             string `json:"clientSecret"`
				RedirectURI              string `json:"redirectUri"`
				AllowNewUserRegistration *bool  `json:"allowNewUserRegistration"`
			} `json:"oauth"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		s.mu.Lock()
		if req.IssuerURL != nil && strings.TrimSpace(*req.IssuerURL) != "" {
			s.cfg.IssuerURL = strings.TrimRight(strings.TrimSpace(*req.IssuerURL), "/")
		}
		redisChanged := false
		if req.RedisAddr != nil {
			trimmed := strings.TrimSpace(*req.RedisAddr)
			// Avoid overwriting stored URL with masked placeholder unless user changed it
			if trimmed != cache.MaskRedisAddr(s.cfg.Redis.Addr) {
				s.cfg.Redis.Addr = trimmed
			}
			if trimmed == "" {
				s.cfg.Redis = cache.RedisConfig{}
			}
			redisChanged = true
		}
		if req.RedisUsername != nil {
			s.cfg.Redis.Username = strings.TrimSpace(*req.RedisUsername)
			redisChanged = true
		}
		if req.RedisPassword != nil && *req.RedisPassword != "" {
			s.cfg.Redis.Password = *req.RedisPassword
			redisChanged = true
		}
		if req.RedisDB != nil && *req.RedisDB >= 0 && *req.RedisDB <= 15 {
			s.cfg.Redis.DB = *req.RedisDB
			redisChanged = true
		}
		if req.RedisTLS != nil {
			s.cfg.Redis.TLS = *req.RedisTLS
			redisChanged = true
		}
		if req.BackupRetentionDays != nil && *req.BackupRetentionDays > 0 {
			s.cfg.BackupRetentionDays = *req.BackupRetentionDays
		}
		if req.BackupIntervalHours != nil && *req.BackupIntervalHours > 0 {
			s.cfg.BackupIntervalHours = *req.BackupIntervalHours
		}
		if req.OAuth != nil {
			s.cfg.OAuthIssuer = strings.TrimRight(strings.TrimSpace(req.OAuth.Issuer), "/")
			s.cfg.OAuthClientID = strings.TrimSpace(req.OAuth.ClientID)
			if req.OAuth.ClientSecret != "" {
				s.cfg.OAuthClientSecret = req.OAuth.ClientSecret
			}
			s.cfg.OAuthRedirectURI = strings.TrimSpace(req.OAuth.RedirectURI)
			if req.OAuth.AllowNewUserRegistration != nil {
				s.cfg.AllowNewUserReg = *req.OAuth.AllowNewUserRegistration
			}
		}
		nextRedis := s.cfg.Redis
		_ = s.saveConfigLocked()
		s.mu.Unlock()

		if redisChanged && s.cache != nil {
			_ = s.cache.ConfigureRedis(r.Context(), nextRedis)
		}

		s.mu.RLock()
		sys := s.systemDTOLocked()
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{"system": sys})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleSystemTestRedis(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req setupRedisRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	s.mu.RLock()
	stored := s.cfg.Redis
	s.mu.RUnlock()

	addr := strings.TrimSpace(req.RedisAddr)
	if addr == cache.MaskRedisAddr(stored.Addr) && stored.Addr != "" {
		addr = stored.Addr
	}
	password := req.RedisPassword
	if password == "" && addr == stored.Addr {
		password = stored.Password
	}
	s.runRedisTestResponse(w, r.Context(), cache.RedisConfig{
		Addr:     addr,
		Username: strings.TrimSpace(req.RedisUsername),
		Password: password,
		DB:       req.RedisDB,
		TLS:      req.RedisTLS,
	})
}

func (s *Server) handleSystemBackup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if _, _, ok := s.authenticateRequest(r, false); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	path, err := s.RunScheduledBackup(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, fmt.Sprintf("Backup failed: %v", err))
		return
	}
	s.mu.RLock()
	var latest BackupRecord
	if len(s.state.Backups) > 0 {
		latest = s.state.Backups[len(s.state.Backups)-1]
	} else {
		latest = BackupRecord{
			ID:        "bak_" + randomHex(4),
			Filename:  path,
			DBDriver:  s.cfg.DBDriver,
			CreatedAt: time.Now().UTC().Format(time.RFC3339),
			Status:    "completed",
		}
	}
	s.mu.RUnlock()
	writeJSON(w, http.StatusOK, map[string]any{"backup": latest})
}

func (s *Server) handleNotifyDispatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Valid API key or session required")
		return
	}
	var req struct {
		Title     string   `json:"title"`
		Content   string   `json:"content"`
		Priority  string   `json:"priority"`
		Recipient string   `json:"recipient"`
		Channels  []string `json:"channels"`
		Source    string   `json:"source"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	if strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.Content) == "" {
		writeError(w, http.StatusBadRequest, "Both title and content are required")
		return
	}
	source := req.Source
	if source == "" {
		source = "api"
	}
	priority := req.Priority
	if priority == "" {
		priority = "normal"
	}
	s.dispatchForActor(w, r, actor, source, strings.TrimSpace(req.Title), strings.TrimSpace(req.Content), priority, strings.TrimSpace(req.Recipient), req.Channels)
}

func (s *Server) dispatchForActor(w http.ResponseWriter, r *http.Request, actor StoredUser, source, title, content, priority, recipient string, targets []string) {
	if recipient == "" {
		recipient = actor.Email
	}
	if len(targets) == 0 {
		targets = actor.PreferredChannels
	}
	if len(targets) == 0 {
		targets = []string{"smtp"}
	}

	s.mu.RLock()
	relays := append([]StoredSMTPRelay(nil), s.state.Relays...)
	channels := append([]StoredChannel(nil), s.state.Channels...)
	strategy := s.cfg.SMTPStrategy
	groupName := ""
	for _, g := range s.state.Groups {
		if g.ID == actor.GroupID {
			groupName = g.Name
			break
		}
	}
	s.mu.RUnlock()

	now := time.Now().UTC().Format(time.RFC3339)
	reqID := "req_" + randomHex(6)
	logs := make([]DeliveryLog, 0, len(targets))
	anyOK := false

	for _, chType := range targets {
		entry := DeliveryLog{
			ID:                "log_" + randomHex(6),
			RequestID:         reqID,
			Source:            source,
			UserID:            actor.ID,
			Username:          actor.Username,
			GroupID:           actor.GroupID,
			GroupName:         groupName,
			Title:             title,
			Content:           content,
			Priority:          priority,
			Recipient:         recipient,
			ChannelsRequested: targets,
			ChannelUsed:       chType,
			ChannelName:       chType,
			Status:            "failed",
			Attempts:          []DeliveryAttempt{},
			CreatedAt:         now,
		}

		if chType == "smtp" {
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
			relayUsed, attempts, err := pool.Send(r.Context(), recipient, title, content)
			for _, a := range attempts {
				entry.Attempts = append(entry.Attempts, DeliveryAttempt{
					Attempt:   a.Attempt,
					Target:    a.Target,
					Status:    a.Status,
					LatencyMs: a.LatencyMs,
					Detail:    a.Detail,
					Timestamp: now,
				})
			}
			if err == nil {
				entry.Status = "delivered"
				entry.SMTPRelayUsed = relayUsed
				anyOK = true
			} else if len(entry.Attempts) == 0 {
				entry.Attempts = append(entry.Attempts, DeliveryAttempt{
					Attempt:   1,
					Target:    "SMTP Pool",
					Status:    "failed",
					Detail:    err.Error(),
					Timestamp: now,
				})
			}
		} else {
			var matched *StoredChannel
			for i := range channels {
				if channels[i].Enabled && (channels[i].Type == chType || channels[i].ID == chType) {
					matched = &channels[i]
					break
				}
			}
			if matched == nil {
				entry.Attempts = append(entry.Attempts, DeliveryAttempt{
					Attempt:   1,
					Target:    chType,
					Status:    "failed",
					Detail:    "No enabled channel configured for type " + chType,
					Timestamp: now,
				})
			} else {
				entry.ChannelUsed = matched.Type
				entry.ChannelName = matched.Name
				start := time.Now()
				err := channel.DispatchChannel(r.Context(), matched.Type, matched.Config, matched.SecretValue, title, content, priority)
				if err == nil {
					entry.Status = "delivered"
					anyOK = true
					entry.Attempts = append(entry.Attempts, DeliveryAttempt{
						Attempt:   1,
						Target:    matched.Name,
						Status:    "success",
						LatencyMs: time.Since(start).Milliseconds(),
						Detail:    "200 OK",
						Timestamp: now,
					})
				} else {
					entry.Attempts = append(entry.Attempts, DeliveryAttempt{
						Attempt:   1,
						Target:    matched.Name,
						Status:    "failed",
						LatencyMs: time.Since(start).Milliseconds(),
						Detail:    err.Error(),
						Timestamp: now,
					})
				}
			}
		}
		logs = append(logs, entry)
	}

	s.mu.Lock()
	s.state.Logs = append(logs, s.state.Logs...)
	if len(s.state.Logs) > 500 {
		s.state.Logs = s.state.Logs[:500]
	}
	_ = s.saveStateLocked()
	s.mu.Unlock()

	status := http.StatusOK
	if !anyOK {
		status = http.StatusUnprocessableEntity
	}
	writeJSON(w, status, map[string]any{
		"ok":        anyOK,
		"requestId": reqID,
		"logs":      logs,
	})
}

func (s *Server) handleMCP(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, true); !ok {
		writeError(w, http.StatusUnauthorized, "Valid API key or session required")
		return
	}
	mcp.Handler(w, r)
}
