import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { canonical, choose, lookalikes, mergeContract, pack, resolve, sha256, sharedFingerprint, stableId, unpack } from '../prototype/merge.js';

const id = randomUUID(), base = { id, name: '保険', direction: 'pay', amount: '3000', cycle: 'month', deadline: '2027-02-16', endDate: '2027-03-31', payFirst: '2027-01-10', payMonthEnd: false, payShift: 'none', payPeriods: [], notifyTime: '09:00', noticeDeadline: true, memo: '', createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' };
let n = 0;
const op = (contract, ...parents) => ({ opId: randomUUID(), contractId: id, parents: parents.map((p) => p.opId), at: new Date(1.8e12 + ++n * 1000).toISOString(), kind: '編集', contract: { ...contract, updatedAt: new Date(1.8e12 + n * 1000).toISOString() } });
const shuffles = (list) => Array.from({ length: 12 }, () => [...list].sort(() => Math.random() - 0.5));
const merge = (a, b) => mergeContract(base, { ...base, ...a }, { ...base, ...b });

test('検査値は標準のSHA-256と一致する', () => {
  for (const s of ['', 'abc', 'あ'.repeat(50), ...Array.from({ length: 140 }, (_, i) => 'x'.repeat(i))]) assert.equal(sha256(s), createHash('sha256').update(s).digest('hex'));
});
test('番号は決まった形で、入力が同じなら同じ', () => {
  assert.match(stableId('a', 'b'), /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(stableId('a', 'b'), stableId('a', 'b'));
  assert.notEqual(stableId('a', 'b'), stableId('ab', ''));
});
test('G06 独立した項目は質問せず両方残す', () => {
  const r = merge({ memo: '窓口が変更' }, { amount: '3500' });
  assert.deepEqual([r.conflicts, r.contract.memo, r.contract.amount], [[], '窓口が変更', '3500']);
  assert.deepEqual(merge({ amount: '3500' }, { amount: '3500' }).conflicts, []);
  assert.deepEqual(merge({ amount: '3500' }, { payFirst: '2027-01-20' }).conflicts, []);
});
test('G07 食い違いと、混ぜると意味が変わる組は本人が選ぶ', () => {
  assert.deepEqual(merge({ amount: '3500' }, { amount: '4000' }).conflicts, ['amount']);
  assert.deepEqual(merge({ amount: '3500' }, { cycle: 'year' }).conflicts.sort(), ['amount', 'cycle']);
  assert.deepEqual(merge({ endDate: '2028-03-31' }, { done: { deadline: '2027-02-16' } }).conflicts.sort(), ['doneDeadline', 'endDate']);
  const r = mergeContract(base, { ...base, amount: '3500', memo: 'A' }, { ...base, amount: '4000', name: 'B' }, 'b');
  assert.deepEqual([r.contract.amount, r.contract.memo, r.contract.name], ['4000', 'A', 'B']);
});
test('X03 済みは月ごとに合わせ、取消も残す', () => {
  const pay = (b0, a, b) => mergeContract({ ...base, done: { pay: b0 } }, { ...base, done: { pay: a } }, { ...base, done: { pay: b } }).contract.done.pay ?? [];
  assert.deepEqual(pay([], ['2027-01'], ['2027-02']), ['2027-01', '2027-02']);
  assert.deepEqual(pay(['2027-01'], [], ['2027-01', '2027-02']), ['2027-02']);
});
test('届く順番が違っても、どの端末でも同じ結果になる', () => {
  const root = op(base), a = op({ ...base, memo: 'A' }, root), b = op({ ...base, amount: '3500' }, root), c = op({ ...base, name: '新名称' }, root), d = op({ ...a.contract, notifyTime: '10:00' }, a);
  const out = shuffles([root, a, b, c, d]).map((l) => { const r = resolve(l); assert.equal(r.heads.length, 1); return canonical([r.heads, r.made]); });
  assert.equal(new Set(out).size, 1);
  const r = resolve([root, a, b, c, d]).heads[0].contract;
  assert.deepEqual([r.memo, r.amount, r.name, r.notifyTime], ['A', '3500', '新名称', '10:00']);
});
test('自動で合わせた変更をもう一度受け取っても増えない', () => {
  const root = op(base), a = op({ ...base, memo: 'A' }, root), b = op({ ...base, amount: '3500' }, root), r = resolve([root, a, b]);
  assert.equal(r.made.length, 1);
  const again = resolve([root, a, b, ...r.made]);
  assert.deepEqual([again.made.length, again.heads[0].opId], [0, r.made[0].opId]);
});
test('G04 元の版が届くまで使わない', () => {
  const root = op(base), a = op({ ...base, memo: 'A' }, root), b = op({ ...a.contract, memo: 'B' }, a);
  const r = resolve([root, b]);
  assert.deepEqual([r.heads[0].opId, r.waiting], [root.opId, [b.opId]]);
  assert.equal(resolve([b, a, root]).heads[0].opId, b.opId);
});
test('食い違いは両方の版を残し、選んだ後は1つになる', () => {
  const root = op(base), a = op({ ...base, amount: '3500', memo: 'A' }, root), b = op({ ...base, amount: '4000', name: 'B' }, root), r = resolve([root, a, b]);
  assert.deepEqual([r.heads.length, r.conflicts, r.made.length], [2, ['amount'], 0]);
  const picked = choose([root, a, b], b.opId);
  assert.deepEqual([picked.amount, picked.memo, picked.name], ['4000', 'A', 'B']);
  assert.equal(resolve([root, a, b, op(picked, a, b)]).heads.length, 1);
});
test('両端末が別々に選んだら、もう一度確認する', () => {
  const root = op(base), a = op({ ...base, amount: '3500' }, root), b = op({ ...base, amount: '4000' }, root), all = [root, a, b];
  const r = resolve([...all, op(choose(all, a.opId), a, b), op(choose(all, b.opId), a, b)]);
  assert.deepEqual([r.heads.length, r.conflicts], [2, ['amount']]);
});
test('G03 同じ名前は候補に出すだけ', () => {
  const x = { ...base, id: randomUUID(), name: ' 保 険 ' };
  assert.equal(lookalikes([base], [x]).length, 1);
  assert.equal(lookalikes([base], [base]).length, 0);
  assert.equal(lookalikes([base], [{ ...x, name: '火災保険' }]).length, 0);
});
test('壊れた内容、知らない形式は受け付けない', () => {
  const o = op(base), text = pack(o);
  assert.deepEqual(unpack(text).contract, o.contract);
  for (const t of ['', '{', text.slice(0, -5), text.replace('3000', '3001'), text.replace('"v":1', '"v":2'), 'null']) assert.equal(unpack(t), null);
});
test('照合番号は端末だけの値と順番に左右されない', () => {
  const x = { ...base, id: randomUUID() };
  assert.equal(sharedFingerprint([{ ...base, rev: 1 }, x]), sharedFingerprint([x, { ...base, rev: 9 }]));
  assert.notEqual(sharedFingerprint([base]), sharedFingerprint([{ ...base, amount: '1' }]));
});
