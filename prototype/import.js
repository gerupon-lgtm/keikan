// 表の1行を、契約1件に読み替える。画面や保存に依存しない。
import { formatDatePaste, formatTimePaste, parseAmount, parseDateField, parseTimeField } from './dates.js?v=trial-0.3.1';
import { SheetError } from './sheet.js?v=trial-0.3.1';
export const LIMIT = 500;
const plain = (s) => String(s ?? '').normalize('NFKC').replace(/\s/g, '').toLowerCase();
const pick = (...sets) => { const m = new Map(sets.flatMap(([v, ...names]) => names.map((n) => [plain(n), v]))); return (x) => m.get(plain(x)); };
const yes = pick([true, 'オン', 'はい', 'する', '○', '〇', 'on', 'yes', 'true', '1'], [false, 'オフ', 'いいえ', 'しない', '×', 'off', 'no', 'false', '0']);
/** 見出し、項目名、空欄のときの値、読み方。見出しの順番は問わない。 */
export const COLUMNS = [
  { head: '契約名', key: 'name' },
  { head: '支払・受取', key: 'direction', blank: 'pay', choice: pick(['pay', '支払う', '支払', '支払い', '払う'], ['receive', '受け取る', '受取', '受取り', '受け取り']), names: '「支払う」か「受け取る」' },
  { head: '金額（円）', key: 'amount', type: 'amount' },
  { head: '周期', key: 'cycle', blank: 'month', choice: pick(['month', '毎月', '月', '月額', '月払い'], ['year', '毎年', '年', '年額', '年払い']), names: '「毎月」か「毎年」' },
  { head: '最初の支払・受取日', key: 'payFirst', type: 'date' },
  { head: '月末にする', key: 'payMonthEnd', blank: false, choice: yes, names: '「はい」か「いいえ」' },
  { head: '土日・祝日のとき', key: 'payShift', blank: 'none', choice: pick(['none', 'そのまま'], ['before', '直前の平日', '直前の平日にする'], ['after', '直後の平日', '直後の平日にする']), names: '「そのまま」「直前の平日」「直後の平日」のどれか' },
  { head: '支払・受取日の通知', key: 'noticePay', blank: false, choice: yes, names: '「オン」か「オフ」' },
  { head: '申込期限', key: 'deadline', type: 'date' },
  { head: '申込期限の通知', key: 'noticeDeadline', blank: true, choice: yes, names: '「オン」か「オフ」' },
  { head: '契約終了日', key: 'endDate', type: 'date' },
  { head: '通知時刻', key: 'notifyTime', type: 'time', blank: '09:00' },
  { head: '備考', key: 'memo' },
];
const headKey = (s) => plain(s).replace(/[()（）・、]|円|\*|必須|任意/g, '');

function date(v, date1904) {
  if (typeof v !== 'number') return parseDateField(formatDatePaste(String(v).trim().replace(/[T\s]\d{1,2}:.*$/, '')));
  // 20270331 と数字だけで書いた場合と、Excelの日付（通し番号）を見分ける。
  if (v >= 19000101) return parseDateField(String(v));
  if (v < 61 || v > 402000) return { ok: false, error: '日付として読めません。2027/3/31 の形で書いてください。' };
  return { ok: true, value: new Date((Math.floor(v) + (date1904 ? 1462 : 0) - 25569) * 864e5).toISOString().slice(0, 10) };
}
function time(v) {
  if (typeof v !== 'number') return parseTimeField(formatTimePaste(String(v).trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1')));
  if (v > 0 && v < 1 || v === 0) { const m = Math.round(v * 1440) % 1440; return { ok: true, value: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }; }
  return parseTimeField(String(v).padStart(4, '0'));
}
/**
 * 表を契約の候補に読み替える。書き間違いのある行は、理由を付けて追加の対象から外す。
 * 既にある契約と同じ名前の行は、最初は選ばない。同じファイルを2回読んでも増やさないため。
 */
export function readContracts({ rows, date1904 }, { existing = [], newId }) {
  const at = rows.slice(0, 20).findIndex((r) => r.some((c) => headKey(c) === '契約名'));
  if (at < 0) throw new SheetError('「契約名」の見出しが見つかりません。ひな形の「契約」の表に書いて、読み込んでください。');
  const heads = rows[at].map(headKey), cols = COLUMNS.map((c) => ({ ...c, at: heads.indexOf(headKey(c.head)) }));
  const body = rows.slice(at + 1).map((r, i) => ({ r, line: at + 2 + i })).filter(({ r }) => cols.some((c) => c.at >= 0 && String(r[c.at] ?? '').trim() !== ''));
  if (!body.length) throw new SheetError('契約が1件も書かれていません。見出しの下の行に書いて、保存してから選んでください。');
  if (body.length > LIMIT) throw new SheetError(`一度に追加できるのは${LIMIT}件までです。ファイルを分けてください（${body.length}件あります）。`);
  const names = new Set(existing.map((c) => plain(c.name))), seen = new Set();
  const items = body.map(({ r, line }) => {
    const out = { id: newId() }, errors = [];
    for (const c of cols) {
      const raw = c.at < 0 ? '' : r[c.at] ?? '', v = typeof raw === 'string' ? raw.trim() : raw;
      if (v === '') { out[c.key] = c.blank ?? ''; continue; }
      if (typeof v === 'string' && /^#(REF|VALUE|NAME|DIV|N\/A|NUM|NULL)/.test(v)) { errors.push(`${c.head}：Excelの計算がエラーになっています。`); continue; }
      if (c.choice) { out[c.key] = c.choice(v); if (out[c.key] === undefined) errors.push(`${c.head}：「${String(v).slice(0, 20)}」は使えません。${c.names}を書いてください。`); continue; }
      const p = c.type === 'date' ? date(v, date1904) : c.type === 'time' ? time(v) : c.type === 'amount' ? parseAmount(String(v).replace(/^[¥￥]/, '')) : { ok: true, value: String(v) };
      if (p.ok) out[c.key] = p.value; else errors.push(`${c.head}：${p.error}`);
    }
    if (!out.name) errors.unshift('契約名：書かれていません。');
    if (out.name.length > 200) errors.push('契約名：200文字までにしてください。');
    if (out.memo?.length > 2000) errors.push('備考：2000文字までにしてください。');
    if (out.noticePay && !out.payFirst && !errors.some((e) => e.startsWith('最初の'))) errors.push('支払・受取日の通知：オンにするには、最初の支払・受取日が必要です。');
    const key = plain(out.name), same = names.has(key), again = !same && seen.has(key);
    seen.add(key);
    return { line, contract: out, errors, same, again, on: !errors.length && !same, opId: newId() };
  });
  return { items, unknown: rows[at].filter((h, i) => String(h).trim() && !cols.some((c) => c.at === i)).map(String), missing: cols.filter((c) => c.at < 0).map((c) => c.head) };
}
