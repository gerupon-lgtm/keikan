// 対応の画面。一覧と、通知を開いたときの両方で使う。
import { actions, remaining, payState, deadlineDone, holidayUnknown, payOn } from './schedule.js?v=trial-0.6.0';
import { todayJst, daysBetween, withWeekday, isoToField, formatYen } from './dates.js?v=trial-0.6.0';
import { isPending } from './notify.js?v=trial-0.6.0';

const kindName = (c) => (c.direction === 'pay' ? '支払' : '受取');
const monthName = (key) => `${+key.slice(0, 4)}年${+key.slice(5)}月分`;
function when(date, today) {
  const n = daysBetween(today, date);
  return n < 0 ? `<b class="late-text">${-n}日超過</b>` : n === 0 ? '<b>今日</b>' : `あと${n}日`;
}
/** 通知側の状態。反映されるまでは、済みにしても一度届くことがある。 */
function noticeLine(x, member, short, held) {
  if (!member) return 'この端末の通知は未設定';
  if (!x) return '通知は使わない';
  if (held) return '<span class="badge wait">通知は止まっています</span>　「通知」の画面で再開できます';
  if (isPending(x)) return `<span class="badge wait">通知側に反映待ち</span>${member.role === 'manager' ? '' : '　通知の管理の承認が必要です'}${x.error ? `　${x.error}` : ''}`;
  return x.nextAt ? `次の通知 ${short(x.nextAt)}` : '次の通知なし';
}
const holdRow = (c, kind, esc, short) => {
  const at = c.hold?.[kind];
  if (at && Date.parse(at) > Date.now()) return `<p class="note" style="margin:10px 0 0">保留中：${short(at)}にもう一度知らせます。 <button class="btn small" data-act="hold" data-id="${c.id}" data-kind="${kind}" data-hold="off">保留をやめる</button></p>`;
  return `<div class="btns" style="margin-top:10px"><button class="btn small" data-act="hold" data-id="${c.id}" data-kind="${kind}" data-hold="hour">1時間保留</button><button class="btn small" data-act="hold" data-id="${c.id}" data-kind="${kind}" data-hold="tomorrow">明日の${esc(c.notifyTime || '09:00')}まで保留</button></div>`;
};
const doneButton = (c, kind, key, on = true) => `<button class="btn ${on ? 'main' : ''} small" data-act="done" data-id="${c.id}" data-kind="${kind}" data-key="${key}" data-on="${on ? 1 : ''}">${on ? '済みにする' : '取り消す'}</button>`;

export function actionCard(item, { schedules, member, held, esc, short }) {
  const { contract: c, kind, open, next, date } = item, today = todayJst();
  const x = schedules.find((s) => s.contractId === c.id && s.kind === kind), line = `<p class="note num" style="margin:6px 0 0">${noticeLine(x && { ...x, error: esc(x.error) }, member, short, held)}</p>`;
  const head = (badge, cls = '') => `<div class="acthead"><span class="badge ${cls}">${badge}</span><button class="link" data-open="${c.id}">${esc(c.name)}</button></div>`;
  if (kind === 'deadline') return `<section class="card" data-action="${c.id}:deadline">${head('申込期限')}<p class="num" style="margin:6px 0 10px">${withWeekday(date)}　${when(date, today)}</p>${doneButton(c, kind, date)}${line}${daysBetween(today, date) <= 7 && x ? holdRow(c, kind, esc, short) : ''}</section>`;
  const sum = remaining(c, today), noticed = payOn(c) ? '' : '<p class="note" style="margin:6px 0 0">通知はオフです。オフにする前の未確認が残っています。</p>';
  const rows = open.map((p) => `<li><span class="num">${monthName(p.key)}<br><small>${withWeekday(p.date)}　${when(p.date, today)}</small></span>${doneButton(c, kind, p.key)}</li>`).join('');
  return `<section class="card" data-action="${c.id}:pay">${head(`${kindName(c)}日`, c.direction === 'pay' ? '' : 'in')}
    ${open.length ? `<p class="num" style="margin:6px 0 4px">未確認 <b>${sum.count}件</b>　${sum.amount == null ? '金額未入力' : `合計 <b>${formatYen(String(sum.amount))}</b>`}</p><ul class="months">${rows}</ul>` : ''}
    ${next ? `<p class="note num" style="margin:8px 0 0">次の${kindName(c)}日 ${withWeekday(next.date)}　${when(next.date, today)}${holidayUnknown(c, next.date) ? '　<span class="badge wait">休日未確認</span>' : ''}</p>` : ''}${payOn(c) ? line : noticed}${open.length && payOn(c) ? holdRow(c, kind, esc, short) : ''}</section>`;
}
function doneList(contracts, esc) {
  const today = todayJst(), out = [];
  for (const c of contracts) {
    if (deadlineDone(c)) out.push({ c, kind: 'deadline', key: c.deadline, date: c.deadline, text: '申込期限' });
    for (const p of payState(c, today).arrived) if (p.done) out.push({ c, kind: 'pay', key: p.key, date: p.date, text: `${kindName(c)}　${monthName(p.key)}` });
  }
  if (!out.length) return '';
  out.sort((a, b) => b.date.localeCompare(a.date));
  return `<section class="card"><details><summary>済みにしたもの　${out.length}件</summary><p class="note">取り消すと未対応に戻ります。過ぎた分はすぐには知らせず、次の予定日から再開します。</p><ul class="months">${out.slice(0, 30).map((x) => `<li><span class="num">${esc(x.c.name)}<br><small>${x.text}　${isoToField(x.date)}</small></span>${doneButton(x.c, x.kind, x.key, false)}</li>`).join('')}</ul></details></section>`;
}
export function actionsBody(contracts, ctx) {
  const today = todayJst(), list = actions(contracts, today), late = list.filter((x) => x.date <= today), later = list.filter((x) => x.date > today);
  const waiting = ctx.member ? ctx.schedules.filter(isPending).length : 0;
  const part = (title, xs) => (xs.length ? `<h2 class="sec">${title}　${xs.length}件</h2>${xs.map((x) => actionCard(x, ctx)).join('')}` : '');
  return `<div class="head"><h1>対応</h1><span class="badge">${list.length}件</span></div>${ctx.held ? '<p class="warn">通知は止まっています。ここの内容を確かめたら、<a href="#/notify">「通知」の画面</a>で再開してください。</p>' : waiting ? `<p class="note"><span class="badge wait">通知側に反映待ち　${waiting}件</span>　端末には保存済みです。${ctx.member.role === 'manager' ? 'つながるまで' : '通知の管理が承認されるまで'}、済みの分の通知が届くことがあります。</p>` : ''}${list.length ? '' : '<div class="card empty"><p>今、対応するものはありません。</p></div>'}
    ${part('今日までのもの', late)}${part('これからのもの', later)}${doneList(contracts, ctx.esc)}<p class="note">12か月先までの予定と、期限を過ぎたものを表示しています。</p>`;
}
