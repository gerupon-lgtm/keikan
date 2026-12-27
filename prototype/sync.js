// 端末とDriveの間で、契約の変更を持ち寄る。先に端末へ保存し、Driveの失敗で契約の操作を止めない。
import * as db from './db.js?v=trial-0.6.1';
import * as drive from './drive.js?v=trial-0.6.1';
import { lookalikes, pack, unpack } from './merge.js?v=trial-0.6.1';
const NAME = /^op-[0-9a-f-]{36}\.json$/;
const failed = { tries: 0, at: 0, kind: '', message: '' };
let running, expired = () => {};
/** 許可の期限が来たときに呼ぶ。 */
export const onExpire = (f) => { expired = f; };

const note = (e) => {
  const kind = e?.status === 401 ? 'reconnect' : e?.reason === 'storageQuotaExceeded' ? 'full' : e?.reason === 'account' ? 'account' : e instanceof drive.DriveError && (e.status === 0 || e.wait) ? 'later' : 'error';
  failed.tries += 1;
  Object.assign(failed, { kind, message: e?.message ?? String(e), at: Date.now() + Math.max(e?.wait ?? 0, Math.min(300_000, 5000 * 2 ** (failed.tries - 1))) });
};
const clear = () => Object.assign(failed, { tries: 0, at: 0, kind: '', message: '' });

/** 画面に出す状態。端末への保存とDriveへの反映は、別々に数える。 */
export async function status() {
  const s = await db.syncState(), pending = s.ops.filter((o) => o.state === 'new').length;
  const kind = !s.on ? 'off' : s.paused ? 'paused' : failed.kind === 'account' ? 'account' : !drive.connected() ? 'reconnect' : failed.kind || (running ? 'running' : pending ? 'pending' : 'synced');
  return { kind, pending, message: failed.message, lastAt: s.lastAt, every: s.every, conflicts: s.conflicts, waiting: s.waiting, bad: s.bad, removed: s.ops.filter((o) => o.state === 'lost').length, held: s.ops.filter((o) => o.state === 'held').length, ready: drive.ready() };
}

/** 届いたファイルを取り込む。取り込み終えてから、読み取り位置を進める。 */
async function take(files) {
  const seen = await db.seenFiles(), todo = files.filter((f) => !seen.has(f.id));
  for (let i = 0; i < todo.length; i += 6) {
    const got = await Promise.all(todo.slice(i, i + 6).map(async (f) => {
      if (!NAME.test(f.name)) return { fileId: f.id, status: 'skip' };
      try { const op = unpack(await drive.read(f.id)); return op && f.name === `op-${op.opId}.json` ? { fileId: f.id, status: 'ok', op } : { fileId: f.id, status: 'bad' }; }
      catch (e) { if (e.status === 404) return { fileId: f.id, status: 'gone' }; throw e; }
    }));
    await db.absorb(got);
  }
  return todo.length;
}
async function pull() {
  let at = (await db.syncState()).pageToken, n = 0;
  if (!at) {
    // 一覧を読む間の変更を落とさないよう、先に開始位置を控える。
    const start = await drive.startToken();
    const all = new Set();
    for (let page; ;) { const r = await drive.list(page); (r.files ?? []).forEach((f) => all.add(f.id)); n += await take(r.files ?? []); page = r.nextPageToken; if (!page) break; }
    await db.markLost((id) => !all.has(id));
    await db.setSync({ pageToken: at = start });
  }
  for (;;) {
    let r;
    try { r = await drive.changes(at); } catch (e) {
      // 位置が古くて使えないときは、一覧から照合し直す。
      if ([400, 404, 410].includes(e.status)) { await db.setSync({ pageToken: null }); return n + await pull(); }
      throw e;
    }
    const list = r.changes ?? [];
    n += await take(list.filter((c) => !c.removed && c.file).map((c) => c.file));
    // Drive側で消えても、端末の契約は消さない。戻すかどうかは本人が選ぶ。
    const gone = new Set(list.filter((c) => c.removed).map((c) => c.fileId));
    if (gone.size) await db.markLost((id) => gone.has(id));
    at = r.nextPageToken ?? r.newStartPageToken;
    await db.setSync({ pageToken: at });
    if (!r.nextPageToken) return n;
  }
}
async function push() {
  for (;;) {
    const todo = (await db.syncState()).ops.filter((o) => o.state === 'new').sort((a, b) => (a.at < b.at ? -1 : 1)).slice(0, 50);
    if (!todo.length) return;
    // 送る前に番号を端末へ控える。応答がなくても、次は同じ番号で送る。
    const bare = todo.filter((o) => !o.fileId);
    if (bare.length) { const ids = await drive.newIds(bare.length); bare.forEach((o, i) => { o.fileId = ids[i]; }); await db.giveFileIds(bare.map((o) => [o.opId, o.fileId])); }
    for (const o of todo) {
      const text = pack(o);
      let state = 'sent';
      try { await drive.create(o.fileId, `op-${o.opId}.json`, text); } catch (e) {
        if (e.status !== 409) throw e;
        if (await drive.read(o.fileId) !== text) state = 'held';
      }
      await db.markSent(o.opId, o.fileId, state);
    }
  }
}
/** 1回分の同期。画面が複数あっても、同時には動かさない。 */
export function sync(force = false) {
  running ??= (async () => {
    const s = await db.syncState();
    if (!s.on || s.paused || !drive.connected() || (!force && failed.at > Date.now())) return false;
    const work = async (lock) => {
      if (lock === null) return false;
      const before = (await db.syncState()).mark;
      try { await pull(); await push(); clear(); await db.setSync({ lastAt: new Date().toISOString() }); } catch (e) { note(e); }
      return (await db.syncState()).mark !== before;
    };
    return navigator.locks ? navigator.locks.request('keikan-trial-sync', { ifAvailable: true }, work) : work();
  })().finally(() => { running = undefined; });
  return running;
}
/** 次に試すまでの時間。 */
export const waitMs = (every) => Math.max(1000, failed.at > Date.now() ? failed.at - Date.now() : every * 60_000);

async function open() {
  await drive.authorize(() => expired());
  const id = await drive.account(), s = await db.syncState();
  if (s.account && s.account !== id) {
    drive.forget();
    const e = new drive.DriveError('前と違うGoogleアカウントです。契約は送っていません。前と同じアカウントを選んでください。', { reason: 'account' });
    note(e); throw e;
  }
  clear();
  return id;
}
/** 許可が切れた後の再接続。ボタン操作から呼ぶ。 */
export async function reconnect() { await open(); return sync(true); }
/**
 * 初めての同期。Driveの内容を読み、両方に契約があれば本人に確かめてから合わせる。
 * 途中で失敗しても、断っても、端末の契約は変わらない。
 */
export async function start(confirm) {
  await db.resetSync();
  const account = await open();
  try {
    await pull();
    const mine = await db.listContracts(), theirs = await db.arrived();
    if (mine.length && theirs.length && !(await confirm({ mine: mine.length, theirs: theirs.length, both: mine.filter((c) => theirs.some((t) => t.id === c.id)).length, pairs: lookalikes(mine, theirs) }))) { await db.resetSync(); drive.forget(); return false; }
    await db.beginSync(account);
  } catch (e) { await db.resetSync(); drive.forget(); throw e; }
  await sync(true);
  return true;
}
