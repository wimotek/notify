import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Download,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { DeliveryLog, Locale, ToastType, WebPushSubscriptionRecord } from '../types/notify';
import { apiRequest, ApiError } from '../lib/api';
import {
  getBrowserPushEnvironment,
  getExistingBrowserSubscription,
  registerNotifyServiceWorker,
  subscribeCurrentBrowser,
  unsubscribeCurrentBrowser,
  type BrowserPushEnvironment,
} from '../lib/webPushClient';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface WebPushPanelProps {
  locale: Locale;
  vapidPublicKey: string;
  subscriptions: WebPushSubscriptionRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

export function WebPushPanel({
  locale,
  vapidPublicKey,
  subscriptions,
  onRefresh,
  onNotify,
}: WebPushPanelProps) {
  const isEn = locale === 'en-US';
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const [env, setEnv] = useState<BrowserPushEnvironment>(() => getBrowserPushEnvironment());
  const [swReady, setSwReady] = useState(false);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [deviceLabel, setDeviceLabel] = useState('');
  const [subscribing, setSubscribing] = useState(false);
  const [unsubscribing, setUnsubscribing] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const [testTitle, setTestTitle] = useState(isEn ? 'Web Push Device Test' : 'Web Push 实机推送测试');
  const [testContent, setTestContent] = useState(
    isEn
      ? 'Encrypted RFC 8291 push from notify via VAPID.'
      : '来自 notify 的 RFC 8291 + VAPID 端到端加密浏览器推送，熄屏或关闭标签页后仍可触发提醒。'
  );
  const [testPriority, setTestPriority] = useState<'normal' | 'high' | 'critical'>('high');
  const [sendingTest, setSendingTest] = useState(false);
  const [lastTrace, setLastTrace] = useState<DeliveryLog | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<WebPushSubscriptionRecord | null>(null);
  const [removingDevice, setRemovingDevice] = useState(false);

  useEffect(() => {
    setEnv(getBrowserPushEnvironment());
    let active = true;
    (async () => {
      try {
        if ('serviceWorker' in navigator && window.isSecureContext) {
          await registerNotifyServiceWorker();
          if (active) setSwReady(true);
        }
        const existing = await getExistingBrowserSubscription();
        if (active) setCurrentEndpoint(existing?.endpoint || null);
      } catch {
        // Ignore SW startup errors in restricted/non-HTTPS preview contexts
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const currentDeviceRecord = currentEndpoint
    ? subscriptions.find((s) => s.endpoint === currentEndpoint) || null
    : null;

  const handleSubscribe = async () => {
    setErrorBanner(null);
    setSubscribing(true);
    try {
      const subJson = await subscribeCurrentBrowser(vapidPublicKey);
      const res = await apiRequest<{ subscription: WebPushSubscriptionRecord }>('/api/me/webpush/subscribe', {
        method: 'POST',
        body: {
          subscription: subJson,
          deviceLabel: deviceLabel.trim() || undefined,
          userAgent: navigator.userAgent,
          autoEnableChannel: true,
        },
      });
      setCurrentEndpoint(res.subscription.endpoint);
      setEnv(getBrowserPushEnvironment());
      setSwReady(true);
      onNotify(
        'success',
        isEn ? 'Web Push enabled on this device' : '本机 Web Push 推送已开启',
        `${res.subscription.deviceLabel} · ${res.subscription.gatewayHost}`
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError || err instanceof Error ? err.message : 'Failed to subscribe to Web Push';
      setErrorBanner(msg);
      onNotify('error', isEn ? 'Web Push subscription failed' : 'Web Push 开启失败', msg);
    } finally {
      setSubscribing(false);
    }
  };

  const handleUnsubscribeCurrent = async () => {
    setErrorBanner(null);
    setUnsubscribing(true);
    try {
      const removedEndpoint = await unsubscribeCurrentBrowser();
      if (currentDeviceRecord) {
        await apiRequest(`/api/me/webpush/subscriptions/${currentDeviceRecord.id}`, { method: 'DELETE' });
      } else if (removedEndpoint) {
        const match = subscriptions.find((s) => s.endpoint === removedEndpoint);
        if (match) {
          await apiRequest(`/api/me/webpush/subscriptions/${match.id}`, { method: 'DELETE' });
        }
      }
      setCurrentEndpoint(null);
      onNotify('warning', isEn ? 'Unsubscribed this browser' : '已取消本机浏览器 Web Push 订阅');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unsubscribe failed');
    } finally {
      setUnsubscribing(false);
    }
  };

  const handleConfirmRemoveDevice = async () => {
    if (!removeTarget) return;
    const sub = removeTarget;
    setRemovingDevice(true);
    try {
      if (currentEndpoint && sub.endpoint === currentEndpoint) {
        await unsubscribeCurrentBrowser().catch(() => null);
        setCurrentEndpoint(null);
      }
      await apiRequest(`/api/me/webpush/subscriptions/${sub.id}`, { method: 'DELETE' });
      onNotify('warning', isEn ? `Removed "${sub.deviceLabel}"` : `已移除设备「${sub.deviceLabel}」`);
      setRemoveTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Remove failed');
    } finally {
      setRemovingDevice(false);
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testTitle.trim()) return;
    setErrorBanner(null);
    setSendingTest(true);
    try {
      const res = await apiRequest<{ ok: boolean; logs: DeliveryLog[]; error?: string }>('/api/me/webpush/test', {
        method: 'POST',
        body: {
          title: testTitle.trim(),
          content: testContent.trim() || testTitle.trim(),
          priority: testPriority,
        },
      });
      if (res.logs?.[0]) setLastTrace(res.logs[0]);
      onNotify(
        res.ok ? 'success' : 'warning',
        res.ok
          ? isEn
            ? 'Web Push dispatched to your subscribed device(s)'
            : 'Web Push 实机测试已下发至已订阅设备'
          : res.error || 'Web Push dispatch reported failure'
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Web Push test failed';
      if (err instanceof ApiError && err.payload && typeof err.payload === 'object') {
        const failedLogs = (err.payload as { logs?: DeliveryLog[] }).logs;
        if (failedLogs?.[0]) setLastTrace(failedLogs[0]);
      }
      setErrorBanner(msg);
      onNotify('error', msg);
      await onRefresh();
    } finally {
      setSendingTest(false);
    }
  };

  const permissionLabel =
    env.permission === 'granted'
      ? isEn
        ? 'Granted'
        : '已授权'
      : env.permission === 'denied'
        ? isEn
          ? 'Blocked'
          : '已拒绝'
        : env.permission === 'default'
          ? isEn
            ? 'Not requested'
            : '待授权'
          : isEn
            ? 'Unsupported'
            : '不支持';

  return (
    <div className="mt-5 space-y-5">
      {/* Status & Subscription Action Box */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Smartphone className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              {isEn ? 'Browser & Android PWA Web Push (RFC 8291 / VAPID)' : '浏览器 / 安卓 Edge 无后台 Web Push（RFC 8291 + VAPID）'}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {isEn ? 'HTTPS Context' : '安全上下文'}:{' '}
                <strong className={env.isSecureContext ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                  {env.isSecureContext ? 'OK' : 'HTTP'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Service Worker:{' '}
                <strong className={swReady ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'}>
                  {swReady ? (isEn ? 'Active' : '已就绪') : env.hasServiceWorker ? (isEn ? 'Ready' : '支持') : 'N/A'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {isEn ? 'Permission' : '通知权限'}:{' '}
                <strong
                  className={
                    env.permission === 'granted'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : env.permission === 'denied'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-700 dark:text-slate-300'
                  }
                >
                  {permissionLabel}
                </strong>
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
              {isEn
                ? 'Desktop Persistence: Normal / High / Critical pushes now enforce requireInteraction + action buttons so Windows Edge alerts stay visible until dismissed, and both title + content render on Windows & Android Edge. If an existing device still shows old behavior, click Subscribe again to refresh Service Worker v2.'
                : '桌面常驻与正文完整展示：已升级 Service Worker v2，normal / high / critical 级别推送默认启用 requireInteraction 常驻提醒与操作按钮，电脑端 Edge 不再秒消，Windows 与手机端 Edge 均完整显示标题与正文（如旧设备仍缓存旧版 SW，重新点击一次“开启推送”即可刷新）。'}
            </p>
          </div>

          {!isInstalled && (isInstallable || isIOS) && (
            <button
              type="button"
              onClick={async () => {
                if (isInstallable) {
                  const accepted = await install();
                  if (accepted) {
                    onNotify('success', isEn ? 'App installed to home screen' : '已添加到桌面（PWA 独立应用）');
                  }
                } else if (isIOS) {
                  setShowIOSGuide(true);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              {isEn ? 'Install App (PWA)' : '安装到桌面 (PWA)'}
            </button>
          )}
        </div>

        <div className="mt-3.5 flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <input
            id="webpush-device-label"
            type="text"
            value={deviceLabel}
            onChange={(e) => setDeviceLabel(e.target.value)}
            placeholder={isEn ? 'Device name (e.g. Note 12 Edge)' : '自定义设备备注（如：Note 12 · Edge，留空自动识别）'}
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          {currentDeviceRecord ? (
            <button
              type="button"
              disabled={unsubscribing}
              onClick={handleUnsubscribeCurrent}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60 whitespace-nowrap dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <BellOff className="h-3.5 w-3.5" />
              {unsubscribing ? '...' : isEn ? 'Unsubscribe This Device' : '取消本机订阅'}
            </button>
          ) : (
            <button
              type="button"
              disabled={subscribing || !vapidPublicKey}
              onClick={handleSubscribe}
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5" />
              {subscribing ? '...' : isEn ? 'Enable Web Push Here' : '开启本机 Web Push'}
            </button>
          )}
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="truncate font-mono">
            VAPID Key: {vapidPublicKey ? `${vapidPublicKey.slice(0, 22)}…${vapidPublicKey.slice(-8)}` : '—'}
          </span>
          <span className="shrink-0">
            {isEn ? 'Zero App Store required' : '无需上架应用商店'}
          </span>
        </div>

        {errorBanner && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorBanner}</span>
          </div>
        )}
      </div>

      {/* Subscribed Devices List */}
      <div>
        <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
          <span>
            {isEn ? `Subscribed Devices (${subscriptions.length})` : `已绑定推送设备 (${subscriptions.length})`}
          </span>
          <span className="font-normal text-[11px] text-slate-500 dark:text-slate-400">
            {isEn ? 'HTTP 404/410 expired endpoints auto-prune' : '失效订阅（404/410）投递时自动清理'}
          </span>
        </div>

        {subscriptions.length === 0 ? (
          <div className="mt-2 rounded-lg border border-dashed border-slate-300 px-4 py-5 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            {isEn
              ? 'No browser or phone subscribed yet. Open this page in Android Edge / Chrome over HTTPS and click "Enable Web Push Here".'
              : '尚未绑定任何浏览器或手机设备。请用 Note 12 的 Edge / Chrome 通过 HTTPS 打开本页并点击「开启本机 Web Push」。'}
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            {subscriptions.map((sub) => {
              const isCurrent = Boolean(currentEndpoint && sub.endpoint === currentEndpoint);
              return (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{sub.deviceLabel}</span>
                      {isCurrent && (
                        <span className="font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          · {isEn ? 'This browser' : '当前设备'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{sub.browser}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{sub.gatewayHost}</span>
                      {sub.lastSuccessAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 dark:text-emerald-400">
                            OK {new Date(sub.lastSuccessAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </>
                      )}
                    </div>
                    {sub.lastError && (
                      <div className="mt-1 truncate text-[11px] text-rose-600 dark:text-rose-400">{sub.lastError}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setRemoveTarget(sub)}
                    aria-label={`Remove ${sub.deviceLabel}`}
                    className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 shrink-0 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Web Push Test Form */}
      <form onSubmit={handleSendTest} className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            {isEn ? 'Send Live Web Push Test' : '发送 Web Push 实机测试通知'}
          </span>
          <select
            aria-label="Test push priority"
            value={testPriority}
            onChange={(e) => setTestPriority(e.target.value as 'normal' | 'high' | 'critical')}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="normal">Normal</option>
            <option value="high">High (Urgent)</option>
            <option value="critical">Critical (Require Interaction)</option>
          </select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="wp-test-title" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {isEn ? 'Title' : '通知标题'}
            </label>
            <input
              id="wp-test-title"
              type="text"
              value={testTitle}
              onChange={(e) => setTestTitle(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="wp-test-content" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {isEn ? 'Body' : '推送正文'}
            </label>
            <input
              id="wp-test-content"
              type="text"
              value={testContent}
              onChange={(e) => setTestContent(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={sendingTest || subscriptions.length === 0}
          className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {sendingTest
            ? '...'
            : isEn
              ? `Push to ${subscriptions.length} Device(s)`
              : `向 ${subscriptions.length} 台设备发送实机推送`}
        </button>

        {lastTrace && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/70">
            <div className="flex items-center justify-between gap-2 font-medium text-slate-900 dark:text-slate-100">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2
                  className={`h-3.5 w-3.5 ${
                    lastTrace.status === 'delivered'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                />
                {lastTrace.status === 'delivered'
                  ? isEn
                    ? 'Delivered'
                    : '投递完成'
                  : isEn
                    ? 'Delivery Failed'
                    : '投递失败'}
              </span>
              <span className="font-mono text-[11px] text-slate-500">{lastTrace.requestId}</span>
            </div>
            <div className="mt-2 space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-400">
              {lastTrace.attempts.map((a) => (
                <div key={`${a.attempt}-${a.target}`}>
                  [{a.status.toUpperCase()} · {a.latencyMs}ms] {a.target}: {a.detail}
                </div>
              ))}
            </div>
          </div>
        )}
      </form>

      {/* Concise Android Edge / Xiaomi MIUI Setup Checklist */}
      <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
        <span className="font-semibold text-slate-800 dark:text-slate-200">
          {isEn ? 'Android Edge / MIUI Tip: ' : '安卓 Edge / 小米机型提示：'}
        </span>
        {isEn
          ? 'Access via HTTPS, enable Web Push above, optionally Install App (PWA), and allow Edge background wake-up (Battery: Unrestricted) so MIUI does not block Service Worker notification rendering when the browser is closed.'
          : '请通过正式 HTTPS 访问，点击上方「开启本机 Web Push」并建议「添加到桌面 (PWA)」；在小米 MIUI / HyperOS 上给 Edge 开放“省电策略：无限制 / 允许后台唤醒”，即可确保彻底关闭浏览器后仍被 GMS 秒级拉起弹窗。'}
      </div>

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Install on iPhone / iPad (iOS 16.4+)' : '在 iPhone / iPad 上安装 PWA'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {isEn
                ? '1. Tap the Share button in Safari.\n2. Tap "Add to Home Screen".\n3. Open notify from the home screen icon, then tap "Enable Web Push Here".'
                : '1. 点击 Safari 底部「分享」按钮。\n2. 选择「添加到主屏幕」。\n3. 从桌面图标打开 notify 后，再点击「开启本机 Web Push」。'}
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full rounded-md bg-blue-600 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              {isEn ? 'Got it' : '知道了'}
            </button>
          </div>
        </div>
      )}

      {removeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="webpush-remove-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !removingDevice) setRemoveTarget(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 id="webpush-remove-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Remove Push Device?' : '确认移除推送设备？'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {isEn
                ? `Remove "${removeTarget.deviceLabel}" (${removeTarget.browser})? This device will stop receiving Web Push notifications until re-subscribed.`
                : `确定要移除设备「${removeTarget.deviceLabel}」（${removeTarget.browser}）吗？移除后该设备将不再收到 Web Push 推送，如需恢复需重新订阅。`}
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={removingDevice}
                onClick={() => setRemoveTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {isEn ? 'Cancel' : '取消'}
              </button>
              <button
                type="button"
                disabled={removingDevice}
                onClick={handleConfirmRemoveDevice}
                className="rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {removingDevice ? (isEn ? 'Removing...' : '移除中...') : isEn ? 'Confirm Remove' : '确认移除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
