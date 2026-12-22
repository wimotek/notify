import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  HardDrive,
  KeyRound,
  Link2,
  Power,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { BackupRecord, Locale, OAuthTestResult, SystemConfig, ToastType } from '../types/notify';
import { getDict } from '../lib/i18n';
import { apiRequest } from '../lib/api';
import { openCenteredOAuthPopup } from '../lib/oauthPopup';

interface SystemViewProps {
  locale: Locale;
  system: SystemConfig;
  backups: BackupRecord[] | null | undefined;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

export function SystemView({ locale, system, backups, onRefresh, onNotify }: SystemViewProps) {
  const t = getDict(locale);
  const isZh = locale === 'zh-CN';
  const safeBackups = Array.isArray(backups) ? backups : [];
  const runtimeCallbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '';

  const [issuerUrl, setIssuerUrl] = useState(system.issuerUrl || '');
  const [redisAddr, setRedisAddr] = useState(system.redisAddr || '');
  const [redisUsername, setRedisUsername] = useState(system.redisUsername || '');
  const [redisPassword, setRedisPassword] = useState('');
  const [redisDb, setRedisDb] = useState(String(system.redisDb ?? 0));
  const [redisTls, setRedisTls] = useState(Boolean(system.redisTls));
  const [redisTestMsg, setRedisTestMsg] = useState<string | null>(null);
  const [testingRedis, setTestingRedis] = useState(false);
  const [retentionDays, setRetentionDays] = useState(String(system.backupRetentionDays ?? 14));
  const [intervalHours, setIntervalHours] = useState(String(system.backupIntervalHours ?? 24));

  // Strictly the 4 wimotek/OAuth parameters + registration switch + staged verification/activation
  const [oauthIssuer, setOauthIssuer] = useState(system.oauth?.issuer || 'https://auth.wimotek.com');
  const [oauthClientId, setOauthClientId] = useState(system.oauth?.clientId || 'wimotek_d56a6c9a7664');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [oauthRedirectUri, setOauthRedirectUri] = useState(system.oauth?.redirectUri || runtimeCallbackUrl);
  const [allowNewUserRegistration, setAllowNewUserRegistration] = useState(
    system.oauth?.allowNewUserRegistration !== false
  );
  const [lastTestResult, setLastTestResult] = useState<OAuthTestResult | undefined>(
    system.oauth?.lastTestResult
  );

  // Cloudflare Turnstile login protection settings
  const [tsEnabled, setTsEnabled] = useState(Boolean(system.turnstile?.enabled));
  const [tsSiteKey, setTsSiteKey] = useState(system.turnstile?.siteKey || '');
  const [tsSecretKey, setTsSecretKey] = useState('');
  const [savingTurnstile, setSavingTurnstile] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savingOAuth, setSavingOAuth] = useState(false);
  const [testingOAuth, setTestingOAuth] = useState(false);
  const [popupTestingOAuth, setPopupTestingOAuth] = useState(false);
  const [togglingOAuthEnable, setTogglingOAuthEnable] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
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
    setLastTestResult(system.oauth?.lastTestResult);
    setTsEnabled(Boolean(system.turnstile?.enabled));
    setTsSiteKey(system.turnstile?.siteKey || '');
  }, [system, runtimeCallbackUrl]);

  // Listen for centered OAuth popup test completion message
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_TEST_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setPopupTestingOAuth(false);
        const email = event.data?.profile?.email;
        onNotify(
          'success',
          isZh ? 'wimotek/OAuth 弹窗授权测试通过！现在可以正式启用。' : 'wimotek/OAuth popup test passed! Ready to enable.',
          email ? `Verified identity: ${email}` : undefined
        );
        void onRefresh();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setPopupTestingOAuth(false);
        const errMsg = typeof event.data?.error === 'string' ? event.data.error : 'Popup OAuth test failed';
        onNotify('error', errMsg);
        void onRefresh();
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPopupPolling();
    };
  }, [isZh, onNotify, onRefresh, stopPopupPolling]);

  const oauthConnectionDirty =
    oauthIssuer.trim().replace(/\/+$/, '') !== (system.oauth?.issuer || '').trim().replace(/\/+$/, '') ||
    oauthClientId.trim() !== (system.oauth?.clientId || '').trim() ||
    oauthRedirectUri.trim() !== (system.oauth?.redirectUri || '').trim() ||
    oauthClientSecret.trim() !== '';

  const oauthVerified = Boolean(system.oauth?.verified) && !oauthConnectionDirty;
  const oauthEnabled = Boolean(system.oauth?.enabled) && oauthVerified;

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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/system', {
        method: 'PUT',
        body: {
          issuerUrl: issuerUrl.trim(),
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
      onNotify('success', 'System architecture settings saved');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const buildOAuthDraftPayload = () => ({
    issuer: oauthIssuer.trim(),
    clientId: oauthClientId.trim(),
    clientSecret: oauthClientSecret.trim() || undefined,
    redirectUri: oauthRedirectUri.trim(),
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
    try {
      const res = await apiRequest<{ ok: boolean; result: OAuthTestResult; system: SystemConfig }>(
        '/api/system/oauth/test',
        {
          method: 'POST',
          body: { oauth: buildOAuthDraftPayload() },
        }
      );
      setOauthClientSecret('');
      setLastTestResult(res.result);
      if (res.ok) {
        onNotify(
          'success',
          isZh ? 'Link 连通性测试通过！现在可以点击「正式启用统一认证」。' : 'Link test passed! You can now officially enable Unified SSO.'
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
      onNotify('error', err instanceof Error ? err.message : 'Link test failed');
    } finally {
      setTestingOAuth(false);
    }
  };

  const handlePopupTestOAuth = async () => {
    // Open centered popup synchronously inside user click gesture
    const popup = openCenteredOAuthPopup('wimotek_oauth_test_popup', 520, 680);
    if (!popup) {
      onNotify(
        'warning',
        isZh ? '弹窗被浏览器拦截，请允许弹出窗口后重试。' : 'Please allow popups to run the live OAuth popup test.'
      );
      return;
    }

    setPopupTestingOAuth(true);
    try {
      // Save any pending form edits first so popup uses exact current settings
      if (oauthConnectionDirty) {
        await apiRequest('/api/system', {
          method: 'PUT',
          body: { oauth: buildOAuthDraftPayload() },
        });
        setOauthClientSecret('');
      }
      const { url } = await apiRequest<{ url: string }>('/api/auth/url?mode=test');
      if (popup.closed) {
        setPopupTestingOAuth(false);
        return;
      }
      popup.location.replace(url);
      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setPopupTestingOAuth(false);
        void onRefresh();
      }, 450);
    } catch (err) {
      try {
        if (!popup.closed) popup.close();
      } catch {
        // ignore
      }
      setPopupTestingOAuth(false);
      onNotify('error', err instanceof Error ? err.message : 'Failed to start OAuth popup test');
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

  const handleSaveTurnstile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tsEnabled && !tsSiteKey.trim()) {
      onNotify('warning', isZh ? '启用 Turnstile 前请填写 Site Key' : 'Please enter a Turnstile Site Key before enabling');
      return;
    }
    if (tsEnabled && !system.turnstile?.hasSecretKey && !tsSecretKey.trim()) {
      onNotify('warning', isZh ? '启用 Turnstile 前请填写 Secret Key' : 'Please enter a Turnstile Secret Key before enabling');
      return;
    }
    setSavingTurnstile(true);
    try {
      await apiRequest('/api/system', {
        method: 'PUT',
        body: {
          turnstile: {
            enabled: tsEnabled,
            siteKey: tsSiteKey.trim(),
            secretKey: tsSecretKey.trim() || undefined,
          },
        },
      });
      setTsSecretKey('');
      onNotify(
        'success',
        isZh ? 'Cloudflare Turnstile 防刷配置已保存' : 'Cloudflare Turnstile settings saved'
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save Turnstile settings');
    } finally {
      setSavingTurnstile(false);
    }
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {t.system.title}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.system.subtitle}</p>
      </div>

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

      {/* wimotek/OAuth Unified SSO Configuration — Staged Configure -> Link Test -> Enable */}
      <form
        onSubmit={handleSaveOAuth}
        className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.oauthSection}</h2>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold">
            {oauthEnabled ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {t.system.oauthStatusEnabled}
              </span>
            ) : oauthVerified ? (
              <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {t.system.oauthStatusVerified}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                {t.system.oauthStatusUnverified}
              </span>
            )}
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
            onChange={(e) => setOauthIssuer(e.target.value)}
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
            onChange={(e) => setOauthClientId(e.target.value)}
            placeholder="wimotek_d56a6c9a7664"
            className={`${inputBase} font-mono`}
          />
        </div>

        <div>
          <label htmlFor="oauth-client-secret" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
            OAUTH_CLIENT_SECRET{' '}
            <span className="font-normal text-slate-500 dark:text-slate-400">
              ({system.oauth?.hasClientSecret ? 'Configured on server — leave blank to keep' : 'Optional / recommended server secret'})
            </span>
          </label>
          <input
            id="oauth-client-secret"
            type="password"
            value={oauthClientSecret}
            onChange={(e) => setOauthClientSecret(e.target.value)}
            placeholder={system.oauth?.hasClientSecret ? '••••••••••••••••' : 'Set via Secrets or enter here'}
            className={`${inputBase} font-mono`}
          />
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
              onChange={(e) => setOauthRedirectUri(e.target.value)}
              placeholder={runtimeCallbackUrl || 'https://us2.wimotek.com/auth/callback'}
              className={`${inputBase} font-mono`}
            />
            {runtimeCallbackUrl && oauthRedirectUri !== runtimeCallbackUrl && (
              <button
                type="button"
                onClick={() => setOauthRedirectUri(runtimeCallbackUrl)}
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
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              {isZh ? '当前站点回调地址：' : 'Current runtime callback URI: '}
              <code className="font-mono text-slate-700 dark:text-slate-300">{runtimeCallbackUrl}</code>
            </p>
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

        {/* Staged Action Bar: 1. Save Draft -> 2. Link Test / Popup Test -> 3. Enable Officially */}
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
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            {testingOAuth ? t.common.loading : t.system.oauthTestLink}
          </button>

          <button
            type="button"
            disabled={popupTestingOAuth}
            onClick={handlePopupTestOAuth}
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/80 px-3.5 py-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100/80 disabled:opacity-60 whitespace-nowrap dark:border-blue-900/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            {popupTestingOAuth ? t.common.loading : t.system.oauthPopupTest}
          </button>

          {oauthEnabled ? (
            <button
              type="button"
              disabled={togglingOAuthEnable}
              onClick={() => handleToggleOAuthEnable(false)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60 whitespace-nowrap dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300"
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              {togglingOAuthEnable ? t.common.loading : t.system.oauthDisableBtn}
            </button>
          ) : (
            <button
              type="button"
              disabled={!oauthVerified || togglingOAuthEnable}
              onClick={() => handleToggleOAuthEnable(true)}
              title={!oauthVerified ? t.system.oauthMustTestHint : t.system.oauthEnableBtn}
              className={`ml-auto inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                oauthVerified
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-500'
              }`}
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              {togglingOAuthEnable ? t.common.loading : t.system.oauthEnableBtn}
            </button>
          )}
        </div>

        {/* Live Link Test Diagnostic Output */}
        {lastTestResult && !oauthConnectionDirty && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1.5 font-semibold ${
                  lastTestResult.ok
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {lastTestResult.ok ? (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                )}
                {lastTestResult.ok
                  ? isZh
                    ? 'Link 连通性验证通过'
                    : 'OAuth Link Verification Passed'
                  : isZh
                    ? 'Link 连通性验证失败'
                    : 'OAuth Link Verification Failed'}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {lastTestResult.latencyMs !== undefined ? `${lastTestResult.latencyMs}ms · ` : ''}
                {new Date(lastTestResult.testedAt).toLocaleString()}
              </span>
            </div>

            <div className="mt-3 divide-y divide-slate-200/80 dark:divide-slate-800">
              {lastTestResult.checks.map((chk) => (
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
          </div>
        )}
      </form>

      {/* Cloudflare Turnstile Anti-Bot Protection for Login Page */}
      <form
        onSubmit={handleSaveTurnstile}
        className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.turnstileSection}</h2>
          </div>
          <span
            className={`text-xs font-semibold ${
              system.turnstile?.enabled && system.turnstile?.siteKey && system.turnstile?.hasSecretKey
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {system.turnstile?.enabled && system.turnstile?.siteKey && system.turnstile?.hasSecretKey
              ? t.common.enabled
              : t.common.disabled}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {t.system.turnstileHint}
        </p>

        <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
          <input
            id="ts-enabled"
            type="checkbox"
            checked={tsEnabled}
            onChange={(e) => setTsEnabled(e.target.checked)}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
          />
          <span>{t.system.turnstileEnable}</span>
        </label>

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

      {/* Cache & Backup Settings Form (ergonomic 70% width inputs) */}
      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.cacheSection}</h2>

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
            disabled={saving}
            className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
          >
            {saving ? t.common.loading : t.system.saveSettings}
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
  );
}
