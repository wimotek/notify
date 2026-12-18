import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, Link2, ShieldCheck, UserPlus, X } from 'lucide-react';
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

interface LoginViewProps {
  locale: Locale;
  setLocale: (l: Locale) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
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
  toggleTheme,
  initialPendingOAuth = null,
  onNotify,
  onAuthenticated,
  onBackHome,
}: LoginViewProps) {
  const t = getDict(locale);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // wimotek/OAuth popup state
  const [ssoLoading, setSsoLoading] = useState(false);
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
        pendingOAuth?: PendingOAuthProfile | null;
      }>('/api/auth/status');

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
      // ignore transient status errors
    }
  }, [onAuthenticated, onNotify]);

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
      if (!popupRef.current || event.source !== popupRef.current) return;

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
    setError(null);
    setSsoLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('returnTo', '/');
      if (forcePromptLogin) params.set('prompt', 'login');
      const qs = `?${params.toString()}`;

      // Standalone top-level browser (e.g. https://us2.wimotek.com): direct redirect to /login avoids popup blockers
      if (window.top === window.self) {
        window.location.assign(`/login${qs}`);
        return;
      }

      // Embedded iframe (e.g. AI Studio preview): open authorization URL in a popup
      const { url } = await apiRequest<{ url: string }>(`/api/auth/url${qs}`);
      const popup = window.open(url, 'wimotek_oauth_popup', 'width=600,height=720');
      if (!popup) {
        setSsoLoading(false);
        setError('Please allow popups for this site to continue with Unified SSO.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setSsoLoading(false);
        await hydrateOAuthStatus();
      }, 500);
    } catch (err) {
      setSsoLoading(false);
      const msg = err instanceof ApiError ? err.message : 'Failed to initiate Unified SSO';
      setError(msg);
      onNotify('error', msg);
    }
  };

  const handleBindSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bindUsername.trim() || !bindPassword) {
      setPendingError('Please enter your existing local username/email and password');
      return;
    }
    setPendingError(null);
    setPendingSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: UserAccount; system?: SystemConfig }>(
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
      const res = await apiRequest<{ token: string; user: UserAccount; system?: SystemConfig }>(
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
      setError('Please enter both username and password');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login', {
        method: 'POST',
        body: { username, password },
      });
      onNotify('success', `Welcome back, ${res.user.displayName}`);
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-6 px-6 py-4">
          <div className="flex items-center gap-4 shrink-0">
            <div className="font-display text-lg font-bold tracking-tight whitespace-nowrap">notify</div>
            {onBackHome && (
              <button
                type="button"
                onClick={onBackHome}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-blue-600 whitespace-nowrap dark:text-slate-400 dark:hover:text-blue-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t.login.backHome}
              </button>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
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
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {theme === 'dark' ? t.common.themeLight : t.common.themeDark}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-xl px-6 py-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {t.login.title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">{t.login.subtitle}</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-username" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.login.username}
              </label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin@acme-sme.io"
                className="ergo-input block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.login.password}
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="ergo-input block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}

            <div className="pt-1">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {loading ? t.common.loading : t.login.submit}
              </button>
            </div>
          </form>

          {/* wimotek/OAuth Unified SSO (OIDC 1.0 + PKCE S256) */}
          <div className="mt-8 border-t border-slate-200 pt-6 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.login.socialTitle}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={ssoLoading}
                onClick={() => handleUnifiedSso(false)}
                className="inline-flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100/70 disabled:opacity-60 whitespace-nowrap dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
              >
                <ShieldCheck className="h-4 w-4" />
                {ssoLoading ? t.common.loading : t.login.ssoButton}
              </button>
              <button
                type="button"
                disabled={ssoLoading}
                onClick={() => handleUnifiedSso(true)}
                className="rounded-md border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                {t.login.ssoSwitchAccount}
              </button>
            </div>
          </div>
        </section>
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
