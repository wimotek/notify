package api

import (
	"context"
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

	// User Self-Service Portal, Routing Rules, Inbound Webhook & Web Push
	mux.HandleFunc("/api/me/portal", s.handleMePortal)
	mux.HandleFunc("/api/me/preferences", s.handleMePreferences)
	mux.HandleFunc("/api/me/routing-rules", s.handleMeRoutingRules)
	mux.HandleFunc("/api/me/sendkey/test", s.handleMeSendKeyTest)
	mux.HandleFunc("/api/me/rotate-sendkey", s.handleMeRotateSendKey)
	mux.HandleFunc("/api/me/rotate-apikey", s.handleMeRotateAPIKey)
	mux.HandleFunc("/api/me/rotate-webhook", s.handleMeRotateWebhook)
	mux.HandleFunc("/api/me/webhook-secret", s.handleMeWebhookSecret)
	mux.HandleFunc("/api/me/webhook/test", s.handleMeWebhookTest)
	mux.HandleFunc("/api/me/smtp-credentials", s.handleMeSMTPCredentials)
	mux.HandleFunc("/api/me/smtp-credentials/", s.handleMeSMTPCredentials)
	mux.HandleFunc("/api/webpush/vapid-public-key", s.handleWebPushVAPID)
	mux.HandleFunc("/api/me/webpush/", s.handleMeWebPush)

	// Zero-Header Push Key & Inbound Webhook Ingestion
	mux.HandleFunc("/send/", s.handleSendKeyDispatch)
	mux.HandleFunc("/webhook/", s.handleWebhookDispatch)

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

	// System & Backups & Redis Test & OAuth Verification
	mux.HandleFunc("/api/system", s.handleSystem)
	mux.HandleFunc("/api/system/oauth/test", s.handleSystemOAuthTest)
	mux.HandleFunc("/api/system/oauth/enable", s.handleSystemOAuthEnable)
	mux.HandleFunc("/api/system/backups", s.handleSystemBackup)
	mux.HandleFunc("/api/system/test-redis", s.handleSystemTestRedis)

	// IFTTT-Style Automation Foundation (Services, Templates, Applets & Quotas)
	mux.HandleFunc("/api/automation/overview", s.handleAutomationOverview)
	mux.HandleFunc("/api/services/validate", s.handleServicesValidate)
	mux.HandleFunc("/api/services", s.handleServicesCollection)
	mux.HandleFunc("/api/services/", s.handleServiceItem)
	mux.HandleFunc("/api/templates", s.handleTemplatesCollection)
	mux.HandleFunc("/api/templates/", s.handleTemplateItem)
	mux.HandleFunc("/api/applets/from-recipe", s.handleAppletFromRecipe)
	mux.HandleFunc("/api/applets", s.handleAppletsCollection)
	mux.HandleFunc("/api/applets/", s.handleAppletItem)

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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if !isAdminUser(actor) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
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
		if c.OwnerUserID == "" && c.Enabled {
			activeChannels++
		}
	}
	healthyRelays, totalSysRelays, dailyUsed, dailyCap, monthlyUsed, monthlyCap := 0, 0, 0, 0, 0, 0
	for _, rel := range s.state.Relays {
		if rel.OwnerUserID != "" {
			continue
		}
		totalSysRelays++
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

	todayPrefix := now.Format("2006-01-02")
	activeApplets := 0
	for _, app := range s.state.Applets {
		if app.Enabled {
			activeApplets++
		}
	}
	appletRunsToday := 0
	for _, run := range s.state.AppletRuns {
		if strings.HasPrefix(run.StartedAt, todayPrefix) {
			appletRunsToday++
		}
	}

	writeJSON(w, http.StatusOK, DashboardSummary{
		TotalSent24h:        total,
		SuccessRate:         rate,
		ActiveChannels:      activeChannels,
		HealthyRelays:       healthyRelays,
		TotalRelays:         totalSysRelays,
		DailySMTPUsed:       dailyUsed,
		DailySMTPCapacity:   dailyCap,
		MonthlySMTPUsed:     monthlyUsed,
		MonthlySMTPCapacity: monthlyCap,
		QueuedSMTPCount:     queuedSMTP,
		UnackRelayAlerts:    unackAlerts,
		HourlySeries:        hourly,
		ChannelBreakdown:    breakdown,
		RecentLogs:          recent,
		ActiveApplets:       activeApplets,
		TotalServices:       len(s.state.Services),
		AppletRunsToday:     appletRunsToday,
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

func canManageChannelLocked(actor StoredUser, ch StoredChannel) bool {
	if ch.OwnerUserID != "" {
		return ch.OwnerUserID == actor.ID
	}
	return isAdminUser(actor)
}

func canManageRelayLocked(actor StoredUser, rel StoredSMTPRelay) bool {
	if rel.OwnerUserID != "" {
		return rel.OwnerUserID == actor.ID
	}
	return isAdminUser(actor)
}

func canUseSystemSMTPLocked(actor StoredUser) bool {
	return isAdminUser(actor) || actor.AllowSystemSMTPPool
}

func (s *Server) systemSMTPAccessForUserLocked(actor StoredUser) SystemSMTPAccess {
	healthy, total := 0, 0
	for _, rel := range s.state.Relays {
		if rel.OwnerUserID != "" {
			continue
		}
		total++
		if rel.Enabled && rel.Status == "healthy" {
			healthy++
		}
	}
	return SystemSMTPAccess{
		Allowed:           canUseSystemSMTPLocked(actor),
		HealthyRelayCount: healthy,
		TotalRelayCount:   total,
	}
}

func toChannelDTO(c StoredChannel) ChannelDTO {
	cfg := c.Config
	if cfg == nil {
		cfg = map[string]string{}
	}
	return ChannelDTO{
		ID:           c.ID,
		OwnerUserID:  c.OwnerUserID,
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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		scope := strings.TrimSpace(r.URL.Query().Get("scope"))
		if !isAdminUser(actor) {
			scope = "personal"
		} else if scope != "personal" {
			scope = "system"
		}
		s.mu.RLock()
		out := make([]ChannelDTO, 0)
		for _, c := range s.state.Channels {
			if scope == "personal" {
				if c.OwnerUserID == actor.ID {
					out = append(out, toChannelDTO(c))
				}
			} else {
				if c.OwnerUserID == "" {
					out = append(out, toChannelDTO(c))
				}
			}
		}
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{"scope": scope, "channels": out})
	case http.MethodPost:
		var req struct {
			Scope       string            `json:"scope"`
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
		ownerID := actor.ID
		if isAdminUser(actor) && strings.TrimSpace(req.Scope) != "personal" {
			ownerID = ""
		}
		ch := StoredChannel{
			ID:          "ch_" + randomHex(6),
			OwnerUserID: ownerID,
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
				if s.state.Channels[i].OwnerUserID == ownerID {
					s.state.Channels[i].IsDefault = false
				}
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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/channels/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	id := parts[0]

	if len(parts) == 2 && parts[1] == "test" && r.Method == http.MethodPost {
		s.mu.RLock()
		var targetCh *StoredChannel
		for i := range s.state.Channels {
			if s.state.Channels[i].ID == id {
				cp := s.state.Channels[i]
				targetCh = &cp
				break
			}
		}
		hasEnabledRelay := s.hasEnabledSMTPForUserLocked(actor)
		s.mu.RUnlock()
		if targetCh == nil {
			writeError(w, http.StatusNotFound, "Channel not found")
			return
		}
		if !canManageChannelLocked(actor, *targetCh) {
			writeError(w, http.StatusForbidden, "You do not have permission to test this channel")
			return
		}

		now := time.Now().UTC().Format(time.RFC3339)
		testOK := true
		testDetail := fmt.Sprintf("Channel %s verified", targetCh.Name)

		switch targetCh.Type {
		case "webpush":
			delivered, attempts := s.dispatchWebPushToUser(
				r.Context(),
				actor.ID,
				"[notify] Web Push Test",
				"Channel connectivity test from notify console.",
				"high",
				"test_"+randomHex(4),
				"test",
			)
			if delivered > 0 {
				testOK = true
				testDetail = fmt.Sprintf("Delivered to %d/%d subscribed Web Push device(s)", delivered, len(attempts))
			} else {
				testOK = false
				if len(attempts) > 0 {
					testDetail = attempts[0].Detail
				} else {
					testDetail = "No subscribed Web Push devices registered"
				}
			}
		case "smtp":
			if !hasEnabledRelay {
				testOK = false
				testDetail = "No enabled SMTP relay configured (add a personal relay or request system pool access)"
			} else {
				testOK = true
				testDetail = fmt.Sprintf("SMTP pool channel %s ready", targetCh.Name)
			}
		default:
			if err := channel.DispatchChannel(r.Context(), targetCh.Type, targetCh.Config, targetCh.SecretValue, "[notify] Channel Verification", "Channel connectivity test from notify console.", "normal"); err != nil {
				testOK = false
				testDetail = err.Error()
			}
		}

		s.mu.Lock()
		for i := range s.state.Channels {
			if s.state.Channels[i].ID == id {
				s.state.Channels[i].LastTestedAt = now
				if testOK {
					s.state.Channels[i].LastStatus = "ok"
				} else {
					s.state.Channels[i].LastStatus = "error"
				}
				_ = s.saveStateLocked()
				break
			}
		}
		s.mu.Unlock()

		writeJSON(w, http.StatusOK, map[string]any{"ok": testOK, "detail": testDetail})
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
				if !canManageChannelLocked(actor, *ch) {
					writeError(w, http.StatusForbidden, "You do not have permission to modify this channel")
					return
				}
				if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
					ch.Name = strings.TrimSpace(*req.Name)
				}
				if req.Enabled != nil {
					ch.Enabled = *req.Enabled
				}
				if req.IsDefault != nil {
					if *req.IsDefault {
						for j := range s.state.Channels {
							if s.state.Channels[j].OwnerUserID == ch.OwnerUserID {
								s.state.Channels[j].IsDefault = false
							}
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
				if !canManageChannelLocked(actor, s.state.Channels[i]) {
					writeError(w, http.StatusForbidden, "You do not have permission to delete this channel")
					return
				}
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
	domains := rel.VerifiedDomains
	if domains == nil {
		domains = []string{}
	}
	return SMTPRelayDTO{
		ID:                    rel.ID,
		OwnerUserID:           rel.OwnerUserID,
		Name:                  rel.Name,
		Provider:              rel.Provider,
		Host:                  rel.Host,
		Port:                  rel.Port,
		Username:              rel.Username,
		HasPassword:           rel.Password != "",
		FromAddress:           rel.FromAddress,
		FromName:              rel.FromName,
		VerifiedDomains:       domains,
		SenderRewriteOverride: rel.SenderRewriteOverride,
		TLSMode:               rel.TLSMode,
		Priority:              rel.Priority,
		Weight:                rel.Weight,
		DailyLimit:            rel.DailyLimit,
		MonthlyLimit:          rel.MonthlyLimit,
		UsedToday:             rel.UsedToday,
		UsedThisMonth:         rel.UsedThisMonth,
		DailyResetHourUTC:     rel.DailyResetHourUTC,
		DailyResetMinuteUTC:   rel.DailyResetMinuteUTC,
		MonthlyResetDay:       rel.MonthlyResetDay,
		ResetTimezone:         rel.ResetTimezone,
		LastDailyResetAt:      rel.LastDailyResetAt,
		LastMonthlyResetAt:    rel.LastMonthlyResetAt,
		MaxRetries:            rel.MaxRetries,
		RetryBackoffMs:        rel.RetryBackoffMs,
		Enabled:               rel.Enabled,
		Status:                rel.Status,
		ConsecutiveFailures:   rel.ConsecutiveFailures,
		LastError:             rel.LastError,
		LastUsedAt:            rel.LastUsedAt,
	}
}

func (s *Server) handleSMTPCollection(w http.ResponseWriter, r *http.Request) {
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		scope := strings.TrimSpace(r.URL.Query().Get("scope"))
		if !isAdminUser(actor) {
			scope = "personal"
		} else if scope != "personal" {
			scope = "system"
		}
		s.mu.RLock()
		access := s.systemSMTPAccessForUserLocked(actor)
		relays := make([]SMTPRelayDTO, 0)
		for _, rel := range s.state.Relays {
			if scope == "personal" {
				if rel.OwnerUserID == actor.ID {
					relays = append(relays, toSMTPRelayDTO(rel))
				}
			} else {
				if rel.OwnerUserID == "" {
					relays = append(relays, toSMTPRelayDTO(rel))
				}
			}
		}
		if scope == "personal" {
			personalStrat := actor.PersonalSMTPStrategy
			if personalStrat == "" {
				personalStrat = "failover"
			}
			s.mu.RUnlock()
			writeJSON(w, http.StatusOK, map[string]any{
				"scope":            "personal",
				"strategy":         personalStrat,
				"relays":           relays,
				"systemSmtpAccess": access,
			})
			return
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
			"scope":            "system",
			"strategy":         strategy,
			"relays":           relays,
			"inboundConfig":    inbound,
			"alertPolicy":      alertPolicy,
			"alerts":           alerts,
			"queue":            queue,
			"systemSmtpAccess": access,
		})
	case http.MethodPost:
		var req struct {
			StoredSMTPRelay
			Scope string `json:"scope"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		relay := req.StoredSMTPRelay
		if strings.TrimSpace(relay.Name) == "" || strings.TrimSpace(relay.Host) == "" || relay.Port <= 0 || strings.TrimSpace(relay.FromAddress) == "" {
			writeError(w, http.StatusBadRequest, "Name, host, port, and sender address are required")
			return
		}
		ownerID := actor.ID
		if isAdminUser(actor) && strings.TrimSpace(req.Scope) != "personal" {
			ownerID = ""
		}
		relay.ID = "smtp_" + randomHex(6)
		relay.OwnerUserID = ownerID
		relay.Name = strings.TrimSpace(relay.Name)
		relay.Host = strings.TrimSpace(relay.Host)
		relay.FromAddress = strings.TrimSpace(relay.FromAddress)
		relay.FromName = strings.TrimSpace(relay.FromName)
		if relay.FromName == "" {
			relay.FromName = "Notify"
		}
		if relay.Provider == "" {
			relay.Provider = "custom"
		}
		if relay.TLSMode == "" {
			relay.TLSMode = "starttls"
		}
		if relay.Priority <= 0 {
			relay.Priority = 10
		}
		if relay.Weight <= 0 {
			relay.Weight = 1
		}
		if relay.MonthlyResetDay < 1 || relay.MonthlyResetDay > 28 {
			relay.MonthlyResetDay = 1
		}
		if relay.ResetTimezone == "" {
			relay.ResetTimezone = "UTC"
		}
		if relay.RetryBackoffMs <= 0 {
			relay.RetryBackoffMs = 250
		}
		relay.Status = "healthy"
		if !relay.Enabled {
			relay.Status = "disabled"
		}
		s.mu.Lock()
		s.state.Relays = append(s.state.Relays, relay)
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{"relay": toSMTPRelayDTO(relay)})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleSMTPStrategy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req struct {
		Scope    string `json:"scope"`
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
	if !isAdminUser(actor) || strings.TrimSpace(req.Scope) == "personal" {
		s.mu.Lock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == actor.ID {
				s.state.Users[i].PersonalSMTPStrategy = req.Strategy
				break
			}
		}
		_ = s.saveStateLocked()
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"scope": "personal", "strategy": req.Strategy})
		return
	}
	s.mu.Lock()
	s.cfg.SMTPStrategy = req.Strategy
	_ = s.saveConfigLocked()
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"scope": "system", "strategy": req.Strategy})
}

func (s *Server) handleSMTPItem(w http.ResponseWriter, r *http.Request) {
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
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
		if !canManageRelayLocked(actor, *target) {
			writeError(w, http.StatusForbidden, "You do not have permission to test this SMTP relay")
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
			FromName:       target.FromName,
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
				if !canManageRelayLocked(actor, *rel) {
					writeError(w, http.StatusForbidden, "You do not have permission to modify this SMTP relay")
					return
				}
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
				if v, ok := req["fromName"].(string); ok {
					rel.FromName = strings.TrimSpace(v)
				}
				if rawDomains, ok := req["verifiedDomains"]; ok {
					domains := make([]string, 0)
					switch dv := rawDomains.(type) {
					case []any:
						for _, item := range dv {
							if ds := strings.TrimSpace(fmt.Sprint(item)); ds != "" && ds != "<nil>" {
								domains = append(domains, ds)
							}
						}
					case string:
						for _, part := range strings.Split(dv, ",") {
							if ds := strings.TrimSpace(part); ds != "" {
								domains = append(domains, ds)
							}
						}
					}
					rel.VerifiedDomains = domains
				}
				if v, ok := req["senderRewriteOverride"].(string); ok {
					rel.SenderRewriteOverride = strings.TrimSpace(v)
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
				if v, ok := req["dailyResetHourUtc"].(float64); ok && v >= 0 && v <= 23 {
					rel.DailyResetHourUTC = int(v)
				}
				if v, ok := req["dailyResetMinuteUtc"].(float64); ok && v >= 0 && v <= 59 {
					rel.DailyResetMinuteUTC = int(v)
				}
				if v, ok := req["monthlyResetDay"].(float64); ok && v >= 1 && v <= 28 {
					rel.MonthlyResetDay = int(v)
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
				if !canManageRelayLocked(actor, s.state.Relays[i]) {
					writeError(w, http.StatusForbidden, "You do not have permission to delete this SMTP relay")
					return
				}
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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !isAdminUser(actor) {
			writeError(w, http.StatusForbidden, "Administrator privileges required")
			return
		}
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
		if !isAdminUser(actor) {
			writeError(w, http.StatusForbidden, "Administrator privileges required")
			return
		}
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
		req.Name = strings.TrimSpace(req.Name)
		req.Description = strings.TrimSpace(req.Description)
		if req.Slug == "" {
			req.Slug = strings.ToLower(strings.ReplaceAll(req.Name, " ", "-"))
		}
		if len(req.AllowedChannels) == 0 {
			req.AllowedChannels = []string{"smtp", "webpush"}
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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if !isAdminUser(actor) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
		return
	}
	id := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/groups/"), "/")

	switch r.Method {
	case http.MethodPut:
		var req struct {
			Name            *string  `json:"name"`
			Description     *string  `json:"description"`
			DailyQuota      *int     `json:"dailyQuota"`
			MonthlyQuota    *int     `json:"monthlyQuota"`
			RateLimitPerMin *int     `json:"rateLimitPerMin"`
			AllowedChannels []string `json:"allowedChannels"`
			Locked          *bool    `json:"locked"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Groups {
			if s.state.Groups[i].ID == id {
				g := &s.state.Groups[i]
				if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
					g.Name = strings.TrimSpace(*req.Name)
				}
				if req.Description != nil {
					g.Description = strings.TrimSpace(*req.Description)
				}
				if req.DailyQuota != nil && *req.DailyQuota >= 0 {
					g.DailyQuota = *req.DailyQuota
				}
				if req.MonthlyQuota != nil && *req.MonthlyQuota >= 0 {
					g.MonthlyQuota = *req.MonthlyQuota
				}
				if req.RateLimitPerMin != nil && *req.RateLimitPerMin >= 0 {
					g.RateLimitPerMin = *req.RateLimitPerMin
				}
				if req.AllowedChannels != nil {
					g.AllowedChannels = req.AllowedChannels
				}
				if req.Locked != nil {
					g.Locked = *req.Locked
				}
				_ = s.saveStateLocked()
				out := *g
				for _, u := range s.state.Users {
					if u.GroupID == out.ID {
						out.MemberCount++
					}
				}
				writeJSON(w, http.StatusOK, map[string]any{"group": out})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Group not found")
		return

	case http.MethodDelete:
		s.mu.Lock()
		defer s.mu.Unlock()
		if len(s.state.Groups) <= 1 {
			writeError(w, http.StatusBadRequest, "Cannot delete the last user group")
			return
		}
		for i := range s.state.Groups {
			if s.state.Groups[i].ID == id {
				if s.state.Groups[i].Locked {
					writeError(w, http.StatusBadRequest, "Group is locked and cannot be deleted. Unlock it first.")
					return
				}
				s.state.Groups = append(s.state.Groups[:i], s.state.Groups[i+1:]...)
				fallbackGroupID := s.state.Groups[0].ID
				for ui := range s.state.Users {
					if s.state.Users[ui].GroupID == id {
						s.state.Users[ui].GroupID = fallbackGroupID
					}
				}
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"ok": true})
				return
			}
		}
		writeError(w, http.StatusNotFound, "Group not found")
		return

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleUsersCollection(w http.ResponseWriter, r *http.Request) {
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !isAdminUser(actor) {
			writeError(w, http.StatusForbidden, "Administrator privileges required")
			return
		}
		s.mu.RLock()
		out := make([]UserAccountDTO, 0, len(s.state.Users))
		for _, u := range s.state.Users {
			out = append(out, s.userDTOLocked(u))
		}
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{"users": out})
	case http.MethodPost:
		if !isAdminUser(actor) {
			writeError(w, http.StatusForbidden, "Administrator privileges required")
			return
		}
		var req struct {
			Username          string   `json:"username"`
			Email             string   `json:"email"`
			DisplayName       string   `json:"displayName"`
			Password          string   `json:"password"`
			Role              string   `json:"role"`
			GroupID           string   `json:"groupId"`
			PreferredChannels   []string `json:"preferredChannels"`
			AllowSystemSMTPPool *bool    `json:"allowSystemSmtpPool"`
			DeleteProtected     bool     `json:"deleteProtected"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		uname := strings.TrimSpace(req.Username)
		email := strings.TrimSpace(req.Email)
		if uname == "" || email == "" || len(req.Password) < 8 {
			writeError(w, http.StatusBadRequest, "Username, email, and password (min 8 chars) are required")
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Password hashing failed")
			return
		}
		now := time.Now().UTC().Format(time.RFC3339)
		rawKey, prefix, masked, keyHash := generateAPIKey()
		_, sendPrefix, sendMasked, sendHash := generateSendKey()
		_, whkPrefix, whkMasked, whkHash := generateWebhookToken()
		_, smtpPrefix, smtpMasked, smtpHash := generateSMTPPassword()

		role := strings.TrimSpace(req.Role)
		if role != "super_admin" && role != "admin" && role != "member" && role != "service" {
			role = "member"
		}
		displayName := strings.TrimSpace(req.DisplayName)
		if displayName == "" {
			displayName = uname
		}
		s.mu.Lock()
		for _, existing := range s.state.Users {
			if strings.EqualFold(existing.Username, uname) || strings.EqualFold(existing.Email, email) {
				s.mu.Unlock()
				writeError(w, http.StatusConflict, "A user with this username or email already exists")
				return
			}
		}
		groupID := req.GroupID
		if groupID == "" && len(s.state.Groups) > 0 {
			groupID = s.state.Groups[0].ID
		}
		prefs := req.PreferredChannels
		if prefs == nil {
			prefs = []string{}
		}
		allowSysSMTP := role == "super_admin" || role == "admin"
		if !allowSysSMTP && req.AllowSystemSMTPPool != nil {
			allowSysSMTP = *req.AllowSystemSMTPPool
		}
		u := StoredUser{
			ID:                    "usr_" + randomHex(6),
			Username:              uname,
			Email:                 email,
			DisplayName:           displayName,
			PasswordHash:          string(hash),
			Role:                  role,
			GroupID:               groupID,
			PreferredChannels:     prefs,
			RoutingRules:          []NotificationRoutingRule{},
			AllowSystemSMTPPool:   allowSysSMTP,
			PersonalSMTPStrategy:  "failover",
			APIKeyPrefix:          prefix,
			APIKeyMasked:          masked,
			APIKeyHash:            keyHash,
			APIKeyCreatedAt:       now,
			SendKeyPrefix:         sendPrefix,
			SendKeyMasked:         sendMasked,
			SendKeyHash:           sendHash,
			SendKeyCreatedAt:      now,
			WebhookTokenPrefix:    whkPrefix,
			WebhookTokenMasked:    whkMasked,
			WebhookTokenHash:      whkHash,
			WebhookTokenCreatedAt: now,
			SMTPUsername:          uname,
			SMTPPasswordPrefix:    smtpPrefix,
			SMTPPasswordMasked:    smtpMasked,
			SMTPPasswordHash:      smtpHash,
			SMTPPasswordCreatedAt: now,
			Status:                "active",
			DeleteProtected:       req.DeleteProtected || role == "super_admin",
			OIDCProvider:          "local",
			HasLocalPassword:      true,
			OAuthIdentities:       []OAuthIdentity{},
			CreatedAt:             now,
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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/users/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	id := parts[0]

	if len(parts) == 2 && parts[1] == "rotate-key" && r.Method == http.MethodPost {
		if !isAdminUser(actor) && actor.ID != id {
			writeError(w, http.StatusForbidden, "Administrator privileges required")
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == id {
				rawKey, prefix, masked, keyHash := generateAPIKey()
				s.state.Users[i].APIKeyPrefix = prefix
				s.state.Users[i].APIKeyMasked = masked
				s.state.Users[i].APIKeyHash = keyHash
				s.state.Users[i].APIKeyCreatedAt = time.Now().UTC().Format(time.RFC3339)
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"user": s.userDTOLocked(s.state.Users[i]), "apiKey": rawKey})
				return
			}
		}
		writeError(w, http.StatusNotFound, "User not found")
		return
	}

	if len(parts) == 3 && parts[1] == "identities" && r.Method == http.MethodDelete {
		if !isAdminUser(actor) && actor.ID != id {
			writeError(w, http.StatusForbidden, "Administrator privileges required")
			return
		}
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

	if !isAdminUser(actor) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
		return
	}

	switch r.Method {
	case http.MethodPut:
		var req struct {
			DisplayName     *string `json:"displayName"`
			Email           *string `json:"email"`
			Role            *string `json:"role"`
			GroupID         *string `json:"groupId"`
			Status              *string `json:"status"`
			AllowSystemSMTPPool *bool   `json:"allowSystemSmtpPool"`
			DeleteProtected     *bool   `json:"deleteProtected"`
			Password            *string `json:"password"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		var newPwHash string
		if req.Password != nil && *req.Password != "" {
			if len(*req.Password) < 8 {
				writeError(w, http.StatusBadRequest, "New password must be at least 8 characters")
				return
			}
			hashed, err := bcrypt.GenerateFromPassword([]byte(*req.Password), bcrypt.DefaultCost)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "Password hashing failed")
				return
			}
			newPwHash = string(hashed)
		}

		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == id {
				u := &s.state.Users[i]
				if req.Email != nil && strings.TrimSpace(*req.Email) != "" {
					nextEmail := strings.TrimSpace(*req.Email)
					for _, other := range s.state.Users {
						if other.ID != id && strings.EqualFold(other.Email, nextEmail) {
							writeError(w, http.StatusConflict, "Email is already in use by another user")
							return
						}
					}
					u.Email = nextEmail
				}
				if req.DisplayName != nil && strings.TrimSpace(*req.DisplayName) != "" {
					u.DisplayName = strings.TrimSpace(*req.DisplayName)
				}
				if req.Role != nil {
					nextRole := strings.TrimSpace(*req.Role)
					if nextRole == "super_admin" || nextRole == "admin" || nextRole == "member" || nextRole == "service" {
						if u.ID == actor.ID && nextRole != u.Role {
							writeError(w, http.StatusBadRequest, "Cannot change your own role")
							return
						}
						u.Role = nextRole
					}
				}
				if req.GroupID != nil && strings.TrimSpace(*req.GroupID) != "" {
					u.GroupID = strings.TrimSpace(*req.GroupID)
				}
				if req.Status != nil && (*req.Status == "active" || *req.Status == "locked") {
					if u.ID == actor.ID && *req.Status == "locked" {
						writeError(w, http.StatusBadRequest, "Cannot lock your own account")
						return
					}
					u.Status = *req.Status
				}
				if isAdminUser(*u) {
					u.AllowSystemSMTPPool = true
				} else if req.AllowSystemSMTPPool != nil {
					u.AllowSystemSMTPPool = *req.AllowSystemSMTPPool
				}
				if req.DeleteProtected != nil {
					u.DeleteProtected = *req.DeleteProtected
				}
				if newPwHash != "" {
					u.PasswordHash = newPwHash
					u.HasLocalPassword = true
				}
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"user": s.userDTOLocked(*u)})
				return
			}
		}
		writeError(w, http.StatusNotFound, "User not found")
		return

	case http.MethodDelete:
		if id == actor.ID {
			writeError(w, http.StatusBadRequest, "Cannot delete your own active account")
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		for i := range s.state.Users {
			if s.state.Users[i].ID == id {
				u := s.state.Users[i]
				if u.Role == "super_admin" {
					writeError(w, http.StatusBadRequest, "Cannot delete a super administrator account")
					return
				}
				if u.DeleteProtected {
					writeError(w, http.StatusBadRequest, "User is delete-protected. Disable delete protection first.")
					return
				}
				s.state.Users = append(s.state.Users[:i], s.state.Users[i+1:]...)
				for tok, sess := range s.sessions {
					if sess.UserID == id {
						delete(s.sessions, tok)
					}
				}
				nextSubs := make([]StoredWebPushSubscription, 0, len(s.state.WebPushSubscriptions))
				for _, sub := range s.state.WebPushSubscriptions {
					if sub.UserID != id {
						nextSubs = append(nextSubs, sub)
					}
				}
				s.state.WebPushSubscriptions = nextSubs
				nextChannels := make([]StoredChannel, 0, len(s.state.Channels))
				for _, ch := range s.state.Channels {
					if ch.OwnerUserID != id {
						nextChannels = append(nextChannels, ch)
					}
				}
				s.state.Channels = nextChannels
				nextRelays := make([]StoredSMTPRelay, 0, len(s.state.Relays))
				for _, rel := range s.state.Relays {
					if rel.OwnerUserID != id {
						nextRelays = append(nextRelays, rel)
					}
				}
				s.state.Relays = nextRelays
				_ = s.saveStateLocked()
				writeJSON(w, http.StatusOK, map[string]any{"ok": true})
				return
			}
		}
		writeError(w, http.StatusNotFound, "User not found")
		return

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleSystem(w http.ResponseWriter, r *http.Request) {
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if !isAdminUser(actor) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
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
			SiteTitle           *string           `json:"siteTitle"`
			SiteSubtitle        *string           `json:"siteSubtitle"`
			IssuerURL           *string           `json:"issuerUrl"`
			RedisAddr           *string           `json:"redisAddr"`
			RedisUsername       *string           `json:"redisUsername"`
			RedisPassword       *string           `json:"redisPassword"`
			RedisDB             *int              `json:"redisDb"`
			RedisTLS            *bool             `json:"redisTls"`
			BackupRetentionDays *int              `json:"backupRetentionDays"`
			BackupIntervalHours *int              `json:"backupIntervalHours"`
			OAuth               *oauthConfigPatch `json:"oauth"`
			Turnstile           *struct {
				Enabled   *bool   `json:"enabled"`
				SiteKey   *string `json:"siteKey"`
				SecretKey *string `json:"secretKey"`
			} `json:"turnstile"`
		}
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		s.mu.Lock()
		if req.SiteTitle != nil {
			trimmed := strings.TrimSpace(*req.SiteTitle)
			if trimmed == "" {
				trimmed = "notify"
			}
			s.cfg.SiteTitle = trimmed
		}
		if req.SiteSubtitle != nil {
			s.cfg.SiteSubtitle = strings.TrimSpace(*req.SiteSubtitle)
		}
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
			s.applyOAuthPatchLocked(req.OAuth)
		}
		if req.Turnstile != nil {
			if req.Turnstile.Enabled != nil {
				s.cfg.TurnstileEnabled = *req.Turnstile.Enabled
			}
			if req.Turnstile.SiteKey != nil {
				s.cfg.TurnstileSiteKey = strings.TrimSpace(*req.Turnstile.SiteKey)
			}
			if req.Turnstile.SecretKey != nil {
				sec := strings.TrimSpace(*req.Turnstile.SecretKey)
				if sec != "" && sec != "••••••••" && sec != "••••••••••••••••" {
					s.cfg.TurnstileSecretKey = sec
				}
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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if !isAdminUser(actor) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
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
	actor, _, ok := s.authenticateRequest(r, false)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	if !isAdminUser(actor) {
		writeError(w, http.StatusForbidden, "Administrator privileges required")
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
		SourceTag string   `json:"sourceTag"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	if strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.Content) == "" {
		writeError(w, http.StatusBadRequest, "Both title and content are required")
		return
	}
	source := strings.TrimSpace(req.Source)
	if source == "" {
		source = "api"
	}
	priority := strings.TrimSpace(req.Priority)
	if priority == "" {
		priority = "normal"
	}
	s.dispatchForActorEx(w, r, actor, source, source, strings.TrimSpace(req.Title), strings.TrimSpace(req.Content), priority, strings.TrimSpace(req.Recipient), strings.TrimSpace(req.SourceTag), req.Channels)
}

func (s *Server) dispatchForActor(w http.ResponseWriter, r *http.Request, actor StoredUser, source, title, content, priority, recipient string, targets []string) {
	s.dispatchForActorEx(w, r, actor, source, source, title, content, priority, recipient, "", targets)
}

func (s *Server) dispatchForActorEx(w http.ResponseWriter, r *http.Request, actor StoredUser, logSource, ruleSource, title, content, priority, recipient, sourceTag string, targets []string) {
	anyOK, reqID, logs, errMsg := s.executeDispatchForActorEx(r.Context(), actor, logSource, ruleSource, title, content, priority, recipient, sourceTag, targets)
	status := http.StatusOK
	if !anyOK {
		status = http.StatusUnprocessableEntity
	}
	resp := map[string]any{
		"ok":        anyOK,
		"requestId": reqID,
		"logs":      logs,
	}
	if !anyOK && errMsg != "" {
		resp["error"] = errMsg
	}
	writeJSON(w, status, resp)
}

func (s *Server) executeDispatchForActor(ctx context.Context, actor StoredUser, source, title, content, priority, recipient string, requestedTargets []string) (bool, string, []DeliveryLog, string) {
	return s.executeDispatchForActorEx(ctx, actor, source, source, title, content, priority, recipient, "", requestedTargets)
}

func (s *Server) executeDispatchForActorEx(ctx context.Context, actor StoredUser, logSource, ruleSource, title, content, priority, recipient, sourceTag string, requestedTargets []string) (bool, string, []DeliveryLog, string) {
	s.mu.RLock()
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
	personalChannels := make([]StoredChannel, 0)
	systemChannels := make([]StoredChannel, 0)
	for _, ch := range s.state.Channels {
		if ch.OwnerUserID == actor.ID {
			personalChannels = append(personalChannels, ch)
		} else if ch.OwnerUserID == "" {
			systemChannels = append(systemChannels, ch)
		}
	}
	channels := make([]StoredChannel, 0, len(personalChannels)+len(systemChannels))
	channels = append(channels, personalChannels...)
	channels = append(channels, systemChannels...)
	systemStrategy := s.cfg.SMTPStrategy
	personalStrategy := actor.PersonalSMTPStrategy
	if personalStrategy == "" {
		personalStrategy = "failover"
	}
	hasEnabledSMTP := s.hasEnabledSMTPForUserLocked(actor)
	hasWebPushSubs := false
	for _, sub := range s.state.WebPushSubscriptions {
		if sub.UserID == actor.ID {
			hasWebPushSubs = true
			break
		}
	}
	groupName := ""
	allowedSet := map[string]bool{}
	for _, g := range s.state.Groups {
		if g.ID == actor.GroupID {
			groupName = g.Name
			for _, ct := range g.AllowedChannels {
				allowedSet[ct] = true
			}
			break
		}
	}
	s.mu.RUnlock()

	isAllowedType := func(chType string) bool {
		return len(allowedSet) == 0 || allowedSet[chType] || chType == "webpush"
	}

	hasDisabledWebPushChannel := false
	for _, ch := range channels {
		if ch.Type == "webpush" && !ch.Enabled {
			hasDisabledWebPushChannel = true
			break
		}
	}

	targets := make([]string, 0)
	seenTarget := map[string]bool{}
	addTarget := func(t string) {
		t = strings.TrimSpace(t)
		if t == "" || seenTarget[t] {
			return
		}
		seenTarget[t] = true
		targets = append(targets, t)
	}

	var matchedRuleNames []string

	if len(requestedTargets) > 0 {
		for _, rt := range requestedTargets {
			addTarget(rt)
		}
	} else {
		// 1. Evaluate user multi-rule notification routing engine first
		enabledAllowedIDs := make([]string, 0, len(channels))
		for _, ch := range channels {
			if !ch.Enabled || !isAllowedType(ch.Type) {
				continue
			}
			if ch.Type == "smtp" && !hasEnabledSMTP {
				continue
			}
			enabledAllowedIDs = append(enabledAllowedIDs, ch.ID)
		}

		if len(actor.RoutingRules) > 0 && len(enabledAllowedIDs) > 0 {
			ruleTargets, matchedNames, usedFallback := evaluateRoutingRules(
				actor.RoutingRules,
				ruleSource,
				title,
				content,
				priority,
				sourceTag,
				enabledAllowedIDs,
			)
			if !usedFallback && len(ruleTargets) > 0 {
				matchedRuleNames = matchedNames
				for _, rt := range ruleTargets {
					addTarget(rt)
				}
			}
		}

		// 2. Fallback: when no rule matches (or no rules configured), deliver to ALL enabled allowed channels
		if len(targets) == 0 {
			for _, ch := range channels {
				if !ch.Enabled || !isAllowedType(ch.Type) {
					continue
				}
				if ch.Type == "smtp" && !hasEnabledSMTP {
					continue
				}
				if ch.Type == "webpush" && !hasWebPushSubs {
					continue
				}
				addTarget(ch.ID)
			}
			// If user has subscribed Web Push devices but no StoredChannel entry yet
			if hasWebPushSubs && !hasDisabledWebPushChannel && isAllowedType("webpush") {
				alreadyHasWP := false
				for _, t := range targets {
					if t == "webpush" {
						alreadyHasWP = true
						break
					}
					for _, ch := range channels {
						if ch.ID == t && ch.Type == "webpush" {
							alreadyHasWP = true
							break
						}
					}
				}
				if !alreadyHasWP {
					addTarget("webpush")
				}
			}
		}

		// 3. Final fallback to SMTP only if enabled relays actually exist
		if len(targets) == 0 && hasEnabledSMTP && isAllowedType("smtp") {
			addTarget("smtp")
		}
	}

	now := time.Now().UTC().Format(time.RFC3339)
	reqID := "req_" + randomHex(6)

	if len(targets) == 0 {
		return false, reqID, []DeliveryLog{}, "No enabled notification channels available. Please enable a channel (such as Telegram) or subscribe a Web Push device."
	}

	type channelStatUpdate struct {
		sentDelta int
		status    string
	}
	chUpdates := map[string]channelStatUpdate{}
	usedRelayIDs := make([]string, 0)

	logs := make([]DeliveryLog, 0, len(targets))
	anyOK := false
	errDetails := make([]string, 0)

	for _, target := range targets {
		var matched *StoredChannel
		for i := range channels {
			if channels[i].ID == target {
				matched = &channels[i]
				break
			}
		}
		if matched == nil {
			for i := range channels {
				if channels[i].Enabled && channels[i].Type == target {
					matched = &channels[i]
					break
				}
			}
		}
		if matched == nil {
			for i := range channels {
				if channels[i].Type == target {
					matched = &channels[i]
					break
				}
			}
		}

		resolvedType := target
		if matched != nil {
			resolvedType = matched.Type
		}

		entry := DeliveryLog{
			ID:                "log_" + randomHex(6),
			RequestID:         reqID,
			Source:            logSource,
			SourceTag:         sourceTag,
			MatchedRuleNames:  matchedRuleNames,
			UserID:            actor.ID,
			Username:          actor.Username,
			GroupID:           actor.GroupID,
			GroupName:         groupName,
			Title:             title,
			Content:           content,
			Priority:          priority,
			Recipient:         recipient,
			ChannelsRequested: targets,
			ChannelUsed:       resolvedType,
			ChannelName:       resolvedType,
			Status:            "failed",
			Attempts:          []DeliveryAttempt{},
			CreatedAt:         now,
		}

		if resolvedType == "webpush" {
			entry.ChannelUsed = "webpush"
			entry.ChannelName = "Web Push (浏览器 / PWA)"
			if matched != nil {
				entry.ChannelName = matched.Name
			}
			if matched != nil && !matched.Enabled {
				detail := "Web Push channel is disabled by administrator"
				entry.Attempts = append(entry.Attempts, DeliveryAttempt{
					Attempt:   1,
					Target:    entry.ChannelName,
					Status:    "failed",
					Detail:    detail,
					Timestamp: now,
				})
				errDetails = append(errDetails, fmt.Sprintf("%s: %s", entry.ChannelName, detail))
			} else {
				deliveredCount, attempts := s.dispatchWebPushToUser(ctx, actor.ID, title, content, priority, reqID, logSource)
				entry.Attempts = attempts
				if entry.Recipient == "" {
					entry.Recipient = fmt.Sprintf("%d/%d Web Push device(s)", deliveredCount, len(attempts))
				}
				if deliveredCount > 0 {
					entry.Status = "delivered"
					anyOK = true
					if matched != nil {
						upd := chUpdates[matched.ID]
						upd.sentDelta += deliveredCount
						upd.status = "ok"
						chUpdates[matched.ID] = upd
					}
				} else {
					if matched != nil {
						upd := chUpdates[matched.ID]
						upd.status = "error"
						chUpdates[matched.ID] = upd
					}
					if len(attempts) > 0 {
						errDetails = append(errDetails, fmt.Sprintf("%s: %s", entry.ChannelName, attempts[0].Detail))
					} else {
						errDetails = append(errDetails, fmt.Sprintf("%s: delivery failed", entry.ChannelName))
					}
				}
			}
		} else if resolvedType == "smtp" {
			entry.ChannelUsed = "smtp"
			entry.ChannelName = "SMTP 邮件中继池"
			if matched != nil {
				entry.ChannelName = matched.Name
			}
			smtpRecipient := recipient
			if smtpRecipient == "" && matched != nil && actor.PersonalChannelTargets != nil {
				smtpRecipient = strings.TrimSpace(actor.PersonalChannelTargets[matched.ID])
			}
			if smtpRecipient == "" {
				smtpRecipient = actor.Email
			}
			entry.Recipient = smtpRecipient

			relayUsed, usedRelayID, attempts, err := sendSMTPRelayPools(
				ctx,
				personalRelays,
				personalStrategy,
				systemRelays,
				systemStrategy,
				allowSysSMTP,
				smtpRecipient,
				title,
				content,
			)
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
				if usedRelayID != "" {
					usedRelayIDs = append(usedRelayIDs, usedRelayID)
				}
				if matched != nil {
					upd := chUpdates[matched.ID]
					upd.sentDelta++
					upd.status = "ok"
					chUpdates[matched.ID] = upd
				}
			} else {
				if len(entry.Attempts) == 0 {
					entry.Attempts = append(entry.Attempts, DeliveryAttempt{
						Attempt:   1,
						Target:    "SMTP Pool",
						Status:    "failed",
						Detail:    err.Error(),
						Timestamp: now,
					})
				}
				errDetails = append(errDetails, fmt.Sprintf("%s: %s", entry.ChannelName, err.Error()))
			}
		} else {
			if matched == nil || !matched.Enabled {
				detail := "No enabled channel configured for " + target
				entry.Attempts = append(entry.Attempts, DeliveryAttempt{
					Attempt:   1,
					Target:    target,
					Status:    "failed",
					Detail:    detail,
					Timestamp: now,
				})
				errDetails = append(errDetails, detail)
			} else {
				entry.ChannelUsed = matched.Type
				entry.ChannelName = matched.Name

				effectiveCfg := make(map[string]string, len(matched.Config)+1)
				for k, v := range matched.Config {
					effectiveCfg[k] = v
				}
				effectiveSecret := matched.SecretValue
				personalTarget := ""
				if actor.PersonalChannelTargets != nil {
					personalTarget = strings.TrimSpace(actor.PersonalChannelTargets[matched.ID])
				}
				if personalTarget != "" {
					switch matched.Type {
					case "telegram":
						effectiveCfg["chatId"] = personalTarget
					case "bark":
						effectiveSecret = personalTarget
					case "pushplus":
						effectiveCfg["topic"] = personalTarget
					case "slack":
						if strings.HasPrefix(personalTarget, "http://") || strings.HasPrefix(personalTarget, "https://") {
							effectiveCfg["webhookUrl"] = personalTarget
						} else {
							effectiveCfg["channel"] = personalTarget
						}
					case "wecom":
						if strings.HasPrefix(personalTarget, "http://") || strings.HasPrefix(personalTarget, "https://") {
							effectiveCfg["webhookUrl"] = personalTarget
							delete(effectiveCfg, "botKey")
						} else {
							effectiveCfg["botKey"] = personalTarget
						}
					case "wecom_app":
						effectiveCfg["toUser"] = personalTarget
					case "dingtalk", "feishu":
						if strings.HasPrefix(personalTarget, "http://") || strings.HasPrefix(personalTarget, "https://") {
							effectiveCfg["webhookUrl"] = personalTarget
						}
					default:
						if strings.HasPrefix(personalTarget, "http://") || strings.HasPrefix(personalTarget, "https://") {
							effectiveCfg["url"] = personalTarget
						}
					}
				}
				if entry.Recipient == "" {
					if personalTarget != "" {
						entry.Recipient = personalTarget
					} else {
						entry.Recipient = matched.Name
					}
				}

				start := time.Now()
				err := channel.DispatchChannel(ctx, matched.Type, effectiveCfg, effectiveSecret, title, content, priority)
				latency := time.Since(start).Milliseconds()
				if latency <= 0 {
					latency = 1
				}
				if err == nil {
					entry.Status = "delivered"
					anyOK = true
					upd := chUpdates[matched.ID]
					upd.sentDelta++
					upd.status = "ok"
					chUpdates[matched.ID] = upd
					entry.Attempts = append(entry.Attempts, DeliveryAttempt{
						Attempt:   1,
						Target:    matched.Name,
						Status:    "success",
						LatencyMs: latency,
						Detail:    "200 OK",
						Timestamp: now,
					})
				} else {
					upd := chUpdates[matched.ID]
					upd.status = "error"
					chUpdates[matched.ID] = upd
					entry.Attempts = append(entry.Attempts, DeliveryAttempt{
						Attempt:   1,
						Target:    matched.Name,
						Status:    "failed",
						LatencyMs: latency,
						Detail:    err.Error(),
						Timestamp: now,
					})
					errDetails = append(errDetails, fmt.Sprintf("%s: %s", matched.Name, err.Error()))
				}
			}
		}
		logs = append(logs, entry)
	}

	s.mu.Lock()
	for chID, upd := range chUpdates {
		for i := range s.state.Channels {
			if s.state.Channels[i].ID == chID {
				s.state.Channels[i].TotalSent += upd.sentDelta
				s.state.Channels[i].LastTestedAt = now
				if upd.status != "" {
					s.state.Channels[i].LastStatus = upd.status
				}
				break
			}
		}
	}
	for _, rID := range usedRelayIDs {
		for i := range s.state.Relays {
			if s.state.Relays[i].ID == rID {
				s.state.Relays[i].UsedToday++
				s.state.Relays[i].UsedThisMonth++
				s.state.Relays[i].LastUsedAt = now
				break
			}
		}
	}
	deliveredDelta := 0
	for _, l := range logs {
		if l.Status == "delivered" {
			deliveredDelta++
		}
	}
	if deliveredDelta > 0 && actor.GroupID != "" {
		for i := range s.state.Groups {
			if s.state.Groups[i].ID == actor.GroupID {
				s.state.Groups[i].UsedToday += deliveredDelta
				s.state.Groups[i].UsedThisMonth += deliveredDelta
				break
			}
		}
	}
	s.state.Logs = append(logs, s.state.Logs...)
	if len(s.state.Logs) > 500 {
		s.state.Logs = s.state.Logs[:500]
	}
	_ = s.saveStateLocked()
	s.mu.Unlock()

	errMsg := ""
	if !anyOK {
		if len(errDetails) > 0 {
			errMsg = strings.Join(errDetails, "; ")
		} else {
			errMsg = "All notification dispatch attempts failed"
		}
	}
	return anyOK, reqID, logs, errMsg
}

func sendSMTPRelayPools(
	ctx context.Context,
	personalRelays []StoredSMTPRelay,
	personalStrategy string,
	systemRelays []StoredSMTPRelay,
	systemStrategy string,
	allowSystemFallback bool,
	to string,
	subject string,
	body string,
) (string, string, []smtppool.Attempt, error) {
	toPoolRelays := func(list []StoredSMTPRelay) []*smtppool.Relay {
		out := make([]*smtppool.Relay, 0, len(list))
		for _, rel := range list {
			out = append(out, &smtppool.Relay{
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
		return out
	}

	var allAttempts []smtppool.Attempt
	var lastErr error

	if len(personalRelays) > 0 {
		strat := personalStrategy
		if strat == "" {
			strat = "failover"
		}
		pool := smtppool.NewPool(smtppool.Strategy(strat), toPoolRelays(personalRelays))
		relayUsed, attempts, err := pool.Send(ctx, to, subject, body)
		allAttempts = append(allAttempts, attempts...)
		if err == nil {
			relayID := ""
			for _, rel := range personalRelays {
				if rel.Name == relayUsed {
					relayID = rel.ID
					break
				}
			}
			return relayUsed, relayID, allAttempts, nil
		}
		lastErr = err
	}

	if allowSystemFallback && len(systemRelays) > 0 {
		strat := systemStrategy
		if strat == "" {
			strat = "failover"
		}
		pool := smtppool.NewPool(smtppool.Strategy(strat), toPoolRelays(systemRelays))
		relayUsed, attempts, err := pool.Send(ctx, to, subject, body)
		base := len(allAttempts)
		for _, a := range attempts {
			a.Attempt += base
			allAttempts = append(allAttempts, a)
		}
		if err == nil {
			relayID := ""
			for _, rel := range systemRelays {
				if rel.Name == relayUsed {
					relayID = rel.ID
					break
				}
			}
			return relayUsed, relayID, allAttempts, nil
		}
		lastErr = err
	}

	if lastErr == nil {
		return "", "", allAttempts, fmt.Errorf("no enabled SMTP relays available (add a personal relay or request system pool access)")
	}
	return "", "", allAttempts, lastErr
}

func (s *Server) handleMCP(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateRequest(r, true); !ok {
		writeError(w, http.StatusUnauthorized, "Valid API key or session required")
		return
	}
	mcp.Handler(w, r)
}
