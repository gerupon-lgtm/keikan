// Google Driveとの同期の画面。状態、食い違いの選択、始めるときの確認。
import { LABEL } from './merge.js?v=trial-0.3.1';
import { formatYen, isoToField } from './dates.js?v=trial-0.3.1';
const time = (iso) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const again = (label = 'Googleに再接続') => `<button class="btn main small" data-act="sync-reconnect">${label}</button>`;
/** 画面に出ている状態の目印。変わったときだけ描き直す。 */
export const lookOf = (s) => [s.kind, s.pending, s.conflicts.length, s.lastAt ? time(s.lastAt) : ''].join('|');
/** 契約一覧の上に出す1行。端末への保存と、Driveへの反映を分けて伝える。 */
export function syncLine(s) {
  const n = s.pending ? `未送信${s.pending}件` : '';
  const [cls, text, act] = {
    off: ['', 'この端末だけに保存しています。', ''], paused: ['wait', `同期は休止中${n && `・${n}`}`, ''],
    account: ['late', '違うGoogleアカウントのため、止めています', again('選び直す')],
    reconnect: ['wait', `端末に保存済み${n && `・${n}`}`, again()], running: ['', '同期しています', ''],
    pending: ['wait', `端末に保存済み・${n}`, ''], later: ['wait', `端末に保存済み・つながり次第、送ります${n && `（${n}）`}`, ''],
    full: ['late', `端末に保存済み・Driveの空き不足${n && `・${n}`}`, ''], error: ['late', '同期できていません', ''],
    synced: ['in', `同期済み ${s.lastAt ? time(s.lastAt) : ''}`, ''],
  }[s.kind];
  return `<div class="syncline" id="syncline" data-kind="${s.kind}" data-look="${lookOf(s)}">${s.kind === 'off' ? text : `<span class="badge ${cls}">${text}</span>`}${s.conflicts.length ? ` <a class="badge late" href="#/sync">確認が必要 ${s.conflicts.length}件</a>` : ''}<span class="grow"></span>${act}<a href="#/sync">${s.kind === 'off' ? 'Driveで同期する' : '同期'}</a></div>`;
}
const DAY = ['payFirst', 'deadline', 'endDate'], YES = ['payMonthEnd', 'noticeDeadline'];
function show(k, c) {
  if (k === 'doneDeadline') return c.done?.deadline ? '済み' : '未対応';
  if (k === 'payPeriods') return (c.payPeriods ?? []).at(-1)?.to === null ? 'オン' : 'オフ';
  const v = c[k];
  if (YES.includes(k)) return v === false || (k === 'payMonthEnd' && !v) ? 'オフ' : 'オン';
  if (v === undefined || v === null || v === '') return 'なし';
  return DAY.includes(k) ? isoToField(v) : k === 'amount' ? formatYen(v) : k === 'direction' ? (v === 'pay' ? '支払う' : '受け取る') : k === 'cycle' ? (v === 'year' ? '毎年' : '毎月') : k === 'payShift' ? { none: 'そのまま', before: '直前の平日', after: '直後の平日' }[v] : v;
}
function conflictCard({ id, fields, heads }, { esc, jst }) {
  return `<section class="card" data-conflict="${id}"><h2>${esc(heads[0].contract.name)}　<span class="badge late">確認が必要</span></h2><p class="note">別々の端末で、同じところが違う内容に変わっています。使うほうを選んでください。食い違っていない変更は、どちらを選んでも残ります。</p>
    ${heads.map((h) => `<div class="pickone"><p class="note num" style="margin:0 0 6px">${jst(h.at)} の変更</p><dl>${fields.map((k) => `<dt>${LABEL[k]}</dt><dd>${esc(show(k, h.contract))}</dd>`).join('')}</dl><button class="btn main small" data-act="sync-pick" data-id="${id}" data-pick="${h.opId}" data-heads="${heads.map((x) => x.opId).join(',')}">こちらを使う</button></div>`).join('')}</section>`;
}
const EVERY = [[1, '1分'], [5, '5分'], [15, '15分'], [60, '1時間']];
export function syncBody(s, ctx) {
  const head = '<div class="head"><h1>Google Driveと同期</h1></div>', where = '<p class="note" style="margin:0">契約は、本人のDriveの中の、このアプリ専用の場所に保存します。Driveの普段の一覧には出ません。通知サーバーには送りません。</p>';
  if (s.kind === 'off') return `${head}<section class="card" id="sync"><h2>PCとスマホで同じ契約を使う</h2><p class="note">同じGoogleアカウントでつなぐと、どちらで変えても両方に反映します。使わなくても、契約の管理はそのまま続けられます。</p>${s.ready ? '<div class="btns" style="margin-bottom:14px"><button class="btn main" data-act="sync-start">Google Driveと同期する</button></div>' : '<p class="warn">Google側の準備がまだのため、始められません。</p>'}${where}</section>`;
  const extra = [s.waiting && `<li>元の変更が届いていないため、まだ使っていない変更　${s.waiting}件</li>`, s.bad && `<li>読み取れず、使っていないファイル　${s.bad}件</li>`, s.held && `<li>送れずに止めている変更　${s.held}件</li>`, s.removed && `<li>Drive側で消えたファイル　${s.removed}件。端末の契約は残っていますが、新しくつなぐ端末には足りない契約が出ます<div class="btns" style="margin:8px 0"><button class="btn small" data-act="sync-refill">この端末の控えからDriveへ戻す</button></div></li>`].filter(Boolean).join('');
  return `${head}${s.conflicts.map((c) => conflictCard(c, ctx)).join('')}
  <section class="card" id="sync"><h2>同期の状態</h2>${syncLine(s).replace(/<a [^>]*href="#\/sync">.*?<\/a>/g, '')}${s.message && s.kind !== 'synced' ? `<p class="note">${ctx.esc(s.message)}</p>` : ''}${s.kind === 'reconnect' ? '<p class="note">Googleの許可は、しばらくすると切れます。切れている間の変更は端末に残り、再接続すると送ります。通知は、同期が切れていても届きます。</p>' : ''}
    <dl style="margin-top:12px"><dt>最後の同期</dt><dd class="num">${s.lastAt ? ctx.jst(s.lastAt) : 'まだありません'}</dd><dt>契約の件数</dt><dd>${ctx.contracts.length}件</dd><dt>共通の照合番号</dt><dd class="num" id="shared-print">${ctx.print}</dd></dl><p class="note">照合番号が両方の端末で同じなら、契約の内容も同じです。</p>${extra ? `<ul class="log">${extra}</ul>` : ''}
    <div class="btns" style="margin-top:12px">${['synced', 'pending', 'later', 'error', 'full'].includes(s.kind) ? '<button class="btn" data-act="sync-now">今すぐ同期</button>' : ''}<button class="btn" data-act="sync-pause">${s.kind === 'paused' ? '同期を再開する' : '同期を休む'}</button></div></section>
  <section class="card"><div class="f" style="margin:0"><label for="every">確認する間隔（この端末）</label><select id="every">${EVERY.map(([v, t]) => `<option value="${v}" ${s.every === v ? 'selected' : ''}>${t}</option>`).join('')}</select><p class="hint">画面を開いている間に確認します。契約を保存したときと、画面に戻ったときは、すぐに確認します。</p></div></section>
  <section class="card">${where}</section>`;
}
/** 両方に契約があるときの確認文。 */
export function joinText({ mine, theirs, both, pairs }) {
  const names = [...new Set(pairs.map(([a]) => a.name))];
  return `この端末に${mine}件、Driveに${theirs}件の契約があります。${both ? `うち${both}件は同じ契約です。` : ''}合わせると、どちらの契約も残ります。${names.length ? `同じ名前の契約があります（${names.slice(0, 3).join('、')}${names.length > 3 ? 'など' : ''}）。自動では1つにまとめないので、同じ契約なら、後で片方を整理してください。` : ''}`;
}
