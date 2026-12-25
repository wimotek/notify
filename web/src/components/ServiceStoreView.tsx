import React, { useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  Code2,
  Copy,
  Filter,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  Puzzle,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import type {
  ServiceCapabilityDef,
  ServiceCapabilityType,
  ServiceCategory,
  ServiceDefinition,
  ServiceVisibility,
  StandardServiceManifestInput,
} from '../types/automation';
import type { Locale, ToastType } from '../types/notify';
import { apiRequest, ApiError } from '../lib/api';
import {
  buildCustomServiceDevPrompt,
  buildStandardCapabilityEndpoint,
  CAPABILITY_TYPE_DEFAULTS,
  type ServiceDevTargetStack,
} from '../lib/serviceProtocol';

interface ServiceStoreViewProps {
  locale: Locale;
  services: ServiceDefinition[];
  currentUserId: string;
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
  onUseServiceInApplet: (service: ServiceDefinition) => void;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const CATEGORY_TABS: Array<{ id: 'all' | ServiceCategory; zh: string; en: string }> = [
  { id: 'all', zh: '全部服务', en: 'All Services' },
  { id: 'schedule_calendar', zh: '日历与定时', en: 'Calendar' },
  { id: 'official_core', zh: '接入服务', en: 'Core Triggers' },
  { id: 'notification_action', zh: '通知执行', en: 'Notify Actions' },
  { id: 'ai_intelligence', zh: 'AI 与过滤', en: 'AI & Filters' },
  { id: 'monitoring_devops', zh: 'HTTP 与监控', en: 'HTTP & DevOps' },
  { id: 'community_custom', zh: '自定义与共享', en: 'Custom & Shared' },
];

const CAPABILITY_META: Record<ServiceCapabilityType, { zh: string; en: string; toneClass: string }> = {
  trigger: { zh: 'Trigger 触发器', en: 'Trigger', toneClass: 'text-blue-700 dark:text-blue-400' },
  query: { zh: 'Query 查询器', en: 'Query', toneClass: 'text-cyan-700 dark:text-cyan-400' },
  filter: { zh: 'Filter 条件过滤', en: 'Filter', toneClass: 'text-amber-700 dark:text-amber-400' },
  ai: { zh: 'AI 智能处理', en: 'AI Step', toneClass: 'text-indigo-700 dark:text-indigo-400' },
  action: { zh: 'Action 执行动作', en: 'Action', toneClass: 'text-emerald-700 dark:text-emerald-400' },
};

export function renderServiceIcon(iconKey: string, className = 'h-4 w-4') {
  switch (iconKey) {
    case 'calendar':
      return <Calendar className={className} aria-hidden="true" />;
    case 'key':
      return <KeyRound className={className} aria-hidden="true" />;
    case 'webhook':
      return <Webhook className={className} aria-hidden="true" />;
    case 'mail':
      return <Mail className={className} aria-hidden="true" />;
    case 'terminal':
      return <Terminal className={className} aria-hidden="true" />;
    case 'sparkles':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'filter':
      return <Filter className={className} aria-hidden="true" />;
    case 'bell':
      return <Bell className={className} aria-hidden="true" />;
    case 'smartphone':
      return <Smartphone className={className} aria-hidden="true" />;
    case 'message':
      return <MessageSquare className={className} aria-hidden="true" />;
    case 'globe':
      return <Globe className={className} aria-hidden="true" />;
    default:
      return <Puzzle className={className} aria-hidden="true" />;
  }
}

export function ServiceStoreView({
  locale,
  services,
  currentUserId,
  isAdmin,
  onRefresh,
  onUseServiceInApplet,
  onNotify,
}: ServiceStoreViewProps) {
  const isEn = locale === 'en-US';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://notify.example.com';

  // Store filters
  const [category, setCategory] = useState<'all' | ServiceCategory>('all');
  const [capFilter, setCapFilter] = useState<'all' | ServiceCapabilityType>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'official' | 'mine' | 'shared'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Inspect service modal
  const [inspectSvc, setInspectSvc] = useState<ServiceDefinition | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ServiceDefinition | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Submit custom service modal (Visual Form / Manifest JSON / AI Dev Prompt Studio)
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitTab, setSubmitTab] = useState<'visual' | 'json' | 'ai_prompt'>('visual');

  // Visual form state
  const [slug, setSlug] = useState('');
  const [nameZh, setNameZh] = useState('');
  const [descriptionZh, setDescriptionZh] = useState('');
  const [svcCategory, setSvcCategory] = useState<ServiceCategory>('community_custom');
  const [baseUrl, setBaseUrl] = useState('');
  const [authType, setAuthType] = useState<StandardServiceManifestInput['authType']>('hmac_sha256');
  const [serviceVisibility, setServiceVisibility] = useState<ServiceVisibility>(isAdmin ? 'official' : 'shared');
  const [capType, setCapType] = useState<ServiceCapabilityType>('trigger');
  const [capId, setCapId] = useState(CAPABILITY_TYPE_DEFAULTS.trigger.id);
  const [capNameZh, setCapNameZh] = useState(CAPABILITY_TYPE_DEFAULTS.trigger.nameZh);
  const [capDescZh, setCapDescZh] = useState(CAPABILITY_TYPE_DEFAULTS.trigger.descZh);
  const capEndpoint = buildStandardCapabilityEndpoint(capType, capId);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleCapTypeChange = (nextType: ServiceCapabilityType) => {
    const allDefaults = Object.values(CAPABILITY_TYPE_DEFAULTS);
    const target = CAPABILITY_TYPE_DEFAULTS[nextType];
    setCapType(nextType);
    if (!capId.trim() || allDefaults.some((d) => d.id === capId.trim())) {
      setCapId(target.id);
    }
    if (!capNameZh.trim() || allDefaults.some((d) => d.nameZh === capNameZh.trim())) {
      setCapNameZh(target.nameZh);
    }
    if (!capDescZh.trim() || allDefaults.some((d) => d.descZh === capDescZh.trim())) {
      setCapDescZh(target.descZh);
    }
  };

  // JSON manifest import state
  const [manifestJson, setManifestJson] = useState(
    JSON.stringify(
      {
        protocolVersion: '1.0',
        slug: 'github_release_watcher',
        nameZh: 'GitHub Release 订阅服务',
        nameEn: 'GitHub Release Watcher',
        descriptionZh: '监听开源仓库新版本发布并提取 Release Notes，支持分享给团队复用。',
        category: 'community_custom',
        icon: 'globe',
        visibility: 'shared',
        authType: 'hmac_sha256',
        baseUrl: 'https://releases-bridge.example.com',
        tags: ['github', 'release', 'devops'],
        capabilities: [
          {
            id: 'on_new_release',
            type: 'trigger',
            nameZh: '新版本发布触发',
            nameEn: 'On New Release',
            descriptionZh: '仓库发布新 Tag 时触发 Notify 编排',
            descriptionEn: 'Fires when a new repository tag is published',
            endpointPath: '/v1/triggers/release',
            httpMethod: 'POST',
            configSchema: [
              { key: 'repo', labelZh: '仓库路径 (owner/repo)', labelEn: 'Repository', type: 'string', required: true },
            ],
            outputIngredients: [
              { key: 'trigger.title', labelZh: '版本号标题', labelEn: 'Release Title', example: 'v2.5.0 Released' },
              { key: 'trigger.content', labelZh: '更新日志', labelEn: 'Changelog', example: '新增农历调度支持' },
            ],
          },
        ],
      },
      null,
      2
    )
  );
  const [jsonValidation, setJsonValidation] = useState<{ valid: boolean; errors: string[]; warnings: string[] } | null>(
    null
  );

  // AI Developer Prompt Studio state
  const [promptFocus, setPromptFocus] = useState<'full' | ServiceCapabilityType>('full');
  const [promptStack, setPromptStack] = useState<ServiceDevTargetStack>('nodejs_express');
  const [promptIdea, setPromptIdea] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const generatedPrompt = useMemo(
    () =>
      buildCustomServiceDevPrompt({
        origin,
        lang: isEn ? 'en-US' : 'zh-CN',
        capabilityFocus: promptFocus,
        stack: promptStack,
        serviceIdea: promptIdea,
      }),
    [origin, isEn, promptFocus, promptStack, promptIdea]
  );

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return services.filter((s) => {
      if (category !== 'all' && s.category !== category) return false;
      if (capFilter !== 'all' && !s.capabilities.some((c) => c.type === capFilter)) return false;
      if (sourceFilter === 'official' && !s.isOfficial) return false;
      if (sourceFilter === 'mine' && s.authorId !== currentUserId) return false;
      if (sourceFilter === 'shared' && s.visibility !== 'shared') return false;
      if (q) {
        const hay = [
          s.nameZh,
          s.nameEn,
          s.slug,
          s.descriptionZh,
          s.descriptionEn,
          s.authorName,
          ...s.tags,
          ...s.capabilities.map((c) => `${c.type} ${c.nameZh} ${c.nameEn}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [services, category, capFilter, sourceFilter, searchQuery, currentUserId]);

  const capabilityStats = useMemo(() => {
    const counts: Record<ServiceCapabilityType, number> = {
      trigger: 0,
      query: 0,
      filter: 0,
      ai: 0,
      action: 0,
    };
    for (const s of services) {
      for (const c of s.capabilities) {
        counts[c.type] = (counts[c.type] || 0) + 1;
      }
    }
    return counts;
  }, [services]);

  const handleCopyPrompt = () => {
    navigator.clipboard?.writeText(generatedPrompt).catch(() => undefined);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 1800);
    onNotify('info', isEn ? 'Developer AI prompt copied' : '已复制 Service 开发者 AI 提示词');
  };

  const handleValidateJson = async () => {
    try {
      const parsed = JSON.parse(manifestJson);
      const res = await apiRequest<{ valid: boolean; errors: string[]; warnings: string[] }>('/api/services/validate', {
        method: 'POST',
        body: parsed,
      });
      setJsonValidation(res);
      onNotify('success', isEn ? 'Manifest valid (Protocol v1.0)' : 'Manifest 校验通过（符合 Protocol v1.0 标准）');
    } catch (err) {
      if (err instanceof ApiError && err.payload && typeof err.payload === 'object') {
        const p = err.payload as { errors?: string[]; warnings?: string[] };
        setJsonValidation({ valid: false, errors: p.errors || [err.message], warnings: p.warnings || [] });
      } else {
        setJsonValidation({
          valid: false,
          errors: [err instanceof Error ? err.message : 'Invalid JSON syntax'],
          warnings: [],
        });
      }
    }
  };

  const handleSubmitVisual = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
    const cap: ServiceCapabilityDef = {
      id: capId.trim().toLowerCase() || 'default_cap',
      type: capType,
      nameZh: capNameZh.trim() || '自定义能力',
      nameEn: capNameZh.trim() || 'Custom Capability',
      descriptionZh: capDescZh.trim() || descriptionZh.trim(),
      descriptionEn: capDescZh.trim() || descriptionZh.trim(),
      endpointPath: buildStandardCapabilityEndpoint(capType, capId),
      httpMethod: 'POST',
      configSchema: [
        {
          key: 'target',
          labelZh: '目标参数 / 规则标识',
          labelEn: 'Target Parameter',
          type: 'string',
          required: false,
          placeholderZh: '例如：项目 ID / 主题名',
          placeholderEn: 'e.g. topic or resource id',
        },
      ],
      outputIngredients: [
        { key: `${capType === 'trigger' ? 'trigger' : capType}.title`, labelZh: '输出标题', labelEn: 'Title', example: '自定义事件' },
        { key: `${capType === 'trigger' ? 'trigger' : capType}.content`, labelZh: '输出正文', labelEn: 'Content', example: '来自自定义 Service' },
      ],
    };

    const payload: StandardServiceManifestInput = {
      protocolVersion: '1.0',
      slug: cleanSlug,
      nameZh: nameZh.trim(),
      nameEn: nameZh.trim(),
      descriptionZh: descriptionZh.trim(),
      descriptionEn: descriptionZh.trim(),
      category: svcCategory,
      icon: 'puzzle',
      visibility: isAdmin ? serviceVisibility : serviceVisibility === 'official' ? 'shared' : serviceVisibility,
      version: '1.0.0',
      tags: [serviceVisibility === 'official' ? 'official' : 'custom', capType],
      authType,
      baseUrl: baseUrl.trim() || undefined,
      capabilities: [cap],
    };

    setSubmitting(true);
    try {
      await apiRequest('/api/services', { method: 'POST', body: payload });
      onNotify(
        'success',
        isEn ? `Service "${payload.nameZh}" created` : `服务「${payload.nameZh}」已创建`,
        payload.visibility === 'official'
          ? isEn
            ? 'Published as Official Service'
            : '已作为官方服务上线'
          : payload.visibility === 'shared'
            ? isEn
              ? 'Published to Community Shared Store'
              : '已公开分享至服务商店'
            : isEn
              ? 'Saved privately to your workspace'
              : '已保存为私有服务'
      );
      setSlug('');
      setNameZh('');
      setDescriptionZh('');
      setBaseUrl('');
      setSubmitOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to submit service');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitJson = async () => {
    setFormError(null);
    setSubmitting(true);
    try {
      const parsed = JSON.parse(manifestJson);
      await apiRequest('/api/services', { method: 'POST', body: parsed });
      onNotify('success', isEn ? 'Manifest Service registered' : '已通过标准 Manifest JSON 提交服务');
      setSubmitOpen(false);
      setJsonValidation(null);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to submit JSON manifest');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangeVisibility = async (svc: ServiceDefinition, nextVis: ServiceVisibility) => {
    try {
      await apiRequest(`/api/services/${svc.id}/share`, {
        method: 'POST',
        body: { visibility: nextVis },
      });
      onNotify(
        'success',
        nextVis === 'official'
          ? isEn
            ? `Set "${svc.nameEn}" as Official`
            : `已将「${svc.nameZh}」设为官方服务`
          : nextVis === 'shared'
            ? isEn
              ? `Shared "${svc.nameEn}" to Service Store`
              : `已将「${svc.nameZh}」公开分享至服务商店`
            : isEn
              ? `Set "${svc.nameEn}" to Private`
              : `已将「${svc.nameZh}」设为仅自己可见`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update visibility');
    }
  };

  const handleCloneService = async (svc: ServiceDefinition) => {
    try {
      await apiRequest(`/api/services/${svc.id}/clone`, { method: 'POST' });
      onNotify('success', isEn ? `Cloned "${svc.nameEn}"` : `已克隆「${svc.nameZh}」到我的服务`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to clone service');
    }
  };

  const handleConfirmDeleteService = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/services/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify('info', isEn ? `Deleted "${deleteTarget.nameEn}"` : `已删除服务「${deleteTarget.nameZh}」`);
      if (inspectSvc?.id === deleteTarget.id) setInspectSvc(null);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete service');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {isEn ? 'Service Store' : '服务商店'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {isEn
              ? 'Standardized Trigger, Query, Filter, AI, and Action services. Admins publish Official services; users create and share custom services.'
              : '基于 Notify Service Protocol v1.0 标准，涵盖 Trigger / Query / Filter / AI / Action 五类能力；管理员可创建官方服务，用户可创建并分享自定义服务。'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSubmitTab('ai_prompt');
              setSubmitOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            {isEn ? 'AI Developer Prompt' : '开发者 AI 提示词'}
          </button>
          <button
            type="button"
            data-testid="create-service-btn"
            onClick={() => {
              setSubmitTab('visual');
              setServiceVisibility(isAdmin ? 'official' : 'shared');
              setFormError(null);
              setSubmitOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {isAdmin
              ? isEn
                ? 'Create Service'
                : '创建服务'
              : isEn
                ? 'Submit Custom Service'
                : '创建自定义服务'}
          </button>
        </div>
      </div>

      {/* 5-Capability Standard Architecture Strip */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {(
          [
            {
              type: 'trigger',
              descZh: '事件与定时源头（日历/农历、Push Key、Webhook）',
              descEn: 'Event & schedule starters',
            },
            {
              type: 'query',
              descZh: '上下文数据查询（农历信息、HTTP JSON API）',
              descEn: 'Contextual data enrichment',
            },
            {
              type: 'filter',
              descZh: '条件过滤、关键词路由与静默时段控制',
              descEn: 'Keyword, priority & quiet hours',
            },
            {
              type: 'ai',
              descZh: '智能摘要、风险分级、翻译与改写',
              descEn: 'Summarize, classify & translate',
            },
            {
              type: 'action',
              descZh: '多渠道推送、SMTP 容灾邮件、Web Push、回调',
              descEn: 'Multi-channel notify & webhooks',
            },
          ] as Array<{ type: ServiceCapabilityType; descZh: string; descEn: string }>
        ).map((item) => {
          const meta = CAPABILITY_META[item.type];
          const active = capFilter === item.type;
          return (
            <button
              key={item.type}
              type="button"
              onClick={() => setCapFilter((prev) => (prev === item.type ? 'all' : item.type))}
              className={`rounded-lg border p-3.5 text-left transition-colors ${
                active
                  ? 'border-blue-600 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/30'
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-semibold ${meta.toneClass}`}>{isEn ? meta.en : meta.zh}</span>
                <span className="font-mono text-xs font-bold text-slate-900 tabular-nums dark:text-slate-100">
                  {capabilityStats[item.type]}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {isEn ? item.descEn : item.descZh}
              </p>
            </button>
          );
        })}
      </section>

      {/* Search & Category Filter Bar */}
      <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label={isEn ? 'Search services' : '搜索服务名称、能力或标签'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isEn ? 'Search calendar, lunar, webhook, AI, custom...' : '搜索服务名称、农历、Webhook、AI、标签...'}
              className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {(
              [
                { id: 'all', zh: '全部来源', en: 'All' },
                { id: 'official', zh: '官方', en: 'Official' },
                { id: 'mine', zh: '我创建的', en: 'Mine' },
                { id: 'shared', zh: '社区共享', en: 'Shared' },
              ] as const
            ).map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => setSourceFilter(src.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  sourceFilter === src.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {isEn ? src.en : src.zh}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
          {CATEGORY_TABS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                category === cat.id
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
              }`}
            >
              {isEn ? cat.en : cat.zh}
            </button>
          ))}
          {capFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setCapFilter('all')}
              className="ml-auto text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {isEn ? `Clear filter: ${capFilter}` : `清除能力筛选：${CAPABILITY_META[capFilter].zh}`}
            </button>
          )}
        </div>
      </section>

      {/* Service Grid */}
      {filteredServices.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            {isEn ? 'No matching services found' : '未找到匹配的服务'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {isEn
              ? 'Try clearing search filters or submit your own custom service using the standard protocol.'
              : '可调整筛选条件，或使用 Notify Service Protocol v1.0 快速提交自定义服务。'}
          </p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setCapFilter('all');
              setSourceFilter('all');
              setSearchQuery('');
            }}
            className="mt-4 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {isEn ? 'Reset Filters' : '重置筛选条件'}
          </button>
        </div>
      ) : (
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="service-store-grid">
          {filteredServices.map((svc) => {
            const capTypes = Array.from(new Set(svc.capabilities.map((c) => c.type)));
            const isMine = svc.authorId === currentUserId;
            const canManage = isAdmin || (!svc.isOfficial && isMine);
            return (
              <article
                key={svc.id}
                data-testid={`service-card-${svc.id}`}
                className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {renderServiceIcon(svc.icon, 'h-4 w-4')}
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {isEn ? svc.nameEn : svc.nameZh}
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span
                            className={
                              svc.isOfficial
                                ? 'font-semibold text-blue-700 dark:text-blue-400'
                                : svc.visibility === 'shared'
                                  ? 'font-medium text-emerald-700 dark:text-emerald-400'
                                  : ''
                            }
                          >
                            {svc.isOfficial
                              ? isEn
                                ? 'Official'
                                : '官方'
                              : svc.visibility === 'shared'
                                ? isEn
                                  ? 'Shared'
                                  : '社区共享'
                                : isEn
                                  ? 'Private'
                                  : '私有'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">v{svc.version}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{svc.installCount.toLocaleString()} {isEn ? 'uses' : '次组合'}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {isEn ? svc.descriptionEn : svc.descriptionZh}
                  </p>

                  {/* Clean unboxed capability metadata */}
                  <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-100 pt-3 text-[11px] dark:border-slate-800">
                    {capTypes.map((ct, idx) => (
                      <React.Fragment key={ct}>
                        {idx > 0 && (
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            /
                          </span>
                        )}
                        <span className={`font-medium ${CAPABILITY_META[ct].toneClass}`}>
                          {isEn ? CAPABILITY_META[ct].en : CAPABILITY_META[ct].zh}
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onUseServiceInApplet(svc)}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-700"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      {isEn ? 'Use in Applet' : '组合应用'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectSvc(svc)}
                      className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      {isEn ? 'Spec' : '接口规范'}
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {canManage && isAdmin ? (
                      <>
                        <select
                          aria-label={`Change visibility for ${svc.nameZh}`}
                          value={svc.visibility}
                          onChange={(e) => handleChangeVisibility(svc, e.target.value as ServiceVisibility)}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <option value="official">{isEn ? 'Official' : '官方'}</option>
                          <option value="shared">{isEn ? 'Shared' : '社区共享'}</option>
                          <option value="private">{isEn ? 'Private' : '私有'}</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(svc)}
                          aria-label={`Delete ${svc.nameZh}`}
                          className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600 dark:border-slate-700 dark:text-slate-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : canManage ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleChangeVisibility(svc, svc.visibility === 'shared' ? 'private' : 'shared')}
                          aria-label={
                            svc.visibility === 'shared'
                              ? `Unshare ${svc.nameZh}`
                              : `Share ${svc.nameZh} publicly`
                          }
                          title={svc.visibility === 'shared' ? '取消公开分享' : '分享到服务商店'}
                          className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                            svc.visibility === 'shared'
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400'
                              : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(svc)}
                          aria-label={`Delete ${svc.nameZh}`}
                          className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600 dark:border-slate-700 dark:text-slate-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      !svc.isOfficial &&
                      svc.visibility === 'shared' && (
                        <button
                          type="button"
                          onClick={() => handleCloneService(svc)}
                          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          {isEn ? 'Fork' : '克隆复用'}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Service Standard Interface Detail Modal */}
      {inspectSvc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={inspectSvc.nameZh}
            className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                  {isEn ? inspectSvc.nameEn : inspectSvc.nameZh}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono">{inspectSvc.slug}</span>
                  <span aria-hidden="true">·</span>
                  <span>Protocol v{inspectSvc.protocolVersion}</span>
                  <span aria-hidden="true">·</span>
                  <span>Auth: {inspectSvc.authType}</span>
                  <span aria-hidden="true">·</span>
                  <span>Author: {inspectSvc.authorName}</span>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close service specification"
                onClick={() => setInspectSvc(null)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {isEn ? inspectSvc.descriptionEn : inspectSvc.descriptionZh}
              </p>

              {inspectSvc.baseUrl && (
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                  Base URL: {inspectSvc.baseUrl}
                </div>
              )}

              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isEn ? 'Exposed Standard Capabilities & Ingredients' : '标准能力接口与模板输出变量 (Ingredients)'}
                </h3>
                {inspectSvc.capabilities.map((cap) => (
                  <div
                    key={cap.id}
                    className="rounded-lg border border-slate-200 p-4 dark:border-slate-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {isEn ? cap.nameEn : cap.nameZh}
                      </span>
                      <span className={`font-mono text-[11px] font-semibold ${CAPABILITY_META[cap.type].toneClass}`}>
                        {cap.type.toUpperCase()} · {cap.id}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {isEn ? cap.descriptionEn : cap.descriptionZh}
                    </p>
                    {cap.endpointPath && (
                      <div className="mt-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {cap.httpMethod || 'POST'} {cap.endpointPath}
                      </div>
                    )}
                    {cap.outputIngredients.length > 0 && (
                      <div className="mt-2.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {isEn ? 'Output Template Ingredients:' : '输出模板变量：'}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-blue-700 dark:text-blue-400">
                          {cap.outputIngredients.map((ing) => (
                            <span key={ing.key}>
                              {`{{${ing.key}}}`} ({isEn ? ing.labelEn : ing.labelZh})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setInspectSvc(null)}
                className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {isEn ? 'Close' : '关闭'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = inspectSvc;
                  setInspectSvc(null);
                  onUseServiceInApplet(target);
                }}
                className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                {isEn ? 'Use in Applet Composer' : '使用此服务创建应用组合'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submit Custom Service & AI Developer Prompt Studio Modal */}
      {submitOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isEn ? 'Submit Custom Service & AI Developer Studio' : '提交自定义 Service 与开发者 AI 提示词工坊'}
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                  {isEn ? 'Custom Service Studio (Protocol v1.0)' : '自定义 Service 开发、提交与分享工坊'}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {isEn
                    ? 'Register your own Trigger/Query/Filter/AI/Action service visually, via Manifest JSON, or generate an AI prompt to build it.'
                    : '遵循 Notify Service Protocol v1.0 标准，支持可视化提交、Manifest JSON 导入校验、公开分享到商店，以及一键生成开发者 AI 提示词。'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close custom service modal"
                onClick={() => setSubmitOpen(false)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Mode tabs */}
            <div className="mt-4 inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(
                [
                  { id: 'visual', label: isEn ? 'Visual Builder' : '可视化表单提交', icon: Plus },
                  { id: 'json', label: isEn ? 'Manifest JSON Import' : '标准 Manifest JSON 导入', icon: Code2 },
                  { id: 'ai_prompt', label: isEn ? 'AI Developer Prompt' : '开发者 AI 提示词工坊', icon: Sparkles },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setSubmitTab(tab.id);
                      setFormError(null);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      submitTab === tab.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {formError && (
              <div className="mt-4 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                {formError}
              </div>
            )}

            {submitTab === 'visual' && (
              <form onSubmit={handleSubmitVisual} className="mt-5 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="svc-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isEn ? 'Service Name *' : '服务名称 *'}
                    </label>
                    <input
                      id="svc-name"
                      type="text"
                      required
                      value={nameZh}
                      onChange={(e) => setNameZh(e.target.value)}
                      placeholder={isEn ? 'e.g. Stripe Payment Monitor' : '例如：订单支付异动监控 / Jira 工单服务'}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="svc-slug" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isEn ? 'Unique Slug *' : '唯一标识 Slug *'}
                    </label>
                    <input
                      id="svc-slug"
                      type="text"
                      required
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      placeholder="stripe_payment_hook"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="svc-desc" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Description *' : '服务功能简介 *'}
                  </label>
                  <textarea
                    id="svc-desc"
                    rows={2}
                    required
                    value={descriptionZh}
                    onChange={(e) => setDescriptionZh(e.target.value)}
                    placeholder={isEn ? 'Describe what triggers, queries, AI steps, or actions this service provides...' : '描述该服务提供的触发、查询、AI 或执行能力...'}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="svc-cat" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isEn ? 'Category' : '商店分类'}
                    </label>
                    <select
                      id="svc-cat"
                      value={svcCategory}
                      onChange={(e) => setSvcCategory(e.target.value as ServiceCategory)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {CATEGORY_TABS.filter((c) => c.id !== 'all').map((c) => (
                        <option key={c.id} value={c.id}>
                          {isEn ? c.en : c.zh}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="svc-auth" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isEn ? 'Auth Protocol' : '接口鉴权协议'}
                    </label>
                    <select
                      id="svc-auth"
                      value={authType}
                      onChange={(e) => setAuthType(e.target.value as StandardServiceManifestInput['authType'])}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="hmac_sha256">HMAC-SHA256 签名（推荐）</option>
                      <option value="bearer">Bearer Token</option>
                      <option value="api_key">API Key</option>
                      <option value="none">无鉴权（内置沙盒）</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="svc-url" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isEn ? 'Service Base URL (optional)' : '服务接口根地址（可选）'}
                    </label>
                    <input
                      id="svc-url"
                      type="url"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.example.com"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Primary capability block */}
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/40">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {isEn ? 'Primary Capability Definition' : '核心能力接口定义'}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="cap-type" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        {isEn ? 'Capability Type' : '能力类型'}
                      </label>
                      <select
                        id="cap-type"
                        value={capType}
                        onChange={(e) => handleCapTypeChange(e.target.value as ServiceCapabilityType)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="trigger">Trigger 触发器</option>
                        <option value="query">Query 查询器</option>
                        <option value="filter">Filter 条件过滤</option>
                        <option value="ai">AI 智能处理器</option>
                        <option value="action">Action 执行动作</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cap-id" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        {isEn ? 'Capability ID' : '能力 ID'}
                      </label>
                      <input
                        id="cap-id"
                        type="text"
                        value={capId}
                        onChange={(e) => setCapId(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="cap-path" className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        <Lock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                        <span>{isEn ? 'Standard Endpoint Path (Fixed)' : '标准接口路径（协议固定）'}</span>
                      </label>
                      <input
                        id="cap-path"
                        type="text"
                        value={capEndpoint}
                        readOnly
                        aria-readonly="true"
                        tabIndex={-1}
                        title={isEn ? 'Fixed by Notify Service Protocol v1.0' : '由平台协议按「能力类型 + 能力 ID」自动生成，禁止手动修改'}
                        className="w-full cursor-not-allowed rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1.5 font-mono text-xs text-slate-500 select-all dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-400"
                      />
                      <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
                        {isEn
                          ? 'Auto-generated from Type + ID (read-only)'
                          : '随能力类型与能力 ID 自动生成，禁止手动修改'}
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="cap-name" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        {isEn ? 'Capability Display Name' : '能力展示名称'}
                      </label>
                      <input
                        id="cap-name"
                        type="text"
                        value={capNameZh}
                        onChange={(e) => setCapNameZh(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="cap-desc" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        {isEn ? 'Capability Description' : '能力说明'}
                      </label>
                      <input
                        id="cap-desc"
                        type="text"
                        value={capDescZh}
                        onChange={(e) => setCapDescZh(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/40">
                  <span className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {isEn ? 'Service Visibility' : '发布范围'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {isAdmin && (
                      <button
                        type="button"
                        data-testid="svc-vis-official"
                        onClick={() => setServiceVisibility('official')}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
                          serviceVisibility === 'official'
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {isEn ? 'Official Service (Admin)' : '官方服务（管理员）'}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="svc-vis-shared"
                      onClick={() => setServiceVisibility('shared')}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
                        serviceVisibility === 'shared'
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      {isEn ? 'Community Shared' : '公开分享到服务商店'}
                    </button>
                    <button
                      type="button"
                      data-testid="svc-vis-private"
                      onClick={() => setServiceVisibility('private')}
                      className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                        serviceVisibility === 'private'
                          ? 'border-slate-800 bg-slate-800 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                          : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      {isEn ? 'Private Only' : '仅自己可见'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSubmitOpen(false)}
                    className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    {isEn ? 'Cancel' : '取消'}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    {submitting ? (isEn ? 'Submitting...' : '提交中...') : isEn ? 'Submit Service' : '提交并注册服务'}
                  </button>
                </div>
              </form>
            )}

            {submitTab === 'json' && (
              <div className="mt-5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="manifest-json-editor" className="font-medium text-slate-700 dark:text-slate-300">
                    {isEn ? 'Notify Service Protocol v1.0 Manifest JSON' : '标准 Service Manifest JSON（支持多能力一次性提交）'}
                  </label>
                  <button
                    type="button"
                    onClick={handleValidateJson}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {isEn ? 'Validate Schema' : '校验标准格式'}
                  </button>
                </div>
                <textarea
                  id="manifest-json-editor"
                  rows={14}
                  value={manifestJson}
                  onChange={(e) => setManifestJson(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {jsonValidation && (
                  <div
                    className={`rounded-md border p-3 text-xs ${
                      jsonValidation.valid
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
                        : 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
                    }`}
                  >
                    {jsonValidation.valid
                      ? isEn
                        ? 'Schema valid! Ready to register.'
                        : '校验通过，符合 Notify Service Protocol v1.0 规范，可直接提交。'
                      : jsonValidation.errors.join(' · ')}
                  </div>
                )}
                <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSubmitOpen(false)}
                    className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    {isEn ? 'Cancel' : '取消'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSubmitJson}
                    className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    {submitting ? (isEn ? 'Submitting...' : '提交中...') : isEn ? 'Register from JSON' : '导入并注册 Service'}
                  </button>
                </div>
              </div>
            )}

            {submitTab === 'ai_prompt' && (
              <div className="mt-5 space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {isEn
                    ? 'Copy this tailored prompt to Cursor, Claude, or Gemini to generate a fully compliant Notify Service + Manifest JSON in seconds.'
                    : '选择目标能力类型与开发技术栈，一键生成包含完整 Protocol v1.0 契约、HMAC 验签规范与 Manifest 模板的 AI 提示词，直接交给 Cursor / Claude / Gemini 开发并提交。'}
                </p>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="ai-prompt-idea" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isEn ? 'What service do you want to build?' : '想开发的 Service 场景'}
                    </label>
                    <input
                      id="ai-prompt-idea"
                      type="text"
                      value={promptIdea}
                      onChange={(e) => setPromptIdea(e.target.value)}
                      placeholder={isEn ? 'e.g. Stock price alert & AI summary' : '例如：股价异动提醒 / 飞书审批同步'}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-prompt-focus" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isEn ? 'Capability Scope' : '能力类型范围'}
                    </label>
                    <select
                      id="ai-prompt-focus"
                      value={promptFocus}
                      onChange={(e) => setPromptFocus(e.target.value as 'full' | ServiceCapabilityType)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="full">{isEn ? 'Full (Trigger+Query+AI+Action)' : '完整多能力（Trigger+Query+AI+Action）'}</option>
                      <option value="trigger">Trigger 触发器</option>
                      <option value="query">Query 查询器</option>
                      <option value="filter">Filter 条件过滤</option>
                      <option value="ai">AI 智能处理器</option>
                      <option value="action">Action 执行动作</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ai-prompt-stack" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isEn ? 'Target Runtime / Output' : '目标开发栈'}
                    </label>
                    <select
                      id="ai-prompt-stack"
                      value={promptStack}
                      onChange={(e) => setPromptStack(e.target.value as ServiceDevTargetStack)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="nodejs_express">Node.js + Express (TS)</option>
                      <option value="python_fastapi">Python + FastAPI</option>
                      <option value="go_gin">Go + Gin</option>
                      <option value="cloudflare_worker">Cloudflare Workers</option>
                      <option value="manifest_json">{isEn ? 'Manifest JSON Only' : '仅生成标准 Manifest JSON'}</option>
                    </select>
                  </div>
                </div>

                <div className="relative">
                  <pre
                    data-testid="service-dev-ai-prompt"
                    className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                  >
                    {generatedPrompt}
                  </pre>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSubmitOpen(false)}
                    className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    {isEn ? 'Close' : '关闭'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    {copiedPrompt ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedPrompt
                      ? isEn
                        ? 'Copied!'
                        : '已复制提示词'
                      : isEn
                        ? 'Copy Developer AI Prompt'
                        : '一键复制开发者 AI 提示词'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isEn ? 'Confirm Delete Service' : '确认删除服务'}
          data-testid="confirm-delete-service-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                  {isEn ? 'Delete Service?' : '确认删除服务？'}
                </h3>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {isEn
                    ? `Are you sure you want to delete "${deleteTarget.nameEn}"? Existing applets using it may fail to run.`
                    : `确定要删除服务「${deleteTarget.nameZh}」吗？引用该服务的应用可能无法正常执行。`}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setDeleteTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {isEn ? 'Cancel' : '取消'}
              </button>
              <button
                type="button"
                disabled={deleting}
                data-testid="confirm-delete-service-btn"
                onClick={handleConfirmDeleteService}
                className="rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? (isEn ? 'Deleting...' : '删除中...') : isEn ? 'Delete' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
