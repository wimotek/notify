export interface BrowserPushEnvironment {
  supported: boolean;
  isSecureContext: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission: NotificationPermission | 'unsupported';
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function getBrowserPushEnvironment(): BrowserPushEnvironment {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      supported: false,
      isSecureContext: false,
      hasServiceWorker: false,
      hasPushManager: false,
      hasNotification: false,
      permission: 'unsupported',
    };
  }
  const hasServiceWorker = 'serviceWorker' in navigator;
  const hasPushManager = 'PushManager' in window;
  const hasNotification = 'Notification' in window;
  const isSecureContext = window.isSecureContext;
  return {
    supported: isSecureContext && hasServiceWorker && hasPushManager && hasNotification,
    isSecureContext,
    hasServiceWorker,
    hasPushManager,
    hasNotification,
    permission: hasNotification ? Notification.permission : 'unsupported',
  };
}

export async function registerNotifyServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Service Worker is not supported in this browser');
  }
  const registration = await navigator.serviceWorker.register('/sw.js', {
    scope: '/',
    updateViaCache: 'none',
  });
  await registration.update().catch(() => undefined);
  return navigator.serviceWorker.ready;
}

export async function getExistingBrowserSubscription(): Promise<PushSubscription | null> {
  const env = getBrowserPushEnvironment();
  if (!env.hasServiceWorker || !env.hasPushManager) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

export async function subscribeCurrentBrowser(vapidPublicKey: string): Promise<PushSubscriptionJSON> {
  const env = getBrowserPushEnvironment();
  if (!env.isSecureContext) {
    throw new Error('Web Push requires HTTPS (or localhost). Please access notify via HTTPS.');
  }
  if (!env.supported) {
    throw new Error('This browser does not support Service Worker Push API.');
  }
  if (!vapidPublicKey || !vapidPublicKey.trim()) {
    throw new Error('Server VAPID public key is not available yet.');
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notification permission is blocked in browser settings. Please allow notifications for this site.'
        : 'Notification permission request was dismissed.'
    );
  }

  const registration = await registerNotifyServiceWorker();
  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey.trim());

  let subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    // Re-subscribe cleanly if VAPID key rotated or existing subscription is mismatched
    const existingKey = subscription.options?.applicationServerKey;
    if (existingKey) {
      const existingBytes = new Uint8Array(existingKey);
      const sameKey =
        existingBytes.length === applicationServerKey.length &&
        existingBytes.every((b, idx) => b === applicationServerKey[idx]);
      if (!sameKey) {
        await subscription.unsubscribe();
        subscription = null;
      }
    }
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }

  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('Browser returned an incomplete PushSubscription payload.');
  }
  return json;
}

export async function unsubscribeCurrentBrowser(): Promise<string | null> {
  const existing = await getExistingBrowserSubscription();
  if (!existing) return null;
  const endpoint = existing.endpoint;
  await existing.unsubscribe();
  return endpoint;
}
