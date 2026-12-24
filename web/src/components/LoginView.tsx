import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Bell,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Lock,
  Server,
  ShieldCheck,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  Locale,
  PendingOAuthProfile,
  SystemConfig,
  ThemeMode,
  ToastType,
  UserAccount,
} from '../types/notify';
import { getDict, LOCALE_LABELS } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';
import { openCenteredOAuthPopup } from '../lib/oauthPopup';
import { ThemeSelector } from './ThemeSelector';
import { TurnstileWidget } from './TurnstileWidget';

interface LoginViewProps {
  locale: Locale;
  setLocale: (l: Locale) => void;
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  siteTitle?: string;
  siteSubtitle?: string;
  initialPendingOAuth?: PendingOAuthProfile | null;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
  onAuthenticated: (payload: {
    token: string;
    user: UserAccount;
    system?: SystemConfig;
  }) => void;
  onBackHome?: () => void;
}

export function LoginView({
  locale,
  setLocale,
  theme,
  setTheme,
  siteTitle,
  siteSubtitle,
  initialPendingOAuth = null,
  onNotify,
  onAuthenticated,
  onBackHome,
}: LoginViewProps) {
  const t = getDict(locale);
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja-JP';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // wimotek/OAuth popup & activation state (hidden until verified & officially enabled)
  const [oauthEnabled, setOauthEnabled] = useState(false);
  const [ssoLoading, setSsoLoading] = useState(false);
  const [loadedSiteTitle, setLoadedSiteTitle] = useState('');
  const [loadedSiteSubtitle, setLoadedSiteSubtitle] = useState('');
  // Cloudflare Turnstile anti-bot state
  const [turnstileEnabled, setTurnstileEnabled] = useState(false);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [pendingOAuth, setPendingOAuth] = useState<PendingOAuthProfile | null>(initialPendingOAuth);
  const [pendingMode, setPendingMode] = useState<'bind' | 'register'>('bind');
  const [bindUsername, setBindUsername] = useState('');
  const [bindPassword, setBindPassword] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regDisplayName, setRegDisplayName] = useState('');
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [pendingSubmitting, setPendingSubmitting] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const hydrateOAuthStatus = useCallback(async () => {
    try {
      const status = await apiRequest<{
        authenticated: boolean;
        token?: string;
        user?: UserAccount;
        system?: SystemConfig;
        siteTitle?: string;
        siteSubtitle?: string;
        oauthEnabled?: boolean;
        turnstile?: { enabled: boolean; siteKey: string };
        pendingOAuth?: PendingOAuthProfile | null;
      }>('/api/auth/status');

      setOauthEnabled(Boolean(status.oauthEnabled));
      setTurnstileEnabled(Boolean(status.turnstile?.enabled && status.turnstile?.siteKey));
      setTurnstileSiteKey(status.turnstile?.siteKey || '');
      if (status.siteTitle) setLoadedSiteTitle(status.siteTitle);
      if (typeof status.siteSubtitle === 'string') setLoadedSiteSubtitle(status.siteSubtitle);

      if (status.authenticated && status.token && status.user) {
        onNotify('success', `Welcome back, ${status.user.displayName}`);
        onAuthenticated({
          token: status.token,
          user: status.user,
          system: status.system,
        });
        return;
      }

      if (status.pendingOAuth) {
        setPendingOAuth(status.pendingOAuth);
        setPendingMode('bind');
        setRegDisplayName(status.pendingOAuth.name || '');
        setRegUsername((status.pendingOAuth.email.split('@')[0] || '').replace(/[^a-zA-Z0-9_.-]/g, '_'));
        setPendingError(null);
      }
    } catch {
      // keep SSO hidden and Turnstile non-blocking if status endpoint fails
    }
  }, [onAuthenticated, onNotify]);

  useEffect(() => {
    void hydrateOAuthStatus();
  }, [hydrateOAuthStatus]);

  useEffect(() => {
    if (initialPendingOAuth) {
      setPendingOAuth(initialPendingOAuth);
      setPendingMode('bind');
      setRegDisplayName(initialPendingOAuth.name || '');
      setRegUsername((initialPendingOAuth.email.split('@')[0] || '').replace(/[^a-zA-Z0-9_.-]/g, '_'));
    }
  }, [initialPendingOAuth]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Strict same-origin validation (never trust wildcard origins)
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;

      const msgType = event.data?.type;
      if (msgType === 'OAUTH_AUTH_SUCCESS' || msgType === 'OAUTH_PENDING_BIND') {
        stopPolling();
        popupRef.current = null;
        setSsoLoading(false);
        setError(null);
        void hydrateOAuthStatus();
      } else if (msgType === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setSsoLoading(false);
        const msg = typeof event.data?.error === 'string' ? event.data.error : 'Unified SSO authentication failed';
        setError(msg);
        onNotify('error', msg);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [hydrateOAuthStatus, onNotify, stopPolling]);

  const handleUnifiedSso = async (forcePromptLogin = false) => {
    if (!oauthEnabled) {
      setError(t.login.ssoDisabledHint);
      return;
    }

    setError(null);
    setSsoLoading(true);

    // Open centered small popup synchronously inside user click gesture to prevent popup blockers
    const popup = openCenteredOAuthPopup('wimotek_oauth_popup', 520, 680);
    if (!popup) {
      setSsoLoading(false);
      const blockedMsg = isZh
        ? '弹窗被浏览器拦截，请允许本站弹出窗口后重试。'
        : isJa
          ? 'ポップアップがブロックされました。許可してから再試行してください。'
          : 'Popup window was blocked by your browser. Please allow popups and try again.';
      setError(blockedMsg);
      onNotify('warning', blockedMsg);
      return;
    }

    try {
      const params = new URLSearchParams();
      params.set('returnTo', '/');
      if (forcePromptLogin) params.set('prompt', 'login');
      const qs = `?${params.toString()}`;

      const { url } = await apiRequest<{ url: string }>(`/api/auth/url${qs}`);
      if (popup.closed) {
        setSsoLoading(false);
        return;
      }

      // Navigate centered popup directly to OAuth provider authorization URL (never a container route)
      popup.location.replace(url);
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setSsoLoading(false);
        await hydrateOAuthStatus();
      }, 450);
    } catch (err) {
      try {
        if (!popup.closed) popup.close();
      } catch {
        // ignore
      }
      setSsoLoading(false);
      const msg = err instanceof ApiError ? err.message : 'Failed to initiate Unified SSO';
      setError(msg);
      onNotify('error', msg);
    }
  };

  const handleBindSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bindUsername.trim() || !bindPassword) {
      setPendingError(
        isZh
          ? '请输入已有本地账号的用户名/邮箱和密码'
          : 'Please enter your existing local username/email and password'
      );
      return;
    }
    setPendingError(null);
    setPendingSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: UserAccount; system?: SystemConfig; demoApiKey?: string }>(
        '/api/auth/oauth/bind',
        {
          method: 'POST',
          body: { username: bindUsername.trim(), password: bindPassword },
        }
      );
      setPendingOAuth(null);
      onNotify('success', `Linked wimotek/OAuth to ${res.user.username}`);
      onAuthenticated(res);
    } catch (err) {
      setPendingError(err instanceof ApiError ? err.message : 'Account linking failed');
    } finally {
      setPendingSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPendingError(null);
    setPendingSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: UserAccount; system?: SystemConfig; demoApiKey?: string }>(
        '/api/auth/oauth/register',
        {
          method: 'POST',
          body: {
            username: regUsername.trim() || undefined,
            displayName: regDisplayName.trim() || undefined,
          },
        }
      );
      setPendingOAuth(null);
      onNotify('success', `Account "${res.user.username}" created via Unified SSO`);
      onAuthenticated(res);
    } catch (err) {
      setPendingError(err instanceof ApiError ? err.message : 'Registration failed');
    } finally {
      setPendingSubmitting(false);
    }
  };

  const handleCancelPending = async () => {
    try {
      await apiRequest('/api/auth/oauth/cancel-pending', { method: 'POST' });
    } catch {
      // ignore
    }
    setPendingOAuth(null);
    setPendingError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError(isZh ? '请输入用户名和密码' : 'Please enter both username and password');
      return;
    }
    if (turnstileEnabled && !turnstileToken) {
      setError(t.login.turnstileRequired);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserAccount; demoApiKey?: string }>('/api/auth/login', {
        method: 'POST',
        body: {
          username: username.trim(),
          password,
          ...(turnstileEnabled ? { turnstileToken } : {}),
        },
      });
      onNotify('success', `Welcome back, ${res.user.displayName}`);
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed');
      if (turnstileEnabled) {
        setTurnstileToken('');
        setTurnstileResetKey((k) => k + 1);
      }
    } finally {
      setLoading(false);
    }
  };

  const highlights = [
    {
      icon: Bell,
      title: isZh ? '10+ 通知渠道统一路由' : isJa ? '10+ 通知チャネル統合配信' : '10+ Notification Channels',
      desc: isZh
        ? '企业微信、钉钉、飞书、Web Push、Telegram、Webhook 与个人 Push Key 一站式调度。'
        : isJa
          ? 'WeCom・DingTalk・Feishu・Web Push・Telegram・Webhook を一元ルーティング。'
          : 'Route alerts across WeCom, DingTalk, Feishu, Web Push, Telegram, Webhook, and Push Key.',
    },
    {
      icon: Server,
      title: isZh ? 'SMTP 弹性配额中继池' : isJa ? 'SMTP クォータ管理・自動切替' : 'Quota-Aware SMTP Failover',
      desc: isZh
        ? 'Brevo、MailerSend、Resend 多节点自动故障转移、UTC 定时重置与发件人对齐。'
        : isJa
          ? 'Brevo・MailerSend・Resend の残枠監視・UTC 自動リセット・障害時自動切替。'
          : 'Automatic failover, UTC quota resets, and SPF/DKIM sender alignment across relays.',
    },
    {
      icon: ShieldCheck,
      title: isZh ? 'OIDC 1.0 + PKCE 统一认证' : isJa ? 'OIDC 1.0 + PKCE 統合認証' : 'OIDC 1.0 + PKCE Security',
      desc: isZh
        ? '支持 wimotek/OAuth 弹窗登录、后台连通性测试门禁与本地账号安全绑定。'
        : isJa
          ? 'wimotek/OAuth ポップアップ認証、接続検証ゲート、ローカルアカウント紐付け対応。'
          : 'Centered popup SSO with backend link verification before activation and account binding.',
    },
  ];

  const brandTitle = loadedSiteTitle.trim() || siteTitle?.trim() || 'notify';
  const brandSubtitle = loadedSiteSubtitle.trim() || siteSubtitle?.trim() || '';

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Clean single-row header */}
      <header className="border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-5 shrink-0">
            <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span className="font-display text-base font-bold tracking-tight">{brandTitle}</span>
            </div>
            {onBackHome && (
              <button
                type="button"
                onClick={onBackHome}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 transition-colors hover:text-blue-600 whitespace-nowrap shrink-0 dark:text-slate-400 dark:hover:text-blue-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                {t.login.backHome}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <select
              aria-label="Language"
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
            <ThemeSelector theme={theme} setTheme={setTheme} locale={locale} />
          </div>
        </div>
      </header>

      {/* Balanced 2-column Auth Workspace */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-10 sm:py-14">
        <div className="grid w-full items-stretch gap-8 lg:grid-cols-12">
          {/* Primary Sign-In Card */}
          <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-7 sm:p-9 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <div className="text-xs font-medium text-blue-600 dark:text-blue-400">
                {isZh ? '控制台身份认证' : isJa ? 'コンソール認証' : 'Console Authentication'}
              </div>
              <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px] dark:text-slate-50">
                {isZh ? `登录 ${brandTitle} 控制台` : isJa ? `${brandTitle} コンソールへログイン` : `Sign in to ${brandTitle}`}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {brandSubtitle || t.login.subtitle}
              </p>

              <form onSubmit={handleSubmit} className="mt-7 space-y-4">
                <div>
                  <label
                    htmlFor="login-username"
                    className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    {t.login.username}
                  </label>
                  <div className="relative">
                    <User
                      className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                      aria-hidden="true"
                    />
                    <input
                      id="login-username"
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin@acme-sme.io"
                      className="block h-11 w-full rounded-lg border border-slate-300 bg-white pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    {t.login.password}
                  </label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                      aria-hidden="true"
                    />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="block h-11 w-full rounded-lg border border-slate-300 bg-white pr-11 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1.5 text-slate-400 transition-colors hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {turnstileEnabled && turnstileSiteKey && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <TurnstileWidget
                      siteKey={turnstileSiteKey}
                      theme={theme === 'system' ? 'auto' : theme}
                      language={locale.toLowerCase()}
                      resetKey={turnstileResetKey}
                      onVerify={(tok) => {
                        setTurnstileToken(tok);
                        setError((prev) => (prev === t.login.turnstileRequired ? null : prev));
                      }}
                      onExpire={() => setTurnstileToken('')}
                      onError={() => setTurnstileToken('')}
                    />
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || (turnstileEnabled && !turnstileToken)}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 whitespace-nowrap"
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  {loading ? t.common.loading : t.login.submit}
                </button>

                {turnstileEnabled && (
                  <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <span>{t.login.turnstileHint}</span>
                  </p>
                )}
              </form>

              {/* Show wimotek/OAuth Unified SSO ONLY after Link Test passes and Admin enables it */}
              {oauthEnabled && (
                <>
                  <div className="my-7 flex items-center gap-3">
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
                      {t.login.socialTitle}
                    </span>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  </div>

                  <div>
                    <button
                      type="button"
                      disabled={ssoLoading}
                      onClick={() => handleUnifiedSso(false)}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-4 text-sm font-semibold text-slate-900 transition-colors hover:border-blue-400 hover:bg-blue-50/60 hover:text-blue-700 disabled:opacity-60 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:bg-blue-950/50 dark:hover:text-blue-300"
                    >
                      <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {ssoLoading ? t.common.loading : t.login.ssoButton}
                    </button>
                    <p className="mt-2 text-center text-xs text-slate-500 dark:text-slate-400">
                      {t.login.ssoPopupHint}
                    </p>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Right Brand Context Column */}
          <aside className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-7 sm:p-8 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {isZh ? '平台能力概览' : isJa ? 'プラットフォーム概要' : 'Platform Capabilities'}
              </div>
              <h2 className="mt-1.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50">
                {isZh
                  ? '私有化商业通知与中继中枢'
                  : isJa
                    ? 'プライベート通知・リレー基盤'
                    : 'Self-Hosted Notification Hub'}
              </h2>

              <div className="mt-6 divide-y divide-slate-100 dark:divide-slate-800/80">
                {highlights.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.title} className="flex items-start gap-3.5 py-4 first:pt-0 last:pb-0">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-blue-600 dark:bg-slate-800 dark:text-blue-400">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {item.title}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                          {item.desc}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </aside>
        </div>
      </main>

      {/* First-Time OIDC User Bind / Register Centered Modal */}
      {pendingOAuth && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="oauth-pending-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="oauth-pending-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {t.login.ssoPendingTitle}
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{t.login.ssoPendingDesc}</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={handleCancelPending}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/60">
              <div className="font-semibold text-slate-900 dark:text-slate-100">{pendingOAuth.name}</div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {pendingOAuth.email} · {pendingOAuth.provider}
              </div>
            </div>

            {pendingOAuth.allowNewUserRegistration ? (
              <div className="mt-4 inline-flex w-full items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setPendingMode('bind');
                    setPendingError(null);
                  }}
                  className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium ${
                    pendingMode === 'bind'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.login.ssoBindTab}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingMode('register');
                    setPendingError(null);
                  }}
                  className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium ${
                    pendingMode === 'register'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.login.ssoRegisterTab}
                </button>
              </div>
            ) : (
              <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                {t.login.ssoRegDisabledHint}
              </p>
            )}

            {pendingMode === 'bind' || !pendingOAuth.allowNewUserRegistration ? (
              <form onSubmit={handleBindSubmit} className="mt-4 space-y-3.5">
                <div>
                  <label htmlFor="bind-user" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.login.username}
                  </label>
                  <input
                    id="bind-user"
                    type="text"
                    value={bindUsername}
                    onChange={(e) => setBindUsername(e.target.value)}
                    placeholder="admin@acme-sme.io"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="bind-pass" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.login.password}
                  </label>
                  <input
                    id="bind-pass"
                    type="password"
                    value={bindPassword}
                    onChange={(e) => setBindPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                {pendingError && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {pendingError}
                  </p>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleCancelPending}
                    className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {t.common.cancel}
                  </button>
                  <button
                    type="submit"
                    disabled={pendingSubmitting}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {pendingSubmitting ? t.common.loading : t.login.ssoBindSubmit}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="mt-4 space-y-3.5">
                <div>
                  <label htmlFor="reg-username" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Username
                  </label>
                  <input
                    id="reg-username"
                    type="text"
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="reg-display" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Display Name
                  </label>
                  <input
                    id="reg-display"
                    type="text"
                    value={regDisplayName}
                    onChange={(e) => setRegDisplayName(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                {pendingError && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {pendingError}
                  </p>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleCancelPending}
                    className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {t.common.cancel}
                  </button>
                  <button
                    type="submit"
                    disabled={pendingSubmitting}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {pendingSubmitting ? t.common.loading : t.login.ssoRegisterSubmit}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
