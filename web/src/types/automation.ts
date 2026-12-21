import type { ChannelType, NotificationPriority } from './notify';

/**
 * Notify IFTTT-inspired Foundation Capability Taxonomy:
 * Beyond classic IFTTT (trigger / query / action), the platform standardizes
 * `filter` (routing, quiet hours, conditional branching) and `ai` (summarize,
 * classify, translate, extract) as first-class composable capabilities.
 */
export type ServiceCapabilityType = 'trigger' | 'query' | 'filter' | 'ai' | 'action';

export type ServiceCategory =
  | 'official_core'
  | 'schedule_calendar'
  | 'notification_action'
  | 'ai_intelligence'
  | 'monitoring_devops'
  | 'community_custom';

export type ServiceAuthType = 'none' | 'api_key' | 'bearer' | 'hmac_sha256' | 'oauth2';

export type ServiceVisibility = 'official' | 'private' | 'shared';

export type ServiceFieldType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'select'
  | 'textarea'
  | 'channels'
  | 'calendar_schedule';

export interface ServiceFieldSchema {
  key: string;
  labelZh: string;
  labelEn: string;
  type: ServiceFieldType;
  required?: boolean;
  defaultValue?: string | number | boolean;
  placeholderZh?: string;
  placeholderEn?: string;
  helpZh?: string;
  helpEn?: string;
  options?: Array<{ value: string; labelZh: string; labelEn: string }>;
}

export interface ServiceIngredient {
  key: string; // e.g. "trigger.title", "query.lunarDate", "ai.summary"
  labelZh: string;
  labelEn: string;
  example: string;
}

export interface ServiceCapabilityDef {
  id: string; // e.g. "on_pushkey", "calendar_schedule", "ai_summarize", "send_notify"
  type: ServiceCapabilityType;
  nameZh: string;
  nameEn: string;
  descriptionZh: string;
  descriptionEn: string;
  endpointPath?: string; // Standard HTTP path for custom external services (e.g. "/v1/actions/send")
  httpMethod?: 'GET' | 'POST';
  configSchema: ServiceFieldSchema[];
  outputIngredients: ServiceIngredient[];
}

export interface ServiceDefinition {
  id: string;
  slug: string;
  protocolVersion: '1.0';
  nameZh: string;
  nameEn: string;
  descriptionZh: string;
  descriptionEn: string;
  category: ServiceCategory;
  icon: string; // lucide icon key
  accentColor: string; // semantic color token ('blue' | 'amber' | 'emerald' | 'indigo' | 'rose' | 'slate')
  visibility: ServiceVisibility;
  isOfficial: boolean;
  authorId: string;
  authorName: string;
  version: string;
  tags: string[];
  authType: ServiceAuthType;
  baseUrl?: string; // Required for external HTTP custom services
  hasAuthSecret?: boolean;
  capabilities: ServiceCapabilityDef[];
  installCount: number;
  createdAt: string;
  updatedAt: string;
}

export type CalendarSystem = 'solar' | 'lunar';

export type CalendarRecurrence =
  | 'once'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'yearly';

export interface CalendarScheduleConfig {
  calendarSystem: CalendarSystem;
  recurrence: CalendarRecurrence;
  /** HH:mm in local/configured timezone */
  timeOfDay: string;
  timezone: string;
  /** Used for `once` (YYYY-MM-DD solar or lunar date fields below) */
  onceDate?: string;
  /** For `daily`: every N days (>= 1) */
  intervalDays?: number;
  /** For `weekly`: 0 (Sun) - 6 (Sat) */
  weekdays?: number[];
  /** For `monthly` / `quarterly` / `yearly`: day of month (1-31 solar, 1-30 lunar) */
  dayOfMonth?: number;
  /** For `yearly` (or `once` in lunar): month 1-12 */
  month?: number;
  /** For `once` in lunar mode */
  lunarYear?: number;
  /** For `lunar` calendar: whether target month is a leap month (闰月) */
  isLeapMonth?: boolean;
  /** For `quarterly`: month offset within quarter (1 = 1st month Jan/Apr/Jul/Oct, 2 = 2nd, 3 = 3rd) */
  quarterMonthOffset?: 1 | 2 | 3;
  /** Optional advance reminder days (0 = on the day, 1 = 1 day before, etc.) */
  advanceDays?: number;
  /** Reminder message title & body */
  reminderTitle?: string;
  reminderContent?: string;
}

export interface CalendarOccurrence {
  solarDate: string; // YYYY-MM-DD
  isoTime: string; // YYYY-MM-DDTHH:mm
  weekdayLabelZh: string;
  weekdayLabelEn: string;
  lunarDateZh: string; // e.g. "丙午年八月十五"
  lunarShortZh: string; // e.g. "八月十五"
  lunarYear: number;
  lunarMonth: number;
  lunarDay: number;
  isLeapMonth: boolean;
  zodiacZh: string;
  festivalZh?: string;
}

export interface AppletPipelineStep {
  id: string;
  serviceId: string;
  capabilityId: string;
  type: ServiceCapabilityType;
  label?: string;
  enabled: boolean;
  config: Record<string, unknown>;
}

export type AppletQuotaExhaustedPolicy = 'block' | 'degrade_skip_ai' | 'warn_only';

export interface AppletQuotaConfig {
  /** Max runs per day (0 = unlimited, governed by group daily quota) */
  dailyRunLimit: number;
  /** Max runs per month (0 = unlimited, governed by group monthly quota) */
  monthlyRunLimit: number;
  /** Max runs per minute (0 = inherit group rate limit) */
  rateLimitPerMin: number;
  /** Max AI step executions per month for this application (0 = unlimited) */
  monthlyAiLimit: number;
  /** Behavior when quota is hit */
  onLimitReached: AppletQuotaExhaustedPolicy;
  /** Runtime usage counters */
  usedToday: number;
  usedThisMonth: number;
  aiUsedThisMonth: number;
  lastResetDay?: string; // YYYY-MM-DD
  lastResetMonth?: string; // YYYY-MM
}

export type SystemPresetBinding =
  | 'pushkey_default'
  | 'webhook_default'
  | 'smtp_inbound_default'
  | 'rest_mcp_default'
  | 'calendar_lunar_sample';

export interface AppletDefinition {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  description: string;
  enabled: boolean;
  isSystemPreset: boolean;
  presetBinding?: SystemPresetBinding;
  trigger: AppletPipelineStep;
  /** Optional ordered middle steps: query, filter, ai */
  middleSteps: AppletPipelineStep[];
  /** One or more action steps */
  actions: AppletPipelineStep[];
  quota: AppletQuotaConfig;
  totalRuns: number;
  successRuns: number;
  filteredRuns: number;
  failedRuns: number;
  lastRunAt?: string;
  lastRunStatus?: AppletRunStatus;
  nextScheduledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type AppletRunStatus = 'succeeded' | 'filtered' | 'quota_exceeded' | 'failed';

export interface AppletStepTrace {
  stepId: string;
  serviceId: string;
  serviceName: string;
  capabilityId: string;
  type: ServiceCapabilityType;
  status: 'ok' | 'filtered' | 'skipped' | 'error';
  latencyMs: number;
  summary: string;
  output?: Record<string, unknown>;
}

export interface AppletRunRecord {
  id: string;
  appletId: string;
  appletName: string;
  ownerId: string;
  triggerSource: 'manual_test' | 'schedule' | 'pushkey' | 'webhook' | 'smtp_inbound' | 'api' | 'mcp' | 'custom_trigger';
  status: AppletRunStatus;
  totalLatencyMs: number;
  aiStepCount: number;
  deliveryLogIds: string[];
  steps: AppletStepTrace[];
  error?: string;
  createdAt: string;
}

export interface AppletTemplate {
  id: string;
  name: string;
  description: string;
  category: ServiceCategory;
  tags: string[];
  visibility: ServiceVisibility; // 'official' (admin only) | 'shared' (community) | 'private'
  isOfficial: boolean;
  authorId: string;
  authorName: string;
  trigger: Omit<AppletPipelineStep, 'id'>;
  middleSteps: Array<Omit<AppletPipelineStep, 'id'>>;
  actions: Array<Omit<AppletPipelineStep, 'id'>>;
  recommendedQuota: Pick<
    AppletQuotaConfig,
    'dailyRunLimit' | 'monthlyRunLimit' | 'rateLimitPerMin' | 'monthlyAiLimit' | 'onLimitReached'
  >;
  useCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface GroupApplicationQuota {
  maxAppsPerUser: number;
  maxCustomServicesPerUser: number;
  defaultAppDailyLimit: number;
  defaultAppMonthlyLimit: number;
  monthlyAiStepsPerUser: number;
}

export interface UserAutomationQuotaSummary {
  groupName: string;
  appsUsed: number;
  maxApps: number;
  customServicesUsed: number;
  maxCustomServices: number;
  runsToday: number;
  runsThisMonth: number;
  aiStepsThisMonth: number;
  monthlyAiLimit: number;
}

export interface AutomationOverviewPayload {
  services: ServiceDefinition[];
  applets: AppletDefinition[];
  templates: AppletTemplate[];
  recentRuns: AppletRunRecord[];
  quotaSummary: UserAutomationQuotaSummary;
}

export interface StandardServiceManifestInput {
  protocolVersion?: string;
  slug: string;
  nameZh: string;
  nameEn?: string;
  descriptionZh: string;
  descriptionEn?: string;
  category: ServiceCategory;
  icon?: string;
  accentColor?: string;
  visibility?: ServiceVisibility;
  version?: string;
  tags?: string[];
  authType?: ServiceAuthType;
  baseUrl?: string;
  authSecret?: string;
  capabilities: ServiceCapabilityDef[];
}

export interface NotifyActionPayload {
  title: string;
  content: string;
  priority: NotificationPriority;
  channels?: ChannelType[];
  recipient?: string;
  sourceTag?: string;
}
