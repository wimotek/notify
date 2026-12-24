import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Send,
  Server,
  Settings,
  Store,
  Terminal,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import type {
  BackupRecord,
  DashboardSummary,
  DeliveryLog,
  Locale,
  NotificationChannel,
  PendingOAuthProfile,
  RelayAlertPolicy,
  RelayIncidentAlert,
  SmtpInboundConfig,
  SmtpQueueItem,
  SmtpRelay,
  SmtpRoutingStrategy,
  SystemConfig,
  SystemSmtpAccess,
  ThemeMode,
  ToastItem,
  ToastType,
  UserAccount,
  UserGroup,
  UserPortalPayload,
} from './types/notify';
import type { AutomationOverviewPayload, ServiceDefinition } from './types/automation';
import { getDict, LOCALE_LABELS } from './lib/i18n';
import { dismissToastById, enqueueToast } from './lib/toastQueue';
import { apiRequest, setAuthToken } from './lib/api';
import { ToastContainer } from './components/ToastContainer';
import { ThemeSelector } from './components/ThemeSelector';
import { SetupWizard } from './components/SetupWizard';
import { LandingView } from './components/LandingView';
import { LoginView } from './components/LoginView';
import { UserPortalView } from './components/UserPortalView';
import { DashboardView } from './components/DashboardView';
import { ChannelsView } from './components/ChannelsView';
import { SmtpPoolView } from './components/SmtpPoolView';
import { UsersGroupsView } from './components/UsersGroupsView';
import { PlaygroundView } from './components/PlaygroundView';
import { LogsView } from './components/LogsView';
import { SystemView } from './components/SystemView';
import { ServiceStoreView } from './components/ServiceStoreView';
import { AppletStudioView } from './components/AppletStudioView';

type NavTab =
  | 'portal'
  | 'applets'
  | 'services'
  | 'dashboard'
  | 'channels'
  | 'smtp'
  | 'users'
  | 'playground'
  | 'logs'
  | 'system';

export default function App() {
  const [locale, setLocale] = useState<Locale>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('notify_locale') : null;
    return saved === 'en-US' || saved === 'ja-JP' || saved === 'zh-CN' ? saved : 'zh-CN';
  });

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('notify_theme') : null;
    if (saved === 'dark' || saved === 'light' || saved === 'system') return saved;
    return 'system';
  });

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [bootLoading, setBootLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [defaultIssuerUrl, setDefaultIssuerUrl] = useState('');
  const [siteTitle, setSiteTitle] = useState('notify');
  const [siteSubtitle, setSiteSubtitle] = useState('');

  const [publicView, setPublicView] = useState<'landing' | 'login'>('landing');
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [initialPendingOAuth, setInitialPendingOAuth] = useState<PendingOAuthProfile | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [portal, setPortal] = useState<UserPortalPayload | null>(null);
  const [automation, setAutomation] = useState<AutomationOverviewPayload | null>(null);
  const [preselectedService, setPreselectedService] = useState<ServiceDefinition | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [smtpStrategy, setSmtpStrategy] = useState<SmtpRoutingStrategy>('failover');
  const [relays, setRelays] = useState<SmtpRelay[]>([]);
  const [smtpInboundConfig, setSmtpInboundConfig] = useState<SmtpInboundConfig | null>(null);
  const [relayAlertPolicy, setRelayAlertPolicy] = useState<RelayAlertPolicy | null>(null);
  const [relayAlerts, setRelayAlerts] = useState<RelayIncidentAlert[]>([]);
  const [smtpQueue, setSmtpQueue] = useState<SmtpQueueItem[]>([]);
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [logs, setLogs] = useState<DeliveryLog[]>([]);
  const [system, setSystem] = useState<SystemConfig | null>(null);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [sendingQuick, setSendingQuick] = useState(false);
  const [channelScope, setChannelScope] = useState<'system' | 'personal'>('system');
  const [smtpScope, setSmtpScope] = useState<'system' | 'personal'>('system');
  const [systemSmtpAccess, setSystemSmtpAccess] = useState<SystemSmtpAccess | null>(null);

  const t = getDict(locale);
  const isAdmin = currentUser?.role === 'super_admin' || currentUser?.role === 'admin';
  const effectiveSiteTitle = (system?.siteTitle || siteTitle || 'notify').trim() || 'notify';
  const effectiveSiteSubtitle = (system?.siteSubtitle ?? siteSubtitle ?? '').trim();

  useEffect(() => {
    document.title = effectiveSiteSubtitle ? `${effectiveSiteTitle} — ${effectiveSiteSubtitle}` : effectiveSiteTitle;
  }, [effectiveSiteTitle, effectiveSiteSubtitle]);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const isDark = theme === 'dark' || (theme === 'system' && media.matches);
      root.classList.toggle('dark', isDark);
    };

    applyTheme();
    window.localStorage.setItem('notify_theme', theme);

    if (theme === 'system') {
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
    return undefined;
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
    window.localStorage.setItem('notify_locale', locale);
  }, [locale]);

  const notify = useCallback((type: ToastType, message: string, detail?: string) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => enqueueToast(prev, { id, type, message, detail }));
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => dismissToastById(prev, id));
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; payload?: { title?: string; body?: string; priority?: string } } | undefined;
      if (msg?.type === 'NOTIFY_PUSH_RECEIVED' && msg.payload) {
        const toastType: ToastType =
          msg.payload.priority === 'critical'
            ? 'error'
            : msg.payload.priority === 'high'
              ? 'warning'
              : 'info';
        notify(toastType, msg.payload.title || 'notify 通知提醒', msg.payload.body || '');
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [notify]);

  const refreshWorkspace = useCallback(
    async (
      roleOverride?: UserAccount['role'],
      scopeOverrides?: { channelScope?: 'system' | 'personal'; smtpScope?: 'system' | 'personal' }
    ) => {
      let effectiveRole = roleOverride;
      try {
        const portalRes = await apiRequest<UserPortalPayload>('/api/me/portal');
        setPortal(portalRes);
        if (portalRes.systemSmtpAccess) setSystemSmtpAccess(portalRes.systemSmtpAccess);
        effectiveRole = roleOverride || portalRes.user.role;
      } catch {
        // Continue loading admin endpoints even if portal endpoint returns an error
      }
      try {
        const autoRes = await apiRequest<AutomationOverviewPayload>('/api/automation/overview');
        setAutomation(autoRes);
      } catch {
        // Allow workspace to render even if automation endpoint fails temporarily
      }

      const isEffectiveAdmin = effectiveRole === 'super_admin' || effectiveRole === 'admin';
      const activeChScope = isEffectiveAdmin ? scopeOverrides?.channelScope ?? channelScope : 'personal';
      const activeSmtpScope = isEffectiveAdmin ? scopeOverrides?.smtpScope ?? smtpScope : 'personal';

      if (!isEffectiveAdmin) {
        const memberResults = await Promise.allSettled([
          apiRequest<{ channels: NotificationChannel[] }>('/api/channels?scope=personal'),
          apiRequest<{
            strategy: SmtpRoutingStrategy;
            relays: SmtpRelay[];
            systemSmtpAccess?: SystemSmtpAccess;
          }>('/api/smtp?scope=personal'),
          apiRequest<{ logs: DeliveryLog[] }>('/api/logs'),
        ]);
        if (memberResults[0].status === 'fulfilled') {
          setChannels(Array.isArray(memberResults[0].value.channels) ? memberResults[0].value.channels : []);
        }
        if (memberResults[1].status === 'fulfilled') {
          const smtpRes = memberResults[1].value;
          setSmtpStrategy(smtpRes.strategy || 'failover');
          setRelays(Array.isArray(smtpRes.relays) ? smtpRes.relays : []);
          if (smtpRes.systemSmtpAccess) setSystemSmtpAccess(smtpRes.systemSmtpAccess);
          setSmtpQueue([]);
          setRelayAlerts([]);
        }
        if (memberResults[2].status === 'fulfilled') {
          setLogs(Array.isArray(memberResults[2].value.logs) ? memberResults[2].value.logs : []);
        }
        return;
      }

      const results = await Promise.allSettled([
        apiRequest<DashboardSummary>('/api/dashboard'),
        apiRequest<{ channels: NotificationChannel[] }>(`/api/channels?scope=${activeChScope}`),
        apiRequest<{
          strategy: SmtpRoutingStrategy;
          relays: SmtpRelay[];
          inboundConfig?: SmtpInboundConfig;
          alertPolicy?: RelayAlertPolicy;
          alerts?: RelayIncidentAlert[];
          queue?: SmtpQueueItem[];
          systemSmtpAccess?: SystemSmtpAccess;
        }>(`/api/smtp?scope=${activeSmtpScope}`),
        apiRequest<{ groups: UserGroup[] }>('/api/groups'),
        apiRequest<{ users: UserAccount[] }>('/api/users'),
        apiRequest<{ logs: DeliveryLog[] }>('/api/logs'),
        apiRequest<{ system: SystemConfig; backups: BackupRecord[] }>('/api/system'),
      ]);

      if (results[0].status === 'fulfilled') setSummary(results[0].value);
      if (results[1].status === 'fulfilled') {
        setChannels(Array.isArray(results[1].value.channels) ? results[1].value.channels : []);
      }
      if (results[2].status === 'fulfilled') {
        const smtpRes = results[2].value;
        setSmtpStrategy(smtpRes.strategy || 'failover');
        setRelays(Array.isArray(smtpRes.relays) ? smtpRes.relays : []);
        if (smtpRes.inboundConfig) setSmtpInboundConfig(smtpRes.inboundConfig);
        if (smtpRes.alertPolicy) setRelayAlertPolicy(smtpRes.alertPolicy);
        if (smtpRes.systemSmtpAccess) setSystemSmtpAccess(smtpRes.systemSmtpAccess);
        setRelayAlerts(Array.isArray(smtpRes.alerts) ? smtpRes.alerts : []);
        setSmtpQueue(Array.isArray(smtpRes.queue) ? smtpRes.queue : []);
      }
      if (results[3].status === 'fulfilled') {
        setGroups(Array.isArray(results[3].value.groups) ? results[3].value.groups : []);
      }
      if (results[4].status === 'fulfilled') {
        setUsers(Array.isArray(results[4].value.users) ? results[4].value.users : []);
      }
      if (results[5].status === 'fulfilled') {
        setLogs(Array.isArray(results[5].value.logs) ? results[5].value.logs : []);
      }
      if (results[6].status === 'fulfilled') {
        if (results[6].value.system) setSystem(results[6].value.system);
        setBackups(Array.isArray(results[6].value.backups) ? results[6].value.backups : []);
      }
    },
    [channelScope, smtpScope]
  );

  const handleChannelScopeChange = (nextScope: 'system' | 'personal') => {
    setChannelScope(nextScope);
    void refreshWorkspace(currentUser?.role, { channelScope: nextScope });
  };

  const handleSmtpScopeChange = (nextScope: 'system' | 'personal') => {
    setSmtpScope(nextScope);
    void refreshWorkspace(currentUser?.role, { smtpScope: nextScope });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const status = await apiRequest<{
          initialized: boolean;
          siteTitle?: string;
          siteSubtitle?: string;
          issuerUrl: string;
        }>('/api/setup/status');
        if (cancelled) return;
        setInitialized(status.initialized);
        setDefaultIssuerUrl(status.issuerUrl || window.location.origin);
        if (status.siteTitle) setSiteTitle(status.siteTitle);
        if (typeof status.siteSubtitle === 'string') setSiteSubtitle(status.siteSubtitle);

        if (status.initialized) {
          const authStatus = await apiRequest<{
            authenticated: boolean;
            token?: string;
            user?: UserAccount;
            system?: SystemConfig;
            siteTitle?: string;
            siteSubtitle?: string;
            pendingOAuth?: PendingOAuthProfile | null;
          }>('/api/auth/status');
          if (cancelled) return;
          if (authStatus.siteTitle) setSiteTitle(authStatus.siteTitle);
          if (typeof authStatus.siteSubtitle === 'string') setSiteSubtitle(authStatus.siteSubtitle);
          if (authStatus.authenticated && authStatus.token && authStatus.user) {
            setAuthToken(authStatus.token);
            setCurrentUser(authStatus.user);
            if (authStatus.system) setSystem(authStatus.system);
            setActiveTab(authStatus.user.role === 'member' ? 'portal' : 'dashboard');
            await refreshWorkspace(authStatus.user.role);
          } else if (authStatus.pendingOAuth) {
            setInitialPendingOAuth(authStatus.pendingOAuth);
            setPublicView('login');
          }
        }
      } catch {
        // Keep clean fallback
      } finally {
        if (!cancelled) setBootLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshWorkspace]);

  const handleAuthenticated = async (payload: {
    token: string;
    user: UserAccount;
    system?: SystemConfig;
  }) => {
    setAuthToken(payload.token);
    setInitialized(true);
    setInitialPendingOAuth(null);
    setCurrentUser(payload.user);
    if (payload.system) setSystem(payload.system);
    setActiveTab(payload.user.role === 'member' ? 'portal' : 'dashboard');
    try {
      await refreshWorkspace(payload.user.role);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load workspace');
    }
  };

  const handleLogout = async () => {
    let sloUrl: string | null = null;
    try {
      const res = await apiRequest<{ ok: boolean; sloUrl?: string | null }>('/api/auth/logout', { method: 'POST' });
      sloUrl = res.sloUrl || null;
    } catch {
      // ignore
    }
    setAuthToken(null);
    setCurrentUser(null);
    setPortal(null);
    setAutomation(null);
    setPreselectedService(null);
    setInitialPendingOAuth(null);
    setMobileMenuOpen(false);
    setPublicView('landing');
    setActiveTab('dashboard');
    setChannelScope('system');
    setSmtpScope('system');
    setSystemSmtpAccess(null);
    if (typeof window !== 'undefined' && (window.location.search || window.location.pathname !== '/')) {
      window.history.replaceState({}, '', '/');
    }
    notify('info', t.common.logoutHome);
    if (sloUrl && window.top === window.self) {
      window.location.assign(sloUrl);
    }
  };

  const handleQuickTest = async () => {
    setSendingQuick(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        logs: DeliveryLog[];
      }>('/api/v1/notify', {
        method: 'POST',
        body: {
          source: 'console',
          title: 'Notify Health Check & Relay Verification',
          content: 'Routine dispatch verification executed from Overview dashboard.',
          priority: 'normal',
          channels: ['smtp'],
        },
      });
      const relayUsed = res.logs?.[0]?.smtpRelayUsed;
      notify('success', 'Quick test delivered', relayUsed ? `Routed via ${relayUsed}` : undefined);
      await refreshWorkspace();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Quick test failed');
    } finally {
      setSendingQuick(false);
    }
  };

  if (bootLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        {t.common.loading}
      </div>
    );
  }

  if (!initialized) {
    return (
      <>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <SetupWizard
          locale={locale}
          setLocale={setLocale}
          theme={theme}
          setTheme={setTheme}
          defaultIssuerUrl={defaultIssuerUrl}
          onNotify={notify}
          onComplete={handleAuthenticated}
        />
      </>
    );
  }

  if (!currentUser) {
    return (
      <>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        {publicView === 'landing' && !initialPendingOAuth ? (
          <LandingView
            locale={locale}
            setLocale={setLocale}
            theme={theme}
            setTheme={setTheme}
            siteTitle={effectiveSiteTitle}
            siteSubtitle={effectiveSiteSubtitle}
            onOpenLogin={() => setPublicView('login')}
            onNotify={notify}
          />
        ) : (
          <LoginView
            locale={locale}
            setLocale={setLocale}
            theme={theme}
            setTheme={setTheme}
            siteTitle={effectiveSiteTitle}
            siteSubtitle={effectiveSiteSubtitle}
            initialPendingOAuth={initialPendingOAuth}
            onNotify={notify}
            onAuthenticated={handleAuthenticated}
            onBackHome={() => setPublicView('landing')}
          />
        )}
      </>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = isAdmin
    ? [
        { id: 'dashboard', label: t.nav.dashboard, icon: LayoutDashboard },
        { id: 'portal', label: t.nav.portal, icon: Send },
        { id: 'applets', label: t.nav.applets, icon: Workflow },
        { id: 'services', label: t.nav.services, icon: Store },
        { id: 'channels', label: t.nav.channels, icon: Bell },
        { id: 'smtp', label: t.nav.smtp, icon: Server },
        { id: 'users', label: t.nav.users, icon: Users },
        { id: 'playground', label: t.nav.playground, icon: Terminal },
        { id: 'logs', label: t.nav.logs, icon: FileText },
        { id: 'system', label: t.nav.system, icon: Settings },
      ]
    : [
        { id: 'portal', label: t.nav.portal, icon: Send },
        { id: 'applets', label: t.nav.applets, icon: Workflow },
        { id: 'services', label: t.nav.services, icon: Store },
        { id: 'channels', label: t.nav.myChannels, icon: Bell },
        { id: 'smtp', label: t.nav.mySmtp, icon: Server },
        { id: 'playground', label: t.nav.playground, icon: Terminal },
        { id: 'logs', label: t.nav.logs, icon: FileText },
      ];

  const activeNavLabel = navItems.find((n) => n.id === activeTab)?.label || navItems[0].label;

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 dark:border-slate-800 dark:bg-slate-900 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2">
            <Activity className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span className="truncate font-display text-base font-bold tracking-tight whitespace-nowrap">
              {effectiveSiteTitle}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 dark:border-slate-800">
          <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
            {currentUser.displayName}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
            {currentUser.email} · {currentUser.role}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            {t.common.logout}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="hidden max-w-[180px] truncate font-medium text-slate-900 sm:inline dark:text-slate-100">
                {effectiveSiteTitle}
              </span>
              <span aria-hidden="true" className="hidden sm:inline">/</span>
              <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Select language"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {(Object.keys(LOCALE_LABELS) as Locale[]).map((code) => (
                <option key={code} value={code}>
                  {LOCALE_LABELS[code]}
                </option>
              ))}
            </select>

            <ThemeSelector theme={theme} setTheme={setTheme} locale={locale} compact />

            <button
              type="button"
              onClick={handleLogout}
              title={t.common.logout}
              aria-label={t.common.logout}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-rose-800 dark:hover:bg-rose-950/60 dark:hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t.common.logout}</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {activeTab === 'portal' && (
            <UserPortalView locale={locale} portal={portal} onRefresh={refreshWorkspace} onNotify={notify} />
          )}
          {activeTab === 'applets' && (
            <AppletStudioView
              locale={locale}
              overview={automation}
              currentUserId={currentUser.id}
              isAdmin={isAdmin}
              preselectedService={preselectedService}
              onClearPreselectedService={() => setPreselectedService(null)}
              onOpenServiceStore={() => setActiveTab('services')}
              onRefresh={refreshWorkspace}
              onNotify={notify}
            />
          )}
          {activeTab === 'services' && (
            <ServiceStoreView
              locale={locale}
              services={automation?.services || []}
              currentUserId={currentUser.id}
              isAdmin={isAdmin}
              onRefresh={refreshWorkspace}
              onUseServiceInApplet={(svc) => {
                setPreselectedService(svc);
                setActiveTab('applets');
              }}
              onNotify={notify}
            />
          )}
          {activeTab === 'dashboard' && isAdmin && (
            <DashboardView
              locale={locale}
              summary={summary}
              relays={relays}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
              onQuickTest={handleQuickTest}
              sendingQuick={sendingQuick}
            />
          )}
          {activeTab === 'channels' && (
            <ChannelsView
              locale={locale}
              channels={channels}
              isAdmin={isAdmin}
              scope={isAdmin ? channelScope : 'personal'}
              onScopeChange={isAdmin ? handleChannelScopeChange : undefined}
              onRefresh={refreshWorkspace}
              onNotify={notify}
            />
          )}
          {activeTab === 'smtp' && (
            <SmtpPoolView
              locale={locale}
              strategy={smtpStrategy}
              relays={relays}
              inboundConfig={smtpInboundConfig}
              alertPolicy={relayAlertPolicy}
              alerts={relayAlerts}
              queue={smtpQueue}
              simMode={false}
              isAdmin={isAdmin}
              scope={isAdmin ? smtpScope : 'personal'}
              onScopeChange={isAdmin ? handleSmtpScopeChange : undefined}
              systemSmtpAccess={systemSmtpAccess}
              onRefresh={refreshWorkspace}
              onNotify={notify}
            />
          )}
          {activeTab === 'users' && isAdmin && (
            <UsersGroupsView
              locale={locale}
              groups={groups}
              users={users}
              channels={channels}
              currentUserId={currentUser.id}
              onRefresh={refreshWorkspace}
              onNotify={notify}
            />
          )}
          {activeTab === 'playground' && (
            <PlaygroundView
              locale={locale}
              portal={portal}
              onRefresh={refreshWorkspace}
              onNotify={notify}
            />
          )}
          {activeTab === 'logs' && <LogsView locale={locale} logs={logs} />}
          {activeTab === 'system' && isAdmin && (
            system ? (
              <SystemView
                locale={locale}
                system={system}
                backups={backups}
                onRefresh={refreshWorkspace}
                onNotify={notify}
              />
            ) : (
              <div className="rounded-lg border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
                <p className="text-sm text-slate-600 dark:text-slate-400">{t.common.loading}</p>
                <button
                  type="button"
                  onClick={() => refreshWorkspace(currentUser.role)}
                  className="mt-4 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  {locale === 'zh-CN' ? '重新加载系统配置' : 'Reload System Configuration'}
                </button>
              </div>
            )
          )}
        </main>
      </div>
    </div>
  );
}
