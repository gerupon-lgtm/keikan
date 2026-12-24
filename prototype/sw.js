const VERSION = 'trial-0.2.0';
const CACHE = `keikan-${VERSION}`;
const Q = `?v=${VERSION}`;
importScripts('./push-display.js?v=trial-0.2.0');
const FILES = ['./', `./style.css${Q}`, `./main.js${Q}`, `./version.js${Q}`, `./dates.js${Q}`, `./db.js${Q}`, `./fields.js${Q}`, `./config.js${Q}`, `./notify.js${Q}`, `./notify-view.js${Q}`,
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

// ---- 通知 ----
const wait = (r) => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
/** 既にある保存場所だけを開く。なければ作らずに null を返す。 */
const openExisting = (name) => new Promise((ok) => {
  const r = indexedDB.open(name);
  r.onupgradeneeded = () => r.transaction.abort();
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = () => ok(null);
  r.onblocked = () => ok(null);
});
async function lookUp(id) {
  let known = null, name = '';
  const n = await openExisting('keikan-trial-notify');
  if (!n) return { known, name };
  try {
    const t = n.transaction(['reminders', 'state', 'log'], 'readwrite');
    known = (await wait(t.objectStore('reminders').get(id))) ?? null;
    const showName = (await wait(t.objectStore('state').get('showName')))?.value === true;
    if (known && (known.status === 'waiting' || known.status === 'reserved')) await wait(t.objectStore('reminders').put({ ...known, status: 'received', receivedAt: new Date().toISOString() }));
    await wait(t.objectStore('log').add({ at: new Date().toISOString(), kind: known?.status === 'cancelled' ? '受信（取消済み）' : known ? '受信' : '受信（照合できない）', id }));
    if (showName && known?.contractId) {
      const c = await openExisting('keikan-trial');
      if (c) try { name = (await wait(c.transaction('contracts').objectStore('contracts').get(known.contractId)))?.name ?? ''; } finally { c.close(); }
    }
  } finally { n.close(); }
  return { known, name };
}
const tell = () => { const c = new BroadcastChannel('keikan-trial'); c.postMessage('changed'); c.close(); };
self.addEventListener('push', (e) => e.waitUntil((async () => {
  const payload = self.KeikanPush.parse(e.data?.text() ?? '');
  // 端末内の照合に失敗しても、共通文で必ず知らせる。
  const { known, name } = payload ? await lookUp(payload.reminderId).catch(() => ({ known: null, name: '' })) : {};
  const { title, options } = self.KeikanPush.display(payload, known, name);
  await self.registration.showNotification(title, options);
  try { tell(); } catch { /* 画面がなくてもよい */ }
})()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const hash = self.KeikanPush.target(e.notification.data);
    const [w] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // 開いている画面には移動を頼む。入力中なら画面側で破棄の確認が出る。
    if (w) { w.postMessage({ open: hash }); await w.focus().catch(() => {}); return; }
    await self.clients.openWindow(`./${hash}`);
  })());
});
