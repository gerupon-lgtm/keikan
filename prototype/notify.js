// 通知の登録・予約・取消。契約の保存場所とは分け、通知側が失敗しても契約に影響させない。
// サーバーへ渡すのは、端末の配信先・無作為な番号・日時だけ。
import { KINDS, definition, openFrom } from './schedule.js?v=trial-0.3.1';
import { API_ORIGIN, APP_ID, NOTIFICATION_KEY, ROUTE_KEY } from './config.js?v=trial-0.3.1';
const NAME = 'keikan-trial-notify';
const now = () => new Date().toISOString();
let opening;
function openDb() {
  opening ??= new Promise((ok, ng) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('state', { keyPath: 'key' });
      d.createObjectStore('reminders', { keyPath: 'id' });
      d.createObjectStore('outbox', { keyPath: 'n', autoIncrement: true });
      d.createObjectStore('log', { keyPath: 'n', autoIncrement: true });
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = undefined; }; ok(r.result); };
    r.onerror = () => { opening = undefined; ng(r.error); };
  });
  return opening;
}
const req = (r) => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
async function tx(work, mode = 'readwrite') {
  const t = (await openDb()).transaction(['state', 'reminders', 'outbox', 'log'], mode);
  const done = new Promise((ok, ng) => { t.oncomplete = ok; t.onabort = () => ng(t.error ?? new Error('保存を中止しました。')); });
  done.catch(() => {});
  const s = { state: t.objectStore('state'), reminders: t.objectStore('reminders'), outbox: t.objectStore('outbox'), log: t.objectStore('log') };
  let out;
  try { out = await work(s); } catch (e) { try { t.abort(); } catch { /* 終了済み */ } throw e; }
  await done;
  return out;
}
const note = (s, kind, id = '') => req(s.log.add({ at: now(), kind, id }));

export class NotifyError extends Error {
  constructor(message, { status = 0, code = '', retryAfter = 0 } = {}) { super(message); Object.assign(this, { status, code, retryAfter, retryable: status === 0 || status === 429 || status >= 500 }); }
}
async function call(method, path, { body, secret, opId } = {}) {
  let r;
  try {
    r = await fetch(`${API_ORIGIN}/v2/apps/${APP_ID}${path}`, { method, credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(secret ? { Authorization: `Bearer ${secret}` } : {}), ...(opId ? { 'Idempotency-Key': opId } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new NotifyError('通知サーバーにつながりませんでした。圏外か、サーバー側の準備がまだの可能性があります。'); }
  const json = r.status === 204 ? null : await r.json().catch(() => null);
  if (r.ok) return json;
  const code = String(json?.error?.code ?? '');
  const text = r.status === 429 ? '短い時間に操作が続いたため、サーバーが受付を待たせています。' : code === 'PUSH_UNAVAILABLE' ? '通知サーバーがケイカンの受付を止めています。' : `通知サーバーが受け付けませんでした（${r.status}${code ? ` ${code}` : ''}）。`;
  throw new NotifyError(text, { status: r.status, code, retryAfter: Number(r.headers.get('Retry-After')) || 0 });
}

export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const permission = () => ('Notification' in window ? Notification.permission : 'unsupported');
const subscription = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;
const forServer = (s) => { const j = s.toJSON(); return { endpoint: j.endpoint, expirationTime: null, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } }; };
const bytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const snapshot = () => tx(async (s) => {
  const [schedules, device, showName, reminders, outbox, log] = await Promise.all([listSchedules(s), req(s.state.get('device')), req(s.state.get('showName')), req(s.reminders.getAll()), req(s.outbox.getAll()), req(s.log.getAll())]);
  return { schedules, device: device?.value ?? null, showName: showName?.value === true, reminders: reminders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), outbox, log };
}, 'readonly');
/** 契約と種類ごとに1つ。サーバーに預けた規則の控えと、反映の状態。 */
const keyOf = (x) => `schedule:${x.contractId}:${x.kind}`;
const listSchedules = async (s) => (await req(s.state.getAll(IDBKeyRange.bound('schedule:', 'schedule:~')))).map((x) => x.value);
const putSchedule = (s, value) => req(s.state.put({ key: keyOf(value), value }));
export const isPending = (x) => x.sent < x.revision;
export const getGroup = (id) => tx(async (s) => (await req(s.state.get(`group:${id}`)))?.value.ids ?? [], 'readonly');
/**
 * 契約の内容から預ける規則を作り、違いがあれば版を1つ進める。毎回全体を作り直すので、
 * 途中で閉じても、次に開いたときに必ず追いつく。
 */
export const reconcile = (contracts) => tx(async (s) => {
  if (!(await req(s.state.get('device')))) return false;
  let changed = false;
  const put = async (x) => { changed = true; await putSchedule(s, x); };
  const old = new Map((await listSchedules(s)).map((x) => [keyOf(x), x]));
  for (const c of contracts) for (const kind of KINDS) {
    const key = keyOf({ contractId: c.id, kind }), cur = old.get(key), want = definition(c, kind), open = openFrom(c, kind);
    old.delete(key);
    if (!cur && !want) continue;
    const def = want ?? { ...cur.def, status: 'stopped' };
    if (!cur) await put({ id: crypto.randomUUID(), contractId: c.id, kind, revision: 1, sent: 0, def, openFrom: open, nextAt: null, tries: 0, retryAt: 0, error: '' });
    else if (JSON.stringify(cur.def) !== JSON.stringify(def)) await put({ ...cur, def, openFrom: open, revision: cur.revision + 1, tries: 0, retryAt: 0, error: '' });
    else if (cur.openFrom !== open) await put({ ...cur, openFrom: open });
  }
  // 契約がなくなった分は止める。サーバーに届いたら控えを消す。
  for (const cur of old.values()) {
    if (cur.def.status !== 'stopped') await put({ ...cur, gone: true, def: { ...cur.def, status: 'stopped' }, openFrom: null, revision: cur.revision + 1, tries: 0, retryAt: 0, error: '' });
    else if (!isPending(cur)) { changed = true; await req(s.state.delete(keyOf(cur))); }
    else if (!cur.gone) await put({ ...cur, gone: true });
  }
  return changed;
});
export const getReminder = (id) => tx((s) => req(s.reminders.get(id)), 'readonly');
export const setShowName = (value) => tx((s) => req(s.state.put({ key: 'showName', value })));
export const isLive = (r) => r.status === 'waiting' || r.status === 'reserved';

/** 必ずボタン操作から呼ぶ。途中で失敗したら「設定済み」にしない。 */
export async function enable() {
  if (!supported()) throw new NotifyError('このブラウザは通知に対応していません。iPhoneはホーム画面に追加してから開いてください。');
  const p = await Notification.requestPermission();
  if (p !== 'granted') throw new NotifyError(p === 'denied' ? '通知が許可されていません。契約の管理はそのまま使えます。' : '通知の許可は選ばれませんでした。');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await call('GET', '/push/public-key');
  // 前の設定が残っていても、新しい配信先で登録し直す。
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  let sub;
  try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) }); } catch { throw new NotifyError('この端末の通知の準備に失敗しました。通信を確かめて、もう一度お試しください。'); }
  try {
    const d = await call('POST', '/devices', { body: { subscription: forServer(sub) } });
    if (d?.appId !== APP_ID || !d.deviceId || !d.deviceSecret) throw new NotifyError('通知サーバーの応答が想定と違います。');
    await tx(async (s) => {
      const old = (await req(s.state.get('device')))?.value;
      if (old) await retire(s, old);
      await req(s.state.put({ key: 'device', value: { deviceId: d.deviceId, deviceSecret: d.deviceSecret, endpoint: sub.endpoint, registeredAt: now() } }));
      await note(s, '通知を設定');
    });
  } catch (e) { await sub.unsubscribe().catch(() => {}); throw e; }
}
/** 古い端末登録を片付ける。送信待ちは破棄し、登録の無効化（予約も取り消される）だけを残す。 */
async function retire(s, device) {
  for (const x of await listSchedules(s)) await req(s.state.delete(keyOf(x)));
  for (const o of await req(s.outbox.getAll())) if (o.kind !== 'disable') await req(s.outbox.delete(o.n));
  for (const r of await req(s.reminders.getAll())) if (isLive(r)) await req(s.reminders.put({ ...r, status: 'cancelled', cancelledAt: now() }));
  await req(s.outbox.add({ kind: 'disable', opId: crypto.randomUUID(), cred: { deviceId: device.deviceId, deviceSecret: device.deviceSecret }, tries: 0, nextAt: 0 }));
}
export async function disable() {
  await tx(async (s) => {
    const d = (await req(s.state.get('device')))?.value;
    if (d) await retire(s, d);
    await req(s.state.delete('device'));
    await note(s, '通知を停止');
  });
  await (await subscription())?.unsubscribe().catch(() => {});
}
/** 検証の最初は1件だけ。二重に押しても増えない。 */
export const reserve = ({ contractId = null, scheduledAt }) => tx(async (s) => {
  const d = (await req(s.state.get('device')))?.value;
  if (!d) throw new NotifyError('先に通知を設定してください。');
  if ((await req(s.reminders.getAll())).some(isLive)) throw new NotifyError('予約は1件までです。届くのを待つか、取り消してください。');
  const id = crypto.randomUUID();
  await req(s.reminders.add({ id, contractId, scheduledAt, status: 'waiting', createdAt: now() }));
  await req(s.outbox.add({ kind: 'reserve', opId: crypto.randomUUID(), reminderId: id, cred: { deviceId: d.deviceId, deviceSecret: d.deviceSecret }, body: { deviceId: d.deviceId, scheduledAt, notificationKey: NOTIFICATION_KEY, routeKey: ROUTE_KEY }, tries: 0, nextAt: 0 }));
  await note(s, '予約', id);
  return id;
});
export const cancel = (match) => tx(async (s) => {
  const d = (await req(s.state.get('device')))?.value;
  let n = 0;
  for (const r of await req(s.reminders.getAll())) {
    if (!isLive(r) || !match(r)) continue;
    n += 1;
    await req(s.reminders.put({ ...r, status: 'cancelled', cancelledAt: now() }));
    for (const o of await req(s.outbox.getAll())) if (o.reminderId === r.id) await req(s.outbox.delete(o.n));
    if (d) await req(s.outbox.add({ kind: 'cancel', opId: crypto.randomUUID(), reminderId: r.id, cred: { deviceId: d.deviceId, deviceSecret: d.deviceSecret }, tries: 0, nextAt: 0 }));
    await note(s, '取消', r.id);
  }
  return n;
});

/** 開いたときの点検。端末の配信先が変わっていれば、サーバーにも伝える。 */
export async function check() {
  if (!supported()) return;
  const { device, outbox } = await snapshot();
  const sub = device && await subscription();
  if (!sub || sub.endpoint === device.endpoint || outbox.some((o) => o.kind === 'subscription' && o.body.subscription.endpoint === sub.endpoint)) return;
  await tx(async (s) => {
    for (const o of await req(s.outbox.getAll())) if (o.kind === 'subscription') await req(s.outbox.delete(o.n));
    await req(s.outbox.add({ kind: 'subscription', opId: crypto.randomUUID(), cred: { deviceId: device.deviceId, deviceSecret: device.deviceSecret }, body: { subscription: forServer(sub) }, tries: 0, nextAt: 0 }));
    await note(s, '配信先の変更を検出');
  });
}
/** 設定済みと表示してよいか。許可・配信先・登録の3つがそろって初めて「有効」。 */
export async function health() {
  if (!supported()) return 'unsupported';
  const { device } = await snapshot();
  if (permission() === 'denied') return 'denied';
  if (!device) return 'off';
  return permission() === 'granted' && await subscription() ? 'on' : 'broken';
}

const send = (o) => {
  const secret = o.cred.deviceSecret, dev = o.cred.deviceId;
  if (o.kind === 'reserve') return call('PUT', `/reminders/${o.reminderId}`, { body: o.body, secret, opId: o.opId });
  if (o.kind === 'cancel') return call('DELETE', `/reminders/${o.reminderId}?deviceId=${dev}`, { secret });
  if (o.kind === 'subscription') return call('PUT', `/devices/${dev}/subscription`, { body: o.body, secret, opId: o.opId });
  return call('DELETE', `/devices/${dev}`, { secret, opId: o.opId });
};
async function settle(o, error) {
  await tx(async (s) => {
    const cur = await req(s.outbox.get(o.n));
    if (!cur) return; // 送信中に取り消された
    const r = o.reminderId ? await req(s.reminders.get(o.reminderId)) : null;
    const device = (await req(s.state.get('device')))?.value;
    if (error?.retryable) {
      const tries = cur.tries + 1, delay = error.retryAfter ? error.retryAfter * 1000 : Math.min(300_000, 5000 * 2 ** (tries - 1));
      await req(s.outbox.put({ ...cur, tries, nextAt: Date.now() + delay, error: error.message }));
      return;
    }
    await req(s.outbox.delete(o.n));
    // 取り消す相手がサーバーにもう無いのは、取消できたのと同じ。
    const gone = error?.status === 404 && (error.code === 'REMINDER_NOT_FOUND' || error.code === 'DEVICE_NOT_FOUND') && (o.kind === 'cancel' || o.kind === 'disable');
    if (!error || gone) {
      if (o.kind === 'reserve' && r?.status === 'waiting') await req(s.reminders.put({ ...r, status: 'reserved', reservedAt: now() }));
      if (o.kind === 'subscription' && device?.deviceId === o.cred.deviceId) await req(s.state.put({ key: 'device', value: { ...device, endpoint: o.body.subscription.endpoint } }));
      await note(s, { reserve: '予約がサーバーに届いた', cancel: '取消がサーバーに届いた', subscription: '配信先を更新', disable: '端末登録を無効化' }[o.kind], o.reminderId);
      return;
    }
    if (r && isLive(r)) await req(s.reminders.put({ ...r, status: 'failed', error: error.message }));
    // 登録が失効したときだけ設定を外す。古い登録への応答で、新しい登録は外さない。
    if ((error.status === 401 || error.code === 'DEVICE_NOT_FOUND') && device?.deviceId === o.cred.deviceId) await req(s.state.delete('device'));
    await note(s, `送信できない：${error.message}`, o.reminderId);
  });
}
const NEVER = 8.64e15;
/** 送信中に内容が変わっても、送った版までしか「反映済み」にしない。 */
async function sendSchedule(x) {
  const device = (await snapshot()).device;
  let answer, error, server = 0;
  try {
    answer = await call('PUT', `/schedules/${x.id}`, { secret: device.deviceSecret, body: { deviceId: device.deviceId, revision: x.revision, ...x.def } });
  } catch (e) { error = e; }
  if (error?.code === 'STALE_REVISION') try { server = (await readSchedule(x, device)).revision; } catch (e) { error = e; }
  await tx(async (s) => {
    const cur = (await listSchedules(s)).find((y) => y.id === x.id), now_ = (await req(s.state.get('device')))?.value;
    if (!cur || now_?.deviceId !== device.deviceId) return;
    if (!error) {
      if (cur.gone && cur.revision === x.revision) await req(s.state.delete(keyOf(cur)));
      else await putSchedule(s, { ...cur, sent: x.revision, tries: 0, retryAt: 0, error: '', ...(cur.revision === x.revision ? { nextAt: answer.nextAt, checkedAt: Date.now() } : {}) });
      await note(s, '繰り返しの設定がサーバーに届いた', x.id);
    } else if (server) await putSchedule(s, { ...cur, revision: Math.max(server, cur.revision) + 1 });
    // サーバー側で見つからない番号は使い回さない。
    else if (error.code === 'SCHEDULE_NOT_FOUND') await putSchedule(s, { ...cur, id: crypto.randomUUID(), revision: 1, sent: 0 });
    else if (error.status === 401 || error.code === 'DEVICE_NOT_FOUND') {
      for (const y of await listSchedules(s)) await req(s.state.delete(keyOf(y)));
      await req(s.state.delete('device'));
      await note(s, `送信できない：${error.message}`, x.id);
    } else {
      const tries = cur.tries + 1, wait = error.retryAfter ? error.retryAfter * 1000 : Math.min(300_000, 5000 * 2 ** (tries - 1));
      await putSchedule(s, { ...cur, tries, error: error.message, retryAt: error.retryable ? Date.now() + wait : error.code === 'APP_NOT_FOUND' ? Date.now() + 3600e3 : NEVER });
    }
  });
}
const readSchedule = (x, device) => call('GET', `/schedules/${x.id}?deviceId=${device.deviceId}`, { secret: device.deviceSecret });
/** 予定を過ぎた分だけ、次の予定を聞き直す。見られなくても通知には影響しない。 */
export async function refresh() {
  const { schedules, device } = await snapshot();
  let changed = false;
  for (const x of schedules) {
    if (isPending(x) || !x.nextAt || Date.parse(x.nextAt) > Date.now() + 300_000 || Date.now() - (x.checkedAt ?? 0) < 300_000) continue;
    const answer = await readSchedule(x, device).catch(() => null);
    if (!answer) return changed;
    await tx(async (s) => {
      const cur = (await listSchedules(s)).find((y) => y.id === x.id);
      if (cur && !isPending(cur)) await putSchedule(s, { ...cur, nextAt: answer.nextAt, checkedAt: Date.now() });
    });
    changed = true;
  }
  return changed;
}
let running;
/** 送信待ちを古い順に送る。画面が複数あっても同時には送らない。 */
export function flush() {
  running ??= (async () => {
    const work = async () => {
      let changed = false;
      for (;;) {
        const { outbox, schedules } = await snapshot(), o = outbox.find((x) => x.nextAt <= Date.now());
        if (!o) {
          const x = schedules.find((y) => isPending(y) && y.retryAt <= Date.now());
          if (!x) return changed;
          await sendSchedule(x);
          changed = true;
          continue;
        }
        let error;
        try { await send(o); } catch (e) { error = e instanceof NotifyError ? e : new NotifyError('通知の送信に失敗しました。'); }
        await settle(o, error);
        changed = true;
      }
    };
    return navigator.locks ? navigator.locks.request('keikan-trial-notify', work) : work();
  })().finally(() => { running = undefined; });
  return running;
}
/** 次に送る時刻。送信待ちがなければ null。 */
export async function nextTry() {
  const { outbox, schedules } = await snapshot();
  const at = Math.min(...outbox.map((o) => o.nextAt), ...schedules.filter(isPending).map((x) => x.retryAt));
  return at < NEVER ? at : null;
}
export const retryNow = () => tx(async (s) => { for (const x of await listSchedules(s)) if (isPending(x)) await putSchedule(s, { ...x, retryAt: 0 }); for (const o of await req(s.outbox.getAll())) await req(s.outbox.put({ ...o, nextAt: 0 })); });
