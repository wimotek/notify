package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/acme/notify/internal/cache"
	"github.com/acme/notify/internal/db"
	"github.com/acme/notify/internal/tlsutil"
	mysqldriver "github.com/go-sql-driver/mysql"
	"golang.org/x/crypto/bcrypt"
)

const (
	sessionCookieName = "notify_session"
	loginMaxAttempts  = 15
	loginWindow       = 10 * time.Minute
)

type Server struct {
	mu            sync.RWMutex
	dataDir       string
	certInfo      tlsutil.CertInfo
	cfg           BootstrapConfig
	database      *db.Database
	cache         *cache.HybridCache
	state         WorkspaceState
	sessions      map[string]sessionEntry
	oauthStates        map[string]pendingOAuthState
	pendingBinds       map[string]pendingOAuthBind
	loginAttempts      map[string]loginAttemptBucket
	calendarLastMinute map[string]string
}

func NewServer(dataDir string, certInfo tlsutil.CertInfo, initialCfg BootstrapConfig, database *db.Database, cacheStore *cache.HybridCache) *Server {
	s := &Server{
		dataDir:            dataDir,
		certInfo:           certInfo,
		cfg:                initialCfg,
		database:           database,
		cache:              cacheStore,
		sessions:           make(map[string]sessionEntry),
		oauthStates:        make(map[string]pendingOAuthState),
		pendingBinds:       make(map[string]pendingOAuthBind),
		loginAttempts:      make(map[string]loginAttemptBucket),
		calendarLastMinute: make(map[string]string),
	}
	s.loadStateLocked()
	s.ensureVAPIDLocked()
	if s.cfg.Initialized {
		s.ensureWebPushChannelLocked()
	}
	s.scanBackupsLocked()
	return s
}

// LoadBootstrapConfig reads <dataDir>/config.json if present, merging with env defaults.
func LoadBootstrapConfig(dataDir string, envDefaults BootstrapConfig) BootstrapConfig {
	cfg := envDefaults
	if cfg.BackupIntervalHours <= 0 {
		cfg.BackupIntervalHours = 24
	}
	if cfg.BackupRetentionDays <= 0 {
		cfg.BackupRetentionDays = 14
	}
	if cfg.SMTPStrategy == "" {
		cfg.SMTPStrategy = "failover"
	}
	if cfg.SMTPInbound.StartTLSPort <= 0 {
		cfg.SMTPInbound = defaultSMTPInboundConfig()
	}
	if cfg.RelayAlertPolicy.QuotaWarningPercent <= 0 {
		cfg.RelayAlertPolicy = defaultRelayAlertPolicy()
	}
	if cfg.OAuthIssuer == "" {
		cfg.OAuthIssuer = "https://auth.wimotek.com"
	}
	if cfg.OAuthClientID == "" {
		cfg.OAuthClientID = "wimotek_d56a6c9a7664"
	}
	cfg.BackupEnabled = true
	cfg.AllowNewUserReg = true

	cfgPath := filepath.Join(dataDir, "config.json")
	raw, err := os.ReadFile(cfgPath)
	if err == nil && len(raw) > 0 {
		var saved BootstrapConfig
		if jErr := json.Unmarshal(raw, &saved); jErr == nil {
			cfg = saved
			// Merge env defaults when persisted fields are empty
			if cfg.OAuthIssuer == "" {
				cfg.OAuthIssuer = envDefaults.OAuthIssuer
			}
			if cfg.OAuthIssuer == "" {
				cfg.OAuthIssuer = "https://auth.wimotek.com"
			}
			if cfg.OAuthClientID == "" {
				cfg.OAuthClientID = envDefaults.OAuthClientID
			}
			if cfg.OAuthClientID == "" {
				cfg.OAuthClientID = "wimotek_d56a6c9a7664"
			}
			if cfg.OAuthClientSecret == "" && envDefaults.OAuthClientSecret != "" {
				cfg.OAuthClientSecret = envDefaults.OAuthClientSecret
			}
			if cfg.OAuthRedirectURI == "" && envDefaults.OAuthRedirectURI != "" {
				cfg.OAuthRedirectURI = envDefaults.OAuthRedirectURI
			}
			if cfg.SMTPInbound.StartTLSPort <= 0 {
				cfg.SMTPInbound = defaultSMTPInboundConfig()
			}
			if cfg.RelayAlertPolicy.QuotaWarningPercent <= 0 {
				cfg.RelayAlertPolicy = defaultRelayAlertPolicy()
			}
			if cfg.VAPIDPublicKey == "" && envDefaults.VAPIDPublicKey != "" {
				cfg.VAPIDPublicKey = envDefaults.VAPIDPublicKey
			}
			if cfg.VAPIDPrivateKey == "" && envDefaults.VAPIDPrivateKey != "" {
				cfg.VAPIDPrivateKey = envDefaults.VAPIDPrivateKey
			}
			if cfg.VAPIDSubject == "" && envDefaults.VAPIDSubject != "" {
				cfg.VAPIDSubject = envDefaults.VAPIDSubject
			}
			if cfg.TurnstileSiteKey == "" && envDefaults.TurnstileSiteKey != "" {
				cfg.TurnstileSiteKey = envDefaults.TurnstileSiteKey
			}
			if cfg.TurnstileSecretKey == "" && envDefaults.TurnstileSecretKey != "" {
				cfg.TurnstileSecretKey = envDefaults.TurnstileSecretKey
			}
		}
	}
	lockPath := filepath.Join(dataDir, "install.lock")
	if _, err := os.Stat(lockPath); err == nil {
		cfg.Initialized = true
	}
	return cfg
}

func (s *Server) IssuerURL() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.cfg.IssuerURL != "" {
		return strings.TrimRight(s.cfg.IssuerURL, "/")
	}
	return "https://notify.local"
}

func (s *Server) DBDriver() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.database != nil {
		return s.database.Driver
	}
	return s.cfg.DBDriver
}

func (s *Server) CacheDriver() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.cache != nil {
		return s.cache.Driver()
	}
	return "sql_cache"
}

func (s *Server) RunScheduledBackup(ctx context.Context) (string, error) {
	s.mu.RLock()
	database := s.database
	s.mu.RUnlock()
	if database == nil {
		return "", nil
	}
	path, err := database.RunBackup(ctx)
	if err == nil && path != "" {
		s.mu.Lock()
		s.scanBackupsLocked()
		s.mu.Unlock()
	}
	return path, err
}

func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	tmp := fmt.Sprintf("%s.tmp.%d", path, os.Getpid())
	if err := os.WriteFile(tmp, data, perm); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func (s *Server) pruneEphemeralLocked(now time.Time) {
	for tok, sess := range s.sessions {
		if now.After(sess.ExpiresAt) {
			delete(s.sessions, tok)
		}
	}
	for st, entry := range s.oauthStates {
		if now.After(entry.ExpiresAt) {
			delete(s.oauthStates, st)
		}
	}
	for id, bind := range s.pendingBinds {
		if now.After(bind.ExpiresAt) {
			delete(s.pendingBinds, id)
		}
	}
	for ip, bucket := range s.loginAttempts {
		if now.After(bucket.ResetAt) {
			delete(s.loginAttempts, ip)
		}
	}
}

func (s *Server) saveConfigLocked() error {
	if err := os.MkdirAll(s.dataDir, 0o750); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(s.cfg, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(s.dataDir, "config.json"), raw, 0o600)
}

func (s *Server) saveStateLocked() error {
	if err := os.MkdirAll(s.dataDir, 0o750); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(s.dataDir, "state.json"), raw, 0o600)
}

func (s *Server) loadStateLocked() {
	raw, err := os.ReadFile(filepath.Join(s.dataDir, "state.json"))
	if err != nil || len(raw) == 0 {
		s.state = WorkspaceState{
			Groups:               []UserGroup{},
			Users:                []StoredUser{},
			Channels:             []StoredChannel{},
			Relays:               []StoredSMTPRelay{},
			Logs:                 []DeliveryLog{},
			Backups:              []BackupRecord{},
			RelayAlerts:          []RelayIncidentAlert{},
			SMTPQueue:            []SMTPQueueItem{},
			WebPushSubscriptions: []StoredWebPushSubscription{},
			Services:             []StoredService{},
			Applets:              []AppletDefinition{},
			Templates:            []AppletTemplate{},
			AppletRuns:           []AppletRunRecord{},
		}
		s.ensureAutomationStateLocked()
		return
	}
	var st WorkspaceState
	if err := json.Unmarshal(raw, &st); err == nil {
		if st.Groups == nil {
			st.Groups = []UserGroup{}
		}
		if st.Users == nil {
			st.Users = []StoredUser{}
		}
		if st.Channels == nil {
			st.Channels = []StoredChannel{}
		}
		if st.Relays == nil {
			st.Relays = []StoredSMTPRelay{}
		}
		if st.Logs == nil {
			st.Logs = []DeliveryLog{}
		}
		if st.Backups == nil {
			st.Backups = []BackupRecord{}
		}
		if st.RelayAlerts == nil {
			st.RelayAlerts = []RelayIncidentAlert{}
		}
		if st.SMTPQueue == nil {
			st.SMTPQueue = []SMTPQueueItem{}
		}
		if st.WebPushSubscriptions == nil {
			st.WebPushSubscriptions = []StoredWebPushSubscription{}
		}
		if st.Services == nil {
			st.Services = []StoredService{}
		}
		if st.Applets == nil {
			st.Applets = []AppletDefinition{}
		}
		if st.Templates == nil {
			st.Templates = []AppletTemplate{}
		}
		if st.AppletRuns == nil {
			st.AppletRuns = []AppletRunRecord{}
		}
		for i := range st.Users {
			if isAdminUser(st.Users[i]) {
				st.Users[i].AllowSystemSMTPPool = true
			}
			if st.Users[i].PersonalSMTPStrategy == "" {
				st.Users[i].PersonalSMTPStrategy = "failover"
			}
		}
		s.state = st
	}
	s.ensureAutomationStateLocked()
}

func (s *Server) scanBackupsLocked() {
	backupDir := filepath.Join(s.dataDir, "backups")
	entries, err := os.ReadDir(backupDir)
	if err != nil {
		return
	}
	records := make([]BackupRecord, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, iErr := entry.Info()
		if iErr != nil {
			continue
		}
		driver := s.cfg.DBDriver
		if strings.Contains(entry.Name(), "-mysql-") {
			driver = "mysql"
		} else if strings.Contains(entry.Name(), "-sqlite") {
			driver = "sqlite3"
		}
		records = append(records, BackupRecord{
			ID:        "bak_" + entry.Name(),
			Filename:  entry.Name(),
			DBDriver:  driver,
			SizeBytes: info.Size(),
			CreatedAt: info.ModTime().UTC().Format(time.RFC3339),
			Status:    "verified",
		})
	}
	s.state.Backups = records
}

func (s *Server) systemDTOLocked() SystemConfigDTO {
	cacheDriver := "sql_cache"
	if s.cache != nil {
		cacheDriver = s.cache.Driver()
	}
	hasRedisPass := s.cfg.Redis.Password != ""
	if !hasRedisPass {
		lower := strings.ToLower(s.cfg.Redis.Addr)
		if strings.HasPrefix(lower, "redis://") || strings.HasPrefix(lower, "rediss://") {
			if u, err := url.Parse(s.cfg.Redis.Addr); err == nil && u.User != nil {
				if _, ok := u.User.Password(); ok {
					hasRedisPass = true
				}
			}
		}
	}
	tlsMode := s.certInfo.Mode
	if tlsMode == "" || tlsMode == "disabled" {
		tlsMode = "self_signed"
	}
	expiresAt := ""
	if !s.certInfo.ExpiresAt.IsZero() {
		expiresAt = s.certInfo.ExpiresAt.UTC().Format(time.RFC3339)
	}
	return SystemConfigDTO{
		Initialized:         s.cfg.Initialized,
		LockedAt:            s.cfg.LockedAt,
		DBDriver:            s.cfg.DBDriver,
		DBDSNMasked:         maskDSN(s.cfg.DBDriver, s.cfg.DBDSN),
		SQLiteWalMode:       s.cfg.DBDriver == "sqlite3" || s.cfg.DBDriver == "sqlite",
		SQLiteBusyTimeoutMs: 8000,
		BackupEnabled:       s.cfg.BackupEnabled,
		BackupIntervalHours: s.cfg.BackupIntervalHours,
		BackupRetentionDays: s.cfg.BackupRetentionDays,
		CacheDriver:         cacheDriver,
		RedisAddr:           cache.MaskRedisAddr(s.cfg.Redis.Addr),
		RedisUsername:       s.cfg.Redis.Username,
		RedisHasPassword:    hasRedisPass,
		RedisDB:             s.cfg.Redis.DB,
		RedisTLS:            s.cfg.Redis.TLS || strings.HasPrefix(strings.ToLower(strings.TrimSpace(s.cfg.Redis.Addr)), "rediss://"),
		SiteTitle:           func() string { if t := strings.TrimSpace(s.cfg.SiteTitle); t != "" { return t }; return "notify" }(),
		SiteSubtitle:        strings.TrimSpace(s.cfg.SiteSubtitle),
		IssuerURL:           s.cfg.IssuerURL,
		OIDCEnabled:         s.oauthEnabledLocked(),
		OAuth: OAuthConfigDTO{
			Issuer:                   s.cfg.OAuthIssuer,
			ClientID:                 s.cfg.OAuthClientID,
			HasClientSecret:          strings.TrimSpace(s.cfg.OAuthClientSecret) != "",
			RedirectURI:              s.cfg.OAuthRedirectURI,
			AllowNewUserRegistration: s.cfg.AllowNewUserReg,
			Verified:                 s.cfg.OAuthVerified,
			Enabled:                  s.oauthEnabledLocked(),
			LastTestResult:           s.cfg.OAuthLastTestResult,
		},
		Turnstile:        s.turnstileConfigDTOLocked(),
		SocialProviders:  SocialProvidersDTO{},
		TLSMode:          tlsMode,
		TLSCertSubject:   s.certInfo.Subject,
		TLSExpiresAt:     expiresAt,
		SMTPStrategy:     s.cfg.SMTPStrategy,
		SMTPInbound:      s.cfg.SMTPInbound,
		RelayAlertPolicy: s.cfg.RelayAlertPolicy,
	}
}

func (s *Server) oauthEnabledLocked() bool {
	return s.cfg.OAuthEnabled && s.cfg.OAuthVerified && strings.TrimSpace(s.cfg.OAuthIssuer) != "" && strings.TrimSpace(s.cfg.OAuthClientID) != ""
}

func (s *Server) effectiveTurnstileLocked() (enforced bool, siteKey string, secretKey string) {
	siteKey = strings.TrimSpace(s.cfg.TurnstileSiteKey)
	if siteKey == "" {
		siteKey = strings.TrimSpace(os.Getenv("TURNSTILE_SITE_KEY"))
	}
	secretKey = strings.TrimSpace(s.cfg.TurnstileSecretKey)
	if secretKey == "" {
		secretKey = strings.TrimSpace(os.Getenv("TURNSTILE_SECRET_KEY"))
	}
	enforced = s.cfg.TurnstileEnabled && siteKey != "" && secretKey != ""
	return
}

func (s *Server) turnstileConfigDTOLocked() TurnstileConfigDTO {
	_, siteKey, secretKey := s.effectiveTurnstileLocked()
	return TurnstileConfigDTO{
		Enabled:      s.cfg.TurnstileEnabled,
		SiteKey:      siteKey,
		HasSecretKey: secretKey != "",
	}
}

func requestClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		parts := strings.Split(xff, ",")
		if ip := strings.TrimSpace(parts[0]); ip != "" {
			return ip
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	if host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr)); err == nil && host != "" {
		return host
	}
	if addr := strings.TrimSpace(r.RemoteAddr); addr != "" {
		return addr
	}
	return "unknown"
}

func verifyTurnstileToken(ctx context.Context, token, secretKey, remoteIP string) bool {
	if strings.TrimSpace(token) == "" || strings.TrimSpace(secretKey) == "" {
		return false
	}
	form := url.Values{}
	form.Set("secret", secretKey)
	form.Set("response", token)
	if remoteIP != "" && remoteIP != "unknown" {
		form.Set("remoteip", remoteIP)
	}
	vCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(vCtx, http.MethodPost, "https://challenges.cloudflare.com/turnstile/v0/siteverify", strings.NewReader(form.Encode()))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	var payload struct {
		Success bool `json:"success"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return false
	}
	return payload.Success
}

func (s *Server) userDTOLocked(u StoredUser) UserAccountDTO {
	groupName := ""
	for _, g := range s.state.Groups {
		if g.ID == u.GroupID {
			groupName = g.Name
			break
		}
	}
	prefs := u.PreferredChannels
	if prefs == nil {
		prefs = []string{}
	}
	rules := u.RoutingRules
	if rules == nil {
		rules = []NotificationRoutingRule{}
	}
	ids := u.OAuthIdentities
	if ids == nil {
		ids = []OAuthIdentity{}
	}
	allowSysSMTP := u.AllowSystemSMTPPool
	if isAdminUser(u) {
		allowSysSMTP = true
	}
	personalStrat := u.PersonalSMTPStrategy
	if personalStrat == "" {
		personalStrat = "failover"
	}
	return UserAccountDTO{
		ID:                      u.ID,
		Username:                u.Username,
		Email:                   u.Email,
		DisplayName:             u.DisplayName,
		Role:                    u.Role,
		GroupID:                 u.GroupID,
		GroupName:               groupName,
		PreferredChannels:       prefs,
		RoutingRules:            rules,
		PersonalChannelTargets:  u.PersonalChannelTargets,
		AllowSystemSMTPPool:     allowSysSMTP,
		PersonalSMTPStrategy:    personalStrat,
		APIKeyPrefix:            u.APIKeyPrefix,
		APIKeyMasked:            u.APIKeyMasked,
		APIKeyCreatedAt:         u.APIKeyCreatedAt,
		APIKeyExpiresAt:         u.APIKeyExpiresAt,
		SendKeyPrefix:           u.SendKeyPrefix,
		SendKeyMasked:           u.SendKeyMasked,
		SendKeyCreatedAt:        u.SendKeyCreatedAt,
		SendKeyExpiresAt:        u.SendKeyExpiresAt,
		WebhookTokenPrefix:      u.WebhookTokenPrefix,
		WebhookTokenMasked:      u.WebhookTokenMasked,
		WebhookTokenCreatedAt:   u.WebhookTokenCreatedAt,
		WebhookTokenExpiresAt:   u.WebhookTokenExpiresAt,
		WebhookSecretConfigured: strings.TrimSpace(u.WebhookSecret) != "",
		SMTPUsername:            u.SMTPUsername,
		SMTPPasswordPrefix:      u.SMTPPasswordPrefix,
		SMTPPasswordMasked:      u.SMTPPasswordMasked,
		SMTPPasswordConfigured:  u.SMTPPasswordHash != "",
		SMTPPasswordCreatedAt:   u.SMTPPasswordCreatedAt,
		SMTPPasswordExpiresAt:   u.SMTPPasswordExpiresAt,
		Status:                  u.Status,
		DeleteProtected:         u.DeleteProtected,
		OIDCProvider:            u.OIDCProvider,
		HasLocalPassword:        u.HasLocalPassword,
		OAuthIdentities:         ids,
		LastLoginAt:             u.LastLoginAt,
		CreatedAt:               u.CreatedAt,
	}
}

func isAdminUser(u StoredUser) bool {
	return u.Role == "super_admin" || u.Role == "admin"
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"ok": false, "error": msg})
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 2<<20))
	return dec.Decode(dst)
}

func buildMySQLDSN(host, port, user, password, dbName string) (string, error) {
	host = strings.TrimSpace(host)
	port = strings.TrimSpace(port)
	user = strings.TrimSpace(user)
	dbName = strings.TrimSpace(dbName)
	if host == "" {
		return "", errors.New("MySQL host is required")
	}
	portNum, err := strconv.Atoi(port)
	if err != nil || portNum < 1 || portNum > 65535 {
		return "", errors.New("Valid MySQL port (1-65535) is required")
	}
	if user == "" {
		return "", errors.New("MySQL username is required")
	}
	if dbName == "" {
		return "", errors.New("MySQL database name is required")
	}
	cfg := mysqldriver.NewConfig()
	cfg.User = user
	cfg.Passwd = password
	cfg.Net = "tcp"
	cfg.Addr = fmt.Sprintf("%s:%d", host, portNum)
	cfg.DBName = dbName
	cfg.ParseTime = true
	cfg.Timeout = 5 * time.Second
	cfg.ReadTimeout = 5 * time.Second
	cfg.WriteTimeout = 5 * time.Second
	cfg.Params = map[string]string{"charset": "utf8mb4"}
	return cfg.FormatDSN(), nil
}

type setupDBRequest struct {
	DBDriver      string `json:"dbDriver"`
	SQLitePath    string `json:"sqlitePath"`
	MySQLHost     string `json:"mysqlHost"`
	MySQLPort     string `json:"mysqlPort"`
	MySQLUser     string `json:"mysqlUser"`
	MySQLPassword string `json:"mysqlPassword"`
	MySQLDB       string `json:"mysqlDb"`
}

type setupRedisRequest struct {
	RedisAddr     string `json:"redisAddr"`
	RedisUsername string `json:"redisUsername"`
	RedisPassword string `json:"redisPassword"`
	RedisDB       int    `json:"redisDb"`
	RedisTLS      bool   `json:"redisTls"`
}

type setupCompleteRequest struct {
	setupDBRequest
	UseRedis bool `json:"useRedis"`
	setupRedisRequest
	IssuerURL     string `json:"issuerUrl"`
	AdminUsername string `json:"adminUsername"`
	AdminEmail    string `json:"adminEmail"`
	AdminPassword string `json:"adminPassword"`
}

func testDBConnection(ctx context.Context, req setupDBRequest) (driver string, dsn string, latencyMs int64, detail string, err error) {
	driver = strings.TrimSpace(req.DBDriver)
	if driver == "" {
		driver = "sqlite3"
	}
	start := time.Now()
	switch driver {
	case "sqlite3", "sqlite":
		driver = "sqlite3"
		p := strings.TrimSpace(req.SQLitePath)
		if p == "" {
			return driver, "", 0, "", errors.New("SQLite file path is required")
		}
		dir := filepath.Dir(p)
		if mkErr := os.MkdirAll(dir, 0o750); mkErr != nil {
			return driver, "", 0, "", fmt.Errorf("cannot create directory %s: %w", dir, mkErr)
		}
		testDSN := p + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
		sqlDB, oErr := sql.Open("sqlite", testDSN)
		if oErr != nil {
			return driver, "", 0, "", fmt.Errorf("open sqlite failed: %w", oErr)
		}
		defer sqlDB.Close()
		pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		if pErr := sqlDB.PingContext(pingCtx); pErr != nil {
			return driver, "", 0, "", fmt.Errorf("sqlite ping failed: %w", pErr)
		}
		latencyMs = time.Since(start).Milliseconds()
		return driver, p, latencyMs, fmt.Sprintf("SQLite3 WAL connection verified (%s)", p), nil
	case "mysql":
		dsn, err = buildMySQLDSN(req.MySQLHost, req.MySQLPort, req.MySQLUser, req.MySQLPassword, req.MySQLDB)
		if err != nil {
			return driver, "", 0, "", err
		}
		sqlDB, oErr := sql.Open("mysql", dsn)
		if oErr != nil {
			return driver, "", 0, "", fmt.Errorf("open mysql failed: %w", oErr)
		}
		defer sqlDB.Close()
		pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		if pErr := sqlDB.PingContext(pingCtx); pErr != nil {
			return driver, "", 0, "", fmt.Errorf("mysql connection failed: %w", pErr)
		}
		latencyMs = time.Since(start).Milliseconds()
		return driver, dsn, latencyMs, fmt.Sprintf("MySQL connection verified (%s:%s/%s)", strings.TrimSpace(req.MySQLHost), strings.TrimSpace(req.MySQLPort), strings.TrimSpace(req.MySQLDB)), nil
	default:
		return driver, "", 0, "", fmt.Errorf("unsupported database driver: %s", driver)
	}
}

func (s *Server) handleSetupStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	s.mu.RLock()
	sys := s.systemDTOLocked()
	s.mu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"initialized":    sys.Initialized,
		"lockedAt":       sys.LockedAt,
		"siteTitle":      sys.SiteTitle,
		"siteSubtitle":   sys.SiteSubtitle,
		"issuerUrl":      sys.IssuerURL,
		"tlsMode":        sys.TLSMode,
		"tlsCertSubject": sys.TLSCertSubject,
	})
}

func (s *Server) handleSetupTestDB(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	s.mu.RLock()
	locked := s.cfg.Initialized
	s.mu.RUnlock()
	if locked {
		writeError(w, http.StatusForbidden, "Installation is already locked")
		return
	}

	var req setupDBRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	driver, _, latencyMs, detail, err := testDBConnection(r.Context(), req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"driver":    driver,
		"latencyMs": latencyMs,
		"detail":    detail,
	})
}

func (s *Server) handleSetupTestRedis(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	s.mu.RLock()
	locked := s.cfg.Initialized
	s.mu.RUnlock()
	if locked {
		writeError(w, http.StatusForbidden, "Installation is already locked")
		return
	}

	var req setupRedisRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	s.runRedisTestResponse(w, r.Context(), cache.RedisConfig{
		Addr:     strings.TrimSpace(req.RedisAddr),
		Username: strings.TrimSpace(req.RedisUsername),
		Password: req.RedisPassword,
		DB:       req.RedisDB,
		TLS:      req.RedisTLS,
	})
}

func (s *Server) runRedisTestResponse(w http.ResponseWriter, ctx context.Context, cfg cache.RedisConfig) {
	latency, tlsUsed, resolvedDB, err := cache.TestRedis(ctx, cfg)
	if err != nil {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("Redis connection failed: %v", err))
		return
	}
	proto := "TCP"
	if tlsUsed {
		proto = "TLS (rediss)"
	}
	detail := fmt.Sprintf("Redis PONG received (%s · DB %d · %dms)", proto, resolvedDB, latency.Milliseconds())
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"tls":       tlsUsed,
		"db":        resolvedDB,
		"latencyMs": latency.Milliseconds(),
		"detail":    detail,
	})
}

func (s *Server) handleSetupComplete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	s.mu.RLock()
	locked := s.cfg.Initialized
	s.mu.RUnlock()
	if locked {
		writeError(w, http.StatusForbidden, "Installation is already locked and cannot be re-run")
		return
	}

	var req setupCompleteRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}

	username := strings.TrimSpace(req.AdminUsername)
	email := strings.TrimSpace(req.AdminEmail)
	issuerURL := strings.TrimRight(strings.TrimSpace(req.IssuerURL), "/")
	if len(username) < 3 {
		writeError(w, http.StatusBadRequest, "Username must be at least 3 characters")
		return
	}
	if !strings.Contains(email, "@") || !strings.Contains(email, ".") {
		writeError(w, http.StatusBadRequest, "Valid admin email is required")
		return
	}
	if len(req.AdminPassword) < 8 {
		writeError(w, http.StatusBadRequest, "Password must be at least 8 characters")
		return
	}
	if issuerURL == "" {
		issuerURL = "https://notify.local"
	} else {
		parsed, err := url.Parse(issuerURL)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			writeError(w, http.StatusBadRequest, "Issuer URL must use http:// or https://")
			return
		}
	}

	driver, dsn, _, _, err := testDBConnection(r.Context(), req.setupDBRequest)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	var redisCfg cache.RedisConfig
	if req.UseRedis {
		redisCfg = cache.RedisConfig{
			Addr:     strings.TrimSpace(req.RedisAddr),
			Username: strings.TrimSpace(req.RedisUsername),
			Password: req.RedisPassword,
			DB:       req.RedisDB,
			TLS:      req.RedisTLS,
		}
		if _, _, _, rErr := cache.TestRedis(r.Context(), redisCfg); rErr != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("Redis connection failed: %v", rErr))
			return
		}
	}

	newDB, err := db.Open(r.Context(), db.Config{
		Driver:        driver,
		DSN:           dsn,
		BackupDir:     filepath.Join(s.dataDir, "backups"),
		RetentionDays: 14,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("Database initialization failed: %v", err))
		return
	}

	pwHash, err := bcrypt.GenerateFromPassword([]byte(req.AdminPassword), bcrypt.DefaultCost)
	if err != nil {
		_ = newDB.DB.Close()
		writeError(w, http.StatusInternalServerError, "Failed to hash admin password")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)
	_, apiPrefix, apiMasked, apiHash := generateAPIKey()
	_, sendPrefix, sendMasked, sendHash := generateSendKey()
	_, whkPrefix, whkMasked, whkHash := generateWebhookToken()
	_, smtpPrefix, smtpMasked, smtpHash := generateSMTPPassword()

	adminGroup := UserGroup{
		ID:              "grp_admin",
		Name:            "Administrators",
		Slug:            "administrators",
		Description:     "Default super administrator group with unrestricted channels",
		DailyQuota:      0,
		MonthlyQuota:    0,
		RateLimitPerMin: 0,
		AllowedChannels: []string{"smtp", "webhook", "wecom", "wecom_app", "dingtalk", "feishu", "telegram", "slack", "bark", "pushplus", "webpush"},
		Locked:          true,
		CreatedAt:       now,
	}
	adminUser := StoredUser{
		ID:                    "usr_admin",
		Username:              username,
		Email:                 email,
		DisplayName:           username,
		PasswordHash:          string(pwHash),
		Role:                  "super_admin",
		GroupID:               adminGroup.ID,
		PreferredChannels:     []string{},
		RoutingRules:          []NotificationRoutingRule{},
		AllowSystemSMTPPool:   true,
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
		DeleteProtected:       true,
		OIDCProvider:          "local",
		HasLocalPassword:      true,
		OAuthIdentities:       []OAuthIdentity{},
		LastLoginAt:           now,
		CreatedAt:             now,
	}

	s.mu.Lock()
	if s.cfg.Initialized {
		s.mu.Unlock()
		_ = newDB.DB.Close()
		writeError(w, http.StatusForbidden, "Installation is already locked")
		return
	}

	oldDB := s.database
	s.database = newDB
	if s.cache != nil {
		s.cache.SetSQLDB(newDB.DB)
		_ = s.cache.ConfigureRedis(r.Context(), redisCfg)
	}

	s.cfg.Initialized = true
	s.cfg.LockedAt = now
	s.cfg.DBDriver = driver
	s.cfg.DBDSN = dsn
	s.cfg.Redis = redisCfg
	s.cfg.IssuerURL = issuerURL
	if s.cfg.BackupIntervalHours <= 0 {
		s.cfg.BackupIntervalHours = 24
	}
	if s.cfg.BackupRetentionDays <= 0 {
		s.cfg.BackupRetentionDays = 14
	}
	if s.cfg.SMTPStrategy == "" {
		s.cfg.SMTPStrategy = "failover"
	}

	s.state.Groups = []UserGroup{adminGroup}
	s.state.Users = []StoredUser{adminUser}
	if s.state.Channels == nil {
		s.state.Channels = []StoredChannel{}
	}
	s.ensureWebPushChannelLocked()
	if s.state.Relays == nil {
		s.state.Relays = []StoredSMTPRelay{}
	}
	if s.state.Logs == nil {
		s.state.Logs = []DeliveryLog{}
	}

	if err := s.saveConfigLocked(); err != nil {
		log.Printf("[notify] warn: save config.json: %v", err)
	}
	if err := s.saveStateLocked(); err != nil {
		log.Printf("[notify] warn: save state.json: %v", err)
	}
	_ = os.WriteFile(filepath.Join(s.dataDir, "install.lock"), []byte(now+"\n"), 0o600)

	token := s.createSessionLocked(adminUser.ID)
	userDTO := s.userDTOLocked(adminUser)
	sysDTO := s.systemDTOLocked()
	s.mu.Unlock()

	if oldDB != nil && oldDB.DB != nil {
		_ = oldDB.DB.Close()
	}

	setSessionCookie(w, r, token)
	writeJSON(w, http.StatusOK, map[string]any{
		"token":  token,
		"user":   userDTO,
		"system": sysDTO,
	})
}

func (s *Server) createSessionLocked(userID string) string {
	token := "ntf_sess_" + randomHex(24)
	s.sessions[token] = sessionEntry{
		Token:     token,
		UserID:    userID,
		ExpiresAt: time.Now().Add(24 * time.Hour),
	}
	return token
}

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   86400,
	})
}

func clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func extractToken(r *http.Request) string {
	if auth := r.Header.Get("Authorization"); strings.HasPrefix(auth, "Bearer ") {
		return strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
	}
	if c, err := r.Cookie(sessionCookieName); err == nil && c.Value != "" {
		return c.Value
	}
	return ""
}

func (s *Server) authenticateRequest(r *http.Request, allowAPIKey bool) (StoredUser, string, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if allowAPIKey {
		apiKey := strings.TrimSpace(r.Header.Get("X-API-Key"))
		if apiKey == "" {
			if auth := r.Header.Get("Authorization"); strings.HasPrefix(auth, "Bearer ntf_api_") {
				apiKey = strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
			}
		}
		if apiKey != "" {
			h := hashToken(apiKey)
			for _, u := range s.state.Users {
				if u.APIKeyHash == h && u.Status == "active" {
					return u, "", true
				}
			}
		}
	}

	token := extractToken(r)
	if token == "" {
		return StoredUser{}, "", false
	}
	sess, ok := s.sessions[token]
	if !ok || time.Now().After(sess.ExpiresAt) {
		return StoredUser{}, "", false
	}
	for _, u := range s.state.Users {
		if u.ID == sess.UserID && u.Status == "active" {
			return u, token, true
		}
	}
	return StoredUser{}, "", false
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, token, ok := s.authenticateRequest(r, false)
	s.mu.Lock()
	sys := s.systemDTOLocked()
	if ok {
		userDTO := s.userDTOLocked(user)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"authenticated": true,
			"token":         token,
			"user":          userDTO,
			"system":        sys,
			"pendingOAuth":  nil,
		})
		return
	}
	oauthConfigured := s.cfg.OAuthIssuer != "" && s.cfg.OAuthClientID != ""
	oauthVerified := s.cfg.OAuthVerified
	oauthEnabled := s.oauthEnabledLocked()
	tsEnforced, tsSiteKey, _ := s.effectiveTurnstileLocked()
	allowReg := s.cfg.AllowNewUserReg
	var pendingPayload any = nil
	if _, entry, hasPending := s.getPendingBindFromRequestLocked(r); hasPending {
		pendingPayload = map[string]any{
			"provider":                 entry.Provider,
			"providerSub":              entry.ProviderSub,
			"email":                    entry.Email,
			"name":                     entry.Name,
			"allowNewUserRegistration": allowReg,
			"expiresAt":                entry.ExpiresAt.UTC().Format(time.RFC3339),
		}
	}
	s.mu.Unlock()

	tsPublicSiteKey := ""
	if tsEnforced {
		tsPublicSiteKey = tsSiteKey
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated":            false,
		"siteTitle":                sys.SiteTitle,
		"siteSubtitle":             sys.SiteSubtitle,
		"oauthConfigured":          oauthConfigured,
		"oauthVerified":            oauthVerified,
		"oauthEnabled":             oauthEnabled,
		"allowNewUserRegistration": allowReg,
		"turnstile": map[string]any{
			"enabled": tsEnforced,
			"siteKey": tsPublicSiteKey,
		},
		"pendingOAuth": pendingPayload,
	})
}

func (s *Server) handleAuthMe(w http.ResponseWriter, r *http.Request) {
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
	s.mu.RLock()
	dto := s.userDTOLocked(user)
	sys := s.systemDTOLocked()
	s.mu.RUnlock()
	writeJSON(w, http.StatusOK, map[string]any{"user": dto, "system": sys})
}

func (s *Server) recordLoginFailureLocked(ip string, now time.Time) {
	rec := s.loginAttempts[ip]
	if now.After(rec.ResetAt) {
		s.loginAttempts[ip] = loginAttemptBucket{Count: 1, ResetAt: now.Add(loginWindow)}
		return
	}
	rec.Count++
	s.loginAttempts[ip] = rec
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	clientIP := requestClientIP(r)
	now := time.Now()
	s.mu.RLock()
	rec := s.loginAttempts[clientIP]
	tsEnforced, _, tsSecret := s.effectiveTurnstileLocked()
	s.mu.RUnlock()

	if now.Before(rec.ResetAt) && rec.Count >= loginMaxAttempts {
		writeError(w, http.StatusTooManyRequests, "尝试登录过于频繁，请稍后再试 (Too many login attempts)")
		return
	}

	var req struct {
		Username       string `json:"username"`
		Password       string `json:"password"`
		TurnstileToken string `json:"turnstileToken"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	ident := strings.TrimSpace(req.Username)
	if ident == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "Username and password are required")
		return
	}

	if tsEnforced {
		tokenStr := strings.TrimSpace(req.TurnstileToken)
		if tokenStr == "" {
			writeError(w, http.StatusBadRequest, "请先完成 Cloudflare 人机验证 (Turnstile verification required)")
			return
		}
		if !verifyTurnstileToken(r.Context(), tokenStr, tsSecret, clientIP) {
			s.mu.Lock()
			s.recordLoginFailureLocked(clientIP, time.Now())
			s.mu.Unlock()
			writeError(w, http.StatusForbidden, "Cloudflare 人机验证未通过，请刷新后重试 (Turnstile verification failed)")
			return
		}
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Users {
		u := &s.state.Users[i]
		if !strings.EqualFold(u.Username, ident) && !strings.EqualFold(u.Email, ident) {
			continue
		}
		if u.Status != "active" {
			s.recordLoginFailureLocked(clientIP, time.Now())
			writeError(w, http.StatusUnauthorized, "Account is locked")
			return
		}
		if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(req.Password)); err != nil {
			s.recordLoginFailureLocked(clientIP, time.Now())
			writeError(w, http.StatusUnauthorized, "Invalid username or password")
			return
		}
		delete(s.loginAttempts, clientIP)
		u.LastLoginAt = time.Now().UTC().Format(time.RFC3339)
		_ = s.saveStateLocked()
		token := s.createSessionLocked(u.ID)
		setSessionCookie(w, r, token)
		writeJSON(w, http.StatusOK, map[string]any{
			"token":  token,
			"user":   s.userDTOLocked(*u),
			"system": s.systemDTOLocked(),
		})
		return
	}
	s.recordLoginFailureLocked(clientIP, time.Now())
	writeError(w, http.StatusUnauthorized, "Invalid username or password")
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	setNoStoreHeaders(w)
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, token, ok := s.authenticateRequest(r, false)
	isOIDC := ok && user.OIDCProvider == "wimotek"
	if token == "" {
		token = extractToken(r)
	}
	if token != "" {
		s.mu.Lock()
		delete(s.sessions, token)
		s.mu.Unlock()
	}
	clearSessionCookie(w, r)
	clearPendingBindCookie(w, r)

	var sloURL any = nil
	if isOIDC {
		if resolved := s.resolveSLOLogoutURL(r); resolved != "" {
			sloURL = resolved
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "sloUrl": sloURL})
}
