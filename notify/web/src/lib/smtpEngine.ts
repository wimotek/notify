import type { DeliveryAttempt, SmtpHealthStatus, SmtpRelay, SmtpRoutingStrategy } from '../types/notify';

export interface RelayQuotaCheck {
  available: boolean;
  reason?: 'disabled' | 'daily_quota_exceeded' | 'monthly_quota_exceeded';
  dailyRemaining: number;
  monthlyRemaining: number;
}

export function clampUtcHour(hour: number | undefined): number {
  if (typeof hour !== 'number' || Number.isNaN(hour)) return 0;
  return Math.max(0, Math.min(23, Math.floor(hour)));
}

export function clampUtcMinute(minute: number | undefined): number {
  if (typeof minute !== 'number' || Number.isNaN(minute)) return 0;
  return Math.max(0, Math.min(59, Math.floor(minute)));
}

export function clampMonthlyResetDay(day: number | undefined): number {
  if (typeof day !== 'number' || Number.isNaN(day)) return 1;
  return Math.max(1, Math.min(28, Math.floor(day)));
}

function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Returns the most recent scheduled daily reset instant in UTC that is <= now.
 * Example: for Resend (00:00 UTC = 08:00 Asia/Shanghai), at 2026-12-16T00:00:00Z it returns 2026-12-16T00:00:00Z,
 * whereas at 2026-12-15T23:59:00Z it returns 2026-12-15T00:00:00Z.
 */
export function getMostRecentDailyResetUtc(now: Date, hourUtc = 0, minuteUtc = 0): Date {
  const h = clampUtcHour(hourUtc);
  const m = clampUtcMinute(minuteUtc);
  const anchor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m, 0, 0));
  if (anchor.getTime() <= now.getTime()) {
    return anchor;
  }
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, h, m, 0, 0));
}

/**
 * Returns the next upcoming daily reset instant in UTC strictly after now.
 */
export function computeNextDailyResetUtc(now: Date, hourUtc = 0, minuteUtc = 0): Date {
  const h = clampUtcHour(hourUtc);
  const m = clampUtcMinute(minuteUtc);
  const anchor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m, 0, 0));
  if (anchor.getTime() > now.getTime()) {
    return anchor;
  }
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, h, m, 0, 0));
}

/**
 * Returns the most recent scheduled monthly reset instant in UTC that is <= now.
 */
export function getMostRecentMonthlyResetUtc(now: Date, dayOfMonth = 1, hourUtc = 0, minuteUtc = 0): Date {
  const h = clampUtcHour(hourUtc);
  const m = clampUtcMinute(minuteUtc);
  const d = clampMonthlyResetDay(dayOfMonth);

  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const clampedDay = Math.min(d, daysInUtcMonth(year, month));
  const anchor = new Date(Date.UTC(year, month, clampedDay, h, m, 0, 0));
  if (anchor.getTime() <= now.getTime()) {
    return anchor;
  }
  const prevMonthDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const prevYear = prevMonthDate.getUTCFullYear();
  const prevMonth = prevMonthDate.getUTCMonth();
  const prevClampedDay = Math.min(d, daysInUtcMonth(prevYear, prevMonth));
  return new Date(Date.UTC(prevYear, prevMonth, prevClampedDay, h, m, 0, 0));
}

/**
 * Returns the next upcoming monthly reset instant in UTC strictly after now.
 */
export function computeNextMonthlyResetUtc(now: Date, dayOfMonth = 1, hourUtc = 0, minuteUtc = 0): Date {
  const h = clampUtcHour(hourUtc);
  const m = clampUtcMinute(minuteUtc);
  const d = clampMonthlyResetDay(dayOfMonth);

  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const clampedDay = Math.min(d, daysInUtcMonth(year, month));
  const anchor = new Date(Date.UTC(year, month, clampedDay, h, m, 0, 0));
  if (anchor.getTime() > now.getTime()) {
    return anchor;
  }
  const nextMonthDate = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0));
  const nextYear = nextMonthDate.getUTCFullYear();
  const nextMonth = nextMonthDate.getUTCMonth();
  const nextClampedDay = Math.min(d, daysInUtcMonth(nextYear, nextMonth));
  return new Date(Date.UTC(nextYear, nextMonth, nextClampedDay, h, m, 0, 0));
}

/**
 * Formats a UTC hour:minute pair alongside its Beijing Time (Asia/Shanghai, UTC+8) equivalent.
 */
export function formatUtcAndBeijingSchedule(
  hourUtc: number,
  minuteUtc: number
): { utc: string; beijing: string; dayShift: number } {
  const h = clampUtcHour(hourUtc);
  const m = clampUtcMinute(minuteUtc);
  const pad = (n: number) => String(n).padStart(2, '0');
  const totalBjHours = h + 8;
  const dayShift = Math.floor(totalBjHours / 24);
  const bjHour = totalBjHours % 24;
  return {
    utc: `${pad(h)}:${pad(m)} UTC`,
    beijing: `${pad(bjHour)}:${pad(m)} UTC+8${dayShift > 0 ? ' (+1d)' : ''}`,
    dayShift,
  };
}

/**
 * Automatically evaluates UTC daily and monthly reset boundaries for an SMTP relay.
 * - If the most recent UTC daily reset window is strictly after `lastDailyResetAt`, resets `usedToday` to 0.
 * - If the most recent UTC monthly reset window is strictly after `lastMonthlyResetAt`, resets `usedThisMonth` to 0.
 * - Always refreshes `nextDailyResetAt`, `nextMonthlyResetAt`, and relay health status.
 */
export function applyScheduledQuotaResets(
  relay: SmtpRelay,
  nowIso: string = new Date().toISOString()
): { relay: SmtpRelay; dailyReset: boolean; monthlyReset: boolean } {
  const now = new Date(nowIso);
  const hourUtc = clampUtcHour(relay.dailyResetHourUtc ?? 0);
  const minuteUtc = clampUtcMinute(relay.dailyResetMinuteUtc ?? 0);
  const monthlyDay = clampMonthlyResetDay(relay.monthlyResetDay ?? 1);

  const mostRecentDaily = getMostRecentDailyResetUtc(now, hourUtc, minuteUtc);
  const mostRecentMonthly = getMostRecentMonthlyResetUtc(now, monthlyDay, hourUtc, minuteUtc);
  const nextDaily = computeNextDailyResetUtc(now, hourUtc, minuteUtc);
  const nextMonthly = computeNextMonthlyResetUtc(now, monthlyDay, hourUtc, minuteUtc);

  let usedToday = relay.usedToday;
  let usedThisMonth = relay.usedThisMonth;
  let lastDailyResetAt = relay.lastDailyResetAt;
  let lastMonthlyResetAt = relay.lastMonthlyResetAt;
  let dailyReset = false;
  let monthlyReset = false;

  if (!lastDailyResetAt) {
    lastDailyResetAt = mostRecentDaily.toISOString();
  } else {
    const prevDaily = new Date(lastDailyResetAt);
    if (!Number.isNaN(prevDaily.getTime()) && prevDaily.getTime() < mostRecentDaily.getTime()) {
      usedToday = 0;
      lastDailyResetAt = mostRecentDaily.toISOString();
      dailyReset = true;
    }
  }

  if (!lastMonthlyResetAt) {
    lastMonthlyResetAt = mostRecentMonthly.toISOString();
  } else {
    const prevMonthly = new Date(lastMonthlyResetAt);
    if (!Number.isNaN(prevMonthly.getTime()) && prevMonthly.getTime() < mostRecentMonthly.getTime()) {
      usedThisMonth = 0;
      lastMonthlyResetAt = mostRecentMonthly.toISOString();
      monthlyReset = true;
    }
  }

  const next: SmtpRelay = {
    ...relay,
    dailyResetHourUtc: hourUtc,
    dailyResetMinuteUtc: minuteUtc,
    monthlyResetDay: monthlyDay,
    resetTimezone: relay.resetTimezone || 'UTC',
    usedToday,
    usedThisMonth,
    lastDailyResetAt,
    lastMonthlyResetAt,
    nextDailyResetAt: nextDaily.toISOString(),
    nextMonthlyResetAt: nextMonthly.toISOString(),
  };

  next.status = computeRelayHealth(next);
  return { relay: next, dailyReset, monthlyReset };
}

export function checkRelayQuota(relay: SmtpRelay): RelayQuotaCheck {
  const dailyRemaining =
    relay.dailyLimit > 0 ? Math.max(0, relay.dailyLimit - relay.usedToday) : Number.POSITIVE_INFINITY;
  const monthlyRemaining =
    relay.monthlyLimit > 0 ? Math.max(0, relay.monthlyLimit - relay.usedThisMonth) : Number.POSITIVE_INFINITY;

  if (!relay.enabled) {
    return { available: false, reason: 'disabled', dailyRemaining, monthlyRemaining };
  }
  if (relay.dailyLimit > 0 && relay.usedToday >= relay.dailyLimit) {
    return { available: false, reason: 'daily_quota_exceeded', dailyRemaining: 0, monthlyRemaining };
  }
  if (relay.monthlyLimit > 0 && relay.usedThisMonth >= relay.monthlyLimit) {
    return { available: false, reason: 'monthly_quota_exceeded', dailyRemaining, monthlyRemaining: 0 };
  }
  return { available: true, dailyRemaining, monthlyRemaining };
}

export function computeRelayHealth(relay: SmtpRelay): SmtpHealthStatus {
  if (!relay.enabled) return 'disabled';
  const quota = checkRelayQuota(relay);
  if (!quota.available) return 'exhausted';
  if (relay.consecutiveFailures >= 2) return 'degraded';
  return 'healthy';
}

export function computeQuotaUtilization(relay: SmtpRelay): number {
  const dailyRatio = relay.dailyLimit > 0 ? relay.usedToday / relay.dailyLimit : 0;
  const monthlyRatio = relay.monthlyLimit > 0 ? relay.usedThisMonth / relay.monthlyLimit : 0;
  return Math.min(1, Math.max(dailyRatio, monthlyRatio));
}

/**
 * Orders candidate SMTP relays according to the chosen strategy:
 * - failover: ascending priority (1 -> 2 -> 3), ties broken by lower utilization
 * - weighted_round_robin: cycles across expanded weight slots starting from cursor
 * - least_used: lowest quota utilization percentage first
 */
export function orderSmtpCandidates(
  relays: SmtpRelay[],
  strategy: SmtpRoutingStrategy,
  roundRobinCursor = 0
): SmtpRelay[] {
  const enabled = relays.filter((r) => r.enabled);
  if (enabled.length === 0) return [];

  if (strategy === 'failover') {
    return [...enabled].sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return computeQuotaUtilization(a) - computeQuotaUtilization(b);
    });
  }

  if (strategy === 'least_used') {
    return [...enabled].sort((a, b) => {
      const diff = computeQuotaUtilization(a) - computeQuotaUtilization(b);
      if (Math.abs(diff) > 0.0001) return diff;
      return a.priority - b.priority;
    });
  }

  // weighted_round_robin
  const sorted = [...enabled].sort((a, b) => a.priority - b.priority);
  const weightedRing: SmtpRelay[] = [];
  for (const relay of sorted) {
    const slots = Math.max(1, Math.min(10, Math.round(relay.weight || 1)));
    for (let i = 0; i < slots; i++) {
      weightedRing.push(relay);
    }
  }
  const startIdx = ((roundRobinCursor % weightedRing.length) + weightedRing.length) % weightedRing.length;
  const seen = new Set<string>();
  const ordered: SmtpRelay[] = [];
  for (let offset = 0; offset < weightedRing.length; offset++) {
    const candidate = weightedRing[(startIdx + offset) % weightedRing.length];
    if (!seen.has(candidate.id)) {
      seen.add(candidate.id);
      ordered.push(candidate);
    }
  }
  return ordered;
}

export interface SmtpDispatchResult {
  delivered: boolean;
  relayUsed?: SmtpRelay;
  attempts: DeliveryAttempt[];
  updatedRelays: SmtpRelay[];
  nextCursor: number;
  error?: string;
}

export type SmtpSendFn = (relay: SmtpRelay, attemptNumber: number) => {
  ok: boolean;
  latencyMs: number;
  detail: string;
};

/**
 * Pure, deterministic SMTP relay dispatch engine supporting:
 * - Automatic UTC-scheduled daily & monthly quota reset before routing
 * - Failover / Weighted Round-Robin / Least-Used ordering
 * - Independent daily & monthly quota enforcement
 * - Per-relay retry attempts with backoff metadata
 * - Automatic failover to the next eligible relay when a node fails or exhausts quota
 */
export function executeSmtpDispatch(
  relays: SmtpRelay[],
  strategy: SmtpRoutingStrategy,
  roundRobinCursor: number,
  sendFn: SmtpSendFn,
  nowIso: string = new Date().toISOString()
): SmtpDispatchResult {
  // Always apply UTC-scheduled daily/monthly quota resets lazily before evaluating candidates
  const cloned = relays.map((r) => applyScheduledQuotaResets({ ...r }, nowIso).relay);
  const byId = new Map(cloned.map((r) => [r.id, r]));
  const ordered = orderSmtpCandidates(cloned, strategy, roundRobinCursor);
  const attempts: DeliveryAttempt[] = [];
  let attemptCounter = 0;

  if (ordered.length === 0) {
    return {
      delivered: false,
      attempts,
      updatedRelays: cloned,
      nextCursor: roundRobinCursor,
      error: 'No enabled SMTP relays configured',
    };
  }

  for (const candidate of ordered) {
    const relay = byId.get(candidate.id)!;
    const quota = checkRelayQuota(relay);

    if (!quota.available) {
      attemptCounter += 1;
      relay.status = computeRelayHealth(relay);
      attempts.push({
        attempt: attemptCounter,
        target: `${relay.name} (${relay.host}:${relay.port})`,
        status: 'skipped_quota',
        latencyMs: 0,
        detail:
          quota.reason === 'daily_quota_exceeded'
            ? `Daily quota reached (${relay.usedToday}/${relay.dailyLimit}) — failing over`
            : `Monthly quota reached (${relay.usedThisMonth}/${relay.monthlyLimit}) — failing over`,
        timestamp: nowIso,
      });
      continue;
    }

    const totalTries = Math.max(1, Math.min(4, (relay.maxRetries ?? 1) + 1));
    let succeeded = false;

    for (let t = 1; t <= totalTries; t++) {
      attemptCounter += 1;
      const result = sendFn(relay, t);
      if (result.ok) {
        relay.usedToday += 1;
        relay.usedThisMonth += 1;
        relay.consecutiveFailures = 0;
        relay.lastError = undefined;
        relay.lastUsedAt = nowIso;
        relay.status = computeRelayHealth(relay);

        attempts.push({
          attempt: attemptCounter,
          target: `${relay.name} (${relay.host}:${relay.port})`,
          status: 'success',
          latencyMs: result.latencyMs,
          detail: result.detail,
          timestamp: nowIso,
        });
        succeeded = true;

        return {
          delivered: true,
          relayUsed: relay,
          attempts,
          updatedRelays: cloned,
          nextCursor: roundRobinCursor + 1,
        };
      }

      relay.consecutiveFailures += 1;
      relay.lastError = result.detail;
      relay.status = computeRelayHealth(relay);

      attempts.push({
        attempt: attemptCounter,
        target: `${relay.name} (${relay.host}:${relay.port})`,
        status: t < totalTries ? 'retrying' : 'failed',
        latencyMs: result.latencyMs,
        detail:
          t < totalTries
            ? `${result.detail} (retry ${t}/${totalTries - 1}, backoff ${relay.retryBackoffMs * t}ms)`
            : `${result.detail} — switching to next relay`,
        timestamp: nowIso,
      });
    }

    if (succeeded) break;
  }

  return {
    delivered: false,
    attempts,
    updatedRelays: cloned,
    nextCursor: roundRobinCursor + 1,
    error: 'All eligible SMTP relays failed or exhausted quota',
  };
}
