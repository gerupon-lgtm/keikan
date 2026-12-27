// 対応と通知の計算。画面や保存に依存しない。
// 通知サーバー（atoqueue の apps/api/src/schedules）と同じ決まりで計算する。
import { NOTIFICATION_KEY, ROUTE_KEY } from './config.js?v=trial-0.6.1';

// 内閣府「国民の祝日」公表分（2026-12-26 照合）。
export const HOLIDAYS_THROUGH = '2027-12-31';
const HOLIDAYS = new Set([
  '2026:01-01 01-12 02-11 02-23 03-20 04-29 05-03 05-04 05-05 05-06 07-20 08-11 09-21 09-22 09-23 10-12 11-03 11-23',
  '2027:01-01 01-11 02-11 02-23 03-21 03-22 04-29 05-03 05-04 05-05 07-19 08-11 09-20 09-23 10-11 11-03 11-23',
].flatMap((l) => { const [y, d] = l.split(':'); return d.split(' ').map((x) => `${y}-${x}`); }));
const DEADLINE = { leadDays: [7], repeatDays: 3 };
const PAY = { leadDays: [], repeatDays: 3 };
export const KINDS = ['deadline', 'pay'];

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const instant = (d, time) => Date.parse(`${d}T${time}:00+09:00`);
const monthIndex = (d) => +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1;
const monthAt = (i) => `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
const dayIn = (month, day) => { const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate(); return `${month}-${String(day === 'last' ? last : Math.min(day, last)).padStart(2, '0')}`; };
const isOff = (d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w === 0 || w === 6 || HOLIDAYS.has(d); };
function shift(d, how) { let x = d; while (how !== 'none' && isOff(x)) x = addDays(x, how === 'before' ? -1 : 1); return x; }
const inRange = (d) => d >= '2000' && d < '2200';
const time = (c) => c.notifyTime || '09:00';

/** 支払・受取の日付の規則。終了日は休日で動かす前の日付で比べる。 */
function rule(c) {
  if (!c.payFirst || !inRange(c.payFirst)) return null;
  const day = c.payMonthEnd ? 'last' : +c.payFirst.slice(8), everyMonths = c.cycle === 'year' ? 12 : 1, start = c.payFirst.slice(0, 7);
  let until = null;
  if (c.endDate) {
    const from = monthIndex(start);
    let i = from + Math.floor((monthIndex(c.endDate) - from) / everyMonths) * everyMonths;
    if (i >= from && dayIn(monthAt(i), day) > c.endDate) i -= everyMonths;
    if (i < from) return null;
    until = monthAt(Math.min(i, monthIndex('2199-12')));
  }
  return { type: 'monthly', start, until, everyMonths, day, shift: c.payShift || 'none' };
}
export function* payments(c) {
  const r = rule(c);
  if (!r) return;
  const until = monthIndex(r.until ?? '2199-12');
  for (let i = monthIndex(r.start); i <= until; i += r.everyMonths) yield { key: monthAt(i), date: shift(dayIn(monthAt(i), r.day), r.shift) };
}
export const holidayUnknown = (c, date) => (c.payShift || 'none') !== 'none' && date > HOLIDAYS_THROUGH;
export const counted = (c, date) => (c.payPeriods ?? []).some((p) => p.from <= date && (p.to === null || date < p.to));
const donePay = (c) => new Set(c.done?.pay ?? []);
export const deadlineDone = (c) => !!c.deadline && c.done?.deadline === c.deadline;
export const payOn = (c) => (c.payPeriods ?? []).at(-1)?.to === null;

/** 来た支払日と、次の予定。通知オフの間に来た日は数えない。 */
export function payState(c, today) {
  const done = donePay(c), arrived = [];
  let next = null;
  if ((c.payPeriods ?? []).length) for (const p of payments(c)) {
    if (p.date > today) { if (payOn(c)) next = p; break; }
    if (counted(c, p.date)) arrived.push({ ...p, done: done.has(p.key) });
  }
  return { arrived, next };
}
export function remaining(c, today) {
  const count = payState(c, today).arrived.filter((p) => !p.done).length;
  return { count, amount: c.amount ? count * Number(c.amount) : null };
}
/** 通知のオン・オフ。変えた日から適用し、同じ日のやり直しは残さない。 */
export function switchPeriods(periods, on, today) {
  const list = periods ?? [], last = list.at(-1);
  if ((last?.to === null) === on) return list;
  if (on) return last?.to === today ? [...list.slice(0, -1), { from: last.from, to: null }] : [...list, { from: today, to: null }];
  return last.from === today ? list.slice(0, -1) : [...list.slice(0, -1), { from: last.from, to: today }];
}

/** 通知サーバーに預ける規則。日付・時刻・済みの月だけで、契約の内容は入れない。 */
export function definition(c, kind) {
  const base = { status: 'active', notificationKey: NOTIFICATION_KEY, routeKey: ROUTE_KEY, time: time(c) };
  const holdUntil = c.hold?.[kind] || null;
  if (kind === 'deadline') {
    if (!c.deadline || !inRange(c.deadline) || c.noticeDeadline === false) return null;
    return { ...base, rule: { type: 'once', date: c.deadline }, ...DEADLINE, periods: [{ from: '2000-01-01', to: null }], resolved: deadlineDone(c) ? ['once'] : [], holdUntil };
  }
  const r = rule(c);
  if (!r || !c.payPeriods?.length) return null;
  return { ...base, rule: r, ...PAY, periods: c.payPeriods, resolved: [...donePay(c)].sort(), holdUntil };
}
/** 最初の未確認が知らせる対象になる時刻。もう対象がなければ null。 */
export function openFrom(c, kind) {
  if (!definition(c, kind)) return null;
  if (kind === 'deadline') return deadlineDone(c) ? null : instant(addDays(c.deadline, -DEADLINE.leadDays[0]), time(c));
  const done = donePay(c);
  for (const p of payments(c)) if (counted(c, p.date) && !done.has(p.key)) return instant(p.date, time(c));
  return null;
}
/** 対応の一覧。12か月先の同じ日まで。期限を過ぎたものは常に出す。 */
export function actions(contracts, today) {
  const month = monthAt(monthIndex(today) + 12), limit = dayIn(month, +today.slice(8)), out = [];
  for (const c of contracts) {
    if (c.deadline && !deadlineDone(c) && c.deadline <= limit) out.push({ kind: 'deadline', contract: c, date: c.deadline });
    const { arrived, next } = payState(c, today), open = arrived.filter((p) => !p.done);
    if (open.length || (next && next.date <= limit)) out.push({ kind: 'pay', contract: c, date: (open[0] ?? next).date, open, next });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.contract.name.localeCompare(b.contract.name, 'ja') || (a.contract.id < b.contract.id ? -1 : 1));
}

const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
export const sameDefinition = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
/** 同じ元から別々に変えた2つを合わせる。済みは月ごとに、ほかは項目ごとに、自分が変えた分だけを重ねる。 */
export function mergeDefinition(base, mine, theirs) {
  const out = { ...theirs }, was = new Set(base.resolved), now = new Set(mine.resolved);
  for (const k of Object.keys(mine)) if (k !== 'resolved' && !sameDefinition([mine[k]], [base[k]])) out[k] = mine[k];
  out.resolved = [...new Set([...theirs.resolved.filter((k) => now.has(k) || !was.has(k)), ...mine.resolved.filter((k) => !was.has(k))])].sort();
  return out;
}
