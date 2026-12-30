const CACHE_NAME = 'amora-web-shell-v1';
const APP_SHELL = '/';

self.addEventListener('install', (event) => {
  if (self.registration.active) {
      event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: 'AMORA_UPDATE_READY' }));
      }));
    }
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('amora-web-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Never cache API, authentication, live/RTC, or cross-origin traffic.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.includes('/socket') || url.pathname.includes('/rtc')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(APP_SHELL, response.clone());
        }
        return response;
      } catch {
        const cached = await caches.match(APP_SHELL);
        return cached || Response.error();
      }
    })());
    return;
  }

  // Cache only exported static bundles and local app icons; use network-first fallback.
  if (url.pathname.startsWith('/_expo/static/') || url.pathname.startsWith('/assets/') || url.pathname === '/amora-icon.png') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return cached || Response.error();
      }
    })());
  }
});


self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'AMORA_SKIP_WAITING') {
    self.skipWaiting();
  }
});
