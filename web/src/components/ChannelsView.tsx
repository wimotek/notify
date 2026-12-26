import React, { useState } from 'react';
import { CheckCircle2, Edit3, Info, Plus, Send, Trash2, X } from 'lucide-react';
import type { ChannelType, Locale, NotificationChannel, ToastType } from '../types/notify';
import { CHANNEL_META, getChannelLabel, getDict } from '../lib/i18n';
import {
  buildDefaultFieldValues,
  getChannelSchema,
  getFieldLabel,
  getSchemaGuide,
  hydrateFieldValuesFromConfig,
  validateChannelForm,
} from '../lib/channelSchemas';
import { apiRequest, ApiError } from '../lib/api';

interface ChannelsViewProps {
  locale: Locale;
  channels: NotificationChannel[];
  isAdmin?: boolean;
  scope?: 'system' | 'personal';
  onScopeChange?: (scope: 'system' | 'personal') => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const ALL_TYPES: ChannelType[] = [
  'wecom',
  'wecom_app',
  'dingtalk',
  'feishu',
  'telegram',
  'slack',
  'bark',
  'pushplus',
  'webhook',
  'smtp',
  'webpush',
];

export function ChannelsView({
  locale,
  channels,
  isAdmin = true,
  scope = 'system',
  onScopeChange,
  onRefresh,
  onNotify,
}: ChannelsViewProps) {
  const t = getDict(locale);
  const isZh = locale === 'zh-CN';
  const isPersonal = scope === 'personal';
  const [filterType, setFilterType] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<NotificationChannel | null>(null);

  const [name, setName] = useState('');
  const [type, setType] = useState<ChannelType>('wecom');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() => buildDefaultFieldValues('wecom'));
  const [secretValue, setSecretValue] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NotificationChannel | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activeSchema = getChannelSchema(type);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setType('wecom');
    setFieldValues(buildDefaultFieldValues('wecom'));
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
    setFieldValues(hydrateFieldValuesFromConfig(ch.type, ch.config));
    setSecretValue('');
    setEnabled(ch.enabled);
    setIsDefault(ch.isDefault);
    setFormError(null);
    setModalOpen(true);
  };

  const handleTypeChange = (nextType: ChannelType) => {
    setType(nextType);
    setFieldValues(buildDefaultFieldValues(nextType));
    setSecretValue('');
    setFormError(null);
  };

  const handleFieldChange = (key: string, value: string) => {
    setFieldValues((prev) => ({ ...prev, [key]: value }));
    if (formError) setFormError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateChannelForm({
      type,
      name,
      values: fieldValues,
      secretValue,
      isEditing: Boolean(editing),
      hasExistingSecret: Boolean(editing?.hasSecret),
      locale,
    });
    if (!check.valid) {
      setFormError(check.error || 'Validation failed');
      return;
    }

    setFormError(null);
    setSaving(true);
    try {
      const body = {
        name: name.trim(),
        type,
        enabled,
        isDefault,
        scope,
        config: check.config,
        secretValue: activeSchema.secret && secretValue.trim() ? secretValue.trim() : undefined,
      };
      if (editing) {
        await apiRequest(`/api/channels/${editing.id}`, { method: 'PUT', body });
        onNotify('success', isZh ? `已更新渠道「${name.trim()}」` : `Channel "${name.trim()}" updated`);
      } else {
        await apiRequest('/api/channels', { method: 'POST', body });
        onNotify('success', isZh ? `已创建渠道「${name.trim()}」` : `Channel "${name.trim()}" created`);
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

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/channels/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify('warning', isZh ? `已删除渠道「${deleteTarget.name}」` : `Deleted channel "${deleteTarget.name}"`);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const safeChannels = Array.isArray(channels) ? channels : [];
  const visible = safeChannels.filter((c) => {
    if (filterType === 'enabled') return c.enabled;
    if (filterType === 'disabled') return !c.enabled;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {isPersonal ? t.channels.myTitle : t.channels.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {isPersonal ? t.channels.mySubtitle : t.channels.subtitle}
          </p>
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

      {/* Scope switcher (Admin) & Segmented filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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

        {isAdmin && onScopeChange && (
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
            {(['system', 'personal'] as const).map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => onScopeChange(sc)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  scope === sc
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {sc === 'system' ? t.channels.scopeSystem : t.channels.scopePersonal}
              </button>
            ))}
          </div>
        )}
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
            {visible.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                  {isPersonal
                    ? isZh
                      ? '暂未配置个人通知渠道，点击右上角「新增渠道」添加您的 Webhook、飞书、企业微信、钉钉、Telegram 等。'
                      : 'No personal notification channels configured yet. Click "Add Channel" above to create one.'
                    : t.common.noData}
                </td>
              </tr>
            ) : visible.map((ch) => {
              const cfg = ch.config || {};
              const endpointSummary =
                (ch.type === 'wecom' && cfg.botKey
                  ? `Bot Key: ${cfg.botKey.length > 10 ? `${cfg.botKey.slice(0, 4)}…${cfg.botKey.slice(-4)}` : cfg.botKey}`
                  : '') ||
                (ch.type === 'wecom_app' && (cfg.corpId || cfg.agentId)
                  ? `Corp: ${cfg.corpId || '-'} · Agent: ${cfg.agentId || '-'} · To: ${cfg.toUser || '@all'}`
                  : '') ||
                cfg.webhookUrl ||
                cfg.url ||
                cfg.endpoint ||
                cfg.serverUrl ||
                (cfg.chatId ? `Chat ID: ${cfg.chatId}` : '') ||
                cfg.defaultTo ||
                (cfg.topic ? `Topic: ${cfg.topic}` : '') ||
                cfg.defaultIcon ||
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
                  <td className="max-w-[260px] truncate px-4 py-3.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {endpointSummary}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-slate-800 tabular-nums dark:text-slate-200">
                    {(ch.totalSent ?? 0).toLocaleString()}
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
                      {(ch.type !== 'smtp' || isPersonal) && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(ch)}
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

      {/* Centered Dialog Modal with Dynamic Per-Channel Form Fields */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="channel-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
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
                <label htmlFor="ch-type" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.channels.type}
                </label>
                <select
                  id="ch-type"
                  disabled={Boolean(editing)}
                  value={type}
                  onChange={(e) => handleTypeChange(e.target.value as ChannelType)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {ALL_TYPES.map((ct) => (
                    <option key={ct} value={ct}>
                      {getChannelLabel(ct, locale)} ({CHANNEL_META[ct].protocol})
                    </option>
                  ))}
                </select>
              </div>

              {/* Dynamic Protocol Guidance Box */}
              <div
                data-testid="channel-guide-box"
                className="flex items-start gap-2.5 rounded-lg border border-blue-200/70 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
              >
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <div className="font-semibold">
                    {getChannelLabel(type, locale)} · {CHANNEL_META[type].protocol}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-blue-800/90 dark:text-blue-300/90">
                    {getSchemaGuide(activeSchema, locale)}
                  </p>
                  {activeSchema.docUrl && activeSchema.docUrl.startsWith('https://') && (
                    <a
                      href={activeSchema.docUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-block text-[11px] font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100"
                    >
                      {isZh ? '查看官方文档：' : 'Docs: '}
                      {activeSchema.docUrl}
                    </a>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="ch-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.channels.name}
                </label>
                <input
                  id="ch-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isZh ? activeSchema.namePlaceholderZh : activeSchema.namePlaceholderEn}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {/* Dynamic Per-Channel Configuration Fields */}
              {activeSchema.fields.map((field) => {
                const inputId = `ch-field-${type}-${field.key}`;
                const value = fieldValues[field.key] ?? '';
                const label = getFieldLabel(field, locale);
                const placeholder = isZh ? field.placeholderZh : field.placeholderEn;
                const help = isZh ? field.helpZh : field.helpEn;

                return (
                  <div key={`${type}-${field.key}`}>
                    <label htmlFor={inputId} className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {label}
                      {field.required && <span className="ml-1 text-rose-500">*</span>}
                    </label>
                    {field.inputType === 'select' && field.options ? (
                      <select
                        id={inputId}
                        value={value}
                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {field.options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {isZh ? opt.labelZh : opt.labelEn}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={inputId}
                        type={field.inputType === 'url' ? 'url' : 'text'}
                        value={value}
                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                        placeholder={placeholder}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    )}
                    {help && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{help}</p>}
                  </div>
                );
              })}

              {/* Conditional Channel-Specific Secret / Token Field */}
              {activeSchema.secret && (
                <div>
                  <label htmlFor="ch-secret" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {locale === 'zh-CN'
                      ? activeSchema.secret.labelZh
                      : locale === 'ja-JP'
                        ? activeSchema.secret.labelJa
                        : activeSchema.secret.labelEn}
                    {activeSchema.secret.requiredOnCreate && !editing?.hasSecret && (
                      <span className="ml-1 text-rose-500">*</span>
                    )}
                  </label>
                  <input
                    id="ch-secret"
                    type="password"
                    value={secretValue}
                    onChange={(e) => {
                      setSecretValue(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder={
                      editing?.hasSecret
                        ? `•••••••••••• (${isZh ? '留空保持原密钥' : 'leave blank to keep'})`
                        : isZh
                          ? activeSchema.secret.placeholderZh
                          : activeSchema.secret.placeholderEn
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}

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

      {/* Delete Channel Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="channel-delete-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !deleting) setDeleteTarget(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h2 id="channel-delete-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {isZh ? '确认删除通知渠道？' : 'Delete Notification Channel?'}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {isZh
                ? `确定要删除渠道「${deleteTarget.name}」吗？删除后关联的自动化应用和路由规则将无法继续通过此渠道投递，且不可恢复。`
                : `Are you sure you want to delete "${deleteTarget.name}"? Applets and routing rules referencing this channel will stop delivering through it.`}
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? t.common.loading : isZh ? '确认删除' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
