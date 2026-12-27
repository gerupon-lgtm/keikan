// 端末内データベース。契約と変更記録は必ず同じ処理で確定する。
import { VERSION } from './version.js?v=trial-0.6.1';
import { canonical, choose, pack, resolve, shared, stableId } from './merge.js?v=trial-0.6.1';
export const DB_NAME = 'keikan-trial';
export const DB_VERSION = 2;
let opening;

export function openDb() {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = (e) => {
      const d = r.result;
      if (e.oldVersion < 2) {
        // 同期用。変更の記録、読んだファイル、同期の状態。始めるまで空のまま。
        d.createObjectStore('ops', { keyPath: 'opId' }).createIndex('contractId', 'contractId');
        d.createObjectStore('files', { keyPath: 'id' });
        d.createObjectStore('sync', { keyPath: 'key' });
      }
      if (e.oldVersion >= 1) return;
      d.createObjectStore('contracts', { keyPath: 'id' });
      d.createObjectStore('operations', { keyPath: 'opId' }).createIndex('at', 'at');
      d.createObjectStore('meta', { keyPath: 'key' });
      d.createObjectStore('boots', { keyPath: 'n', autoIncrement: true });
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); opening = undefined; };
      resolve(r.result);
    };
    r.onerror = () => { opening = undefined; reject(r.error); };
    r.onblocked = () => reject(new Error('別のタブが古い版を開いています。ほかのタブを閉じてください。'));
  });
  return opening;
}
const req = (r) => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
async function tx(stores, mode, work) {
  const d = await openDb();
  const t = d.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
  const done = new Promise((ok, ng) => {
    t.oncomplete = ok;
    t.onabort = () => ng(t.error ?? new Error('保存を中止しました。'));
    t.onerror = () => {};
  });
  done.catch(() => {});
  let out;
  try { out = await work(t); } catch (e) { try { t.abort(); } catch { /* 終了済み */ } throw e; }
  await done;
  return out;
}

/** 内容の照合用の短い値。契約の順番には左右されない。 */
export function fingerprint(list) {
  const s = JSON.stringify([...list].sort((a, b) => (a.id < b.id ? -1 : 1)).map((c) => Object.keys(c).sort().map((k) => [k, c[k]])));
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761); b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  return (a >>> 0).toString(16).padStart(8, '0');
}
export const listContracts = () => tx(['contracts'], 'readonly', (t) => req(t.objectStore('contracts').getAll()));
export const getContract = (id) => tx(['contracts'], 'readonly', (t) => req(t.objectStore('contracts').get(id)));

export class StaleError extends Error {}

/**
 * 契約を1件保存する。同じ opId の再実行は1回分として扱う。
 * baseRev が保存済みの版と違うときは上書きしない。同期中は、編集を始めた版 baseOp から分けて残し、合わせる。
 */
export const saveContract = (input, { opId, baseRev = 0, baseOp = null, failForTest = false }) => write(input.id, opId, (cur) => {
  const kind = cur ? '編集' : '登録';
  if ((cur?.rev ?? 0) === baseRev) return { input, kind };
  if (baseOp) return { input, kind, baseOp };
  throw new StaleError('別の画面で変更されています。');
}, failForTest);
/** 編集を始めるときの版。同期していなければ null。 */
export const currentOp = (id) => tx(['sync'], 'readonly', async (t) => (await req(t.objectStore('sync').get(`view:${id}`)))?.value.opId ?? null);
/** 最新の内容に、済みや保留だけを重ねる。ほかの画面の変更を消さない。 */
export const updateContract = (id, change, { opId, kind }) => write(id, opId, (cur) => {
  if (!cur) throw new Error('この契約は見つかりませんでした。');
  return { input: change(cur), kind };
});
const ALL = ['contracts', 'operations', 'meta', 'ops', 'files', 'sync'];
const syncValue = async (t, key) => (await req(t.objectStore('sync').get(key)))?.value;
const putSync = (t, key, value) => req(t.objectStore('sync').put({ key, value }));
const saveLedger = async (t, at) => req(t.objectStore('meta').put({ key: 'ledger', fingerprint: fingerprint(await req(t.objectStore('contracts').getAll())), savedAt: at }));
/** 変更の記録から、その契約の今の内容を決めて保存する。食い違う間は、見えている版を変えない。 */
async function settle(t, id, log = true) {
  const ops = t.objectStore('ops'), cs = t.objectStore('contracts'), list = await req(ops.index('contractId').getAll(id)), r = resolve(list);
  for (const o of r.made) await req(ops.put({ ...o, state: 'new' }));
  const cur = await req(cs.get(id)), view = await syncValue(t, `view:${id}`);
  let head = r.heads[0];
  if (r.heads.length > 1 && view) {
    const all = new Map([...list, ...r.made].map((o) => [o.opId, o])), from = (o) => o.opId === view.opId || o.parents.some((p) => from(all.get(p)));
    head = r.heads.find(from) ?? head;
  }
  if (!head) return cur;
  await putSync(t, `view:${id}`, { opId: head.opId, heads: r.heads.map((h) => h.opId), conflicts: r.conflicts });
  if (cur && view?.opId === head.opId) return cur;
  const next = { ...head.contract, rev: (cur?.rev ?? 0) + 1 };
  await req(cs.put(next));
  await putSync(t, 'mark', ((await syncValue(t, 'mark')) ?? 0) + 1);
  if (log) await req(t.objectStore('operations').put({ opId: `in-${head.opId}`, at: new Date().toISOString(), kind: head.kind === '自動で統合' ? '自動で統合' : '同期で反映', contractId: id, rev: next.rev, appVersion: VERSION }));
  return next;
}
/** 複数の契約を1つの処理で追加する。途中で失敗したら、1件も追加しない。 */
export const addContracts = (list, { failForTest = false } = {}) => tx(ALL, 'readwrite', async (t) => {
  const cs = t.objectStore('contracts'), os = t.objectStore('operations'), at = new Date().toISOString(), on = await syncValue(t, 'on');
  let n = 0;
  for (const { input, opId } of list) {
    if (await req(os.get(opId))) continue;
    const c = { ...input, createdAt: at, updatedAt: at };
    if (on) {
      await req(t.objectStore('ops').add({ opId, contractId: c.id, parents: [], at, kind: 'ファイルから登録', contract: c, state: 'new' }));
      await settle(t, c.id, false);
    } else await req(cs.add({ ...c, rev: 1 }));
    await req(os.add({ opId, at, kind: 'ファイルから登録', contractId: input.id, rev: 1, appVersion: VERSION }));
    n += 1;
  }
  if (failForTest) throw new Error('試験用に保存を失敗させました。');
  await req(t.objectStore('meta').put({ key: 'ledger', fingerprint: fingerprint(await req(cs.getAll())), savedAt: at }));
  return n;
});
function write(id, opId, decide, failForTest = false) {
  return tx(ALL, 'readwrite', async (t) => {
    const cs = t.objectStore('contracts'), os = t.objectStore('operations');
    const cur = await req(cs.get(id));
    if (await req(os.get(opId))) return cur;
    const { input, kind, baseOp } = decide(cur);
    const at = new Date().toISOString();
    const base = baseOp ? (await req(t.objectStore('ops').get(baseOp))).contract : cur;
    let next = { ...base, ...input, rev: (cur?.rev ?? 0) + 1, createdAt: base?.createdAt ?? at, updatedAt: at };
    if (await syncValue(t, 'on')) {
      const from = baseOp ?? (await syncValue(t, `view:${id}`))?.opId;
      await req(t.objectStore('ops').add({ opId, contractId: id, parents: from ? [from] : [], at, kind, contract: shared(next), state: 'new' }));
      next = { ...await settle(t, id, false) };
    } else await req(cs.put(next));
    await req(os.add({ opId, at, kind, contractId: next.id, rev: next.rev, appVersion: VERSION }));
    if (failForTest) throw new Error('試験用に保存を失敗させました。');
    await req(t.objectStore('meta').put({ key: 'ledger', fingerprint: fingerprint(await req(cs.getAll())), savedAt: at }));
    return next;
  });
}
export function recordBoot(info) {
  return tx(['contracts', 'meta', 'boots'], 'readwrite', async (t) => {
    const list = await req(t.objectStore('contracts').getAll());
    const saved = await req(t.objectStore('meta').get('ledger'));
    const boot = { ...info, at: new Date().toISOString(), count: list.length, fingerprint: fingerprint(list),
      match: saved ? saved.fingerprint === fingerprint(list) : null };
    const bs = t.objectStore('boots');
    boot.n = await req(bs.add(boot));
    if (boot.n > 50) await req(bs.delete(IDBKeyRange.upperBound(boot.n - 50)));
    return boot;
  });
}
export function snapshot() {
  return tx(['contracts', 'operations', 'meta', 'boots'], 'readonly', async (t) => {
    const [contracts, operations, ledger, boots, checks] = await Promise.all([
      req(t.objectStore('contracts').getAll()), req(t.objectStore('operations').index('at').getAll()),
      req(t.objectStore('meta').get('ledger')), req(t.objectStore('boots').getAll()), req(t.objectStore('meta').get('checks'))]);
    return { contracts, operations, ledger, boots, checks: checks?.value ?? {}, fingerprint: fingerprint(contracts) };
  });
}
export const setCheck = (id, value) => tx(['meta'], 'readwrite', async (t) => {
  const m = t.objectStore('meta'), cur = (await req(m.get('checks'))) ?? { key: 'checks', value: {} };
  cur.value[id] = value;
  await req(m.put(cur));
});
/** 検証用の写しを取り込む。空の端末にだけ使う。 */
export const importContracts = (list) => tx(['contracts', 'operations', 'meta'], 'readwrite', async (t) => {
  const at = new Date().toISOString();
  for (const c of list) {
    await req(t.objectStore('contracts').add(c));
    await req(t.objectStore('operations').add({ opId: crypto.randomUUID(), at, kind: '写し', contractId: c.id, rev: c.rev, appVersion: VERSION }));
  }
  await req(t.objectStore('meta').put({ key: 'ledger', fingerprint: fingerprint(await req(t.objectStore('contracts').getAll())), savedAt: at }));
});
/** 試験データだけを空にする。起動の記録と確認結果は残す。同期も外れ、Drive側の内容は消えない。 */
export const clearContracts = () => tx(ALL, 'readwrite', async (t) => {
  for (const s of ['ops', 'files', 'sync']) await req(t.objectStore(s).clear());
  await req(t.objectStore('contracts').clear());
  await req(t.objectStore('operations').clear());
  await req(t.objectStore('meta').delete('ledger'));
});

// ---- 同期 ----
export const syncState = () => tx(['ops', 'files', 'sync'], 'readonly', async (t) => {
  const [rows, ops, files] = await Promise.all(['sync', 'ops', 'files'].map((s) => req(t.objectStore(s).getAll()))), v = Object.fromEntries(rows.filter((r) => !r.key.startsWith('view:')).map((r) => [r.key, r.value]));
  const known = new Set(ops.map((o) => o.opId)), views = rows.filter((r) => r.key.startsWith('view:'));
  return { on: v.on === true, paused: v.paused === true, account: v.account ?? null, pageToken: v.pageToken ?? null, lastAt: v.lastAt ?? null, every: v.every ?? 1, mark: v.mark ?? 0, ops,
    waiting: ops.filter((o) => o.parents.some((p) => !known.has(p))).length, bad: files.filter((f) => f.status === 'bad').length,
    conflicts: views.filter((r) => r.value.conflicts.length).map((r) => ({ id: r.key.slice(5), fields: r.value.conflicts, heads: r.value.heads.map((h) => ops.find((o) => o.opId === h)) })) };
});
export const setSync = (values) => tx(['sync'], 'readwrite', async (t) => { for (const [k, v] of Object.entries(values)) await putSync(t, k, v); });
export const resetSync = () => tx(['ops', 'files', 'sync'], 'readwrite', async (t) => { for (const s of ['ops', 'files', 'sync']) await req(t.objectStore(s).clear()); });
export const seenFiles = () => tx(['files'], 'readonly', async (t) => new Set(await req(t.objectStore('files').getAllKeys())));
/** 読んだファイルと変更を、1つの処理で保存する。同じ変更が2つ届いても1回分にする。 */
export const absorb = (list) => tx(ALL, 'readwrite', async (t) => {
  const ops = t.objectStore('ops'), touched = new Set();
  for (const { fileId, status, op } of list) {
    let state = status;
    if (op) {
      const cur = await req(ops.get(op.opId));
      if (cur && pack(cur) !== pack(op)) state = 'bad';
      else if (cur) { if (['new', 'lost'].includes(cur.state)) await req(ops.put({ ...cur, state: 'sent', fileId })); }
      else { await req(ops.add({ ...op, state: 'in', fileId })); touched.add(op.contractId); }
    }
    await req(t.objectStore('files').put({ id: fileId, status: state, opId: op?.opId ?? null }));
  }
  if (!touched.size || !(await syncValue(t, 'on'))) return;
  for (const id of touched) await settle(t, id);
  await saveLedger(t, new Date().toISOString());
});
const byContract = (ops) => Map.groupBy ? Map.groupBy(ops, (o) => o.contractId) : ops.reduce((m, o) => m.set(o.contractId, [...(m.get(o.contractId) ?? []), o]), new Map());
/** 始める前に読んだ、Drive側の契約。 */
export const arrived = () => tx(['ops'], 'readonly', async (t) => [...byContract(await req(t.objectStore('ops').getAll())).values()].map((l) => resolve(l).heads[0]?.contract).filter(Boolean));
/** 端末の契約を変更の記録に加え、Driveの内容と合わせる。始める前の内容は控えておく。 */
export const beginSync = (account) => tx(ALL, 'readwrite', async (t) => {
  const mine = await req(t.objectStore('contracts').getAll()), ops = t.objectStore('ops'), groups = byContract(await req(ops.getAll())), at = new Date().toISOString();
  await putSync(t, 'before', { at, contracts: mine }); await putSync(t, 'account', account); await putSync(t, 'on', true);
  for (const c of mine) {
    const body = shared(c), heads = groups.has(c.id) ? resolve(groups.get(c.id)).heads : [], known = heads.find((h) => canonical(h.contract) === canonical(body));
    if (known) { await putSync(t, `view:${c.id}`, { opId: known.opId, heads: [], conflicts: [] }); continue; }
    const opId = stableId('root', body);
    if (!(await req(ops.get(opId)))) await req(ops.add({ opId, contractId: c.id, parents: [], at: c.updatedAt ?? at, kind: '同期の開始', contract: body, state: 'new' }));
    await putSync(t, `view:${c.id}`, { opId, heads: [], conflicts: [] });
  }
  for (const id of new Set([...groups.keys(), ...mine.map((c) => c.id)])) await settle(t, id);
  await saveLedger(t, at);
});
export const giveFileIds = (pairs) => tx(['ops'], 'readwrite', async (t) => { const s = t.objectStore('ops'); for (const [opId, fileId] of pairs) { const o = await req(s.get(opId)); if (o && !o.fileId) await req(s.put({ ...o, fileId })); } });
/** Driveから消えた変更に印を付ける。端末の中身は変えない。 */
export const markLost = (gone) => tx(['ops'], 'readwrite', async (t) => { const s = t.objectStore('ops'); for (const o of await req(s.getAll())) if (['sent', 'in'].includes(o.state) && gone(o.fileId)) await req(s.put({ ...o, state: 'lost' })); });
/** 消えた変更を、端末の控えからもう一度送る。 */
export const refill = () => tx(['ops'], 'readwrite', async (t) => { const s = t.objectStore('ops'); for (const o of await req(s.getAll())) if (o.state === 'lost') await req(s.put({ ...o, state: 'new', fileId: null })); });
export const markSent = (opId, fileId, state) => tx(['ops', 'files'], 'readwrite', async (t) => {
  const s = t.objectStore('ops'), o = await req(s.get(opId));
  if (o) await req(s.put({ ...o, state, fileId }));
  await req(t.objectStore('files').put({ id: fileId, status: state === 'held' ? 'bad' : 'ok', opId }));
});
/** 食い違いを本人が決める。画面に出した版から動いていたら、決めずに見せ直す。 */
export const decideConflict = (id, pick, heads, { opId }) => tx(ALL, 'readwrite', async (t) => {
  const view = await syncValue(t, `view:${id}`), list = await req(t.objectStore('ops').index('contractId').getAll(id));
  if (canonical(view?.heads) !== canonical(heads) || !heads.includes(pick)) throw new StaleError('新しい変更が届きました。もう一度確かめてください。');
  const at = new Date().toISOString();
  await req(t.objectStore('ops').add({ opId, contractId: id, parents: heads, at, kind: '本人が選択', contract: { ...choose(list, pick), updatedAt: at }, state: 'new' }));
  const next = await settle(t, id, false);
  await req(t.objectStore('operations').add({ opId, at, kind: '食い違いを選択', contractId: id, rev: next.rev, appVersion: VERSION }));
  await saveLedger(t, at);
  return next;
});
