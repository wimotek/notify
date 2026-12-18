package api

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/acme/notify/internal/cache"
)

// BootstrapConfig is persisted to <dataDir>/config.json so restarts reconnect to
// the exact database and Redis configuration chosen during Setup Wizard or System Settings.
type BootstrapConfig struct {
	Initialized         bool              `json:"initialized"`
	LockedAt            string            `json:"lockedAt,omitempty"`
	DBDriver            string            `json:"dbDriver"`
	DBDSN               string            `json:"dbDsn"`
	Redis               cache.RedisConfig `json:"redis"`
	IssuerURL           string            `json:"issuerUrl"`
	BackupEnabled       bool              `json:"backupEnabled"`
	BackupIntervalHours int               `json:"backupIntervalHours"`
	BackupRetentionDays int               `json:"backupRetentionDays"`
	SMTPStrategy        string            `json:"smtpStrategy"`
	OAuthIssuer         string            `json:"oauthIssuer"`
	OAuthClientID       string            `json:"oauthClientId"`
	OAuthClientSecret   string            `json:"oauthClientSecret,omitempty"`
	OAuthRedirectURI    string            `json:"oauthRedirectUri"`
	AllowNewUserReg     bool              `json:"allowNewUserRegistration"`
}

type OAuthConfigDTO struct {
	Issuer                   string `json:"issuer"`
	ClientID                 string `json:"clientId"`
	HasClientSecret          bool   `json:"hasClientSecret"`
	RedirectURI              string `json:"redirectUri"`
	AllowNewUserRegistration bool   `json:"allowNewUserRegistration"`
}

type SocialProvidersDTO struct {
	GitHub bool `json:"github"`
	Google bool `json:"google"`
	WeCom  bool `json:"wecom"`
}

type SystemConfigDTO struct {
	Initialized         bool               `json:"initialized"`
	LockedAt            string             `json:"lockedAt,omitempty"`
	DBDriver            string             `json:"dbDriver"`
	DBDSNMasked         string             `json:"dbDsnMasked"`
	SQLiteWalMode       bool               `json:"sqliteWalMode"`
	SQLiteBusyTimeoutMs int                `json:"sqliteBusyTimeoutMs"`
	BackupEnabled       bool               `json:"backupEnabled"`
	BackupIntervalHours int                `json:"backupIntervalHours"`
	BackupRetentionDays int                `json:"backupRetentionDays"`
	CacheDriver         string             `json:"cacheDriver"`
	RedisAddr           string             `json:"redisAddr,omitempty"`
	RedisUsername       string             `json:"redisUsername,omitempty"`
	RedisHasPassword    bool               `json:"redisHasPassword"`
	RedisDB             int                `json:"redisDb"`
	RedisTLS            bool               `json:"redisTls"`
	IssuerURL           string             `json:"issuerUrl"`
	OIDCEnabled         bool               `json:"oidcEnabled"`
	OAuth               OAuthConfigDTO     `json:"oauth"`
	SocialProviders     SocialProvidersDTO `json:"socialProviders"`
	TLSMode             string             `json:"tlsMode"`
	TLSCertSubject      string             `json:"tlsCertSubject"`
	TLSExpiresAt        string             `json:"tlsExpiresAt"`
	SMTPStrategy        string             `json:"smtpStrategy"`
}

type OAuthIdentity struct {
	ID          string `json:"id"`
	UserID      string `json:"userId"`
	Provider    string `json:"provider"`
	ProviderSub string `json:"providerSub"`
	Email       string `json:"email"`
	LinkedAt    string `json:"linkedAt"`
}

type StoredUser struct {
	ID                string          `json:"id"`
	Username          string          `json:"username"`
	Email             string          `json:"email"`
	DisplayName       string          `json:"displayName"`
	PasswordHash      string          `json:"passwordHash"`
	Role              string          `json:"role"`
	GroupID           string          `json:"groupId"`
	PreferredChannels []string        `json:"preferredChannels"`
	APIKeyPrefix      string          `json:"apiKeyPrefix"`
	APIKeyMasked      string          `json:"apiKeyMasked"`
	APIKeyHash        string          `json:"apiKeyHash"`
	Status            string          `json:"status"`
	OIDCProvider      string          `json:"oidcProvider,omitempty"`
	HasLocalPassword  bool            `json:"hasLocalPassword"`
	OAuthIdentities   []OAuthIdentity `json:"oauthIdentities"`
	LastLoginAt       string          `json:"lastLoginAt,omitempty"`
	CreatedAt         string          `json:"createdAt"`
}

type UserAccountDTO struct {
	ID                string          `json:"id"`
	Username          string          `json:"username"`
	Email             string          `json:"email"`
	DisplayName       string          `json:"displayName"`
	Role              string          `json:"role"`
	GroupID           string          `json:"groupId"`
	GroupName         string          `json:"groupName,omitempty"`
	PreferredChannels []string        `json:"preferredChannels"`
	APIKeyPrefix      string          `json:"apiKeyPrefix"`
	APIKeyMasked      string          `json:"apiKeyMasked"`
	Status            string          `json:"status"`
	OIDCProvider      string          `json:"oidcProvider,omitempty"`
	HasLocalPassword  bool            `json:"hasLocalPassword"`
	OAuthIdentities   []OAuthIdentity `json:"oauthIdentities"`
	LastLoginAt       string          `json:"lastLoginAt,omitempty"`
	CreatedAt         string          `json:"createdAt"`
}

type UserGroup struct {
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	Slug            string   `json:"slug"`
	Description     string   `json:"description"`
	DailyQuota      int      `json:"dailyQuota"`
	MonthlyQuota    int      `json:"monthlyQuota"`
	UsedToday       int      `json:"usedToday"`
	UsedThisMonth   int      `json:"usedThisMonth"`
	RateLimitPerMin int      `json:"rateLimitPerMin"`
	AllowedChannels []string `json:"allowedChannels"`
	MemberCount     int      `json:"memberCount,omitempty"`
	CreatedAt       string   `json:"createdAt"`
}

type StoredChannel struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Type         string            `json:"type"`
	Enabled      bool              `json:"enabled"`
	IsDefault    bool              `json:"isDefault"`
	Config       map[string]string `json:"config"`
	SecretValue  string            `json:"secretValue,omitempty"`
	LastTestedAt string            `json:"lastTestedAt,omitempty"`
	LastStatus   string            `json:"lastStatus,omitempty"`
	TotalSent    int               `json:"totalSent"`
	CreatedAt    string            `json:"createdAt"`
}

type ChannelDTO struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Type         string            `json:"type"`
	Enabled      bool              `json:"enabled"`
	IsDefault    bool              `json:"isDefault"`
	Config       map[string]string `json:"config"`
	HasSecret    bool              `json:"hasSecret"`
	LastTestedAt string            `json:"lastTestedAt,omitempty"`
	LastStatus   string            `json:"lastStatus,omitempty"`
	TotalSent    int               `json:"totalSent"`
	CreatedAt    string            `json:"createdAt"`
}

type StoredSMTPRelay struct {
	ID                  string `json:"id"`
	Name                string `json:"name"`
	Provider            string `json:"provider"`
	Host                string `json:"host"`
	Port                int    `json:"port"`
	Username            string `json:"username"`
	Password            string `json:"password,omitempty"`
	FromAddress         string `json:"fromAddress"`
	FromName            string `json:"fromName"`
	TLSMode             string `json:"tlsMode"`
	Priority            int    `json:"priority"`
	Weight              int    `json:"weight"`
	DailyLimit          int    `json:"dailyLimit"`
	MonthlyLimit        int    `json:"monthlyLimit"`
	UsedToday           int    `json:"usedToday"`
	UsedThisMonth       int    `json:"usedThisMonth"`
	DailyResetHourUTC   int    `json:"dailyResetHourUtc"`
	DailyResetMinuteUTC int    `json:"dailyResetMinuteUtc"`
	MonthlyResetDay     int    `json:"monthlyResetDay"`
	ResetTimezone       string `json:"resetTimezone"`
	LastDailyResetAt    string `json:"lastDailyResetAt,omitempty"`
	LastMonthlyResetAt  string `json:"lastMonthlyResetAt,omitempty"`
	MaxRetries          int    `json:"maxRetries"`
	RetryBackoffMs      int    `json:"retryBackoffMs"`
	Enabled             bool   `json:"enabled"`
	Status              string `json:"status"`
	ConsecutiveFailures int    `json:"consecutiveFailures"`
	LastError           string `json:"lastError,omitempty"`
	LastUsedAt          string `json:"lastUsedAt,omitempty"`
}

type SMTPRelayDTO struct {
	ID                  string `json:"id"`
	Name                string `json:"name"`
	Provider            string `json:"provider"`
	Host                string `json:"host"`
	Port                int    `json:"port"`
	Username            string `json:"username"`
	HasPassword         bool   `json:"hasPassword"`
	FromAddress         string `json:"fromAddress"`
	FromName            string `json:"fromName"`
	TLSMode             string `json:"tlsMode"`
	Priority            int    `json:"priority"`
	Weight              int    `json:"weight"`
	DailyLimit          int    `json:"dailyLimit"`
	MonthlyLimit        int    `json:"monthlyLimit"`
	UsedToday           int    `json:"usedToday"`
	UsedThisMonth       int    `json:"usedThisMonth"`
	DailyResetHourUTC   int    `json:"dailyResetHourUtc"`
	DailyResetMinuteUTC int    `json:"dailyResetMinuteUtc"`
	MonthlyResetDay     int    `json:"monthlyResetDay"`
	ResetTimezone       string `json:"resetTimezone"`
	LastDailyResetAt    string `json:"lastDailyResetAt,omitempty"`
	LastMonthlyResetAt  string `json:"lastMonthlyResetAt,omitempty"`
	MaxRetries          int    `json:"maxRetries"`
	RetryBackoffMs      int    `json:"retryBackoffMs"`
	Enabled             bool   `json:"enabled"`
	Status              string `json:"status"`
	ConsecutiveFailures int    `json:"consecutiveFailures"`
	LastError           string `json:"lastError,omitempty"`
	LastUsedAt          string `json:"lastUsedAt,omitempty"`
}

type DeliveryAttempt struct {
	Attempt   int    `json:"attempt"`
	Target    string `json:"target"`
	Status    string `json:"status"`
	LatencyMs int64  `json:"latencyMs"`
	Detail    string `json:"detail"`
	Timestamp string `json:"timestamp"`
}

type DeliveryLog struct {
	ID                string            `json:"id"`
	RequestID         string            `json:"requestId"`
	Source            string            `json:"source"`
	UserID            string            `json:"userId"`
	Username          string            `json:"username"`
	GroupID           string            `json:"groupId"`
	GroupName         string            `json:"groupName"`
	Title             string            `json:"title"`
	Content           string            `json:"content"`
	Priority          string            `json:"priority"`
	Recipient         string            `json:"recipient"`
	ChannelsRequested []string          `json:"channelsRequested"`
	ChannelUsed       string            `json:"channelUsed"`
	ChannelName       string            `json:"channelName"`
	SMTPRelayUsed     string            `json:"smtpRelayUsed,omitempty"`
	Status            string            `json:"status"`
	Attempts          []DeliveryAttempt `json:"attempts"`
	CreatedAt         string            `json:"createdAt"`
}

type BackupRecord struct {
	ID        string `json:"id"`
	Filename  string `json:"filename"`
	DBDriver  string `json:"dbDriver"`
	SizeBytes int64  `json:"sizeBytes"`
	CreatedAt string `json:"createdAt"`
	Status    string `json:"status"`
}

type HourlyPoint struct {
	Hour      string `json:"hour"`
	Delivered int    `json:"delivered"`
	Failed    int    `json:"failed"`
}

type ChannelMixPoint struct {
	Type  string `json:"type"`
	Count int    `json:"count"`
}

type DashboardSummary struct {
	TotalSent24h        int               `json:"totalSent24h"`
	SuccessRate         float64           `json:"successRate"`
	ActiveChannels      int               `json:"activeChannels"`
	HealthyRelays       int               `json:"healthyRelays"`
	TotalRelays         int               `json:"totalRelays"`
	DailySMTPUsed       int               `json:"dailySmtpUsed"`
	DailySMTPCapacity   int               `json:"dailySmtpCapacity"`
	MonthlySMTPUsed     int               `json:"monthlySmtpUsed"`
	MonthlySMTPCapacity int               `json:"monthlySmtpCapacity"`
	HourlySeries        []HourlyPoint     `json:"hourlySeries"`
	ChannelBreakdown    []ChannelMixPoint `json:"channelBreakdown"`
	RecentLogs          []DeliveryLog     `json:"recentLogs"`
}

type WorkspaceState struct {
	Groups   []UserGroup       `json:"groups"`
	Users    []StoredUser      `json:"users"`
	Channels []StoredChannel   `json:"channels"`
	Relays   []StoredSMTPRelay `json:"relays"`
	Logs     []DeliveryLog     `json:"logs"`
	Backups  []BackupRecord    `json:"backups"`
}

type sessionEntry struct {
	Token     string
	UserID    string
	ExpiresAt time.Time
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func generateAPIKey() (raw, prefix, masked, hash string) {
	raw = "ntf_api_" + randomHex(18)
	prefix = raw[:14]
	masked = prefix + "••••••••" + raw[len(raw)-4:]
	hash = hashToken(raw)
	return
}

func maskDSN(driver, dsn string) string {
	if driver != "mysql" {
		return dsn
	}
	// Format: user:pass@tcp(host:port)/db?...
	at := strings.Index(dsn, "@")
	if at <= 0 {
		return dsn
	}
	creds := dsn[:at]
	colon := strings.Index(creds, ":")
	if colon < 0 {
		return dsn
	}
	return fmt.Sprintf("%s:******%s", creds[:colon], dsn[at:])
}
