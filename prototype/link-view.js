// 端末の連携の画面。番号の発行・参加・管理の承認。
import qrcode from './qr.js?v=trial-0.6.0';
const short = (id) => id.slice(0, 4).toUpperCase();
const time = (iso) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

function qr(text) {
  const q = qrcode(0, 'M');
  q.addData(text); q.make();
  const n = q.getModuleCount(), pad = 4, w = n + pad * 2;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + pad} ${y + pad}h1v1h-1z`;
  return `<svg class="qr" viewBox="0 0 ${w} ${w}" role="img" aria-label="連携用のQRコード" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${w}v${w}H0z"/><path fill="#000" d="${d}"/></svg>`;
}
const codeField = (value, label) => `<div class="f"><label for="code">${label}</label><input type="text" id="code" inputmode="numeric" autocomplete="off" value="${value}" placeholder="8桁の数字"></div><button class="btn main" data-act="link-join">連携する</button>`;
const JOIN_NOTE = '連携すると、最初は「受信だけ」になります。契約の内容は相手の端末から渡りません。';

/** link: 発行した番号。checkNumber: この端末で申請中の番号。 */
export function linkCard({ member, members, link, checkNumber }) {
  if (!member) return `<section class="card" id="link"><h2>端末の連携</h2><p class="note">ほかの端末で「端末を追加する」を押し、出た番号を入れます。通知を許可しないPCでも連携できます。${JOIN_NOTE}</p>${codeField('', 'ほかの端末に出た番号')}</section>`;
  const manager = member.role === 'manager', others = members.length > 1;
  const row = (m) => {
    const me = m.memberId === member.memberId, on = m.role === 'manager';
    const act = !manager || me ? '' : m.requested
      ? `<div class="approve"><label for="check-${m.memberId}">相手の端末に出た4桁の番号</label><div class="btns"><input type="text" id="check-${m.memberId}" class="check" inputmode="numeric" autocomplete="off" maxlength="4"><button class="btn main small" data-act="link-approve" data-id="${m.memberId}">管理を承認する</button></div></div>`
      : `<div class="btns">${on ? `<button class="btn small" data-act="link-revoke" data-id="${m.memberId}">受信だけに戻す</button>` : ''}<button class="btn small danger" data-act="link-remove" data-id="${m.memberId}">外す</button></div>`;
    return `<li><b>端末 ${short(m.memberId)}</b>${me ? '（この端末）' : ''}　<span class="badge ${on ? 'in' : ''}">${on ? '通知を管理' : '受信だけ'}</span>　<span class="badge ${m.receiving ? '' : 'wait'}">${m.receiving ? '通知を受け取る' : '通知は受け取らない'}</span>${m.requested && !me ? '　<span class="badge wait">承認待ち</span>' : ''}${act}</li>`;
  };
  const list = members.length ? members : [{ memberId: member.memberId, role: member.role, receiving: true }];
  const issued = link && Date.parse(link.expiresAt) > Date.now() && members.length <= link.count ? `<div class="issued">${qr(`${location.origin}${location.pathname}#/link/${link.code}`)}<p class="num big">${link.code.slice(0, 4)} ${link.code.slice(4)}</p><p class="note">追加する端末のカメラでQRを読み取るか、ケイカンの「通知」で番号を入れます。${time(link.expiresAt)}まで、1台だけ使えます。</p><p class="note">iPhoneでは、ホーム画面に追加したケイカンを開いて番号を入れてください。</p></div>` : '';
  const request = checkNumber ? `<p>通知を管理している端末で、次の番号を入れて承認してください。</p><p class="num big">${checkNumber}</p>` : '<p class="note">この端末でも通知を止めたり変えたりするには、管理している端末の承認が必要です。</p><button class="btn main" data-act="link-request">通知の管理を申請する</button>';
  return `<section class="card" id="link"><h2>端末の連携　${manager ? `${list.length}台` : '連携中'}</h2><ul class="members">${list.map(row).join('')}</ul>
    ${manager ? `${issued}<div class="btns"><button class="btn main" data-act="link-issue">${issued ? '番号を作り直す' : '端末を追加する'}</button></div>` : request}
    <details style="margin-top:12px"><summary>連携をやめる・別の連携に加わる</summary><p class="note">${others ? 'この端末だけが外れます。ほかの端末の通知は続きます。' : '通知サーバーに預けた規則も消えます。'}契約はこの端末に残ります。</p><div class="btns"><button class="btn danger" data-act="link-leave">この端末を連携から外す</button></div><p class="note" style="margin-top:16px">別の連携に加わると、今の連携からは外れます。${JOIN_NOTE}</p>${codeField('', '加わる連携の番号')}</details></section>`;
}
export const joinPage = (code) => `<div class="head"><h1>端末の連携</h1></div><section class="card" id="link"><p>この端末を連携に加えます。</p><p class="note">${JOIN_NOTE}この番号を自分で出していない場合は、連携しないでください。</p>${codeField(code, '番号')}</section>`;
