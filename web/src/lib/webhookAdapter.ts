import type { NotificationPriority } from '../types/notify';

export interface NormalizedWebhookPayload {
  title: string;
  content: string;
  priority: NotificationPriority;
  sourceTag?: string;
  recipient?: string;
  channels?: string[];
  detectedFormat: 'grafana' | 'alertmanager' | 'uptime_kuma' | 'github' | 'generic';
}

function normalizePriority(value: unknown, fallback: NotificationPriority = 'normal'): NotificationPriority {
  const s = String(value || '').trim().toLowerCase();
  if (s === 'critical' || s === 'p0' || s === 'fatal' || s === 'emergency' || s === 'error') {
    return 'critical';
  }
  if (s === 'high' || s === 'p1' || s === 'warning' || s === 'warn' || s === 'firing') {
    return 'high';
  }
  if (s === 'low' || s === 'p3' || s === 'debug' || s === 'resolved' || s === 'ok') {
    return 'low';
  }
  if (s === 'normal' || s === 'p2' || s === 'info') {
    return 'normal';
  }
  return fallback;
}

function pickString(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) {
      return v.trim();
    }
  }
  return '';
}

function clampText(input: string, maxLen: number): string {
  const trimmed = input.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 1)}…`;
}

/**
 * Normalizes inbound webhook payloads from Grafana, Prometheus Alertmanager,
 * Uptime Kuma, GitHub, or generic JSON/plain-text clients into a standard notification.
 */
export function normalizeWebhookPayload(
  rawBody: unknown,
  headers?: Record<string, string | string[] | undefined>
): NormalizedWebhookPayload {
  const lowerHeaders: Record<string, string> = {};
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      if (typeof v === 'string') lowerHeaders[k.toLowerCase()] = v;
      else if (Array.isArray(v) && v[0]) lowerHeaders[k.toLowerCase()] = v[0];
    }
  }

  if (typeof rawBody === 'string') {
    const text = rawBody.trim();
    return {
      title: 'Webhook Notification',
      content: clampText(text || 'Empty webhook payload received.', 4000),
      priority: 'normal',
      sourceTag: 'webhook',
      detectedFormat: 'generic',
    };
  }

  const obj = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;

  // 1. Uptime Kuma format: { heartbeat: { status, msg, ping }, monitor: { name, url }, msg }
  if (obj.heartbeat && typeof obj.heartbeat === 'object' && obj.monitor && typeof obj.monitor === 'object') {
    const hb = obj.heartbeat as Record<string, unknown>;
    const mon = obj.monitor as Record<string, unknown>;
    const isDown = hb.status === 0 || String(hb.status) === '0';
    const monName = pickString(mon.name, mon.url, 'Monitor');
    const title = isDown
      ? `[Uptime Kuma] DOWN · ${monName}`
      : `[Uptime Kuma] UP · ${monName}`;
    const detailParts = [
      pickString(obj.msg, hb.msg),
      mon.url ? `URL: ${String(mon.url)}` : '',
      hb.ping !== undefined ? `Latency: ${String(hb.ping)}ms` : '',
    ].filter(Boolean);
    return {
      title: clampText(title, 180),
      content: clampText(detailParts.join('\n') || title, 4000),
      priority: isDown ? 'critical' : 'normal',
      sourceTag: 'uptime-kuma',
      detectedFormat: 'uptime_kuma',
    };
  }

  // 2. Grafana / Prometheus Alertmanager format: { alerts: [...], status: 'firing'|'resolved', ... }
  if (Array.isArray(obj.alerts) && obj.alerts.length > 0) {
    const isGrafana = Boolean(obj.orgId !== undefined || obj.ruleId !== undefined || obj.title || obj.message);
    const status = String(obj.status || 'firing').toLowerCase();
    const commonLabels = (obj.commonLabels && typeof obj.commonLabels === 'object'
      ? obj.commonLabels
      : {}) as Record<string, unknown>;
    const commonAnnotations = (obj.commonAnnotations && typeof obj.commonAnnotations === 'object'
      ? obj.commonAnnotations
      : {}) as Record<string, unknown>;

    const firstAlert = (obj.alerts[0] && typeof obj.alerts[0] === 'object'
      ? obj.alerts[0]
      : {}) as Record<string, unknown>;
    const firstLabels = (firstAlert.labels && typeof firstAlert.labels === 'object'
      ? firstAlert.labels
      : {}) as Record<string, unknown>;
    const firstAnnotations = (firstAlert.annotations && typeof firstAlert.annotations === 'object'
      ? firstAlert.annotations
      : {}) as Record<string, unknown>;

    const alertName = pickString(
      commonLabels.alertname,
      firstLabels.alertname,
      obj.title,
      'Alert'
    );
    const prefix = isGrafana ? '[Grafana]' : '[Alertmanager]';
    const title = pickString(
      obj.title,
      `${prefix} ${status.toUpperCase()} · ${alertName} (${obj.alerts.length})`
    );

    const summaryLines = obj.alerts.slice(0, 5).map((rawAlert) => {
      const a = (rawAlert && typeof rawAlert === 'object' ? rawAlert : {}) as Record<string, unknown>;
      const aLabels = (a.labels && typeof a.labels === 'object' ? a.labels : {}) as Record<string, unknown>;
      const aAnn = (a.annotations && typeof a.annotations === 'object' ? a.annotations : {}) as Record<string, unknown>;
      const name = pickString(aLabels.alertname, alertName);
      const desc = pickString(aAnn.summary, aAnn.description, a.valueString, a.status);
      return desc ? `• ${name}: ${desc}` : `• ${name}`;
    });

    const content = pickString(
      obj.message,
      commonAnnotations.description,
      commonAnnotations.summary,
      firstAnnotations.description,
      firstAnnotations.summary,
      summaryLines.join('\n')
    );

    const severityRaw = pickString(commonLabels.severity, firstLabels.severity, status);
    const priority =
      status === 'resolved'
        ? 'low'
        : normalizePriority(severityRaw, status === 'firing' ? 'high' : 'normal');

    return {
      title: clampText(title, 180),
      content: clampText(content || summaryLines.join('\n') || title, 4000),
      priority,
      sourceTag: isGrafana ? 'grafana' : 'alertmanager',
      detectedFormat: isGrafana ? 'grafana' : 'alertmanager',
    };
  }

  // 3. GitHub Webhook format
  const ghEvent = lowerHeaders['x-github-event'];
  if (ghEvent || (obj.repository && typeof obj.repository === 'object' && (obj.sender || obj.commits || obj.issue || obj.pull_request || obj.workflow_run))) {
    const repo = (obj.repository && typeof obj.repository === 'object'
      ? obj.repository
      : {}) as Record<string, unknown>;
    const repoName = pickString(repo.full_name, repo.name, 'repository');
    const action = pickString(obj.action);
    const eventLabel = ghEvent || (obj.workflow_run ? 'workflow_run' : obj.pull_request ? 'pull_request' : obj.issue ? 'issue' : 'push');

    const pr = (obj.pull_request && typeof obj.pull_request === 'object' ? obj.pull_request : null) as Record<string, unknown> | null;
    const issue = (obj.issue && typeof obj.issue === 'object' ? obj.issue : null) as Record<string, unknown> | null;
    const wf = (obj.workflow_run && typeof obj.workflow_run === 'object' ? obj.workflow_run : null) as Record<string, unknown> | null;

    const title = `[GitHub] ${repoName} · ${eventLabel}${action ? ` (${action})` : ''}`;
    const bodyLines = [
      pr ? `PR #${String(pr.number || '')}: ${pickString(pr.title)}` : '',
      issue ? `Issue #${String(issue.number || '')}: ${pickString(issue.title)}` : '',
      wf ? `Workflow ${pickString(wf.name)}: ${pickString(wf.conclusion, wf.status)}` : '',
      Array.isArray(obj.commits) && obj.commits.length > 0
        ? `${obj.commits.length} commit(s): ${pickString((obj.commits[0] as Record<string, unknown>)?.message)}`
        : '',
    ].filter(Boolean);

    const priority: NotificationPriority =
      wf && String(wf.conclusion || '').toLowerCase() === 'failure' ? 'high' : 'normal';

    return {
      title: clampText(title, 180),
      content: clampText(bodyLines.join('\n') || title, 4000),
      priority,
      sourceTag: 'github',
      detectedFormat: 'github',
    };
  }

  // 4. Generic JSON Webhook
  const title = pickString(
    obj.title,
    obj.subject,
    obj.summary,
    obj.event,
    obj.name,
    'Webhook Notification'
  );
  const content = pickString(
    obj.content,
    obj.body,
    obj.message,
    obj.msg,
    obj.text,
    obj.desp,
    obj.description,
    Object.keys(obj).length > 0 ? JSON.stringify(obj, null, 2) : title
  );
  const priority = normalizePriority(obj.priority ?? obj.severity ?? obj.level, 'normal');
  const sourceTag = pickString(obj.sourceTag, obj.source, obj.sourceApp, obj.app, obj.service) || undefined;
  const recipient = pickString(obj.recipient, obj.to) || undefined;
  const channels = Array.isArray(obj.channels)
    ? obj.channels.map((c) => String(c).trim()).filter(Boolean)
    : undefined;

  return {
    title: clampText(title, 180),
    content: clampText(content, 4000),
    priority,
    sourceTag,
    recipient,
    channels: channels && channels.length > 0 ? channels : undefined,
    detectedFormat: 'generic',
  };
}
