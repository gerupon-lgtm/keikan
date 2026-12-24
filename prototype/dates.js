// 日付と時刻の共通処理。画面や保存に依存しない。
const WEEK = '日月火水木金土';
export const toHalf = (s) => String(s ?? '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[／．－ー―−]/g, '/').replace(/：/g, ':');

/** 日本時間の今日（YYYY-MM-DD）。端末の時差に左右されない。 */
export const todayJst = (now = new Date()) => new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

export function isRealDate(y, m, d) {
  if (y < 1900 || y > 2999) return false;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const withWeekday = (iso) => `${iso.replaceAll('-', '/')}（${WEEK[new Date(iso + 'T00:00:00Z').getUTCDay()]}）`;
export const isoToField = (iso) => (iso ? iso.replaceAll('-', '/') : '');

/** 入力途中の整形。桁を超えても切り捨てない。 */
export function formatDateTyping(raw) {
  let s = toHalf(raw).replace(/[年月.\-]/g, '/').replace(/日/g, '').replace(/[^\d/]/g, '');
  const m = s.match(/^(\d{4})\/(\d)\/$/); // 2027/3/ と打ったときだけ0を補う
  if (m) s = `${m[1]}0${m[2]}/`;
  const tail = s.endsWith('/');
  const n = s.replace(/\D/g, '');
  let out = n.slice(0, 4);
  if (n.length > 4) out += '/' + n.slice(4, 6);
  if (n.length > 6) out += '/' + n.slice(6);
  if (tail && (n.length === 4 || n.length === 6)) out += '/';
  return out;
}
/** 貼り付けは 2027/3/5 のような1桁の月日も受け付ける。 */
export function formatDatePaste(raw) {
  const m = toHalf(raw).trim().match(/^(\d{4})[年/.\-](\d{1,2})[月/.\-](\d{1,2})日?$/);
  return m ? `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}` : formatDateTyping(raw);
}
export function parseDateField(text) {
  const s = String(text ?? '').trim();
  if (!s) return { ok: true, value: '' };
  const n = s.replace(/\D/g, '');
  if (n.length < 8) return { ok: false, error: '日付が途中です。年4桁・月2桁・日2桁で入力してください。' };
  if (n.length > 8) return { ok: false, error: '桁が多すぎます。年月日の8桁で入力してください。' };
  const [y, m, d] = [+n.slice(0, 4), +n.slice(4, 6), +n.slice(6)];
  if (!isRealDate(y, m, d)) return { ok: false, error: `${y}年${m}月${d}日はありません。日付を直してください。` };
  return { ok: true, value: `${n.slice(0, 4)}-${n.slice(4, 6)}-${n.slice(6)}` };
}
export function formatTimeTyping(raw) {
  let s = toHalf(raw).replace(/時/g, ':').replace(/[^\d:]/g, '');
  const m = s.match(/^(\d):$/);
  if (m) s = `0${m[1]}:`;
  const tail = s.endsWith(':');
  const n = s.replace(/\D/g, '');
  return n.length > 2 ? n.slice(0, 2) + ':' + n.slice(2) : n + (tail && n.length === 2 ? ':' : '');
}
export function formatTimePaste(raw) {
  const m = toHalf(raw).trim().match(/^(\d{1,2})[:時](\d{1,2})分?$/);
  return m ? `${m[1].padStart(2, '0')}:${m[2].padStart(2, '0')}` : formatTimeTyping(raw);
}
export function parseTimeField(text) {
  const s = String(text ?? '').trim();
  if (!s) return { ok: true, value: '' };
  const n = s.replace(/\D/g, '');
  if (n.length < 4) return { ok: false, error: '時刻が途中です。9時30分なら 0930 と入力してください。' };
  if (n.length > 4) return { ok: false, error: '桁が多すぎます。時と分の4桁で入力してください。' };
  if (+n.slice(0, 2) > 23 || +n.slice(2) > 59) return { ok: false, error: '時刻は 00:00 から 23:59 で入力してください。' };
  return { ok: true, value: `${n.slice(0, 2)}:${n.slice(2)}` };
}
export function parseAmount(text) {
  const s = toHalf(text).replace(/[,，、\s円]/g, '').replace(/。/g, '.');
  if (!s) return { ok: true, value: '' };
  if (!/^\d+$/.test(s)) return { ok: false, error: '金額は0以上の整数で入力してください。' };
  if (s.replace(/^0+/, '').length > 12) return { ok: false, error: '金額の桁が多すぎます。12桁までで入力してください。' };
  return { ok: true, value: s.replace(/^0+(?=\d)/, '') };
}
export const formatYen = (v) => (v === '' || v == null ? '金額未入力' : v.replace(/\B(?=(\d{3})+$)/g, ',') + '円');
