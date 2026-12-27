import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COLUMNS, readContracts } from '../prototype/import.js';
import { readCsv, readTable } from '../prototype/sheet.js';

let n = 0;
const ctx = (existing = []) => ({ existing, newId: () => `id${++n}` });
const HEAD = COLUMNS.map((c) => c.head), csv = (...rows) => readCsv([HEAD.join(','), ...rows].join('\n'));
const buf = (f) => { const b = readFileSync(new URL(f, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

test('全部の項目を読む', () => {
  const { items: [x], unknown, missing } = readContracts(csv('保険,受け取る,"12,000",毎年,2027/1/31,はい,直後の平日,オン,2027-02-16,オフ,2027年3月31日,9:30,"改行と\n""引用"""'), ctx());
  assert.deepEqual([x.errors, unknown, missing, x.on], [[], [], [], true]);
  const { id, ...c } = x.contract;
  assert.deepEqual(c, { name: '保険', direction: 'receive', amount: '12000', cycle: 'year', payFirst: '2027-01-31', payMonthEnd: true, payShift: 'after', noticePay: true, deadline: '2027-02-16', noticeDeadline: false, endDate: '2027-03-31', notifyTime: '09:30', memo: '改行と\n"引用"' });
});
test('契約名だけでも読め、空欄は入力画面と同じ初期値になる', () => {
  const { id, ...c } = readContracts(csv('会計ソフト'), ctx()).items[0].contract;
  assert.deepEqual(c, { name: '会計ソフト', direction: 'pay', amount: '', cycle: 'month', payFirst: '', payMonthEnd: false, payShift: 'none', noticePay: false, deadline: '', noticeDeadline: true, endDate: '', notifyTime: '09:00', memo: '' });
});
test('列の順番が違っても、一部だけでも読める', () => {
  const r = readContracts(readCsv('メモ欄,金額,契約名\nx,３０００,A'), ctx());
  assert.deepEqual([r.items[0].contract.name, r.items[0].contract.amount, r.unknown], ['A', '3000', ['メモ欄']]);
  assert.ok(r.missing.includes('申込期限'));
});
test('書き間違いは行と項目を示し、追加の対象にしない', () => {
  const r = readContracts(csv('A,払わない,-5,毎週,2027/2/29,,,,,,,25:00', ',,3000', 'B,,,,,,,オン', 'C'), ctx()).items;
  assert.deepEqual(r.map((x) => [x.line, x.on, x.errors.length]), [[2, false, 5], [3, false, 1], [4, false, 1], [5, true, 0]]);
  assert.match(r[0].errors.join(), /2027年2月29日はありません/);
});
test('同じ名前は最初から選ばず、ファイルの中の重複は知らせるだけ', () => {
  const r = readContracts(csv('Ａ社 保守', 'B', 'B'), ctx([{ name: 'A社保守' }])).items;
  assert.deepEqual(r.map((x) => [x.same, x.again, x.on]), [[true, false, false], [false, false, true], [false, true, true]]);
});
test('見出しがない、空、多すぎる表は理由を示す', () => {
  assert.throws(() => readContracts(readCsv('a,b\n1,2'), ctx()), /見出しが見つかりません/);
  assert.throws(() => readContracts(csv(), ctx()), /1件も/);
  assert.throws(() => readContracts(csv(...Array(501).fill('A')), ctx()), /500件まで/);
});
test('Excelの数値の日付と時刻を読む', () => {
  const rows = (d, t) => [HEAD, HEAD.map((h) => (h === '契約名' ? 'A' : h === '申込期限' ? d : h === '通知時刻' ? t : ''))];
  const read = (d, t, date1904 = false) => { const x = readContracts({ rows: rows(d, t), date1904 }, ctx()).items[0]; return x.errors.length ? x.errors[0] : [x.contract.deadline, x.contract.notifyTime]; };
  assert.deepEqual(read(46477, 0.375), ['2027-03-31', '09:00']);
  assert.deepEqual(read(46477 - 1462, 0.99930555, true), ['2027-03-31', '23:59']);
  assert.deepEqual(read(20270331, 930), ['2027-03-31', '09:30']);
  assert.match(read(5, 0.5), /日付として読めません/);
});
test('CSVはShift_JISでも読める', async () => {
  const head = Uint8Array.from([0x8c, 0x5f, 0x96, 0xf1, 0x96, 0xbc, 0x0a, 0x95, 0xdb, 0x8c, 0xaf]);
  assert.deepEqual((await readTable('a.csv', head.buffer)).rows, [['契約名'], ['保険']]);
});
test('読めないファイルは理由を示す', async () => {
  const bytes = (...x) => Uint8Array.from(x).buffer;
  await assert.rejects(readTable('a.xlsx', bytes(0x50, 0x4b, 3, 4, 0)), /読み取れませんでした/);
  await assert.rejects(readTable('a.xls', bytes(0xd0, 0xcf, 0x11)), /古い形式/);
  await assert.rejects(readTable('a.pdf', bytes(0x25, 0x50)), /Excel（.xlsx）かCSV/);
});
test('配布するひな形は、見出しがそろい、空のままなら1件も読まない', async () => {
  const t = await readTable('a.xlsx', buf('../prototype/keikan-import.xlsx'));
  assert.deepEqual(t.rows[0], HEAD);
  assert.throws(() => readContracts(t, ctx()), /1件も/);
});
