const VERSION = 'trial-0.6.1';
const CACHE = `keikan-${VERSION}`;
const Q = `?v=${VERSION}`;
importScripts('./push-display.js?v=trial-0.6.1');
const FILES = ['./', `./style.css${Q}`, `./main.js${Q}`, `./version.js${Q}`, `./dates.js${Q}`, `./db.js${Q}`, `./fields.js${Q}`, `./config.js${Q}`, `./notify.js${Q}`, `./notify-view.js${Q}`, `./schedule.js${Q}`, `./actions-view.js${Q}`, `./link-view.js${Q}`, `./qr.js${Q}`, `./recovery.js${Q}`, `./recovery-view.js${Q}`, `./merge.js${Q}`, `./drive.js${Q}`, `./sync.js${Q}`, `./sync-view.js${Q}`, `./money.js${Q}`, `./money-view.js${Q}`, `./sheet.js${Q}`, `./import.js${Q}`, `./import-view.js${Q}`, `./keikan-import.xlsx${Q}`,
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
/** 予定の5分前から届くため、少し余裕を見て「まだ対象がない」と判定する。 */
const LEAD = 10 * 60_000;
const DAYS_40 = 40 * 864e5;
/** 同じ時刻に届いた番号を控え、まとめて開けるようにする。 */
async function joinGroup(state, groupId, id) {
  const key = `group:${groupId}`, at = Date.now();
  const ids = [...new Set([...((await wait(state.get(key)))?.value.ids ?? []), id])];
  await wait(state.put({ key, value: { ids, at } }));
  for (const g of await wait(state.getAll(IDBKeyRange.bound('group:', 'group:~')))) if (at - g.value.at > DAYS_40) await wait(state.delete(g.key));
  return ids.length;
}
async function lookUp(id, groupId) {
  let known = null, name = '', same = 1;
  const n = await openExisting('keikan-trial-notify');
  if (!n) return { known, name, same };
  try {
    const t = n.transaction(['reminders', 'state', 'log'], 'readwrite');
    known = (await wait(t.objectStore('reminders').get(id))) ?? null;
    if (!known) {
      const state = t.objectStore('state');
      const mine = (await wait(state.getAll(IDBKeyRange.bound('schedule:', 'schedule:~')))).find((x) => x.value.id === id)?.value;
      if (mine) {
        const open = mine.openFrom !== null && mine.openFrom <= Date.now() + LEAD;
        known = { status: open ? 'open' : 'cancelled', contractId: mine.contractId };
        if (open) same = await joinGroup(state, groupId, id);
      }
    }
    const showName = (await wait(t.objectStore('state').get('showName')))?.value === true;
    if (known && (known.status === 'waiting' || known.status === 'reserved')) await wait(t.objectStore('reminders').put({ ...known, status: 'received', receivedAt: new Date().toISOString() }));
    await wait(t.objectStore('log').add({ at: new Date().toISOString(), kind: known?.status === 'cancelled' ? '受信（取消済み）' : known ? '受信' : '受信（照合できない）', id }));
    if (showName && known?.contractId) {
      const c = await openExisting('keikan-trial');
      if (c) try { name = (await wait(c.transaction('contracts').objectStore('contracts').get(known.contractId)))?.name ?? ''; } finally { c.close(); }
    }
  } finally { n.close(); }
  return { known, name, same };
}
const tell = () => { const c = new BroadcastChannel('keikan-trial'); c.postMessage('changed'); c.close(); };
// 同時に届いても1件ずつ処理し、件数の少ない表示で上書きしない。
let queue = Promise.resolve();
self.addEventListener('push', (e) => { queue = queue.then(() => receive(e), () => receive(e)); e.waitUntil(queue); });
async function receive(e) {
  const payload = self.KeikanPush.parse(e.data?.text() ?? '');
  // 端末内の照合に失敗しても、共通文で必ず知らせる。
  const { known, name, same } = payload ? await lookUp(payload.reminderId, payload.groupId).catch(() => ({ known: null, name: '' })) : {};
  const { title, options } = self.KeikanPush.display(payload, known, name, same);
  await self.registration.showNotification(title, options);
  try { tell(); } catch { /* 画面がなくてもよい */ }
}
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
