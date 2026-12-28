/* Keeps a copy of the app itself, so that it opens without a connection. Your outline is stored separately. */
const CACHE = 'swanflowy-__VERSION__';
const FILES = ['__FILES__'];

self.addEventListener('install', (event) => {
  // The long poll goes straight to the server. It must not keep an old worker busy during an update.
  if (event.addRoutes) event.waitUntil(event.addRoutes({ condition: { urlPattern: '/api/wait' }, source: 'network' }));
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('swanflowy-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'activate') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Every page is the app, except what the server answers itself, and the licenses.
  if (event.request.method !== 'GET' || url.origin !== location.origin || /^\/(api|oauth|\.well-known|mcp)(\/|$)|\.txt$/.test(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(event.request.mode === 'navigate' ? '/' : event.request, { ignoreSearch: true, ignoreVary: true });
    return hit ?? fetch(event.request);
  })());
});

/* A reminder from the server, also when no window is open. One that is open shows the same, and the tag makes them one. */
self.addEventListener('push', (event) => {
  const { id, at, of, title } = event.data.json();
  const body = of ? new Date(of.replace(' ', 'T')).toLocaleTimeString([], { timeStyle: 'short' }) : 'Swanflowy';
  event.waitUntil(self.registration.showNotification(title, { body, tag: `${id} ${at}`, icon: '/icon-192.png', data: id }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return self.clients.openWindow(`/#/${event.notification.data}`);
    await open.focus();
    open.postMessage({ reveal: event.notification.data });
  })());
});
