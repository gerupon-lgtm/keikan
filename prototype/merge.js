// 契約の変更を合わせる計算。画面や保存に依存しない。
// 変更は「どの版から変えたか（parents）」と、変えた後の契約全体を持つ。

const K = Uint32Array.from('428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5 d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da 983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967 27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070 19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3 748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2'.split(' ').map((x) => parseInt(x, 16)));
/** SHA-256。保存の途中で待てないため、同期的に計算する。 */
export function sha256(text) {
  const src = new TextEncoder().encode(text), n = src.length, b = new Uint8Array(((n + 72) >> 6) << 6), v = new DataView(b.buffer), w = new Uint32Array(64);
  const h = Uint32Array.of(0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19), r = (x, k) => (x >>> k) | (x << (32 - k));
  b.set(src); b[n] = 0x80; v.setUint32(b.length - 8, Math.floor(n / 0x20000000)); v.setUint32(b.length - 4, n << 3);
  for (let p = 0; p < b.length; p += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(p + i * 4);
    for (let i = 16; i < 64; i++) w[i] = w[i - 16] + (r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10));
    let [A, B, C, D, E, F, G, H] = h;
    for (let i = 0; i < 64; i++) {
      const t = (H + (r(E, 6) ^ r(E, 11) ^ r(E, 25)) + ((E & F) ^ (~E & G)) + K[i] + w[i]) | 0, u = ((r(A, 2) ^ r(A, 13) ^ r(A, 22)) + ((A & B) ^ (A & C) ^ (B & C))) | 0;
      H = G; G = F; F = E; E = (D + t) | 0; D = C; C = B; B = A; A = (t + u) | 0;
    }
    [A, B, C, D, E, F, G, H].forEach((x, i) => { h[i] += x; });
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}
const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => [k, sort(v[k])])) : v);
export const canonical = (v) => JSON.stringify(sort(v));
const same = (a, b) => canonical(a ?? null) === canonical(b ?? null);
/** 無作為な番号と同じ形で、同じ入力からは必ず同じ番号を作る。 */
export function stableId(...parts) {
  const h = sha256(canonical(parts));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 端末の中だけの値を除いた、ほかの端末と共有する内容。 */
export const shared = (c) => { const { rev, ...rest } = c; return rest; };
export const sharedFingerprint = (list) => sha256(canonical(list.map(shared).sort((a, b) => (a.id < b.id ? -1 : 1)))).slice(0, 8);

export const LABEL = { name: '契約名', direction: '支払・受取', amount: '金額', cycle: '周期', payFirst: '最初の支払・受取日', payMonthEnd: '月末払い', payShift: '休日の扱い', payPeriods: '支払・受取日の通知', deadline: '申込期限', endDate: '契約終了日', doneDeadline: '申込期限の済み', notifyTime: '通知時刻', noticeDeadline: '申込期限の通知', memo: '備考' };
/** 片方ずつ混ぜると意味が変わる組。組の中を両方が変えて、結果が違えば本人が選ぶ。 */
const GROUPS = [['name'], ['direction', 'amount', 'cycle'], ['cycle', 'payFirst', 'payMonthEnd', 'payShift'], ['payPeriods'], ['deadline', 'endDate', 'doneDeadline'], ['notifyTime'], ['noticeDeadline'], ['memo']];
const get = (c, k) => (k === 'doneDeadline' ? c?.done?.deadline || null : c?.[k] ?? null);
const later = (a, b) => ((a ?? '') > (b ?? '') ? a : b) ?? '';

/**
 * 元の内容 base から別々に変えた a と b を合わせる。
 * 済みにした月は月ごとに合わせる。食い違う組は prefer の側を仮に入れ、conflicts に項目名を返す。
 */
export function mergeContract(base, a, b, prefer = 'a') {
  const out = { ...(prefer === 'a' ? b : a), ...(prefer === 'a' ? a : b) }, conflicts = new Set(), win = prefer === 'a' ? a : b;
  const from = new Map();
  for (const g of GROUPS) {
    const ca = g.some((k) => !same(get(a, k), get(base, k))), cb = g.some((k) => !same(get(b, k), get(base, k)));
    if (ca && cb) { const diff = g.filter((k) => !same(get(a, k), get(b, k))); diff.forEach((k) => conflicts.add(k)); }
    for (const k of g) if (!same(get(a, k), get(b, k))) { if (ca && cb) from.set(k, win); else if (!from.has(k)) from.set(k, ca ? a : b); }
  }
  for (const [k, side] of from) if (k !== 'doneDeadline') out[k] = side[k];
  const was = new Set(base?.done?.pay ?? []), pa = new Set(a.done?.pay ?? []), pb = new Set(b.done?.pay ?? []);
  const pay = [...new Set([...was, ...pa, ...pb])].filter((m) => (was.has(m) ? pa.has(m) && pb.has(m) : true)).sort();
  const deadline = get(from.get('doneDeadline') ?? a, 'doneDeadline');
  if (a.done || b.done) out.done = { ...(deadline ? { deadline } : {}), ...(pay.length ? { pay } : {}) };
  if (a.hold || b.hold) out.hold = Object.fromEntries(['deadline', 'pay'].map((k) => {
    const [x, y, z] = [a, b, base].map((c) => c?.hold?.[k] ?? '');
    return [k, x === y ? x : x === z ? y : y === z ? x : later(x, y)];
  }).filter(([, v]) => v));
  out.createdAt = [a.createdAt, b.createdAt].filter(Boolean).sort()[0];
  out.updatedAt = later(a.updatedAt, b.updatedAt);
  return { contract: out, conflicts: [...conflicts] };
}

const ancestors = (ops, id) => { const seen = new Set(), todo = [id]; while (todo.length) { const x = todo.pop(); if (seen.has(x)) continue; seen.add(x); todo.push(...ops.get(x).parents); } return seen; };
/** 最後に共有していた版。枝分かれが重なると複数になる。 */
function bases(ops, a, b) {
  const x = ancestors(ops, a), common = [...ancestors(ops, b)].filter((id) => x.has(id));
  return common.filter((id) => !common.some((o) => o !== id && ancestors(ops, o).has(id))).sort();
}
function join(ops, x, y, prefer) {
  const list = bases(ops, x.opId, y.opId).map((id) => ops.get(id).contract), all = (list.length ? list : [null]).map((base) => mergeContract(base, x.contract, y.contract, prefer));
  const conflicts = new Set(all.flatMap((r) => r.conflicts));
  // 元の版の選び方で結果が変わるなら、自動では決めない。
  if (all.some((r) => !same(r.contract, all[0].contract))) for (const k of Object.keys(LABEL)) if (!same(get(x.contract, k), get(y.contract, k))) conflicts.add(k);
  return { contract: all[0].contract, conflicts: [...conflicts] };
}
/**
 * 1つの契約の変更をすべて受け取り、今の版を決める。
 * made: 自動で合わせた変更。どの端末で計算しても、番号も中身も同じになる。
 * waiting: 元の版がまだ届いていない変更。届くまで使わない。
 */
export function resolve(list) {
  const all = new Map(list.map((o) => [o.opId, o])), ops = new Map(), made = [];
  for (let grew = true; grew;) { grew = false; for (const o of all.values()) if (!ops.has(o.opId) && o.parents.every((p) => ops.has(p))) { ops.set(o.opId, o); grew = true; } }
  const waiting = list.filter((o) => !ops.has(o.opId)).map((o) => o.opId);
  for (;;) {
    const used = new Set([...ops.values()].flatMap((o) => o.parents)), heads = [...ops.values()].filter((o) => !used.has(o.opId)).sort((a, b) => (a.opId < b.opId ? -1 : 1));
    if (heads.length < 2) return { heads, made, waiting, conflicts: [] };
    let hit = null; const conflicts = new Set();
    for (let i = 0; i < heads.length && !hit; i++) for (let j = i + 1; j < heads.length && !hit; j++) {
      const r = join(ops, heads[i], heads[j], 'a');
      if (r.conflicts.length) r.conflicts.forEach((k) => conflicts.add(k)); else hit = [heads[i], heads[j], r.contract];
    }
    if (!hit) return { heads, made, waiting, conflicts: [...conflicts] };
    const [x, y, contract] = hit, parents = [x.opId, y.opId];
    const op = { opId: stableId('merge', parents), contractId: x.contractId, parents, at: later(x.at, y.at), kind: '自動で統合', contract };
    ops.set(op.opId, op); made.push(op);
  }
}
/** 本人が選んだ版を使い、食い違わない変更は残す。 */
export function choose(list, pick) {
  const { heads, made } = resolve(list), ops = new Map([...list, ...made].map((o) => [o.opId, o]));
  return heads.filter((h) => h.opId !== pick).reduce((acc, h) => ({ ...join(ops, { opId: pick, contract: acc.contract }, h, 'a') }), { contract: ops.get(pick).contract }).contract;
}

const plain = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s【】\[\]（）()・\-ー]/g, '');
/** 番号は違うが同じ契約かもしれない組。勝手にはまとめない。 */
export function lookalikes(mine, theirs) {
  const ids = new Set(theirs.map((c) => c.id)), out = [];
  for (const a of mine) if (!ids.has(a.id)) for (const b of theirs) if (plain(a.name) && plain(a.name) === plain(b.name)) out.push([a, b]);
  return out;
}

/** Driveに置く1つの変更。中身の検査値を付け、壊れた内容を取り込まない。 */
export const pack = ({ opId, contractId, parents, at, kind, contract }) => { const body = { v: 1, opId, contractId, parents, at, kind, contract }; return canonical({ ...body, sum: sha256(canonical(body)) }); };
export function unpack(text) {
  try {
    const { sum, ...body } = JSON.parse(text), id = (x) => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
    if (body.v !== 1 || sum !== sha256(canonical(body)) || !id(body.opId) || !id(body.contractId) || !Array.isArray(body.parents) || !body.parents.every(id) || body.contract?.id !== body.contractId || typeof body.contract.name !== 'string') return null;
    return body;
  } catch { return null; }
}
