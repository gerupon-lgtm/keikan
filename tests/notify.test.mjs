import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as config from '../prototype/config.js';

const self = {};
vm.runInNewContext(readFileSync(new URL('../prototype/push-display.js', import.meta.url), 'utf8'), { self });
const P = self.KeikanPush, id = '0997f1d8-90b4-4b18-8b7d-b9bb07925564';
const good = { version: 2, appId: 'keikan-trial', type: 'reminder_due', reminderId: id, notificationKey: 'review_due', routeKey: 'review', groupId: '0123456789abcdef' };
const parse = (v) => P.parse(JSON.stringify(v));

test('画面側と受信側の約束ごとが一致する', () => {
  for (const k of ['APP_ID', 'NOTIFICATION_KEY', 'ROUTE_KEY']) assert.equal(P[k], config[k]);
});
test('決めた形の通知だけを受け付ける', () => {
  assert.equal(parse(good).reminderId, id);
  for (const x of [{ appId: 'atoqueue' }, { version: 1 }, { title: '文面' }, { url: 'https://example.com' }, { reminderId: 'x' }, { groupId: 'x' }, { routeKey: '//evil' }]) assert.equal(parse({ ...good, ...x }), null, JSON.stringify(x));
  for (const s of ['', '{', 'null', '[]', '1']) assert.equal(P.parse(s), null);
});
test('消音の案内は、取消済みと確認できたときだけ', () => {
  const body = (known, name) => { const { options: o } = P.display(good, known, name); return [o.body, o.silent === true]; };
  assert.deepEqual(body(null), ['確認したい契約があります。', false]);
  assert.deepEqual(body({ status: 'waiting' }), ['確認したい契約があります。', false]);
  assert.deepEqual(body({ status: 'reserved' }, '保険'), ['「保険」を確認してください。', false]);
  assert.deepEqual(body({ status: 'cancelled' }, '保険'), ['この通知の対象は現在ありません。', true]);
});
test('タップ先は決めた画面だけ', () => {
  assert.equal(P.target({ reminderId: id }), `#/notified/${id}`);
  for (const d of [null, {}, { reminderId: '../x' }, { url: 'https://example.com' }]) assert.equal(P.target(d), '#/notify');
});
test('同じ時刻の通知は件数でまとめ、まとめて開ける', () => {
  const show = (same) => P.display(good, { status: 'open' }, '保険', same).options;
  assert.equal(show(1).body, '「保険」を確認してください。');
  assert.equal(show(2).body, '確認したい契約が2件あります。');
  assert.equal(show(2).tag, show(1).tag);
  assert.equal(P.target(show(1).data), `#/notified/${id}`);
  assert.equal(P.target(show(2).data), '#/notified/0123456789abcdef');
  assert.equal(P.target({ reminderId: id, groupId: '../x' }), `#/notified/${id}`);
});
