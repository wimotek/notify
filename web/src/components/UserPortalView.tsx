import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Mail,
  RefreshCw,
  Save,
  Send,
  Smartphone,
  Terminal,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DeliveryLog,
  Locale,
  SenderRewriteMode,
  SmtpQueueItem,
  ToastType,
  UserPortalPayload,
} from '../types/notify';
import { getChannelLabel, getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';
import { WebPushPanel } from './WebPushPanel';
import { RoutingRulesPanel } from './RoutingRulesPanel';
import { AiPromptCard } from './AiPromptCard';

interface UserPortalViewProps {
  locale: Locale;
  portal: UserPortalPayload | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const EXPIRY_OPTIONS = [
  { days: 7, zh: '7 天', en: '7 days' },
  { days: 30, zh: '30 天', en: '30 days' },
  { days: 90, zh: '90 天（推荐）', en: '90 days (Recommended)' },
  { days: 365, zh: '1 年 (365 天)', en: '1 year (365 days)' },
  { days: 0, zh: '永不过期', en: 'Never expires' },
] as const;

const REWRITE_MODE_LABELS: Record<SenderRewriteMode, { zh: string; en: string }> = {
  force_relay_sender_preserve_reply_to: {
    zh: '强制中继发件人 + 保留 Reply-To（推荐）',
    en: 'Force Relay Sender + Preserve Reply-To (Recommended)',
  },
  domain_match_else_rewrite: {
    zh: '域名匹配则保留，不匹配自动重写',
    en: 'Keep on Verified Domain Match, Else Rewrite',
  },
  passthrough_strict: {
    zh: '严格透传客户端发件邮箱',
    en: 'Strict Client From Passthrough',
  },
};

const SMTP_PRESETS = [
  {
    id: 'zabbix',
    labelZh: 'Zabbix 监控告警',
    labelEn: 'Zabbix Alert',
    clientApp: 'Zabbix Server 7.0',
    clientFrom: 'zabbix@internal.local',
    clientFromName: 'Zabbix Monitor',
    subject: '[PROBLEM] Disk usage > 92% on db-primary-01',
    body: 'Host db-primary-01 (/var/lib/mysql) crossed 92% utilization threshold. Auto-relayed via notify SMTP Gateway.',
  },
  {
    id: 'nas',
    labelZh: '群晖 NAS 告警',
    labelEn: 'Synology NAS',
    clientApp: 'Synology DSM 7.2',
    clientFrom: 'dsm-alert@office.lan',
    clientFromName: 'Synology NAS-01',
    subject: 'SMART Health Warning on Drive 2',
    body: 'Drive 2 reported 4 reallocated sectors during scheduled SMART check.',
  },
  {
    id: 'wordpress',
    labelZh: 'WordPress 订单邮件',
    labelEn: 'WordPress Order',
    clientApp: 'WordPress WP-Mail-SMTP',
    clientFrom: 'billing@acme-sme.io',
    clientFromName: 'Acme Store Billing',
    subject: 'Order #2026-4812 Payment Confirmed',
    body: 'Thank you for your purchase. Invoice PDF has been attached to your customer portal.',
  },
];

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getExpiryMeta(
  expiresAt: string | null | undefined,
  isEn: boolean
): { text: string; toneClass: string } {
  if (!expiresAt) {
    return {
      text: isEn ? 'Never expires' : '永不过期',
      toneClass: 'text-slate-600 dark:text-slate-400',
    };
  }
  const ms = Date.parse(expiresAt) - Date.now();
  const dateStr = formatShortDate(expiresAt);
  if (Number.isNaN(ms) || ms <= 0) {
    return {
      text: isEn ? `Expired (${dateStr})` : `已过期 (${dateStr})`,
      toneClass: 'font-semibold text-rose-600 dark:text-rose-400',
    };
  }
  const daysLeft = Math.ceil(ms / 86_400_000);
  if (daysLeft <= 7) {
    return {
      text: isEn ? `Expiring in ${daysLeft}d (${dateStr})` : `${daysLeft} 天后到期 (${dateStr})`,
      toneClass: 'font-semibold text-amber-700 dark:text-amber-400',
    };
  }
  return {
    text: isEn ? `Valid until ${dateStr}` : `有效期至 ${dateStr}`,
    toneClass: 'text-emerald-700 dark:text-emerald-400',
  };
}

interface OneTimeSecretBannerProps {
  label: string;
  secret: string;
  secondaryLabel?: string;
  secondaryValue?: string;
  expiresAt: string | null;
  isEn: boolean;
  onCopy: (value: string, label: string) => void;
  onDismiss: () => void;
}

function OneTimeSecretBanner({
  label,
  secret,
  secondaryLabel,
  secondaryValue,
  expiresAt,
  isEn,
  onCopy,
  onDismiss,
}: OneTimeSecretBannerProps) {
  return (
    <div
      role="status"
      data-testid="one-time-secret-banner"
      className="rounded-lg border border-amber-300 bg-amber-50/80 p-4 text-xs dark:border-amber-700/80 dark:bg-amber-950/35"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <div className="font-semibold text-amber-950 dark:text-amber-200">
              {isEn ? `${label} Created — Copy Now (Shown Once Only)` : `${label}已生成 — 请立即复制保存（仅本次显示）`}
            </div>
            <p className="mt-0.5 text-[11px] text-amber-900/90 dark:text-amber-300/90">
              {isEn
                ? 'For security, this plaintext secret is never stored and cannot be viewed again after leaving or refreshing this page.'
                : '出于安全策略，明文凭据不会持久化保存；关闭提示或刷新页面后将无法再次查看，遗忘时请重新生成。'}
              {' · '}
              <span className="font-mono font-medium">
                {expiresAt
                  ? isEn
                    ? `Expires ${formatShortDate(expiresAt)}`
                    : `有效期至 ${formatShortDate(expiresAt)}`
                  : isEn
                    ? 'Never expires'
                    : '永不过期'}
              </span>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss secret"
          className="rounded p-1 text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <code
          data-testid="one-time-secret-value"
          className="block min-w-0 flex-1 overflow-x-auto rounded-md border border-amber-300/80 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 select-all dark:border-amber-800 dark:bg-slate-950 dark:text-amber-200"
        >
          {secret}
        </code>
        <button
          type="button"
          onClick={() => onCopy(secret, label)}
          className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700 shrink-0"
        >
          <Copy className="h-3.5 w-3.5" />
          {isEn ? 'Copy Secret' : '复制明文'}
        </button>
      </div>

      {secondaryLabel && secondaryValue && (
        <div className="mt-2 flex items-center gap-2">
          <code className="block min-w-0 flex-1 overflow-x-auto rounded-md border border-amber-200 bg-white/80 px-3 py-1.5 font-mono text-[11px] text-slate-700 select-all dark:border-amber-900 dark:bg-slate-950/80 dark:text-slate-300">
            {secondaryValue}
          </code>
          <button
            type="button"
            onClick={() => onCopy(secondaryValue, secondaryLabel)}
            className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100 shrink-0 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
          >
            <Copy className="h-3 w-3" />
            {secondaryLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function UserPortalView({
  locale,
  portal,
  onRefresh,
  onNotify,
}: UserPortalViewProps) {
  const t = getDict(locale);
  const isEn = locale === 'en-US';

  const [credTab, setCredTab] = useState<'sendkey' | 'webhook' | 'webpush' | 'smtp' | 'api'>('sendkey');

  // Validity selectors (days; 0 = never expires)
  const [pushExpiryDays, setPushExpiryDays] = useState<number>(90);
  const [webhookExpiryDays, setWebhookExpiryDays] = useState<number>(90);
  const [smtpExpiryDays, setSmtpExpiryDays] = useState<number>(90);
  const [apiExpiryDays, setApiExpiryDays] = useState<number>(90);

  // One-time reveal state (in-memory only; wiped on reload)
  const [freshSendKey, setFreshSendKey] = useState<{ secret: string; expiresAt: string | null } | null>(null);
  const [freshWebhookToken, setFreshWebhookToken] = useState<{ secret: string; expiresAt: string | null } | null>(null);
  const [freshSmtpPassword, setFreshSmtpPassword] = useState<{ secret: string; expiresAt: string | null } | null>(null);
  const [freshApiKey, setFreshApiKey] = useState<{ secret: string; expiresAt: string | null } | null>(null);
  const [rotatingKey, setRotatingKey] = useState<'push' | 'webhook' | 'smtp' | 'api' | null>(null);

  // Inbound Webhook Secret & test state
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [savingWebhookSecret, setSavingWebhookSecret] = useState(false);
  const [webhookPreset, setWebhookPreset] = useState<'generic' | 'grafana' | 'uptime_kuma'>('generic');
  const [webhookPayloadJson, setWebhookPayloadJson] = useState(
    JSON.stringify(
      {
        title: 'Webhook 接入测试告警',
        content: '来自第三方监控系统的 Webhook 测试消息，验证路由规则与多渠道投递。',
        priority: 'high',
        source: 'grafana',
      },
      null,
      2
    )
  );
  const [sendingWebhookTest, setSendingWebhookTest] = useState(false);
  const [webhookTrace, setWebhookTrace] = useState('');

  // Custom SMTP Username editor
  const [smtpUsernameInput, setSmtpUsernameInput] = useState('');
  const [savingSmtpUser, setSavingSmtpUser] = useState(false);
  const [smtpUserError, setSmtpUserError] = useState<string | null>(null);

  // Push Key test push state
  const [skTitle, setSkTitle] = useState(isEn ? 'Push Key Quick Test' : 'Push Key 快捷推送测试');
  const [skDesp, setSkDesp] = useState(
    isEn
      ? 'Triggered from My Push Portal using personal Push Key endpoint.'
      : '来自「我的推送中心」的 Push Key 快捷测试通知，按路由规则自动分流（未命中则默认全渠道投递）。'
  );
  const [skPriority, setSkPriority] = useState<'low' | 'normal' | 'high' | 'critical'>('normal');
  const [skSourceTag, setSkSourceTag] = useState('');
  const [sendingSk, setSendingSk] = useState(false);
  const [skTrace, setSkTrace] = useState<string>('');

  // SMTP Inbound client test form
  const [smtpClientApp, setSmtpClientApp] = useState(SMTP_PRESETS[0].clientApp);
  const [smtpClientFrom, setSmtpClientFrom] = useState(SMTP_PRESETS[0].clientFrom);
  const [smtpClientFromName, setSmtpClientFromName] = useState(SMTP_PRESETS[0].clientFromName);
  const [smtpTo, setSmtpTo] = useState(portal?.user.email || 'mira@acme-sme.io');
  const [smtpSubject, setSmtpSubject] = useState(SMTP_PRESETS[0].subject);
  const [smtpBody, setSmtpBody] = useState(SMTP_PRESETS[0].body);
  const [queueOnly, setQueueOnly] = useState(false);
  const [submittingSmtp, setSubmittingSmtp] = useState(false);
  const [lastSmtpResult, setLastSmtpResult] = useState<SmtpQueueItem | null>(null);

  // Activity sub-tab
  const [activityTab, setActivityTab] = useState<'logs' | 'queue'>('logs');

  useEffect(() => {
    if (!portal) return;
    setSmtpTo((prev) => prev || portal.user.email);
    setSmtpUsernameInput(portal.smtpInbound.username || '');
  }, [portal]);

  if (!portal) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        {t.common.loading}
      </div>
    );
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://notify.example.com';
  const sendKeyDisplay = freshSendKey ? freshSendKey.secret : portal.user.sendKeyMasked;
  const sendKeyUrl = `${origin}/send/${sendKeyDisplay}`;
  const webhookTokenDisplay = freshWebhookToken
    ? freshWebhookToken.secret
    : portal.webhookInbound?.tokenMasked || portal.user.webhookTokenMasked || 'ntf_whk_••••';
  const webhookUrl = `${origin}/webhook/${webhookTokenDisplay}`;

  const pushExpiryMeta = getExpiryMeta(portal.user.sendKeyExpiresAt, isEn);
  const webhookExpiryMeta = getExpiryMeta(portal.webhookInbound?.tokenExpiresAt, isEn);
  const smtpExpiryMeta = getExpiryMeta(portal.smtpInbound.passwordExpiresAt, isEn);
  const apiExpiryMeta = getExpiryMeta(portal.user.apiKeyExpiresAt, isEn);

  const stats = portal.personalStats || {
    sentToday: 0,
    sentTotal: portal.recentLogs.length,
    successRate: 100,
    configuredChannelsCount: portal.allowedChannels.length,
    enabledChannelsCount: portal.allowedChannels.filter((c) => c.enabled).length,
    activeRoutingRulesCount: (portal.routingRules || []).filter((r) => r.enabled).length,
    totalRoutingRulesCount: (portal.routingRules || []).length,
    webPushDeviceCount: portal.webPush.subscriptions.length,
  };

  const copyValue = (value: string, label: string) => {
    navigator.clipboard?.writeText(value);
    onNotify('info', `${label} ${t.common.copied}`);
  };

  const handleRotateWebhookToken = async () => {
    setRotatingKey('webhook');
    try {
      const res = await apiRequest<{ webhookToken: string; expiresAt: string | null }>(
        '/api/me/rotate-webhook',
        {
          method: 'POST',
          body: { expiresInDays: webhookExpiryDays === 0 ? null : webhookExpiryDays },
        }
      );
      setFreshWebhookToken({ secret: res.webhookToken, expiresAt: res.expiresAt });
      onNotify(
        'warning',
        isEn
          ? 'New Webhook Token generated (shown once)'
          : '新 Webhook Token 已生成（仅本次显示，请及时复制保存）'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to rotate Webhook Token');
    } finally {
      setRotatingKey(null);
    }
  };

  const handleSaveWebhookSecret = async (clear = false) => {
    setSavingWebhookSecret(true);
    try {
      await apiRequest('/api/me/webhook-secret', {
        method: 'PUT',
        body: { secret: clear ? '' : webhookSecretInput.trim() },
      });
      setWebhookSecretInput('');
      onNotify(
        'success',
        clear
          ? isEn
            ? 'Webhook secret cleared'
            : '已清除 Webhook 签名密钥'
          : isEn
            ? 'Webhook secret updated'
            : 'Webhook 签名密钥已保存'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to update Webhook secret');
    } finally {
      setSavingWebhookSecret(false);
    }
  };

  const applyWebhookPreset = (preset: 'generic' | 'grafana' | 'uptime_kuma') => {
    setWebhookPreset(preset);
    if (preset === 'grafana') {
      setWebhookPayloadJson(
        JSON.stringify(
          {
            orgId: 1,
            status: 'firing',
            title: '[FIRING:1] High CPU on prod-node-01',
            message: 'CPU utilization stayed above 92% for 5 minutes.',
            commonLabels: { alertname: 'HighCPU', severity: 'critical' },
            alerts: [
              {
                status: 'firing',
                labels: { alertname: 'HighCPU', severity: 'critical' },
                annotations: { summary: 'CPU > 92% on prod-node-01' },
              },
            ],
          },
          null,
          2
        )
      );
    } else if (preset === 'uptime_kuma') {
      setWebhookPayloadJson(
        JSON.stringify(
          {
            heartbeat: { status: 0, msg: '502 Bad Gateway', ping: 0 },
            monitor: { name: 'Production API', url: 'https://api.example.com/health' },
            msg: '[Production API] [Down] 502 Bad Gateway',
          },
          null,
          2
        )
      );
    } else {
      setWebhookPayloadJson(
        JSON.stringify(
          {
            title: 'Webhook 接入测试告警',
            content: '来自第三方监控系统的 Webhook 测试消息，验证路由规则与多渠道投递。',
            priority: 'high',
            source: 'grafana',
          },
          null,
          2
        )
      );
    }
  };

  const handleSendWebhookTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingWebhookTest(true);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(webhookPayloadJson);
      } catch {
        throw new Error(isEn ? 'Invalid JSON payload' : '请输入有效的 JSON 测试载荷');
      }
      const res = await apiRequest<{
        ok: boolean;
        logs: DeliveryLog[];
        detectedFormat?: string;
        matchedRuleNames?: string[];
        usedDefaultFallback?: boolean;
      }>('/api/me/webhook/test', {
        method: 'POST',
        body: { payload: parsed },
      });
      setWebhookTrace(JSON.stringify(res, null, 2));
      onNotify(
        'success',
        isEn
          ? `Webhook test (${res.detectedFormat || 'generic'}) delivered to ${res.logs.length} channel(s)`
          : `Webhook 测试（${res.detectedFormat || 'generic'}）已投递至 ${res.logs.length} 个渠道`,
        res.matchedRuleNames?.length
          ? `${isEn ? 'Matched rule' : '命中规则'}: ${res.matchedRuleNames.join(', ')}`
          : isEn
            ? 'Unmatched → default all enabled channels'
            : '未命中规则 → 默认全渠道投递'
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Webhook test failed';
      setWebhookTrace(JSON.stringify({ ok: false, error: msg }, null, 2));
      onNotify('error', msg);
      await onRefresh();
    } finally {
      setSendingWebhookTest(false);
    }
  };

  const handleRotateSendKey = async () => {
    setRotatingKey('push');
    try {
      const res = await apiRequest<{ sendKey: string; expiresAt: string | null }>('/api/me/rotate-sendkey', {
        method: 'POST',
        body: { expiresInDays: pushExpiryDays },
      });
      setFreshSendKey({ secret: res.sendKey, expiresAt: res.expiresAt });
      onNotify(
        'warning',
        isEn ? 'New Push Key generated (shown once)' : '新 Push Key 已生成（仅本次显示，旧链接立即失效）'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to rotate Push Key');
    } finally {
      setRotatingKey(null);
    }
  };

  const handleSaveSmtpUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    setSmtpUserError(null);
    setSavingSmtpUser(true);
    try {
      const res = await apiRequest<{ smtpUsername?: string; user?: { smtpUsername?: string } }>(
        '/api/me/smtp-credentials',
        {
          method: 'PUT',
          body: { smtpUsername: smtpUsernameInput.trim() },
        }
      );
      const savedUsername = res.smtpUsername || res.user?.smtpUsername || smtpUsernameInput.trim();
      setSmtpUsernameInput(savedUsername);
      onNotify(
        'success',
        isEn ? 'SMTP Username updated' : 'SMTP Username 已更新',
        savedUsername
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to update SMTP Username';
      setSmtpUserError(msg);
      onNotify('error', msg);
    } finally {
      setSavingSmtpUser(false);
    }
  };

  const handleRotateSmtpPassword = async () => {
    setRotatingKey('smtp');
    try {
      const res = await apiRequest<{ smtpPassword: string; expiresAt: string | null }>(
        '/api/me/smtp-credentials/rotate-password',
        {
          method: 'POST',
          body: { expiresInDays: smtpExpiryDays },
        }
      );
      setFreshSmtpPassword({ secret: res.smtpPassword, expiresAt: res.expiresAt });
      onNotify(
        'warning',
        isEn
          ? 'New SMTP App Password generated (shown once)'
          : '独立 SMTP 专用密码已生成（仅本次显示，旧密码立即失效）'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to rotate SMTP password');
    } finally {
      setRotatingKey(null);
    }
  };

  const handleRotateApiKey = async () => {
    setRotatingKey('api');
    try {
      const res = await apiRequest<{ apiKey: string; expiresAt: string | null }>('/api/me/rotate-apikey', {
        method: 'POST',
        body: { expiresInDays: apiExpiryDays },
      });
      setFreshApiKey({ secret: res.apiKey, expiresAt: res.expiresAt });
      onNotify(
        'warning',
        isEn ? 'New API Key generated (shown once)' : '新 API Key 已生成（仅本次显示，请及时更新客户端）'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to rotate API Key');
    } finally {
      setRotatingKey(null);
    }
  };

  const handleSendKeyTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skTitle.trim()) return;
    setSendingSk(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        logs: DeliveryLog[];
        matchedRuleNames?: string[];
        usedDefaultFallback?: boolean;
        error?: string;
      }>('/api/me/sendkey/test', {
        method: 'POST',
        body: {
          title: skTitle.trim(),
          content: skDesp.trim() || skTitle.trim(),
          priority: skPriority,
          sourceTag: skSourceTag.trim() || undefined,
          simulateSource: 'sendkey',
        },
      });
      setSkTrace(JSON.stringify(res, null, 2));
      onNotify(
        'success',
        isEn ? `Test push delivered to ${res.logs.length} channel(s)` : `测试推送已投递至 ${res.logs.length} 个渠道`,
        res.matchedRuleNames?.length
          ? `${isEn ? 'Matched rule' : '命中规则'}: ${res.matchedRuleNames.join(', ')}`
          : isEn
            ? 'Source recorded as TEST · Default all-channel delivery'
            : '来源已统一记录为 TEST · 未命中规则默认全渠道投递'
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Push test failed';
      const detailPayload =
        err instanceof ApiError && err.payload && typeof err.payload === 'object'
          ? err.payload
          : { ok: false, error: msg };
      setSkTrace(JSON.stringify(detailPayload, null, 2));
      onNotify('error', msg);
      await onRefresh();
    } finally {
      setSendingSk(false);
    }
  };

  const handleSubmitInboundSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!smtpClientFrom.trim() || !smtpTo.trim() || !smtpSubject.trim()) return;
    setSubmittingSmtp(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        queueItem: SmtpQueueItem;
        error?: string;
      }>('/api/v1/smtp-inbound/submit', {
        method: 'POST',
        body: {
          clientApp: smtpClientApp.trim(),
          clientFrom: smtpClientFrom.trim(),
          clientFromName: smtpClientFromName.trim() || undefined,
          to: smtpTo.trim(),
          subject: smtpSubject.trim(),
          body: smtpBody.trim() || smtpSubject.trim(),
          processImmediately: !queueOnly,
        },
      });
      setLastSmtpResult(res.queueItem);
      onNotify(
        res.ok ? 'success' : 'warning',
        queueOnly
          ? isEn
            ? 'Email enqueued in SMTP Inbound Queue'
            : '邮件已进入 SMTP 入站待发队列'
          : isEn
            ? `Relayed via ${res.queueItem.relayUsed || 'SMTP Pool'}`
            : `已通过 ${res.queueItem.relayUsed || 'SMTP 中继池'} 投递完成`,
        res.queueItem.senderRewrite ? `From: ${res.queueItem.senderRewrite.headerFrom}` : undefined
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'SMTP submission failed');
    } finally {
      setSubmittingSmtp(false);
    }
  };

  const applySmtpPreset = (preset: (typeof SMTP_PRESETS)[number]) => {
    setSmtpClientApp(preset.clientApp);
    setSmtpClientFrom(preset.clientFrom);
    setSmtpClientFromName(preset.clientFromName);
    setSmtpSubject(preset.subject);
    setSmtpBody(preset.body);
  };

  const rewriteLabel =
    REWRITE_MODE_LABELS[portal.smtpInbound.senderRewriteMode]?.[isEn ? 'en' : 'zh'] ||
    portal.smtpInbound.senderRewriteMode;

  return (
    <div className="space-y-6">
      {/* Header & Account Meta */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {isEn ? 'My Push Portal' : '我的推送中心'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {isEn
              ? 'Manage Push Key, Inbound Webhook, Web Push, SMTP Gateway & REST/MCP credentials with AI integration prompts and custom routing rules.'
              : '集中管理 Push Key、Inbound Webhook、Web Push、SMTP 入站网关与 REST/MCP 凭据，支持 AI 一键对接提示词与多条件通知路由规则。'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-900 dark:text-slate-100">{portal.user.displayName}</span>
          <span aria-hidden="true">·</span>
          <span>{portal.group.name}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{portal.group.rateLimitPerMin}/min</span>
        </div>
      </div>

      {/* Personal KPI Strip (real-time personal metrics) */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              {isEn ? 'My Sends Today / Total' : '个人今日推送 / 累计推送'}
            </span>
            <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {stats.sentToday.toLocaleString()} / {stats.sentTotal.toLocaleString()}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              {isEn ? 'Success Rate' : '个人成功率'}:{' '}
              <strong className="font-mono text-emerald-700 tabular-nums dark:text-emerald-400">
                {stats.successRate}%
              </strong>
            </span>
            <span className="font-mono tabular-nums">
              {isEn ? 'Group' : '分组今日'} {portal.group.usedToday.toLocaleString()}/{portal.group.dailyQuota.toLocaleString()}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              {isEn ? 'Configured Notification Channels' : '已配置可用通知渠道'}
            </span>
            <span className="font-mono text-sm font-semibold text-blue-700 tabular-nums dark:text-blue-400">
              {stats.enabledChannelsCount} / {stats.configuredChannelsCount}
            </span>
          </div>
          <p className="mt-2 truncate text-[11px] text-slate-500 dark:text-slate-400">
            {isEn
              ? `Includes Web Push / PWA (${stats.webPushDeviceCount} device(s) bound)`
              : `含 Web Push / PWA（当前已绑定 ${stats.webPushDeviceCount} 台设备）`}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              {isEn ? 'Active Routing Rules' : '生效路由规则'}
            </span>
            <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {stats.activeRoutingRulesCount} / {stats.totalRoutingRulesCount}
            </span>
          </div>
          <p className="mt-2 truncate text-[11px] text-slate-500 dark:text-slate-400">
            {isEn
              ? 'Unmatched messages default to all enabled channels'
              : '未命中规则的消息默认向全部已启用渠道投递'}
          </p>
        </div>
      </section>

      {/* Main 2-Column Workspace */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left 7 cols: Ingestion Credentials & Interactive Tests */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'My Ingestion Endpoints & Credentials' : '我的接入方式与推送凭据'}
            </h2>
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(
                [
                  { id: 'sendkey', label: 'Push Key', icon: KeyRound },
                  { id: 'webhook', label: 'Webhook', icon: Webhook },
                  {
                    id: 'webpush',
                    label:
                      portal.webPush.subscriptions.length > 0
                        ? `Web Push · ${portal.webPush.subscriptions.length}`
                        : 'Web Push',
                    icon: Smartphone,
                  },
                  { id: 'smtp', label: isEn ? 'SMTP Gateway' : 'SMTP 入站', icon: Mail },
                  { id: 'api', label: 'REST / MCP', icon: Terminal },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCredTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                      credTab === tab.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {credTab === 'sendkey' && (
            <div className="mt-5 space-y-5">
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {isEn ? 'Personal Push Key Webhook URL (GET / POST)' : '专属 Push Key 推送链接（GET / POST 零 Header 调用）'}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{portal.user.sendKeyMasked}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`inline-flex items-center gap-1 ${pushExpiryMeta.toneClass}`}>
                        <Clock className="h-3 w-3" />
                        {pushExpiryMeta.text}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                  <label htmlFor="push-expiry-select" className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {isEn ? 'Validity:' : '新密钥有效期：'}
                  </label>
                  <select
                    id="push-expiry-select"
                    value={pushExpiryDays}
                    onChange={(e) => setPushExpiryDays(Number(e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {EXPIRY_OPTIONS.map((opt) => (
                      <option key={opt.days} value={opt.days}>
                        {isEn ? opt.en : opt.zh}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={rotatingKey === 'push'}
                    onClick={handleRotateSendKey}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {rotatingKey === 'push'
                      ? t.common.loading
                      : isEn
                        ? 'Generate / Rotate Push Key'
                        : '生成 / 重置 Push Key'}
                  </button>
                </div>

                {!freshSendKey && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isEn
                      ? 'Plaintext Push Key is only shown once when generated. Rotate above if you need a fresh key or updated validity.'
                      : '完整 Push Key 明文仅在创建或重置时显示一次；若未保存或需要修改有效期，请点击上方重新生成。'}
                  </p>
                )}
              </div>

              {freshSendKey && (
                <OneTimeSecretBanner
                  label="Push Key"
                  secret={freshSendKey.secret}
                  secondaryLabel={isEn ? 'Copy Full URL' : '复制完整推送链接'}
                  secondaryValue={`${origin}/send/${freshSendKey.secret}`}
                  expiresAt={freshSendKey.expiresAt}
                  isEn={isEn}
                  onCopy={copyValue}
                  onDismiss={() => setFreshSendKey(null)}
                />
              )}

              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600 overflow-x-auto dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                GET {sendKeyUrl}?title=告警标题&amp;content=详细内容
              </div>

              {/* 1-click Push Key test form */}
              <form onSubmit={handleSendKeyTest} className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isEn ? 'Send Live Test Push' : '在线发送快捷测试推送'}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="portal-sk-title" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      title
                    </label>
                    <input
                      id="portal-sk-title"
                      type="text"
                      value={skTitle}
                      onChange={(e) => setSkTitle(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="portal-sk-desp" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      content
                    </label>
                    <input
                      id="portal-sk-desp"
                      type="text"
                      value={skDesp}
                      onChange={(e) => setSkDesp(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="portal-sk-priority" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isEn ? 'Priority' : '优先级'}
                    </label>
                    <select
                      id="portal-sk-priority"
                      value={skPriority}
                      onChange={(e) => setSkPriority(e.target.value as 'low' | 'normal' | 'high' | 'critical')}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="low">low</option>
                      <option value="normal">normal</option>
                      <option value="high">high</option>
                      <option value="critical">critical</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="portal-sk-tag" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isEn ? 'Source Tag (optional, for testing rules)' : '来源标签（可选，用于验证路由规则）'}
                    </label>
                    <input
                      id="portal-sk-tag"
                      type="text"
                      value={skSourceTag}
                      onChange={(e) => setSkSourceTag(e.target.value)}
                      placeholder="grafana / billing / nas"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={sendingSk}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" />
                  {sendingSk ? t.common.loading : isEn ? 'Send Test Push' : '发送测试推送'}
                </button>
                {skTrace && (
                  <pre className="max-h-44 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                    {skTrace}
                  </pre>
                )}
              </form>

              <AiPromptCard method="sendkey" locale={locale} origin={origin} onNotify={onNotify} />
            </div>
          )}

          {credTab === 'webhook' && (
            <div className="mt-5 space-y-5">
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {isEn
                        ? 'Personal Inbound Webhook Endpoint (Grafana / Alertmanager / Uptime Kuma / GitHub / JSON)'
                        : '专属 Inbound Webhook 接入地址（原生兼容 Grafana / Alertmanager / Uptime Kuma / GitHub / 通用 JSON）'}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{webhookTokenDisplay}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`inline-flex items-center gap-1 ${webhookExpiryMeta.toneClass}`}>
                        <Clock className="h-3 w-3" />
                        {webhookExpiryMeta.text}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {portal.webhookInbound?.secretConfigured
                          ? isEn
                            ? 'Secret Enabled'
                            : '已启用密钥验签'
                          : isEn
                            ? 'No Secret (Token Only)'
                            : '未设签名密钥（仅 Token）'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                  <label htmlFor="webhook-expiry-select" className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {isEn ? 'Validity:' : '新 Token 有效期：'}
                  </label>
                  <select
                    id="webhook-expiry-select"
                    value={webhookExpiryDays}
                    onChange={(e) => setWebhookExpiryDays(Number(e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {EXPIRY_OPTIONS.map((opt) => (
                      <option key={opt.days} value={opt.days}>
                        {isEn ? opt.en : opt.zh}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={rotatingKey === 'webhook'}
                    onClick={handleRotateWebhookToken}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {rotatingKey === 'webhook'
                      ? t.common.loading
                      : isEn
                        ? 'Generate / Rotate Webhook Token'
                        : '生成 / 重置 Webhook Token'}
                  </button>
                </div>

                {/* Optional Webhook Secret */}
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                  <input
                    type="password"
                    value={webhookSecretInput}
                    onChange={(e) => setWebhookSecretInput(e.target.value)}
                    placeholder={
                      isEn
                        ? 'Optional X-Webhook-Secret / HMAC-SHA256 secret'
                        : '可选：设置签名密钥（X-Webhook-Secret 或 HMAC-SHA256）'
                    }
                    className="min-w-[200px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={savingWebhookSecret || !webhookSecretInput.trim()}
                    onClick={() => handleSaveWebhookSecret(false)}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {isEn ? 'Save Secret' : '保存密钥'}
                  </button>
                  {portal.webhookInbound?.secretConfigured && (
                    <button
                      type="button"
                      disabled={savingWebhookSecret}
                      onClick={() => handleSaveWebhookSecret(true)}
                      className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                    >
                      {isEn ? 'Clear' : '清除'}
                    </button>
                  )}
                </div>
              </div>

              {freshWebhookToken && (
                <OneTimeSecretBanner
                  label="Webhook Token"
                  secret={freshWebhookToken.secret}
                  secondaryLabel={isEn ? 'Copy Webhook URL' : '复制完整 Webhook URL'}
                  secondaryValue={`${origin}/webhook/${freshWebhookToken.secret}`}
                  expiresAt={freshWebhookToken.expiresAt}
                  isEn={isEn}
                  onCopy={copyValue}
                  onDismiss={() => setFreshWebhookToken(null)}
                />
              )}

              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600 overflow-x-auto dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                POST {webhookUrl}
              </div>

              {/* Webhook Live Payload Tester */}
              <form onSubmit={handleSendWebhookTest} className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {isEn ? 'Simulate Inbound Webhook Event' : '在线模拟 Webhook 回调测试'}
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                    {(
                      [
                        { id: 'generic', label: isEn ? 'Generic JSON' : '标准 JSON' },
                        { id: 'grafana', label: 'Grafana' },
                        { id: 'uptime_kuma', label: 'Uptime Kuma' },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyWebhookPreset(p.id)}
                        className={`rounded px-2 py-1 text-[11px] font-medium ${
                          webhookPreset === p.id
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                            : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={webhookPayloadJson}
                  onChange={(e) => setWebhookPayloadJson(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white p-3 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={sendingWebhookTest}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" />
                  {sendingWebhookTest ? t.common.loading : isEn ? 'Send Webhook Test' : '发送 Webhook 测试'}
                </button>
                {webhookTrace && (
                  <pre className="max-h-44 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                    {webhookTrace}
                  </pre>
                )}
              </form>

              <AiPromptCard method="webhook" locale={locale} origin={origin} onNotify={onNotify} />
            </div>
          )}

          {credTab === 'webpush' && (
            <div className="space-y-4">
              <WebPushPanel
                locale={locale}
                vapidPublicKey={portal.webPush.vapidPublicKey}
                subscriptions={portal.webPush.subscriptions}
                onRefresh={onRefresh}
                onNotify={onNotify}
              />
              <AiPromptCard method="webpush" locale={locale} origin={origin} onNotify={onNotify} />
            </div>
          )}

          {credTab === 'smtp' && (
            <div className="mt-5 space-y-5">
              {/* SMTP Server & Ports */}
              <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-950/60">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">SMTP Server Host</div>
                  <div className="mt-0.5 flex items-center justify-between gap-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    <span>{portal.smtpInbound.host}</span>
                    <button
                      type="button"
                      onClick={() => copyValue(portal.smtpInbound.host, 'SMTP Host')}
                      className="text-blue-600 hover:text-blue-700 dark:text-blue-400"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Ports (STARTTLS / SMTPS)</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {portal.smtpInbound.starttlsPort} (STARTTLS) · {portal.smtpInbound.smtpsPort} (SMTPS)
                  </div>
                </div>
                <div className="sm:col-span-2 border-t border-slate-200 pt-2.5 text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {isEn ? 'Active Multi-Pool Sender Rewrite Policy: ' : '当前多池发件邮箱（From:）处理策略：'}
                  </span>
                  {rewriteLabel}
                </div>
              </div>

              {/* Customizable SMTP Username */}
              <form
                onSubmit={handleSaveSmtpUsername}
                className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="smtp-custom-username" className="font-semibold text-slate-900 dark:text-slate-100">
                    {isEn ? 'SMTP Username (Customizable)' : 'SMTP Username（支持自定义）'}
                  </label>
                  <button
                    type="button"
                    onClick={() => copyValue(smtpUsernameInput || portal.smtpInbound.username, 'SMTP Username')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
                  >
                    <Copy className="h-3 w-3" />
                    {t.common.copy}
                  </button>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {isEn
                    ? `Auto-generated by default as "${portal.user.username}@${portal.smtpInbound.host}". You may customize it to any unique alias or email format (3–120 chars).`
                    : `默认由系统按「账号名@入站主机」（即 ${portal.user.username}@${portal.smtpInbound.host}）自动生成，您可以随时自定义为任意唯一用户名或邮箱格式（3–120 位）。`}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="smtp-custom-username"
                    type="text"
                    value={smtpUsernameInput}
                    onChange={(e) => setSmtpUsernameInput(e.target.value)}
                    placeholder={`${portal.user.username}@${portal.smtpInbound.host}`}
                    className="min-w-[220px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={savingSmtpUser || smtpUsernameInput.trim() === portal.smtpInbound.username}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingSmtpUser ? t.common.loading : isEn ? 'Save Username' : '保存用户名'}
                  </button>
                </div>
                {smtpUserError && (
                  <p role="alert" className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {smtpUserError}
                  </p>
                )}
              </form>

              {/* Dedicated SMTP App Password (Strictly Separated from API Key & Push Key) */}
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {isEn
                        ? 'Dedicated SMTP App Password (Isolated from API Key)'
                        : '独立 SMTP 专用密码（与 API Key / Push Key 完全隔离）'}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span data-testid="smtp-password-masked" className="font-mono">
                        {portal.smtpInbound.passwordConfigured
                          ? portal.smtpInbound.passwordMasked
                          : isEn
                            ? 'Not configured'
                            : '尚未生成'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span data-testid="smtp-password-expiry" className={`inline-flex items-center gap-1 ${smtpExpiryMeta.toneClass}`}>
                        <Clock className="h-3 w-3" />
                        {smtpExpiryMeta.text}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                  <label htmlFor="smtp-expiry-select" className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {isEn ? 'Validity:' : '密码有效期：'}
                  </label>
                  <select
                    id="smtp-expiry-select"
                    value={smtpExpiryDays}
                    onChange={(e) => setSmtpExpiryDays(Number(e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {EXPIRY_OPTIONS.map((opt) => (
                      <option key={opt.days} value={opt.days}>
                        {isEn ? opt.en : opt.zh}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid="rotate-smtp-password-btn"
                    disabled={rotatingKey === 'smtp'}
                    onClick={handleRotateSmtpPassword}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-700"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {rotatingKey === 'smtp'
                      ? t.common.loading
                      : isEn
                        ? 'Generate / Reset SMTP Password'
                        : '生成 / 重置 SMTP 专用密码'}
                  </button>
                </div>

                {!freshSmtpPassword && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isEn
                      ? 'SMTP authentication only accepts this dedicated password (never API Key or Push Key). Plaintext is shown once on creation.'
                      : 'SMTP 入站鉴权仅校验此专用密码（不接受 API Key 或 Push Key）。明文仅在生成时显示一次，刷新后仅展示脱敏前缀与到期时间。'}
                  </p>
                )}
              </div>

              {freshSmtpPassword && (
                <OneTimeSecretBanner
                  label={isEn ? 'SMTP App Password' : 'SMTP 专用密码'}
                  secret={freshSmtpPassword.secret}
                  expiresAt={freshSmtpPassword.expiresAt}
                  isEn={isEn}
                  onCopy={copyValue}
                  onDismiss={() => setFreshSmtpPassword(null)}
                />
              )}

              {/* Interactive SMTP Client Submission Simulator */}
              <form onSubmit={handleSubmitInboundSmtp} className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {isEn ? 'Simulate Third-Party SMTP Client Submission' : '模拟第三方 SMTP 客户端发信入队'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SMTP_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applySmtpPreset(p)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {isEn ? p.labelEn : p.labelZh}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="smtp-in-from" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isEn ? 'Client From Address' : '客户端原始发件邮箱 (From:)'}
                    </label>
                    <input
                      id="smtp-in-from"
                      type="email"
                      value={smtpClientFrom}
                      onChange={(e) => setSmtpClientFrom(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="smtp-in-to" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isEn ? 'Recipient (To:)' : '目标收件人 (To:)'}
                    </label>
                    <input
                      id="smtp-in-to"
                      type="email"
                      value={smtpTo}
                      onChange={(e) => setSmtpTo(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="smtp-in-subj" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {isEn ? 'Subject' : '邮件主题 (Subject)'}
                  </label>
                  <input
                    id="smtp-in-subj"
                    type="text"
                    value={smtpSubject}
                    onChange={(e) => setSmtpSubject(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={queueOnly}
                      onChange={(e) => setQueueOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    {isEn ? 'Hold in queue only (do not dispatch immediately)' : '仅入队暂存（稍后由队列统一投递）'}
                  </label>
                  <button
                    type="submit"
                    disabled={submittingSmtp}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    {submittingSmtp ? t.common.loading : isEn ? 'Submit to SMTP Queue' : '提交至 SMTP 入站队列'}
                  </button>
                </div>

                {lastSmtpResult && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/70">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-slate-900 dark:text-slate-100">
                      <span>
                        Queue ID: <span className="font-mono">{lastSmtpResult.id}</span> ·{' '}
                        <span className="uppercase">{lastSmtpResult.status}</span>
                      </span>
                      {lastSmtpResult.relayUsed && (
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {lastSmtpResult.relayUsed}
                        </span>
                      )}
                    </div>
                    {lastSmtpResult.senderRewrite && (
                      <dl className="mt-2 space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        <div>
                          Client From: <span className="text-slate-800 dark:text-slate-200">{lastSmtpResult.senderRewrite.clientFrom}</span>
                        </div>
                        <div>
                          Envelope-From: <span className="text-blue-700 dark:text-blue-400">{lastSmtpResult.senderRewrite.envelopeFrom}</span>
                        </div>
                        <div>
                          Header From: <span className="text-blue-700 dark:text-blue-400">{lastSmtpResult.senderRewrite.headerFrom}</span>
                        </div>
                        {lastSmtpResult.senderRewrite.replyTo && (
                          <div>
                            Reply-To: <span className="text-emerald-700 dark:text-emerald-400">{lastSmtpResult.senderRewrite.replyTo}</span>
                          </div>
                        )}
                      </dl>
                    )}
                  </div>
                )}
              </form>

              <AiPromptCard
                method="smtp_inbound"
                locale={locale}
                origin={origin}
                smtpHost={portal.smtpInbound.host}
                smtpPort={portal.smtpInbound.starttlsPort}
                smtpUser={portal.smtpInbound.username}
                onNotify={onNotify}
              />
            </div>
          )}

          {credTab === 'api' && (
            <div className="mt-5 space-y-4">
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/50">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {isEn ? 'Personal REST & MCP API Key (X-API-Key)' : '个人 REST API & MCP 密钥 (X-API-Key)'}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-mono">{portal.user.apiKeyMasked}</span>
                    <span aria-hidden="true">·</span>
                    <span className={`inline-flex items-center gap-1 ${apiExpiryMeta.toneClass}`}>
                      <Clock className="h-3 w-3" />
                      {apiExpiryMeta.text}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                  <label htmlFor="api-expiry-select" className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {isEn ? 'Validity:' : '新密钥有效期：'}
                  </label>
                  <select
                    id="api-expiry-select"
                    value={apiExpiryDays}
                    onChange={(e) => setApiExpiryDays(Number(e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {EXPIRY_OPTIONS.map((opt) => (
                      <option key={opt.days} value={opt.days}>
                        {isEn ? opt.en : opt.zh}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={rotatingKey === 'api'}
                    onClick={handleRotateApiKey}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-700"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {rotatingKey === 'api'
                      ? t.common.loading
                      : isEn
                        ? 'Generate / Rotate API Key'
                        : '生成 / 轮换 API Key'}
                  </button>
                </div>

                {!freshApiKey && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isEn
                      ? 'API Key plaintext is only displayed once when generated and cannot be used for SMTP login.'
                      : 'API Key 明文仅在创建或轮换时显示一次，仅用于 REST / MCP 接口鉴权（不可用于 SMTP 认证）。'}
                  </p>
                )}
              </div>

              {freshApiKey && (
                <OneTimeSecretBanner
                  label="REST / MCP API Key"
                  secret={freshApiKey.secret}
                  expiresAt={freshApiKey.expiresAt}
                  isEn={isEn}
                  onCopy={copyValue}
                  onDismiss={() => setFreshApiKey(null)}
                />
              )}

              <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100 dark:border-slate-800">
{`curl -X POST "${origin}/api/v1/notify" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${freshApiKey?.secret || 'ntf_api_your_key'}" \\
  -d '{"title":"任务完成","content":"数据同步已完成，耗时 12s"}'`}
              </pre>

              <AiPromptCard method="rest" locale={locale} origin={origin} onNotify={onNotify} />
              <AiPromptCard method="mcp" locale={locale} origin={origin} onNotify={onNotify} />
            </div>
          )}
        </section>

        {/* Right 5 cols: Multi-Rule Notification Routing Engine */}
        <RoutingRulesPanel
          locale={locale}
          allowedChannels={portal.allowedChannels}
          routingRules={portal.routingRules || []}
          webPushDeviceCount={portal.webPush.subscriptions.length}
          onJumpToWebPush={() => setCredTab('webpush')}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      </div>

      {/* Bottom: Personal Delivery History & SMTP Queue */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isEn ? 'My Recent Push & SMTP Queue Activity' : '我的最近投递记录与 SMTP 入站队列'}
          </h2>
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setActivityTab('logs')}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                activityTab === 'logs'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {isEn ? `Deliveries (${portal.recentLogs.length})` : `推送记录 (${portal.recentLogs.length})`}
            </button>
            <button
              type="button"
              onClick={() => setActivityTab('queue')}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                activityTab === 'queue'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {isEn ? `SMTP Queue (${portal.recentQueue.length})` : `SMTP 入站队列 (${portal.recentQueue.length})`}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {activityTab === 'logs' ? (
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-2.5 font-medium">{t.logs.colTime}</th>
                  <th className="px-3 py-2.5 font-medium">{t.logs.colSource}</th>
                  <th className="px-4 py-2.5 font-medium">{t.logs.colTitle}</th>
                  <th className="px-4 py-2.5 font-medium">{t.logs.colChannel}</th>
                  <th className="px-5 py-2.5 text-right font-medium">{t.logs.colStatus}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {portal.recentLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  portal.recentLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-2.5 font-mono text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400">
                        {new Date(log.createdAt).toLocaleString([], {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-3 py-2.5 font-mono uppercase text-slate-600 dark:text-slate-400">{log.source}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{log.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{log.recipient}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                        {getChannelLabel(log.channelUsed, locale)}
                        {log.smtpRelayUsed && (
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{log.smtpRelayUsed}</div>
                        )}
                      </td>
                      <td className="px-5 py-2.5 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            log.status === 'delivered'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {log.status === 'delivered' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          {log.status === 'delivered' ? t.common.delivered : t.common.failed}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-2.5 font-medium">Queue ID</th>
                  <th className="px-4 py-2.5 font-medium">{isEn ? 'Client & Subject' : '客户端与主题'}</th>
                  <th className="px-4 py-2.5 font-medium">{isEn ? 'Sender Rewrite' : '发件人重写结果'}</th>
                  <th className="px-4 py-2.5 font-medium">{isEn ? 'Relay Pool' : '投递池'}</th>
                  <th className="px-5 py-2.5 text-right font-medium">{t.logs.colStatus}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {portal.recentQueue.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  portal.recentQueue.map((q) => (
                    <tr key={q.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-2.5 font-mono text-slate-600 dark:text-slate-400">{q.id}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{q.subject}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {q.clientApp} · {q.clientFrom} → {q.to}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {q.senderRewrite ? (
                          <>
                            <div className="text-slate-800 dark:text-slate-200">{q.senderRewrite.headerFrom}</div>
                            {q.senderRewrite.replyTo && <div>Reply-To: {q.senderRewrite.replyTo}</div>}
                          </>
                        ) : (
                          <span>{isEn ? 'Pending dispatch' : '等待出队投递'}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">{q.relayUsed || '—'}</td>
                      <td className="px-5 py-2.5 text-right font-mono uppercase whitespace-nowrap">
                        <span
                          className={
                            q.status === 'delivered'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : q.status === 'queued' || q.status === 'retrying'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-rose-700 dark:text-rose-400'
                          }
                        >
                          {q.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
