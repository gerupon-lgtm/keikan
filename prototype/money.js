// 金額の集計。画面や保存に依存しない。支払・受取の日付は、通知と同じ計算を使う。
import { counted, payments } from './schedule.js?v=trial-0.3.1';
const index = (m) => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1;
const month = (i) => `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
export const addMonths = (m, n) => month(index(m) + n);
const jstMonth = (iso) => new Date(Date.parse(iso) + 9 * 36e5).toISOString().slice(0, 7);

/**
 * 1つの契約の、期間内の予定。from と to は「2027-01」の形で、両端を含む。
 * 休日で動かした後の日付の月に入れる。日付のない毎月の契約は、登録した月から毎月1回とする。
 */
export function occurrences(c, from, to, today) {
  const out = [], done = new Set(c.done?.pay ?? []);
  if (c.payFirst) {
    for (const p of payments(c)) {
      const m = p.date.slice(0, 7);
      if (p.key > addMonths(to, 1)) break;
      if (m < from || m > to) continue;
      const paid = done.has(p.key);
      // 通知がオンの日の分は、済みにするまで残す。オフの分は、日付を過ぎたら残りから外す。
      out.push({ month: m, date: p.date, paid, left: !paid && (counted(c, p.date) || p.date >= today) });
    }
  } else if (c.cycle !== 'year') {
    const start = c.createdAt ? jstMonth(c.createdAt) : today.slice(0, 7), last = c.endDate ? c.endDate.slice(0, 7) : to;
    for (let m = from > start ? from : start; m <= to && m <= last; m = addMonths(m, 1)) out.push({ month: m, date: null, paid: false, left: m >= today.slice(0, 7) });
  }
  return out;
}
/** 集計に入れられない契約。理由ごとに分けて、件数から開けるようにする。 */
export const leftOut = (contracts) => ({
  amount: contracts.filter((c) => c.amount === '' || c.amount == null),
  date: contracts.filter((c) => c.amount !== '' && c.amount != null && !c.payFirst && c.cycle === 'year'),
});
const zero = () => ({ total: 0, paid: 0, left: 0 });
/**
 * 期間ごとの合計。ranges は [{ key, from, to }]。
 * 支払と受取は混ぜずに持ち、差引は表示のときに引く。
 */
export function summarize(contracts, ranges, today) {
  const from = ranges[0].from, to = ranges.at(-1).to, out = ranges.map((r) => ({ ...r, pay: zero(), receive: zero(), rows: [] }));
  for (const c of contracts) {
    if (c.amount === '' || c.amount == null) continue;
    const amount = Number(c.amount), list = occurrences(c, from, to, today);
    for (const r of out) {
      const hit = list.filter((o) => o.month >= r.from && o.month <= r.to);
      if (!hit.length) continue;
      const paid = hit.filter((o) => o.paid).length, left = hit.filter((o) => o.left).length, sum = r[c.direction];
      sum.total += amount * hit.length; sum.paid += amount * paid; sum.left += amount * left;
      r.rows.push({ contract: c, count: hit.length, total: amount * hit.length, paid, left, dates: hit.map((o) => o.date) });
    }
  }
  const first = (x) => x.dates.find(Boolean) ?? '9';
  for (const r of out) r.rows.sort((a, b) => first(a).localeCompare(first(b)) || a.contract.name.localeCompare(b.contract.name, 'ja') || (a.contract.id < b.contract.id ? -1 : 1));
  return out;
}
export const monthRanges = (start) => Array.from({ length: 12 }, (_, i) => { const m = addMonths(start, i); return { key: m, from: m, to: m }; });
/** 1年の始まりの月 head から数えた年。2027年4月〜2028年3月は「2027年」とする。 */
export const yearOf = (m, head) => +addMonths(m, 1 - head).slice(0, 4);
export const yearRanges = (first, count, head) => Array.from({ length: count }, (_, i) => { const from = `${first + i}-${String(head).padStart(2, '0')}`; return { key: String(first + i), from, to: addMonths(from, 11) }; });
/** 今の契約を1か月・1年に直した目安。終わった契約は除く。実際の予定の合計とは別の値。 */
export function rate(contracts, today) {
  const out = { pay: 0, receive: 0 };
  for (const c of contracts) if (c.amount !== '' && c.amount != null && !(c.endDate && c.endDate < today)) out[c.direction] += Number(c.amount) * (c.cycle === 'year' ? 1 : 12);
  return out;
}
