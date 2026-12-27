/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { createHandlerBoundToURL } from 'workbox-precaching';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

precacheAndRoute(self.__WB_MANIFEST);

// SPA navigation fallback, excluding API, WebSocket, and auth routes (auth routes must always use fresh server COOP headers).
try {
  const navHandler = createHandlerBoundToURL('/index.html');
  registerRoute(
    new NavigationRoute(navHandler, {
      denylist: [/^\/api\//, /^\/ws/, /^\/login/, /^\/signup/],
    }),
  );
} catch {
  // Ignore when index.html is not in the manifest during dev.
}

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data: { title?: string; body?: string; url?: string; tag?: string };
  try {
    data = event.data.json() as typeof data;
  } catch {
    data = { title: 'Krikbuzz Live', body: event.data.text() };
  }

  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Krikbuzz Live', {
      body: data.body ?? 'Match update',
      tag: data.tag ?? 'krikbuzz-wicket',
      icon: '/icon-192.svg',
      badge: '/icon-192.svg',
      data: { url: data.url ?? '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data as { url?: string } | undefined)?.url ?? '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
