import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  Trash2,
  Workflow,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AppletDefinition,
  AppletPipelineStep,
  AppletQuotaConfig,
  AppletQuotaExhaustedPolicy,
  AppletRunRecord,
  AppletTemplate,
  AutomationOverviewPayload,
  CalendarScheduleConfig,
  ServiceCapabilityDef,
  ServiceDefinition,
  ServiceFieldSchema,
  ServiceVisibility,
} from '../types/automation';
import type { Locale, ToastType } from '../types/notify';
import { apiRequest } from '../lib/api';
import { computeNextCalendarOccurrences, describeScheduleHuman } from '../lib/lunarCalendar';
import { createDefaultAppletQuota } from '../lib/presetCatalog';
import { CalendarScheduleEditor } from './CalendarScheduleEditor';
import { renderServiceIcon } from './ServiceStoreView';

interface AppletStudioViewProps {
  locale: Locale;
  overview: AutomationOverviewPayload | null;
  currentUserId: string;
  isAdmin: boolean;
  preselectedService: ServiceDefinition | null;
  onClearPreselectedService: () => void;
  onOpenServiceStore: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const DEFAULT_CALENDAR_CONFIG: CalendarScheduleConfig = {
  calendarSystem: 'lunar',
  recurrence: 'yearly',
  month: 8,
  dayOfMonth: 15,
  timeOfDay: '09:00',
  timezone: 'Asia/Shanghai',
  advanceDays: 0,
  isLeapMonth: false,
  reminderTitle: '农历重要日程提醒',
  reminderContent: '今天是设定的农历提醒日，请及时处理。',
};

const ALL_CHANNEL_OPTIONS = [
  { id: 'smtp', zh: 'SMTP 邮件', en: 'SMTP Email' },
  { id: 'webpush', zh: 'Web Push', en: 'Web Push' },
  { id: 'wecom', zh: '企业微信群机器人', en: 'WeCom Bot' },
  { id: 'wecom_app', zh: '企业微信应用消息', en: 'WeCom App' },
  { id: 'dingtalk', zh: '钉钉', en: 'DingTalk' },
  { id: 'feishu', zh: '飞书', en: 'Feishu' },
  { id: 'telegram', zh: 'Telegram', en: 'Telegram' },
  { id: 'slack', zh: 'Slack', en: 'Slack' },
  { id: 'bark', zh: 'Bark iOS', en: 'Bark iOS' },
  { id: 'pushplus', zh: 'PushPlus', en: 'PushPlus' },
  { id: 'webhook', zh: 'Webhook', en: 'Webhook' },
];

function isCalendarScheduleCapability(
  cap?: ServiceCapabilityDef | null,
  capabilityId?: string
): boolean {
  const id = cap?.id || capabilityId || '';
  if (id === 'calendar_schedule' || id === 'calendar_reminder_trigger') return true;
  return Boolean(cap?.configSchema?.some((f) => f.type === 'calendar_schedule'));
}

function buildDefaultConfig(cap?: ServiceCapabilityDef): Record<string, unknown> {
  if (!cap) return {};
  if (isCalendarScheduleCapability(cap)) {
    const today = new Date();
    const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return { schedule: { ...DEFAULT_CALENDAR_CONFIG, onceDate: todayYmd } };
  }
  const cfg: Record<string, unknown> = {};
  for (const field of cap.configSchema) {
    if (field.defaultValue !== undefined) {
      cfg[field.key] = field.defaultValue;
    } else if (field.type === 'select' && field.options && field.options.length > 0) {
      cfg[field.key] = field.options[0].value;
    } else if (field.type === 'boolean') {
      cfg[field.key] = false;
    } else if (field.type === 'channels' || field.key === 'channels') {
      cfg[field.key] = [];
    }
  }
  return cfg;
}

function getStepOrderLabel(stepIndex: number, isEn: boolean): string {
  const zhNums = ['一', '二', '三', '四', '五', '六'];
  if (isEn) return `Step ${stepIndex + 1}`;
  return `第${zhNums[stepIndex] || stepIndex + 1}步`;
}

export function AppletStudioView({
  locale,
  overview,
  currentUserId,
  isAdmin,
  preselectedService,
  onClearPreselectedService,
  onOpenServiceStore,
  onRefresh,
  onNotify,
}: AppletStudioViewProps) {
  const isEn = locale === 'en-US';
  const services = overview?.services || [];
  const applets = overview?.applets || [];
  const templates = overview?.templates || [];
  const recentRuns = overview?.recentRuns || [];
  const quotaSummary = overview?.quotaSummary;

  const [subTab, setSubTab] = useState<'applets' | 'templates' | 'runs'>('applets');
  const [appletSearch, setAppletSearch] = useState('');
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateSourceFilter, setTemplateSourceFilter] = useState<'all' | 'official' | 'shared' | 'mine'>('all');

  const [runningId, setRunningId] = useState<string | null>(null);
  const [usingTemplateId, setUsingTemplateId] = useState<string | null>(null);

  // Composer Modal State (supports creating/editing Applets AND creating Templates)
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<'applet' | 'template'>('applet');
  const [editingAppletId, setEditingAppletId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [templateVisibility, setTemplateVisibility] = useState<ServiceVisibility>('shared');
  const [triggerStep, setTriggerStep] = useState<AppletPipelineStep>({
    id: 'step_trigger',
    serviceId: 'svc_pushkey',
    capabilityId: 'on_pushkey_event',
    type: 'trigger',
    enabled: true,
    config: {},
  });
  const [middleSteps, setMiddleSteps] = useState<AppletPipelineStep[]>([]);
  const [actionSteps, setActionSteps] = useState<AppletPipelineStep[]>([
    {
      id: 'step_action_1',
      serviceId: 'svc_notify_router',
      capabilityId: 'dispatch_notify',
      type: 'action',
      enabled: true,
      config: {
        titleTemplate: '{{trigger.title}}',
        contentTemplate: '{{trigger.content}}',
        channels: [],
        priority: 'normal',
      },
    },
  ]);
  const [quota, setQuota] = useState<AppletQuotaConfig>(() => createDefaultAppletQuota());
  const [quotaExpanded, setQuotaExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Visual Service Picker expansion state inside IFTTT composer
  const [triggerPickerOpen, setTriggerPickerOpen] = useState(true);
  const [triggerPickerQuery, setTriggerPickerQuery] = useState('');
  const [openActionPickerId, setOpenActionPickerId] = useState<string | null>('step_action_1');
  const [actionPickerQuery, setActionPickerQuery] = useState('');

  // Quick "Publish Applet as Template" modal
  const [publishSourceApplet, setPublishSourceApplet] = useState<AppletDefinition | null>(null);
  const [publishName, setPublishName] = useState('');
  const [publishDesc, setPublishDesc] = useState('');
  const [publishVis, setPublishVis] = useState<ServiceVisibility>('shared');
  const [publishing, setPublishing] = useState(false);

  // In-app delete confirmation state (avoids blocked window.confirm)
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'applet'; item: AppletDefinition }
    | { kind: 'template'; item: AppletTemplate }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  const triggerServices = useMemo(
    () => services.filter((s) => s.capabilities.some((c) => c.type === 'trigger')),
    [services]
  );
  const middleServices = useMemo(
    () => services.filter((s) => s.capabilities.some((c) => c.type === 'query' || c.type === 'filter' || c.type === 'ai')),
    [services]
  );
  const actionServices = useMemo(
    () => services.filter((s) => s.capabilities.some((c) => c.type === 'action')),
    [services]
  );

  const activeAppletCount = useMemo(() => applets.filter((a) => a.enabled).length, [applets]);

  const getServiceById = (id: string) => services.find((s) => s.id === id);
  const getCapability = (serviceId: string, capId: string) =>
    getServiceById(serviceId)?.capabilities.find((c) => c.id === capId);

  const openCreateComposer = (
    mode: 'applet' | 'template',
    seedService?: ServiceDefinition | null
  ) => {
    setComposerMode(mode);
    setEditingAppletId(null);
    setFormError(null);
    setQuotaExpanded(false);
    setTriggerPickerQuery('');
    setActionPickerQuery('');
    setTemplateVisibility(isAdmin ? 'official' : 'shared');

    const defaultTriggerSvc =
      (seedService && seedService.capabilities.some((c) => c.type === 'trigger') ? seedService : null) ||
      services.find((s) => s.id === 'svc_pushkey') ||
      triggerServices[0];
    const defaultTriggerCap = defaultTriggerSvc?.capabilities.find((c) => c.type === 'trigger');

    const defaultActionSvc =
      (seedService && seedService.capabilities.some((c) => c.type === 'action') ? seedService : null) ||
      services.find((s) => s.id === 'svc_notify_router') ||
      actionServices[0];
    const defaultActionCap = defaultActionSvc?.capabilities.find((c) => c.type === 'action');

    const seededMiddle: AppletPipelineStep[] = [];
    if (
      seedService &&
      !seedService.capabilities.some((c) => c.type === 'trigger') &&
      !seedService.capabilities.some((c) => c.type === 'action')
    ) {
      const mCap = seedService.capabilities.find(
        (c) => c.type === 'ai' || c.type === 'filter' || c.type === 'query'
      );
      if (mCap) {
        seededMiddle.push({
          id: `step_mid_${Date.now()}`,
          serviceId: seedService.id,
          capabilityId: mCap.id,
          type: mCap.type,
          enabled: true,
          config: buildDefaultConfig(mCap),
        });
      }
    }

    setName('');
    setDescription('');
    setTriggerStep({
      id: 'step_trigger',
      serviceId: defaultTriggerSvc?.id || 'svc_pushkey',
      capabilityId: defaultTriggerCap?.id || 'on_pushkey_event',
      type: 'trigger',
      enabled: true,
      config: buildDefaultConfig(defaultTriggerCap),
    });
    setMiddleSteps(seededMiddle);
    setActionSteps([
      {
        id: 'step_action_1',
        serviceId: defaultActionSvc?.id || 'svc_notify_router',
        capabilityId: defaultActionCap?.id || 'dispatch_notify',
        type: 'action',
        enabled: true,
        config: buildDefaultConfig(defaultActionCap),
      },
    ]);
    setQuota(createDefaultAppletQuota());

    const seededIsTrigger = Boolean(seedService?.capabilities.some((c) => c.type === 'trigger'));
    const seededIsAction = Boolean(seedService?.capabilities.some((c) => c.type === 'action'));
    setTriggerPickerOpen(!seededIsTrigger);
    setOpenActionPickerId(seededIsAction ? null : 'step_action_1');
    setComposerOpen(true);
  };

  const openEditApplet = (applet: AppletDefinition) => {
    setComposerMode('applet');
    setEditingAppletId(applet.id);
    setFormError(null);
    setQuotaExpanded(false);
    setTriggerPickerOpen(false);
    setOpenActionPickerId(null);
    setName(applet.name);
    setDescription(applet.description || '');
    setTriggerStep(JSON.parse(JSON.stringify(applet.trigger)));
    setMiddleSteps(JSON.parse(JSON.stringify(applet.middleSteps || [])));
    setActionSteps(JSON.parse(JSON.stringify(applet.actions || [])));
    setQuota({ ...applet.quota });
    setComposerOpen(true);
  };

  // Open composer when jumping from Service Store with a preselected service
  useEffect(() => {
    if (preselectedService && services.length > 0) {
      openCreateComposer('applet', preselectedService);
      onClearPreselectedService();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedService, services.length]);

  const filteredApplets = useMemo(() => {
    const q = appletSearch.trim().toLowerCase();
    if (!q) return applets;
    return applets.filter((a) => {
      const triggerSvc = getServiceById(a.trigger.serviceId);
      const actionNames = a.actions.map((act) => getServiceById(act.serviceId)?.nameZh || '').join(' ');
      const hay = `${a.name} ${a.description || ''} ${triggerSvc?.nameZh || ''} ${triggerSvc?.nameEn || ''} ${actionNames}`.toLowerCase();
      return hay.includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applets, appletSearch, services]);

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (templateSourceFilter === 'official' && !tpl.isOfficial) return false;
      if (templateSourceFilter === 'shared' && tpl.visibility !== 'shared') return false;
      if (templateSourceFilter === 'mine' && tpl.authorId !== currentUserId) return false;
      if (q) {
        const triggerSvc = getServiceById(tpl.trigger.serviceId);
        const actionNames = tpl.actions.map((act) => getServiceById(act.serviceId)?.nameZh || '').join(' ');
        const hay = `${tpl.name} ${tpl.description} ${tpl.authorName} ${triggerSvc?.nameZh || ''} ${actionNames} ${tpl.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, templateSearch, templateSourceFilter, currentUserId, services]);

  const filteredTriggerPickerServices = useMemo(() => {
    const q = triggerPickerQuery.trim().toLowerCase();
    if (!q) return triggerServices;
    return triggerServices.filter((s) =>
      `${s.nameZh} ${s.nameEn} ${s.descriptionZh} ${s.tags.join(' ')}`.toLowerCase().includes(q)
    );
  }, [triggerServices, triggerPickerQuery]);

  const filteredActionPickerServices = useMemo(() => {
    const q = actionPickerQuery.trim().toLowerCase();
    if (!q) return actionServices;
    return actionServices.filter((s) =>
      `${s.nameZh} ${s.nameEn} ${s.descriptionZh} ${s.tags.join(' ')}`.toLowerCase().includes(q)
    );
  }, [actionServices, actionPickerQuery]);

  const handleSelectTriggerService = (serviceId: string) => {
    const svc = getServiceById(serviceId);
    const cap = svc?.capabilities.find((c) => c.type === 'trigger');
    if (!svc || !cap) return;
    setTriggerStep({
      id: 'step_trigger',
      serviceId: svc.id,
      capabilityId: cap.id,
      type: 'trigger',
      enabled: true,
      config: buildDefaultConfig(cap),
    });
    setTriggerPickerOpen(false);
  };

  const handleSelectTriggerCapability = (capId: string) => {
    const cap = getCapability(triggerStep.serviceId, capId);
    if (!cap) return;
    setTriggerStep((prev) => ({
      ...prev,
      capabilityId: cap.id,
      config: buildDefaultConfig(cap),
    }));
  };

  const handleAddMiddleStep = (preferredServiceId?: string) => {
    const svc =
      (preferredServiceId ? middleServices.find((s) => s.id === preferredServiceId) : null) ||
      middleServices.find((s) => s.id === 'svc_ai_copilot') ||
      middleServices[0];
    if (!svc) return;
    const cap = svc.capabilities.find((c) => c.type === 'ai' || c.type === 'filter' || c.type === 'query');
    if (!cap) return;
    setMiddleSteps((prev) => [
      ...prev,
      {
        id: `step_mid_${Date.now()}_${prev.length}`,
        serviceId: svc.id,
        capabilityId: cap.id,
        type: cap.type,
        enabled: true,
        config: buildDefaultConfig(cap),
      },
    ]);
  };

  const handleUpdateMiddleService = (stepId: string, serviceId: string) => {
    const svc = getServiceById(serviceId);
    const cap = svc?.capabilities.find((c) => c.type === 'ai' || c.type === 'filter' || c.type === 'query');
    if (!svc || !cap) return;
    setMiddleSteps((prev) =>
      prev.map((st) =>
        st.id === stepId
          ? { ...st, serviceId: svc.id, capabilityId: cap.id, type: cap.type, enabled: true, config: buildDefaultConfig(cap) }
          : st
      )
    );
  };

  const handleAddActionStep = () => {
    const svc = services.find((s) => s.id === 'svc_notify_router') || actionServices[0];
    const cap = svc?.capabilities.find((c) => c.type === 'action');
    if (!svc || !cap) return;
    const newId = `step_action_${Date.now()}`;
    setActionSteps((prev) => [
      ...prev,
      {
        id: newId,
        serviceId: svc.id,
        capabilityId: cap.id,
        type: 'action',
        enabled: true,
        config: buildDefaultConfig(cap),
      },
    ]);
    setOpenActionPickerId(newId);
  };

  const handleSelectActionService = (stepId: string, serviceId: string) => {
    const svc = getServiceById(serviceId);
    const cap = svc?.capabilities.find((c) => c.type === 'action');
    if (!svc || !cap) return;
    setActionSteps((prev) =>
      prev.map((st) =>
        st.id === stepId
          ? { ...st, serviceId: svc.id, capabilityId: cap.id, type: 'action', enabled: true, config: buildDefaultConfig(cap) }
          : st
      )
    );
    setOpenActionPickerId(null);
  };

  const handleSelectActionCapability = (stepId: string, capId: string) => {
    setActionSteps((prev) =>
      prev.map((st) => {
        if (st.id !== stepId) return st;
        const cap = getCapability(st.serviceId, capId);
        if (!cap) return st;
        return { ...st, capabilityId: cap.id, config: buildDefaultConfig(cap) };
      })
    );
  };

  const suggestedName = useMemo(() => {
    const tSvc = getServiceById(triggerStep.serviceId);
    const aSvc = getServiceById(actionSteps[0]?.serviceId || '');
    const tLabel = isEn ? tSvc?.nameEn || 'Trigger' : tSvc?.nameZh || '触发服务';
    const aLabel = isEn ? aSvc?.nameEn || 'Action' : aSvc?.nameZh || '执行服务';
    return `${tLabel} → ${aLabel}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerStep.serviceId, actionSteps, services, isEn]);

  const handleSaveComposer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const finalName = name.trim() || suggestedName;

    setSaving(true);
    try {
      if (composerMode === 'template') {
        const { id: _tid, ...triggerNoId } = triggerStep;
        await apiRequest('/api/templates', {
          method: 'POST',
          body: {
            name: finalName,
            description: description.trim(),
            visibility: templateVisibility,
            trigger: triggerNoId,
            middleSteps: middleSteps.map(({ id: _mid, ...rest }) => rest),
            actions: actionSteps.map(({ id: _aid, ...rest }) => rest),
            recommendedQuota: {
              dailyRunLimit: quota.dailyRunLimit,
              monthlyRunLimit: quota.monthlyRunLimit,
              rateLimitPerMin: quota.rateLimitPerMin,
              monthlyAiLimit: quota.monthlyAiLimit,
              onLimitReached: quota.onLimitReached,
            },
          },
        });
        onNotify(
          'success',
          isEn ? `Template "${finalName}" published` : `模板「${finalName}」已发布`,
          templateVisibility === 'official'
            ? isEn
              ? 'Published as Official Template'
              : '已发布为官方模板'
            : templateVisibility === 'shared'
              ? isEn
                ? 'Shared to Template Center'
                : '已公开分享到模板中心'
              : isEn
                ? 'Saved to your private templates'
                : '已保存为私有模板'
        );
        setComposerOpen(false);
        setSubTab('templates');
        await onRefresh();
      } else if (editingAppletId) {
        await apiRequest(`/api/applets/${editingAppletId}`, {
          method: 'PUT',
          body: {
            name: finalName,
            description: description.trim(),
            trigger: triggerStep,
            middleSteps,
            actions: actionSteps,
            quota,
          },
        });
        onNotify('success', isEn ? `Updated "${finalName}"` : `已保存应用「${finalName}」`);
        setComposerOpen(false);
        await onRefresh();
      } else {
        await apiRequest('/api/applets', {
          method: 'POST',
          body: {
            name: finalName,
            description: description.trim(),
            trigger: triggerStep,
            middleSteps,
            actions: actionSteps,
            quota,
          },
        });
        onNotify('success', isEn ? `Created "${finalName}"` : `应用「${finalName}」已创建并启用`);
        setComposerOpen(false);
        setSubTab('applets');
        await onRefresh();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleRunApplet = async (applet: AppletDefinition) => {
    setRunningId(applet.id);
    try {
      const sched = applet.trigger.config?.schedule as CalendarScheduleConfig | undefined;
      const res = await apiRequest<{ run: AppletRunRecord }>(`/api/applets/${applet.id}/test-run`, {
        method: 'POST',
        body: {
          triggerPayload: {
            title:
              isCalendarScheduleCapability(null, applet.trigger.capabilityId)
                ? sched?.reminderTitle || applet.name
                : `[试运行] ${applet.name}`,
            content:
              isCalendarScheduleCapability(null, applet.trigger.capabilityId)
                ? sched?.reminderContent || '定时日程触发测试'
                : '由应用编排手动触发测试，验证各步骤联动与额度统计。',
          },
        },
      });
      const lastSummary = res.run.error || res.run.steps.map((s) => s.summary).filter(Boolean).join(' → ');
      if (res.run.status === 'quota_exceeded') {
        onNotify('warning', isEn ? 'Blocked by quota limit' : '已触发应用额度上限保护', lastSummary);
      } else if (res.run.status === 'filtered') {
        onNotify('info', isEn ? 'Stopped by filter step' : '被条件过滤步骤拦截', lastSummary);
      } else if (res.run.status === 'failed') {
        onNotify('error', isEn ? 'Applet run failed' : '应用执行失败', lastSummary);
      } else {
        onNotify('success', isEn ? `Executed "${applet.name}"` : `「${applet.name}」执行成功`, lastSummary);
      }
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Execution failed');
    } finally {
      setRunningId(null);
    }
  };

  const handleToggleEnabled = async (applet: AppletDefinition) => {
    try {
      await apiRequest(`/api/applets/${applet.id}/toggle`, {
        method: 'POST',
        body: { enabled: !applet.enabled },
      });
      onNotify(
        'info',
        applet.enabled
          ? isEn
            ? `Paused "${applet.name}"`
            : `已暂停「${applet.name}」`
          : isEn
            ? `Enabled "${applet.name}"`
            : `已启用「${applet.name}」`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to toggle applet');
    }
  };

  const handleResetQuota = async (applet: AppletDefinition) => {
    try {
      await apiRequest(`/api/applets/${applet.id}/reset-quota`, { method: 'POST' });
      onNotify('info', isEn ? 'Usage counters reset' : `已重置「${applet.name}」的今日与本月额度计数`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to reset quota');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.kind === 'applet') {
        await apiRequest(`/api/applets/${deleteTarget.item.id}`, { method: 'DELETE' });
        onNotify('info', isEn ? `Deleted "${deleteTarget.item.name}"` : `已删除应用「${deleteTarget.item.name}」`);
      } else {
        await apiRequest(`/api/templates/${deleteTarget.item.id}`, { method: 'DELETE' });
        onNotify(
          'info',
          isEn ? `Deleted template "${deleteTarget.item.name}"` : `已删除模板「${deleteTarget.item.name}」`
        );
      }
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete');
    } finally {
      setDeleting(false);
    }
  };

  // Publish existing Applet as a Template
  const openPublishModal = (applet: AppletDefinition) => {
    setPublishSourceApplet(applet);
    setPublishName(applet.name);
    setPublishDesc(applet.description || '');
    setPublishVis(isAdmin ? 'official' : 'shared');
  };

  const handleConfirmPublishTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publishSourceApplet) return;
    setPublishing(true);
    try {
      await apiRequest('/api/templates', {
        method: 'POST',
        body: {
          fromAppletId: publishSourceApplet.id,
          name: publishName.trim() || publishSourceApplet.name,
          description: publishDesc.trim(),
          visibility: publishVis,
        },
      });
      onNotify(
        'success',
        isEn
          ? `Published "${publishName.trim() || publishSourceApplet.name}" to Template Center`
          : `已发布模板「${publishName.trim() || publishSourceApplet.name}」`,
        publishVis === 'official'
          ? isEn
            ? 'Official Template'
            : '官方模板已上线'
          : publishVis === 'shared'
            ? isEn
              ? 'Visible to all users in Template Center'
              : '已在模板中心公开分享'
            : isEn
              ? 'Saved privately'
              : '已保存为私有模板'
      );
      setPublishSourceApplet(null);
      setSubTab('templates');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to publish template');
    } finally {
      setPublishing(false);
    }
  };

  const handleUseTemplate = async (tpl: AppletTemplate) => {
    setUsingTemplateId(tpl.id);
    try {
      await apiRequest(`/api/templates/${tpl.id}/use`, { method: 'POST', body: {} });
      onNotify('success', isEn ? `Created applet from "${tpl.name}"` : `已使用模板「${tpl.name}」创建应用`);
      setSubTab('applets');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to use template');
    } finally {
      setUsingTemplateId(null);
    }
  };

  const handleChangeTemplateVisibility = async (tpl: AppletTemplate, nextVis: ServiceVisibility) => {
    try {
      await apiRequest(`/api/templates/${tpl.id}/visibility`, {
        method: 'POST',
        body: { visibility: nextVis },
      });
      onNotify(
        'success',
        nextVis === 'official'
          ? isEn
            ? `Promoted "${tpl.name}" to Official`
            : `已将「${tpl.name}」设为官方模板`
          : nextVis === 'shared'
            ? isEn
              ? `Shared "${tpl.name}" to Template Center`
              : `已公开分享「${tpl.name}」`
            : isEn
              ? `Set "${tpl.name}" to Private`
              : `已将「${tpl.name}」设为私有`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update template');
    }
  };

  const requestDeleteTemplate = (tpl: AppletTemplate) => {
    setDeleteTarget({ kind: 'template', item: tpl });
  };

  const renderSchemaField = ({
    field,
    config,
    onUpdateField,
    accentColor,
  }: {
    field: ServiceFieldSchema;
    config: Record<string, unknown>;
    onUpdateField: (key: string, value: unknown) => void;
    accentColor: 'blue' | 'indigo' | 'emerald';
  }) => {
    const labelText = isEn ? field.labelEn : field.labelZh;
    const helpText = isEn ? field.helpEn : field.helpZh;
    const placeholderText = isEn ? field.placeholderEn : field.placeholderZh;
    const activeChipCls =
      accentColor === 'emerald'
        ? 'border-emerald-600 bg-emerald-600 text-white'
        : accentColor === 'indigo'
          ? 'border-indigo-600 bg-indigo-600 text-white'
          : 'border-blue-600 bg-blue-600 text-white';

    if (field.type === 'calendar_schedule') {
      return (
        <div key={field.key} className="sm:col-span-2">
          <CalendarScheduleEditor
            locale={locale}
            value={{
              ...DEFAULT_CALENDAR_CONFIG,
              ...(config[field.key] && typeof config[field.key] === 'object'
                ? (config[field.key] as Partial<CalendarScheduleConfig>)
                : {}),
            }}
            onChange={(nextCal) => onUpdateField(field.key, nextCal)}
          />
        </div>
      );
    }

    if (field.type === 'channels' || field.key === 'channels') {
      const rawCh = config[field.key];
      const selectedCh = Array.isArray(rawCh)
        ? rawCh.map(String)
        : typeof rawCh === 'string' && rawCh.trim()
          ? rawCh
              .split(/[,，]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      return (
        <div key={field.key} className="sm:col-span-2">
          <span className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {labelText}
            {field.required && <span className="ml-0.5 text-rose-500">*</span>}
            <span className="ml-1 font-normal text-slate-400">
              ({isEn ? 'Leave empty for all active channels' : '不选则按用户已启用渠道投递'})
            </span>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {ALL_CHANNEL_OPTIONS.map((ch) => {
              const checked = selectedCh.includes(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    const next = checked
                      ? selectedCh.filter((c) => c !== ch.id)
                      : [...selectedCh, ch.id];
                    onUpdateField(field.key, next);
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    checked
                      ? activeChipCls
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  {isEn ? ch.en : ch.zh}
                </button>
              );
            })}
          </div>
          {helpText && <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">{helpText}</p>}
        </div>
      );
    }

    if (field.type === 'select' && field.options && field.options.length > 0) {
      return (
        <div key={field.key}>
          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {labelText}
            {field.required && <span className="ml-0.5 text-rose-500">*</span>}
          </label>
          <select
            value={String(config[field.key] ?? field.defaultValue ?? field.options[0].value)}
            onChange={(e) => onUpdateField(field.key, e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {field.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {isEn ? opt.labelEn : opt.labelZh}
              </option>
            ))}
          </select>
          {helpText && <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">{helpText}</p>}
        </div>
      );
    }

    if (field.type === 'boolean') {
      const checked = Boolean(config[field.key] ?? field.defaultValue ?? false);
      return (
        <div key={field.key} className="sm:col-span-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => onUpdateField(field.key, e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            <span>
              {labelText}
              {field.required && <span className="ml-0.5 text-rose-500">*</span>}
            </span>
          </label>
          {helpText && <p className="mt-1 pl-5 text-[10px] text-slate-500 dark:text-slate-400">{helpText}</p>}
        </div>
      );
    }

    if (field.type === 'textarea') {
      return (
        <div key={field.key} className="sm:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {labelText}
            {field.required && <span className="ml-0.5 text-rose-500">*</span>}
          </label>
          <textarea
            rows={2}
            value={String(config[field.key] ?? '')}
            onChange={(e) => onUpdateField(field.key, e.target.value)}
            placeholder={placeholderText}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          {helpText && <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">{helpText}</p>}
        </div>
      );
    }

    return (
      <div key={field.key}>
        <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
          {labelText}
          {field.required && <span className="ml-0.5 text-rose-500">*</span>}
        </label>
        <input
          type={field.type === 'number' ? 'number' : 'text'}
          value={String(config[field.key] ?? '')}
          onChange={(e) =>
            onUpdateField(field.key, field.type === 'number' ? Number(e.target.value) : e.target.value)
          }
          placeholder={placeholderText}
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
        {helpText && <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">{helpText}</p>}
      </div>
    );
  };

  const availableIngredients = useMemo(() => {
    const tCap = getCapability(triggerStep.serviceId, triggerStep.capabilityId);
    const list: Array<{ key: string; label: string }> = (tCap?.outputIngredients || []).map((i) => ({
      key: i.key,
      label: isEn ? i.labelEn : i.labelZh,
    }));
    for (const ms of middleSteps) {
      const mCap = getCapability(ms.serviceId, ms.capabilityId);
      for (const ing of mCap?.outputIngredients || []) {
        if (!list.some((x) => x.key === ing.key)) {
          list.push({ key: ing.key, label: isEn ? ing.labelEn : ing.labelZh });
        }
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerStep, middleSteps, services, isEn]);

  const renderStepChain = (
    trigger: Pick<AppletPipelineStep, 'serviceId' | 'capabilityId'>,
    mids: Array<Pick<AppletPipelineStep, 'serviceId' | 'capabilityId'>>,
    actions: Array<Pick<AppletPipelineStep, 'serviceId' | 'capabilityId'>>
  ) => {
    const tSvc = getServiceById(trigger.serviceId);
    const tCap = getCapability(trigger.serviceId, trigger.capabilityId);
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
          <span className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400">
            {renderServiceIcon(tSvc?.icon || 'puzzle', 'h-3.5 w-3.5')}
          </span>
          <span>{isEn ? tSvc?.nameEn || trigger.serviceId : tSvc?.nameZh || trigger.serviceId}</span>
          {tCap && (
            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
              · {isEn ? tCap.nameEn : tCap.nameZh}
            </span>
          )}
        </span>

        {mids.map((ms, i) => {
          const mSvc = getServiceById(ms.serviceId);
          return (
            <React.Fragment key={`${ms.serviceId}_${ms.capabilityId}_${i}`}>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <span className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-indigo-400">
                  {renderServiceIcon(mSvc?.icon || 'sparkles', 'h-3.5 w-3.5')}
                </span>
                <span>{isEn ? mSvc?.nameEn || ms.serviceId : mSvc?.nameZh || ms.serviceId}</span>
              </span>
            </React.Fragment>
          );
        })}

        {actions.map((act, i) => {
          const aSvc = getServiceById(act.serviceId);
          const aCap = getCapability(act.serviceId, act.capabilityId);
          return (
            <React.Fragment key={`${act.serviceId}_${act.capabilityId}_${i}`}>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                <span className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 text-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-emerald-400">
                  {renderServiceIcon(aSvc?.icon || 'bell', 'h-3.5 w-3.5')}
                </span>
                <span>{isEn ? aSvc?.nameEn || act.serviceId : aSvc?.nameZh || act.serviceId}</span>
                {aCap && (
                  <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    · {isEn ? aCap.nameEn : aCap.nameZh}
                  </span>
                )}
              </span>
            </React.Fragment>
          );
        })}
      </div>
    );
  };

  const renderVisibilityLabel = (vis: ServiceVisibility, isOff: boolean) => {
    if (isOff || vis === 'official') {
      return (
        <span className="font-semibold text-blue-700 dark:text-blue-400">
          {isEn ? 'Official' : '官方'}
        </span>
      );
    }
    if (vis === 'shared') {
      return (
        <span className="font-medium text-emerald-700 dark:text-emerald-400">
          {isEn ? 'Community Shared' : '社区共享'}
        </span>
      );
    }
    return (
      <span className="font-medium text-slate-500 dark:text-slate-400">
        {isEn ? 'Private' : '仅自己可见'}
      </span>
    );
  };

  if (!overview) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
          />
        ))}
      </div>
    );
  }

  const selectedTriggerSvc = getServiceById(triggerStep.serviceId);
  const selectedTriggerCap = getCapability(triggerStep.serviceId, triggerStep.capabilityId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {isEn ? 'Applets' : '应用编排'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {isEn
              ? 'Combine official and custom services step by step — Step 1 Trigger, Step 2 Action — or share reusable flows in Template Center.'
              : '自由组合平台服务与自定义服务：第一步选择触发服务，第二步选择执行服务，也可将组合发布到模板中心共享。'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenServiceStore}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Store className="h-3.5 w-3.5" />
            {isEn ? 'Service Store' : '服务商店'}
          </button>
          <button
            type="button"
            onClick={() => openCreateComposer('template')}
            data-testid="create-template-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Layers className="h-3.5 w-3.5" />
            {isEn ? 'Create Template' : '创建模板'}
          </button>
          <button
            type="button"
            onClick={() => openCreateComposer('applet')}
            data-testid="create-applet-btn"
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {isEn ? 'Create Applet' : '创建应用'}
          </button>
        </div>
      </div>

      {/* Quota Summary Strip */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isEn ? 'My Applets' : '我的应用'}
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-slate-50">
            {activeAppletCount}
            <span className="ml-1 text-xs font-normal text-slate-400">/ {applets.length}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {isEn
              ? `Group limit: ${quotaSummary?.maxApps ?? 50}`
              : `运行中 / 总数（分组上限 ${quotaSummary?.maxApps ?? 50}）`}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isEn ? 'Executions (Today / Month)' : '执行额度（今日 / 本月）'}
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-slate-50">
            {(quotaSummary?.runsToday ?? 0).toLocaleString()}
            <span className="ml-1 text-xs font-normal text-slate-400">
              / {(quotaSummary?.runsThisMonth ?? 0).toLocaleString()}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {isEn ? 'Enforced per application quota' : '按单个应用独立限额与限流'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isEn ? 'AI Calls (This Month)' : '本月 AI 额度'}
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-indigo-700 tabular-nums dark:text-indigo-400">
            {(quotaSummary?.aiStepsThisMonth ?? 0).toLocaleString()}
            <span className="ml-1 text-xs font-normal text-slate-400">
              / {(quotaSummary?.monthlyAiLimit ?? 0).toLocaleString()}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {isEn ? 'Summary / classification / translation' : '智能摘要、分级与翻译步骤计数'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isEn ? 'Services & Templates' : '服务与模板库'}
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-slate-50">
            {services.length}
            <span className="ml-1 text-xs font-normal text-slate-400">/ {templates.length}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {isEn ? 'Available services / templates' : '可用服务 / 模板中心总数'}
          </div>
        </div>
      </section>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {(
            [
              { id: 'applets', label: isEn ? `My Applets (${applets.length})` : `我的应用 (${applets.length})` },
              { id: 'templates', label: isEn ? `Template Center (${templates.length})` : `模板中心 (${templates.length})` },
              { id: 'runs', label: isEn ? `Run History (${recentRuns.length})` : `执行记录 (${recentRuns.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`applets-tab-${t.id}`}
              onClick={() => setSubTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === 'applets' && applets.length > 0 && (
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={appletSearch}
              onChange={(e) => setAppletSearch(e.target.value)}
              placeholder={isEn ? 'Search my applets...' : '搜索我的应用或服务...'}
              className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        )}
      </div>

      {/* TAB 1: My Applets (zero preset clutter!) */}
      {subTab === 'applets' && (
        <section className="space-y-3" data-testid="my-applets-list">
          {applets.length === 0 ? (
            <div
              data-testid="my-applets-empty"
              className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400">
                <Workflow className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 font-display text-base font-bold text-slate-900 dark:text-slate-50">
                {isEn ? 'Build your first automation' : '开始组合你的第一个应用'}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {isEn
                  ? 'Pick any trigger service as Step 1 (e.g. Calendar, Push Key, Webhook), then pick an action service as Step 2 (e.g. Channel Hub).'
                  : '第一步选触发服务（如 日历、Push Key、Webhook），第二步选执行服务（如 渠道中心），即可自动流转。'}
              </p>

              {/* Visual example flow */}
              <div className="mx-auto mt-5 inline-flex flex-wrap items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                  {renderServiceIcon('calendar', 'h-3.5 w-3.5 text-amber-600 dark:text-amber-400')}
                  {isEn ? 'Step 1 · Calendar' : '第一步 · 日历'}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                  {renderServiceIcon('bell', 'h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400')}
                  {isEn ? 'Step 2 · Channel Hub' : '第二步 · 渠道中心'}
                </span>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openCreateComposer('applet')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {isEn ? 'Create First Applet' : '创建第一个应用'}
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('templates')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Layers className="h-3.5 w-3.5" />
                  {isEn ? 'Explore Template Center' : '去模板中心逛逛'}
                </button>
              </div>
            </div>
          ) : filteredApplets.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              {isEn ? 'No matching applets found.' : '未找到匹配的应用。'}
            </div>
          ) : (
            filteredApplets.map((applet) => {
              const dailyPct =
                applet.quota.dailyRunLimit > 0
                  ? Math.min(100, Math.round((applet.quota.usedToday / applet.quota.dailyRunLimit) * 100))
                  : 0;
              const monthlyPct =
                applet.quota.monthlyRunLimit > 0
                  ? Math.min(100, Math.round((applet.quota.usedThisMonth / applet.quota.monthlyRunLimit) * 100))
                  : 0;
              const isCalendar = isCalendarScheduleCapability(null, applet.trigger.capabilityId);
              const schedCfg =
                applet.trigger.config?.schedule && typeof applet.trigger.config.schedule === 'object'
                  ? (applet.trigger.config.schedule as CalendarScheduleConfig)
                  : undefined;
              const scheduleSummary = isCalendar && schedCfg ? describeScheduleHuman(schedCfg, isEn) : null;
              const nextTriggerText =
                applet.nextScheduledAt ||
                (isCalendar && schedCfg ? computeNextCalendarOccurrences(schedCfg, 1)[0]?.isoTime : undefined);

              return (
                <article
                  key={applet.id}
                  data-testid={`applet-card-${applet.id}`}
                  className="rounded-lg border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                >
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{applet.name}</h3>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span
                          className={`text-xs font-medium ${
                            applet.enabled
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {applet.enabled ? (isEn ? 'Active' : '运行中') : isEn ? 'Paused' : '已暂停'}
                        </span>
                        {applet.totalRuns > 0 && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                              {isEn ? `${applet.totalRuns} total runs` : `累计 ${applet.totalRuns} 次`}
                            </span>
                          </>
                        )}
                      </div>

                      {applet.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-400">{applet.description}</p>
                      )}

                      {/* IFTTT Step Chain */}
                      <div className="pt-0.5">
                        {renderStepChain(applet.trigger, applet.middleSteps || [], applet.actions || [])}
                      </div>

                      {isCalendar && scheduleSummary && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-amber-700 dark:text-amber-400">
                          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{scheduleSummary}</span>
                          {nextTriggerText && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {isEn ? 'Next' : '下次触发'}: {nextTriggerText.replace('T', ' ')}
                              </span>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={runningId === applet.id}
                        onClick={() => handleRunApplet(applet)}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {runningId === applet.id
                          ? isEn
                            ? 'Running...'
                            : '执行中...'
                          : isEn
                            ? 'Test Run'
                            : '试运行'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditApplet(applet)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        {isEn ? 'Edit' : '编辑'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openPublishModal(applet)}
                        data-testid={`publish-applet-${applet.id}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        {isEn ? 'Share as Template' : '发布为模板'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleEnabled(applet)}
                        aria-label={applet.enabled ? `Pause ${applet.name}` : `Enable ${applet.name}`}
                        title={applet.enabled ? '暂停应用' : '启用应用'}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        {applet.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResetQuota(applet)}
                        aria-label={`Reset quota for ${applet.name}`}
                        title={isEn ? 'Reset quota counters' : '重置今日/本月额度'}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'applet', item: applet })}
                        aria-label={`Delete ${applet.name}`}
                        title={isEn ? 'Delete applet' : '删除应用'}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600 dark:border-slate-700 dark:text-slate-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Per-Application Quota Bar */}
                  <div className="mt-4 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3 dark:border-slate-800">
                    <div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">{isEn ? 'Daily Quota' : '今日额度'}</span>
                        <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                          {applet.quota.usedToday} / {applet.quota.dailyRunLimit > 0 ? applet.quota.dailyRunLimit : '∞'}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full ${dailyPct >= 90 ? 'bg-rose-500' : 'bg-blue-600 dark:bg-blue-500'}`}
                          style={{ width: `${dailyPct}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">{isEn ? 'Monthly Quota' : '本月额度'}</span>
                        <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                          {applet.quota.usedThisMonth} / {applet.quota.monthlyRunLimit > 0 ? applet.quota.monthlyRunLimit : '∞'}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full ${monthlyPct >= 90 ? 'bg-amber-500' : 'bg-slate-700 dark:bg-slate-400'}`}
                          style={{ width: `${monthlyPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] sm:justify-end sm:gap-3">
                      <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                        {isEn ? 'Rate' : '限流'}: {applet.quota.rateLimitPerMin > 0 ? `${applet.quota.rateLimitPerMin}/min` : '∞'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-indigo-700 tabular-nums dark:text-indigo-400">
                        AI: {applet.quota.aiUsedThisMonth}/{applet.quota.monthlyAiLimit > 0 ? applet.quota.monthlyAiLimit : '∞'}
                      </span>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}

      {/* TAB 2: Template Center (User-shared & Admin-created Official Templates) */}
      {subTab === 'templates' && (
        <section className="space-y-4" data-testid="template-center-section">
          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
            <div className="relative flex-1 max-w-md">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}
                placeholder={isEn ? 'Search templates by name, service, author...' : '搜索模板名称、服务或作者...'}
                className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(
                [
                  { id: 'all', zh: '全部模板', en: 'All' },
                  { id: 'official', zh: '官方', en: 'Official' },
                  { id: 'shared', zh: '社区共享', en: 'Shared' },
                  { id: 'mine', zh: '我创建的', en: 'Mine' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTemplateSourceFilter(f.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                    templateSourceFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {isEn ? f.en : f.zh}
                </button>
              ))}
            </div>
          </div>

          {filteredTemplates.length === 0 ? (
            <div
              data-testid="template-center-empty"
              className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <Layers className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 font-display text-base font-bold text-slate-900 dark:text-slate-50">
                {templates.length === 0
                  ? isEn
                    ? 'Template Center is empty'
                    : '模板中心暂无模板'
                  : isEn
                    ? 'No matching templates'
                    : '未找到匹配的模板'}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {isEn
                  ? 'Users can create and share reusable applet templates here. Administrators can publish Official templates for everyone.'
                  : '用户可以自由创建组合模板并分享到模板中心，管理员可创建并发布「官方」模板供全员一键复用。'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openCreateComposer('template')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {isAdmin
                    ? isEn
                      ? 'Create Official / Shared Template'
                      : '创建官方 / 共享模板'
                    : isEn
                      ? 'Create & Share Template'
                      : '创建并分享模板'}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2" data-testid="template-center-grid">
              {filteredTemplates.map((tpl) => {
                const canManage = isAdmin || tpl.authorId === currentUserId;
                return (
                  <article
                    key={tpl.id}
                    data-testid={`template-card-${tpl.id}`}
                    className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                  >
                    <div className="space-y-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{tpl.name}</h3>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {renderVisibilityLabel(tpl.visibility, tpl.isOfficial)}
                          <span aria-hidden="true">·</span>
                          <span>{tpl.authorName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {tpl.useCount} {isEn ? 'uses' : '次使用'}
                          </span>
                        </div>
                      </div>

                      {tpl.description && (
                        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">{tpl.description}</p>
                      )}

                      <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                        {renderStepChain(tpl.trigger, tpl.middleSteps || [], tpl.actions || [])}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <button
                        type="button"
                        disabled={usingTemplateId === tpl.id}
                        onClick={() => handleUseTemplate(tpl)}
                        data-testid={`use-template-${tpl.id}`}
                        className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {usingTemplateId === tpl.id
                          ? isEn
                            ? 'Creating...'
                            : '创建中...'
                          : isEn
                            ? 'Use Template'
                            : '使用此模板'}
                      </button>

                      {canManage && (
                        <div className="flex items-center gap-1.5">
                          {isAdmin ? (
                            <select
                              aria-label={`Change visibility for ${tpl.name}`}
                              value={tpl.visibility}
                              onChange={(e) =>
                                handleChangeTemplateVisibility(tpl, e.target.value as ServiceVisibility)
                              }
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <option value="official">{isEn ? 'Official' : '官方'}</option>
                              <option value="shared">{isEn ? 'Shared' : '社区共享'}</option>
                              <option value="private">{isEn ? 'Private' : '仅自己可见'}</option>
                            </select>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                handleChangeTemplateVisibility(
                                  tpl,
                                  tpl.visibility === 'shared' ? 'private' : 'shared'
                                )
                              }
                              className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              {tpl.visibility === 'shared'
                                ? isEn
                                  ? 'Set Private'
                                  : '设为私有'
                                : isEn
                                  ? 'Share'
                                  : '公开分享'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => requestDeleteTemplate(tpl)}
                            aria-label={`Delete template ${tpl.name}`}
                            className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600 dark:border-slate-700 dark:text-slate-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Execution Runs */}
      {subTab === 'runs' && (
        <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {recentRuns.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {isEn ? 'No execution runs yet. Click "Test Run" on any applet.' : '暂无执行记录，可在「我的应用」点击试运行查看链路追踪。'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentRuns.map((run) => (
                <div key={run.id} className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      {run.status === 'succeeded' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                      )}
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{run.appletName}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-[11px] uppercase text-slate-500">{run.status}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {new Date(run.createdAt).toLocaleString()} · {run.totalLatencyMs}ms
                    </span>
                  </div>
                  {run.error && <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{run.error}</p>}
                  {run.steps.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {run.steps.map((st, i) => (
                        <React.Fragment key={`${run.id}_${st.stepId}_${i}`}>
                          {i > 0 && <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden="true" />}
                          <span
                            className={
                              st.status === 'error'
                                ? 'font-medium text-rose-600 dark:text-rose-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }
                          >
                            {st.serviceName}: {st.summary}
                          </span>
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* IFTTT Step-by-Step Vertical Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              composerMode === 'template'
                ? isEn
                  ? 'Create Template'
                  : '创建模板'
                : editingAppletId
                  ? isEn
                    ? 'Edit Applet'
                    : '编辑应用'
                  : isEn
                    ? 'Create Applet'
                    : '创建应用'
            }
            data-testid="ifttt-composer-modal"
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                  {composerMode === 'template'
                    ? isEn
                      ? 'Create Reusable Template'
                      : '创建应用模板'
                    : editingAppletId
                      ? isEn
                        ? 'Edit Applet Flow'
                        : '编辑应用流程'
                      : isEn
                        ? 'Create Applet'
                        : '创建应用'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {isEn
                    ? 'Step 1: Choose a Trigger service → Step 2: Choose an Action service. Insert Filter or AI steps in between anytime.'
                    : '按步骤组合服务：第一步选择触发服务，第二步选择执行服务，中间可按需插入过滤或 AI 节点。'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close composer"
                onClick={() => setComposerOpen(false)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <form onSubmit={handleSaveComposer} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-0 overflow-y-auto px-5 py-5">
                {formError && (
                  <div className="mb-4 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                    {formError}
                  </div>
                )}

                {/* STEP 1 · IF THIS (Trigger) */}
                <div
                  data-testid="composer-step-trigger"
                  className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-6 items-center rounded bg-blue-600 px-2 text-[11px] font-bold text-white">
                        {isEn ? 'Step 1 · If This' : '第一步 · 如果发生'}
                      </span>
                      {selectedTriggerSvc && !triggerPickerOpen && (
                        <div className="flex items-center gap-2">
                          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400">
                            {renderServiceIcon(selectedTriggerSvc.icon, 'h-4 w-4')}
                          </span>
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {isEn ? selectedTriggerSvc.nameEn : selectedTriggerSvc.nameZh}
                          </span>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setTriggerPickerOpen((prev) => !prev)}
                      className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {triggerPickerOpen
                        ? isEn
                          ? 'Done'
                          : '收起选择'
                        : isEn
                          ? 'Change Service'
                          : '更换服务'}
                    </button>
                  </div>

                  {/* Visual Trigger Service Picker Grid */}
                  {triggerPickerOpen && (
                    <div className="mt-3 space-y-2.5">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={triggerPickerQuery}
                          onChange={(e) => setTriggerPickerQuery(e.target.value)}
                          placeholder={isEn ? 'Search trigger services (Push Key, Calendar, Webhook...)' : '搜索触发服务（如 Push Key、日历、Webhook...）'}
                          className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="trigger-service-picker">
                        {filteredTriggerPickerServices.map((svc) => {
                          const active = triggerStep.serviceId === svc.id;
                          return (
                            <button
                              key={svc.id}
                              type="button"
                              data-testid={`pick-trigger-${svc.id}`}
                              onClick={() => handleSelectTriggerService(svc.id)}
                              className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors ${
                                active
                                  ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                              }`}
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                {renderServiceIcon(svc.icon, 'h-4 w-4')}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {isEn ? svc.nameEn : svc.nameZh}
                                </div>
                                <div className="mt-0.5 line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">
                                  {svc.isOfficial ? (isEn ? 'Official' : '官方') : svc.authorName}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Selected Trigger Capability & Config */}
                  {selectedTriggerSvc && !triggerPickerOpen && (
                    <div className="mt-3 space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                      {selectedTriggerSvc.capabilities.filter((c) => c.type === 'trigger').length > 1 ? (
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {isEn ? 'Trigger Event' : '触发事件'}
                          </label>
                          <select
                            value={triggerStep.capabilityId}
                            onChange={(e) => handleSelectTriggerCapability(e.target.value)}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            {selectedTriggerSvc.capabilities
                              .filter((c) => c.type === 'trigger')
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {isEn ? c.nameEn : c.nameZh}
                                </option>
                              ))}
                          </select>
                        </div>
                      ) : (
                        selectedTriggerCap && (
                          <div className="text-xs text-slate-600 dark:text-slate-400">
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {isEn ? selectedTriggerCap.nameEn : selectedTriggerCap.nameZh}
                            </span>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                            <span>{isEn ? selectedTriggerCap.descriptionEn : selectedTriggerCap.descriptionZh}</span>
                          </div>
                        )
                      )}

                      {isCalendarScheduleCapability(selectedTriggerCap, triggerStep.capabilityId) ? (
                        <CalendarScheduleEditor
                          locale={locale}
                          value={{
                            ...DEFAULT_CALENDAR_CONFIG,
                            ...(triggerStep.config.schedule && typeof triggerStep.config.schedule === 'object'
                              ? (triggerStep.config.schedule as Partial<CalendarScheduleConfig>)
                              : {}),
                          }}
                          onChange={(nextCal) =>
                            setTriggerStep((prev) => ({
                              ...prev,
                              config: { ...prev.config, schedule: nextCal },
                            }))
                          }
                        />
                      ) : (
                        selectedTriggerCap &&
                        selectedTriggerCap.configSchema.length > 0 && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {selectedTriggerCap.configSchema.map((field) =>
                              renderSchemaField({
                                field,
                                config: triggerStep.config,
                                onUpdateField: (key, val) =>
                                  setTriggerStep((prev) => ({
                                    ...prev,
                                    config: { ...prev.config, [key]: val },
                                  })),
                                accentColor: 'blue',
                              })
                            )}
                          </div>
                        )
                      )}
                    </div>
                  )}
                </div>

                {/* Connector + Optional Middle Steps */}
                <div className="flex flex-col items-center py-2">
                  <div className="h-4 w-px bg-slate-300 dark:bg-slate-700" />
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAddMiddleStep('svc_rule_filter')}
                      className="inline-flex items-center gap-1 rounded-md border border-dashed border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                    >
                      <Plus className="h-3 w-3" />
                      {isEn ? 'Add Filter' : '添加条件过滤'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddMiddleStep('svc_ai_copilot')}
                      className="inline-flex items-center gap-1 rounded-md border border-dashed border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-indigo-500 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                    >
                      <Sparkles className="h-3 w-3" />
                      {isEn ? 'Add AI Step' : '添加 AI 助手'}
                    </button>
                  </div>
                  <div className="h-4 w-px bg-slate-300 dark:bg-slate-700" />
                </div>

                {/* Middle Steps Cards */}
                {middleSteps.map((ms, idx) => {
                  const mSvc = getServiceById(ms.serviceId);
                  const mCap = getCapability(ms.serviceId, ms.capabilityId);
                  return (
                    <React.Fragment key={ms.id}>
                      <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/20 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/20">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex h-6 items-center rounded bg-indigo-600 px-2 text-[11px] font-bold text-white">
                            {getStepOrderLabel(idx + 1, isEn)} · {ms.type.toUpperCase()}
                          </span>
                          <button
                            type="button"
                            onClick={() => setMiddleSteps((prev) => prev.filter((x) => x.id !== ms.id))}
                            className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:underline dark:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                            {isEn ? 'Remove' : '移除'}
                          </button>
                        </div>

                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {isEn ? 'Service' : '服务'}
                            </label>
                            <select
                              value={ms.serviceId}
                              onChange={(e) => handleUpdateMiddleService(ms.id, e.target.value)}
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {middleServices.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {isEn ? s.nameEn : s.nameZh}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {isEn ? 'Capability' : '处理能力'}
                            </label>
                            <select
                              value={ms.capabilityId}
                              onChange={(e) => {
                                const cap = getCapability(ms.serviceId, e.target.value);
                                if (!cap) return;
                                setMiddleSteps((prev) =>
                                  prev.map((x) =>
                                    x.id === ms.id
                                      ? { ...x, capabilityId: cap.id, type: cap.type, config: buildDefaultConfig(cap) }
                                      : x
                                  )
                                );
                              }}
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {(mSvc?.capabilities || [])
                                .filter((c) => c.type === 'query' || c.type === 'filter' || c.type === 'ai')
                                .map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {isEn ? c.nameEn : c.nameZh}
                                  </option>
                                ))}
                            </select>
                          </div>
                        </div>

                        {mCap && mCap.configSchema.length > 0 && (
                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            {mCap.configSchema.map((field) =>
                              renderSchemaField({
                                field,
                                config: ms.config,
                                onUpdateField: (key, val) =>
                                  setMiddleSteps((prev) =>
                                    prev.map((x) =>
                                      x.id === ms.id ? { ...x, config: { ...x.config, [key]: val } } : x
                                    )
                                  ),
                                accentColor: 'indigo',
                              })
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex justify-center py-2">
                        <ArrowDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      </div>
                    </React.Fragment>
                  );
                })}

                {/* STEP 2 · THEN THAT (Action Steps) */}
                <div className="space-y-3" data-testid="composer-step-actions">
                  {actionSteps.map((act, idx) => {
                    const aSvc = getServiceById(act.serviceId);
                    const aCap = getCapability(act.serviceId, act.capabilityId);
                    const pickerOpen = openActionPickerId === act.id;
                    const stepNumIndex = 1 + middleSteps.length + idx;

                    return (
                      <div
                        key={act.id}
                        className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex h-6 items-center rounded bg-emerald-600 px-2 text-[11px] font-bold text-white">
                              {getStepOrderLabel(stepNumIndex, isEn)} · {isEn ? 'Then That' : '就执行'}
                            </span>
                            {aSvc && !pickerOpen && (
                              <div className="flex items-center gap-2">
                                <span className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-emerald-400">
                                  {renderServiceIcon(aSvc.icon, 'h-4 w-4')}
                                </span>
                                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                  {isEn ? aSvc.nameEn : aSvc.nameZh}
                                </span>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setOpenActionPickerId(pickerOpen ? null : act.id)}
                              className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                            >
                              {pickerOpen ? (isEn ? 'Done' : '收起选择') : isEn ? 'Change Service' : '更换服务'}
                            </button>
                            {actionSteps.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setActionSteps((prev) => prev.filter((x) => x.id !== act.id))}
                                className="text-xs text-rose-600 hover:underline dark:text-rose-400"
                              >
                                {isEn ? 'Remove' : '删除'}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Visual Action Service Picker Grid */}
                        {pickerOpen && (
                          <div className="mt-3 space-y-2.5">
                            <div className="relative">
                              <Search
                                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                                aria-hidden="true"
                              />
                              <input
                                type="search"
                                value={actionPickerQuery}
                                onChange={(e) => setActionPickerQuery(e.target.value)}
                                placeholder={isEn ? 'Search action services (Channel Hub, Email, Bot...)' : '搜索执行服务（如 渠道中心、邮件中继、群机器人...）'}
                                className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="action-service-picker">
                              {filteredActionPickerServices.map((svc) => {
                                const active = act.serviceId === svc.id;
                                return (
                                  <button
                                    key={svc.id}
                                    type="button"
                                    data-testid={`pick-action-${svc.id}`}
                                    onClick={() => handleSelectActionService(act.id, svc.id)}
                                    className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors ${
                                      active
                                        ? 'border-emerald-600 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/40'
                                        : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                      {renderServiceIcon(svc.icon, 'h-4 w-4')}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                        {isEn ? svc.nameEn : svc.nameZh}
                                      </div>
                                      <div className="mt-0.5 line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">
                                        {svc.isOfficial ? (isEn ? 'Official' : '官方') : svc.authorName}
                                      </div>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Selected Action Config */}
                        {aSvc && !pickerOpen && (
                          <div className="mt-3 space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                            {aSvc.capabilities.filter((c) => c.type === 'action').length > 1 ? (
                              <div>
                                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                  {isEn ? 'Action' : '执行动作'}
                                </label>
                                <select
                                  value={act.capabilityId}
                                  onChange={(e) => handleSelectActionCapability(act.id, e.target.value)}
                                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                >
                                  {aSvc.capabilities
                                    .filter((c) => c.type === 'action')
                                    .map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {isEn ? c.nameEn : c.nameZh}
                                      </option>
                                    ))}
                                </select>
                              </div>
                            ) : (
                              aCap && (
                                <div className="text-xs text-slate-600 dark:text-slate-400">
                                  <span className="font-medium text-slate-800 dark:text-slate-200">
                                    {isEn ? aCap.nameEn : aCap.nameZh}
                                  </span>
                                  <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                                  <span>{isEn ? aCap.descriptionEn : aCap.descriptionZh}</span>
                                </div>
                              )
                            )}

                            {/* Clickable Ingredients insert bar */}
                            {availableIngredients.length > 0 &&
                              aCap?.configSchema.some((f) => f.key === 'titleTemplate' || f.key === 'contentTemplate') && (
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {isEn ? 'Insert variable:' : '点击插入变量：'}
                                  </span>
                                  {availableIngredients.slice(0, 6).map((ing) => (
                                    <button
                                      key={ing.key}
                                      type="button"
                                      onClick={() =>
                                        setActionSteps((prev) =>
                                          prev.map((x) =>
                                            x.id === act.id
                                              ? {
                                                  ...x,
                                                  config: {
                                                    ...x.config,
                                                    contentTemplate: `${String(x.config.contentTemplate || '')} {{${ing.key}}}`.trim(),
                                                  },
                                                }
                                              : x
                                          )
                                        )
                                      }
                                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-blue-700 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300"
                                    >
                                      {`{{${ing.key}}}`}
                                    </button>
                                  ))}
                                </div>
                              )}

                            {/* Action Config Fields */}
                            {aCap && aCap.configSchema.length > 0 && (
                              <div className="grid gap-3 sm:grid-cols-2">
                                {aCap.configSchema.map((field) =>
                                  renderSchemaField({
                                    field,
                                    config: act.config,
                                    onUpdateField: (key, val) =>
                                      setActionSteps((prev) =>
                                        prev.map((x) =>
                                          x.id === act.id ? { ...x, config: { ...x.config, [key]: val } } : x
                                        )
                                      ),
                                    accentColor: 'emerald',
                                  })
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={handleAddActionStep}
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {isEn ? 'Add another parallel action' : '添加并行执行动作'}
                  </button>
                </div>

                {/* Metadata: Name, Description, Template Visibility, & Collapsible Quota */}
                <div className="mt-5 space-y-4 border-t border-slate-200 pt-5 dark:border-slate-800">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="composer-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        {composerMode === 'template'
                          ? isEn
                            ? 'Template Name'
                            : '模板名称'
                          : isEn
                            ? 'Applet Name'
                            : '应用名称'}
                      </label>
                      <input
                        id="composer-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={suggestedName}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="composer-desc" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        {isEn ? 'Description (optional)' : '简要说明（可选）'}
                      </label>
                      <input
                        id="composer-desc"
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder={isEn ? 'What does this workflow automate?' : '描述这个组合的应用场景...'}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {/* Template Visibility Selector */}
                  {composerMode === 'template' && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                      <span className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {isEn ? 'Template Visibility' : '发布范围'}
                      </span>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setTemplateVisibility('official')}
                            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
                              templateVisibility === 'official'
                                ? 'border-blue-600 bg-blue-600 text-white'
                                : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                            }`}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            {isEn ? 'Official (Admin)' : '官方模板（管理员）'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setTemplateVisibility('shared')}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
                            templateVisibility === 'shared'
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          {isEn ? 'Community Shared' : '公开分享到模板中心'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setTemplateVisibility('private')}
                          className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                            templateVisibility === 'private'
                              ? 'border-slate-800 bg-slate-800 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                              : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {isEn ? 'Private Only' : '仅自己可见'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Collapsible Application Quota Settings */}
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setQuotaExpanded((prev) => !prev)}
                      className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50"
                    >
                      <span className="inline-flex items-center gap-2">
                        <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        {isEn ? 'Application Quota & Rate Limit' : 'Application 额度设置'}
                        <span className="font-mono text-[11px] font-normal text-slate-500">
                          ({quota.dailyRunLimit}/日 · {quota.monthlyRunLimit}/月 · {quota.rateLimitPerMin}/分)
                        </span>
                      </span>
                      {quotaExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>

                    {quotaExpanded && (
                      <div className="grid gap-3 border-t border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {isEn ? 'Daily Limit (0=∞)' : '每日上限 (0不限)'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={quota.dailyRunLimit}
                            onChange={(e) => setQuota((q) => ({ ...q, dailyRunLimit: Math.max(0, Number(e.target.value) || 0) }))}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {isEn ? 'Monthly Limit (0=∞)' : '每月上限 (0不限)'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={quota.monthlyRunLimit}
                            onChange={(e) => setQuota((q) => ({ ...q, monthlyRunLimit: Math.max(0, Number(e.target.value) || 0) }))}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {isEn ? 'Rate Limit / Min' : '每分钟限流'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={quota.rateLimitPerMin}
                            onChange={(e) => setQuota((q) => ({ ...q, rateLimitPerMin: Math.max(0, Number(e.target.value) || 0) }))}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {isEn ? 'Monthly AI Limit' : '每月 AI 上限'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={quota.monthlyAiLimit}
                            onChange={(e) => setQuota((q) => ({ ...q, monthlyAiLimit: Math.max(0, Number(e.target.value) || 0) }))}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {isEn ? 'When Limit Reached' : '超额策略'}
                          </label>
                          <select
                            value={quota.onLimitReached}
                            onChange={(e) =>
                              setQuota((q) => ({ ...q, onLimitReached: e.target.value as AppletQuotaExhaustedPolicy }))
                            }
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          >
                            <option value="block">{isEn ? 'Block execution' : '拦截并记录超额'}</option>
                            <option value="degrade_skip_ai">{isEn ? 'Degrade (skip AI steps)' : '降级跳过 AI 步骤继续推送'}</option>
                            <option value="warn_only">{isEn ? 'Warn only (allow)' : '仅告警放行'}</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="hidden truncate text-xs text-slate-500 sm:block dark:text-slate-400">
                  {suggestedName}
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setComposerOpen(false)}
                    className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {isEn ? 'Cancel' : '取消'}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    data-testid="composer-submit-btn"
                    className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    {saving
                      ? isEn
                        ? 'Saving...'
                        : '保存中...'
                      : composerMode === 'template'
                        ? isEn
                          ? 'Publish Template'
                          : '发布模板'
                        : editingAppletId
                          ? isEn
                            ? 'Save Changes'
                            : '保存修改'
                          : isEn
                            ? 'Create & Enable'
                            : '创建并启用'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Publish Applet as Template Modal */}
      {publishSourceApplet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isEn ? 'Publish as Template' : '发布为模板'}
            data-testid="publish-template-modal"
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-50">
                  {isEn ? 'Publish to Template Center' : '发布为模板'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {isEn
                    ? 'Share this workflow so others (or yourself) can instantiate it in one click.'
                    : '将当前应用组合沉淀为模板，方便自己复用或分享到模板中心。'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close publish modal"
                onClick={() => setPublishSourceApplet(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmPublishTemplate} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="pub-tpl-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Template Name' : '模板名称'}
                </label>
                <input
                  id="pub-tpl-name"
                  type="text"
                  required
                  value={publishName}
                  onChange={(e) => setPublishName(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="pub-tpl-desc" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Description' : '模板说明'}
                </label>
                <textarea
                  id="pub-tpl-desc"
                  rows={2}
                  value={publishDesc}
                  onChange={(e) => setPublishDesc(e.target.value)}
                  placeholder={isEn ? 'Explain what this template solves...' : '简要说明该模板的适用场景...'}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Visibility' : '可见范围'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setPublishVis('official')}
                      className={`inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-medium ${
                        publishVis === 'official'
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {isEn ? 'Official' : '官方'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPublishVis('shared')}
                    className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                      publishVis === 'shared'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {isEn ? 'Community Shared' : '社区共享'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPublishVis('private')}
                    className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                      publishVis === 'private'
                        ? 'border-slate-800 bg-slate-800 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                        : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {isEn ? 'Private' : '仅自己可见'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPublishSourceApplet(null)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  {isEn ? 'Cancel' : '取消'}
                </button>
                <button
                  type="submit"
                  disabled={publishing}
                  data-testid="confirm-publish-template-btn"
                  className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {publishing ? (isEn ? 'Publishing...' : '发布中...') : isEn ? 'Publish' : '确认发布'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isEn ? 'Confirm Delete' : '确认删除'}
          data-testid="confirm-delete-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                  {deleteTarget.kind === 'applet'
                    ? isEn
                      ? 'Delete Applet?'
                      : '确认删除应用？'
                    : isEn
                      ? 'Delete Template?'
                      : '确认删除模板？'}
                </h3>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {isEn
                    ? `Are you sure you want to delete "${deleteTarget.item.name}"? This action cannot be undone.`
                    : `确定要删除「${deleteTarget.item.name}」吗？删除后无法恢复。`}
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
                data-testid="confirm-delete-btn"
                onClick={handleConfirmDelete}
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
