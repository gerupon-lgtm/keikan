import * as files from './import-view.js?v=trial-0.6.1';
import { moneyAct, moneyBody, setHead } from './money-view.js?v=trial-0.6.1';
import { VERSION, STAGE } from './version.js?v=trial-0.6.1';
import { todayJst, daysBetween, withWeekday, isoToField, parseDateField, parseTimeField, parseAmount, formatYen } from './dates.js?v=trial-0.6.1';
import * as db from './db.js?v=trial-0.6.1';
import { attachPickerField, attachSelectAll } from './fields.js?v=trial-0.6.1';
import * as notify from './notify.js?v=trial-0.6.1';
import { actionsBody } from './actions-view.js?v=trial-0.6.1';
import { switchPeriods, payOn } from './schedule.js?v=trial-0.6.1';
import * as drive from './drive.js?v=trial-0.6.1';
import * as cloud from './sync.js?v=trial-0.6.1';
import { joinText, lookOf, syncBody, syncLine } from './sync-view.js?v=trial-0.6.1';
import { sharedFingerprint } from './merge.js?v=trial-0.6.1';
import { joinPage } from './link-view.js?v=trial-0.6.1';
import { notifyBody, notifiedBody } from './notify-view.js?v=trial-0.6.1';

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const newId = () => crypto.randomUUID();
const jst = (iso) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(iso));
const short = (iso) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const displayMode = () => (matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'ホーム画面版（アプリ）' : '通常のブラウザ');
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('keikan-trial') : null;

let form = null;          // 編集中の画面の状態
let failNext = false;     // 試験用の保存失敗
let route = '#/';
let waiting = null;       // 待機中の新しい版
let reloading = false;
let boot = null;
const LIVE = /^#\/(notify|actions)$/;
let link = null;          // 発行した連携用の番号。画面を閉じたら消える

const SAMPLES = [
  { name: '【架空】事業用の保険', direction: 'pay', amount: '12000', cycle: 'year', endDate: '2027-03-31', deadline: '2027-02-16', notifyTime: '09:00', memo: '検証用のデータA' },
  { name: '【架空】Web保守契約', direction: 'receive', amount: '10000', cycle: 'month', endDate: '2027-03-31', deadline: '2027-02-16', notifyTime: '09:00', memo: '検証用のデータB' },
];
const CHECKS = [
  ['restart', 'アプリを完全に閉じて開き直しても、2件と変更した内容が残っている'],
  ['offline', '機内モードで開いて編集し、閉じて開き直しても残っている'],
  ['date', '日付は8桁、時刻は4桁の数字だけで入力できる'],
  ['select2', '日付・時刻・金額の欄を触ると全部選ばれ、コピーなどのメニューが出ない'],
  ['partial', '選ばれた欄をもう一度触ると、途中の数字を直せる'],
  ['picker', 'カレンダーと時計で選べて、取り消すと元の値のまま'],
  ['home', 'ホーム画面（PCはアプリとして）に追加して使える'],
  ['look', '文字やボタンが重ならず、片手でも操作できる'],
];
const CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 2v5M16 2v5"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200); }
function ask(title, text, yes, no = '戻る', danger = false) {
  const d = $('#ask');
  d.innerHTML = `<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="btns"><button class="btn" value="no">${esc(no)}</button><button class="btn ${danger ? 'danger' : 'main'}" value="yes">${esc(yes)}</button></div>`;
  return new Promise((ok) => {
    let ans = false;
    d.querySelectorAll('button').forEach((b) => { b.onclick = () => { ans = b.value === 'yes'; d.close(); }; });
    d.onclose = () => ok(ans);
    d.showModal();
  });
}
const updateBar = () => (waiting ? '<div class="updatebar"><span>新しい版があります。</span><button class="btn" data-act="update">更新する</button></div>' : '');

function shell(current, body) {
  // 裏の送信が終わって描き直すときに、開いていた説明や一覧を閉じない。
  const opened = current === shell.last ? [...app.querySelectorAll('details')].map((d) => d.open) : [];
  shell.last = current;
  document.body.className = 'main';
  app.innerHTML = `${updateBar()}<header class="top"><div class="brand"><img src="./icons/icon.svg" alt="">ケイカン</div><span class="badge wait">検証版</span>
    <nav class="nav" aria-label="主な画面"><a href="#/" ${current === 'list' ? 'aria-current="page"' : ''}>契約一覧</a><a href="#/actions" ${current === 'actions' ? 'aria-current="page"' : ''}>対応</a><a href="#/money" ${current === 'money' ? 'aria-current="page"' : ''}>金額</a><a href="#/notify" ${current === 'notify' ? 'aria-current="page"' : ''}>通知</a><a href="#/check" ${current === 'check' ? 'aria-current="page"' : ''}>検証</a></nav>
    <span class="grow"></span><a class="btn main" style="text-decoration:none" href="#/new">＋ 契約を追加</a></header>
    <div class="warnbar">試作です。実際の契約は入れず、架空の内容で試してください。</div>
    <main>${body}</main><footer><span>${VERSION}　${STAGE}</span><span>© 2026 SIKUMI LAB</span></footer>`;
  app.querySelectorAll('details').forEach((d, i) => { d.open = opened[i] ?? false; });
}
const kind = (c) => (c.direction === 'pay' ? '支払' : '受取');
const cycle = (c) => (c.cycle === 'year' ? '年額' : '月額');
function due(c) {
  if (!c.deadline) return { text: '期限なし', cls: '' };
  const n = daysBetween(todayJst(), c.deadline);
  return n < 0 ? { text: `${-n}日超過`, cls: 'late' } : n === 0 ? { text: '今日', cls: '' } : { text: `あと${n}日`, cls: '' };
}
async function viewList() {
  const line = syncLine(await cloud.status());
  const list = (await db.listContracts()).sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9') || a.name.localeCompare(b.name, 'ja') || (a.id < b.id ? -1 : 1));
  if (!list.length) {
    shell('list', `<div class="head"><h1>契約一覧</h1><span class="badge">0件</span></div>${line}<div class="card empty"><p>まだ契約がありません。<br>名前だけで登録できます。</p><a class="btn main" style="text-decoration:none;display:inline-block" href="#/new">契約を追加</a><a class="btn linkbtn" href="#/import">ファイルから追加</a><button class="btn" data-act="sample">架空の2件を入れる</button></div>`);
    return;
  }
  const li = list.map((c) => { const d = due(c); return `<li><button class="row" data-open="${c.id}"><span class="l"><span class="name">${esc(c.name)}</span><small class="num ${d.cls === 'late' ? 'late-text' : ''}">${c.deadline ? `${isoToField(c.deadline)}　${d.text}` : d.text}</small></span><span class="r"><b class="num">${formatYen(c.amount)}</b><small>${kind(c)}・${cycle(c)}</small></span></button></li>`; }).join('');
  const tr = list.map((c) => { const d = due(c); return `<tr><td><button class="open" data-open="${c.id}">${esc(c.name)}</button></td><td><span class="badge ${c.direction === 'pay' ? '' : 'in'}">${kind(c)}</span> ${cycle(c)}</td><td class="right num"><b>${formatYen(c.amount)}</b></td><td class="num">${c.endDate ? isoToField(c.endDate) : '—'}</td><td class="num">${c.deadline ? isoToField(c.deadline) : '—'} <span class="badge ${d.cls}">${d.text}</span></td></tr>`; }).join('');
  shell('list', `<div class="head"><h1>契約一覧</h1><span class="badge">${list.length}件</span><span class="grow"></span><a class="btn small linkbtn" href="#/import">ファイルから追加</a></div>${line}<ul class="rows">${li}</ul><div class="tablebox"><table class="list"><thead><tr><th>契約名</th><th>種類</th><th class="right">金額</th><th>契約終了日</th><th>申込期限</th></tr></thead><tbody>${tr}</tbody></table></div>`);
}

const pickField = (id, label, type, value, hint) => `<div class="f" data-field="${id}"><label for="${id}">${label}<span class="opt">任意</span></label><div class="pick"><input type="text" id="${id}" inputmode="numeric" autocomplete="off" placeholder="${type === 'date' ? '例 20270331' : '例 0930'}" value="${esc(value)}" aria-describedby="${id}-h ${id}-e"><span class="ic">${type === 'date' ? CAL : CLOCK}</span><input class="picker" type="${type}" ${type === 'date' ? 'min="1900-01-01" max="2999-12-31"' : ''} aria-label="${label}を${type === 'date' ? 'カレンダー' : '時計'}で選ぶ"></div><p class="hint num" id="${id}-h">${hint}</p><p class="err" id="${id}-e"></p></div>`;

async function viewForm(id) {
  const c = id ? await db.getContract(id) : null, baseOp = id ? await db.currentOp(id) : null;
  if (id && !c) { toast('この契約は見つかりませんでした。'); go('#/'); return; }
  const v = c ?? { name: '', direction: 'pay', amount: '', cycle: 'month', endDate: '', deadline: '', notifyTime: '09:00', memo: '' };
  const payShift = v.payShift ?? 'none', noticeOn = payOn(v);
  document.body.className = 'edit';
  app.innerHTML = `${updateBar()}<header class="top"><button class="btn" data-act="back">戻る</button><h1>${c ? '契約を編集' : '契約を追加'}</h1></header><main><form novalidate>
    <div class="alert" role="alert" hidden></div>
    <div class="f"><label for="name">契約名</label><input type="text" id="name" value="${esc(v.name)}" maxlength="200" autocomplete="off" aria-describedby="name-e"><p class="err" id="name-e"></p></div>
    <div class="f" role="radiogroup" aria-labelledby="dir"><span class="lb" id="dir">支払う・受け取る</span><div class="seg"><label><input type="radio" name="direction" value="pay" ${v.direction === 'pay' ? 'checked' : ''}>支払う</label><label><input type="radio" name="direction" value="receive" ${v.direction === 'receive' ? 'checked' : ''}>受け取る</label></div></div>
    <div class="two"><div class="f"><label for="amount">金額（円）<span class="opt">任意</span></label><input type="text" id="amount" inputmode="numeric" autocomplete="off" value="${esc(v.amount)}" aria-describedby="amount-e"><p class="err" id="amount-e"></p></div>
    <div class="f"><label for="cycle">周期</label><select id="cycle"><option value="month" ${v.cycle === 'month' ? 'selected' : ''}>毎月</option><option value="year" ${v.cycle === 'year' ? 'selected' : ''}>毎年</option></select></div></div>
    ${pickField('deadline', '申込期限', 'date', isoToField(v.deadline), '変更や解約を申し込める最後の日')}
    ${pickField('endDate', '契約終了日', 'date', isoToField(v.endDate), '契約が終わる日')}
    ${pickField('notifyTime', '通知時刻', 'time', v.notifyTime, '日本時間。この契約の通知に使います')}
    <fieldset><legend>申込期限の通知</legend><label class="switch"><input type="checkbox" id="noticeDeadline" ${v.noticeDeadline === false ? '' : 'checked'}>7日前と当日、過ぎたら3日ごとに知らせる</label></fieldset>
    <fieldset><legend>支払・受取日の通知</legend><label class="switch"><input type="checkbox" id="noticePay" ${noticeOn ? 'checked' : ''}>当日と、済みにするまで3日ごとに知らせる</label>
    ${pickField('payFirst', '最初の支払・受取日', 'date', isoToField(v.payFirst ?? ''), 'この日をもとに、毎月または毎年くり返します')}
    <label class="switch"><input type="checkbox" id="payMonthEnd" ${v.payMonthEnd ? 'checked' : ''}>毎回、月の最後の日にする</label>
    <div class="f" style="margin:10px 0 0"><label for="payShift">土日・祝日に当たるとき</label><select id="payShift">${[['none', 'そのまま'], ['before', '直前の平日にする'], ['after', '直後の平日にする']].map(([k, t]) => `<option value="${k}" ${payShift === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div></fieldset>
    <div class="f"><label for="memo">備考<span class="opt">任意</span></label><textarea id="memo" maxlength="2000">${esc(v.memo)}</textarea></div>
    <div class="acts"><button type="button" class="btn" data-act="back">キャンセル</button><button class="btn main" type="submit">${c ? '保存する' : '登録する'}</button></div></form></main>`;
  const f = $('form');
  const cancels = [...f.querySelectorAll('[data-field]')].map(attachPickerField);
  cancels.push(attachSelectAll($('#amount')));
  const read = () => ({ name: $('#name').value, direction: f.elements.direction.value, amount: $('#amount').value, cycle: $('#cycle').value, deadline: $('#deadline').value, endDate: $('#endDate').value, notifyTime: $('#notifyTime').value, memo: $('#memo').value, payFirst: $('#payFirst').value, payMonthEnd: $('#payMonthEnd').checked, payShift: $('#payShift').value, noticeDeadline: $('#noticeDeadline').checked, noticePay: $('#noticePay').checked });
  const start = JSON.stringify(read());
  const me = { id: c?.id ?? newId(), baseRev: c?.rev ?? 0, opId: newId(), busy: false, dirty: () => JSON.stringify(read()) !== start, stop: () => cancels.forEach((x) => x()) };
  form = me;
  const setErr = (k, msg) => { $(`#${k}-e`).textContent = msg; if (msg) $('#' + k).setAttribute('aria-invalid', 'true'); else $('#' + k).removeAttribute('aria-invalid'); };
  const hints = { deadline: $('#deadline-h').textContent, endDate: $('#endDate-h').textContent, payFirst: $('#payFirst-h').textContent };
  const showDay = (k) => { const p = parseDateField($('#' + k).value); $(`#${k}-h`).textContent = p.ok && p.value ? withWeekday(p.value) : hints[k]; };
  Object.keys(hints).forEach(showDay);
  f.addEventListener('fieldchange', (e) => { setErr(e.target.id, ''); if (hints[e.target.id]) showDay(e.target.id); });
  f.addEventListener('focusout', (e) => {
    const k = e.target.id;
    if (!['deadline', 'endDate', 'payFirst', 'notifyTime'].includes(k)) return;
    const p = (k === 'notifyTime' ? parseTimeField : parseDateField)(e.target.value);
    setErr(k, p.ok ? '' : p.error);
  });
  $('#name').addEventListener('input', () => setErr('name', ''));
  $('#noticePay').addEventListener('change', () => setErr('payFirst', ''));
  $('#amount').addEventListener('input', () => setErr('amount', ''));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (me.busy) return;
    const x = read(), out = { id: me.id, direction: x.direction, cycle: x.cycle, memo: x.memo, payMonthEnd: x.payMonthEnd, payShift: x.payShift, noticeDeadline: x.noticeDeadline, payPeriods: switchPeriods(v.payPeriods, x.noticePay, todayJst()) };
    out.name = x.name.trim();
    const errs = { name: out.name ? '' : '契約名を入力してください。' };
    for (const [k, p] of [['amount', parseAmount(x.amount)], ['deadline', parseDateField(x.deadline)], ['endDate', parseDateField(x.endDate)], ['payFirst', parseDateField(x.payFirst)], ['notifyTime', parseTimeField(x.notifyTime)]]) { errs[k] = p.ok ? '' : p.error; out[k] = p.value; }
    if (x.noticePay && !out.payFirst && !errs.payFirst) errs.payFirst = '通知するには、最初の支払・受取日が必要です。';
    Object.entries(errs).forEach(([k, m]) => setErr(k, m));
    const bad = Object.keys(errs).find((k) => errs[k]);
    if (bad) { $('#' + bad).focus(); $('#' + bad).scrollIntoView({ block: 'center' }); return; }
    me.busy = true;
    const b = $('button[type=submit]', f); b.disabled = true;
    const box = $('.alert', f); box.hidden = true;
    try {
      await db.saveContract(out, { opId: me.opId, baseRev: me.baseRev, baseOp, failForTest: failNext });
      if (form === me) form = null;
      me.stop();
      channel?.postMessage('changed');
      toast('この端末に保存しました。');
      go(home);
      syncNotify();
      syncDrive(true);
      navigator.storage?.persist?.().catch(() => {});
    } catch (err) {
      me.busy = false; b.disabled = false; failNext = false;
      box.textContent = err instanceof db.StaleError ? '別の画面で、この契約が先に変更されています。入力はここに残しています。内容を控えてから、一覧で開き直してください。'
        : err?.name === 'QuotaExceededError' ? '端末の空き容量が足りず、保存できませんでした。入力はここに残しています。' : `保存できませんでした。入力はここに残しています。もう一度お試しください。（${err?.message ?? err}）`;
      box.hidden = false; box.scrollIntoView({ block: 'center' });
    }
  });
  if (!c) $('#name').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

const swVersion = () => new Promise((ok) => {
  const w = navigator.serviceWorker?.controller;
  if (!w) { ok('未準備（一度開き直すと準備できます）'); return; }
  const ch = new MessageChannel();
  ch.port1.onmessage = (e) => ok(e.data);
  setTimeout(() => ok('確認できません'), 1500);
  w.postMessage('version', [ch.port2]);
});
async function gather() {
  const [s, sw, keep, est, caches_] = await Promise.all([db.snapshot(), swVersion(), navigator.storage?.persisted?.().catch(() => null), navigator.storage?.estimate?.().catch(() => null), ('caches' in window ? caches.keys() : [])]);
  return { ...s, sw, keep, est, cacheNames: caches_.filter((k) => k.startsWith('keikan-')) };
}
const matchText = (m) => (m == null ? '保存前' : m ? '最後に保存した内容と一致' : '不一致');
async function viewCheck() {
  const s = await gather();
  const ok = s.sw === VERSION;
  shell('check', `<div class="head"><h1>検証</h1></div>
  <section class="card"><h2>今の状態</h2><dl>
    <dt>画面の版</dt><dd>${VERSION}</dd><dt>圏外用の版</dt><dd>${esc(s.sw)} ${ok ? '<span class="badge in">一致</span>' : '<span class="badge wait">要確認</span>'}</dd>
    <dt>開き方</dt><dd>${displayMode()}</dd><dt>通信</dt><dd>${navigator.onLine ? 'つながっている' : '圏外'}</dd>
    <dt>契約の件数</dt><dd>${s.contracts.length}件</dd><dt>内容の照合番号</dt><dd class="num">${s.fingerprint}</dd>
    <dt>保存との照合</dt><dd>${matchText(s.ledger ? s.ledger.fingerprint === s.fingerprint : null)}</dd>
    <dt>最後の保存</dt><dd class="num">${s.ledger ? jst(s.ledger.savedAt) : 'まだありません'}</dd>
    <dt>自動削除の対策</dt><dd>${s.keep == null ? '確認できません' : s.keep ? 'あり（端末が保持を許可）' : 'なし（空き容量が減ると消える場合あり）'}</dd>
    <dt>使用量</dt><dd>${s.est?.usage != null ? `約${Math.max(1, Math.round(s.est.usage / 1024)).toLocaleString()}KB` : '確認できません'}</dd></dl></section>
  <section class="card"><h2>確認すること</h2><p class="note">試した結果を選ぶと、この端末に残ります。</p>${CHECKS.map(([k, t]) => `<div class="check"><p>${t}</p><div class="tri" role="group" aria-label="${t}">${['できた', 'できない', 'あとで'].map((x) => `<button data-check="${k}" data-val="${x}" aria-pressed="${s.checks[k] === x}">${x}</button>`).join('')}</div></div>`).join('')}
    <div class="btns" style="margin-top:16px"><button class="btn main" data-act="copy">結果をコピー</button></div><textarea id="report" readonly hidden aria-label="結果の文章" style="margin-top:12px;min-height:220px"></textarea></section>
  <section class="card"><h2>試験の操作</h2><div class="btns"><button class="btn" data-act="sample">架空の2件を入れる</button><button class="btn" data-act="check-update">新しい版を確認</button><button class="btn danger" data-act="clear">契約をすべて消す</button></div>
    <p class="note" style="margin:16px 0 8px">2台で試すときに、架空の契約を別の端末へ写します。Driveでの同期ができるまでの代わりで、写した後の変更は伝わりません。</p><div class="btns"><button class="btn" data-act="copy-out">契約の写しを作る</button><button class="btn" data-act="copy-in">写しを取り込む</button></div><textarea id="ledger-copy" hidden aria-label="契約の写し" style="margin-top:12px"></textarea>
    <label class="switch"><input type="checkbox" id="fail" ${failNext ? 'checked' : ''}>次の保存をわざと失敗させる</label><p class="note" style="margin:0">入力が消えず、元の内容も変わらないことを確かめるための機能です。</p></section>
  <section class="card"><h2>起動の記録</h2><ul class="log num">${s.boots.slice(-10).reverse().map((b) => `<li>${jst(b.at)}　${b.count}件　${matchText(b.match)}<br>${esc(b.version)}・${esc(b.mode)}・${b.online ? '通信あり' : '圏外'}</li>`).join('')}</ul></section>
  <section class="card"><h2>保存の記録</h2><ul class="log num">${s.operations.slice(-20).reverse().map((o) => `<li>${jst(o.at)}　${o.kind}　変更${o.rev}回目　番号 ${o.opId.slice(0, 8)}</li>`).join('') || '<li>まだありません</li>'}</ul></section>`);
}
async function report() {
  const s = await gather();
  return ['ケイカン 第1段階の結果', `日時: ${jst(new Date().toISOString())}`, `版: 画面 ${VERSION} / 圏外用 ${s.sw}`, `開き方: ${displayMode()}`, `環境: ${navigator.userAgent}`, `画面: ${innerWidth}×${innerHeight}`,
    `契約: ${s.contracts.length}件 / 照合番号 ${s.fingerprint} / ${matchText(s.ledger ? s.ledger.fingerprint === s.fingerprint : null)}`, `起動の記録: ${s.boots.length}回 / うち圏外 ${s.boots.filter((b) => !b.online).length}回 / 不一致 ${s.boots.filter((b) => b.match === false).length}回`,
    `自動削除の対策: ${s.keep ? 'あり' : 'なし'}`, '', ...CHECKS.map(([k, t]) => `・${s.checks[k] ?? '未実施'}: ${t}`)].join('\n');
}
async function addSamples() {
  for (const s of SAMPLES) await db.saveContract({ id: newId(), ...s }, { opId: newId() });
  channel?.postMessage('changed');
  toast('架空の契約を2件入れました。');
  syncNotify();
}

/** 契約の編集から戻る先。金額の内訳から開いたら、見ていた期間へ戻る。 */
let home = '#/';
function go(h) { if (location.hash === h) render(); else location.hash = h; }
async function render() {
  route = location.hash || '#/';
  try {
    const m = route.match(/^#\/edit\/([\w-]+)$/), seen = route.match(/^#\/notified\/([\w-]+)$/);
    const view = async () => { const [contracts, n] = await Promise.all([db.listContracts(), notify.snapshot().catch(() => ({ schedules: [], member: null }))]); return { contracts, esc, jst, short, schedules: n.schedules, member: n.member, held: n.hold, link }; };
    const joining = route.match(/^#\/link\/(\d{8})$/);
    if (!m) home = '#/';
    if (route === '#/new') await viewForm();
    else if (m) await viewForm(m[1]);
    else if (route === '#/sync') { const [s, contracts] = await Promise.all([cloud.status(), db.listContracts()]); if (s.ready) drive.prepare().catch(() => {}); shell('sync', syncBody(s, { esc, jst, contracts, print: sharedFingerprint(contracts) })); }
    else if (route === '#/import') shell('list', files.importBody({ esc }));
    else if (route === '#/money') shell('money', moneyBody(await db.listContracts(), { esc, today: todayJst() }));
    else if (route === '#/check') await viewCheck();
    else if (route === '#/notify') { shell('notify', await notifyBody(await view())); app.querySelectorAll('#code,.check,#recovery').forEach((x) => attachSelectAll(x)); }
    else if (joining) { shell('notify', joinPage(joining[1])); attachSelectAll($('#code')); }
    else if (route === '#/actions') { const ctx = await view(); shell('actions', actionsBody(ctx.contracts, ctx)); }
    else if (seen) shell('actions', await notifiedBody(seen[1], await view()));
    else await viewList();
  } catch (e) {
    document.body.className = '';
    app.innerHTML = `<main><div class="card"><h1>データを開けませんでした</h1><p>${esc(e?.message ?? e)}</p><p class="note">保存済みの内容は消していません。プライベートブラウズでは保存できない場合があります。</p><button class="btn main" data-act="reload">もう一度開く</button></div></main>`;
  }
}
const mayLeave = async () => {
  if (!form) return true;
  if (form.busy) return false;
  if (form.dirty() && !(await ask('入力を破棄しますか？', '保存していない変更があります。', '破棄する', '入力に戻る', true))) return false;
  form?.stop(); form = null;
  return true;
};
let restoring = false;
addEventListener('hashchange', async () => {
  if (restoring) { restoring = false; return; }
  const to = location.hash || '#/';
  if (form && form.dirty()) {
    restoring = true;
    history.pushState(null, '', route); restoring = false;
    if (await mayLeave()) go(to);
    return;
  }
  form?.stop(); form = null;
  if (route === '#/import' && to !== route) files.forgetFile();
  await render();
  if (LIVE.test(route)) syncNotify();
});
addEventListener('beforeunload', (e) => { if (!reloading && form?.dirty()) { e.preventDefault(); e.returnValue = ''; } });

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act],[data-open],[data-check]');
  if (!b) return;
  if (b.dataset.open) { home = route === '#/money' ? route : '#/'; go(`#/edit/${b.dataset.open}`); return; }
  if (b.dataset.check) {
    await db.setCheck(b.dataset.check, b.dataset.val);
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    return;
  }
  const act = b.dataset.act;
  if (act === 'back') { if (await mayLeave()) go(home); }
  if (act === 'import-same') { files.selectSame(!!b.dataset.on); render(); }
  if (act === 'import-add') {
    const list = files.chosen();
    b.disabled = true;
    try {
      const n = await db.addContracts(list.map(({ contract: { noticePay, ...c }, opId }) => ({ input: { ...c, payPeriods: switchPeriods([], noticePay, todayJst()) }, opId })), { failForTest: failNext });
      files.forgetFile();
      channel?.postMessage('changed');
      toast(`${n}件を追加しました。`);
      go('#/');
      syncNotify(); syncDrive(true);
      navigator.storage?.persist?.().catch(() => {});
    } catch (x) { failNext = false; b.disabled = false; toast(`追加できませんでした。1件も登録していません。${x?.name === 'QuotaExceededError' ? '端末の空き容量が足りません。' : x.message}`); }
  }
  if (act === 'money') { const where = moneyAct(b); await render(); $(where)?.focus({ preventScroll: true }); }
  if (act === 'reload') location.reload();
  if (act === 'sample') { b.disabled = true; try { await addSamples(); go('#/'); } catch (x) { b.disabled = false; toast(`入れられませんでした。${x.message}`); } }
  if (act === 'clear') {
    const { on } = await db.syncState();
    if (!(await ask('契約をすべて消しますか？', on ? 'この端末の契約と記録を消し、同期から外します。Driveとほかの端末の契約は消えず、通知も続きます。' : 'この端末の試作に入れた契約と保存の記録を消します。元に戻せません。', 'すべて消す', '戻る', true))) return;
    if (on) { drive.forget(); await notify.forgetSchedules().catch(() => {}); }
    await db.clearContracts(); await notify.cancel((x) => x.contractId).catch(() => {}); syncNotify(); channel?.postMessage('changed'); toast('契約を消しました。'); render();
  }
  if (act?.startsWith('link-')) {
    const id = b.dataset.id, value = act === 'link-join' ? b.closest('#link').querySelector('#code').value : act === 'link-approve' ? $(`#check-${id}`).value : '';
    b.disabled = true;
    try {
      if (act === 'link-issue') { await notify.refreshMembers(true); link = { ...await notify.issueCode(), count: (await notify.snapshot()).members.length }; }
      if (act === 'link-request') await notify.requestManagement();
      if (act === 'link-approve') { await notify.setRole(id, 'manager', value.trim()); toast('通知の管理を承認しました。'); }
      if (act === 'link-revoke' && await ask('受信だけに戻しますか？', 'その端末から通知を止めたり変えたりできなくなります。', '戻す')) await notify.setRole(id, 'receiver');
      if (act === 'link-remove' && await ask('この端末を外しますか？', 'その端末には通知が届かなくなります。その端末の契約は消えません。', '外す', '戻る', true)) await notify.removeMember(id);
      if (act === 'link-leave' && await ask('この端末を連携から外しますか？', 'この端末には通知が届かなくなります。契約は残ります。', '外す', '戻る', true)) { await notify.leave(); link = null; toast('連携から外しました。'); }
      if (act === 'link-join') {
        const own = (await notify.snapshot()).schedules.length;
        if (own && !(await ask('連携に加わりますか？', 'この端末の契約の通知は、管理が承認されるまで止まります。', '加わる'))) { b.disabled = false; return; }
        await notify.join(value); link = null; toast('連携しました。');
        await notify.refreshMembers(true);
        if (route !== '#/notify') { channel?.postMessage('changed'); syncNotify(); go('#/notify'); return; }
      }
    } catch (x) { toast(x.message); if (act === 'link-join') { b.disabled = false; return; } }
    channel?.postMessage('changed');
    await render();
    syncNotify();
    return;
  }
  if (act?.startsWith('sync-')) {
    b.disabled = true;
    try {
      if (act === 'sync-start' && await cloud.start((x) => ask('契約を合わせますか？', joinText(x), '合わせる', 'やめる'))) toast('同期を始めました。');
      if (act === 'sync-reconnect') { await cloud.reconnect(); toast('再接続しました。'); }
      if (act === 'sync-now') await cloud.sync(true);
      if (act === 'sync-refill') { await db.refill(); await cloud.sync(true); toast('控えからDriveへ戻しました。'); }
      if (act === 'sync-pause') { const { paused } = await db.syncState(); await db.setSync({ paused: !paused }); }
      if (act === 'sync-pick') { await db.decideConflict(b.dataset.id, b.dataset.pick, b.dataset.heads.split(','), { opId: newId() }); toast('選んだ内容にしました。'); }
    } catch (x) { toast(x.message); }
    channel?.postMessage('changed');
    await render();
    syncNotify(); syncDrive(true);
    return;
  }
  if (act?.startsWith('recover-')) {
    const again = !!b.dataset.again;
    b.disabled = true;
    try {
      if (act === 'recover-make' && (!again || await ask('復旧用コードを作り直しますか？', '前に控えたコードは使えなくなります。', '作り直す'))) await notify.makeRecovery();
      if (act === 'recover-copy') { await navigator.clipboard.writeText($('#recovery-code').textContent).then(() => toast('コピーしました。別の場所に貼って保管してください。'), () => toast('コピーできませんでした。書き写してください。')); b.disabled = false; return; }
      if (act === 'recover-kept' && await ask('もう表示できなくなります', '復旧用コードを、この端末とは別の場所に控えましたか？', '控えました')) await notify.forgetRecovery();
      if (act === 'recover-resume') { await notify.resume(); toast('通知を再開しました。'); }
      if (act === 'recover-go') {
        const text = again ? undefined : $('#recovery').value, p = again ? null : await notify.previewRecovery(text);
        if (p && !(await ask('通知の管理を引き継ぎますか？', `前の端末${p.members}台の連携を外し、預けてある通知${p.schedules}件を止めます。元に戻せません。前の端末に残っている契約は消えません。`, '引き継ぐ', '戻る', true))) { b.disabled = false; return; }
        await notify.recover(text); link = null; toast('通知の管理を引き継ぎました。');
      }
    } catch (x) { toast(x.message); if (act === 'recover-go' && !(await notify.snapshot()).recovering) { b.disabled = false; return; } }
    channel?.postMessage('changed');
    await render();
    syncNotify();
    return;
  }
  if (act === 'copy-out') {
    const t = $('#ledger-copy');
    try {
      t.value = JSON.stringify({ v: 1, contracts: await db.listContracts(), schedules: await notify.exportSchedules() }); t.hidden = false;
      await navigator.clipboard.writeText(t.value).then(() => toast('写しをコピーしました。'), () => { t.select(); toast('下の文章を選んでコピーしてください。'); });
    } catch (x) { toast(x.message); }
  }
  if (act === 'copy-in') {
    const t = $('#ledger-copy');
    if (t.hidden) { t.hidden = false; t.value = ''; t.focus(); toast('写しを貼り付けて、もう一度押してください。'); return; }
    try {
      const x = JSON.parse(t.value);
      if (x?.v !== 1 || !Array.isArray(x.contracts) || !Array.isArray(x.schedules)) throw new Error('写しの形が違います。');
      if ((await db.syncState()).on) throw new Error('Driveと同期しているため、写しは使えません。');
      if ((await db.listContracts()).length) throw new Error('この端末に契約があります。先に「契約をすべて消す」を押してください。');
      await notify.importSchedules(x.schedules, x.contracts);
      await db.importContracts(x.contracts);
      channel?.postMessage('changed'); toast(`${x.contracts.length}件を写しました。`); go('#/'); syncNotify();
    } catch (e_) { toast(e_ instanceof SyntaxError ? '写しを読み取れません。全体を貼り付けてください。' : e_.message); }
  }
  if (act === 'done' || act === 'hold') {
    b.disabled = true;
    const { id, kind, key, on, hold } = b.dataset;
    try {
      if (act === 'done') await db.updateContract(id, (c) => {
        const done = { ...c.done }, past = c.hold?.[kind] && Date.parse(c.hold[kind]) <= Date.now();
        if (kind === 'deadline') done.deadline = on ? key : '';
        else done.pay = on ? [...new Set([...(done.pay ?? []), key])].sort() : (done.pay ?? []).filter((k) => k !== key);
        return { done, ...(past && !on ? { hold: { ...c.hold, [kind]: '' } } : {}) };
      }, { opId: newId(), kind: on ? '済み' : '済みの取消' });
      else await db.updateContract(id, (c) => {
        const tomorrow = new Date(Date.parse(`${todayJst()}T${c.notifyTime || '09:00'}:00+09:00`) + 864e5);
        return { hold: { ...c.hold, [kind]: hold === 'off' ? '' : (hold === 'hour' ? new Date(Date.now() + 3600e3) : tomorrow).toISOString() } };
      }, { opId: newId(), kind: hold === 'off' ? '保留の取消' : '保留' });
      toast(act === 'hold' ? (hold === 'off' ? '保留をやめました。' : '保留にしました。') : on ? '済みにしました。' : '未対応に戻しました。');
    } catch (x) { toast(`保存できませんでした。${x.message}`); }
    channel?.postMessage('changed');
    await render();
    syncNotify(); syncDrive(true);
    return;
  }
  if (act?.startsWith('notify-')) {
    b.disabled = true;
    try {
      if (act === 'notify-on') { await notify.enable(); toast('通知を設定しました。'); }
      if (act === 'notify-off' && await ask('通知を止めますか？', 'この端末には届かなくなります。契約と、ほかの端末の通知はそのまま残ります。', '止める')) { await notify.disable(); toast('通知を止めました。'); }
      if (act === 'notify-reserve') await notify.reserve({ contractId: $('#target').value || null, scheduledAt: new Date(Date.now() + Number($('#delay').value) * 60_000).toISOString() });
      if (act === 'notify-cancel') await notify.cancel((x) => x.id === b.dataset.id);
      if (act === 'notify-retry') await notify.retryNow();
    } catch (x) { toast(x.message); }
    channel?.postMessage('changed');
    await render();
    syncNotify();
  }
  if (act === 'copy') {
    const t = $('#report'); t.value = await report(); t.hidden = false;
    try { await navigator.clipboard.writeText(t.value); toast('コピーしました。チャットに貼ってください。'); } catch { t.focus(); t.select(); toast('下の文章を選んでコピーしてください。'); }
  }
  if (act === 'check-update') {
    const r = await navigator.serviceWorker?.getRegistration();
    if (!r) { toast('圏外用の準備がまだです。'); return; }
    try { await r.update(); if (!r.installing && !r.waiting) toast('今の版が最新です。'); } catch { toast('確認できませんでした。通信を確かめてください。'); }
  }
  if (act === 'update' && await mayLeave()) { b.disabled = true; updating = true; waiting?.postMessage('activate'); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'import-file' && e.target.files[0]) {
    const file = e.target.files[0];
    db.listContracts().then((existing) => files.openFile(file, { existing, newId })).then(async () => {
      if (route !== '#/import') { files.forgetFile(); return; }
      await render(); $('#import-check,#import-error')?.scrollIntoView({ block: 'start' });
    });
  }
  if (e.target.dataset.import) { files.selectRow(Number(e.target.dataset.import), e.target.checked); const n = files.chosen().length, b = $('[data-act=import-add]'); b.textContent = `${n}件を追加する`; b.disabled = !n; }
  if (e.target.id === 'year-head') { setHead(Number(e.target.value)); render().then(() => $('#year-head')?.focus({ preventScroll: true })); }
  if (e.target.id === 'fail') failNext = e.target.checked;
  if (e.target.id === 'every') db.setSync({ every: Number(e.target.value) }).then(() => syncDrive());
  if (e.target.id === 'show-name') notify.setShowName(e.target.checked).catch(() => toast('設定を保存できませんでした。'));
});

/** 番号の入力中に描き直して、入力を消さない。 */
const typing = () => { const x = document.activeElement; return x?.matches?.('#code,.check,#recovery') && x.value !== ''; };
// 承認や追加は2台で同時に見るため、通知と対応の画面を開いている間だけ確かめ直す。
setInterval(() => { if (!document.hidden && LIVE.test(route) && !typing()) syncNotify(); }, 10_000);
/** 送信待ちを送り、残りがあれば次の時刻にもう一度試す。契約の画面は待たせない。 */
let notifyTimer;
async function syncNotify() {
  try {
    await notify.check();
    const changed = await notify.reconcile(await db.listContracts());
    const sent = await notify.flush(), moved = await notify.refresh(), listed = await notify.refreshMembers();
    if (listed) { await notify.reconcile(await db.listContracts()); await notify.flush(); }
    if (changed || sent || moved || listed) { channel?.postMessage('changed'); if (!form && /^#\/(notif|actions)/.test(route) && !typing()) render(); }
    const at = await notify.nextTry();
    clearTimeout(notifyTimer);
    if (at !== null) notifyTimer = setTimeout(syncNotify, Math.min(2 ** 31 - 1, Math.max(1000, at - Date.now())));
  } catch { /* 通知側の不調で契約の操作を止めない */ }
}
/** Driveとの同期。契約の保存とは別に進め、失敗しても契約の画面を止めない。 */
let driveTimer;
async function syncDrive(force = false) {
  try {
    const changed = await cloud.sync(force), s = await cloud.status(), shown = $('#syncline')?.dataset.look;
    if (changed) { channel?.postMessage('changed'); syncNotify(); }
    // 画面に出ている状態と違えば描き直す。入力中と確認中は触らない。
    if ((changed || (shown !== undefined && shown !== lookOf(s))) && !form && !$('#ask')?.open && /^#\/($|sync|actions|money)/.test(route)) render();
    clearTimeout(driveTimer);
    if (!['off', 'paused', 'reconnect', 'account'].includes(s.kind)) driveTimer = setTimeout(() => { if (!document.hidden) syncDrive(); }, cloud.waitMs(s.every));
  } catch { /* 同期の不調で契約の操作を止めない */ }
}
cloud.onExpire(() => syncDrive());
addEventListener('online', () => { syncDrive(true); notify.retryNow().then(syncNotify, () => {}); });
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  syncNotify(); syncDrive(true);
  // 端末の設定で許可を変えて戻ってきたら、画面も合わせる。変わっていなければ選択中の内容を残す。
  const shown = $('#health')?.dataset.health;
  if (shown && !form && shown !== await notify.health().catch(() => shown) && route === '#/notify') render();
});
navigator.serviceWorker?.addEventListener('message', (e) => { if (typeof e.data?.open === 'string' && /^#\/notif/.test(e.data.open)) go(e.data.open); });
channel?.addEventListener('message', () => { if (!form) render(); });

let updating = false;
async function startWorker() {
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updating) { reloading = true; location.reload(); return; }
    if (had) { waiting = null; toast('別のタブで版を更新しました。開き直すと新しい版になります。'); } else if (route === '#/check' && !form) render();
  });
  const r = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
  const ready = () => { waiting = r.waiting; if (waiting && !$('.updatebar')) app.insertAdjacentHTML('afterbegin', updateBar()); };
  if (r.waiting && had) ready();
  r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ready(); }); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); });
}
(async () => {
  try { boot = await db.recordBoot({ version: VERSION, mode: displayMode(), online: navigator.onLine }); } catch { /* 画面側で理由を示す */ }
  await render();
  if (boot?.match === false) toast('保存した内容と一致しません。検証画面を確認してください。');
  startWorker().catch(() => {});
  syncNotify();
})();
