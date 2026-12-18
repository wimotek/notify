import React, { useState } from 'react';
import { Check, Database, Globe, Lock, Server, ShieldCheck } from 'lucide-react';
import type { Locale, SystemConfig, ThemeMode, ToastType, UserAccount } from '../types/notify';
import { getDict, LOCALE_LABELS } from '../lib/i18n';
import { validateSetupStep } from '../lib/quotaEngine';
import { apiRequest, ApiError } from '../lib/api';

interface SetupWizardProps {
  locale: Locale;
  setLocale: (l: Locale) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  defaultIssuerUrl: string;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
  onComplete: (payload: { token: string; user: UserAccount; system: SystemConfig }) => void;
}

export function SetupWizard({
  locale,
  setLocale,
  theme,
  toggleTheme,
  defaultIssuerUrl,
  onNotify,
  onComplete,
}: SetupWizardProps) {
  const t = getDict(locale);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [dbDriver, setDbDriver] = useState<'sqlite3' | 'mysql'>('sqlite3');
  const [sqlitePath, setSqlitePath] = useState('/data/notify.db');
  const [mysqlHost, setMysqlHost] = useState('127.0.0.1');
  const [mysqlPort, setMysqlPort] = useState('3306');
  const [mysqlUser, setMysqlUser] = useState('notify');
  const [mysqlPassword, setMysqlPassword] = useState('');
  const [mysqlDb, setMysqlDb] = useState('notify');
  const [dbTestMsg, setDbTestMsg] = useState<string | null>(null);
  const [testingDb, setTestingDb] = useState(false);

  const [useRedis, setUseRedis] = useState(false);
  const [redisAddr, setRedisAddr] = useState('127.0.0.1:6379');
  const [redisUsername, setRedisUsername] = useState('');
  const [redisPassword, setRedisPassword] = useState('');
  const [redisDb, setRedisDb] = useState('0');
  const [redisTls, setRedisTls] = useState(false);
  const [redisTestMsg, setRedisTestMsg] = useState<string | null>(null);
  const [testingRedis, setTestingRedis] = useState(false);

  const [issuerUrl, setIssuerUrl] = useState(defaultIssuerUrl || window.location.origin);
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminEmail, setAdminEmail] = useState('admin@acme-sme.io');
  const [adminPassword, setAdminPassword] = useState('');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const parsedRedisDb = redisDb.trim() === '' ? 0 : Number(redisDb);

  const payloadSnapshot = {
    dbDriver,
    sqlitePath,
    mysqlHost,
    mysqlPort,
    mysqlUser,
    mysqlPassword,
    mysqlDb,
    useRedis,
    redisAddr,
    redisUsername,
    redisPassword,
    redisDb: parsedRedisDb,
    redisTls,
    issuerUrl,
    adminUsername,
    adminEmail,
    adminPassword,
  };

  const handleTestDb = async () => {
    const check = validateSetupStep(1, payloadSnapshot);
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setTestingDb(true);
    try {
      const res = await apiRequest<{ ok: boolean; detail: string; latencyMs: number }>('/api/setup/test-db', {
        method: 'POST',
        body: payloadSnapshot,
      });
      setDbTestMsg(`${res.detail} (${res.latencyMs}ms)`);
      onNotify('success', res.detail);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Database connection check failed';
      setErrors({ db: msg });
    } finally {
      setTestingDb(false);
    }
  };

  const handleTestRedis = async () => {
    const check = validateSetupStep(2, {
      useRedis: true,
      redisAddr,
      redisUsername,
      redisPassword,
      redisDb,
      redisTls,
    });
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setRedisTestMsg(null);
    setTestingRedis(true);
    try {
      const res = await apiRequest<{ ok: boolean; detail: string }>('/api/setup/test-redis', {
        method: 'POST',
        body: {
          redisAddr: redisAddr.trim(),
          redisUsername: redisUsername.trim(),
          redisPassword,
          redisDb: parsedRedisDb,
          redisTls,
        },
      });
      setRedisTestMsg(res.detail);
      onNotify('success', res.detail);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Redis test failed';
      setErrors({ redisAddr: msg });
    } finally {
      setTestingRedis(false);
    }
  };

  const handleNext = () => {
    const check = validateSetupStep(step, payloadSnapshot);
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setStep((prev) => (prev < 4 ? ((prev + 1) as 1 | 2 | 3 | 4) : prev));
  };

  const handleFinish = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateSetupStep(4, payloadSnapshot);
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: UserAccount; system: SystemConfig }>('/api/setup/complete', {
        method: 'POST',
        body: payloadSnapshot,
      });
      onNotify('success', 'System initialized & install.lock created');
      onComplete(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Setup failed';
      setErrors({ submit: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const steps = [
    { num: 1 as const, label: t.wizard.step1, icon: Database },
    { num: 2 as const, label: t.wizard.step2, icon: Server },
    { num: 3 as const, label: t.wizard.step3, icon: Globe },
    { num: 4 as const, label: t.wizard.step4, icon: ShieldCheck },
  ];

  const inputBase =
    'ergo-input block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500';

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

      <main className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              {t.wizard.title}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-400">{t.wizard.subtitle}</p>
          </div>
        </div>

        {/* Stepper */}
        <nav aria-label="Setup steps" className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {steps.map((s) => {
            const Icon = s.icon;
            const active = step === s.num;
            const done = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => s.num < step && setStep(s.num)}
                className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${
                  active
                    ? 'border-blue-600 bg-white text-slate-900 dark:border-blue-500 dark:bg-slate-900 dark:text-slate-100'
                    : done
                      ? 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300'
                      : 'border-slate-200/70 bg-slate-100/60 text-slate-400 dark:border-slate-800/60 dark:bg-slate-900/30 dark:text-slate-500'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold tabular-nums ${
                    active
                      ? 'bg-blue-600 text-white'
                      : done
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  {done ? <Check className="h-3.5 w-3.5" /> : s.num}
                </span>
                <span className="min-w-0 truncate text-xs font-semibold">{s.label}</span>
                <Icon className="ml-auto hidden h-4 w-4 shrink-0 opacity-60 sm:block" />
              </button>
            );
          })}
        </nav>

        {/* Wizard Panel */}
        <form
          onSubmit={handleFinish}
          className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900"
        >
          {step === 1 && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setDbDriver('sqlite3');
                    setDbTestMsg(null);
                  }}
                  className={`rounded-lg border p-4 text-left transition-colors ${
                    dbDriver === 'sqlite3'
                      ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/30'
                      : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.wizard.dbSqlite}</div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {t.wizard.dbSqliteDesc}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDbDriver('mysql');
                    setDbTestMsg(null);
                  }}
                  className={`rounded-lg border p-4 text-left transition-colors ${
                    dbDriver === 'mysql'
                      ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/30'
                      : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.wizard.dbMysql}</div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {t.wizard.dbMysqlDesc}
                  </p>
                </button>
              </div>

              {dbDriver === 'sqlite3' ? (
                <div>
                  <label htmlFor="sqlite-path" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.wizard.sqlitePath}
                  </label>
                  <input
                    id="sqlite-path"
                    type="text"
                    value={sqlitePath}
                    onChange={(e) => setSqlitePath(e.target.value)}
                    className={`${inputBase} font-mono`}
                  />
                  {errors.sqlitePath && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.sqlitePath}</p>}
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="mysql-host" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.mysqlHost}
                    </label>
                    <input
                      id="mysql-host"
                      type="text"
                      value={mysqlHost}
                      onChange={(e) => setMysqlHost(e.target.value)}
                      className={inputBase}
                    />
                    {errors.mysqlHost && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.mysqlHost}</p>}
                  </div>
                  <div>
                    <label htmlFor="mysql-port" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.mysqlPort}
                    </label>
                    <input
                      id="mysql-port"
                      type="text"
                      value={mysqlPort}
                      onChange={(e) => setMysqlPort(e.target.value)}
                      className={`${inputBase} font-mono tabular-nums`}
                    />
                    {errors.mysqlPort && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.mysqlPort}</p>}
                  </div>
                  <div>
                    <label htmlFor="mysql-user" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.mysqlUser}
                    </label>
                    <input
                      id="mysql-user"
                      type="text"
                      value={mysqlUser}
                      onChange={(e) => setMysqlUser(e.target.value)}
                      className={inputBase}
                    />
                    {errors.mysqlUser && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.mysqlUser}</p>}
                  </div>
                  <div>
                    <label htmlFor="mysql-pass" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.mysqlPassword}
                    </label>
                    <input
                      id="mysql-pass"
                      type="password"
                      value={mysqlPassword}
                      onChange={(e) => setMysqlPassword(e.target.value)}
                      className={inputBase}
                    />
                  </div>
                  <div>
                    <label htmlFor="mysql-db" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.mysqlDb}
                    </label>
                    <input
                      id="mysql-db"
                      type="text"
                      value={mysqlDb}
                      onChange={(e) => setMysqlDb(e.target.value)}
                      className={inputBase}
                    />
                    {errors.mysqlDb && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.mysqlDb}</p>}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={testingDb}
                  onClick={handleTestDb}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  {testingDb ? t.common.loading : t.wizard.testConnection}
                </button>
                {dbTestMsg && (
                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{dbTestMsg}</span>
                )}
                {errors.db && <span className="text-xs font-medium text-rose-600 dark:text-rose-400">{errors.db}</span>}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-6">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t.wizard.redisTitle}</h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{t.wizard.redisDesc}</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => setUseRedis(false)}
                  className={`rounded-md border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    !useRedis
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {t.wizard.skipRedis}
                </button>
                <button
                  type="button"
                  onClick={() => setUseRedis(true)}
                  className={`rounded-md border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    useRedis
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {t.wizard.useRedis}
                </button>
              </div>

              {useRedis && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="redis-addr" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.redisAddr}
                    </label>
                    <input
                      id="redis-addr"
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
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{t.wizard.redisAddrHint}</p>
                    {errors.redisAddr && (
                      <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.redisAddr}</p>
                    )}
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      id="redis-tls"
                      type="checkbox"
                      checked={redisTls}
                      onChange={(e) => {
                        setRedisTls(e.target.checked);
                        setRedisTestMsg(null);
                      }}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>{t.wizard.redisTls}</span>
                  </label>

                  <div>
                    <label htmlFor="redis-user" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.redisUsername}
                    </label>
                    <input
                      id="redis-user"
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
                    <label htmlFor="redis-pass" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.redisPassword}
                    </label>
                    <input
                      id="redis-pass"
                      type="password"
                      value={redisPassword}
                      onChange={(e) => {
                        setRedisPassword(e.target.value);
                        setRedisTestMsg(null);
                      }}
                      placeholder="••••••••"
                      className={`${inputBase} font-mono`}
                    />
                  </div>

                  <div>
                    <label htmlFor="redis-db" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.wizard.redisDb}
                    </label>
                    <input
                      id="redis-db"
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
                    {errors.redisDb && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.redisDb}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={testingRedis}
                      onClick={handleTestRedis}
                      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {testingRedis ? t.common.loading : t.wizard.testConnection}
                    </button>
                    {redisTestMsg && (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{redisTestMsg}</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <label htmlFor="issuer-url" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.wizard.issuerLabel}
                </label>
                <input
                  id="issuer-url"
                  type="url"
                  value={issuerUrl}
                  onChange={(e) => setIssuerUrl(e.target.value)}
                  placeholder="https://notify.example.com"
                  className={`${inputBase} font-mono`}
                />
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{t.wizard.issuerHint}</p>
                {errors.issuerUrl && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.issuerUrl}</p>}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div>
                <label htmlFor="admin-user" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.wizard.adminUser}
                </label>
                <input
                  id="admin-user"
                  type="text"
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  className={inputBase}
                />
                {errors.adminUsername && (
                  <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.adminUsername}</p>
                )}
              </div>
              <div>
                <label htmlFor="admin-email" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.wizard.adminEmail}
                </label>
                <input
                  id="admin-email"
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  className={inputBase}
                />
                {errors.adminEmail && (
                  <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.adminEmail}</p>
                )}
              </div>
              <div>
                <label htmlFor="admin-pass" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.wizard.adminPass}
                </label>
                <input
                  id="admin-pass"
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className={inputBase}
                />
                {errors.adminPassword && (
                  <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{errors.adminPassword}</p>
                )}
              </div>
              <div className="flex items-center gap-2 pt-2 text-xs text-slate-600 dark:text-slate-400">
                <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                <span>{t.wizard.lockHint}</span>
              </div>
              {errors.submit && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{errors.submit}</p>}
            </div>
          )}

          {/* Footer actions */}
          <div className="mt-8 flex items-center justify-between border-t border-slate-200 pt-5 dark:border-slate-800">
            <button
              type="button"
              disabled={step === 1}
              onClick={() => setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4) : prev))}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {t.wizard.prev}
            </button>

            {step < 4 ? (
              <button
                type="button"
                onClick={handleNext}
                className="rounded-md bg-blue-600 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
              >
                {t.wizard.next}
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting}
                className="rounded-md bg-blue-600 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                {submitting ? t.common.loading : t.wizard.finish}
              </button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
