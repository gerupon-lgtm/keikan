// 通知の検証画面の組み立て。
import * as n from './notify.js?v=trial-0.3.1';
import { linkCard } from './link-view.js?v=trial-0.3.1';
import { DROPPED, holdCard, keepCard, recoverCard } from './recovery-view.js?v=trial-0.3.1';
import { actionCard } from './actions-view.js?v=trial-0.3.1';
import { actions } from './schedule.js?v=trial-0.3.1';
import { todayJst } from './dates.js?v=trial-0.3.1';
import { API_ORIGIN, APP_ID, NOTIFICATION_KEY, ROUTE_KEY } from './config.js?v=trial-0.3.1';

const HEALTH = {
  on: ['有効', 'in', ''], off: ['未設定', 'wait', '通知を使わなくても、契約の管理はそのまま使えます。'],
  denied: ['許可されていない', 'late', '次の手順で許可すると使えます。契約の管理はそのまま使えます。'],
  broken: ['設定し直しが必要', 'late', '端末側で通知の受け取りが止まっています。もう一度設定してください。'],
  unsupported: ['対応していない', 'wait', 'iPhoneやiPadは、ホーム画面に追加したアプリから開くと使えます。'],
};
/** 端末ごとの案内。設定の名前は機種で少し違う。 */
const DEVICE = /Android/.test(navigator.userAgent) ? 'android' : /iPhone|iPad/.test(navigator.userAgent) ? 'ios' : 'other';
const ALLOW = {
  android: '<li>ホーム画面の「ケイカン」を長押しし、「アプリ情報」を開く</li><li>「通知」をオンにする</li><li>ケイカンに戻る</li>',
  ios: '<li>端末の「設定」→「通知」→「ケイカン」を開く</li><li>「通知を許可」をオンにする</li><li>ケイカンに戻る</li>',
  other: '<li>ブラウザの設定で、このサイトの通知を許可する</li><li>この画面に戻る</li>',
};
const LATE = '<section class="card"><details><summary>届かない・遅れるとき</summary><p class="note">Androidでは、電池の節約のために通知が遅れたり、届かなかったりすることがあります。ケイカンの通知は、Chromeが受け取っています。</p><ol class="steps"><li>端末の「設定」→「アプリ」→「Chrome」を開く</li><li>バッテリーの項目を「制限なし」にする</li></ol><p class="note" style="margin:0">電池の減りが少し増えることがあり、Chromeで受け取るほかの通知にも効きます。設定の名前は機種で少し違います。</p></details></section>';
const STATUS = { waiting: ['サーバーへ送信待ち', 'wait'], reserved: ['予約済み', ''], received: ['届いた', 'in'], cancelled: ['取消済み', ''], failed: ['予約できなかった', 'late'] };
const KIND = { reserve: '予約', cancel: '取消', subscription: '配信先の更新', disable: '登録の無効化', leave: '前の連携から外れる' };

const PLAN = { deadline: '申込期限', pay: '支払・受取日' };
export async function notifyBody({ contracts, esc, jst, short, link }) {
  const [s, h] = await Promise.all([n.snapshot(), n.health()]);
  const [label, cls, hint] = HEALTH[h], live = s.reminders.find(n.isLive), name = (r) => (r.contractId ? contracts.find((c) => c.id === r.contractId)?.name ?? '（この端末にない契約）' : '契約なし（受信だけ試す）');
  const act = h === 'on' ? '<button class="btn" data-act="notify-off">通知を止める</button>' : h === 'unsupported' || h === 'denied' ? '' : '<button class="btn main" data-act="notify-on">通知を設定する</button>';
  return `<div class="head"><h1>通知</h1></div>
  ${s.recovering ? recoverCard(s) : ''}${holdCard({ hold: s.hold, contracts })}
  <section class="card" id="health" data-health="${h}"><h2>この端末の通知　<span class="badge ${cls}">${label}</span></h2>${hint ? `<p class="note">${hint}</p>` : ''}${s.dropped ? DROPPED : ''}${h === 'denied' ? `<ol class="steps">${ALLOW[DEVICE]}</ol>` : ''}<div class="btns">${act}</div>
    <label class="switch"><input type="checkbox" id="show-name" ${s.showName ? 'checked' : ''}>この端末の通知に契約名を出す</label><p class="note" style="margin:0">契約名は端末の中で付け足します。通知サーバーには送りません。</p></section>
  ${linkCard({ member: s.member, members: s.members, link, checkNumber: await n.getCheckNumber() })}
  ${keepCard({ ...s, short })}
  ${s.recovering ? '' : recoverCard(s)}
  ${s.member?.role === 'receiver' && !s.schedules.length ? '' : `<section class="card"><h2>繰り返しの通知　${s.schedules.filter((x) => x.def.status === 'active').length}件</h2><p class="note">契約の「申込期限の通知」「支払・受取日の通知」から自動で作ります。アプリを閉じていても続きます。</p><ul class="log num" style="max-height:none">${s.schedules.map((x) => `<li>${esc(contracts.find((c) => c.id === x.contractId)?.name ?? '（消した契約）')}　${PLAN[x.kind]}<br>${n.isPending(x) ? `<span class="badge wait">${s.hold ? '契約の確認待ち' : s.member?.role === 'manager' ? '反映待ち' : '反映待ち（管理の承認が必要）'}</span>${x.error ? `　${esc(x.error)}` : ''}` : x.def.status === 'stopped' ? '停止済み' : x.nextAt ? `次の通知 ${short(x.nextAt)}` : '次の通知なし'}</li>`).join('') || '<li>まだありません</li>'}</ul>${s.member?.role === 'manager' && !s.hold && s.schedules.some(n.isPending) && !s.outbox.length ? '<div class="btns" style="margin-top:12px"><button class="btn" data-act="notify-retry">今すぐ送る</button></div>' : ''}</section>`}
  <section class="card"><h2>1件だけ予約して試す</h2>${h !== 'on' ? '<p class="note" style="margin:0">先に通知を設定してください。</p>' : live ? '<p class="note" style="margin:0">予約は1件までです。届くのを待つか、取り消してください。</p>'
    : `<div class="f"><label for="target">対象</label><select id="target"><option value="">契約なし（受信だけ試す）</option>${contracts.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    <div class="f"><label for="delay">いつ</label><select id="delay"><option value="10">10分後</option><option value="30">30分後</option><option value="60">1時間後</option></select><p class="hint">サーバーは5分ごとに確認するため、予定の5分前から届くことがあります。端末の状態で遅れることもあります。</p></div>
    <button class="btn main" data-act="notify-reserve">予約する</button>`}</section>
  <section class="card"><h2>予約</h2><ul class="log num" style="max-height:none">${s.reminders.slice(0, 10).map((r) => { const [t, c] = STATUS[r.status]; return `<li><span class="badge ${c}">${t}</span>　${jst(r.scheduledAt)}<br>${esc(name(r))}${r.receivedAt ? `<br>受信 ${jst(r.receivedAt)}` : ''}${r.error ? `<br>${esc(r.error)}` : ''}${n.isLive(r) ? `<div class="btns" style="margin:8px 0"><button class="btn" data-act="notify-cancel" data-id="${r.id}">取り消す</button></div>` : ''}</li>`; }).join('') || '<li>まだありません</li>'}</ul></section>
  ${s.outbox.length ? `<section class="card"><h2>送信待ち　${s.outbox.length}件</h2><p class="note">通信が戻ると自動で送ります。</p><ul class="log num">${s.outbox.map((o) => `<li>${KIND[o.kind]}　${o.tries}回失敗${o.error ? `<br>${esc(o.error)}` : ''}</li>`).join('')}</ul><div class="btns" style="margin-top:12px"><button class="btn" data-act="notify-retry">今すぐ送る</button></div></section>` : ''}
  ${DEVICE === 'android' && h === 'on' ? LATE : ''}
  <section class="card"><h2>サーバーに送る内容</h2><dl><dt>送り先</dt><dd>${API_ORIGIN.replace('https://', '')}</dd><dt>アプリの番号</dt><dd>${APP_ID}</dd><dt>通知の種類</dt><dd>${NOTIFICATION_KEY}・${ROUTE_KEY}（固定）</dd><dt>予約の番号</dt><dd>${live ? live.id : '予約ごとに無作為に作成'}</dd><dt>日時</dt><dd>${live ? jst(live.scheduledAt) : '予約した日時'}</dd><dt>繰り返し</dt><dd>日付の規則、通知時刻、休日の扱い、オンにした期間、済みにした月、保留の日時、版の番号</dd><dt>連携</dt><dd>端末ごとの無作為な番号、役割、受信の有無</dd><dt>復旧用コード</dt><dd>サーバーに残るのは、照合用に変換した値だけ</dd><dt>配信先</dt><dd>${s.device ? '登録済み（値は表示しません）' : '未登録'}</dd></dl><p class="note" style="margin:12px 0 0">契約名・金額・備考、支払か受取かは送りません。</p></section>
  <section class="card"><h2>通知の記録</h2><ul class="log num">${s.log.slice(-20).reverse().map((l) => `<li>${jst(l.at)}　${esc(l.kind)}${l.id ? `　番号 ${l.id.slice(0, 8)}` : ''}</li>`).join('') || '<li>まだありません</li>'}</ul></section>`;
}
export async function notifiedBody(id, ctx) {
  const { contracts, esc, jst } = ctx, group = /^[0-9a-f]{16}$/.test(id) ? await n.getGroup(id) : [id];
  const mine = ctx.schedules.filter((x) => group.includes(x.id));
  if (mine.length) {
    const open = actions(contracts, todayJst()).filter((a) => mine.some((x) => x.contractId === a.contract.id && x.kind === a.kind) && !(a.kind === 'pay' && !a.open.length));
    return `<div class="head"><h1>通知の確認</h1></div>${open.map((a) => actionCard(a, ctx)).join('') || '<section class="card"><p style="margin:0">この通知の対象は、すべて対応済みです。</p></section>'}<a class="btn" style="text-decoration:none;display:inline-block;color:inherit" href="#/actions">対応の一覧へ</a>`;
  }
  const r = await n.getReminder(id), c = r?.contractId && contracts.find((x) => x.id === r.contractId);
  const text = !r ? 'この端末に、対象の情報がありません。契約データのある端末で確認してください。' : r.status === 'cancelled' ? 'この通知の対象は取り消されています。対応は不要です。' : c ? '' : r.contractId ? '対象の契約が、この端末に見つかりません。' : '受信の試験です。通知は正しく届いています。';
  return `<div class="head"><h1>通知の確認</h1></div><section class="card">${c && r.status !== 'cancelled' ? `<h2>${esc(c.name)}</h2><p class="note">この契約の通知です。</p><button class="btn main" data-open="${c.id}">契約を開く</button>` : `<p>${text}</p>`}<p class="note num" style="margin:14px 0 0">${r ? `予定 ${jst(r.scheduledAt)}${r.receivedAt ? `<br>受信 ${jst(r.receivedAt)}` : ''}` : ''}</p></section><a class="btn" style="text-decoration:none;display:inline-block;color:inherit" href="#/notify">通知の画面へ</a>`;
}
