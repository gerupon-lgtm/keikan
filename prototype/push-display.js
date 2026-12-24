// 通知を受けたときの処理。圏外用の処理（sw.js）から読み込む。
// サーバーから届くのは番号だけ。文面はこのファイルに固定し、届いた文字列は表示しない。
(() => {
  const APP_ID = 'keikan-trial', NOTIFICATION_KEY = 'review_due', ROUTE_KEY = 'review';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const KEYS = ['appId', 'groupId', 'notificationKey', 'reminderId', 'routeKey', 'type', 'version'];

  function parse(text) {
    let v;
    try { v = JSON.parse(text); } catch { return null; }
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).sort().join() !== KEYS.join()) return null;
    return v.version === 2 && v.appId === APP_ID && v.type === 'reminder_due' && v.notificationKey === NOTIFICATION_KEY
      && v.routeKey === ROUTE_KEY && UUID.test(v.reminderId) && /^[0-9a-f]{16}$/.test(v.groupId) ? v : null;
  }
  /** known: 端末内の予約。null は「照合できない」で、対象なしとは決めつけない。 */
  function display(payload, known, contractName) {
    const icon = './icons/icon-192.png';
    if (!payload) return { title: 'ケイカン', options: { body: 'アプリを開いて確認してください。', icon, data: null } };
    const data = { reminderId: payload.reminderId };
    if (known?.status === 'cancelled') return { title: 'ケイカン', options: { body: 'この通知の対象は現在ありません。', icon, silent: true, tag: `keikan-none-${payload.reminderId}`, data } };
    return { title: 'ケイカン', options: { body: contractName ? `「${contractName}」を確認してください。` : '確認したい契約があります。', icon, tag: `keikan-${payload.groupId}`, data } };
  }
  const target = (data) => (data && UUID.test(data.reminderId) ? `#/notified/${data.reminderId}` : '#/notify');

  self.KeikanPush = { APP_ID, NOTIFICATION_KEY, ROUTE_KEY, parse, display, target };
})();
