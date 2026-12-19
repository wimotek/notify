import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  GitBranch,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Locale,
  NotificationChannel,
  NotificationPriority,
  NotificationRoutingRule,
  RoutingMatchSource,
  ToastType,
} from '../types/notify';
import { getChannelLabel } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';

interface RoutingRulesPanelProps {
  locale: Locale;
  allowedChannels: NotificationChannel[];
  routingRules: NotificationRoutingRule[];
  webPushDeviceCount: number;
  onJumpToWebPush: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const SOURCE_OPTIONS: Array<{ value: RoutingMatchSource; zh: string; en: string }> = [
  { value: 'any', zh: '全部接入方式', en: 'Any Ingestion' },
  { value: 'sendkey', zh: 'Push Key', en: 'Push Key' },
  { value: 'webhook', zh: 'Inbound Webhook', en: 'Webhook' },
  { value: 'smtp_inbound', zh: 'SMTP 入站网关', en: 'SMTP Inbound' },
  { value: 'api', zh: 'REST API', en: 'REST API' },
  { value: 'mcp', zh: 'MCP Agent', en: 'MCP' },
  { value: 'test', zh: '测试推送', en: 'Test Push' },
];

const PRIORITY_OPTIONS: Array<{ value: NotificationPriority; zh: string; en: string }> = [
  { value: 'low', zh: '低 (Low)', en: 'Low' },
  { value: 'normal', zh: '普通 (Normal)', en: 'Normal' },
  { value: 'high', zh: '高 (High)', en: 'High' },
  { value: 'critical', zh: '紧急 (Critical)', en: 'Critical' },
];

interface RuleFormState {
  id: string;
  name: string;
  enabled: boolean;
  keywordsText: string;
  matchSources: RoutingMatchSource[];
  matchSourceTag: string;
  matchPriorities: NotificationPriority[];
  targetChannelIds: string[];
  stopOnMatch: boolean;
}

export function RoutingRulesPanel({
  locale,
  allowedChannels,
  routingRules,
  webPushDeviceCount,
  onJumpToWebPush,
  onRefresh,
  onNotify,
}: RoutingRulesPanelProps) {
  const isEn = locale === 'en-US';
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NotificationRoutingRule | null>(null);

  const [form, setForm] = useState<RuleFormState>({
    id: '',
    name: '',
    enabled: true,
    keywordsText: '',
    matchSources: ['any'],
    matchSourceTag: '',
    matchPriorities: [],
    targetChannelIds: [],
    stopOnMatch: false,
  });

  const channelMap = new Map(allowedChannels.map((c) => [c.id, c]));
  const enabledChannels = allowedChannels.filter((c) => c.enabled);

  const persistRules = async (nextRules: NotificationRoutingRule[], successMsg: string) => {
    setSaving(true);
    try {
      await apiRequest('/api/me/routing-rules', {
        method: 'PUT',
        body: { rules: nextRules },
      });
      onNotify('success', successMsg);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Failed to save routing rules');
    } finally {
      setSaving(false);
    }
  };

  const openCreateModal = () => {
    setEditingRuleId(null);
    setForm({
      id: `rule_${Date.now().toString(36)}`,
      name: '',
      enabled: true,
      keywordsText: '',
      matchSources: ['any'],
      matchSourceTag: '',
      matchPriorities: [],
      targetChannelIds: enabledChannels.slice(0, 1).map((c) => c.id),
      stopOnMatch: false,
    });
    setModalOpen(true);
  };

  const openEditModal = (rule: NotificationRoutingRule) => {
    setEditingRuleId(rule.id);
    setForm({
      id: rule.id,
      name: rule.name,
      enabled: rule.enabled,
      keywordsText: rule.matchKeywords.join(', '),
      matchSources: rule.matchSources.length > 0 ? [...rule.matchSources] : ['any'],
      matchSourceTag: rule.matchSourceTag || '',
      matchPriorities: rule.matchPriorities ? [...rule.matchPriorities] : [],
      targetChannelIds: [...rule.targetChannelIds],
      stopOnMatch: Boolean(rule.stopOnMatch),
    });
    setModalOpen(true);
  };

  const toggleSource = (src: RoutingMatchSource) => {
    setForm((prev) => {
      if (src === 'any') {
        return { ...prev, matchSources: ['any'] };
      }
      const withoutAny = prev.matchSources.filter((s) => s !== 'any');
      const exists = withoutAny.includes(src);
      const next = exists ? withoutAny.filter((s) => s !== src) : [...withoutAny, src];
      return { ...prev, matchSources: next.length === 0 ? ['any'] : next };
    });
  };

  const togglePriority = (prio: NotificationPriority) => {
    setForm((prev) => ({
      ...prev,
      matchPriorities: prev.matchPriorities.includes(prio)
        ? prev.matchPriorities.filter((p) => p !== prio)
        : [...prev.matchPriorities, prio],
    }));
  };

  const toggleTargetChannel = (channelId: string) => {
    setForm((prev) => ({
      ...prev,
      targetChannelIds: prev.targetChannelIds.includes(channelId)
        ? prev.targetChannelIds.filter((id) => id !== channelId)
        : [...prev.targetChannelIds, channelId],
    }));
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      onNotify('warning', isEn ? 'Please enter a rule name' : '请填写规则名称');
      return;
    }
    if (form.targetChannelIds.length === 0) {
      onNotify('warning', isEn ? 'Select at least one destination channel' : '请至少选择一个目标通知渠道');
      return;
    }

    const keywords = form.keywordsText
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const built: NotificationRoutingRule = {
      id: form.id || `rule_${Date.now().toString(36)}`,
      name: form.name.trim(),
      enabled: form.enabled,
      matchKeywords: keywords,
      matchSources: form.matchSources.length > 0 ? form.matchSources : ['any'],
      matchSourceTag: form.matchSourceTag.trim() || undefined,
      matchPriorities: form.matchPriorities.length > 0 ? form.matchPriorities : undefined,
      targetChannelIds: form.targetChannelIds,
      stopOnMatch: form.stopOnMatch,
    };

    const nextRules = editingRuleId
      ? routingRules.map((r) => (r.id === editingRuleId ? built : r))
      : [...routingRules, built];

    setModalOpen(false);
    await persistRules(
      nextRules,
      editingRuleId
        ? isEn
          ? 'Routing rule updated'
          : '通知路由规则已更新'
        : isEn
          ? 'Routing rule created'
          : '通知路由规则已添加'
    );
  };

  const handleToggleRuleEnabled = async (rule: NotificationRoutingRule) => {
    const nextRules = routingRules.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r));
    await persistRules(
      nextRules,
      !rule.enabled
        ? isEn
          ? `Enabled "${rule.name}"`
          : `已启用规则「${rule.name}」`
        : isEn
          ? `Paused "${rule.name}"`
          : `已停用规则「${rule.name}」`
    );
  };

  const handleMoveRule = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= routingRules.length) return;
    const copy = [...routingRules];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    await persistRules(copy, isEn ? 'Rule priority order updated' : '规则优先级顺序已调整');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const nextRules = routingRules.filter((r) => r.id !== deleteTarget.id);
    const removedName = deleteTarget.name;
    setDeleteTarget(null);
    await persistRules(
      nextRules,
      isEn ? `Deleted rule "${removedName}"` : `已删除规则「${removedName}」`
    );
  };

  const formatSourceLabel = (src: RoutingMatchSource) => {
    const found = SOURCE_OPTIONS.find((o) => o.value === src);
    return found ? (isEn ? found.en : found.zh) : src;
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Notification Routing Rules' : '通知路由与分流规则'}
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {isEn
              ? 'Route messages to specific channels (including Web Push / PWA) by content keywords, ingestion method, source tag, or priority.'
              : '按内容关键词、接入方式、来源标签与优先级将通知精准投递到指定渠道（含已配置的 Web Push / PWA）。'}
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          {isEn ? 'Add Rule' : '新增规则'}
        </button>
      </div>

      {/* Configured Channels Overview (explicitly shows PWA / Web Push) */}
      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            {isEn
              ? `Available Channels (${enabledChannels.length}/${allowedChannels.length} enabled)`
              : `当前可用通知渠道（已启用 ${enabledChannels.length}/${allowedChannels.length}）`}
          </span>
          <button
            type="button"
            onClick={onJumpToWebPush}
            className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap dark:text-blue-400"
          >
            <Bell className="h-3 w-3" />
            {isEn ? `Web Push (${webPushDeviceCount})` : `Web Push 设备 (${webPushDeviceCount})`}
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {allowedChannels.map((ch) => (
            <span
              key={ch.id}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] ${
                ch.enabled
                  ? 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  : 'border-dashed border-slate-200 bg-slate-100/60 text-slate-400 dark:border-slate-800 dark:bg-slate-900/40'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${ch.enabled ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              <span>{ch.name}</span>
              {ch.type === 'webpush' && (
                <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400">
                  PWA·{webPushDeviceCount}
                </span>
              )}
            </span>
          ))}
        </div>
      </div>

      {/* Rules List */}
      <div className="mt-4 space-y-2.5">
        {routingRules.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/50 p-5 text-center dark:border-slate-700 dark:bg-slate-950/30">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              {isEn ? 'No custom routing rules yet' : '尚未配置自定义路由规则'}
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {isEn
                ? 'All incoming notifications will automatically deliver to all enabled channels by default.'
                : '当前所有通知将默认自动投递到全部已启用渠道；如需按关键词或接入方式分流，可点击右上角新增规则。'}
            </p>
          </div>
        ) : (
          routingRules.map((rule, idx) => (
            <div
              key={rule.id}
              className={`rounded-lg border p-3.5 transition-colors ${
                rule.enabled
                  ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/40'
                  : 'border-slate-200/70 bg-slate-50/50 opacity-65 dark:border-slate-800/70 dark:bg-slate-950/20'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-slate-400">#{idx + 1}</span>
                    <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {rule.name}
                    </span>
                    {rule.stopOnMatch && (
                      <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400">
                        {isEn ? 'STOP' : '命中终止'}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                    <div>
                      <span className="text-slate-400">{isEn ? 'Sources: ' : '接入方式：'}</span>
                      {rule.matchSources.map(formatSourceLabel).join(' / ')}
                      {rule.matchSourceTag ? ` · Tag: ${rule.matchSourceTag}` : ''}
                    </div>
                    {rule.matchKeywords.length > 0 && (
                      <div>
                        <span className="text-slate-400">{isEn ? 'Keywords: ' : '关键词：'}</span>
                        <span className="font-mono text-slate-800 dark:text-slate-200">
                          {rule.matchKeywords.join(', ')}
                        </span>
                      </div>
                    )}
                    {rule.matchPriorities && rule.matchPriorities.length > 0 && (
                      <div>
                        <span className="text-slate-400">{isEn ? 'Priority: ' : '优先级：'}</span>
                        <span className="font-mono uppercase">{rule.matchPriorities.join(', ')}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-slate-400">{isEn ? 'Deliver to: ' : '投递渠道：'}</span>
                      <span className="font-medium text-blue-700 dark:text-blue-400">
                        {rule.targetChannelIds
                          .map((cid) => channelMap.get(cid)?.name || cid)
                          .join('、')}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={isEn ? 'Move up' : '上移'}
                    disabled={idx === 0 || saving}
                    onClick={() => handleMoveRule(idx, -1)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={isEn ? 'Move down' : '下移'}
                    disabled={idx === routingRules.length - 1 || saving}
                    onClick={() => handleMoveRule(idx, 1)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={isEn ? 'Edit rule' : '编辑规则'}
                    disabled={saving}
                    onClick={() => openEditModal(rule)}
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-800"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={isEn ? 'Delete rule' : '删除规则'}
                    disabled={saving}
                    onClick={() => setDeleteTarget(rule)}
                    className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <label className="ml-1 inline-flex cursor-pointer items-center">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      disabled={saving}
                      onChange={() => handleToggleRuleEnabled(rule)}
                      aria-label={rule.name}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </label>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Default Fallback Guarantee */}
      <div className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-3 text-[11px] text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-200">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>
          {isEn
            ? 'Default Fallback: If no routing rule matches an incoming message, notify automatically delivers it to all enabled channels so no alert is missed.'
            : '兜底投递策略：若消息未命中上方任何一条启用规则，系统将默认向全部已启用通知渠道投递，确保重要消息绝不漏发。'}
        </span>
      </div>

      {/* Add / Edit Rule Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {editingRuleId
                  ? isEn
                    ? 'Edit Routing Rule'
                    : '编辑通知路由规则'
                  : isEn
                    ? 'New Routing Rule'
                    : '新增通知路由规则'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Rule Name' : '规则名称'}
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder={isEn ? 'e.g. Production DB Alerts -> Web Push + Feishu' : '例如：核心告警仅推送桌面 Web Push + 飞书'}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Match Ingestion Methods' : '匹配接入方式'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {SOURCE_OPTIONS.map((opt) => {
                    const active = form.matchSources.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleSource(opt.value)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                        }`}
                      >
                        {isEn ? opt.en : opt.zh}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Content / Title Keywords (comma)' : '内容/标题关键词（逗号分隔，留空不限）'}
                  </label>
                  <input
                    type="text"
                    value={form.keywordsText}
                    onChange={(e) => setForm((p) => ({ ...p, keywordsText: e.target.value }))}
                    placeholder="mysql, error, 告警, disk"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Source / App Tag (optional)' : '来源系统标签（可选，如 grafana / github）'}
                  </label>
                  <input
                    type="text"
                    value={form.matchSourceTag}
                    onChange={(e) => setForm((p) => ({ ...p, matchSourceTag: e.target.value }))}
                    placeholder="grafana / uptime-kuma / nas"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Match Priorities (leave empty for any)' : '匹配优先级（不勾选则匹配全部优先级）'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {PRIORITY_OPTIONS.map((p) => {
                    const active = form.matchPriorities.includes(p.value);
                    return (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => togglePriority(p.value)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                            : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                        }`}
                      >
                        {isEn ? p.en : p.zh}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Target Notification Channels (at least 1)' : '命中后投递到的目标渠道（至少选 1 个）'}
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {allowedChannels.map((ch) => {
                    const checked = form.targetChannelIds.includes(ch.id);
                    return (
                      <label
                        key={ch.id}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border p-2.5 text-xs ${
                          checked
                            ? 'border-blue-500 bg-blue-50/60 dark:border-blue-500 dark:bg-blue-950/30'
                            : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-900 dark:text-slate-100">{ch.name}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {getChannelLabel(ch.type, locale)}
                            {!ch.enabled ? (isEn ? ' · Disabled' : ' · 已停用') : ''}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTargetChannel(ch.id)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.stopOnMatch}
                  onChange={(e) => setForm((p) => ({ ...p, stopOnMatch: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>
                  {isEn
                    ? 'Stop evaluating subsequent rules after this rule matches'
                    : '命中本条规则后停止继续匹配后续规则'}
                </span>
              </label>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-md border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {isEn ? 'Cancel' : '取消'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {editingRuleId ? (isEn ? 'Save Changes' : '保存规则修改') : isEn ? 'Create Rule' : '添加规则'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Rule Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Delete Routing Rule?' : '确认删除路由规则？'}
            </h3>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              {isEn
                ? `Are you sure you want to delete "${deleteTarget.name}"? Unmatched notifications will still fall back to all enabled channels.`
                : `确定要删除规则「${deleteTarget.name}」吗？删除后未命中规则的消息仍将默认投递至全部已启用渠道。`}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {isEn ? 'Cancel' : '取消'}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                {isEn ? 'Delete' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
