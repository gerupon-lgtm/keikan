// 通知を受けたときの処理。圏外用の処理（sw.js）から読み込む。
// サーバーから届くのは番号だけ。文面はこのファイルに固定し、届いた文字列は表示しない。
(() => {
  const APP_ID = 'keikan-trial', NOTIFICATION_KEY = 'review_due', ROUTE_KEY = 'review';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const GROUP = /^[0-9a-f]{16}$/;
  const KEYS = ['appId', 'groupId', 'notificationKey', 'reminderId', 'routeKey', 'type', 'version'];

  function parse(text) {
    let v;
    try { v = JSON.parse(text); } catch { return null; }
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).sort().join() !== KEYS.join()) return null;
    return v.version === 2 && v.appId === APP_ID && v.type === 'reminder_due' && v.notificationKey === NOTIFICATION_KEY
      && v.routeKey === ROUTE_KEY && UUID.test(v.reminderId) && GROUP.test(v.groupId) ? v : null;
  }
  /** known: 端末内の予約。null は「照合できない」で、対象なしとは決めつけない。 */
  /** same: 同じ時刻の通知のうち、対象が残っている件数。同じ目印の通知は1つに置き換わる。 */
  function display(payload, known, contractName, same = 1) {
    const icon = './icons/icon-192.png';
    if (!payload) return { title: 'ケイカン', options: { body: 'アプリを開いて確認してください。', icon, data: null } };
    const data = { reminderId: payload.reminderId, ...(same > 1 ? { groupId: payload.groupId } : {}) };
    if (known?.status === 'cancelled') return { title: 'ケイカン', options: { body: 'この通知の対象は現在ありません。', icon, silent: true, tag: `keikan-none-${payload.reminderId}`, data } };
    return { title: 'ケイカン', options: { body: same > 1 ? `確認したい契約が${same}件あります。` : contractName ? `「${contractName}」を確認してください。` : '確認したい契約があります。', icon, tag: `keikan-${payload.groupId}`, data } };
  }
  const target = (data) => (data && GROUP.test(data.groupId ?? '') ? `#/notified/${data.groupId}` : data && UUID.test(data.reminderId) ? `#/notified/${data.reminderId}` : '#/notify');

  self.KeikanPush = { APP_ID, NOTIFICATION_KEY, ROUTE_KEY, parse, display, target };
})();
