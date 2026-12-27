// 通知の登録・予約・取消。契約の保存場所とは分け、通知側が失敗しても契約に影響させない。
// サーバーへ渡すのは、端末の配信先・無作為な番号・日時だけ。
import { KINDS, definition, openFrom, mergeDefinition, sameDefinition } from './schedule.js?v=trial-0.3.1';
import { stableId } from './merge.js?v=trial-0.3.1';
import { newRecoveryCode, parseRecovery } from './recovery.js?v=trial-0.3.1';
import { toHalf } from './dates.js?v=trial-0.3.1';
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
  const [schedules, member, members, device, showName, reminders, outbox, log] = await Promise.all([listSchedules(s), req(s.state.get('member')), req(s.state.get('members')), req(s.state.get('device')), req(s.state.get('showName')), req(s.reminders.getAll()), req(s.outbox.getAll()), req(s.log.getAll())]);
  const [recovery, recoveryAt, recovering, hold, dropped] = await Promise.all(['recovery', 'recoveryAt', 'recovering', 'hold', 'dropped'].map(async (k) => (await req(s.state.get(k)))?.value ?? null));
  return { retired: await listRetired(s), recovery, recoveryAt, recovering: !!recovering, hold: hold === true, dropped: dropped === true, schedules, member: member?.value ?? null, members: members?.value ?? [], device: device?.value ?? null, showName: showName?.value === true, reminders: reminders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), outbox, log };
}, 'readonly');
/** 契約と種類ごとに1つ。サーバーに預けた規則の控えと、反映の状態。 */
const keyOf = (x) => `schedule:${x.contractId}:${x.kind}`;
const listSchedules = async (s) => (await req(s.state.getAll(IDBKeyRange.bound('schedule:', 'schedule:~')))).map((x) => x.value);
const putSchedule = (s, value) => req(s.state.put({ key: keyOf(value), value }));
/** 連携した全端末で同じになる番号。管理する端末が何台あっても、1つの対象は1つの規則になる。 */
const scheduleId = (member, x) => stableId('schedule', member.groupId, x.contractId, x.kind);
const listRetired = async (s) => (await req(s.state.getAll(IDBKeyRange.bound('retire:', 'retire:~')))).map((x) => x.value);
export const isPending = (x) => x.sent < x.revision;
export const getGroup = (id) => tx(async (s) => (await req(s.state.get(`group:${id}`)))?.value.ids ?? [], 'readonly');
/**
 * 契約の内容から預ける規則を作り、違いがあれば版を1つ進める。毎回全体を作り直すので、
 * 途中で閉じても、次に開いたときに必ず追いつく。
 */
export const reconcile = (contracts) => tx(async (s) => {
  const member = (await req(s.state.get('member')))?.value;
  if (!member?.groupId) return false;
  let changed = false;
  const put = async (x) => { changed = true; await putSchedule(s, x); };
  const old = new Map((await listSchedules(s)).map((x) => [keyOf(x), x]));
  // 前の版や前の連携の番号で預けた規則は、共通の番号で登録し直してから、古いほうを止める。
  for (const [key, x] of old) if (x.id !== scheduleId(member, x)) {
    if (x.sent) await req(s.state.put({ key: `retire:${x.id}`, value: { id: x.id, retryAt: 0, tries: 0 } }));
    const next = { ...renew(x), id: scheduleId(member, x) };
    old.set(key, next); await put(next);
  }
  // mine はこの端末の契約から作った規則、def はサーバーへ送る規則。ほかの端末の変更は def にだけ重なる。
  const change = (cur, mine, more) => put({ ...cur, mine, def: mergeDefinition(cur.mine ?? cur.def, mine, cur.def), revision: cur.revision + 1, tries: 0, retryAt: 0, error: '', ...more });
  for (const c of contracts) for (const kind of KINDS) {
    const key = keyOf({ contractId: c.id, kind }), cur = old.get(key), want = definition(c, kind), open = openFrom(c, kind);
    old.delete(key);
    if (!cur && !want) continue;
    if (!cur) { await put({ id: scheduleId(member, { contractId: c.id, kind }), contractId: c.id, kind, revision: 1, sent: 0, def: want, mine: want, base: null, openFrom: open, nextAt: null, tries: 0, retryAt: 0, error: '' }); continue; }
    const mine = want ?? { ...(cur.mine ?? cur.def), status: 'stopped' };
    if (!sameDefinition(cur.mine ?? cur.def, mine)) await change(cur, mine, { openFrom: open });
    else if (cur.openFrom !== open) await put({ ...cur, openFrom: open });
  }
  // 契約がなくなった分は止める。サーバーに届いたら控えを消す。
  for (const cur of old.values()) {
    const mine = cur.mine ?? cur.def;
    if (mine.status !== 'stopped') await change(cur, { ...mine, status: 'stopped' }, { gone: true, openFrom: null });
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
      await req(s.state.put({ key: 'bind', value: true }));
      await req(s.state.put({ key: 'device', value: { deviceId: d.deviceId, deviceSecret: d.deviceSecret, endpoint: sub.endpoint, registeredAt: now() } }));
      await note(s, '通知を設定');
    });
  } catch (e) { await sub.unsubscribe().catch(() => {}); throw e; }
  await bind();
}
/** 古い端末登録を片付ける。送信待ちは破棄し、登録の無効化（予約も取り消される）だけを残す。 */
async function retire(s, device) {
  for (const o of await req(s.outbox.getAll())) if (o.kind !== 'disable') await req(s.outbox.delete(o.n));
  for (const r of await req(s.reminders.getAll())) if (isLive(r)) await req(s.reminders.put({ ...r, status: 'cancelled', cancelledAt: now() }));
  await req(s.outbox.add({ kind: 'disable', opId: crypto.randomUUID(), cred: { deviceId: device.deviceId, deviceSecret: device.deviceSecret }, tries: 0, nextAt: 0 }));
}
/** 今の連携だけに関わる控え。別の連携に移ったら引き継がない。 */
const PER_GROUP = ['check', 'recovery', 'recoveryAt', 'hold'];
const proof = (d) => ({ deviceId: d.deviceId, deviceSecret: d.deviceSecret });
const saveMember = (s, m) => req(s.state.put({ key: 'member', value: { memberId: m.memberId, memberSecret: m.memberSecret, role: m.role, groupId: m.groupId } }));
/** この端末の受信を、連携の中の自分に結び付ける。最初の端末なら連携を新しく作る。失敗しても次に開いたときに続ける。 */
async function bind() {
  const { device, member } = await snapshot();
  if (!device) return;
  const made = member ? null : await call('POST', '/members', { body: { device: proof(device) } });
  if (member) await asMember(member, 'PUT', `/members/${member.memberId}/receiving`, { device: proof(device) });
  await tx(async (s) => {
    if ((await req(s.state.get('device')))?.value.deviceId !== device.deviceId) return;
    if (made) { await saveMember(s, made); await req(s.state.delete('dropped')); }
    await req(s.state.delete('bind'));
  });
}
/** 連携の資格で送る。外されていたら、この端末の設定を片付ける。 */
async function asMember(member, method, path, body) {
  try { return await call(method, path, { secret: member.memberSecret, ...(body ? { body } : {}) }); } catch (e) {
    if (e.code === 'MEMBER_UNAUTHORIZED') await dropMember(member, '連携から外されていました', true);
    if (e.code === 'MANAGER_REQUIRED') await tx(async (s) => { const m = (await req(s.state.get('member')))?.value; if (m?.memberId === member.memberId) await req(s.state.put({ key: 'member', value: { ...m, role: 'receiver' } })); await req(s.state.delete('recovery')); });
    throw e;
  }
}
async function dropMember(member, kind, dropped = false) {
  const device = await tx(async (s) => {
    if ((await req(s.state.get('member')))?.value.memberId !== member.memberId) return null;
    for (const x of await listSchedules(s)) await req(s.state.delete(keyOf(x)));
    for (const k of ['member', 'members', 'bind', ...PER_GROUP]) await req(s.state.delete(k));
    if (dropped) await req(s.state.put({ key: 'dropped', value: true }));
    const d = (await req(s.state.get('device')))?.value;
    if (d) { await retire(s, d); await req(s.state.delete('device')); }
    await note(s, kind);
    return d ?? null;
  });
  if (device) await (await subscription())?.unsubscribe().catch(() => {});
}
const requireMember = async () => { const { member } = await snapshot(); if (!member) throw new NotifyError('先に通知を設定するか、別の端末と連携してください。'); return member; };
export const parseCode = (text) => { const n = toHalf(text).replace(/[\s-]/g, ''); return /^\d{8}$/.test(n) ? n : null; };
/** 今の連携を抜けると、管理する端末がなくなる場合は止める。 */
async function mayMove(old) {
  if (old?.role !== 'manager') return;
  const list = await refreshMembers(true).then(() => snapshot()).then((x) => x.members);
  if (list.length > 1 && list.filter((m) => m.role === 'manager').length === 1) throw new NotifyError('この端末は、今の連携でただ1台の管理端末です。先に別の端末の管理を承認してください。');
}
/** 別の端末の連携に加わる。加わった直後は受信だけ。 */
export async function join(text) {
  const code = parseCode(text);
  if (!code) throw new NotifyError('番号は8桁の数字で入力してください。');
  const { member: old, device } = await snapshot();
  await mayMove(old);
  let made;
  try { made = await call('POST', '/members/accept', { body: { code, ...(device ? { device: proof(device) } : {}) } }); } catch (e) {
    if (e.code === 'LINK_CODE_INVALID') throw new NotifyError('番号が違うか、使用済み、または期限切れです。元の端末で新しい番号を出してください。', e);
    throw e;
  }
  await tx(async (s) => {
    for (const x of await listSchedules(s)) await req(s.state.delete(keyOf(x)));
    for (const k of ['members', 'dropped', ...PER_GROUP]) await req(s.state.delete(k));
    if (old) await req(s.outbox.add({ kind: 'leave', opId: crypto.randomUUID(), member: old, tries: 0, nextAt: 0 }));
    await saveMember(s, made);
    await note(s, '別の端末と連携');
  });
}
export async function leave() {
  const member = await requireMember();
  try { await asMember(member, 'DELETE', `/members/${member.memberId}?by=${member.memberId}`); } catch (e) {
    if (e.code === 'LAST_MANAGER') throw new NotifyError('この端末は、ただ1台の管理端末です。先に別の端末の管理を承認するか、ほかの端末を外してください。', e);
    if (e.code !== 'MEMBER_UNAUTHORIZED') throw e;
  }
  await dropMember(member, '連携から外れた');
}
export async function issueCode() { const m = await requireMember(); return asMember(m, 'POST', `/members/${m.memberId}/codes`, {}); }
export async function requestManagement() {
  const m = await requireMember(), { checkNumber } = await asMember(m, 'POST', `/members/${m.memberId}/management-request`, {});
  await tx((s) => req(s.state.put({ key: 'check', value: checkNumber })));
}
export const getCheckNumber = () => tx(async (s) => (await req(s.state.get('check')))?.value ?? '', 'readonly');
export async function setRole(target, role, checkNumber) {
  const m = await requireMember();
  try { await asMember(m, 'PUT', `/members/${target}/role`, { by: m.memberId, role, ...(checkNumber ? { checkNumber } : {}) }); } catch (e) {
    if (e.code === 'CHECK_NUMBER_MISMATCH') throw new NotifyError('番号が違います。申請は取り消されたので、相手の端末でもう一度申請してください。', e);
    if (e.code === 'LAST_MANAGER') throw new NotifyError('管理する端末が1台もなくなるため、変更できません。', e);
    throw e;
  } finally { await refreshMembers(true); }
}
export async function removeMember(target) { const m = await requireMember(); try { await asMember(m, 'DELETE', `/members/${target}?by=${m.memberId}`); } finally { await refreshMembers(true); } }
const secret43 = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const badRecovery = (e) => (e.code === 'RECOVERY_CODE_INVALID' ? new NotifyError('コードが違うか、作り直しや復旧で無効になったコードです。最後に控えたコードを確かめてください。', e) : e);
/** 復旧用コードを作る（作り直す）。サーバーに登録できてから見せる。応答が失われたら、次も同じコードを送る。 */
export async function makeRecovery() {
  const m = await requireMember();
  const code = await tx(async (s) => {
    const cur = (await req(s.state.get('recovery')))?.value, code = cur && !cur.at ? cur.code : newRecoveryCode();
    await req(s.state.put({ key: 'recovery', value: { code, at: null } }));
    return code;
  });
  const { recoveryCodeAt: at } = await asMember(m, 'PUT', `/members/${m.memberId}/recovery-code`, { code });
  await tx(async (s) => {
    if ((await req(s.state.get('recovery')))?.value.code !== code) return;
    await req(s.state.put({ key: 'recovery', value: { code, at } }));
    await req(s.state.put({ key: 'recoveryAt', value: at }));
    await note(s, '復旧用コードを作成');
  });
}
/** 控えた後は、端末にも残さない。 */
export const forgetRecovery = () => tx((s) => req(s.state.delete('recovery')));
const pendingRecovery = () => tx(async (s) => (await req(s.state.get('recovering')))?.value ?? null, 'readonly');
/** 復旧で止まるものの数。何も変えない。途中まで進んだ復旧の続きなら null。 */
export async function previewRecovery(text) {
  const code = parseRecovery(text);
  if (!code) throw new NotifyError('復旧用コードは20文字の英数字です。4文字ずつ区切って確かめてください。');
  if ((await pendingRecovery())?.code === code) return null;
  try { return await call('POST', '/members/recover/preview', { body: { code } }); } catch (e) { throw badRecovery(e); }
}
/**
 * 新しい資格と次のコードを、送る前に端末へ保存する。サーバーで成立したのに応答が届かなくても、
 * 同じ内容を送り直せば続きから終えられる。text を省くと、途中の復旧を続ける。
 */
export async function recover(text) {
  const { member: old, device } = await snapshot(), code = text === undefined ? null : parseRecovery(text);
  let r = await pendingRecovery();
  if (!r || (code && r.code !== code)) {
    if (!code) throw new NotifyError('復旧用コードを入力してください。');
    r = { code, memberId: crypto.randomUUID(), memberSecret: secret43(), newCode: newRecoveryCode() };
    await tx((s) => req(s.state.put({ key: 'recovering', value: r })));
  }
  let made;
  try { made = await call('POST', '/members/recover', { body: { ...r, ...(device ? { device: proof(device) } : {}) } }); } catch (e) {
    if (e.code === 'RECOVERY_CODE_INVALID') await tx((s) => req(s.state.delete('recovering')));
    throw badRecovery(e);
  }
  await tx(async (s) => {
    for (const x of await listSchedules(s)) await req(s.state.delete(keyOf(x)));
    for (const k of ['members', 'dropped', 'recovering', ...PER_GROUP]) await req(s.state.delete(k));
    if (old && old.memberId !== r.memberId) await req(s.outbox.add({ kind: 'leave', opId: crypto.randomUUID(), member: old, tries: 0, nextAt: 0 }));
    await saveMember(s, { ...r, role: made.role, groupId: made.groupId });
    await req(s.state.put({ key: 'recovery', value: { code: r.newCode, at: made.recoveryCodeAt } }));
    await req(s.state.put({ key: 'recoveryAt', value: made.recoveryCodeAt }));
    // 台帳が古いかもしれないので、本人が確かめるまで規則を送らない。
    await req(s.state.put({ key: 'hold', value: true }));
    await note(s, '通知の管理を復旧');
  });
}
/** 契約を確かめた後に登録し直す。復旧で連携が変わるので、番号も新しくなる。 */
export const resume = () => tx(async (s) => {
  const member = (await req(s.state.get('member'))).value;
  for (const x of await listSchedules(s)) await putSchedule(s, { ...renew(x), id: scheduleId(member, x) });
  await req(s.state.delete('hold'));
  await note(s, '契約を確かめて通知を再開');
});
/** 端末の契約だけを消すとき。規則を止めず、控えだけを外す。ほかの端末の通知は続く。 */
export const forgetSchedules = () => tx(async (s) => { for (const x of await listSchedules(s)) await req(s.state.delete(keyOf(x))); });
const renew = (x) => ({ ...x, revision: 1, sent: 0, base: null, nextAt: null, checkedAt: 0, tries: 0, retryAt: 0, error: '' });
let listedAt = 0;
/** 端末の一覧と自分の役割を確かめる。変わっていたら true。 */
export async function refreshMembers(force = false) {
  const { member, members } = await snapshot();
  if (!member || (!force && Date.now() - listedAt < 2_000)) return false;
  listedAt = Date.now();
  let list, recoveryCodeAt;
  try { ({ members: list, recoveryCodeAt } = await asMember(member, 'GET', `/members/${member.memberId}`)); } catch (e) { return e.code === 'MEMBER_UNAUTHORIZED'; }
  const me = list.find((m) => m.memberId === member.memberId), role = me?.role ?? member.role;
  // ほかの端末で作り直されたら、無効になったコードを見せ続けない。
  const renewed = await tx(async (s) => {
    const at = (await req(s.state.get('recoveryAt')))?.value ?? null, shown = (await req(s.state.get('recovery')))?.value;
    if (at === (recoveryCodeAt ?? null) || (await req(s.state.get('member')))?.value.memberId !== member.memberId) return false;
    await req(s.state.put({ key: 'recoveryAt', value: recoveryCodeAt ?? null }));
    if (shown?.at && shown.at !== recoveryCodeAt) await req(s.state.delete('recovery'));
    return true;
  });
  // 番号が違って申請が取り消されたら、古い番号を見せ続けない。
  if (me && !me.requested && await getCheckNumber()) { await tx((s) => req(s.state.delete('check'))); if (role === member.role) { await tx((s) => req(s.state.put({ key: 'members', value: list }))); return true; } }
  if (role === member.role && JSON.stringify(list) === JSON.stringify(members)) return renewed;
  await tx(async (s) => {
    const cur = (await req(s.state.get('member')))?.value;
    if (cur?.memberId !== member.memberId) return;
    await req(s.state.put({ key: 'members', value: list }));
    if (role === cur.role) return;
    await req(s.state.put({ key: 'member', value: { ...cur, role } }));
    for (const k of role === 'manager' ? ['check'] : ['check', 'recovery']) await req(s.state.delete(k));
    if (role === 'manager') for (const x of await listSchedules(s)) if (isPending(x)) await putSchedule(s, { ...x, retryAt: 0 });
    await note(s, role === 'manager' ? '通知の管理が承認された' : '通知の管理が解除された');
  });
  return true;
}
/** 検証用：同期（段階4）の代わりに、契約と規則の控えを別の端末へ写す。 */
export const exportSchedules = async () => { const { schedules } = await snapshot(); if (schedules.some(isPending)) throw new NotifyError('通知側に反映待ちの変更があります。反映されてから、もう一度お試しください。'); return schedules.map(({ id, contractId, kind, sent, def, mine }) => ({ id, contractId, kind, sent, def, mine: mine ?? def })); };
export const importSchedules = (list, contracts) => tx(async (s) => {
  if (!(await req(s.state.get('member')))) throw new NotifyError('先に、元の端末と連携してください。');
  for (const x of await listSchedules(s)) await req(s.state.delete(keyOf(x)));
  for (const x of list) await putSchedule(s, { id: x.id, contractId: x.contractId, kind: x.kind, revision: x.sent, sent: x.sent, def: x.def, base: x.def, mine: x.mine, openFrom: openFrom(contracts.find((c) => c.id === x.contractId) ?? {}, x.kind), nextAt: null, checkedAt: 0, tries: 0, retryAt: 0, error: '' });
  await note(s, '検証用の写しを取り込み');
});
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
  if ((await snapshot()).device && (!(await snapshot()).member || await tx((s) => req(s.state.get('bind')), 'readonly'))) await bind().catch(() => {});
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
  if (o.kind === 'leave') return call('DELETE', `/members/${o.member.memberId}?by=${o.member.memberId}`, { secret: o.member.memberSecret });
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
    const gone = error?.status === 404 && (error.code === 'REMINDER_NOT_FOUND' || error.code === 'DEVICE_NOT_FOUND') && (o.kind === 'cancel' || o.kind === 'disable') || (o.kind === 'leave' && error?.code === 'MEMBER_UNAUTHORIZED') || (o.kind === 'disable' && error?.code === 'DEVICE_UNAUTHORIZED');
    if (!error || gone) {
      if (o.kind === 'reserve' && r?.status === 'waiting') await req(s.reminders.put({ ...r, status: 'reserved', reservedAt: now() }));
      if (o.kind === 'subscription' && device?.deviceId === o.cred.deviceId) await req(s.state.put({ key: 'device', value: { ...device, endpoint: o.body.subscription.endpoint } }));
      await note(s, { reserve: '予約がサーバーに届いた', cancel: '取消がサーバーに届いた', subscription: '配信先を更新', disable: '端末登録を無効化', leave: '前の連携から外れた' }[o.kind], o.reminderId);
      return;
    }
    if (r && isLive(r)) await req(s.reminders.put({ ...r, status: 'failed', error: error.message }));
    // 登録が失効したときだけ設定を外す。古い登録への応答で、新しい登録は外さない。
    if ((error.status === 401 || error.code === 'DEVICE_NOT_FOUND') && o.cred && device?.deviceId === o.cred.deviceId) await req(s.state.delete('device'));
    await note(s, `送信できない：${error.message}`, o.reminderId);
  });
}
const NEVER = 8.64e15;
/** 送信中に内容が変わっても、送った版までしか「反映済み」にしない。 */
async function sendSchedule(x, member) {
  let answer, error, theirs;
  try {
    answer = await asMember(member, 'PUT', `/schedules/${x.id}`, { memberId: member.memberId, revision: x.revision, ...(x.sent ? { base: x.sent } : {}), ...x.def });
  } catch (e) { error = e; }
  // 別の端末が先に変えていた。最新を読み、自分の変更を重ねて送り直す。
  if (error?.code === 'STALE_REVISION') try { theirs = await readSchedule(x, member); } catch (e) { error = e; }
  if (error?.code === 'MEMBER_UNAUTHORIZED' || error?.code === 'MANAGER_REQUIRED') return;
  await tx(async (s) => {
    const cur = (await listSchedules(s)).find((y) => y.id === x.id), now_ = (await req(s.state.get('member')))?.value;
    if (!cur || now_?.memberId !== member.memberId) return;
    if (!error) {
      if (cur.gone && cur.revision === x.revision) await req(s.state.delete(keyOf(cur)));
      else await putSchedule(s, { ...cur, sent: x.revision, base: x.def, tries: 0, retryAt: 0, error: '', ...(cur.revision === x.revision ? { nextAt: answer.nextAt, checkedAt: Date.now() } : {}) });
      await note(s, '繰り返しの設定がサーバーに届いた', x.id);
    } else if (theirs) {
      const def = mergeDefinition(cur.base ?? theirs.definition, cur.def, theirs.definition), same = sameDefinition(def, theirs.definition);
      await putSchedule(s, { ...cur, def, base: theirs.definition, sent: theirs.revision, revision: same ? theirs.revision : Math.max(theirs.revision, cur.revision) + 1, ...(same ? { nextAt: theirs.nextAt, checkedAt: Date.now() } : {}), tries: 0, retryAt: 0, error: '' });
      await note(s, '別の端末の変更と合わせた', x.id);
    }
    // サーバーから消えていたら、最初から登録し直す。
    else if (error.code === 'SCHEDULE_NOT_FOUND' && x.sent) await putSchedule(s, renew(cur));
    else {
      const tries = cur.tries + 1, wait = error.retryAfter ? error.retryAfter * 1000 : Math.min(300_000, 5000 * 2 ** (tries - 1));
      await putSchedule(s, { ...cur, tries, error: error.message, retryAt: error.retryable ? Date.now() + wait : error.code === 'APP_NOT_FOUND' ? Date.now() + 3600e3 : NEVER });
    }
  });
}
/** 番号を変えた後の、古い規則を止める。新しい規則が届いた後にだけ送る。 */
async function sendRetired(member) {
  if ((await snapshot()).schedules.some(isPending)) return false;
  let done = false;
  for (const x of await tx(listRetired, 'readonly')) {
    if (x.retryAt > Date.now()) continue;
    let error;
    // 先に確かめる。もうない規則へ送ると、止まった規則を新しく作ってしまう。
    try { const cur = await readSchedule(x, member); if (cur.definition.status !== 'stopped') await asMember(member, 'PUT', `/schedules/${x.id}`, { memberId: member.memberId, revision: cur.revision + 1, base: cur.revision, ...cur.definition, status: 'stopped' }); } catch (e) { error = e; }
    const retry = error?.retryable || error?.code === 'STALE_REVISION';
    await tx((s) => (retry ? req(s.state.put({ key: `retire:${x.id}`, value: { ...x, tries: x.tries + 1, retryAt: Date.now() + Math.min(300_000, 5000 * 2 ** x.tries) } })) : req(s.state.delete(`retire:${x.id}`))));
    done = true;
  }
  return done;
}
const readSchedule = (x, member) => asMember(member, 'GET', `/schedules/${x.id}?memberId=${member.memberId}`);
/** 予定を過ぎた分だけ、次の予定を聞き直す。見られなくても通知には影響しない。 */
export async function refresh() {
  const { schedules, member, hold } = await snapshot();
  let changed = false;
  if (member?.role !== 'manager' || hold) return changed;
  for (const x of schedules) {
    const passed = !x.nextAt ? !x.checkedAt : Date.parse(x.nextAt) <= Date.now() + 300_000;
    if (isPending(x) || !passed || Date.now() - (x.checkedAt ?? 0) < 300_000) continue;
    let lost = false;
    const answer = await readSchedule(x, member).catch((e) => { lost = e.code === 'SCHEDULE_NOT_FOUND'; return null; });
    if (!answer && !lost) return changed;
    await tx(async (s) => {
      const cur = (await listSchedules(s)).find((y) => y.id === x.id);
      // 復旧などでサーバーから消えていたら、「反映済み」のままにせず登録し直す。
      if (lost) { if (cur) await putSchedule(s, renew(cur)); }
      else if (cur && !isPending(cur)) await putSchedule(s, { ...cur, nextAt: answer.nextAt, checkedAt: Date.now(), ...(answer.revision > cur.sent ? { revision: answer.revision, sent: answer.revision, def: answer.definition, base: answer.definition } : {}) });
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
        const { outbox, schedules, member, hold } = await snapshot(), o = outbox.find((x) => x.nextAt <= Date.now());
        if (!o) {
          // 承認されるまでと、復旧後に契約を確かめるまでは送らず、端末に残しておく。
          const x = member?.role === 'manager' && !hold && schedules.find((y) => isPending(y) && y.retryAt <= Date.now());
          if (!x) return (member?.role === 'manager' && !hold && await sendRetired(member)) || changed;
          await sendSchedule(x, member);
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
  const { outbox, schedules, member, hold } = await snapshot(), retired = member?.role === 'manager' && !hold ? await tx(listRetired, 'readonly') : [];
  const at = Math.min(...outbox.map((o) => o.nextAt), ...(member?.role === 'manager' && !hold ? schedules : []).filter(isPending).map((x) => x.retryAt), ...retired.map((x) => x.retryAt));
  return at < NEVER ? at : null;
}
export const retryNow = () => tx(async (s) => { for (const x of await listSchedules(s)) if (isPending(x)) await putSchedule(s, { ...x, retryAt: 0 }); for (const o of await req(s.outbox.getAll())) await req(s.outbox.put({ ...o, nextAt: 0 })); });
