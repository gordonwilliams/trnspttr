/* TRNSPTTR service worker: makes the site installable and keeps the
   app shell available offline. Live data always comes from the network. */
const CACHE = 'trnspttr-v74';
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Never cache API, auth, storage, or map tiles.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // live data: network only

  if (request.mode === 'navigate') {
    // Network first for pages, fall back to cache offline. Only the app
    // shell routes may be cached as '/': the game iframe is also a
    // navigation, and caching it as '/' would poison the offline shell.
    // The game page is cached under its own URL so it can play offline.
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => {
            if (url.pathname === '/' || url.pathname.startsWith('/s/')) {
              cache.put('/', copy);
            } else if (url.pathname.startsWith('/games/')) {
              cache.put(request, copy);
            }
          });
          return res;
        })
        .catch(() => caches.match(request).then((m) => m || caches.match('/'))),
    );
    return;
  }

  // Static assets: cache first, then network (and cache the result).
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          // Never cache the SPA HTML fallback as a JS/CSS asset: after a
          // deploy, an old shell can request a hashed asset that no longer
          // exists and get index.html back, which black-screens the app.
          const type = res.headers.get('content-type') || '';
          if (res.ok && !type.includes('text/html')) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        }),
    ),
  );
});


// Web Push (opt-in phone notifications).
self.addEventListener('push', (event) => {
  let data = { title: 'TRNSPTTR', body: 'You have a new notification', url: '/' };
  try { data = { ...data, ...event.data.json() }; } catch { /* keep defaults */ }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(url).catch(() => undefined);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
