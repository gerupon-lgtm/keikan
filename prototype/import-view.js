// ファイルから契約を追加する画面。読む、確かめる、追加するの順に進める。
import { formatYen, isoToField } from './dates.js?v=trial-0.3.1';
import { LIMIT, readContracts } from './import.js?v=trial-0.3.1';
import { readTable } from './sheet.js?v=trial-0.3.1';
/** 読んだ内容は、追加するまでこの画面の中だけに置く。 */
let S = null;
export const forgetFile = () => { S = null; };
export async function openFile(file, ctx) {
  S = { name: file.name, items: [], error: '' };
  try { Object.assign(S, readContracts(await readTable(file.name, await file.arrayBuffer()), ctx)); } catch (e) { S.error = e.message; }
}
export const selectRow = (line, on) => { const x = S?.items.find((i) => i.line === line); if (x && !x.errors.length) x.on = on; };
export const selectSame = (on) => S?.items.forEach((x) => { if (x.same && !x.errors.length) x.on = on; });
export const chosen = () => S?.items.filter((x) => x.on) ?? [];

function about(c) {
  const out = [`${c.direction === 'pay' ? '支払' : '受取'}・${c.cycle === 'year' ? '毎年' : '毎月'}・${formatYen(c.amount)}`];
  if (c.payFirst) out.push(`最初の${c.direction === 'pay' ? '支払' : '受取'}日 ${isoToField(c.payFirst)}${c.payMonthEnd ? '（毎回月末）' : ''}${c.payShift === 'none' ? '' : c.payShift === 'before' ? '（休日は直前の平日）' : '（休日は直後の平日）'}`);
  if (c.deadline) out.push(`申込期限 ${isoToField(c.deadline)}`);
  if (c.endDate) out.push(`契約終了日 ${isoToField(c.endDate)}`);
  const n = [c.deadline && c.noticeDeadline && '申込期限', c.noticePay && (c.direction === 'pay' ? '支払日' : '受取日')].filter(Boolean);
  out.push(n.length ? `通知 ${n.join('・')}（${c.notifyTime}）` : '通知なし');
  return out;
}
export function importBody({ esc }) {
  const top = '<div class="head"><h1>ファイルから追加</h1></div>';
  const step1 = `<section class="card"><h2>1　ひな形に書く</h2><p class="note">Excelのひな形に、1行に1件ずつ書きます。契約名のほかは、空欄でもかまいません。書き方と記入例も入っています。Googleスプレッドシートで開いて書いた場合は、Excel形式（.xlsx）で保存してください。</p><a class="btn linkbtn" id="template" href="./keikan-import.xlsx?v=trial-0.3.1" download="ケイカン_契約の取り込み.xlsx">ひな形をダウンロード</a></section>`;
  const step2 = `<section class="card"><h2>2　書いたファイルを選ぶ</h2><p class="note">読み込むだけでは登録しません。次に内容を確かめられます。ファイルは、この端末の中だけで読みます。一度に${LIMIT}件まで。CSVも使えます。</p><label class="btn main filepick">${S ? '別のファイルを選ぶ' : 'ファイルを選ぶ'}<input type="file" id="import-file" accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"></label>${S ? `<p class="note" style="margin:10px 0 0;overflow-wrap:anywhere">${esc(S.name)}</p>` : ''}${S?.error ? `<p class="warn" role="alert" id="import-error">${esc(S.error)}</p>` : ''}</section>`;
  if (!S || S.error) return `${top}${step1}${step2}`;
  const bad = S.items.filter((x) => x.errors.length), same = S.items.filter((x) => x.same && !x.errors.length), on = chosen().length;
  // 直す必要のある行を先に見せる。
  const rows = [...bad, ...S.items.filter((x) => !x.errors.length)].map((x) => `<li class="irow" data-line="${x.line}">${x.errors.length ? '<span class="mark late-text" aria-hidden="true">！</span>' : `<input type="checkbox" id="i${x.line}" data-import="${x.line}" ${x.on ? 'checked' : ''}>`}<div><label ${x.errors.length ? '' : `for="i${x.line}"`}><b>${esc(x.contract.name || '（契約名なし）')}</b> <small class="num">${x.line}行目</small>${x.same ? ' <span class="badge wait">同じ名前が登録済み</span>' : x.again ? ' <span class="badge wait">ファイル内に同じ名前</span>' : ''}</label>${x.errors.length ? `<ul class="errs">${x.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : `<p class="note num" style="margin:2px 0 0">${about(x.contract).map(esc).join('<br>')}</p>`}</div></li>`).join('');
  const step3 = `<section class="card" id="import-check"><h2>3　確かめて追加する</h2><p>読み取った契約　${S.items.length}件${bad.length ? `　<span class="badge late">書き直しが必要 ${bad.length}件</span>` : ''}</p>
    ${bad.length ? '<p class="note">書き直しが必要な行は、追加しません。ファイルを直して選び直すか、ほかの行だけを先に追加できます。</p>' : ''}
    ${same.length ? `<p class="note">登録済みの契約と同じ名前の${same.length}件は、二重に登録しないよう外してあります。別の契約なら選んでください。登録済みの内容は書き換えません。</p>${same.length > 1 ? '<div class="btns" style="margin-bottom:12px"><button class="btn small" data-act="import-same" data-on="1">同じ名前もすべて選ぶ</button><button class="btn small" data-act="import-same">すべて外す</button></div>' : ''}` : ''}
    ${S.unknown.length ? `<p class="note">使わなかった列：${esc(S.unknown.slice(0, 5).join('、'))}${S.unknown.length > 5 ? 'など' : ''}</p>` : ''}${S.missing.length ? `<p class="note">ファイルにない項目：${esc(S.missing.join('、'))}。空欄として扱います。</p>` : ''}
    <ul class="irows">${rows}</ul><div class="acts"><a class="btn linkbtn" href="#/">やめる</a><button class="btn main" data-act="import-add" ${on ? '' : 'disabled'}>${on}件を追加する</button></div></section>`;
  return `${top}${step2}${step3}`;
}
