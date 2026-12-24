import type { GroupApplicationQuota, SystemPresetBinding } from './automation';

export type Locale = 'zh-CN' | 'en-US' | 'ja-JP';
export type ThemeMode = 'system' | 'light' | 'dark';

export type ChannelType =
  | 'smtp'
  | 'webhook'
  | 'wecom'
  | 'wecom_app'
  | 'dingtalk'
  | 'feishu'
  | 'telegram'
  | 'slack'
  | 'bark'
  | 'pushplus'
  | 'webpush';

export type SmtpRoutingStrategy = 'failover' | 'weighted_round_robin' | 'least_used';

export type SmtpHealthStatus = 'healthy' | 'degraded' | 'exhausted' | 'disabled';

export type SenderRewriteMode =
  | 'force_relay_sender_preserve_reply_to'
  | 'domain_match_else_rewrite'
  | 'passthrough_strict';

export interface SenderRewriteResult {
  mode: SenderRewriteMode;
  clientFrom: string;
  envelopeFrom: string;
  headerFrom: string;
  replyTo?: string;
  xOriginalFrom?: string;
  rewritten: boolean;
  reason: string;
}

export interface SmtpRelay {
  id: string;
  ownerUserId?: string; // undefined = system relay pool; set = personal user relay pool
  name: string;
  provider: 'brevo' | 'mailersend' | 'resend' | 'ses' | 'custom';
  host: string;
  port: number;
  username: string;
  password?: string;
  hasPassword?: boolean;
  fromAddress: string;
  fromName: string;
  verifiedDomains?: string[]; // SPF/DKIM verified domains allowed by this relay
  senderRewriteOverride?: SenderRewriteMode;
  tlsMode: 'starttls' | 'smtps' | 'none';
  priority: number; // Lower = higher priority in failover mode
  weight: number; // Relative weight for weighted round robin
  dailyLimit: number; // 0 = unlimited
  monthlyLimit: number; // 0 = unlimited
  usedToday: number;
  usedThisMonth: number;
  dailyResetHourUtc: number; // 0-23 (e.g., Resend = 0 => 00:00 UTC / 08:00 Beijing)
  dailyResetMinuteUtc: number; // 0-59
  monthlyResetDay: number; // 1-28 (day of month in UTC)
  resetTimezone: string; // Reference display timezone (e.g., 'UTC', 'Asia/Shanghai')
  lastDailyResetAt?: string;
  lastMonthlyResetAt?: string;
  nextDailyResetAt?: string;
  nextMonthlyResetAt?: string;
  maxRetries: number;
  retryBackoffMs: number;
  enabled: boolean;
  status: SmtpHealthStatus;
  consecutiveFailures: number;
  lastError?: string;
  lastUsedAt?: string;
  simulatedFailure?: boolean; // Only settable in SIM mode for failover testing
}

export interface SmtpInboundConfig {
  enabled: boolean;
  listenHost: string;
  starttlsPort: number;
  smtpsPort: number;
  senderRewriteMode: SenderRewriteMode;
  maxQueueRetries: number;
}

export interface RelayAlertPolicy {
  enabled: boolean;
  alertChannels: ChannelType[]; // Non-SMTP channels (e.g. WeCom, DingTalk, Feishu, Telegram, Webhook)
  adminRecipients: string;
  quotaWarningPercent: number; // e.g. 80 (%)
  onQuotaExhausted: boolean;
  onRelayFailure: boolean;
  onAllRelaysDown: boolean;
  cooldownMinutes: number;
}

export type RelayAlertEventType =
  | 'quota_warning'
  | 'quota_exhausted'
  | 'relay_failure'
  | 'all_relays_down'
  | 'test_alert';

export interface RelayIncidentAlert {
  id: string;
  severity: 'warning' | 'critical';
  eventType: RelayAlertEventType;
  relayId?: string;
  relayName?: string;
  title: string;
  message: string;
  notifiedChannels: ChannelType[];
  acknowledged: boolean;
  createdAt: string;
}

export type SmtpQueueStatus =
  | 'queued'
  | 'processing'
  | 'paused'
  | 'delivered'
  | 'retrying'
  | 'dead_letter';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'critical';

export type RoutingMatchSource =
  | 'any'
  | 'sendkey'
  | 'webhook'
  | 'smtp_inbound'
  | 'api'
  | 'mcp'
  | 'test';

export interface NotificationRoutingRule {
  id: string;
  name: string;
  enabled: boolean;
  matchKeywords: string[];
  matchSources: RoutingMatchSource[];
  matchSourceTag?: string;
  matchPriorities?: NotificationPriority[];
  targetChannelIds: string[];
  stopOnMatch?: boolean;
}

export interface SmtpQueueItem {
  id: string;
  userId: string;
  username: string;
  clientApp: string;
  clientFrom: string;
  clientFromName?: string;
  to: string;
  subject: string;
  body: string;
  status: SmtpQueueStatus;
  retryCount: number;
  maxRetries: number;
  relayUsed?: string;
  senderRewrite?: SenderRewriteResult;
  error?: string;
  createdAt: string;
  processedAt?: string;
}

export interface NotificationChannel {
  id: string;
  ownerUserId?: string; // undefined = system channel; set = user's personal channel
  name: string;
  type: ChannelType;
  enabled: boolean;
  isDefault: boolean;
  config: Record<string, string>;
  hasSecret?: boolean;
  lastTestedAt?: string;
  lastStatus?: 'ok' | 'error';
  totalSent: number;
  createdAt: string;
}

export interface UserGroup {
  id: string;
  name: string;
  slug: string;
  description: string;
  dailyQuota: number;
  monthlyQuota: number;
  usedToday: number;
  usedThisMonth: number;
  rateLimitPerMin: number;
  allowedChannels: ChannelType[];
  appQuota?: GroupApplicationQuota;
  locked?: boolean;
  memberCount?: number;
  createdAt: string;
}

export type UserRole = 'super_admin' | 'admin' | 'member';

export interface OAuthIdentity {
  id: string;
  userId: string;
  provider: string; // e.g., 'wimotek'
  providerSub: string;
  email: string;
  linkedAt: string;
}

export interface OAuthTestCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface OAuthTestResult {
  ok: boolean;
  testedAt: string;
  mode: 'link_probe' | 'popup_live';
  issuerResolved?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  userinfoEndpoint?: string;
  jwksUri?: string;
  latencyMs?: number;
  checks: OAuthTestCheck[];
  error?: string;
}

export interface OAuthConfig {
  issuer: string; // OAUTH_ISSUER
  clientId: string; // OAUTH_CLIENT_ID
  hasClientSecret: boolean; // OAUTH_CLIENT_SECRET (never exposed raw to browser)
  redirectUri: string; // OAUTH_REDIRECT_URI
  allowNewUserRegistration: boolean; // Default: true
  enabled: boolean; // Officially enabled ONLY after passing Link Test
  verified: boolean; // True when current saved config passed Link Test
  configFingerprint?: string;
  lastTestedAt?: string;
  lastTestResult?: OAuthTestResult;
}

export interface TurnstileConfig {
  enabled: boolean;
  siteKey: string;
  hasSecretKey: boolean; // TURNSTILE_SECRET_KEY (never exposed raw to browser)
}

export interface SystemSmtpAccess {
  allowed: boolean;
  healthyRelayCount: number;
  totalRelayCount: number;
}

export interface PendingOAuthProfile {
  provider: string;
  providerSub: string;
  email: string;
  name: string;
  allowNewUserRegistration: boolean;
  expiresAt: string;
}

export interface UserAccount {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  groupId: string;
  groupName?: string;
  preferredChannels: string[]; // Channel IDs (legacy)
  routingRules?: NotificationRoutingRule[];
  personalChannelTargets?: Record<string, string>; // Per-channel personal receiver override (email/chatId/webhook)
  apiKeyPrefix: string;
  apiKeyMasked: string;
  apiKeyCreatedAt?: string;
  apiKeyExpiresAt?: string | null;
  sendKeyPrefix?: string;
  sendKeyMasked?: string;
  sendKeyCreatedAt?: string;
  sendKeyExpiresAt?: string | null;
  webhookTokenPrefix?: string;
  webhookTokenMasked?: string;
  webhookTokenCreatedAt?: string;
  webhookTokenExpiresAt?: string | null;
  webhookSecretConfigured?: boolean;
  smtpUsername?: string;
  smtpPasswordPrefix?: string;
  smtpPasswordMasked?: string;
  smtpPasswordConfigured?: boolean;
  smtpPasswordCreatedAt?: string;
  smtpPasswordExpiresAt?: string | null;
  status: 'active' | 'locked';
  deleteProtected?: boolean;
  oidcProvider?: 'local' | 'wimotek' | 'github' | 'google' | 'wecom';
  hasLocalPassword: boolean;
  allowSystemSmtpPool?: boolean; // Admin-controlled permission to fall back to system SMTP relay pool
  personalSmtpStrategy?: SmtpRoutingStrategy;
  oauthIdentities: OAuthIdentity[];
  lastLoginAt?: string;
  createdAt: string;
}

export interface DeliveryAttempt {
  attempt: number;
  target: string; // Relay name or channel endpoint
  status: 'success' | 'failed' | 'skipped_quota' | 'retrying';
  latencyMs: number;
  detail: string;
  timestamp: string;
}

export interface DeliveryLog {
  id: string;
  requestId: string;
  source: 'api' | 'sendkey' | 'webhook' | 'smtp_inbound' | 'mcp' | 'console' | 'test' | 'system_alert';
  sourceTag?: string;
  matchedRuleNames?: string[];
  userId: string;
  username: string;
  groupId: string;
  groupName: string;
  title: string;
  content: string;
  priority: NotificationPriority;
  recipient: string;
  channelsRequested: ChannelType[];
  channelUsed: ChannelType;
  channelName: string;
  smtpRelayUsed?: string;
  senderRewrite?: SenderRewriteResult;
  status: 'delivered' | 'failed' | 'partial';
  attempts: DeliveryAttempt[];
  createdAt: string;
}

export interface BackupRecord {
  id: string;
  filename: string;
  dbDriver: 'sqlite3' | 'mysql';
  sizeBytes: number;
  createdAt: string;
  status: 'completed' | 'verified';
}

export interface SystemConfig {
  initialized: boolean;
  lockedAt?: string;
  dbDriver: 'sqlite3' | 'mysql';
  dbDsnMasked: string;
  sqliteWalMode: boolean;
  sqliteBusyTimeoutMs: number;
  backupEnabled: boolean;
  backupIntervalHours: number;
  backupRetentionDays: number;
  cacheDriver: 'redis' | 'sql_cache';
  redisAddr?: string;
  redisUsername?: string;
  redisHasPassword?: boolean;
  redisDb?: number;
  redisTls?: boolean;
  siteTitle?: string;
  siteSubtitle?: string;
  issuerUrl: string;
  oidcEnabled: boolean;
  oauth: OAuthConfig;
  turnstile: TurnstileConfig;
  socialProviders: {
    github: boolean;
    google: boolean;
    wecom: boolean;
  };
  tlsMode: 'mounted_certs' | 'self_signed';
  tlsCertSubject: string;
  tlsExpiresAt: string;
  smtpStrategy: SmtpRoutingStrategy;
  smtpInbound: SmtpInboundConfig;
  relayAlertPolicy: RelayAlertPolicy;
  simMode: boolean;
}

export interface DashboardSummary {
  totalSent24h: number;
  successRate: number;
  activeChannels: number;
  healthyRelays: number;
  totalRelays: number;
  dailySmtpUsed: number;
  dailySmtpCapacity: number;
  monthlySmtpUsed: number;
  monthlySmtpCapacity: number;
  queuedSmtpCount: number;
  unackRelayAlerts: number;
  hourlySeries: Array<{ hour: string; delivered: number; failed: number }>;
  channelBreakdown: Array<{ type: ChannelType; count: number }>;
  recentLogs: DeliveryLog[];
  activeApplets?: number;
  totalServices?: number;
  appletRunsToday?: number;
}

export interface WebPushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  gatewayHost: string;
  deviceLabel: string;
  browser: string;
  createdAt: string;
  lastSuccessAt?: string;
  lastError?: string;
}

export interface VapidPublicInfo {
  publicKey: string;
  subject: string;
  configured: boolean;
}

export interface PersonalPortalStats {
  sentToday: number;
  sentTotal: number;
  successRate: number;
  configuredChannelsCount: number;
  enabledChannelsCount: number;
  activeRoutingRulesCount: number;
  totalRoutingRulesCount: number;
  webPushDeviceCount: number;
}

export interface UserPortalPayload {
  user: UserAccount;
  group: UserGroup;
  allowedChannels: NotificationChannel[];
  routingRules: NotificationRoutingRule[];
  personalStats: PersonalPortalStats;
  webhookInbound: {
    tokenMasked: string;
    tokenCreatedAt?: string;
    tokenExpiresAt?: string | null;
    secretConfigured: boolean;
  };
  smtpInbound: {
    enabled: boolean;
    host: string;
    starttlsPort: number;
    smtpsPort: number;
    username: string;
    passwordMasked: string;
    passwordConfigured: boolean;
    passwordCreatedAt?: string;
    passwordExpiresAt?: string | null;
    senderRewriteMode: SenderRewriteMode;
  };
  webPush: {
    vapidPublicKey: string;
    vapidSubject: string;
    subscriptions: WebPushSubscriptionRecord[];
  };
  systemSmtpAccess?: SystemSmtpAccess;
  recentLogs: DeliveryLog[];
  recentQueue: SmtpQueueItem[];
}

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  type: ToastType;
  message: string;
  detail?: string;
  count: number;
  durationMs: number;
  createdAt: number;
  updatedAt: number;
}
