// Google Driveのアプリ専用領域との通信。接続情報はこの画面のメモリにだけ置く。
import { GOOGLE_CLIENT_ID, DRIVE_ORIGIN } from './config.js?v=trial-0.6.1';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const SPACE = 'appDataFolder';
let token = null, until = 0, timer;

export class DriveError extends Error {
  constructor(message, { status = 0, reason = '', wait = 0 } = {}) { super(message); Object.assign(this, { status, reason, wait }); }
}
export const ready = () => GOOGLE_CLIENT_ID !== '';
export const connected = () => token !== null && Date.now() < until;
export const forget = () => { token = null; until = 0; clearTimeout(timer); };

let loading;
/** ボタンを押してから読み込むと、許可の画面が止められることがある。先に用意しておく。 */
export function prepare() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  loading ??= new Promise((ok, ng) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = ok; s.onerror = () => { loading = undefined; s.remove(); ng(new DriveError('Googleの許可画面を準備できませんでした。通信を確かめてください。')); };
    document.head.append(s);
  });
  return loading;
}
/** 必ずボタン操作から呼ぶ。 */
export async function authorize(onExpire = () => {}) {
  if (!ready()) throw new DriveError('Google側の準備がまだのため、つなげません。');
  await prepare();
  const r = await new Promise((ok, ng) => google.accounts.oauth2.initTokenClient({ client_id: GOOGLE_CLIENT_ID, scope: SCOPE, callback: ok,
    error_callback: (e) => ng(new DriveError(e?.type === 'popup_failed_to_open' ? '許可の画面を開けませんでした。ポップアップの設定を確かめてください。' : '許可の画面が閉じられました。契約の管理は、そのまま使えます。', { reason: 'closed' })) }).requestAccessToken({ prompt: '' }));
  if (r.error || !r.access_token || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) throw new DriveError('Driveの利用が許可されませんでした。契約の管理は、そのまま使えます。', { reason: 'denied' });
  token = r.access_token;
  // 使っている途中で切れないよう、期限の1分前に切れたものとして扱う。
  const left = Math.max(0, Number(r.expires_in) * 1000 - 60_000);
  until = Date.now() + left; clearTimeout(timer); timer = setTimeout(() => { forget(); onExpire(); }, left);
}
const RETRY = ['rateLimitExceeded', 'userRateLimitExceeded', 'backendError', 'internalError'];
async function call(method, path, { query = {}, body, type, text = false } = {}) {
  if (!connected()) throw new DriveError('Googleへの再接続が必要です。', { status: 401 });
  const u = new URL(DRIVE_ORIGIN + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, v);
  let r;
  try { r = await fetch(u, { method, credentials: 'omit', cache: 'no-store', headers: { Authorization: `Bearer ${token}`, ...(type ? { 'Content-Type': type } : {}) }, body }); } catch { throw new DriveError('Google Driveにつながりませんでした。'); }
  if (r.ok) try { return await (text ? r.text() : r.json()); } catch { throw new DriveError('Google Driveの応答が途中で切れました。'); }
  const e = (await r.json().catch(() => null))?.error, reason = e?.errors?.[0]?.reason ?? '', retry = r.status === 429 || r.status >= 500 || RETRY.includes(reason);
  if (r.status === 401) forget();
  throw new DriveError(r.status === 401 ? 'Googleへの再接続が必要です。' : reason === 'storageQuotaExceeded' ? 'Google Driveの空き容量が足りません。' : retry ? 'Google Driveが混み合っています。' : `Google Driveが受け付けませんでした（${r.status}${reason ? ` ${reason}` : ''}）。`,
    { status: r.status, reason, wait: retry ? Math.max(1, Number(r.headers.get('Retry-After')) || 0) * 1000 : 0 });
}
/** 本人を区別する番号だけを取る。名前やアドレスは要求しない。 */
export const account = async () => { const id = (await call('GET', '/drive/v3/about', { query: { fields: 'user(permissionId)' } })).user?.permissionId; if (!id) throw new DriveError('接続先を確かめられなかったため、止めました。', { reason: 'unknownAccount' }); return id; };
export const startToken = async () => (await call('GET', '/drive/v3/changes/startPageToken')).startPageToken;
export const list = (pageToken) => call('GET', '/drive/v3/files', { query: { spaces: SPACE, pageSize: 1000, pageToken, fields: 'nextPageToken,files(id,name)' } });
export const changes = (pageToken) => call('GET', '/drive/v3/changes', { query: { spaces: SPACE, pageSize: 1000, pageToken, fields: 'nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name))' } });
export const newIds = async (count) => (await call('GET', '/drive/v3/files/generateIds', { query: { count, space: SPACE, type: 'files' } })).ids;
export const read = (id) => call('GET', `/drive/v3/files/${encodeURIComponent(id)}`, { query: { alt: 'media' }, text: true });
/** 番号を先に決めて作る。同じ番号の再送は409になり、二重に作られない。 */
export function create(id, name, content) {
  const b = `keikan-${crypto.randomUUID()}`, part = (type, x) => `--${b}\r\nContent-Type: ${type}\r\n\r\n${x}\r\n`;
  return call('POST', '/upload/drive/v3/files', { query: { uploadType: 'multipart', fields: 'id' }, type: `multipart/related; boundary=${b}`,
    body: `${part('application/json; charset=UTF-8', JSON.stringify({ id, name, parents: [SPACE], mimeType: 'application/json' }))}${part('application/json; charset=UTF-8', content)}--${b}--` });
}
