import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import * as d from '../prototype/dates.js';
const typeAll = (fn, s) => [...s].reduce((v, c) => fn(v + c), '');

test('日付を8桁の数字だけで入力できる', () => {
  assert.equal(typeAll(d.formatDateTyping, '20280318'), '2028/03/18');
  assert.equal(d.formatDateTyping('20280'), '2028/0');
  assert.equal(typeAll(d.formatDateTyping, '2027/3/'), '2027/03/');
  assert.equal(typeAll(d.formatDateTyping, '２０２８０３１８'), '2028/03/18');
});
test('貼り付けは区切りの有無を受け付ける', () => {
  for (const s of ['2027/3/5', '2027-03-05', '2027年3月5日', '20270305', '２０２７／３／５']) assert.equal(d.formatDatePaste(s), '2027/03/05', s);
});
test('桁超過は切り捨てず、不正な日付は理由を返す', () => {
  assert.equal(d.formatDateTyping('202803189'), '2028/03/189');
  for (const s of ['2028/03/189', '2027/02/29', '2027/03/1', '2027/13/01', '2027']) { const r = d.parseDateField(s); assert.equal(r.ok, false, s); assert.ok(r.error); }
  assert.deepEqual(d.parseDateField('2028/02/29'), { ok: true, value: '2028-02-29' });
  assert.deepEqual(d.parseDateField(''), { ok: true, value: '' });
});
test('時刻', () => {
  assert.equal(typeAll(d.formatTimeTyping, '0930'), '09:30');
  assert.equal(d.formatTimePaste('9:30'), '09:30');
  assert.equal(d.parseTimeField('23:59').value, '23:59');
  for (const s of ['24:00', '09:60', '093', '09:300']) assert.equal(d.parseTimeField(s).ok, false, s);
});
test('今日の判定は日本時間の0時で変わる', () => {
  assert.equal(d.todayJst(new Date('2027-03-31T14:59:59Z')), '2027-03-31');
  assert.equal(d.todayJst(new Date('2027-03-31T15:00:00Z')), '2027-04-01');
});
test('金額は未入力と0を区別する', () => {
  assert.equal(d.parseAmount('').value, ''); assert.equal(d.parseAmount('0').value, '0');
  assert.equal(d.parseAmount('１２，０００円').value, '12000'); assert.equal(d.parseAmount('-5').ok, false);
  assert.equal(d.formatYen('1234567'), '1,234,567円'); assert.equal(d.formatYen(''), '金額未入力');
});
test('配布物の版がそろい、圏外用の一覧に漏れがない', () => {
  const dir = new URL('../prototype/', import.meta.url), found = new Set();
  const src = readdirSync(dir).filter((f) => /\.(js|html|css|webmanifest)$/.test(f));
  for (const f of src) for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/trial-\d+\.\d+\.\d+/g)) found.add(m[0]);
  assert.equal(found.size, 1, [...found].join());
  const sw = readFileSync(new URL('sw.js', dir), 'utf8');
  for (const f of src.filter((x) => !['index.html', 'sw.js'].includes(x))) assert.ok(sw.includes(`./${f}`), f);
  for (const m of sw.matchAll(/'\.\/(icons\/[^']+)'/g)) assert.ok(existsSync(new URL(m[1], dir)), m[1]);
});
