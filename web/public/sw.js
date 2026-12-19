/* notify Service Worker v2 — RFC 8291 Web Push Receiver, Persistent Desktop Alerts & Click Router */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function pickNonEmpty(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) {
      return v.trim();
    }
  }
  return '';
}

self.addEventListener('push', (event) => {
  let data = {
    title: 'notify 通知提醒',
    body: '您收到一条新推送消息',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: `notify-${Date.now()}`,
    url: '/',
    priority: 'normal',
    requireInteraction: true,
    source: '',
    requestId: '',
    timestamp: Date.now(),
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      const nested = parsed && typeof parsed.data === 'object' ? parsed.data : {};
      const notif = parsed && typeof parsed.notification === 'object' ? parsed.notification : {};

      const resolvedTitle = pickNonEmpty(
        parsed.title,
        notif.title,
        nested.title,
        data.title
      );
      const resolvedBody = pickNonEmpty(
        parsed.body,
        parsed.content,
        parsed.message,
        parsed.desp,
        parsed.text,
        notif.body,
        nested.body,
        nested.content,
        data.body
      );

      data = {
        ...data,
        ...parsed,
        title: resolvedTitle,
        body: resolvedBody,
        priority: parsed.priority || nested.priority || 'normal',
        requireInteraction:
          typeof parsed.requireInteraction === 'boolean'
            ? parsed.requireInteraction
            : (parsed.priority || nested.priority || 'normal') !== 'low',
        tag: pickNonEmpty(parsed.tag, parsed.requestId ? `notify-${parsed.requestId}` : '', data.tag),
        url: pickNonEmpty(parsed.url, nested.url, '/'),
        source: pickNonEmpty(parsed.source, nested.source, ''),
        requestId: pickNonEmpty(parsed.requestId, nested.requestId, ''),
        timestamp: parsed.timestamp || Date.now(),
      };
    } catch {
      const text = event.data.text();
      if (text && text.trim()) {
        data.body = text.trim();
      }
    }
  }

  const requireInteraction =
    typeof data.requireInteraction === 'boolean'
      ? data.requireInteraction
      : data.priority !== 'low';

  const vibrate =
    data.priority === 'critical'
      ? [280, 100, 280, 100, 380]
      : data.priority === 'high'
        ? [200, 80, 200]
        : [140, 60, 140];

  const notificationOptions = {
    body: data.body,
    icon: data.icon || '/pwa-192x192.png',
    badge: data.badge || '/pwa-192x192.png',
    tag: data.tag || `notify-${Date.now()}`,
    renotify: true,
    silent: false,
    requireInteraction,
    vibrate,
    timestamp: data.timestamp || Date.now(),
    actions: [
      { action: 'open', title: '查看详情' },
      { action: 'dismiss', title: '知道了' },
    ],
    data: {
      url: data.url || '/',
      requestId: data.requestId || '',
      priority: data.priority || 'normal',
      title: data.title,
      body: data.body,
      source: data.source || '',
    },
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title, notificationOptions).catch(() => {
        // Fallback without actions for browsers that reject notification actions
        const { actions: _ignored, ...basicOptions } = notificationOptions;
        return self.registration.showNotification(data.title, basicOptions);
      }),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((windowClients) => {
          for (const client of windowClients) {
            client.postMessage({
              type: 'NOTIFY_PUSH_RECEIVED',
              payload: {
                title: data.title,
                body: data.body,
                priority: data.priority,
                requestId: data.requestId,
                source: data.source,
                timestamp: data.timestamp,
              },
            });
          }
        })
        .catch(() => undefined),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') {
    return;
  }
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl && targetUrl !== '/') {
            return client.navigate(targetUrl).catch(() => client);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
