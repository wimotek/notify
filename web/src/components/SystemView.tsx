import React, { useEffect, useState } from 'react';
import { Copy, Database, HardDrive, KeyRound, ShieldCheck } from 'lucide-react';
import type { BackupRecord, Locale, SystemConfig, ToastType } from '../types/notify';
import { getDict } from '../lib/i18n';
import { apiRequest } from '../lib/api';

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

  // Strictly the 4 wimotek/OAuth parameters + allowNewUserRegistration switch
  const [oauthIssuer, setOauthIssuer] = useState(system.oauth?.issuer || 'https://auth.wimotek.com');
  const [oauthClientId, setOauthClientId] = useState(system.oauth?.clientId || 'wimotek_d56a6c9a7664');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [oauthRedirectUri, setOauthRedirectUri] = useState(system.oauth?.redirectUri || runtimeCallbackUrl);
  const [allowNewUserRegistration, setAllowNewUserRegistration] = useState(
    system.oauth?.allowNewUserRegistration !== false
  );

  const [saving, setSaving] = useState(false);
  const [savingOAuth, setSavingOAuth] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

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
  }, [system, runtimeCallbackUrl]);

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

  const handleSaveOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOAuth(true);
    try {
      await apiRequest('/api/system', {
        method: 'PUT',
        body: {
          oauth: {
            issuer: oauthIssuer.trim(),
            clientId: oauthClientId.trim(),
            clientSecret: oauthClientSecret.trim() || undefined,
            redirectUri: oauthRedirectUri.trim(),
            allowNewUserRegistration,
          },
        },
      });
      setOauthClientSecret('');
      onNotify('success', 'wimotek/OAuth Unified SSO settings saved');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save OAuth settings');
    } finally {
      setSavingOAuth(false);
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

      {/* wimotek/OAuth Unified SSO Configuration — strictly 4 parameters + registration switch */}
      <form
        onSubmit={handleSaveOAuth}
        className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.system.oauthSection}</h2>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Auto-discovers authorization, token, userinfo, JWKS, and end-session endpoints via{' '}
          <code className="font-mono">{oauthIssuer.replace(/\/+$/, '')}/.well-known/openid-configuration</code>.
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
              placeholder="https://us2.wimotek.com/auth/callback"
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

        <div className="pt-1">
          <button
            type="submit"
            disabled={savingOAuth}
            className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
          >
            {savingOAuth ? t.common.loading : t.common.save}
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
