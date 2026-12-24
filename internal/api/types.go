package api

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/acme/notify/internal/cache"
)

// BootstrapConfig is persisted to <dataDir>/config.json so restarts reconnect to
// the exact database, Redis, SMTP Inbound, Alert Policy, and OAuth configuration.
type BootstrapConfig struct {
	Initialized         bool              `json:"initialized"`
	LockedAt            string            `json:"lockedAt,omitempty"`
	DBDriver            string            `json:"dbDriver"`
	DBDSN               string            `json:"dbDsn"`
	Redis               cache.RedisConfig `json:"redis"`
	SiteTitle           string            `json:"siteTitle,omitempty"`
	SiteSubtitle        string            `json:"siteSubtitle,omitempty"`
	IssuerURL           string            `json:"issuerUrl"`
	BackupEnabled       bool              `json:"backupEnabled"`
	BackupIntervalHours int               `json:"backupIntervalHours"`
	BackupRetentionDays int               `json:"backupRetentionDays"`
	SMTPStrategy        string            `json:"smtpStrategy"`
	SMTPInbound         SMTPInboundConfig `json:"smtpInbound"`
	RelayAlertPolicy    RelayAlertPolicy  `json:"relayAlertPolicy"`
	OAuthIssuer         string           `json:"oauthIssuer"`
	OAuthClientID       string           `json:"oauthClientId"`
	OAuthClientSecret   string           `json:"oauthClientSecret,omitempty"`
	OAuthRedirectURI    string           `json:"oauthRedirectUri"`
	OAuthVerified       bool             `json:"oauthVerified"`
	OAuthEnabled        bool             `json:"oauthEnabled"`
	OAuthLastTestResult *OAuthTestResult `json:"oauthLastTestResult,omitempty"`
	AllowNewUserReg     bool             `json:"allowNewUserRegistration"`
	TurnstileEnabled    bool             `json:"turnstileEnabled"`
	TurnstileSiteKey    string           `json:"turnstileSiteKey,omitempty"`
	TurnstileSecretKey  string           `json:"turnstileSecretKey,omitempty"`
	VAPIDSubject        string           `json:"vapidSubject,omitempty"`
	VAPIDPublicKey      string           `json:"vapidPublicKey,omitempty"`
	VAPIDPrivateKey     string           `json:"vapidPrivateKey,omitempty"`
}

type SMTPInboundConfig struct {
	Enabled           bool   `json:"enabled"`
	ListenHost        string `json:"listenHost"`
	StartTLSPort      int    `json:"starttlsPort"`
	SMTPSPort         int    `json:"smtpsPort"`
	SenderRewriteMode string `json:"senderRewriteMode"`
	MaxQueueRetries   int    `json:"maxQueueRetries"`
}

type RelayAlertPolicy struct {
	Enabled             bool     `json:"enabled"`
	AlertChannels       []string `json:"alertChannels"`
	AdminRecipients     string   `json:"adminRecipients"`
	QuotaWarningPercent int      `json:"quotaWarningPercent"`
	OnQuotaExhausted    bool     `json:"onQuotaExhausted"`
	OnRelayFailure      bool     `json:"onRelayFailure"`
	OnAllRelaysDown     bool     `json:"onAllRelaysDown"`
	CooldownMinutes     int      `json:"cooldownMinutes"`
}

type RelayIncidentAlert struct {
	ID               string   `json:"id"`
	Severity         string   `json:"severity"`
	EventType        string   `json:"eventType"`
	RelayID          string   `json:"relayId,omitempty"`
	RelayName        string   `json:"relayName,omitempty"`
	Title            string   `json:"title"`
	Message          string   `json:"message"`
	NotifiedChannels []string `json:"notifiedChannels"`
	Acknowledged     bool     `json:"acknowledged"`
	CreatedAt        string   `json:"createdAt"`
}

type SenderRewriteResult struct {
	Mode          string `json:"mode"`
	ClientFrom    string `json:"clientFrom"`
	EnvelopeFrom  string `json:"envelopeFrom"`
	HeaderFrom    string `json:"headerFrom"`
	ReplyTo       string `json:"replyTo,omitempty"`
	XOriginalFrom string `json:"xOriginalFrom,omitempty"`
	Rewritten     bool   `json:"rewritten"`
	Reason        string `json:"reason"`
}

type SMTPQueueItem struct {
	ID             string               `json:"id"`
	UserID         string               `json:"userId"`
	Username       string               `json:"username"`
	ClientApp      string               `json:"clientApp"`
	ClientFrom     string               `json:"clientFrom"`
	ClientFromName string               `json:"clientFromName,omitempty"`
	To             string               `json:"to"`
	Subject        string               `json:"subject"`
	Body           string               `json:"body"`
	Status         string               `json:"status"`
	RetryCount     int                  `json:"retryCount"`
	MaxRetries     int                  `json:"maxRetries"`
	RelayUsed      string               `json:"relayUsed,omitempty"`
	SenderRewrite  *SenderRewriteResult `json:"senderRewrite,omitempty"`
	Error          string               `json:"error,omitempty"`
	CreatedAt      string               `json:"createdAt"`
	ProcessedAt    string               `json:"processedAt,omitempty"`
}

type StoredWebPushSubscription struct {
	ID            string `json:"id"`
	UserID        string `json:"userId"`
	Endpoint      string `json:"endpoint"`
	P256dh        string `json:"p256dh"`
	Auth          string `json:"auth"`
	GatewayHost   string `json:"gatewayHost"`
	DeviceLabel   string `json:"deviceLabel"`
	Browser       string `json:"browser"`
	CreatedAt     string `json:"createdAt"`
	LastSuccessAt string `json:"lastSuccessAt,omitempty"`
	LastError     string `json:"lastError,omitempty"`
}

type WebPushSubscriptionDTO struct {
	ID            string `json:"id"`
	UserID        string `json:"userId"`
	Endpoint      string `json:"endpoint"`
	GatewayHost   string `json:"gatewayHost"`
	DeviceLabel   string `json:"deviceLabel"`
	Browser       string `json:"browser"`
	CreatedAt     string `json:"createdAt"`
	LastSuccessAt string `json:"lastSuccessAt,omitempty"`
	LastError     string `json:"lastError,omitempty"`
}

type OAuthTestCheck struct {
	Name   string `json:"name"`
	Ok     bool   `json:"ok"`
	Detail string `json:"detail"`
}

type OAuthTestResult struct {
	Ok                    bool             `json:"ok"`
	TestedAt              string           `json:"testedAt"`
	Mode                  string           `json:"mode"`
	IssuerResolved        string           `json:"issuerResolved,omitempty"`
	AuthorizationEndpoint string           `json:"authorizationEndpoint,omitempty"`
	TokenEndpoint         string           `json:"tokenEndpoint,omitempty"`
	UserinfoEndpoint      string           `json:"userinfoEndpoint,omitempty"`
	JWKSURI               string           `json:"jwksUri,omitempty"`
	LatencyMs             int64            `json:"latencyMs,omitempty"`
	Checks                []OAuthTestCheck `json:"checks"`
	Error                 string           `json:"error,omitempty"`
}

type OAuthConfigDTO struct {
	Issuer                   string           `json:"issuer"`
	ClientID                 string           `json:"clientId"`
	HasClientSecret          bool             `json:"hasClientSecret"`
	RedirectURI              string           `json:"redirectUri"`
	AllowNewUserRegistration bool             `json:"allowNewUserRegistration"`
	Verified                 bool             `json:"verified"`
	Enabled                  bool             `json:"enabled"`
	LastTestResult           *OAuthTestResult `json:"lastTestResult,omitempty"`
}

type TurnstileConfigDTO struct {
	Enabled      bool   `json:"enabled"`
	SiteKey      string `json:"siteKey"`
	HasSecretKey bool   `json:"hasSecretKey"`
}

type SystemSMTPAccess struct {
	Allowed           bool `json:"allowed"`
	HealthyRelayCount int  `json:"healthyRelayCount"`
	TotalRelayCount   int  `json:"totalRelayCount"`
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
	SiteTitle           string             `json:"siteTitle"`
	SiteSubtitle        string             `json:"siteSubtitle"`
	IssuerURL           string             `json:"issuerUrl"`
	OIDCEnabled         bool               `json:"oidcEnabled"`
	OAuth               OAuthConfigDTO     `json:"oauth"`
	Turnstile           TurnstileConfigDTO `json:"turnstile"`
	SocialProviders     SocialProvidersDTO `json:"socialProviders"`
	TLSMode             string             `json:"tlsMode"`
	TLSCertSubject      string             `json:"tlsCertSubject"`
	TLSExpiresAt        string             `json:"tlsExpiresAt"`
	SMTPStrategy        string             `json:"smtpStrategy"`
	SMTPInbound         SMTPInboundConfig  `json:"smtpInbound"`
	RelayAlertPolicy    RelayAlertPolicy   `json:"relayAlertPolicy"`
}

type OAuthIdentity struct {
	ID          string `json:"id"`
	UserID      string `json:"userId"`
	Provider    string `json:"provider"`
	ProviderSub string `json:"providerSub"`
	Email       string `json:"email"`
	LinkedAt    string `json:"linkedAt"`
}

type NotificationRoutingRule struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Enabled          bool     `json:"enabled"`
	MatchSources     []string `json:"matchSources"`
	Keywords         []string `json:"keywords"`
	SourceTag        string   `json:"sourceTag,omitempty"`
	Priorities       []string `json:"priorities"`
	TargetChannelIDs []string `json:"targetChannelIds"`
	StopOnMatch      bool     `json:"stopOnMatch"`
}

type PersonalPortalStats struct {
	SentToday               int     `json:"sentToday"`
	SentTotal               int     `json:"sentTotal"`
	SuccessRate             float64 `json:"successRate"`
	ConfiguredChannelsCount int     `json:"configuredChannelsCount"`
	EnabledChannelsCount    int     `json:"enabledChannelsCount"`
	WebPushDeviceCount      int     `json:"webPushDeviceCount"`
	ActiveRoutingRulesCount int     `json:"activeRoutingRulesCount"`
	TotalRoutingRulesCount  int     `json:"totalRoutingRulesCount"`
}

type StoredUser struct {
	ID                     string                    `json:"id"`
	Username               string                    `json:"username"`
	Email                  string                    `json:"email"`
	DisplayName            string                    `json:"displayName"`
	PasswordHash           string                    `json:"passwordHash"`
	Role                   string                    `json:"role"`
	GroupID                string                    `json:"groupId"`
	PreferredChannels      []string                  `json:"preferredChannels"`
	RoutingRules           []NotificationRoutingRule `json:"routingRules,omitempty"`
	PersonalChannelTargets map[string]string         `json:"personalChannelTargets,omitempty"`
	AllowSystemSMTPPool    bool                      `json:"allowSystemSmtpPool"`
	PersonalSMTPStrategy   string                    `json:"personalSmtpStrategy,omitempty"`
	APIKeyPrefix           string                    `json:"apiKeyPrefix"`
	APIKeyMasked           string                    `json:"apiKeyMasked"`
	APIKeyHash             string                    `json:"apiKeyHash"`
	APIKeyCreatedAt        string                    `json:"apiKeyCreatedAt,omitempty"`
	APIKeyExpiresAt        *string                   `json:"apiKeyExpiresAt,omitempty"`
	SendKeyPrefix          string                    `json:"sendKeyPrefix,omitempty"`
	SendKeyMasked          string                    `json:"sendKeyMasked,omitempty"`
	SendKeyHash            string                    `json:"sendKeyHash,omitempty"`
	SendKeyCreatedAt       string                    `json:"sendKeyCreatedAt,omitempty"`
	SendKeyExpiresAt       *string                   `json:"sendKeyExpiresAt,omitempty"`
	WebhookTokenPrefix     string                    `json:"webhookTokenPrefix,omitempty"`
	WebhookTokenMasked     string                    `json:"webhookTokenMasked,omitempty"`
	WebhookTokenHash       string                    `json:"webhookTokenHash,omitempty"`
	WebhookTokenCreatedAt  string                    `json:"webhookTokenCreatedAt,omitempty"`
	WebhookTokenExpiresAt  *string                   `json:"webhookTokenExpiresAt,omitempty"`
	WebhookSecret          string                    `json:"webhookSecret,omitempty"`
	SMTPUsername           string                    `json:"smtpUsername,omitempty"`
	SMTPPasswordPrefix     string                    `json:"smtpPasswordPrefix,omitempty"`
	SMTPPasswordMasked     string                    `json:"smtpPasswordMasked,omitempty"`
	SMTPPasswordHash       string                    `json:"smtpPasswordHash,omitempty"`
	SMTPPasswordCreatedAt  string                    `json:"smtpPasswordCreatedAt,omitempty"`
	SMTPPasswordExpiresAt  *string                   `json:"smtpPasswordExpiresAt,omitempty"`
	Status                 string                    `json:"status"`
	DeleteProtected        bool                      `json:"deleteProtected,omitempty"`
	OIDCProvider           string                    `json:"oidcProvider,omitempty"`
	HasLocalPassword       bool                      `json:"hasLocalPassword"`
	OAuthIdentities        []OAuthIdentity           `json:"oauthIdentities"`
	LastLoginAt            string                    `json:"lastLoginAt,omitempty"`
	CreatedAt              string                    `json:"createdAt"`
}

type UserAccountDTO struct {
	ID                      string                    `json:"id"`
	Username                string                    `json:"username"`
	Email                   string                    `json:"email"`
	DisplayName             string                    `json:"displayName"`
	Role                    string                    `json:"role"`
	GroupID                 string                    `json:"groupId"`
	GroupName               string                    `json:"groupName,omitempty"`
	PreferredChannels       []string                  `json:"preferredChannels"`
	RoutingRules            []NotificationRoutingRule `json:"routingRules"`
	PersonalChannelTargets  map[string]string         `json:"personalChannelTargets,omitempty"`
	AllowSystemSMTPPool     bool                      `json:"allowSystemSmtpPool"`
	PersonalSMTPStrategy    string                    `json:"personalSmtpStrategy,omitempty"`
	APIKeyPrefix            string                    `json:"apiKeyPrefix"`
	APIKeyMasked            string                    `json:"apiKeyMasked"`
	APIKeyCreatedAt         string                    `json:"apiKeyCreatedAt,omitempty"`
	APIKeyExpiresAt         *string                   `json:"apiKeyExpiresAt,omitempty"`
	SendKeyPrefix           string                    `json:"sendKeyPrefix,omitempty"`
	SendKeyMasked           string                    `json:"sendKeyMasked,omitempty"`
	SendKeyCreatedAt        string                    `json:"sendKeyCreatedAt,omitempty"`
	SendKeyExpiresAt        *string                   `json:"sendKeyExpiresAt,omitempty"`
	WebhookTokenPrefix      string                    `json:"webhookTokenPrefix,omitempty"`
	WebhookTokenMasked      string                    `json:"webhookTokenMasked,omitempty"`
	WebhookTokenCreatedAt   string                    `json:"webhookTokenCreatedAt,omitempty"`
	WebhookTokenExpiresAt   *string                   `json:"webhookTokenExpiresAt,omitempty"`
	WebhookSecretConfigured bool                      `json:"webhookSecretConfigured"`
	SMTPUsername            string                    `json:"smtpUsername,omitempty"`
	SMTPPasswordPrefix      string                    `json:"smtpPasswordPrefix,omitempty"`
	SMTPPasswordMasked      string                    `json:"smtpPasswordMasked,omitempty"`
	SMTPPasswordConfigured  bool                      `json:"smtpPasswordConfigured"`
	SMTPPasswordCreatedAt   string                    `json:"smtpPasswordCreatedAt,omitempty"`
	SMTPPasswordExpiresAt   *string                   `json:"smtpPasswordExpiresAt,omitempty"`
	Status                  string                    `json:"status"`
	DeleteProtected         bool                      `json:"deleteProtected,omitempty"`
	OIDCProvider            string                    `json:"oidcProvider,omitempty"`
	HasLocalPassword        bool                      `json:"hasLocalPassword"`
	OAuthIdentities         []OAuthIdentity           `json:"oauthIdentities"`
	LastLoginAt             string                    `json:"lastLoginAt,omitempty"`
	CreatedAt               string                    `json:"createdAt"`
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
	AllowedChannels []string               `json:"allowedChannels"`
	AppQuota        *GroupApplicationQuota `json:"appQuota,omitempty"`
	MemberCount     int                    `json:"memberCount,omitempty"`
	Locked          bool                   `json:"locked,omitempty"`
	CreatedAt       string                 `json:"createdAt"`
}

type StoredChannel struct {
	ID           string            `json:"id"`
	OwnerUserID  string            `json:"ownerUserId,omitempty"`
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
	OwnerUserID  string            `json:"ownerUserId,omitempty"`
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
	ID                    string   `json:"id"`
	OwnerUserID           string   `json:"ownerUserId,omitempty"`
	Name                  string   `json:"name"`
	Provider              string   `json:"provider"`
	Host                  string   `json:"host"`
	Port                  int      `json:"port"`
	Username              string   `json:"username"`
	Password              string   `json:"password,omitempty"`
	FromAddress           string   `json:"fromAddress"`
	FromName              string   `json:"fromName"`
	VerifiedDomains       []string `json:"verifiedDomains,omitempty"`
	SenderRewriteOverride string   `json:"senderRewriteOverride,omitempty"`
	TLSMode               string   `json:"tlsMode"`
	Priority              int      `json:"priority"`
	Weight                int      `json:"weight"`
	DailyLimit            int      `json:"dailyLimit"`
	MonthlyLimit          int      `json:"monthlyLimit"`
	UsedToday             int      `json:"usedToday"`
	UsedThisMonth         int      `json:"usedThisMonth"`
	DailyResetHourUTC     int      `json:"dailyResetHourUtc"`
	DailyResetMinuteUTC   int      `json:"dailyResetMinuteUtc"`
	MonthlyResetDay       int      `json:"monthlyResetDay"`
	ResetTimezone         string   `json:"resetTimezone"`
	LastDailyResetAt      string   `json:"lastDailyResetAt,omitempty"`
	LastMonthlyResetAt    string   `json:"lastMonthlyResetAt,omitempty"`
	MaxRetries            int      `json:"maxRetries"`
	RetryBackoffMs        int      `json:"retryBackoffMs"`
	Enabled               bool     `json:"enabled"`
	Status                string   `json:"status"`
	ConsecutiveFailures   int      `json:"consecutiveFailures"`
	LastError             string   `json:"lastError,omitempty"`
	LastUsedAt            string   `json:"lastUsedAt,omitempty"`
}

type SMTPRelayDTO struct {
	ID                    string   `json:"id"`
	OwnerUserID           string   `json:"ownerUserId,omitempty"`
	Name                  string   `json:"name"`
	Provider              string   `json:"provider"`
	Host                  string   `json:"host"`
	Port                  int      `json:"port"`
	Username              string   `json:"username"`
	HasPassword           bool     `json:"hasPassword"`
	FromAddress           string   `json:"fromAddress"`
	FromName              string   `json:"fromName"`
	VerifiedDomains       []string `json:"verifiedDomains,omitempty"`
	SenderRewriteOverride string   `json:"senderRewriteOverride,omitempty"`
	TLSMode               string   `json:"tlsMode"`
	Priority              int      `json:"priority"`
	Weight                int      `json:"weight"`
	DailyLimit            int      `json:"dailyLimit"`
	MonthlyLimit          int      `json:"monthlyLimit"`
	UsedToday             int      `json:"usedToday"`
	UsedThisMonth         int      `json:"usedThisMonth"`
	DailyResetHourUTC     int      `json:"dailyResetHourUtc"`
	DailyResetMinuteUTC   int      `json:"dailyResetMinuteUtc"`
	MonthlyResetDay       int      `json:"monthlyResetDay"`
	ResetTimezone         string   `json:"resetTimezone"`
	LastDailyResetAt      string   `json:"lastDailyResetAt,omitempty"`
	LastMonthlyResetAt    string   `json:"lastMonthlyResetAt,omitempty"`
	MaxRetries            int      `json:"maxRetries"`
	RetryBackoffMs        int      `json:"retryBackoffMs"`
	Enabled               bool     `json:"enabled"`
	Status                string   `json:"status"`
	ConsecutiveFailures   int      `json:"consecutiveFailures"`
	LastError             string   `json:"lastError,omitempty"`
	LastUsedAt            string   `json:"lastUsedAt,omitempty"`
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
	ID                string               `json:"id"`
	RequestID         string               `json:"requestId"`
	Source            string               `json:"source"`
	SourceTag         string               `json:"sourceTag,omitempty"`
	MatchedRuleNames  []string             `json:"matchedRuleNames,omitempty"`
	UserID            string               `json:"userId"`
	Username          string               `json:"username"`
	GroupID           string               `json:"groupId"`
	GroupName         string               `json:"groupName"`
	Title             string               `json:"title"`
	Content           string               `json:"content"`
	Priority          string               `json:"priority"`
	Recipient         string               `json:"recipient"`
	ChannelsRequested []string             `json:"channelsRequested"`
	ChannelUsed       string               `json:"channelUsed"`
	ChannelName       string               `json:"channelName"`
	SMTPRelayUsed     string               `json:"smtpRelayUsed,omitempty"`
	SenderRewrite     *SenderRewriteResult `json:"senderRewrite,omitempty"`
	Status            string               `json:"status"`
	Attempts          []DeliveryAttempt    `json:"attempts"`
	CreatedAt         string               `json:"createdAt"`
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
	QueuedSMTPCount     int               `json:"queuedSmtpCount"`
	UnackRelayAlerts    int               `json:"unackRelayAlerts"`
	HourlySeries        []HourlyPoint     `json:"hourlySeries"`
	ChannelBreakdown    []ChannelMixPoint `json:"channelBreakdown"`
	RecentLogs          []DeliveryLog     `json:"recentLogs"`
	ActiveApplets       int               `json:"activeApplets"`
	TotalServices       int               `json:"totalServices"`
	AppletRunsToday     int               `json:"appletRunsToday"`
}

type WorkspaceState struct {
	Groups               []UserGroup                 `json:"groups"`
	Users                []StoredUser                `json:"users"`
	Channels             []StoredChannel             `json:"channels"`
	Relays               []StoredSMTPRelay           `json:"relays"`
	Logs                 []DeliveryLog               `json:"logs"`
	Backups              []BackupRecord              `json:"backups"`
	RelayAlerts          []RelayIncidentAlert        `json:"relayAlerts"`
	SMTPQueue            []SMTPQueueItem             `json:"smtpQueue"`
	WebPushSubscriptions []StoredWebPushSubscription `json:"webPushSubscriptions"`
	Services             []StoredService             `json:"services,omitempty"`
	Applets              []AppletDefinition          `json:"applets,omitempty"`
	Templates            []AppletTemplate            `json:"templates,omitempty"`
	AppletRuns           []AppletRunRecord           `json:"appletRuns,omitempty"`
}

type sessionEntry struct {
	Token     string
	UserID    string
	ExpiresAt time.Time
}

type pendingOAuthState struct {
	NonceHash    string
	CodeVerifier string
	ReturnTo     string
	IsTest       bool
	ExpiresAt    time.Time
}

type loginAttemptBucket struct {
	Count   int
	ResetAt time.Time
}

type pendingOAuthBind struct {
	Provider    string
	ProviderSub string
	Email       string
	Name        string
	ExpiresAt   time.Time
}

func defaultSMTPInboundConfig() SMTPInboundConfig {
	return SMTPInboundConfig{
		Enabled:           true,
		ListenHost:        "0.0.0.0",
		StartTLSPort:      2587,
		SMTPSPort:         2465,
		SenderRewriteMode: "force_relay_sender_preserve_reply_to",
		MaxQueueRetries:   3,
	}
}

func defaultRelayAlertPolicy() RelayAlertPolicy {
	return RelayAlertPolicy{
		Enabled:             true,
		AlertChannels:       []string{"wecom", "webhook"},
		AdminRecipients:     "",
		QuotaWarningPercent: 80,
		OnQuotaExhausted:    true,
		OnRelayFailure:      true,
		OnAllRelaysDown:     true,
		CooldownMinutes:     15,
	}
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

func generateSendKey() (raw, prefix, masked, hash string) {
	raw = "ntf_send_" + randomHex(16)
	prefix = raw[:15]
	masked = prefix + "••••••••" + raw[len(raw)-4:]
	hash = hashToken(raw)
	return
}

func generateSMTPPassword() (raw, prefix, masked, hash string) {
	raw = "ntf_smtp_" + randomHex(16)
	prefix = raw[:15]
	masked = prefix + "••••••••" + raw[len(raw)-4:]
	hash = hashToken(raw)
	return
}

func generateWebhookToken() (raw, prefix, masked, hash string) {
	raw = "ntf_whk_" + randomHex(16)
	prefix = raw[:14]
	masked = prefix + "••••••••" + raw[len(raw)-4:]
	hash = hashToken(raw)
	return
}

// generateVAPIDKeyPair creates a standard uncompressed P-256 ECDSA key pair for RFC 8291 Web Push.
func generateVAPIDKeyPair() (pubKey string, privKey string) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return "", ""
	}
	pubBytes := make([]byte, 65)
	pubBytes[0] = 0x04
	xBytes := key.PublicKey.X.Bytes()
	yBytes := key.PublicKey.Y.Bytes()
	copy(pubBytes[1+(32-len(xBytes)):33], xBytes)
	copy(pubBytes[33+(32-len(yBytes)):65], yBytes)
	privBytes := make([]byte, 32)
	dBytes := key.D.Bytes()
	copy(privBytes[32-len(dBytes):], dBytes)
	return base64.RawURLEncoding.EncodeToString(pubBytes), base64.RawURLEncoding.EncodeToString(privBytes)
}

func maskDSN(driver, dsn string) string {
	if driver != "mysql" {
		return dsn
	}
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
