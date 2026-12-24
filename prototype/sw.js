const VERSION = 'trial-0.1.0';
const CACHE = `keikan-${VERSION}`;
const Q = `?v=${VERSION}`;
const FILES = ['./', `./style.css${Q}`, `./main.js${Q}`, `./version.js${Q}`, `./dates.js${Q}`, `./db.js${Q}`, `./fields.js${Q}`,
  './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(CACHE).then((c) => c.addAll(FILES.map((u) => new Request(u, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('keikan-trial-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => {
  if (e.data === 'activate') self.skipWaiting();
  if (e.data === 'version') e.ports[0]?.postMessage(VERSION);
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = e.request.mode === 'navigate' ? await c.match('./') : await c.match(e.request);
    return hit ?? fetch(e.request);
  })());
});
