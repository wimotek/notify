import type { NotificationPriority, NotificationRoutingRule, RoutingMatchSource } from '../types/notify';

export interface RoutingEvaluationEvent {
  title: string;
  content: string;
  source: string;
  sourceTag?: string;
  priority: NotificationPriority;
}

export interface RoutingEvaluationResult {
  matchedRuleIds: string[];
  matchedRuleNames: string[];
  targetChannelIds: string[];
  usedDefaultFallback: boolean;
}

const VALID_SOURCES = new Set<RoutingMatchSource>([
  'any',
  'sendkey',
  'webhook',
  'smtp_inbound',
  'api',
  'mcp',
  'test',
]);

const VALID_PRIORITIES = new Set<NotificationPriority>(['low', 'normal', 'high', 'critical']);

export function normalizeSourceForRouting(source: string): RoutingMatchSource {
  const s = (source || '').trim().toLowerCase();
  if (s === 'sendkey' || s === 'pushkey') return 'sendkey';
  if (s === 'webhook') return 'webhook';
  if (s === 'smtp_inbound' || s === 'smtp') return 'smtp_inbound';
  if (s === 'mcp') return 'mcp';
  if (s === 'test') return 'test';
  if (s === 'api' || s === 'console' || s === 'rest') return 'api';
  return 'api';
}

export function ruleMatchesEvent(
  rule: NotificationRoutingRule,
  event: RoutingEvaluationEvent
): boolean {
  if (!rule.enabled) return false;

  // 1. Source / ingestion method filter
  const sources = Array.isArray(rule.matchSources) ? rule.matchSources : [];
  if (sources.length > 0 && !sources.includes('any')) {
    const normalizedEventSource = normalizeSourceForRouting(event.source);
    if (!sources.includes(normalizedEventSource)) {
      return false;
    }
  }

  // 2. Priority filter
  const priorities = Array.isArray(rule.matchPriorities) ? rule.matchPriorities : [];
  if (priorities.length > 0 && !priorities.includes(event.priority)) {
    return false;
  }

  // 3. Optional source tag / third-party app name filter (e.g. grafana, github, billing)
  const expectedTag = (rule.matchSourceTag || '').trim().toLowerCase();
  if (expectedTag) {
    const haystackTag = `${event.sourceTag || ''} ${event.source || ''} ${event.title || ''}`.toLowerCase();
    if (!haystackTag.includes(expectedTag)) {
      return false;
    }
  }

  // 4. Content / title keyword filter (OR match across comma/line-separated keywords)
  const keywords = (Array.isArray(rule.matchKeywords) ? rule.matchKeywords : [])
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  if (keywords.length > 0) {
    const haystack = `${event.title || ''}\n${event.content || ''}\n${event.sourceTag || ''}`.toLowerCase();
    const anyKeywordMatched = keywords.some((kw) => haystack.includes(kw));
    if (!anyKeywordMatched) {
      return false;
    }
  }

  return true;
}

/**
 * Evaluates user notification routing rules in priority order.
 * - Multiple rules can match and combine target channels unless a matched rule sets `stopOnMatch: true`.
 * - Only enabled & group-permitted channel IDs are kept.
 * - If NO rule matches (or no enabled permitted channels are yielded), falls back to ALL enabled permitted channels.
 */
export function evaluateRoutingRules(
  rules: NotificationRoutingRule[] | undefined,
  event: RoutingEvaluationEvent,
  enabledAllowedChannelIds: string[]
): RoutingEvaluationResult {
  const allowedOrder = Array.from(new Set(enabledAllowedChannelIds.filter(Boolean)));
  const allowedSet = new Set(allowedOrder);

  if (!Array.isArray(rules) || rules.length === 0) {
    return {
      matchedRuleIds: [],
      matchedRuleNames: [],
      targetChannelIds: allowedOrder,
      usedDefaultFallback: true,
    };
  }

  const matchedRuleIds: string[] = [];
  const matchedRuleNames: string[] = [];
  const targetSet = new Set<string>();

  for (const rule of rules) {
    if (!ruleMatchesEvent(rule, event)) continue;
    const validTargets = (Array.isArray(rule.targetChannelIds) ? rule.targetChannelIds : []).filter(
      (cid) => allowedSet.has(cid)
    );
    if (validTargets.length === 0) continue;

    matchedRuleIds.push(rule.id);
    matchedRuleNames.push(rule.name);
    for (const cid of validTargets) {
      targetSet.add(cid);
    }

    if (rule.stopOnMatch) {
      break;
    }
  }

  if (targetSet.size === 0) {
    return {
      matchedRuleIds: [],
      matchedRuleNames: [],
      targetChannelIds: allowedOrder,
      usedDefaultFallback: true,
    };
  }

  return {
    matchedRuleIds,
    matchedRuleNames,
    targetChannelIds: allowedOrder.filter((cid) => targetSet.has(cid)),
    usedDefaultFallback: false,
  };
}

export function sanitizeRoutingRules(
  input: unknown,
  maxRules = 30
): NotificationRoutingRule[] {
  if (!Array.isArray(input)) return [];
  const out: NotificationRoutingRule[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < Math.min(input.length, maxRules); i += 1) {
    const raw = input[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;

    const idRaw = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `rule_${i + 1}`;
    const id = seenIds.has(idRaw) ? `${idRaw}_${i + 1}` : idRaw;
    seenIds.add(id);

    const name = typeof item.name === 'string' && item.name.trim()
      ? item.name.trim().slice(0, 80)
      : `Rule #${i + 1}`;

    const enabled = item.enabled !== false;

    const matchKeywords = Array.isArray(item.matchKeywords)
      ? Array.from(
          new Set(
            item.matchKeywords
              .map((k) => (typeof k === 'string' ? k.trim().slice(0, 80) : ''))
              .filter(Boolean)
          )
        ).slice(0, 20)
      : [];

    const matchSources = Array.isArray(item.matchSources)
      ? Array.from(
          new Set(
            item.matchSources
              .map((s) => (typeof s === 'string' ? s.trim().toLowerCase() : ''))
              .filter((s): s is RoutingMatchSource => VALID_SOURCES.has(s as RoutingMatchSource))
          )
        )
      : [];

    const matchPriorities = Array.isArray(item.matchPriorities)
      ? Array.from(
          new Set(
            item.matchPriorities
              .map((p) => (typeof p === 'string' ? p.trim().toLowerCase() : ''))
              .filter((p): p is NotificationPriority => VALID_PRIORITIES.has(p as NotificationPriority))
          )
        )
      : [];

    const matchSourceTag =
      typeof item.matchSourceTag === 'string' ? item.matchSourceTag.trim().slice(0, 80) : '';

    const targetChannelIds = Array.isArray(item.targetChannelIds)
      ? Array.from(
          new Set(
            item.targetChannelIds
              .map((c) => (typeof c === 'string' ? c.trim().slice(0, 64) : ''))
              .filter(Boolean)
          )
        ).slice(0, 50)
      : [];

    const stopOnMatch = Boolean(item.stopOnMatch);

    out.push({
      id,
      name,
      enabled,
      matchKeywords,
      matchSources,
      matchSourceTag: matchSourceTag || undefined,
      matchPriorities: matchPriorities.length > 0 ? matchPriorities : undefined,
      targetChannelIds,
      stopOnMatch,
    });
  }

  return out;
}
