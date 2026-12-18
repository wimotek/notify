/* notify Service Worker — RFC 8291 Web Push Receiver & Notification Click Router */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {
    title: 'notify 通知提醒',
    body: '您收到一条新推送消息',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'notify-push',
    url: '/',
    priority: 'normal',
    timestamp: Date.now(),
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      data = {
        ...data,
        ...parsed,
        title: parsed.title || data.title,
        body: parsed.body || parsed.content || data.body,
      };
    } catch {
      const text = event.data.text();
      if (text) {
        data.body = text;
      }
    }
  }

  const requireInteraction = data.priority === 'critical' || data.priority === 'high';
  const vibrate =
    data.priority === 'critical'
      ? [250, 100, 250, 100, 350]
      : data.priority === 'high'
        ? [180, 80, 180]
        : [120, 60, 120];

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: data.icon || '/pwa-192x192.png',
      badge: data.badge || '/pwa-192x192.png',
      tag: data.tag || `notify-${Date.now()}`,
      renotify: true,
      requireInteraction,
      vibrate,
      timestamp: data.timestamp || Date.now(),
      data: {
        url: data.url || '/',
        requestId: data.requestId || '',
        priority: data.priority || 'normal',
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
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
