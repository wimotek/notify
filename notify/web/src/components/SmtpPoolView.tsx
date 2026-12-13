import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, RotateCcw, Send, Trash2, X } from 'lucide-react';
import type { Locale, SmtpRelay, SmtpRoutingStrategy, ToastType } from '../types/notify';
import { getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';

interface SmtpPoolViewProps {
  locale: Locale;
  strategy: SmtpRoutingStrategy;
  relays: SmtpRelay[];
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const PROVIDER_PRESETS = {
  brevo: { host: 'smtp-relay.brevo.com', port: 587, tlsMode: 'starttls' as const, dailyLimit: 300, monthlyLimit: 9000 },
  mailersend: { host: 'smtp.mailersend.net', port: 587, tlsMode: 'starttls' as const, dailyLimit: 0, monthlyLimit: 3000 },
  resend: { host: 'smtp.resend.com', port: 465, tlsMode: 'smtps' as const, dailyLimit: 100, monthlyLimit: 3000 },
  ses: { host: 'email-smtp.ap-northeast-1.amazonaws.com', port: 587, tlsMode: 'starttls' as const, dailyLimit: 50000, monthlyLimit: 0 },
  custom: { host: 'smtp.example.com', port: 587, tlsMode: 'starttls' as const, dailyLimit: 500, monthlyLimit: 10000 },
};

export function SmtpPoolView({ locale, strategy, relays, onRefresh, onNotify }: SmtpPoolViewProps) {
  const t = getDict(locale);
  const [modalOpen, setModalOpen] = useState(false);
  const [provider, setProvider] = useState<keyof typeof PROVIDER_PRESETS>('brevo');
  const [name, setName] = useState('');
  const [host, setHost] = useState(PROVIDER_PRESETS.brevo.host);
  const [port, setPort] = useState(String(PROVIDER_PRESETS.brevo.port));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromAddress, setFromAddress] = useState('');
  const [priority, setPriority] = useState('1');
  const [weight, setWeight] = useState('2');
  const [dailyLimit, setDailyLimit] = useState('300');
  const [monthlyLimit, setMonthlyLimit] = useState('9000');
  const [maxRetries, setMaxRetries] = useState('2');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const applyPreset = (p: keyof typeof PROVIDER_PRESETS) => {
    setProvider(p);
    const preset = PROVIDER_PRESETS[p];
    setHost(preset.host);
    setPort(String(preset.port));
    setDailyLimit(String(preset.dailyLimit));
    setMonthlyLimit(String(preset.monthlyLimit));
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
          maxRetries: Number(maxRetries) || 2,
          enabled: true,
        },
      });
      onNotify('success', `SMTP relay "${name.trim()}" added`);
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

  const handleTest = async (relay: SmtpRelay) => {
    try {
      const res = await apiRequest<{ ok: boolean; detail: string }>(`/api/smtp/${relay.id}/test`, { method: 'POST' });
      onNotify(res.ok ? 'success' : 'error', relay.name, res.detail);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Test failed');
    }
  };

  const handleResetQuota = async (relay: SmtpRelay) => {
    try {
      await apiRequest(`/api/smtp/${relay.id}/reset-quota`, { method: 'POST' });
      onNotify('info', `Quota counters reset for ${relay.name}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Reset failed');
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">{t.smtp.title}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.smtp.subtitle}</p>
        </div>
        <button type="button" onClick={() => { setFormError(null); setModalOpen(true); }} className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0">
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
            <button key={opt.id} type="button" onClick={() => handleStrategyChange(opt.id)} className={`rounded-md border px-3.5 py-2 text-xs font-medium whitespace-nowrap ${strategy === opt.id ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <div className="space-y-4">
        {relays.map((relay) => {
          const dailyPct = relay.dailyLimit > 0 ? Math.min(100, Math.round((relay.usedToday / relay.dailyLimit) * 100)) : 0;
          const monthlyPct = relay.monthlyLimit > 0 ? Math.min(100, Math.round((relay.usedThisMonth / relay.monthlyLimit) * 100)) : 0;
          const isHealthy = relay.status === 'healthy';
          return (
            <article key={relay.id} className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{relay.name}</h2>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className={`inline-flex items-center gap-1 text-xs font-medium ${isHealthy ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                      {isHealthy ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                      {isHealthy ? t.common.healthy : relay.status === 'degraded' ? t.common.degraded : t.common.exhausted}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                    <span>{relay.host}:{relay.port} ({relay.tlsMode.toUpperCase()})</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.smtp.priority} {relay.priority}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.smtp.weight} {relay.weight}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.smtp.retries} {relay.maxRetries}×</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button type="button" onClick={() => handleTest(relay)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    <Send className="h-3 w-3" /> {t.common.test}
                  </button>
                  <button type="button" onClick={() => handleResetQuota(relay)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    <RotateCcw className="h-3 w-3" /> {t.smtp.resetQuota}
                  </button>
                  <button type="button" onClick={() => handleDelete(relay)} aria-label={`Delete ${relay.name}`} className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 dark:border-slate-800">
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">{t.smtp.dailyUsage}</span>
                    <span className="font-mono text-slate-800 tabular-nums dark:text-slate-200">
                      {relay.usedToday.toLocaleString()} / {relay.dailyLimit > 0 ? relay.dailyLimit.toLocaleString() : t.smtp.unlimited}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="h-full rounded-full bg-blue-600" style={{ width: `${relay.dailyLimit > 0 ? dailyPct : 8}%` }} />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">{t.smtp.monthlyUsage}</span>
                    <span className="font-mono text-slate-800 tabular-nums dark:text-slate-200">
                      {relay.usedThisMonth.toLocaleString()} / {relay.monthlyLimit > 0 ? relay.monthlyLimit.toLocaleString() : t.smtp.unlimited}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="h-full rounded-full bg-slate-700 dark:bg-slate-300" style={{ width: `${relay.monthlyLimit > 0 ? monthlyPct : 8}%` }} />
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {modalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t.smtp.addRelay}</h2>
              <button type="button" aria-label="Close" onClick={() => setModalOpen(false)} className="rounded p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="mt-4 space-y-3.5">
              <select value={provider} onChange={(e) => applyPreset(e.target.value as keyof typeof PROVIDER_PRESETS)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
                <option value="brevo">Brevo Free (300/day · 9,000/mo)</option>
                <option value="mailersend">MailerSend Free (3,000/mo)</option>
                <option value="resend">Resend Free (100/day · 3,000/mo)</option>
                <option value="ses">Amazon SES</option>
                <option value="custom">Custom SMTP Relay</option>
              </select>
              <input type="text" placeholder="Relay Name" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
              <div className="grid grid-cols-3 gap-3">
                <input type="text" placeholder="SMTP Host" value={host} onChange={(e) => setHost(e.target.value)} className="col-span-2 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                <input type="number" placeholder="Port" value={port} onChange={(e) => setPort(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input type="text" placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                <input type="password" placeholder="SMTP Key" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
              </div>
              <input type="email" placeholder="From Email" value={fromAddress} onChange={(e) => setFromAddress(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
              <div className="grid grid-cols-4 gap-2">
                <input type="number" placeholder="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                <input type="number" placeholder="Weight" value={weight} onChange={(e) => setWeight(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                <input type="number" placeholder="Daily" value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                <input type="number" placeholder="Monthly" value={monthlyLimit} onChange={(e) => setMonthlyLimit(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
              </div>
              <input type="number" min={0} max={4} placeholder="Max Retries" value={maxRetries} onChange={(e) => setMaxRetries(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
              {formError && <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">{formError}</p>}
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">{t.common.cancel}</button>
                <button type="submit" disabled={saving} className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{saving ? t.common.loading : t.common.create}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
