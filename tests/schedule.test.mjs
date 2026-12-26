import test from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../prototype/schedule.js';

const pay = (x = {}) => ({ id: 'a', name: '【架空】保険', direction: 'pay', amount: '10000', cycle: 'month', endDate: '', deadline: '', notifyTime: '09:00', memo: '秘密のメモ', payFirst: '2027-01-10', payMonthEnd: false, payShift: 'none', payPeriods: [{ from: '2027-01-01', to: null }], ...x });
const dates = (c, n) => { const out = []; for (const p of s.payments(c)) { out.push(p.date.slice(5)); if (out.length === n) break; } return out; };
const arrived = (c, today) => s.payState(c, today).arrived.map((p) => `${p.key}${p.done ? '済' : ''}`);

test('P19 31日・30日・月末は、毎月もとの指定から計算する', () => {
  assert.deepEqual(dates(pay({ payFirst: '2027-01-31' }), 3), ['01-31', '02-28', '03-31']);
  assert.deepEqual(dates(pay({ payFirst: '2027-01-30' }), 3), ['01-30', '02-28', '03-30']);
  assert.deepEqual(dates(pay({ payFirst: '2027-01-28', payMonthEnd: true }), 3), ['01-31', '02-28', '03-31']);
  assert.deepEqual(dates(pay({ payFirst: '2028-02-29', cycle: 'year' }), 5), ['02-29', '02-28', '02-28', '02-28', '02-29']);
});
test('P14 休日の移動は回ごとに行い、月の番号は変えない', () => {
  const c = pay({ payFirst: '2027-01-31', payShift: 'after' });
  const [first, second] = s.payments(c);
  assert.deepEqual([first, second], [{ key: '2027-01', date: '2027-02-01' }, { key: '2027-02', date: '2027-03-01' }]);
  assert.equal([...s.payments(pay({ payFirst: '2027-05-05', payShift: 'before', endDate: '2027-05-31' }))][0].date, '2027-04-30');
  assert.equal(s.holidayUnknown(c, '2028-01-04'), true);
  assert.equal(s.holidayUnknown(pay(), '2028-01-04'), false);
});
test('契約終了日より後の支払は作らない', () => {
  assert.deepEqual(dates(pay({ endDate: '2027-03-09' }), 9), ['01-10', '02-10']);
  assert.deepEqual(dates(pay({ endDate: '2027-03-10' }), 9), ['01-10', '02-10', '03-10']);
  assert.equal(s.definition(pay({ endDate: '2027-03-09' }), 'pay').rule.until, '2027-02');
  assert.equal(s.definition(pay({ endDate: '2026-12-31' }), 'pay'), null);
});
test('P20 未確認は月ごとに数え、残額と一致する', () => {
  assert.deepEqual(arrived(pay(), '2027-02-10'), ['2027-01', '2027-02']);
  const one = pay({ done: { pay: ['2027-01'] } });
  assert.deepEqual(arrived(one, '2027-02-10'), ['2027-01済', '2027-02']);
  assert.deepEqual(s.remaining(one, '2027-02-10'), { count: 1, amount: 10000 });
  assert.deepEqual(s.remaining(pay({ amount: '' }), '2027-02-10'), { count: 2, amount: null });
  assert.equal(s.payState(one, '2027-02-10').next.date, '2027-03-10');
});
test('P14 通知オフ中の支払日は数えず、オフ前の未確認は残す', () => {
  const off = s.switchPeriods([{ from: '2027-03-01', to: null }], false, '2027-03-15');
  assert.deepEqual(off, [{ from: '2027-03-01', to: '2027-03-15' }]);
  const on = s.switchPeriods(off, true, '2027-04-20');
  const c = pay({ payFirst: '2027-03-10', payPeriods: on });
  assert.deepEqual(arrived(c, '2027-05-10'), ['2027-03', '2027-05']);
  assert.deepEqual(arrived({ ...c, payPeriods: off }, '2027-05-10'), ['2027-03']);
  assert.equal(s.definition({ ...c, payPeriods: off }, 'pay').status, 'active');
});
test('同じ日の切り替えで期間が増えない', () => {
  const day = '2027-03-01';
  let p = s.switchPeriods([], true, day);
  assert.deepEqual(s.switchPeriods(p, true, day), p);
  p = s.switchPeriods(p, false, day);
  assert.deepEqual(p, []);
  assert.deepEqual(s.switchPeriods([{ from: '2027-01-01', to: day }], true, day), [{ from: '2027-01-01', to: null }]);
});
test('P15 通知側へ渡す規則に、契約の内容を入れない', () => {
  const c = pay({ deadline: '2027-02-16', done: { deadline: '2027-02-16', pay: ['2027-02', '2027-01'] } });
  assert.deepEqual(s.definition(c, 'deadline'), { status: 'active', notificationKey: 'review_due', routeKey: 'review', time: '09:00', rule: { type: 'once', date: '2027-02-16' }, leadDays: [7], repeatDays: 3, periods: [{ from: '2000-01-01', to: null }], resolved: ['once'], holdUntil: null });
  const p = s.definition(c, 'pay');
  assert.deepEqual(p.rule, { type: 'monthly', start: '2027-01', until: null, everyMonths: 1, day: 10, shift: 'none' });
  assert.deepEqual(p.resolved, ['2027-01', '2027-02']);
  assert.doesNotMatch(JSON.stringify([p, s.definition(c, 'deadline')]), /架空|10000|秘密|pay"/);
});
test('通知を使わない契約は預けない', () => {
  assert.equal(s.definition(pay({ payPeriods: [] }), 'pay'), null);
  assert.equal(s.definition(pay({ payFirst: '' }), 'pay'), null);
  assert.equal(s.definition(pay(), 'deadline'), null);
  assert.equal(s.definition(pay({ deadline: '2027-02-16', noticeDeadline: false }), 'deadline'), null);
  assert.equal(s.definition({ id: 'old', deadline: '2027-02-16' }, 'deadline').time, '09:00');
});
test('期限を新しい日に変えると、前の済みは引き継がない', () => {
  assert.deepEqual(s.definition(pay({ deadline: '2028-02-16', done: { deadline: '2027-02-16' } }), 'deadline').resolved, []);
});
test('届いた通知の対象が残っているかを端末内で判定できる', () => {
  const at = (x) => Date.parse(`2027-${x}+09:00`);
  assert.equal(s.openFrom(pay({ deadline: '2027-02-16' }), 'deadline'), at('02-09T09:00:00'));
  assert.equal(s.openFrom(pay({ deadline: '2027-02-16', done: { deadline: '2027-02-16' } }), 'deadline'), null);
  assert.equal(s.openFrom(pay({ done: { pay: ['2027-01'] } }), 'pay'), at('02-10T09:00:00'));
  assert.equal(s.openFrom(pay({ endDate: '2027-01-31', done: { pay: ['2027-01'] } }), 'pay'), null);
});
test('Q110・Q111 対応は12か月先までと、期限を過ぎたもの', () => {
  const today = '2027-02-10';
  const kinds = (c) => s.actions([c], today).map((x) => x.kind);
  assert.deepEqual(kinds(pay({ deadline: '2028-02-10', payPeriods: [] })), ['deadline']);
  assert.deepEqual(kinds(pay({ deadline: '2028-02-11', payPeriods: [] })), []);
  assert.deepEqual(kinds(pay({ deadline: '2020-01-01', payPeriods: [] })), ['deadline']);
  assert.deepEqual(kinds(pay({ deadline: '2027-02-16' })), ['pay', 'deadline']);
  assert.deepEqual(kinds(pay({ deadline: '2027-02-16', done: { deadline: '2027-02-16' }, payPeriods: [] })), []);
});
test('X03 2台の別々の変更を、両方残して合わせる', () => {
  const base = s.definition(pay({ done: { pay: ['2026-12'] } }), 'pay');
  const m = (mine, theirs) => s.mergeDefinition(base, { ...base, ...mine }, { ...base, ...theirs });
  assert.deepEqual(m({ resolved: ['2026-12', '2027-01'] }, { resolved: ['2026-12', '2027-02'] }).resolved, ['2026-12', '2027-01', '2027-02']);
  assert.deepEqual(m({ resolved: [] }, { resolved: ['2026-12', '2027-02'] }).resolved, ['2027-02']);
  const both = m({ time: '10:00' }, { repeatDays: 5 });
  assert.deepEqual([both.time, both.repeatDays], ['10:00', 5]);
  assert.equal(m({ time: '10:00' }, { time: '11:00' }).time, '10:00');
  assert.deepEqual(m({}, { rule: { ...base.rule, day: 11 } }).rule.day, 11);
});
test('並び順だけの違いは、同じ規則とみなす', () => {
  const d = s.definition(pay(), 'pay'), shuffled = Object.fromEntries(Object.entries({ ...d, rule: Object.fromEntries(Object.entries(d.rule).reverse()) }).reverse());
  assert.equal(s.sameDefinition(d, shuffled), true);
  assert.equal(s.sameDefinition(d, { ...shuffled, time: '10:00' }), false);
});
