// 復旧用コード。端末の中で作り、サーバーは照合値だけを持つ。
// 読み間違えやすい I・L・O・U を使わない32種類の文字で20文字（100ビットの乱数）。
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const newRecoveryCode = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => LETTERS[b & 31]).join('');
export const formatRecovery = (code) => code.match(/.{4}/g).join('-');
export function parseRecovery(text) {
  const s = String(text ?? '').normalize('NFKC').toUpperCase().replace(/[\s\-‐-―−ーｰ]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return /^[0-9A-HJKMNP-TV-Z]{20}$/.test(s) ? s : null;
}
