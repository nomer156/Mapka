// Install all dependencies as one revision. Never prefetch or store external tiles.
const root = new URL(self.registration.scope);
const prefix = 'mapka-v2:' + root.pathname + ':';
const version = prefix + 'field-2.4.1';
const files = [
  'index.html',
  'manifest.webmanifest',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'app.css',
  'start.html',
  'start.js',
  'rotation.js',
  'rotation.css',
  'movement.js',
  'yandex.js',
  'yandex.css',
  'routes.css',
  'offline.css',
  'vendor/leaflet.css',
  'vendor/leaflet.js',
  'vendor/proj4.js',
  'app.js',
  'ui.js',
  'maps.js',
  'offline.js',
  'routes.js',
  'storage.js',
  'field.js',
  'records.js',
  'panel.js',
  'stickers.js',
  'outbox.js',
];
const paths = new Set(files.map((path) => new URL(path, root).pathname));
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(version);
      await cache.addAll(files.map((path) => new Request(new URL(path, root), { cache: 'reload' })));
      // Switch only after the whole revision is available. Do not reload an active field session.
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== version) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== root.origin) return;
  if (url.pathname === root.pathname) url.pathname += 'index.html';
  if (!paths.has(url.pathname)) return;
  event.respondWith(
    (async () => {
      const shell = await caches.open(version);
      return (await shell.match(url, { ignoreSearch: true })) || fetch(event.request);
    })(),
  );
});
