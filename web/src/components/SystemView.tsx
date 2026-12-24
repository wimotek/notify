import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Copy,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { BackupRecord, Locale, OAuthTestResult, SystemConfig, ToastType } from '../types/notify';
import { getDict } from '../lib/i18n';
import { apiRequest } from '../lib/api';

type SystemSubTab = 'site' | 'oauth' | 'security' | 'infra';

interface SystemViewProps {
  locale: Locale;
  system: SystemConfig;
  backups: BackupRecord[] | null | undefined;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  loading?: boolean;
  label: string;
  title?: string;
  onChange: (next: boolean) => void;
}

function ToggleSwitch({ id, checked, disabled = false, loading = false, label, title, onChange }: ToggleSwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title || label}
      disabled={disabled || loading}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
        checked ? 'bg-emerald-500 dark:bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
      } ${disabled || loading ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition-transform duration-150 ease-in-out ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function normalizeRedirectUri(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function SystemView({ locale, system, backups, onRefresh, onNotify }: SystemViewProps) {
  const t = getDict(locale);
  const isZh = locale === 'zh-CN';
  const safeBackups = Array.isArray(backups) ? backups : [];
  const runtimeCallbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '';

  const [subTab, setSubTab] = useState<SystemSubTab>('site');

  // Site settings state
  const [siteTitle, setSiteTitle] = useState(system.siteTitle || 'notify');
  const [siteSubtitle, setSiteSubtitle] = useState(system.siteSubtitle || '');
  const [issuerUrl, setIssuerUrl] = useState(system.issuerUrl || '');
  const [savingSite, setSavingSite] = useState(false);

  // Cache & Backup state
  const [redisAddr, setRedisAddr] = useState(system.redisAddr || '');
  const [redisUsername, setRedisUsername] = useState(system.redisUsername || '');
  const [redisPassword, setRedisPassword] = useState('');
  const [redisDb, setRedisDb] = useState(String(system.redisDb ?? 0));
  const [redisTls, setRedisTls] = useState(Boolean(system.redisTls));
  const [redisTestMsg, setRedisTestMsg] = useState<string | null>(null);
  const [testingRedis, setTestingRedis] = useState(false);
  const [retentionDays, setRetentionDays] = useState(String(system.backupRetentionDays ?? 14));
  const [intervalHours, setIntervalHours] = useState(String(system.backupIntervalHours ?? 24));
  const [savingInfra, setSavingInfra] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  // Strictly the 4 wimotek/OAuth parameters + registration switch + staged verification/activation
  const [oauthIssuer, setOauthIssuer] = useState(system.oauth?.issuer || 'https://auth.wimotek.com');
  const [oauthClientId, setOauthClientId] = useState(system.oauth?.clientId || 'wimotek_d56a6c9a7664');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [oauthRedirectUri, setOauthRedirectUri] = useState(system.oauth?.redirectUri || runtimeCallbackUrl);
  const [allowNewUserRegistration, setAllowNewUserRegistration] = useState(
    system.oauth?.allowNewUserRegistration !== false
  );
  // Link test diagnostic info is strictly transient — only shown when actively testing or right after a test run
  const [showLinkTestInfo, setShowLinkTestInfo] = useState(false);
  const [linkTestResult, setLinkTestResult] = useState<OAuthTestResult | null>(null);
  const [savingOAuth, setSavingOAuth] = useState(false);
  const [testingOAuth, setTestingOAuth] = useState(false);
  const [togglingOAuthEnable, setTogglingOAuthEnable] = useState(false);

  // Cloudflare Turnstile login protection settings
  const [tsEnabled, setTsEnabled] = useState(Boolean(system.turnstile?.enabled));
  const [tsSiteKey, setTsSiteKey] = useState(system.turnstile?.siteKey || '');
  const [tsSecretKey, setTsSecretKey] = useState('');
  const [savingTurnstile, setSavingTurnstile] = useState(false);

  useEffect(() => {
    setSiteTitle(system.siteTitle || 'notify');
    setSiteSubtitle(system.siteSubtitle || '');
    setIssuerUrl(system.issuerUrl || '');
    setRedisAddr(system.redisAddr || '');
    setRedisUsername(system.redisUsername || '');
    setRedisDb(String(system.redisDb ?? 0));
    setRedisTls(Boolean(system.redisTls));
    setRetentionDays(String(system.backupRetentionDays ?? 14));
    setIntervalHours(String(system.backupIntervalHours ?? 24));
    setOauthIssuer(system.oauth?.issuer || 'https://auth.wimotek.com');
    setOauthClientId(system.oauth?.clientId || 'wimotek_d56a6c9a7664');
    setOauthRedirectUri(system.oauth?.redirectUri || runtimeCallbackUrl);
    setAllowNewUserRegistration(system.oauth?.allowNewUserRegistration !== false);
    setTsEnabled(Boolean(system.turnstile?.enabled));
    setTsSiteKey(system.turnstile?.siteKey || '');
  }, [system, runtimeCallbackUrl]);

  const clearTransientLinkTest = () => {
    setShowLinkTestInfo(false);
    setLinkTestResult(null);
  };

  const handleSubTabChange = (nextTab: SystemSubTab) => {
    if (subTab === 'oauth' && nextTab !== 'oauth') {
      clearTransientLinkTest();
    }
    setSubTab(nextTab);
  };

  const oauthConnectionDirty =
    oauthIssuer.trim().replace(/\/+$/, '') !== (system.oauth?.issuer || '').trim().replace(/\/+$/, '') ||
    oauthClientId.trim() !== (system.oauth?.clientId || '').trim() ||
    normalizeRedirectUri(oauthRedirectUri) !== normalizeRedirectUri(system.oauth?.redirectUri || '') ||
    oauthClientSecret.trim() !== '';

  const oauthVerified = Boolean(system.oauth?.verified) && !oauthConnectionDirty;
  const oauthEnabled = Boolean(system.oauth?.enabled) && oauthVerified;
  const turnstileActive = Boolean(
    system.turnstile?.enabled && system.turnstile?.siteKey && system.turnstile?.hasSecretKey
  );

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextTitle = siteTitle.trim() || 'notify';
    setSavingSite(true);
    try {
      await apiRequest('/api/system', {
        method: 'PUT',
        body: {
          siteTitle: nextTitle,
          siteSubtitle: siteSubtitle.trim(),
          issuerUrl: issuerUrl.trim(),
        },
      });
      setSiteTitle(nextTitle);
      onNotify(
        'success',
        isZh ? '站点设置已保存并生效' : 'Site settings saved'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingSite(false);
    }
  };

  const handleTestRedis = async () => {
    if (!redisAddr.trim()) {
      onNotify('warning', 'Please enter a Redis address or redis(s):// URL first');
      return;
    }
    setTestingRedis(true);
    setRedisTestMsg(null);
    try {
      const res = await apiRequest<{ ok: boolean; detail: string }>('/api/system/test-redis', {
        method: 'POST',
        body: {
          redisAddr: redisAddr.trim(),
          redisUsername: redisUsername.trim(),
          redisPassword,
          redisDb: Math.min(15, Math.max(0, Number(redisDb) || 0)),
          redisTls,
        },
      });
      setRedisTestMsg(res.detail);
      onNotify('success', res.detail);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Redis connection test failed');
    } finally {
      setTestingRedis(false);
    }
  };

  const handleSaveInfra = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInfra(true);
    try {
      await apiRequest('/api/system', {
        method: 'PUT',
        body: {
          redisAddr: redisAddr.trim(),
          redisUsername: redisUsername.trim(),
          redisPassword: redisPassword || undefined,
          redisDb: Math.min(15, Math.max(0, Number(redisDb) || 0)),
          redisTls,
          cacheDriver: redisAddr.trim() ? 'redis' : 'sql_cache',
          backupRetentionDays: Math.max(1, Number(retentionDays) || 14),
          backupIntervalHours: Math.max(1, Number(intervalHours) || 24),
        },
      });
      setRedisPassword('');
      onNotify(
        'success',
        isZh ? '缓存与备份配置已保存' : 'Cache and backup settings saved'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingInfra(false);
    }
  };

  const buildOAuthDraftPayload = () => ({
    issuer: oauthIssuer.trim().replace(/\/+$/, ''),
    clientId: oauthClientId.trim(),
    clientSecret: oauthClientSecret.trim() || undefined,
    redirectUri: normalizeRedirectUri(oauthRedirectUri),
    allowNewUserRegistration,
  });

  const handleSaveOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOAuth(true);
    try {
      await apiRequest('/api/system', {
        method: 'PUT',
        body: { oauth: buildOAuthDraftPayload() },
      });
      setOauthClientSecret('');
      clearTransientLinkTest();
      onNotify(
        'success',
        isZh
          ? 'wimotek/OAuth 配置已保存，请点击「Link 连通性测试」验证后再正式启用'
          : 'wimotek/OAuth configuration saved. Run Link Test to verify before enabling.'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save OAuth settings');
    } finally {
      setSavingOAuth(false);
    }
  };

  const handleRunOAuthLinkTest = async () => {
    setTestingOAuth(true);
    setShowLinkTestInfo(true);
    setLinkTestResult(null);
    try {
      const res = await apiRequest<{ ok: boolean; result: OAuthTestResult; system: SystemConfig }>(
        '/api/system/oauth/test',
        {
          method: 'POST',
          body: { oauth: buildOAuthDraftPayload() },
        }
      );
      setOauthClientSecret('');
      setLinkTestResult(res.result);
      if (res.ok) {
        onNotify(
          'success',
          isZh
            ? 'Link 连通性测试通过！现在可以点击「正式启用统一认证」。'
            : 'Link test passed! You can now officially enable Unified SSO.'
        );
      } else {
        onNotify(
          'error',
          isZh ? 'Link 连通性测试未通过' : 'OAuth Link Test failed',
          res.result.error
        );
      }
      await onRefresh();
    } catch (err) {
      setShowLinkTestInfo(false);
      onNotify('error', err instanceof Error ? err.message : 'Link test failed');
    } finally {
      setTestingOAuth(false);
    }
  };

  const handleToggleOAuthEnable = async (nextEnabled: boolean) => {
    setTogglingOAuthEnable(true);
    try {
      await apiRequest('/api/system/oauth/enable', {
        method: 'POST',
        body: { enabled: nextEnabled },
      });
      onNotify(
        nextEnabled ? 'success' : 'info',
        nextEnabled
          ? isZh
            ? 'wimotek/OAuth 已正式启用，登录页现已开放统一认证入口'
            : 'wimotek/OAuth officially enabled on the login page'
          : isZh
            ? 'wimotek/OAuth 已停用'
            : 'wimotek/OAuth disabled'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update OAuth activation state');
    } finally {
      setTogglingOAuthEnable(false);
    }
  };

  const persistTurnstile = async (nextEnabled: boolean, quietIfMissingKeys = false) => {
    const trimmedSiteKey = tsSiteKey.trim();
    const trimmedSecretKey = tsSecretKey.trim();
    if (nextEnabled && !trimmedSiteKey) {
      if (quietIfMissingKeys) {
        setTsEnabled(true);
        onNotify(
          'warning',
          isZh
            ? '请先填写 TURNSTILE_SITE_KEY 和 SECRET_KEY 后点击保存'
            : 'Fill TURNSTILE_SITE_KEY and SECRET_KEY, then click Save'
        );
        return;
      }
      onNotify('warning', isZh ? '启用 Turnstile 前请填写 Site Key' : 'Please enter a Turnstile Site Key before enabling');
      return;
    }
    if (nextEnabled && !system.turnstile?.hasSecretKey && !trimmedSecretKey) {
      if (quietIfMissingKeys) {
        setTsEnabled(true);
        onNotify(
          'warning',
          isZh
            ? '请先填写 TURNSTILE_SECRET_KEY 后点击保存'
            : 'Fill TURNSTILE_SECRET_KEY, then click Save'
        );
        return;
      }
      onNotify('warning', isZh ? '启用 Turnstile 前请填写 Secret Key' : 'Please enter a Turnstile Secret Key before enabling');
      return;
    }
    setSavingTurnstile(true);
    try {
      await apiRequest('/api/system', {
        method: 'PUT',
        body: {
          turnstile: {
            enabled: nextEnabled,
            siteKey: trimmedSiteKey,
            secretKey: trimmedSecretKey || undefined,
          },
        },
      });
      setTsEnabled(nextEnabled);
      setTsSecretKey('');
      onNotify(
        nextEnabled ? 'success' : 'info',
        nextEnabled
          ? isZh
            ? 'Cloudflare Turnstile 登录防刷已启用'
            : 'Cloudflare Turnstile protection enabled'
          : isZh
            ? 'Cloudflare Turnstile 登录防刷已停用'
            : 'Cloudflare Turnstile protection disabled'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save Turnstile settings');
    } finally {
      setSavingTurnstile(false);
    }
  };

  const handleSaveTurnstile = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistTurnstile(tsEnabled, false);
  };

  const handleToggleTurnstile = async (nextEnabled: boolean) => {
    if (!nextEnabled) {
      await persistTurnstile(false, true);
      return;
    }
    await persistTurnstile(true, true);
  };

  const handleBackupNow = async () => {
    setBackingUp(true);
    try {
      const res = await apiRequest<{ backup: BackupRecord }>('/api/system/backups', { method: 'POST' });
      onNotify('success', 'Backup snapshot created', res.backup.filename);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Backup failed');
    } finally {
      setBackingUp(false);
    }
  };

  const inputBase =
    'ergo-input block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

  const subTabs: Array<{
    id: SystemSubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    statusDot?: string;
  }> = [
    { id: 'site', label: t.system.tabSite, icon: Globe },
    {
      id: 'oauth',
      label: t.system.tabOAuth,
      icon: KeyRound,
      statusDot: oauthEnabled ? 'bg-emerald-500' : oauthVerified ? 'bg-blue-500' : 'bg-amber-400',
    },
    {
      id: 'security',
      label: t.system.tabSecurity,
      icon: ShieldCheck,
      statusDot: turnstileActive ? 'bg-emerald-500' : undefined,
    },
    { id: 'infra', label: t.system.tabInfra, icon: Database },
  ];

  const previewTitle = siteTitle.trim() || 'notify';
  const previewSubtitle = siteSubtitle.trim() || t.login.subtitle;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {t.system.title}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.system.subtitle}</p>
      </div>

      {/* Sub-card category navigation */}
      <div
        role="tablist"
        aria-label={t.system.title}
        className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800"
      >
        {subTabs.map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSubTabChange(item.id)}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
              {item.statusDot && (
                <span className={`h-1.5 w-1.5 rounded-full ${item.statusDot}`} aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      {/* Sub-card 1: Site Settings (Title, Subtitle, External URL) */}
      {subTab === 'site' && (
        <form
          onSubmit={handleSaveSite}
          className="space-y-5 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.siteSection}</h2>
          </div>

          <div>
            <label htmlFor="sys-site-title" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.system.siteTitle}
            </label>
            <input
              id="sys-site-title"
              type="text"
              maxLength={80}
              value={siteTitle}
              onChange={(e) => setSiteTitle(e.target.value)}
              placeholder="notify"
              className={inputBase}
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{t.system.siteTitleHint}</p>
          </div>

          <div>
            <label htmlFor="sys-site-subtitle" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.system.siteSubtitle}
            </label>
            <input
              id="sys-site-subtitle"
              type="text"
              maxLength={160}
              value={siteSubtitle}
              onChange={(e) => setSiteSubtitle(e.target.value)}
              placeholder={t.login.subtitle}
              className={inputBase}
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{t.system.siteSubtitleHint}</p>
          </div>

          <div>
            <label htmlFor="sys-issuer" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.system.issuerUrl}
            </label>
            <input
              id="sys-issuer"
              type="url"
              value={issuerUrl}
              onChange={(e) => setIssuerUrl(e.target.value)}
              className={`${inputBase} font-mono`}
            />
          </div>

          {/* Live brand preview */}
          <div className="rounded-md border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{t.system.sitePreview}</div>
            <div className="mt-2 flex items-center gap-2.5">
              <Activity className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <div className="min-w-0">
                <div className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  {previewTitle}
                </div>
                <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {previewSubtitle}
                </div>
              </div>
            </div>
          </div>

          <div className="pt-1">
            <button
              type="submit"
              disabled={savingSite}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              {savingSite ? t.common.loading : t.system.saveSiteSettings}
            </button>
          </div>
        </form>
      )}

      {/* Sub-card 2: wimotek/OAuth Unified SSO */}
      {subTab === 'oauth' && (
        <form
          onSubmit={handleSaveOAuth}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.oauthSection}</h2>
            </div>

            <div className="flex items-center gap-3">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  oauthEnabled
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : oauthVerified
                      ? 'text-blue-700 dark:text-blue-400'
                      : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {oauthEnabled ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t.system.oauthStatusEnabled}
                  </>
                ) : oauthVerified ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {t.system.oauthStatusVerified}
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    {t.system.oauthStatusUnverified}
                  </>
                )}
              </span>

              <ToggleSwitch
                id="oauth-enable-switch"
                checked={oauthEnabled}
                disabled={!oauthEnabled && !oauthVerified}
                loading={togglingOAuthEnable}
                label={oauthEnabled ? t.system.oauthDisableBtn : t.system.oauthEnableBtn}
                title={
                  !oauthEnabled && !oauthVerified
                    ? t.system.oauthMustTestHint
                    : oauthEnabled
                      ? t.system.oauthDisableBtn
                      : t.system.oauthEnableBtn
                }
                onChange={(next) => {
                  if (next && !oauthVerified) {
                    onNotify('warning', t.system.oauthMustTestHint);
                    return;
                  }
                  void handleToggleOAuthEnable(next);
                }}
              />
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {t.system.oauthMustTestHint}{' '}
            <span className="font-mono">{oauthIssuer.replace(/\/+$/, '')}/.well-known/openid-configuration</span>
          </p>

          <div>
            <label htmlFor="oauth-issuer" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              OAUTH_ISSUER
            </label>
            <input
              id="oauth-issuer"
              type="url"
              value={oauthIssuer}
              onChange={(e) => {
                setOauthIssuer(e.target.value);
                clearTransientLinkTest();
              }}
              placeholder="https://auth.wimotek.com"
              className={`${inputBase} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="oauth-client-id" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              OAUTH_CLIENT_ID
            </label>
            <input
              id="oauth-client-id"
              type="text"
              value={oauthClientId}
              onChange={(e) => {
                setOauthClientId(e.target.value);
                clearTransientLinkTest();
              }}
              placeholder="wimotek_d56a6c9a7664"
              className={`${inputBase} font-mono`}
            />
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <label htmlFor="oauth-client-secret" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                OAUTH_CLIENT_SECRET
              </label>
              {system.oauth?.hasClientSecret ? (
                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  {t.system.oauthSecretConfigured}
                </span>
              ) : (
                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                  {t.system.oauthSecretNotConfigured}
                </span>
              )}
            </div>
            <input
              id="oauth-client-secret"
              type="password"
              autoComplete="new-password"
              value={oauthClientSecret}
              onChange={(e) => {
                setOauthClientSecret(e.target.value);
                clearTransientLinkTest();
              }}
              placeholder={
                system.oauth?.hasClientSecret
                  ? t.system.oauthSecretKeepPlaceholder
                  : t.system.oauthSecretEmptyPlaceholder
              }
              className={`${inputBase} font-mono`}
            />
            {system.oauth?.hasClientSecret && (
              <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{t.system.oauthSecretSavedHint}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="oauth-redirect-uri" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              OAUTH_REDIRECT_URI
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="oauth-redirect-uri"
                type="url"
                value={oauthRedirectUri}
                onChange={(e) => {
                  setOauthRedirectUri(e.target.value);
                  clearTransientLinkTest();
                }}
                placeholder={runtimeCallbackUrl || 'https://us2.wimotek.com/auth/callback'}
                className={`${inputBase} font-mono`}
              />
              {runtimeCallbackUrl && oauthRedirectUri !== runtimeCallbackUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setOauthRedirectUri(runtimeCallbackUrl);
                    clearTransientLinkTest();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
                >
                  {isZh ? '使用当前域名' : 'Use Current Origin'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(oauthRedirectUri);
                  onNotify('info', t.common.copied, oauthRedirectUri);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Copy className="h-3.5 w-3.5" />
                {t.common.copy}
              </button>
            </div>
            {runtimeCallbackUrl && (
              <div className="mt-1.5 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                <p>
                  {isZh ? '当前站点回调地址：' : 'Current runtime callback URI: '}
                  <code className="font-mono text-slate-700 dark:text-slate-300">{runtimeCallbackUrl}</code>
                </p>
                {/\/auth\/callback\/+$/.test(oauthRedirectUri.trim()) && (
                  <p className="text-amber-700 dark:text-amber-400">
                    {isZh
                      ? '检测到回调地址末尾有多余斜杠 “/”，保存或测试时将自动去除以匹配 wimotek/OAuth 精确校验。'
                      : 'Trailing slash detected; it will be trimmed automatically on save/test to match exact IdP validation.'}
                  </p>
                )}
                {normalizeRedirectUri(oauthRedirectUri) !== normalizeRedirectUri(runtimeCallbackUrl) && (
                  <p className="text-amber-700 dark:text-amber-400">
                    {isZh
                      ? '注意：当前访问域名与已配置的 OAUTH_REDIRECT_URI 不一致；若要在此域名下弹窗登录，请将上方回调地址加入 wimotek/OAuth 应用白名单并保持一致。'
                      : 'Note: Current origin differs from OAUTH_REDIRECT_URI. Register this runtime callback URI in your OAuth client to avoid invalid_request or cross-origin callback errors.'}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
            <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={allowNewUserRegistration}
                onChange={(e) => setAllowNewUserRegistration(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>
                <span className="font-semibold">{t.system.oauthAllowReg}</span>
                <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                  {t.system.oauthAllowRegHint}
                </span>
              </span>
            </label>
          </div>

          {/* Action Bar: Save -> Link Test (enable switch is in the top-right card header) */}
          <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
            <button
              type="submit"
              disabled={savingOAuth}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              {savingOAuth ? t.common.loading : t.common.save}
            </button>

            <button
              type="button"
              disabled={testingOAuth}
              onClick={handleRunOAuthLinkTest}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              {testingOAuth ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {testingOAuth ? t.common.loading : t.system.oauthTestLink}
            </button>
          </div>

          {/* Transient Link Test Output — shown ONLY when testing */}
          {showLinkTestInfo && (testingOAuth || linkTestResult) && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              {testingOAuth ? (
                <div className="flex items-center gap-2 text-xs font-medium text-blue-700 dark:text-blue-300">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>{t.system.oauthTestingLink}</span>
                </div>
              ) : linkTestResult ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${
                        linkTestResult.ok
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {linkTestResult.ok ? (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                      )}
                      {linkTestResult.ok
                        ? isZh
                          ? 'Link 连通性验证通过'
                          : 'OAuth Link Verification Passed'
                        : isZh
                          ? 'Link 连通性验证失败'
                          : 'OAuth Link Verification Failed'}
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {linkTestResult.latencyMs !== undefined ? `${linkTestResult.latencyMs}ms · ` : ''}
                        {new Date(linkTestResult.testedAt).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={clearTransientLinkTest}
                        aria-label={t.system.oauthHideTestInfo}
                        title={t.system.oauthHideTestInfo}
                        className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 divide-y divide-slate-200/80 dark:divide-slate-800">
                    {linkTestResult.checks.map((chk) => (
                      <div key={chk.name} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0 text-xs">
                        {chk.ok ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                        )}
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">{chk.name}</span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="break-all font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {chk.detail}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </form>
      )}

      {/* Sub-card 3: Login Security (Cloudflare Turnstile) */}
      {subTab === 'security' && (
        <form
          onSubmit={handleSaveTurnstile}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.turnstileSection}</h2>
            </div>

            <div className="flex items-center gap-3">
              <span
                className={`text-xs font-semibold ${
                  turnstileActive
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {turnstileActive ? t.common.enabled : t.common.disabled}
              </span>
              <ToggleSwitch
                id="ts-enabled"
                checked={tsEnabled}
                loading={savingTurnstile}
                label={t.system.turnstileEnable}
                title={t.system.turnstileEnable}
                onChange={(next) => {
                  void handleToggleTurnstile(next);
                }}
              />
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {t.system.turnstileHint}
          </p>

          <div>
            <label htmlFor="ts-site-key" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              TURNSTILE_SITE_KEY
            </label>
            <input
              id="ts-site-key"
              type="text"
              value={tsSiteKey}
              onChange={(e) => setTsSiteKey(e.target.value)}
              placeholder="0x4AAAAAAA..."
              className={`${inputBase} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="ts-secret-key" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              TURNSTILE_SECRET_KEY{' '}
              <span className="font-normal text-slate-500 dark:text-slate-400">
                ({system.turnstile?.hasSecretKey ? 'Configured on server — leave blank to keep' : 'Server-only secret'})
              </span>
            </label>
            <input
              id="ts-secret-key"
              type="password"
              value={tsSecretKey}
              onChange={(e) => setTsSecretKey(e.target.value)}
              placeholder={system.turnstile?.hasSecretKey ? '••••••••••••••••' : '0x4AAAAAAA...'}
              className={`${inputBase} font-mono`}
            />
          </div>

          <div className="pt-1">
            <button
              type="submit"
              disabled={savingTurnstile}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              {savingTurnstile ? t.common.loading : t.common.save}
            </button>
          </div>
        </form>
      )}

      {/* Sub-card 4: Cache, Infrastructure & Backups */}
      {subTab === 'infra' && (
        <div className="space-y-6">
          {/* Infrastructure summary strip */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <Database className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>{t.system.dbSection}</span>
              </div>
              <div className="mt-2 font-mono text-sm font-bold uppercase text-slate-900 dark:text-slate-100">
                {system.dbDriver}
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">{system.dbDsnMasked}</p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <HardDrive className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>{t.system.cacheSection}</span>
              </div>
              <div className="mt-2 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                {system.cacheDriver === 'redis'
                  ? `Redis${system.redisTls ? ' TLS' : ''} (${system.redisAddr})`
                  : 'SQL Cache (Auto Fallback)'}
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                OIDC Discovery: <code className="font-mono">/.well-known/openid-configuration</code>
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>{t.system.tlsSection}</span>
              </div>
              <div className="mt-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {system.tlsMode === 'mounted_certs' ? '/certs:ro Mounted TLS' : 'Self-Signed ECDSA P-256'}
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Configurable PUID/GUID (default 1000:1000) · /data RW · /certs RO
              </p>
            </div>
          </div>

          {/* Cache & Backup Settings Form */}
          <form
            onSubmit={handleSaveInfra}
            className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.cacheSection}</h2>

            <div>
              <label htmlFor="sys-redis" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.system.redisAddr}
              </label>
              <input
                id="sys-redis"
                type="text"
                value={redisAddr}
                onChange={(e) => {
                  const val = e.target.value;
                  setRedisAddr(val);
                  setRedisTestMsg(null);
                  if (val.trim().toLowerCase().startsWith('rediss://')) {
                    setRedisTls(true);
                  }
                }}
                placeholder="127.0.0.1:6379 或 rediss://default:pass@host:6379/0"
                className={`${inputBase} font-mono`}
              />
            </div>

            {redisAddr.trim() !== '' && (
              <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    id="sys-redis-tls"
                    type="checkbox"
                    checked={redisTls}
                    onChange={(e) => {
                      setRedisTls(e.target.checked);
                      setRedisTestMsg(null);
                    }}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>{t.system.redisTls}</span>
                </label>

                <div>
                  <label htmlFor="sys-redis-user" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.system.redisUsername}
                  </label>
                  <input
                    id="sys-redis-user"
                    type="text"
                    value={redisUsername}
                    onChange={(e) => {
                      setRedisUsername(e.target.value);
                      setRedisTestMsg(null);
                    }}
                    placeholder="default"
                    className={`${inputBase} font-mono`}
                  />
                </div>

                <div>
                  <label htmlFor="sys-redis-pass" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.system.redisPassword}{' '}
                    {system.redisHasPassword && (
                      <span className="font-normal text-slate-500 dark:text-slate-400">(Configured)</span>
                    )}
                  </label>
                  <input
                    id="sys-redis-pass"
                    type="password"
                    value={redisPassword}
                    onChange={(e) => {
                      setRedisPassword(e.target.value);
                      setRedisTestMsg(null);
                    }}
                    placeholder={system.redisHasPassword ? '••••••••••••••••' : '••••••••'}
                    className={`${inputBase} font-mono`}
                  />
                </div>

                <div>
                  <label htmlFor="sys-redis-db" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.system.redisDb}
                  </label>
                  <input
                    id="sys-redis-db"
                    type="number"
                    min={0}
                    max={15}
                    value={redisDb}
                    onChange={(e) => {
                      setRedisDb(e.target.value);
                      setRedisTestMsg(null);
                    }}
                    className={`${inputBase} font-mono tabular-nums`}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={testingRedis}
                    onClick={handleTestRedis}
                    className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {testingRedis ? t.common.loading : t.system.testRedis}
                  </button>
                  {redisTestMsg && (
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{redisTestMsg}</span>
                  )}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="sys-interval" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.system.backupInterval}
              </label>
              <input
                id="sys-interval"
                type="number"
                min={1}
                value={intervalHours}
                onChange={(e) => setIntervalHours(e.target.value)}
                className={`${inputBase} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label htmlFor="sys-retention" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.system.backupRetention}
              </label>
              <input
                id="sys-retention"
                type="number"
                min={1}
                value={retentionDays}
                onChange={(e) => setRetentionDays(e.target.value)}
                className={`${inputBase} font-mono tabular-nums`}
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={savingInfra}
                className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                {savingInfra ? t.common.loading : t.system.saveSettings}
              </button>
            </div>
          </form>

          {/* Backups table */}
          <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Database Backup Snapshots</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Retention window: latest {system.backupRetentionDays} days · WAL checkpointed
                </p>
              </div>
              <button
                type="button"
                disabled={backingUp}
                onClick={handleBackupNow}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {backingUp ? t.common.loading : t.system.runBackup}
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="px-6 py-3 font-medium">Archive</th>
                    <th className="px-4 py-3 font-medium">Driver</th>
                    <th className="px-4 py-3 text-right font-medium">Size</th>
                    <th className="px-6 py-3 text-right font-medium">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {safeBackups.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        {isZh ? '暂无数据库备份快照，点击右上角按钮立即创建。' : 'No backup snapshots yet. Click Run Backup Now to create one.'}
                      </td>
                    </tr>
                  ) : (
                    safeBackups.map((b) => (
                      <tr key={b.id}>
                        <td className="px-6 py-3 font-mono text-slate-800 dark:text-slate-200">{b.filename}</td>
                        <td className="px-4 py-3 font-mono uppercase text-slate-600 dark:text-slate-400">{b.dbDriver}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {((b.sizeBytes || 0) / 1024).toFixed(1)} KB
                        </td>
                        <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {new Date(b.createdAt).toLocaleString()}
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
    </div>
  );
}
