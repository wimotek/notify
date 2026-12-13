import React, { useState } from 'react';
import { CheckCircle2, Edit3, Plus, Send, Trash2, X } from 'lucide-react';
import type { ChannelType, Locale, NotificationChannel, ToastType } from '../types/notify';
import { CHANNEL_META, getChannelLabel, getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';

interface ChannelsViewProps {
  locale: Locale;
  channels: NotificationChannel[];
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const ALL_TYPES: ChannelType[] = [
  'smtp',
  'wecom',
  'dingtalk',
  'feishu',
  'serverchan',
  'telegram',
  'webhook',
  'slack',
  'bark',
  'pushplus',
];

export function ChannelsView({ locale, channels, onRefresh, onNotify }: ChannelsViewProps) {
  const t = getDict(locale);
  const [filterType, setFilterType] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<NotificationChannel | null>(null);

  const [name, setName] = useState('');
  const [type, setType] = useState<ChannelType>('wecom');
  const [endpoint, setEndpoint] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setType('wecom');
    setEndpoint('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=');
    setSecretValue('');
    setEnabled(true);
    setIsDefault(false);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (ch: NotificationChannel) => {
    setEditing(ch);
    setName(ch.name);
    setType(ch.type);
    setEndpoint(
      ch.config.webhookUrl || ch.config.url || ch.config.endpoint || ch.config.serverUrl || ch.config.chatId || ''
    );
    setSecretValue('');
    setEnabled(ch.enabled);
    setIsDefault(ch.isDefault);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Channel name is required');
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      const configKey =
        type === 'webhook'
          ? 'url'
          : type === 'telegram'
            ? 'chatId'
            : type === 'serverchan'
              ? 'endpoint'
              : type === 'bark'
                ? 'serverUrl'
                : 'webhookUrl';
      const body = {
        name: name.trim(),
        type,
        enabled,
        isDefault,
        config: endpoint.trim() ? { [configKey]: endpoint.trim() } : {},
        secretValue: secretValue.trim() || undefined,
      };
      if (editing) {
        await apiRequest(`/api/channels/${editing.id}`, { method: 'PUT', body });
        onNotify('success', `Channel "${name.trim()}" updated`);
      } else {
        await apiRequest('/api/channels', { method: 'POST', body });
        onNotify('success', `Channel "${name.trim()}" created`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (ch: NotificationChannel) => {
    try {
      await apiRequest(`/api/channels/${ch.id}`, {
        method: 'PUT',
        body: { enabled: !ch.enabled },
      });
      onNotify('success', `${ch.name} ${!ch.enabled ? t.common.enabled : t.common.disabled}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleTest = async (ch: NotificationChannel) => {
    try {
      const res = await apiRequest<{ ok: boolean; detail: string }>(`/api/channels/${ch.id}/test`, {
        method: 'POST',
      });
      onNotify('success', `${ch.name}`, res.detail);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Test failed');
    }
  };

  const handleDelete = async (ch: NotificationChannel) => {
    try {
      await apiRequest(`/api/channels/${ch.id}`, { method: 'DELETE' });
      onNotify('warning', `Deleted channel "${ch.name}"`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const visible = channels.filter((c) => {
    if (filterType === 'enabled') return c.enabled;
    if (filterType === 'disabled') return !c.enabled;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {t.channels.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.channels.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          {t.channels.addChannel}
        </button>
      </div>

      {/* Segmented filter bar */}
      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
        {(['all', 'enabled', 'disabled'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilterType(key)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filterType === key
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {key === 'all' ? t.common.all : key === 'enabled' ? t.common.enabled : t.common.disabled}
          </button>
        ))}
      </div>

      {/* Channels Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full min-w-[740px] text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="px-5 py-3 font-medium whitespace-nowrap">{t.channels.name}</th>
              <th className="px-4 py-3 font-medium whitespace-nowrap">{t.channels.type}</th>
              <th className="px-4 py-3 font-medium whitespace-nowrap">{t.channels.endpoint}</th>
              <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t.channels.totalSent}</th>
              <th className="px-4 py-3 font-medium whitespace-nowrap">Status</th>
              <th className="px-5 py-3 text-right font-medium whitespace-nowrap">{t.common.actions}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {visible.map((ch) => {
              const endpointSummary =
                ch.config.webhookUrl ||
                ch.config.url ||
                ch.config.endpoint ||
                ch.config.serverUrl ||
                ch.config.chatId ||
                ch.config.defaultTo ||
                CHANNEL_META[ch.type]?.protocol;
              return (
                <tr key={ch.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{ch.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {CHANNEL_META[ch.type]?.protocol}
                      {ch.isDefault ? ' · Default' : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap dark:text-slate-300">
                    {getChannelLabel(ch.type, locale)}
                  </td>
                  <td className="max-w-[240px] truncate px-4 py-3.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {endpointSummary}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-slate-800 tabular-nums dark:text-slate-200">
                    {ch.totalSent.toLocaleString()}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleToggle(ch)}
                      className={`inline-flex items-center gap-1.5 font-medium transition-colors ${
                        ch.enabled
                          ? 'text-emerald-700 hover:text-emerald-800 dark:text-emerald-400'
                          : 'text-slate-400 hover:text-slate-600 dark:text-slate-500'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {ch.enabled ? t.common.enabled : t.common.disabled}
                    </button>
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleTest(ch)}
                        aria-label={`Test ${ch.name}`}
                        className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Send className="mr-1 inline h-3 w-3" />
                        {t.channels.testSend}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(ch)}
                        aria-label={`Edit ${ch.name}`}
                        className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      {ch.type !== 'smtp' && (
                        <button
                          type="button"
                          onClick={() => handleDelete(ch)}
                          aria-label={`Delete ${ch.name}`}
                          className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Centered Dialog Modal (100% full-width inputs permitted inside centered Dialog) */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="channel-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 id="channel-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editing ? t.channels.editChannel : t.channels.addChannel}
              </h2>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div>
                <label htmlFor="ch-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.channels.name}
                </label>
                <input
                  id="ch-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="WeCom Production Alerts"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="ch-type" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.channels.type}
                </label>
                <select
                  id="ch-type"
                  disabled={Boolean(editing)}
                  value={type}
                  onChange={(e) => setType(e.target.value as ChannelType)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {ALL_TYPES.map((ct) => (
                    <option key={ct} value={ct}>
                      {getChannelLabel(ct, locale)} ({CHANNEL_META[ct].protocol})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="ch-endpoint" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.channels.endpoint}
                </label>
                <input
                  id="ch-endpoint"
                  type="text"
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="ch-secret" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.channels.secret}
                </label>
                <input
                  id="ch-secret"
                  type="password"
                  value={secretValue}
                  onChange={(e) => setSecretValue(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-6 pt-1 text-xs text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                  {t.common.enabled}
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                  {t.channels.defaultChannel}
                </label>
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
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {saving ? t.common.loading : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
