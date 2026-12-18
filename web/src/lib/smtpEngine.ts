import type {
  DeliveryAttempt,
  RelayAlertEventType,
  RelayAlertPolicy,
  RelayIncidentAlert,
  SenderRewriteMode,
  SenderRewriteResult,
  SmtpHealthStatus,
  SmtpRelay,
  SmtpRoutingStrategy,
} from '../types/notify';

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

const BASIC_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function extractEmailDomain(addr: string | undefined): string {
  if (!addr) return '';
  const cleaned = addr.trim().toLowerCase();
  const at = cleaned.lastIndexOf('@');
  if (at === -1) return '';
  return cleaned.slice(at + 1);
}

/**
 * Resolves how Envelope-From (MAIL FROM), Header From, Reply-To, and X-Original-From
 * are constructed when an email submitted by an SMTP client is routed to a specific outbound relay pool.
 *
 * Prevents SPF/DKIM/DMARC rejections across heterogeneous relay providers (Brevo / MailerSend / Resend / SES).
 */
export function resolveSenderRewrite(params: {
  clientFrom?: string;
  clientFromName?: string;
  relay: Pick<SmtpRelay, 'name' | 'fromAddress' | 'fromName' | 'verifiedDomains' | 'senderRewriteOverride'>;
  poolMode: SenderRewriteMode;
}): SenderRewriteResult {
  const effectiveMode: SenderRewriteMode = params.relay.senderRewriteOverride || params.poolMode;
  const rawClientFrom = (params.clientFrom || '').trim();
  const validClientEmail = BASIC_EMAIL_RE.test(rawClientFrom) ? rawClientFrom : '';
  const clientDomain = extractEmailDomain(validClientEmail);
  const relayFrom = params.relay.fromAddress.trim();
  const relayDomain = extractEmailDomain(relayFrom);

  const verifiedDomains = new Set<string>(
    [relayDomain, ...(params.relay.verifiedDomains || [])]
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean)
  );

  const displayLabel = params.clientFromName?.trim()
    ? `${params.clientFromName.trim()} via ${params.relay.fromName || 'Notify'}`
    : validClientEmail
      ? `${validClientEmail} via ${params.relay.fromName || 'Notify'}`
      : params.relay.fromName || 'Notify';

  if (effectiveMode === 'passthrough_strict') {
    const addr = validClientEmail || relayFrom;
    const headerFrom = params.clientFromName?.trim() ? `"${params.clientFromName.trim()}" <${addr}>` : addr;
    return {
      mode: effectiveMode,
      clientFrom: rawClientFrom || relayFrom,
      envelopeFrom: addr,
      headerFrom,
      rewritten: !validClientEmail,
      reason: validClientEmail
        ? `Strict passthrough: preserved client sender <${addr}>`
        : `Client sender invalid/empty — fell back to relay sender <${relayFrom}>`,
    };
  }

  if (effectiveMode === 'domain_match_else_rewrite') {
    if (validClientEmail && clientDomain && verifiedDomains.has(clientDomain)) {
      const headerFrom = params.clientFromName?.trim()
        ? `"${params.clientFromName.trim()}" <${validClientEmail}>`
        : validClientEmail;
      return {
        mode: effectiveMode,
        clientFrom: rawClientFrom,
        envelopeFrom: validClientEmail,
        headerFrom,
        rewritten: false,
        reason: `Domain "${clientDomain}" is SPF/DKIM verified on ${params.relay.name} — kept client sender`,
      };
    }
    return {
      mode: effectiveMode,
      clientFrom: rawClientFrom || '(empty)',
      envelopeFrom: relayFrom,
      headerFrom: `"${displayLabel}" <${relayFrom}>`,
      replyTo: validClientEmail || undefined,
      xOriginalFrom: rawClientFrom || undefined,
      rewritten: true,
      reason: validClientEmail
        ? `Domain "${clientDomain}" not verified on ${params.relay.name} — rewritten to <${relayFrom}> with Reply-To preserved`
        : `Client sender empty/invalid — rewritten to relay verified sender <${relayFrom}>`,
    };
  }

  // Default: 'force_relay_sender_preserve_reply_to'
  return {
    mode: effectiveMode,
    clientFrom: rawClientFrom || '(empty)',
    envelopeFrom: relayFrom,
    headerFrom: `"${displayLabel}" <${relayFrom}>`,
    replyTo: validClientEmail && validClientEmail.toLowerCase() !== relayFrom.toLowerCase() ? validClientEmail : undefined,
    xOriginalFrom: rawClientFrom || undefined,
    rewritten: true,
    reason: `Forced verified relay sender <${relayFrom}> for SPF/DKIM/DMARC alignment${
      validClientEmail && validClientEmail.toLowerCase() !== relayFrom.toLowerCase()
        ? `; Reply-To set to <${validClientEmail}>`
        : ''
    }`,
  };
}

export interface PendingRelayAlertCandidate {
  severity: 'warning' | 'critical';
  eventType: RelayAlertEventType;
  relayId?: string;
  relayName?: string;
  title: string;
  message: string;
}

/**
 * Evaluates SMTP relay pool state against the administrator's alert policy and returns
 * deduplicated incident alerts respecting the configured cooldown window.
 */
export function evaluateRelayAlerts(params: {
  relays: SmtpRelay[];
  policy: RelayAlertPolicy;
  existingAlerts: RelayIncidentAlert[];
  nowIso?: string;
}): PendingRelayAlertCandidate[] {
  const { relays, policy, existingAlerts } = params;
  if (!policy.enabled) return [];
  const nowMs = new Date(params.nowIso || new Date().toISOString()).getTime();
  const cooldownMs = Math.max(0, policy.cooldownMinutes) * 60_000;

  const isInCooldown = (eventType: RelayAlertEventType, relayId?: string): boolean => {
    if (cooldownMs === 0) return false;
    return existingAlerts.some((a) => {
      if (a.eventType !== eventType) return false;
      if ((a.relayId || '') !== (relayId || '')) return false;
      const age = nowMs - new Date(a.createdAt).getTime();
      return age >= 0 && age < cooldownMs;
    });
  };

  const candidates: PendingRelayAlertCandidate[] = [];
  const enabledRelays = relays.filter((r) => r.enabled);
  const healthyAvailable = enabledRelays.filter(
    (r) => checkRelayQuota(r).available && r.consecutiveFailures < 2
  );

  if (policy.onAllRelaysDown && enabledRelays.length > 0 && healthyAvailable.length === 0) {
    if (!isInCooldown('all_relays_down')) {
      candidates.push({
        severity: 'critical',
        eventType: 'all_relays_down',
        title: 'SMTP Relay Pool Exhausted / All Nodes Unavailable',
        message: `All ${enabledRelays.length} enabled SMTP relay node(s) are either degraded or out of quota. Outbound mail delivery is stalled until a node recovers or quota resets.`,
      });
    }
  }

  for (const relay of enabledRelays) {
    const quota = checkRelayQuota(relay);
    const utilizationPct = Math.round(computeQuotaUtilization(relay) * 100);

    if (policy.onRelayFailure && relay.consecutiveFailures >= 2) {
      if (!isInCooldown('relay_failure', relay.id)) {
        candidates.push({
          severity: 'critical',
          eventType: 'relay_failure',
          relayId: relay.id,
          relayName: relay.name,
          title: `SMTP Relay Fault: ${relay.name}`,
          message: `Relay ${relay.name} (${relay.host}:${relay.port}) entered degraded state (${relay.consecutiveFailures} consecutive failures). Last error: ${relay.lastError || 'Upstream handshake failure'}. Traffic automatically failing over.`,
        });
      }
    }

    if (policy.onQuotaExhausted && !quota.available) {
      if (!isInCooldown('quota_exhausted', relay.id)) {
        const detail =
          quota.reason === 'daily_quota_exceeded'
            ? `daily limit ${relay.usedToday}/${relay.dailyLimit}`
            : `monthly limit ${relay.usedThisMonth}/${relay.monthlyLimit}`;
        candidates.push({
          severity: 'critical',
          eventType: 'quota_exhausted',
          relayId: relay.id,
          relayName: relay.name,
          title: `SMTP Quota Exhausted: ${relay.name}`,
          message: `Relay ${relay.name} reached 100% of its ${detail}. Automatic failover routed subsequent emails to backup nodes.`,
        });
      }
    } else if (policy.quotaWarningPercent > 0 && utilizationPct >= policy.quotaWarningPercent) {
      if (!isInCooldown('quota_warning', relay.id)) {
        candidates.push({
          severity: 'warning',
          eventType: 'quota_warning',
          relayId: relay.id,
          relayName: relay.name,
          title: `SMTP Quota Warning (${utilizationPct}%): ${relay.name}`,
          message: `Relay ${relay.name} has consumed ${utilizationPct}% of its configured quota (today ${relay.usedToday}/${relay.dailyLimit || '∞'}, month ${relay.usedThisMonth}/${relay.monthlyLimit || '∞'}).`,
        });
      }
    }
  }

  return candidates;
}
