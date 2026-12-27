// 端末内データベース。契約と変更記録は必ず同じ処理で確定する。
import { VERSION } from './version.js?v=trial-0.3.1';
export const DB_NAME = 'keikan-trial';
export const DB_VERSION = 1;
let opening;

export function openDb() {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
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
 * baseRev が保存済みの版と違うときは上書きしない。
 */
export const saveContract = (input, { opId, baseRev = 0, failForTest = false }) => write(input.id, opId, (cur) => {
  if ((cur?.rev ?? 0) !== baseRev) throw new StaleError('別の画面で変更されています。');
  return { input, kind: cur ? '編集' : '登録' };
}, failForTest);
/** 最新の内容に、済みや保留だけを重ねる。ほかの画面の変更を消さない。 */
export const updateContract = (id, change, { opId, kind }) => write(id, opId, (cur) => {
  if (!cur) throw new Error('この契約は見つかりませんでした。');
  return { input: change(cur), kind };
});
/** 複数の契約を1つの処理で追加する。途中で失敗したら、1件も追加しない。 */
export const addContracts = (list, { failForTest = false } = {}) => tx(['contracts', 'operations', 'meta'], 'readwrite', async (t) => {
  const cs = t.objectStore('contracts'), os = t.objectStore('operations'), at = new Date().toISOString();
  let n = 0;
  for (const { input, opId } of list) {
    if (await req(os.get(opId))) continue;
    await req(cs.add({ ...input, rev: 1, createdAt: at, updatedAt: at }));
    await req(os.add({ opId, at, kind: 'ファイルから登録', contractId: input.id, rev: 1, appVersion: VERSION }));
    n += 1;
  }
  if (failForTest) throw new Error('試験用に保存を失敗させました。');
  await req(t.objectStore('meta').put({ key: 'ledger', fingerprint: fingerprint(await req(cs.getAll())), savedAt: at }));
  return n;
});
function write(id, opId, decide, failForTest = false) {
  return tx(['contracts', 'operations', 'meta'], 'readwrite', async (t) => {
    const cs = t.objectStore('contracts'), os = t.objectStore('operations');
    const cur = await req(cs.get(id));
    if (await req(os.get(opId))) return cur;
    const { input, kind } = decide(cur);
    const at = new Date().toISOString();
    const next = { ...cur, ...input, rev: (cur?.rev ?? 0) + 1, createdAt: cur?.createdAt ?? at, updatedAt: at };
    await req(cs.put(next));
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
/** 試験データだけを空にする。起動の記録と確認結果は残す。 */
export const clearContracts = () => tx(['contracts', 'operations', 'meta'], 'readwrite', async (t) => {
  await req(t.objectStore('contracts').clear());
  await req(t.objectStore('operations').clear());
  await req(t.objectStore('meta').delete('ledger'));
});
