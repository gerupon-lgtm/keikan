import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRecovery, newRecoveryCode, parseRecovery } from '../prototype/recovery.js';

test('復旧用コードは20文字で、毎回違う', () => {
  const codes = Array.from({ length: 200 }, newRecoveryCode);
  for (const c of codes) assert.match(c, /^[0-9A-HJKMNP-TV-Z]{20}$/);
  assert.equal(new Set(codes).size, codes.length);
  // 32種類の文字をどれも使う。
  assert.equal(new Set(codes.join('')).size, 32);
});
test('4文字ずつ区切って表示し、そのまま読み戻せる', () => {
  assert.equal(formatRecovery('0123456789ABCDEFGHJK'), '0123-4567-89AB-CDEF-GHJK');
  for (let i = 0; i < 50; i++) { const c = newRecoveryCode(); assert.equal(parseRecovery(formatRecovery(c)), c); }
});
test('書き写しで起きやすい違いを直して読む', () => {
  for (const t of ['0123-4567-89ab-cdef-ghjk', ' 0123 4567 89AB CDEF GHJK\n', '０１２３ー４５６７−８９ＡＢ－ＣＤＥＦ　ＧＨＪＫ', 'O123-4567-89AB-CDEF-GHJK', 'oI23-4567-89AB-CDEF-GHJK', '0l23-4567-89AB-CDEF-GHJK']) assert.equal(parseRecovery(t), '0123456789ABCDEFGHJK', t);
});
test('長さや文字が違うものは受け付けない', () => {
  for (const t of ['', '12345678', '0123-4567-89AB-CDEF-GHJ', '0123-4567-89AB-CDEF-GHJKM', 'U123-4567-89AB-CDEF-GHJK', '0123-4567-89AB-CDEF-GHJあ', null]) assert.equal(parseRecovery(t), null, String(t));
});
