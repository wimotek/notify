import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChannelType,
  Locale,
  RelayAlertPolicy,
  RelayIncidentAlert,
  SenderRewriteMode,
  SmtpInboundConfig,
  SmtpQueueItem,
  SmtpRelay,
  SmtpRoutingStrategy,
  ToastType,
} from '../types/notify';
import { getChannelLabel, getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';
import { formatUtcAndBeijingSchedule, resolveSenderRewrite } from '../lib/smtpEngine';

interface SmtpPoolViewProps {
  locale: Locale;
  strategy: SmtpRoutingStrategy;
  relays: SmtpRelay[];
  inboundConfig: SmtpInboundConfig | null;
  alertPolicy: RelayAlertPolicy | null;
  alerts: RelayIncidentAlert[];
  queue: SmtpQueueItem[];
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const PROVIDER_PRESETS = {
  brevo: {
    host: 'smtp-relay.brevo.com',
    port: 587,
    tlsMode: 'starttls' as const,
    dailyResetHourUtc: 0,
    dailyResetMinuteUtc: 0,
    monthlyResetDay: 1,
  },
  mailersend: {
    host: 'smtp.mailersend.net',
    port: 587,
    tlsMode: 'starttls' as const,
    dailyResetHourUtc: 0,
    dailyResetMinuteUtc: 0,
    monthlyResetDay: 1,
  },
  resend: {
    host: 'smtp.resend.com',
    port: 465,
    tlsMode: 'smtps' as const,
    dailyResetHourUtc: 0,
    dailyResetMinuteUtc: 0,
    monthlyResetDay: 1,
  },
  ses: {
    host: 'email-smtp.ap-northeast-1.amazonaws.com',
    port: 587,
    tlsMode: 'starttls' as const,
    dailyResetHourUtc: 0,
    dailyResetMinuteUtc: 0,
    monthlyResetDay: 1,
  },
  custom: {
    host: 'smtp.example.com',
    port: 587,
    tlsMode: 'starttls' as const,
    dailyResetHourUtc: 0,
    dailyResetMinuteUtc: 0,
    monthlyResetDay: 1,
  },
};

const NON_SMTP_ALERT_CHANNELS: ChannelType[] = [
  'wecom',
  'dingtalk',
  'feishu',
  'telegram',
  'webhook',
  'slack',
  'bark',
];

function formatUtcTimestampShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

function formatBeijingTimestampShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const bj = new Date(d.getTime() + 8 * 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${bj.getUTCFullYear()}-${pad(bj.getUTCMonth() + 1)}-${pad(bj.getUTCDate())} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())} UTC+8`;
}

export function SmtpPoolView({
  locale,
  strategy,
  relays,
  inboundConfig,
  alertPolicy,
  alerts,
  queue,
  onRefresh,
  onNotify,
}: SmtpPoolViewProps) {
  const t = getDict(locale);
  const isEn = locale === 'en-US';
  const [subTab, setSubTab] = useState<'relays' | 'inbound_queue' | 'alerts'>('relays');

  // Add Relay modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [provider, setProvider] = useState<'brevo' | 'mailersend' | 'resend' | 'ses' | 'custom'>('resend');
  const [name, setName] = useState('');
  const [host, setHost] = useState(PROVIDER_PRESETS.resend.host);
  const [port, setPort] = useState(String(PROVIDER_PRESETS.resend.port));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromAddress, setFromAddress] = useState('no-reply@acme-sme.io');
  const [verifiedDomainsInput, setVerifiedDomainsInput] = useState('acme-sme.io');
  const [priority, setPriority] = useState('4');
  const [weight, setWeight] = useState('2');
  const [dailyLimit, setDailyLimit] = useState('0');
  const [monthlyLimit, setMonthlyLimit] = useState('0');
  const [dailyResetHourUtc, setDailyResetHourUtc] = useState('0');
  const [dailyResetMinuteUtc, setDailyResetMinuteUtc] = useState('0');
  const [monthlyResetDay, setMonthlyResetDay] = useState('1');
  const [maxRetries, setMaxRetries] = useState('2');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Edit relay & quota modal state
  const [editingRelay, setEditingRelay] = useState<SmtpRelay | null>(null);
  const [editName, setEditName] = useState('');
  const [editFromAddress, setEditFromAddress] = useState('');
  const [editVerifiedDomains, setEditVerifiedDomains] = useState('');
  const [editPriority, setEditPriority] = useState('1');
  const [editWeight, setEditWeight] = useState('1');
  const [editDailyLimit, setEditDailyLimit] = useState('0');
  const [editMonthlyLimit, setEditMonthlyLimit] = useState('0');
  const [editHourUtc, setEditHourUtc] = useState('0');
  const [editMinuteUtc, setEditMinuteUtc] = useState('0');
  const [editMonthlyDay, setEditMonthlyDay] = useState('1');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Inbound Gateway & Sender Rewrite state
  const [inEnabled, setInEnabled] = useState(true);
  const [inHost, setInHost] = useState('smtp.notify.local');
  const [inStarttlsPort, setInStarttlsPort] = useState('587');
  const [inSmtpsPort, setInSmtpsPort] = useState('465');
  const [inRewriteMode, setInRewriteMode] = useState<SenderRewriteMode>('force_relay_sender_preserve_reply_to');
  const [inMaxRetries, setInMaxRetries] = useState('3');
  const [savingInbound, setSavingInbound] = useState(false);

  // Live Sender Rewrite rule preview inputs
  const [previewClientFrom, setPreviewClientFrom] = useState('zabbix@internal.local');
  const [previewClientFromName, setPreviewClientFromName] = useState('Zabbix Server');
  const [drainingQueue, setDrainingQueue] = useState(false);

  // Admin Incident Alert Policy state
  const [alEnabled, setAlEnabled] = useState(true);
  const [alChannels, setAlChannels] = useState<ChannelType[]>(['wecom', 'dingtalk']);
  const [alRecipients, setAlRecipients] = useState('ops-oncall@acme-sme.io');
  const [alWarnPct, setAlWarnPct] = useState('80');
  const [alOnExhausted, setAlOnExhausted] = useState(true);
  const [alOnFailure, setAlOnFailure] = useState(true);
  const [alOnAllDown, setAlOnAllDown] = useState(true);
  const [alCooldown, setAlCooldown] = useState('30');
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [sendingTestAlert, setSendingTestAlert] = useState(false);

  useEffect(() => {
    if (inboundConfig) {
      setInEnabled(inboundConfig.enabled);
      setInHost(inboundConfig.listenHost);
      setInStarttlsPort(String(inboundConfig.starttlsPort));
      setInSmtpsPort(String(inboundConfig.smtpsPort));
      setInRewriteMode(inboundConfig.senderRewriteMode);
      setInMaxRetries(String(inboundConfig.maxQueueRetries));
    }
  }, [inboundConfig]);

  useEffect(() => {
    if (alertPolicy) {
      setAlEnabled(alertPolicy.enabled);
      setAlChannels(alertPolicy.alertChannels);
      setAlRecipients(alertPolicy.adminRecipients);
      setAlWarnPct(String(alertPolicy.quotaWarningPercent));
      setAlOnExhausted(alertPolicy.onQuotaExhausted);
      setAlOnFailure(alertPolicy.onRelayFailure);
      setAlOnAllDown(alertPolicy.onAllRelaysDown);
      setAlCooldown(String(alertPolicy.cooldownMinutes));
    }
  }, [alertPolicy]);

  const applyPreset = (p: keyof typeof PROVIDER_PRESETS) => {
    setProvider(p);
    const preset = PROVIDER_PRESETS[p];
    setHost(preset.host);
    setPort(String(preset.port));
    setDailyResetHourUtc(String(preset.dailyResetHourUtc));
    setDailyResetMinuteUtc(String(preset.dailyResetMinuteUtc));
    setMonthlyResetDay(String(preset.monthlyResetDay));
  };

  const openScheduleEditor = (relay: SmtpRelay) => {
    setEditingRelay(relay);
    setEditName(relay.name);
    setEditFromAddress(relay.fromAddress);
    setEditVerifiedDomains((relay.verifiedDomains || []).join(', '));
    setEditPriority(String(relay.priority));
    setEditWeight(String(relay.weight));
    setEditDailyLimit(String(relay.dailyLimit));
    setEditMonthlyLimit(String(relay.monthlyLimit));
    setEditHourUtc(String(relay.dailyResetHourUtc ?? 0));
    setEditMinuteUtc(String(relay.dailyResetMinuteUtc ?? 0));
    setEditMonthlyDay(String(relay.monthlyResetDay ?? 1));
    setEditError(null);
  };

  const handleStrategyChange = async (next: SmtpRoutingStrategy) => {
    try {
      await apiRequest('/api/smtp/strategy', { method: 'PUT', body: { strategy: next } });
      onNotify('success', `SMTP strategy switched to ${next}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update strategy');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !host.trim() || !fromAddress.trim()) {
      setFormError('Relay name, SMTP host, and sender address are required');
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await apiRequest('/api/smtp', {
        method: 'POST',
        body: {
          name: name.trim(),
          provider,
          host: host.trim(),
          port: Number(port) || 587,
          username: username.trim(),
          password,
          fromAddress: fromAddress.trim(),
          verifiedDomains: verifiedDomainsInput
            .split(',')
            .map((d) => d.trim())
            .filter(Boolean),
          tlsMode: PROVIDER_PRESETS[provider].tlsMode,
          priority: Number(priority) || 5,
          weight: Number(weight) || 1,
          dailyLimit: Number(dailyLimit) || 0,
          monthlyLimit: Number(monthlyLimit) || 0,
          dailyResetHourUtc: Number(dailyResetHourUtc) || 0,
          dailyResetMinuteUtc: Number(dailyResetMinuteUtc) || 0,
          monthlyResetDay: Number(monthlyResetDay) || 1,
          resetTimezone: 'UTC',
          maxRetries: Number(maxRetries) || 2,
          enabled: true,
        },
      });
      onNotify('success', `SMTP relay "${name.trim()}" added to pool`);
      setModalOpen(false);
      setName('');
      setPassword('');
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Failed to create SMTP relay');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRelay) return;
    if (!editName.trim() || !editFromAddress.trim()) {
      setEditError(isEn ? 'Relay name and sender address are required' : '节点名称和已认证发件邮箱不能为空');
      return;
    }
    const h = Number(editHourUtc);
    const m = Number(editMinuteUtc);
    const d = Number(editMonthlyDay);
    if (Number.isNaN(h) || h < 0 || h > 23 || Number.isNaN(m) || m < 0 || m > 59 || Number.isNaN(d) || d < 1 || d > 28) {
      setEditError('UTC hour must be 0–23, minute 0–59, and monthly reset day 1–28');
      return;
    }
    setEditError(null);
    setEditSaving(true);
    try {
      await apiRequest(`/api/smtp/${editingRelay.id}`, {
        method: 'PUT',
        body: {
          name: editName.trim(),
          fromAddress: editFromAddress.trim(),
          verifiedDomains: editVerifiedDomains
            .split(',')
            .map((dom) => dom.trim())
            .filter(Boolean),
          priority: Math.max(1, Number(editPriority) || 1),
          weight: Math.max(1, Number(editWeight) || 1),
          dailyLimit: Math.max(0, Number(editDailyLimit) || 0),
          monthlyLimit: Math.max(0, Number(editMonthlyLimit) || 0),
          dailyResetHourUtc: h,
          dailyResetMinuteUtc: m,
          monthlyResetDay: d,
        },
      });
      const preview = formatUtcAndBeijingSchedule(h, m);
      onNotify(
        'success',
        `${editName.trim()}: ${isEn ? 'relay settings & quota updated' : '节点配置与额度已更新'}`,
        `${preview.utc} (${preview.beijing}) · Day ${d}`
      );
      setEditingRelay(null);
      await onRefresh();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Failed to update relay');
    } finally {
      setEditSaving(false);
    }
  };

  const handleTest = async (relay: SmtpRelay) => {
    try {
      const res = await apiRequest<{ ok: boolean; detail: string }>(`/api/smtp/${relay.id}/test`, { method: 'POST' });
      onNotify(res.ok ? 'success' : 'error', relay.name, res.detail);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Test failed');
    }
  };

  const handleDelete = async (relay: SmtpRelay) => {
    try {
      await apiRequest(`/api/smtp/${relay.id}`, { method: 'DELETE' });
      onNotify('warning', `Removed SMTP relay "${relay.name}"`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleSaveInbound = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInbound(true);
    try {
      await apiRequest('/api/smtp/inbound-config', {
        method: 'PUT',
        body: {
          enabled: inEnabled,
          listenHost: inHost.trim(),
          starttlsPort: Number(inStarttlsPort) || 587,
          smtpsPort: Number(inSmtpsPort) || 465,
          senderRewriteMode: inRewriteMode,
          maxQueueRetries: Number(inMaxRetries) || 3,
        },
      });
      onNotify('success', isEn ? 'SMTP Inbound Gateway & Sender Rewrite policy saved' : 'SMTP 入站网关与发件人重写策略已保存');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to save inbound config');
    } finally {
      setSavingInbound(false);
    }
  };

  const handleDrainQueue = async () => {
    setDrainingQueue(true);
    try {
      const res = await apiRequest<{ processed: number; delivered: number; failed: number }>('/api/smtp/queue/drain', {
        method: 'POST',
      });
      onNotify(
        res.failed > 0 ? 'warning' : 'success',
        isEn
          ? `Drained ${res.processed} queued email(s): ${res.delivered} delivered, ${res.failed} failed`
          : `队列消费完成：处理 ${res.processed} 封（成功 ${res.delivered} · 失败 ${res.failed}）`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Drain failed');
    } finally {
      setDrainingQueue(false);
    }
  };

  const handleRetryQueueItem = async (id: string) => {
    try {
      const res = await apiRequest<{ ok: boolean; queueItem: SmtpQueueItem }>(`/api/smtp/queue/${id}/retry`, {
        method: 'POST',
      });
      onNotify(
        res.ok ? 'success' : 'warning',
        res.ok
          ? isEn
            ? `Queue item ${id} delivered via ${res.queueItem.relayUsed}`
            : `队列邮件 ${id} 已通过 ${res.queueItem.relayUsed} 投递成功`
          : res.queueItem.error || 'Retry failed'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Retry failed');
    }
  };

  const toggleAlertChannel = (ch: ChannelType) => {
    setAlChannels((prev) => (prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch]));
  };

  const handleSaveAlertPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAlerts(true);
    try {
      await apiRequest('/api/smtp/alert-policy', {
        method: 'PUT',
        body: {
          enabled: alEnabled,
          alertChannels: alChannels.length ? alChannels : ['wecom'],
          adminRecipients: alRecipients.trim(),
          quotaWarningPercent: Number(alWarnPct) || 80,
          onQuotaExhausted: alOnExhausted,
          onRelayFailure: alOnFailure,
          onAllRelaysDown: alOnAllDown,
          cooldownMinutes: Number(alCooldown) || 30,
        },
      });
      onNotify('success', isEn ? 'Admin incident alert policy saved' : '中继池异常与低额度告警策略已保存');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to save alert policy');
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleTriggerTestAlert = async () => {
    setSendingTestAlert(true);
    try {
      const res = await apiRequest<{ alert: RelayIncidentAlert }>('/api/smtp/alerts/test', { method: 'POST' });
      onNotify(
        'warning',
        isEn ? 'Test admin incident alert dispatched' : '已发送测试告警至管理员配置渠道',
        res.alert.notifiedChannels.join(' · ')
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Test alert failed');
    } finally {
      setSendingTestAlert(false);
    }
  };

  const handleAckAlert = async (id: string) => {
    try {
      await apiRequest(`/api/smtp/alerts/${id}/ack`, { method: 'POST' });
      onNotify('info', isEn ? 'Incident alert acknowledged' : '告警已确认归档');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Ack failed');
    }
  };

  const createSchedulePreview = formatUtcAndBeijingSchedule(Number(dailyResetHourUtc) || 0, Number(dailyResetMinuteUtc) || 0);
  const editSchedulePreview = formatUtcAndBeijingSchedule(Number(editHourUtc) || 0, Number(editMinuteUtc) || 0);
  const pendingQueueCount = queue.filter((q) => q.status === 'queued' || q.status === 'retrying').length;
  const unackAlertCount = alerts.filter((a) => !a.acknowledged).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {t.smtp.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.smtp.subtitle}</p>
        </div>
        {subTab === 'relays' && (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.smtp.addRelay}
          </button>
        )}
      </div>

      {/* Sub-tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => setSubTab('relays')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
            subTab === 'relays'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          {t.smtp.tabRelays} ({relays.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('inbound_queue')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
            subTab === 'inbound_queue'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          {t.smtp.tabInboundQueue}
          {pendingQueueCount > 0 ? ` · ${pendingQueueCount}` : ''}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('alerts')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
            subTab === 'alerts'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          {t.smtp.tabAlerts}
          {unackAlertCount > 0 ? ` · ${unackAlertCount}` : ''}
        </button>
      </div>

      {/* TAB 1: Relays & Routing Strategy */}
      {subTab === 'relays' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">{t.smtp.strategyLabel}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {(
                [
                  { id: 'failover', label: t.smtp.strategyFailover },
                  { id: 'weighted_round_robin', label: t.smtp.strategyWeighted },
                  { id: 'least_used', label: t.smtp.strategyLeast },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleStrategyChange(opt.id)}
                  className={`rounded-md border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    strategy === opt.id
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </section>

          <div className="space-y-4">
            {relays.map((relay) => {
              const dailyPct = relay.dailyLimit > 0 ? Math.min(100, Math.round((relay.usedToday / relay.dailyLimit) * 100)) : 0;
              const monthlyPct =
                relay.monthlyLimit > 0 ? Math.min(100, Math.round((relay.usedThisMonth / relay.monthlyLimit) * 100)) : 0;
              const isHealthy = relay.status === 'healthy';
              const sched = formatUtcAndBeijingSchedule(relay.dailyResetHourUtc ?? 0, relay.dailyResetMinuteUtc ?? 0);

              return (
                <article
                  key={relay.id}
                  className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{relay.name}</h2>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium ${
                            isHealthy
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : relay.status === 'degraded'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {isHealthy ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                          {isHealthy
                            ? t.common.healthy
                            : relay.status === 'degraded'
                              ? t.common.degraded
                              : relay.status === 'exhausted'
                                ? t.common.exhausted
                                : t.common.disabled}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          {relay.host}:{relay.port} ({relay.tlsMode.toUpperCase()})
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>From: {relay.fromAddress}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t.smtp.priority} {relay.priority}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t.smtp.weight} {relay.weight}
                        </span>
                      </div>
                      {relay.verifiedDomains && relay.verifiedDomains.length > 0 && (
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {isEn ? 'Verified SPF/DKIM Domains: ' : '已认证发信域名：'}
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            {relay.verifiedDomains.join(', ')}
                          </span>
                        </div>
                      )}
                      {relay.lastError && (
                        <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{relay.lastError}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTest(relay)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Send className="h-3 w-3" />
                        {t.common.test}
                      </button>
                      <button
                        type="button"
                        onClick={() => openScheduleEditor(relay)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <CalendarClock className="h-3 w-3" />
                        {t.smtp.editSchedule}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(relay)}
                        aria-label={`Delete ${relay.name}`}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Dual quota meters */}
                  <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 dark:border-slate-800">
                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400">{t.smtp.dailyUsage}</span>
                        <span className="font-mono text-slate-800 tabular-nums dark:text-slate-200">
                          {relay.usedToday.toLocaleString()} /{' '}
                          {relay.dailyLimit > 0 ? relay.dailyLimit.toLocaleString() : t.smtp.unlimited}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full ${dailyPct >= 90 ? 'bg-rose-600' : dailyPct >= 75 ? 'bg-amber-500' : 'bg-blue-600'}`}
                          style={{ width: `${relay.dailyLimit > 0 ? dailyPct : 8}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {t.smtp.autoResetLabel}: <span className="font-mono text-slate-700 dark:text-slate-300">{sched.utc}</span> ({sched.beijing})
                        </span>
                        <span className="font-mono tabular-nums">
                          {t.smtp.nextDailyReset}: {formatBeijingTimestampShort(relay.nextDailyResetAt)}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400">{t.smtp.monthlyUsage}</span>
                        <span className="font-mono text-slate-800 tabular-nums dark:text-slate-200">
                          {relay.usedThisMonth.toLocaleString()} /{' '}
                          {relay.monthlyLimit > 0 ? relay.monthlyLimit.toLocaleString() : t.smtp.unlimited}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full ${monthlyPct >= 90 ? 'bg-rose-600' : 'bg-slate-700 dark:bg-slate-300'}`}
                          style={{ width: `${relay.monthlyLimit > 0 ? monthlyPct : 8}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {t.smtp.monthlyResetDay}: <span className="font-mono text-slate-700 dark:text-slate-300">Day {relay.monthlyResetDay ?? 1}</span>
                        </span>
                        <span className="font-mono tabular-nums">
                          {t.smtp.nextMonthlyReset}: {formatUtcTimestampShort(relay.nextMonthlyResetAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Inbound SMTP Gateway, 3-Mode Sender Rewrite & Persistent Queue */}
      {subTab === 'inbound_queue' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Inbound Gateway & Sender Rewrite Policy Config */}
            <form
              onSubmit={handleSaveInbound}
              className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {isEn ? 'Inbound SMTP Gateway & Sender Rewrite Policy' : 'SMTP 入站接收网关与多池发件人重写策略'}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {isEn
                      ? 'Accept emails from third-party SMTP clients into a durable queue and align From headers for each relay pool.'
                      : '客户端配置此 SMTP 服务器发信后进入持久化队列，再按下方策略改写发件邮箱交由各投递池发送。'}
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={inEnabled}
                    onChange={(e) => setInEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  {t.common.enabled}
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-1">
                  <label htmlFor="in-host" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Listen Host
                  </label>
                  <input
                    id="in-host"
                    type="text"
                    value={inHost}
                    onChange={(e) => setInHost(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="in-587" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    STARTTLS Port
                  </label>
                  <input
                    id="in-587"
                    type="number"
                    value={inStarttlsPort}
                    onChange={(e) => setInStarttlsPort(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="in-465" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTPS Port
                  </label>
                  <input
                    id="in-465"
                    type="number"
                    value={inSmtpsPort}
                    onChange={(e) => setInSmtpsPort(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <fieldset className="space-y-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
                <legend className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {isEn ? 'Multi-Pool Sender (From:) Handling Mode' : '多投递池发件邮箱（From:）处理模式'}
                </legend>
                {(
                  [
                    {
                      id: 'force_relay_sender_preserve_reply_to' as const,
                      titleZh: '强制中继发件人 + 保留 Reply-To（推荐默认）',
                      titleEn: 'Force Relay Sender + Preserve Reply-To (Recommended)',
                      descZh:
                        '忽略客户端未经认证的 From，统一将 Envelope-From 和 Header From 改写为当前投递池已认证发件人（保障 SPF/DKIM/DMARC 100% 通过），同时保留客户端显示名并将原邮箱写入 Reply-To 与 X-Original-From。',
                      descEn:
                        'Rewrites Envelope-From & Header From to the selected relay’s verified sender (SPF/DKIM safe) while keeping client display name and putting original From into Reply-To & X-Original-From.',
                    },
                    {
                      id: 'domain_match_else_rewrite' as const,
                      titleZh: '域名匹配则保留，不匹配自动重写',
                      titleEn: 'Domain Match Passthrough, Else Rewrite',
                      descZh:
                        '若客户端 From 的域名位于当前投递池的「已认证发信域名」白名单中，则保留原始发件邮箱；否则自动回退为中继发件人并保留 Reply-To。',
                      descEn:
                        'Keeps client From when its domain is verified on the chosen relay; otherwise rewrites to relay sender with Reply-To preserved.',
                    },
                    {
                      id: 'passthrough_strict' as const,
                      titleZh: '严格透传客户端 From（仅限企业自建内网中继）',
                      titleEn: 'Strict Passthrough (Internal Relay Only)',
                      descZh:
                        '完全保留客户端设置的 From 地址。注意：若上游 Brevo/Resend 未认证该域名，上游可能直接返回 550 拒信。',
                      descEn:
                        'Preserves client From verbatim. Upstream relays (Brevo/Resend) may reject with 550 if domain is unverified.',
                    },
                  ] as const
                ).map((mode) => (
                  <label
                    key={mode.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs transition-colors ${
                      inRewriteMode === mode.id
                        ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/20'
                        : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="sender-rewrite-mode"
                      checked={inRewriteMode === mode.id}
                      onChange={() => setInRewriteMode(mode.id)}
                      className="mt-0.5 h-3.5 w-3.5 text-blue-600"
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {isEn ? mode.titleEn : mode.titleZh}
                      </div>
                      <p className="mt-0.5 leading-relaxed text-slate-600 dark:text-slate-400">
                        {isEn ? mode.descEn : mode.descZh}
                      </p>
                    </div>
                  </label>
                ))}
              </fieldset>

              <div className="flex items-center justify-between gap-3 pt-2">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <label htmlFor="in-retries">{isEn ? 'Max Queue Retries:' : '队列最大重试次数：'}</label>
                  <input
                    id="in-retries"
                    type="number"
                    min={0}
                    max={10}
                    value={inMaxRetries}
                    onChange={(e) => setInMaxRetries(e.target.value)}
                    className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingInbound}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingInbound ? t.common.loading : t.common.save}
                </button>
              </div>
            </form>

            {/* Live Multi-Pool Sender Rewrite Previewer */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {isEn ? 'Live Multi-Pool Sender Rewrite Preview' : '多投递池发件人重写实时预览'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {isEn
                  ? 'Preview how any client From address is rewritten across Brevo, MailerSend, and Resend under the selected policy.'
                  : '输入任意第三方客户端的原始发件人，实时查看路由至不同中继池时的 Envelope-From、Header From 与 Reply-To。'}
              </p>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="preview-from-email" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {isEn ? 'Client Original From' : '客户端原始 From 邮箱'}
                  </label>
                  <input
                    id="preview-from-email"
                    type="text"
                    value={previewClientFrom}
                    onChange={(e) => setPreviewClientFrom(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="preview-from-name" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {isEn ? 'Client Display Name' : '客户端发件人显示名'}
                  </label>
                  <input
                    id="preview-from-name"
                    type="text"
                    value={previewClientFromName}
                    onChange={(e) => setPreviewClientFromName(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {[
                  { from: 'zabbix@internal.local', name: 'Zabbix Server' },
                  { from: 'billing@acme-sme.io', name: 'Acme Billing' },
                  { from: 'shop@resend-notify.acme-sme.io', name: 'Store Order' },
                ].map((ex) => (
                  <button
                    key={ex.from}
                    type="button"
                    onClick={() => {
                      setPreviewClientFrom(ex.from);
                      setPreviewClientFromName(ex.name);
                    }}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {ex.from}
                  </button>
                ))}
              </div>

              <div className="mt-4 space-y-2.5">
                {relays.map((relay) => {
                  const preview = resolveSenderRewrite({
                    clientFrom: previewClientFrom.trim() || 'client@internal.local',
                    clientFromName: previewClientFromName.trim() || undefined,
                    relay,
                    poolMode: inRewriteMode,
                  });
                  return (
                    <div
                      key={relay.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{relay.name}</span>
                        <span
                          className={`font-mono text-[11px] ${
                            preview.rewritten
                              ? 'text-blue-700 dark:text-blue-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {preview.rewritten ? 'REWRITTEN (SPF/DKIM SAFE)' : 'PASSTHROUGH'}
                        </span>
                      </div>
                      <dl className="mt-2 space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        <div>
                          Envelope-From: <span className="text-slate-900 dark:text-slate-200">{preview.envelopeFrom}</span>
                        </div>
                        <div>
                          Header From: <span className="text-slate-900 dark:text-slate-200">{preview.headerFrom}</span>
                        </div>
                        {preview.replyTo && (
                          <div>
                            Reply-To: <span className="text-emerald-700 dark:text-emerald-400">{preview.replyTo}</span>
                          </div>
                        )}
                      </dl>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Durable SMTP Inbound Queue Table */}
          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {isEn ? 'Inbound SMTP Delivery Queue' : 'SMTP 入站持久化投递队列'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {isEn
                    ? `${queue.length} total items · ${pendingQueueCount} pending/retrying`
                    : `共 ${queue.length} 封记录 · 待消费 / 重试中 ${pendingQueueCount} 封`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={drainingQueue || pendingQueueCount === 0}
                  onClick={handleDrainQueue}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {drainingQueue ? t.common.loading : isEn ? 'Drain Pending Queue' : '立即消费待发队列'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="px-5 py-3 font-medium">Queue ID</th>
                    <th className="px-4 py-3 font-medium">{isEn ? 'Client & Subject' : '来源客户端与主题'}</th>
                    <th className="px-4 py-3 font-medium">{isEn ? 'Sender Rewrite Trace' : '发件人重写结果'}</th>
                    <th className="px-4 py-3 font-medium">{isEn ? 'Relay Used' : '投递中继池'}</th>
                    <th className="px-4 py-3 font-medium">{t.logs.colStatus}</th>
                    <th className="px-5 py-3 text-right font-medium">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {queue.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    queue.map((q) => (
                      <tr key={q.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3 font-mono text-slate-600 dark:text-slate-400">
                          <div>{q.id}</div>
                          <div className="text-[10px]">{q.username}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{q.subject}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {q.clientApp} · {q.clientFrom} → {q.to}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          {q.senderRewrite ? (
                            <>
                              <div className="text-slate-800 dark:text-slate-200">{q.senderRewrite.headerFrom}</div>
                              {q.senderRewrite.replyTo && <div>Reply-To: {q.senderRewrite.replyTo}</div>}
                            </>
                          ) : (
                            <span>{isEn ? 'Awaiting relay dispatch' : '等待出队分配中继池'}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">{q.relayUsed || '—'}</td>
                        <td className="px-4 py-3 font-mono uppercase whitespace-nowrap">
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
                          {q.error && <div className="mt-0.5 max-w-[200px] truncate normal-case text-[10px] text-rose-500">{q.error}</div>}
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          {q.status !== 'delivered' && (
                            <button
                              type="button"
                              onClick={() => handleRetryQueueItem(q.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <RefreshCw className="h-3 w-3" />
                              {isEn ? 'Dispatch' : '立即投递'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Out-of-Band Admin Incident Alert Policy & History */}
      {subTab === 'alerts' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSaveAlertPolicy}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {isEn ? 'Relay Pool Incident Alert Policy' : '中继池异常与低额度告警策略'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {isEn
                    ? 'Notify admins via non-SMTP channels when relays fault or run low on quota.'
                    : '当任意中继池异常或额度不足时，通过非邮件带外通道通知管理员，防止死循环。'}
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={alEnabled}
                  onChange={(e) => setAlEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                {t.common.enabled}
              </label>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                {isEn ? 'Admin Alert Channels (Non-SMTP Only)' : '管理员告警通道（仅非 SMTP 通道）'}
              </div>
              <div className="flex flex-wrap gap-2">
                {NON_SMTP_ALERT_CHANNELS.map((ch) => {
                  const active = alChannels.includes(ch);
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => toggleAlertChannel(ch)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {getChannelLabel(ch, locale)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="al-warn" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Quota Warning Threshold (%)' : '低额度预警阈值 (%)'}
                </label>
                <input
                  id="al-warn"
                  type="number"
                  min={10}
                  max={99}
                  value={alWarnPct}
                  onChange={(e) => setAlWarnPct(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="al-cool" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Dedupe Cooldown (min)' : '告警冷却去重（分钟）'}
                </label>
                <input
                  id="al-cool"
                  type="number"
                  min={0}
                  max={1440}
                  value={alCooldown}
                  onChange={(e) => setAlCooldown(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label htmlFor="al-recip" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {isEn ? 'Admin Recipient / Mention Target' : '管理员接收标识 / @群成员'}
              </label>
              <input
                id="al-recip"
                type="text"
                value={alRecipients}
                onChange={(e) => setAlRecipients(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={alOnExhausted}
                  onChange={(e) => setAlOnExhausted(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                {isEn ? 'Alert on 100% Daily/Monthly Quota Exhausted' : '日/月额度耗尽（100%）时立即通知'}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={alOnFailure}
                  onChange={(e) => setAlOnFailure(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                {isEn ? 'Alert on Relay Connection / Auth Failure' : '单个中继节点异常/降级时立即通知'}
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={alOnAllDown}
                  onChange={(e) => setAlOnAllDown(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                {isEn ? 'CRITICAL Alert when All SMTP Relays Unavailable' : '全中继池不可用时触发最高级（CRITICAL）告警'}
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                disabled={sendingTestAlert}
                onClick={handleTriggerTestAlert}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <BellRing className="h-3.5 w-3.5" />
                {sendingTestAlert ? t.common.loading : isEn ? 'Send Test Alert' : '发送测试告警'}
              </button>
              <button
                type="submit"
                disabled={savingAlerts}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {savingAlerts ? t.common.loading : t.common.save}
              </button>
            </div>
          </form>

          {/* Incident Alert Feed */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3.5 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {isEn ? 'Relay Incident Alert History' : '中继池告警事件记录'}
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {unackAlertCount} {isEn ? 'unacknowledged' : '条未确认'}
              </span>
            </div>

            {alerts.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                {isEn
                  ? 'No relay incidents recorded. Click "Send Test Alert" to verify the admin notification pipeline.'
                  : '暂无中继池异常告警。您可以点击左侧「发送测试告警」验证管理员告警链路。'}
              </div>
            ) : (
              <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {alerts.map((al) => (
                  <article key={al.id} className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-mono font-semibold uppercase ${
                            al.severity === 'critical'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          {al.severity}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{al.title}</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{al.message}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{new Date(al.createdAt).toLocaleString()}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {isEn ? 'Notified: ' : '已推送：'}
                          {al.notifiedChannels.map((c) => getChannelLabel(c, locale)).join(', ')}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {al.acknowledged ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <Check className="h-3.5 w-3.5" />
                          {isEn ? 'Acked' : '已确认'}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAckAlert(al.id)}
                          className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {isEn ? 'Acknowledge' : '确认已知晓'}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Edit Auto-Reset Schedule Modal */}
      {editingRelay && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="smtp-schedule-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 id="smtp-schedule-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {t.smtp.editSchedule} — {editingRelay.name}
              </h2>
              <button
                type="button"
                aria-label="Close schedule dialog"
                onClick={() => setEditingRelay(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="mt-4 space-y-4">
              <div>
                <label htmlFor="edit-relay-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Relay Name' : '节点名称（不建议写死额度，额度请填写在下方）'}
                </label>
                <input
                  id="edit-relay-name"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-from-addr" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Verified From Address' : '已认证发件邮箱'}
                  </label>
                  <input
                    id="edit-from-addr"
                    type="email"
                    value={editFromAddress}
                    onChange={(e) => setEditFromAddress(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="edit-domains" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Verified Domains' : '已认证域名（逗号分隔）'}
                  </label>
                  <input
                    id="edit-domains"
                    type="text"
                    value={editVerifiedDomains}
                    onChange={(e) => setEditVerifiedDomains(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label htmlFor="edit-prio" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.priority}
                  </label>
                  <input
                    id="edit-prio"
                    type="number"
                    min={1}
                    value={editPriority}
                    onChange={(e) => setEditPriority(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="edit-weight" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.weight}
                  </label>
                  <input
                    id="edit-weight"
                    type="number"
                    min={1}
                    value={editWeight}
                    onChange={(e) => setEditWeight(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="edit-daily-limit" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.dailyUsage} (0={t.smtp.unlimited})
                  </label>
                  <input
                    id="edit-daily-limit"
                    type="number"
                    min={0}
                    value={editDailyLimit}
                    onChange={(e) => setEditDailyLimit(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="edit-monthly-limit" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.monthlyUsage} (0={t.smtp.unlimited})
                  </label>
                  <input
                    id="edit-monthly-limit"
                    type="number"
                    min={0}
                    value={editMonthlyLimit}
                    onChange={(e) => setEditMonthlyLimit(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="edit-utc-hour" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    UTC Hour (0–23)
                  </label>
                  <input
                    id="edit-utc-hour"
                    type="number"
                    min={0}
                    max={23}
                    value={editHourUtc}
                    onChange={(e) => setEditHourUtc(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="edit-utc-min" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    UTC Min (0–59)
                  </label>
                  <input
                    id="edit-utc-min"
                    type="number"
                    min={0}
                    max={59}
                    value={editMinuteUtc}
                    onChange={(e) => setEditMinuteUtc(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="edit-month-day" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Day (1–28)
                  </label>
                  <input
                    id="edit-month-day"
                    type="number"
                    min={1}
                    max={28}
                    value={editMonthlyDay}
                    onChange={(e) => setEditMonthlyDay(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                <div className="font-medium text-slate-800 dark:text-slate-100">
                  {t.smtp.dailyResetTime}: <span className="font-mono">{editSchedulePreview.utc}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {t.smtp.beijingEquiv}: <span className="font-mono text-blue-700 dark:text-blue-400">{editSchedulePreview.beijing}</span>
                </div>
              </div>

              {editError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {editError}
                </p>
              )}

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingRelay(null)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {editSaving ? t.common.loading : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add SMTP Relay Centered Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="smtp-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 id="smtp-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {t.smtp.addRelay}
              </h2>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="smtp-preset" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'SMTP Connection Template (Host / Port Only)' : '服务商连接模板（仅填充主机与端口，额度按账号实际填写）'}
                </label>
                <select
                  id="smtp-preset"
                  value={provider}
                  onChange={(e) => applyPreset(e.target.value as keyof typeof PROVIDER_PRESETS)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="resend">Resend (SMTP Relay)</option>
                  <option value="brevo">Brevo (SMTP Relay)</option>
                  <option value="mailersend">MailerSend (SMTP Relay)</option>
                  <option value="ses">Amazon SES (SMTP Relay)</option>
                  <option value="custom">Custom SMTP Relay</option>
                </select>
              </div>

              <div>
                <label htmlFor="smtp-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Relay Name' : '节点名称'}
                </label>
                <input
                  id="smtp-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Resend Relay #1"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label htmlFor="smtp-host" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Host
                  </label>
                  <input
                    id="smtp-host"
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-port" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Port
                  </label>
                  <input
                    id="smtp-port"
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="smtp-user" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Username
                  </label>
                  <input
                    id="smtp-user"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-pass" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Key / Password
                  </label>
                  <input
                    id="smtp-pass"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="smtp-from" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Verified From Address
                  </label>
                  <input
                    id="smtp-from"
                    type="email"
                    value={fromAddress}
                    onChange={(e) => setFromAddress(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-domains" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Verified Domains (comma)
                  </label>
                  <input
                    id="smtp-domains"
                    type="text"
                    value={verifiedDomainsInput}
                    onChange={(e) => setVerifiedDomainsInput(e.target.value)}
                    placeholder="acme-sme.io, alerts.acme.io"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label htmlFor="smtp-prio" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.priority}
                  </label>
                  <input
                    id="smtp-prio"
                    type="number"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-weight" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.weight}
                  </label>
                  <input
                    id="smtp-weight"
                    type="number"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-daily" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.dailyUsage}
                  </label>
                  <input
                    id="smtp-daily"
                    type="number"
                    value={dailyLimit}
                    onChange={(e) => setDailyLimit(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-monthly" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.monthlyUsage}
                  </label>
                  <input
                    id="smtp-monthly"
                    type="number"
                    value={monthlyLimit}
                    onChange={(e) => setMonthlyLimit(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="smtp-reset-h" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reset UTC Hour
                  </label>
                  <input
                    id="smtp-reset-h"
                    type="number"
                    min={0}
                    max={23}
                    value={dailyResetHourUtc}
                    onChange={(e) => setDailyResetHourUtc(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-reset-m" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reset UTC Min
                  </label>
                  <input
                    id="smtp-reset-m"
                    type="number"
                    min={0}
                    max={59}
                    value={dailyResetMinuteUtc}
                    onChange={(e) => setDailyResetMinuteUtc(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-reset-day" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Monthly Day (1–28)
                  </label>
                  <input
                    id="smtp-reset-day"
                    type="number"
                    min={1}
                    max={28}
                    value={monthlyResetDay}
                    onChange={(e) => setMonthlyResetDay(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t.smtp.autoResetLabel}: <span className="font-mono text-slate-700 dark:text-slate-300">{createSchedulePreview.utc}</span> →{' '}
                <span className="font-mono text-blue-700 dark:text-blue-400">{createSchedulePreview.beijing}</span>
              </div>

              <div>
                <label htmlFor="smtp-retries" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Max Retries before Failover (0-4)
                </label>
                <input
                  id="smtp-retries"
                  type="number"
                  min={0}
                  max={4}
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {saving ? t.common.loading : t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
