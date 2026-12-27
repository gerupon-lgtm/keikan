// 復旧用コードの保管と、すべての端末をなくしたときの復旧の画面。
import { formatRecovery } from './recovery.js?v=trial-0.6.1';
import { actions } from './schedule.js?v=trial-0.6.1';
import { todayJst } from './dates.js?v=trial-0.6.1';

/** 復旧した直後。契約を確かめてもらうまで、通知は送らない。 */
export function holdCard({ hold, contracts }) {
  if (!hold) return '';
  const today = todayJst(), due = actions(contracts, today).filter((a) => (a.kind === 'pay' ? a.open.length : a.date <= today)).length;
  const body = contracts.length
    ? `<p>この端末の契約は${contracts.length}件です。${due ? `期限や支払・受取日を過ぎた未対応が${due}件あります。` : ''}</p><p class="note">契約の控えが古いと、済みにした分が未対応に戻っていることがあります。内容と「済み」を確かめてから再開してください。</p><div class="btns"><a class="btn" style="text-decoration:none;color:inherit" href="#/actions">対応を確かめる</a><button class="btn main" data-act="recover-resume">確かめたので再開する</button></div>`
    : '<p>この端末には契約がありません。</p><p class="note" style="margin:0">復旧用コードで戻るのは、通知の管理だけです。契約は別に戻すか、入れ直してください。契約が入ると、再開のボタンが出ます。</p>';
  return `<section class="card" id="hold"><h2>通知は止まっています　<span class="badge wait">契約の確認待ち</span></h2>${body}</section>`;
}
/** 管理する端末だけに出す。コードは、控えたと答えるまで表示する。 */
export function keepCard({ member, recovery, recoveryAt, short }) {
  if (member?.role !== 'manager') return '';
  const body = recovery?.at
    ? `<p>次のコードを、この端末とは別の場所に控えてください。</p><p class="num code" id="recovery-code">${formatRecovery(recovery.code).split(/(?<=-)/).map((x) => `<span>${x}</span>`).join('')}</p><p class="note">紙に書くか、パスワードを管理するアプリに入れます。「控えました」を押すと、もう表示できません。このコードを知っている人は、通知の管理を引き継げます。契約の内容は見られません。</p><div class="btns"><button class="btn" data-act="recover-copy">コピーする</button><button class="btn main" data-act="recover-kept">控えました</button></div>`
    : recoveryAt ? `<p class="note">${short(recoveryAt)}に作成済みです。控えをなくしたときは、作り直してください。前のコードは使えなくなります。</p><div class="btns"><button class="btn" data-act="recover-make" data-again="1">作り直す</button></div>`
      : `<p class="note">端末をすべてなくすと、古い通知を止めたり変えたりできなくなります。このコードがあれば、新しい端末で管理を引き継げます。</p>${recovery ? '<p class="note">前の操作は、サーバーに届いたか確かめられていません。もう一度押してください。</p>' : ''}<div class="btns"><button class="btn main" data-act="recover-make">復旧用コードを作る</button></div>`;
  return `<section class="card" id="keep"><h2>復旧用コード　<span class="badge ${recoveryAt && !recovery ? 'in' : 'wait'}">${recovery?.at ? '控えてください' : recoveryAt ? '作成済み' : '未作成'}</span></h2>${body}</section>`;
}
export function recoverCard({ recovering }) {
  if (recovering) return '<section class="card" id="recover"><h2>復旧が途中です</h2><p class="note">サーバーの応答を受け取れませんでした。続きから進められます。コードを入れ直す必要はありません。</p><div class="btns"><button class="btn main" data-act="recover-go" data-again="1">復旧を続ける</button></div></section>';
  return `<section class="card" id="recover"><details><summary>すべての端末をなくしたとき</summary><p class="note">控えておいた復旧用コードを入れると、この端末が通知の管理を引き継ぎます。前の端末の通知は止まります。契約の内容は戻りません。</p><div class="f"><label for="recovery">復旧用コード</label><input type="text" id="recovery" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"></div><button class="btn main" data-act="recover-go">確認へ進む</button></details></section>`;
}
export const DROPPED = '<p class="warn">この端末は、ほかの端末の操作で連携から外れました。ここで通知を設定し直すと別の通知になり、同じ契約の通知が二重に届くことがあります。続けて使うときは、下の「端末の連携」から加わってください。</p>';
