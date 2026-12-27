import test from 'node:test';
import assert from 'node:assert/strict';
import { leftOut, monthRanges, occurrences, rate, summarize, yearOf, yearRanges } from '../prototype/money.js';

const TODAY = '2027-02-18', c = (x) => ({ id: x.name ?? 'x', name: 'x', direction: 'pay', amount: '1000', cycle: 'month', payFirst: '2027-02-05', endDate: '', payPeriods: [], createdAt: '2027-01-31T15:30:00.000Z', ...x });
const sum = (list, r = monthRanges('2027-02')) => summarize(list, r, TODAY);

test('画面案と同じ12か月の合計になる', () => {
  // 毎月5,000円＋単発の代わりに終了日付き3,000円＋年12,000円＋年24,000円＝99,000円
  const list = [c({ name: 'a', amount: '1500' }), c({ name: 'b', amount: '2500', payFirst: '2027-02-18' }), c({ name: 'c', payFirst: '2027-02-25' }), c({ name: 'd', amount: '3000', payFirst: '2027-03-10', endDate: '2027-03-31' }), c({ name: 'e', amount: '12000', cycle: 'year', payFirst: '2027-04-01' }), c({ name: 'f', amount: '24000', cycle: 'year', payFirst: '2026-09-01' })];
  const r = sum(list);
  assert.deepEqual(r.map((x) => x.pay.total), [5000, 8000, 17000, 5000, 5000, 5000, 5000, 29000, 5000, 5000, 5000, 5000]);
  assert.equal(r.reduce((a, x) => a + x.pay.total, 0), 99000);
});
test('済みと残りは、通知のオン・オフで分ける', () => {
  const on = [{ from: '2027-01-01', to: null }], one = (x) => sum([c(x)])[0].pay;
  assert.deepEqual(one({ payPeriods: on }), { total: 1000, paid: 0, left: 1000 });
  assert.deepEqual(one({ payPeriods: on, done: { pay: ['2027-02'] } }), { total: 1000, paid: 1000, left: 0 });
  assert.deepEqual(one({}), { total: 1000, paid: 0, left: 0 });
  assert.deepEqual(one({ payFirst: '2027-02-18' }), { total: 1000, paid: 0, left: 1000 });
  // 10日分が来た後にオフにしても、その分は残る。
  assert.equal(one({ payFirst: '2027-02-10', payPeriods: [{ from: '2027-02-01', to: '2027-02-15' }] }).left, 1000);
});
test('休日で翌月に動いた分は、動いた後の月に入れる', () => {
  // 2027年1月31日は日曜。直後の平日は2月1日。
  const o = occurrences(c({ payFirst: '2027-01-31', payMonthEnd: true, payShift: 'after' }), '2027-02', '2027-02', TODAY);
  assert.deepEqual(o.map((x) => x.date), ['2027-02-01']);
  assert.deepEqual(occurrences(c({ payFirst: '2027-05-01', payShift: 'before' }), '2027-04', '2027-04', TODAY).map((x) => x.date), ['2027-04-30']);
});
test('日付のない毎月の契約は登録した月から、毎年の契約は件数だけ示す', () => {
  assert.deepEqual(sum([c({ payFirst: '', endDate: '2027-04-10' })], monthRanges('2027-01')).map((x) => x.pay.total).slice(0, 6), [0, 1000, 1000, 1000, 0, 0]);
  const list = [c({ name: 'y', payFirst: '', cycle: 'year' }), c({ name: 'n', amount: '' }), c({ name: 'zero', amount: '0' })];
  const x = leftOut(list);
  assert.deepEqual([x.date.map((k) => k.name), x.amount.map((k) => k.name)], [['y'], ['n']]);
  assert.equal(sum(list)[0].rows.length, 1);
});
test('支払と受取を混ぜない', () => {
  const r = sum([c({ name: 'a' }), c({ name: 'b', direction: 'receive', amount: '10000' })])[0];
  assert.deepEqual([r.pay.total, r.receive.total], [1000, 10000]);
});
test('年の始まりを変えて集計する', () => {
  assert.deepEqual([yearOf('2027-03', 4), yearOf('2027-04', 4), yearOf('2027-01', 1), yearOf('2027-12', 1)], [2026, 2027, 2027, 2027]);
  assert.deepEqual(yearRanges(2027, 2, 4), [{ key: '2027', from: '2027-04', to: '2028-03' }, { key: '2028', from: '2028-04', to: '2029-03' }]);
  assert.deepEqual(sum([c({})], yearRanges(2026, 3, 1)).map((x) => x.pay.total), [0, 11000, 12000]);
});
test('月別の合計と年別の合計が一致する', () => {
  const list = [c({ name: 'a', amount: '333', payShift: 'after', payFirst: '2027-01-31' }), c({ name: 'b', cycle: 'year', payFirst: '2027-06-30', amount: '7777' }), c({ name: 'c', payFirst: '', amount: '55' })];
  assert.equal(sum(list, monthRanges('2027-04')).reduce((a, x) => a + x.pay.total, 0), sum(list, yearRanges(2027, 1, 4))[0].pay.total);
});
test('目安は終わった契約を除く', () => {
  assert.deepEqual(rate([c({}), c({ cycle: 'year', amount: '6000' }), c({ endDate: '2027-02-17' }), c({ direction: 'receive' })], TODAY), { pay: 18000, receive: 12000 });
});
