export type Locale = 'zh-CN' | 'en-US' | 'ja-JP';
export type ThemeMode = 'light' | 'dark';

export type ChannelType =
  | 'smtp'
  | 'webhook'
  | 'wecom'
  | 'dingtalk'
  | 'feishu'
  | 'telegram'
  | 'slack'
  | 'bark'
  | 'pushplus';

export type SmtpRoutingStrategy = 'failover' | 'weighted_round_robin' | 'least_used';

export type SmtpHealthStatus = 'healthy' | 'degraded' | 'exhausted' | 'disabled';

export interface SmtpRelay {
  id: string;
  name: string;
  provider: 'brevo' | 'mailersend' | 'resend' | 'ses' | 'custom';
  host: string;
  port: number;
  username: string;
  password?: string;
  hasPassword?: boolean;
  fromAddress: string;
  fromName: string;
  tlsMode: 'starttls' | 'smtps' | 'none';
  priority: number;
  weight: number;
  dailyLimit: number;
  monthlyLimit: number;
  usedToday: number;
  usedThisMonth: number;
  dailyResetHourUtc: number;
  dailyResetMinuteUtc: number;
  monthlyResetDay: number;
  resetTimezone: string;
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
}

export interface NotificationChannel {
  id: string;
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
  memberCount?: number;
  createdAt: string;
}

export type UserRole = 'super_admin' | 'admin' | 'member';

export interface OAuthIdentity {
  id: string;
  userId: string;
  provider: string;
  providerSub: string;
  email: string;
  linkedAt: string;
}

export interface OAuthConfig {
  issuer: string;
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  allowNewUserRegistration: boolean;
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
  preferredChannels: string[];
  apiKeyPrefix: string;
  apiKeyMasked: string;
  status: 'active' | 'locked';
  oidcProvider?: 'local' | 'wimotek' | 'github' | 'google' | 'wecom';
  hasLocalPassword: boolean;
  oauthIdentities: OAuthIdentity[];
  lastLoginAt?: string;
  createdAt: string;
}

export interface DeliveryAttempt {
  attempt: number;
  target: string;
  status: 'success' | 'failed' | 'skipped_quota' | 'retrying';
  latencyMs: number;
  detail: string;
  timestamp: string;
}

export interface DeliveryLog {
  id: string;
  requestId: string;
  source: 'api' | 'mcp' | 'console' | 'test';
  userId: string;
  username: string;
  groupId: string;
  groupName: string;
  title: string;
  content: string;
  priority: 'low' | 'normal' | 'high' | 'critical';
  recipient: string;
  channelsRequested: ChannelType[];
  channelUsed: ChannelType;
  channelName: string;
  smtpRelayUsed?: string;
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
  issuerUrl: string;
  oidcEnabled: boolean;
  oauth: OAuthConfig;
  socialProviders: {
    github: boolean;
    google: boolean;
    wecom: boolean;
  };
  tlsMode: 'mounted_certs' | 'self_signed';
  tlsCertSubject: string;
  tlsExpiresAt: string;
  smtpStrategy: SmtpRoutingStrategy;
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
  hourlySeries: Array<{ hour: string; delivered: number; failed: number }>;
  channelBreakdown: Array<{ type: ChannelType; count: number }>;
  recentLogs: DeliveryLog[];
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
