import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { Locale, ThemeMode, ToastType, UserAccount } from '../types/notify';
import { getDict, LOCALE_LABELS } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';

interface LoginViewProps {
  locale: Locale;
  setLocale: (l: Locale) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
  onAuthenticated: (payload: { token: string; user: UserAccount }) => void;
}

export function LoginView({ locale, setLocale, theme, toggleTheme, onNotify, onAuthenticated }: LoginViewProps) {
  const t = getDict(locale);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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
          <div className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">notify</div>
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

      <main className="mx-auto max-w-2xl px-6 py-14">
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
                className="ergo-input block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                className="ergo-input block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {loading ? t.common.loading : t.login.submit}
              </button>
            </div>
          </form>

          <div className="mt-8 border-t border-slate-200 pt-6 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.login.socialTitle}</p>
            <div className="mt-3 flex flex-wrap gap-2.5">
              {(['GitHub OIDC', 'Google OIDC', 'WeCom SSO'] as const).map((provider) => (
                <button
                  key={provider}
                  type="button"
                  onClick={() => onNotify('info', `${provider} discovery configured at /.well-known/openid-configuration`)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"
                >
                  {provider}
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
