import React, { useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Plus, Send, Trash2, X } from 'lucide-react';
import type { Locale, SmtpRelay, SmtpRoutingStrategy, ToastType } from '../types/notify';
import { getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';
import { formatUtcAndBeijingSchedule } from '../lib/smtpEngine';

interface SmtpPoolViewProps {
  locale: Locale;
  strategy: SmtpRoutingStrategy;
  relays: SmtpRelay[];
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

export function SmtpPoolView({ locale, strategy, relays, onRefresh, onNotify }: SmtpPoolViewProps) {
  const t = getDict(locale);
  const [modalOpen, setModalOpen] = useState(false);
  const [provider, setProvider] = useState<'brevo' | 'mailersend' | 'resend' | 'ses' | 'custom'>('resend');
  const [name, setName] = useState('');
  const [host, setHost] = useState(PROVIDER_PRESETS.resend.host);
  const [port, setPort] = useState(String(PROVIDER_PRESETS.resend.port));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromAddress, setFromAddress] = useState('no-reply@acme-sme.io');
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

  const [editingRelay, setEditingRelay] = useState<SmtpRelay | null>(null);
  const [editName, setEditName] = useState('');
  const [editDailyLimit, setEditDailyLimit] = useState('0');
  const [editMonthlyLimit, setEditMonthlyLimit] = useState('0');
  const [editHourUtc, setEditHourUtc] = useState('0');
  const [editMinuteUtc, setEditMinuteUtc] = useState('0');
  const [editMonthlyDay, setEditMonthlyDay] = useState('1');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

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
    const h = Number(editHourUtc);
    const m = Number(editMinuteUtc);
    const d = Number(editMonthlyDay);
    if (Number.isNaN(h) || h < 0 || h > 23 || Number.isNaN(m) || m < 0 || m > 59 || Number.isNaN(d) || d < 1 || d > 28) {
      setEditError('UTC hour must be 0–23, minute 0–59, and monthly reset day 1–28');
      return;
    }
    if (!editName.trim()) {
      setEditError('Relay name is required');
      return;
    }
    setEditError(null);
    setEditSaving(true);
    try {
      await apiRequest(`/api/smtp/${editingRelay.id}`, {
        method: 'PUT',
        body: {
          name: editName.trim(),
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
        `${editName.trim()}: relay quota & schedule updated`,
        `${preview.utc} (${preview.beijing}) · Day ${d}`
      );
      setEditingRelay(null);
      await onRefresh();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Failed to update schedule');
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

  const createSchedulePreview = formatUtcAndBeijingSchedule(Number(dailyResetHourUtc) || 0, Number(dailyResetMinuteUtc) || 0);
  const editSchedulePreview = formatUtcAndBeijingSchedule(Number(editHourUtc) || 0, Number(editMinuteUtc) || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {t.smtp.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.smtp.subtitle}</p>
        </div>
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
      </div>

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
                    <span>
                      {t.smtp.priority} {relay.priority}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.smtp.weight} {relay.weight}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.smtp.retries} {relay.maxRetries}×
                    </span>
                  </div>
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
              <button type="button" aria-label="Close" onClick={() => setEditingRelay(null)} className="rounded p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSchedule} className="mt-4 space-y-4">
              <div>
                <label htmlFor="edit-relay-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Relay Label
                </label>
                <input
                  id="edit-relay-name"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-daily-limit" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.dailyUsage}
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
                    {t.smtp.monthlyUsage}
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
                    UTC Hour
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
                    UTC Min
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
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/60">
                <div className="font-medium text-slate-800 dark:text-slate-100">
                  {t.smtp.dailyResetTime}: <span className="font-mono">{editSchedulePreview.utc}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {t.smtp.beijingEquiv}: <span className="font-mono text-blue-700 dark:text-blue-400">{editSchedulePreview.beijing}</span>
                </div>
              </div>
              {editError && <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">{editError}</p>}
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
              <button type="button" aria-label="Close" onClick={() => setModalOpen(false)} className="rounded p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="smtp-preset" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Provider Preset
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
                  Relay Label
                </label>
                <input
                  id="smtp-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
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
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="smtp-from" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  From Address
                </label>
                <input
                  id="smtp-from"
                  type="email"
                  value={fromAddress}
                  onChange={(e) => setFromAddress(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label htmlFor="smtp-prio" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.priority}
                  </label>
                  <input id="smtp-prio" type="number" value={priority} onChange={(e) => setPriority(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                </div>
                <div>
                  <label htmlFor="smtp-weight" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.weight}
                  </label>
                  <input id="smtp-weight" type="number" value={weight} onChange={(e) => setWeight(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                </div>
                <div>
                  <label htmlFor="smtp-daily" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.dailyUsage}
                  </label>
                  <input id="smtp-daily" type="number" value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                </div>
                <div>
                  <label htmlFor="smtp-monthly" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.smtp.monthlyUsage}
                  </label>
                  <input id="smtp-monthly" type="number" value={monthlyLimit} onChange={(e) => setMonthlyLimit(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="smtp-reset-h" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reset UTC Hour
                  </label>
                  <input id="smtp-reset-h" type="number" min={0} max={23} value={dailyResetHourUtc} onChange={(e) => setDailyResetHourUtc(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                </div>
                <div>
                  <label htmlFor="smtp-reset-m" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reset UTC Min
                  </label>
                  <input id="smtp-reset-m" type="number" min={0} max={59} value={dailyResetMinuteUtc} onChange={(e) => setDailyResetMinuteUtc(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                </div>
                <div>
                  <label htmlFor="smtp-reset-day" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Monthly Day
                  </label>
                  <input id="smtp-reset-day" type="number" min={1} max={28} value={monthlyResetDay} onChange={(e) => setMonthlyResetDay(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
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
                <input id="smtp-retries" type="number" min={0} max={4} value={maxRetries} onChange={(e) => setMaxRetries(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
              </div>
              {formError && <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">{formError}</p>}
              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {t.common.cancel}
                </button>
                <button type="submit" disabled={saving} className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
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
