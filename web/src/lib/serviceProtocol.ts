import type {
  AppletQuotaConfig,
  ServiceCapabilityDef,
  ServiceCapabilityType,
  ServiceCategory,
  StandardServiceManifestInput,
} from '../types/automation';
import type { NotificationPriority } from '../types/notify';

export const ALLOWED_CAPABILITY_TYPES: ServiceCapabilityType[] = [
  'trigger',
  'query',
  'filter',
  'ai',
  'action',
];

export const CAPABILITY_ENDPOINT_PREFIX: Record<ServiceCapabilityType, string> = {
  trigger: '/v1/triggers',
  query: '/v1/queries',
  filter: '/v1/filters',
  ai: '/v1/ai',
  action: '/v1/actions',
};

export const CAPABILITY_TYPE_DEFAULTS: Record<
  ServiceCapabilityType,
  { id: string; nameZh: string; nameEn: string; descZh: string; descEn: string }
> = {
  trigger: {
    id: 'on_custom_event',
    nameZh: '自定义事件触发',
    nameEn: 'On Custom Event',
    descZh: '接收外部系统事件并输出标题与正文变量',
    descEn: 'Receive external events and output title & content ingredients',
  },
  query: {
    id: 'fetch_context',
    nameZh: '查询业务上下文',
    nameEn: 'Fetch Context',
    descZh: '在动作执行前拉取补充数据并注入后续模板变量',
    descEn: 'Fetch contextual data before downstream actions execute',
  },
  filter: {
    id: 'check_condition',
    nameZh: '自定义条件过滤',
    nameEn: 'Check Condition',
    descZh: '按业务规则判断是否放行后续步骤执行',
    descEn: 'Decide whether downstream steps should continue',
  },
  ai: {
    id: 'ai_transform',
    nameZh: 'AI 智能加工',
    nameEn: 'AI Transform',
    descZh: '对事件载荷执行摘要、分类或结构化提取',
    descEn: 'Summarize, classify, or extract structured data from payloads',
  },
  action: {
    id: 'execute_action',
    nameZh: '执行自定义动作',
    nameEn: 'Execute Action',
    descZh: '接收上游变量并在目标系统执行对应操作',
    descEn: 'Consume upstream ingredients and execute a target action',
  },
};

/**
 * Generates the fixed Notify Service Protocol v1.0 standard endpoint path
 * strictly determined by capability type + capability ID.
 */
export function buildStandardCapabilityEndpoint(
  type: ServiceCapabilityType,
  capabilityId: string
): string {
  const prefix = CAPABILITY_ENDPOINT_PREFIX[type] || '/v1/actions';
  const normalizedId = String(capabilityId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${prefix}/${normalizedId || 'default'}`;
}

export const ALLOWED_SERVICE_CATEGORIES: ServiceCategory[] = [
  'official_core',
  'schedule_calendar',
  'notification_action',
  'ai_intelligence',
  'monitoring_devops',
  'community_custom',
];

const PRIORITY_RANK: Record<NotificationPriority, number> = {
  low: 1,
  normal: 2,
  high: 3,
  critical: 4,
};

export interface ManifestValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

export function isPublicHttpUrl(raw: string): boolean {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;

    const h = u.hostname.toLowerCase().replace(/\.+$/, '');
    if (!h) return false;
    if (
      h === 'localhost' ||
      h.endsWith('.localhost') ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      h === 'metadata.google.internal'
    ) {
      return false;
    }

    // IPv6 literals (URL.hostname preserves brackets in Node/browsers, strip them)
    const bare = h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
    if (bare.includes(':')) {
      if (bare === '::' || bare === '::1' || bare === '0:0:0:0:0:0:0:1' || bare === '0:0:0:0:0:0:0:0') {
        return false;
      }
      // IPv6 unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
      if (/^(fc|fd|fe[89ab]|ff)/i.test(bare)) return false;
      // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
      if (bare.startsWith('::ffff:')) {
        const tail = bare.slice(7);
        const dotted = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
        if (dotted) {
          return !isPrivateIpv4Octets(Number(dotted[1]), Number(dotted[2]));
        }
        const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(tail);
        if (hexPair) {
          const hi = parseInt(hexPair[1], 16);
          const a = (hi >> 8) & 0xff;
          const b = hi & 0xff;
          return !isPrivateIpv4Octets(a, b);
        }
        return false;
      }
      return true;
    }

    // Standard dotted IPv4 literal
    const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
    if (v4) {
      const octets = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
      if (octets.some((o) => o < 0 || o > 255)) return false;
      return !isPrivateIpv4Octets(octets[0], octets[1]);
    }

    // Block raw numeric / hex integer IP representations (e.g. http://2130706433 or http://0x7f000001)
    if (/^(0x[0-9a-f]+|\d+)$/i.test(bare)) return false;

    return true;
  } catch {
    return false;
  }
}

/**
 * Strictly validates a Standard Notify Service Protocol v1.0 manifest
 * before allowing submission or community publishing.
 */
export function validateServiceManifest(input: Partial<StandardServiceManifestInput>): ManifestValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const slug = String(input.slug || '').trim().toLowerCase();
  if (!slug || !/^[a-z0-9][a-z0-9_-]{2,47}$/.test(slug)) {
    errors.push('Service slug must be 3–48 lowercase letters, digits, hyphens, or underscores (e.g. "jira_tracker").');
  }

  if (!input.nameZh || !String(input.nameZh).trim()) {
    errors.push('Service display name (nameZh) is required.');
  }

  if (!input.descriptionZh || String(input.descriptionZh).trim().length < 4) {
    errors.push('Service description (descriptionZh) must be at least 4 characters.');
  }

  if (!input.category || !ALLOWED_SERVICE_CATEGORIES.includes(input.category)) {
    errors.push(`Category must be one of: ${ALLOWED_SERVICE_CATEGORIES.join(', ')}.`);
  }

  if (input.baseUrl && String(input.baseUrl).trim()) {
    if (!isPublicHttpUrl(String(input.baseUrl).trim())) {
      errors.push('baseUrl must be a valid public http(s) URL (private/loopback addresses are blocked).');
    }
  } else {
    warnings.push('No external baseUrl configured — capabilities will run in Notify built-in sandbox / webhook mode.');
  }

  const caps = Array.isArray(input.capabilities) ? input.capabilities : [];
  if (caps.length === 0) {
    errors.push('At least one capability (trigger, query, filter, ai, or action) is required.');
  } else {
    const capIds = new Set<string>();
    caps.forEach((cap: Partial<ServiceCapabilityDef>, idx: number) => {
      const prefix = `Capability #${idx + 1}`;
      if (!cap.id || !/^[a-z0-9][a-z0-9_-]{1,47}$/.test(String(cap.id))) {
        errors.push(`${prefix}: id must be 2–48 lowercase alphanumeric/underscore/hyphen characters.`);
      } else if (capIds.has(cap.id)) {
        errors.push(`${prefix}: duplicate capability id "${cap.id}".`);
      } else {
        capIds.add(cap.id);
      }

      if (!cap.type || !ALLOWED_CAPABILITY_TYPES.includes(cap.type)) {
        errors.push(`${prefix}: type must be one of ${ALLOWED_CAPABILITY_TYPES.join(', ')}.`);
      }
      if (!cap.nameZh || !String(cap.nameZh).trim()) {
        errors.push(`${prefix}: nameZh is required.`);
      }
      if (cap.endpointPath && !String(cap.endpointPath).startsWith('/')) {
        errors.push(`${prefix}: endpointPath must start with "/".`);
      }
    });
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Safely interpolates IFTTT-style template ingredients such as:
 * `{{trigger.title}}`, `{{query.lunarDate}}`, `{{ai.summary}}`, `{{meta.appName}}`
 */
export function renderIngredientTemplate(
  template: string,
  context: Record<string, Record<string, unknown>>
): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*\}\}/g, (_match, scope: string, key: string) => {
    const bucket = context[scope];
    if (!bucket || bucket[key] === undefined || bucket[key] === null) {
      return '';
    }
    const val = bucket[key];
    return typeof val === 'object' ? JSON.stringify(val) : String(val);
  });
}

export interface AppletQuotaCheckInput {
  quota: AppletQuotaConfig;
  recentRunTimestampsMs: number[];
  hasAiSteps: boolean;
  nowMs?: number;
}

export interface AppletQuotaDecision {
  allowed: boolean;
  skipAiSteps: boolean;
  warningOnly: boolean;
  reason?: string;
  code?: 'DAILY_LIMIT' | 'MONTHLY_LIMIT' | 'RATE_LIMIT' | 'AI_LIMIT';
}

/**
 * Evaluates per-Application execution & AI quotas.
 * Supports resetting daily/monthly counters across UTC day/month boundaries and
 * enforcing `block`, `degrade_skip_ai`, or `warn_only` policies.
 */
export function normalizeAppletQuotaCounters(quota: AppletQuotaConfig, now: Date = new Date()): AppletQuotaConfig {
  const today = now.toISOString().slice(0, 10);
  const month = now.toISOString().slice(0, 7);
  const next = { ...quota };
  if (next.lastResetDay !== today) {
    next.usedToday = 0;
    next.lastResetDay = today;
  }
  if (next.lastResetMonth !== month) {
    next.usedThisMonth = 0;
    next.aiUsedThisMonth = 0;
    next.lastResetMonth = month;
  }
  return next;
}

export function evaluateAppletQuota(input: AppletQuotaCheckInput): AppletQuotaDecision {
  const nowMs = input.nowMs ?? Date.now();
  const q = normalizeAppletQuotaCounters(input.quota, new Date(nowMs));

  if (q.dailyRunLimit > 0 && q.usedToday >= q.dailyRunLimit) {
    if (q.onLimitReached === 'warn_only') {
      return {
        allowed: true,
        skipAiSteps: false,
        warningOnly: true,
        code: 'DAILY_LIMIT',
        reason: `Daily app quota reached (${q.usedToday}/${q.dailyRunLimit}) — continued in warn-only mode.`,
      };
    }
    return {
      allowed: false,
      skipAiSteps: false,
      warningOnly: false,
      code: 'DAILY_LIMIT',
      reason: `Application daily run limit exceeded (${q.usedToday}/${q.dailyRunLimit}).`,
    };
  }

  if (q.monthlyRunLimit > 0 && q.usedThisMonth >= q.monthlyRunLimit) {
    if (q.onLimitReached === 'warn_only') {
      return {
        allowed: true,
        skipAiSteps: false,
        warningOnly: true,
        code: 'MONTHLY_LIMIT',
        reason: `Monthly app quota reached (${q.usedThisMonth}/${q.monthlyRunLimit}) — continued in warn-only mode.`,
      };
    }
    return {
      allowed: false,
      skipAiSteps: false,
      warningOnly: false,
      code: 'MONTHLY_LIMIT',
      reason: `Application monthly run limit exceeded (${q.usedThisMonth}/${q.monthlyRunLimit}).`,
    };
  }

  if (q.rateLimitPerMin > 0) {
    const oneMinAgo = nowMs - 60_000;
    const recentCount = input.recentRunTimestampsMs.filter((t) => t >= oneMinAgo).length;
    if (recentCount >= q.rateLimitPerMin) {
      return {
        allowed: false,
        skipAiSteps: false,
        warningOnly: false,
        code: 'RATE_LIMIT',
        reason: `Application per-minute rate limit exceeded (${recentCount}/${q.rateLimitPerMin} per min).`,
      };
    }
  }

  if (input.hasAiSteps && q.monthlyAiLimit > 0 && q.aiUsedThisMonth >= q.monthlyAiLimit) {
    if (q.onLimitReached === 'degrade_skip_ai') {
      return {
        allowed: true,
        skipAiSteps: true,
        warningOnly: true,
        code: 'AI_LIMIT',
        reason: `Monthly AI step quota reached (${q.aiUsedThisMonth}/${q.monthlyAiLimit}) — degraded by skipping AI step.`,
      };
    }
    if (q.onLimitReached === 'warn_only') {
      return {
        allowed: true,
        skipAiSteps: false,
        warningOnly: true,
        code: 'AI_LIMIT',
        reason: `Monthly AI step quota reached (${q.aiUsedThisMonth}/${q.monthlyAiLimit}) — continued in warn-only mode.`,
      };
    }
    return {
      allowed: false,
      skipAiSteps: false,
      warningOnly: false,
      code: 'AI_LIMIT',
      reason: `Application monthly AI call quota exceeded (${q.aiUsedThisMonth}/${q.monthlyAiLimit}).`,
    };
  }

  return { allowed: true, skipAiSteps: false, warningOnly: false };
}

export interface FilterEvalResult {
  passed: boolean;
  reason: string;
}

/**
 * Evaluates a built-in Filter step (keywords, exclude keywords, min priority, quiet hours).
 */
export function evaluateFilterStep(
  config: Record<string, unknown>,
  payload: { title: string; content: string; priority: NotificationPriority; sourceTag?: string },
  now: Date = new Date()
): FilterEvalResult {
  const text = `${payload.title} ${payload.content} ${payload.sourceTag || ''}`.toLowerCase();

  const includeRaw = String(config.includeKeywords || '').trim();
  if (includeRaw) {
    const terms = includeRaw
      .split(/[,，\n]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (terms.length > 0 && !terms.some((term) => text.includes(term))) {
      return { passed: false, reason: `未命中包含关键词 (${terms.join(', ')})` };
    }
  }

  const excludeRaw = String(config.excludeKeywords || '').trim();
  if (excludeRaw) {
    const terms = excludeRaw
      .split(/[,，\n]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const hit = terms.find((term) => text.includes(term));
    if (hit) {
      return { passed: false, reason: `命中屏蔽关键词 "${hit}"` };
    }
  }

  const minPriority = String(config.minPriority || 'low') as NotificationPriority;
  if (PRIORITY_RANK[minPriority] && PRIORITY_RANK[payload.priority] < PRIORITY_RANK[minPriority]) {
    return {
      passed: false,
      reason: `优先级 ${payload.priority} 低于门槛 ${minPriority}`,
    };
  }

  const quietStart = String(config.quietHoursStart || '').trim();
  const quietEnd = String(config.quietHoursEnd || '').trim();
  if (quietStart && quietEnd) {
    const parseHm = (s: string) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(s);
      return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    const startMin = parseHm(quietStart);
    const endMin = parseHm(quietEnd);
    if (startMin !== null && endMin !== null && startMin !== endMin) {
      const curMin = now.getHours() * 60 + now.getMinutes();
      const inQuiet =
        startMin < endMin
          ? curMin >= startMin && curMin < endMin
          : curMin >= startMin || curMin < endMin;
      if (inQuiet && payload.priority !== 'critical') {
        return {
          passed: false,
          reason: `当前处于静默时段 (${quietStart}–${quietEnd})，非 critical 消息已拦截`,
        };
      }
    }
  }

  return { passed: true, reason: 'Filter 条件全部通过' };
}

/**
 * Deterministic built-in AI step processor (works offline with zero API keys,
 * producing structured summaries, severity classification, translation hints, or action items).
 */
export function runLocalAiProcessor(
  capabilityId: string,
  config: Record<string, unknown>,
  input: { title: string; content: string; priority: NotificationPriority; lunarDate?: string }
): Record<string, string> {
  const combined = `${input.title} ${input.content}`;
  const lower = combined.toLowerCase();

  // Severity classification heuristic
  let inferredSeverity: NotificationPriority = input.priority;
  if (/critical|p0|fatal|down|outage|oom|宕机|严重|故障|502|503/.test(lower)) {
    inferredSeverity = 'critical';
  } else if (/warn|warning|high|timeout|slow|超限|告警|磁盘|cpu|80%|90%/.test(lower)) {
    inferredSeverity = inferredSeverity === 'critical' ? 'critical' : 'high';
  }

  const cleanContent = input.content.replace(/\s+/g, ' ').trim();
  const maxLen = Math.max(40, Math.min(260, Number(config.maxLength) || 120));
  const clipped = cleanContent.length > maxLen ? `${cleanContent.slice(0, maxLen - 1)}…` : cleanContent;

  const style = String(config.outputStyle || 'concise');
  let summary = clipped;
  if (capabilityId === 'ai_classify') {
    const category = /db|mysql|postgres|redis|sql/.test(lower)
      ? '数据库/存储'
      : /cpu|mem|disk|node|server|nas/.test(lower)
        ? '主机与基础设施'
        : /pay|order|bill|账单|续费|生日|农历/.test(lower)
          ? '业务/日程提醒'
          : '常规事件';
    summary = `[${inferredSeverity.toUpperCase()} · ${category}] ${input.title} — ${clipped}`;
  } else if (capabilityId === 'ai_translate') {
    const targetLang = String(config.targetLanguage || 'zh-CN');
    summary =
      targetLang === 'en-US'
        ? `[EN Digest] ${input.title}: ${clipped}`
        : `[中文摘要] ${input.title}：${clipped}`;
  } else {
    // ai_summarize
    if (style === 'bullet') {
      summary = `• 事件：${input.title}\n• 等级：${inferredSeverity.toUpperCase()}\n• 摘要：${clipped}${
        input.lunarDate ? `\n• 日期：${input.lunarDate}` : ''
      }`;
    } else {
      summary = `【AI 摘要 · ${inferredSeverity.toUpperCase()}】${input.title}：${clipped}`;
    }
  }

  const actionSuggestion =
    inferredSeverity === 'critical'
      ? '建议立即排查核心节点并触发值班响应'
      : inferredSeverity === 'high'
        ? '建议在 30 分钟内确认指标趋势与日志'
        : '常规知会，无需紧急介入';

  return {
    summary,
    severity: inferredSeverity,
    actionSuggestion,
    rewrittenTitle: `[${inferredSeverity.toUpperCase()}] ${input.title}`,
  };
}

export type ServiceDevTargetStack = 'manifest_json' | 'nodejs_express' | 'python_fastapi' | 'go_gin' | 'cloudflare_worker';

export interface CustomServicePromptParams {
  origin: string;
  lang: 'zh-CN' | 'en-US';
  capabilityFocus: 'full' | ServiceCapabilityType;
  stack: ServiceDevTargetStack;
  serviceIdea?: string;
}

/**
 * Generates an AI Developer Prompt that enables any developer (using Cursor / Claude / Gemini)
 * to build and submit a Notify Service Protocol v1.0 compliant custom service in minutes.
 */
export function buildCustomServiceDevPrompt(params: CustomServicePromptParams): string {
  const origin = (params.origin || 'https://notify.example.com').replace(/\/+$/, '');
  const isZh = params.lang === 'en-US' ? false : true;
  const idea = (params.serviceIdea || '').trim() || (isZh ? '自定义业务监控与通知集成服务' : 'Custom business automation service');

  const stackLabelMap: Record<ServiceDevTargetStack, string> = {
    manifest_json: isZh ? '仅生成标准 Manifest JSON（直接粘贴提交到 Notify 服务商店）' : 'Standard Manifest JSON only',
    nodejs_express: 'Node.js + Express (TypeScript)',
    python_fastapi: 'Python + FastAPI',
    go_gin: 'Go + Gin',
    cloudflare_worker: 'Cloudflare Workers (Edge TypeScript)',
  };

  const focusLabel =
    params.capabilityFocus === 'full'
      ? 'Trigger + Query + Filter + AI + Action'
      : params.capabilityFocus.toUpperCase();

  const manifestSample = JSON.stringify(
    {
      protocolVersion: '1.0',
      slug: 'my_custom_service',
      nameZh: idea.slice(0, 24),
      nameEn: 'My Custom Service',
      descriptionZh: `${idea}（遵循 Notify Service Protocol v1.0 标准接口）`,
      descriptionEn: `${idea} (Notify Service Protocol v1.0 compliant)`,
      category: 'community_custom',
      icon: 'puzzle',
      accentColor: 'blue',
      visibility: 'shared',
      version: '1.0.0',
      tags: ['custom', params.capabilityFocus],
      authType: 'hmac_sha256',
      baseUrl: 'https://service.example.com',
      capabilities: [
        ...(params.capabilityFocus === 'full' || params.capabilityFocus === 'trigger'
          ? [
              {
                id: 'on_event',
                type: 'trigger',
                nameZh: '收到自定义事件',
                nameEn: 'On Custom Event',
                descriptionZh: '外部系统通过标准事件接口触发 Notify 应用编排',
                descriptionEn: 'Triggered when external system pushes a standard event',
                endpointPath: '/v1/triggers/on_event',
                httpMethod: 'POST',
                configSchema: [
                  {
                    key: 'eventTopic',
                    labelZh: '事件主题',
                    labelEn: 'Event Topic',
                    type: 'string',
                    required: true,
                    defaultValue: 'order.created',
                  },
                ],
                outputIngredients: [
                  { key: 'trigger.title', labelZh: '事件标题', labelEn: 'Title', example: '新订单提醒' },
                  { key: 'trigger.content', labelZh: '事件正文', labelEn: 'Content', example: '订单 #1024 已支付' },
                ],
              },
            ]
          : []),
        ...(params.capabilityFocus === 'full' || params.capabilityFocus === 'query'
          ? [
              {
                id: 'fetch_context',
                type: 'query',
                nameZh: '查询业务上下文',
                nameEn: 'Fetch Context',
                descriptionZh: '在动作执行前拉取补充数据注入模板变量',
                descriptionEn: 'Fetch contextual data before actions run',
                endpointPath: '/v1/queries/fetch_context',
                httpMethod: 'POST',
                configSchema: [
                  { key: 'resourceId', labelZh: '资源 ID', labelEn: 'Resource ID', type: 'string', required: false },
                ],
                outputIngredients: [
                  { key: 'query.summary', labelZh: '查询摘要', labelEn: 'Summary', example: '当前在线 12 节点' },
                ],
              },
            ]
          : []),
        ...(params.capabilityFocus === 'full' || params.capabilityFocus === 'ai'
          ? [
              {
                id: 'ai_transform',
                type: 'ai',
                nameZh: 'AI 智能加工',
                nameEn: 'AI Transform',
                descriptionZh: '对事件载荷进行摘要、分类或结构化提取',
                descriptionEn: 'Summarize, classify, or extract structured data',
                endpointPath: '/v1/ai/transform',
                httpMethod: 'POST',
                configSchema: [
                  { key: 'instruction', labelZh: '处理指令', labelEn: 'Instruction', type: 'textarea', required: true },
                ],
                outputIngredients: [
                  { key: 'ai.summary', labelZh: 'AI 摘要', labelEn: 'AI Summary', example: '核心结论...' },
                ],
              },
            ]
          : []),
        ...(params.capabilityFocus === 'full' || params.capabilityFocus === 'action' || params.capabilityFocus === 'filter'
          ? [
              {
                id: 'execute_action',
                type: params.capabilityFocus === 'filter' ? 'filter' : 'action',
                nameZh: params.capabilityFocus === 'filter' ? '自定义条件判断' : '执行自定义动作',
                nameEn: params.capabilityFocus === 'filter' ? 'Custom Filter Gate' : 'Execute Custom Action',
                descriptionZh:
                  params.capabilityFocus === 'filter'
                    ? '返回 { passed: true/false, reason } 决定是否继续执行后续步骤'
                    : '接收上游变量并执行目标系统操作',
                descriptionEn: 'Process upstream ingredients and perform action',
                endpointPath: params.capabilityFocus === 'filter' ? '/v1/filters/check' : '/v1/actions/execute',
                httpMethod: 'POST',
                configSchema: [
                  { key: 'target', labelZh: '目标标识', labelEn: 'Target', type: 'string', required: true },
                ],
                outputIngredients: [
                  { key: 'action.result', labelZh: '执行结果', labelEn: 'Result', example: 'ok' },
                ],
              },
            ]
          : []),
      ],
    },
    null,
    2
  );

  if (isZh) {
    return [
      `请帮我开发一个符合「Notify Service Protocol v1.0」标准的自定义 Service，以便提交并分享到 Notify 平台服务商店：`,
      ``,
      `【业务目标】${idea}`,
      `【能力范围】${focusLabel}`,
      `【技术栈】${stackLabelMap[params.stack]}`,
      ``,
      `一、平台标准架构（参考 IFTTT 扩展模型）`,
      `1. Notify 平台支持 5 类标准能力：trigger（触发器）、query（查询补充）、filter（条件过滤）、ai（AI 智能处理）、action（执行动作）。`,
      `2. 平台提交端点：POST ${origin}/api/services（Header: Authorization: Bearer $NOTIFY_API_KEY）`,
      `3. 平台预检端点：POST ${origin}/api/services/validate（提交前可校验 Manifest 格式）`,
      ``,
      `二、标准 HTTP 接口约定（如提供外部 baseUrl 时必须实现）`,
      `- GET  {baseUrl}/health -> 200 { "ok": true, "protocolVersion": "1.0" }`,
      `- POST {baseUrl}{endpointPath}`,
      `  请求头：`,
      `    Content-Type: application/json`,
      `    X-Notify-Service-Protocol: 1.0`,
      `    X-Notify-Signature-256: sha256=<HMAC_SHA256(rawBody, SERVICE_SECRET)>`,
      `  请求体：`,
      `    { "appletId": "app_xxx", "capabilityId": "xxx", "config": { ... }, "ingredients": { "trigger": {...}, "query": {...}, "ai": {...} } }`,
      `  响应体：`,
      `    - Query/AI/Action: 200 { "ok": true, "output": { "<key>": "<value>" } }`,
      `    - Filter:          200 { "ok": true, "passed": true, "reason": "..." }`,
      ``,
      `三、标准 Service Manifest JSON（可直接导入或提交至 Notify 服务商店）`,
      '```json',
      manifestSample,
      '```',
      ``,
      `四、请输出以下内容：`,
      `1. 完整可直接提交的 Notify Service Manifest JSON（确保 slug、capabilities、configSchema 与 outputIngredients 规范准确）；`,
      params.stack === 'manifest_json'
        ? `2. 说明每个配置项和输出模板变量（{{trigger.*}} / {{query.*}} / {{ai.*}}）如何在 Notify 应用编排中串联使用。`
        : `2. 基于 ${stackLabelMap[params.stack]} 的完整服务端实现代码（包含 HMAC-SHA256 验签中间件、/health 检查、所有能力路由及超时保护，密钥必须从环境变量读取，禁止硬编码）；\n3. 一键提交至 ${origin}/api/services 的 curl 命令示例。`,
    ].join('\n');
  }

  return [
    `Build a custom Service compliant with "Notify Service Protocol v1.0" ready to submit & share in the Notify Service Store:`,
    ``,
    `[Goal] ${idea}`,
    `[Capabilities] ${focusLabel}`,
    `[Target Stack] ${stackLabelMap[params.stack]}`,
    ``,
    `1. Platform Taxonomy: trigger | query | filter | ai | action`,
    `2. Submit Endpoint: POST ${origin}/api/services (Authorization: Bearer $NOTIFY_API_KEY)`,
    `3. Validate Endpoint: POST ${origin}/api/services/validate`,
    `4. Standard Webhook/HTTP Contract:`,
    `   - GET {baseUrl}/health -> 200 { "ok": true, "protocolVersion": "1.0" }`,
    `   - POST {baseUrl}{endpointPath} with X-Notify-Signature-256 HMAC header and JSON body { appletId, capabilityId, config, ingredients }`,
    `   - Return 200 { "ok": true, "output": { ... } } (or { "ok": true, "passed": boolean, "reason": string } for filter).`,
    ``,
    `Standard Manifest JSON Template:`,
    '```json',
    manifestSample,
    '```',
    ``,
    `Deliverables:`,
    `- A clean validated Manifest JSON ready to paste into Notify Service Store.`,
    params.stack === 'manifest_json'
      ? `- Example ingredient mappings ({{trigger.title}}, {{query.summary}}, {{ai.summary}}) for Notify Applet Composer.`
      : `- Full ${stackLabelMap[params.stack]} server implementation with HMAC-SHA256 signature verification, env-based secrets, and a curl script to submit the manifest.`,
  ].join('\n');
}
