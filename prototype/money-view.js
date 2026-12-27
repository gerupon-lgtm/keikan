// 金額の画面。月別（12か月）と年別（5年）を切り替え、選んだ期間の内訳を見せる。
import { formatYen, isoToField } from './dates.js?v=trial-0.3.1';
import { addMonths, leftOut, monthRanges, rate, summarize, yearOf, yearRanges } from './money.js?v=trial-0.3.1';
const yen = (n) => formatYen(String(Math.abs(n))), signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${yen(n)}`;
const jm = (m) => `${+m.slice(0, 4)}年${+m.slice(5)}月`;
const HEAD_KEY = 'keikan-year-head';
const savedHead = () => { try { const n = Number(localStorage.getItem(HEAD_KEY)); return n >= 1 && n <= 12 ? n : 1; } catch { return 1; } };
/** 画面を移っても、見ていた期間と選択を保つ。 */
const S = { unit: 'month', page: 0, side: null, pick: null, head: savedHead(), list: null };
export function moneyAct(b) {
  const { unit, page, side, pick, list } = b.dataset;
  if (unit) Object.assign(S, { unit, page: 0, pick: null, list: null });
  if (page) Object.assign(S, { page: page === '0' ? 0 : S.page + Number(page), pick: null, list: null });
  if (side) S.side = side;
  if (pick) Object.assign(S, { pick, list: null });
  if (list) S.list = S.list === list ? null : list;
  return `[data-act=money]${[['unit', unit], ['page', page], ['side', side], ['pick', pick], ['list', list]].filter(([, v]) => v).map(([k, v]) => `[data-${k}="${v}"]`).join('')}`;
}
export function setHead(n) { Object.assign(S, { head: n, page: 0, pick: null }); try { localStorage.setItem(HEAD_KEY, String(n)); } catch { /* 選んだ月を覚えられなくても、今の表示には使える */ } }

/** 1月始まりは「年」、それ以外は「年度」と呼ぶ。 */
const YEAR = () => (S.head === 1 ? '年' : '年度');
const NAME = { pay: '支払', receive: '受取', net: '差引' };
export function moneyBody(contracts, { esc, today }) {
  const now = today.slice(0, 7), year = yearOf(now, S.head), byMonth = S.unit === 'month';
  const ranges = byMonth ? monthRanges(addMonths(now, S.page * 12)) : yearRanges(year - 1 + S.page * 5, 5, S.head);
  const list = summarize(contracts, ranges, today), out = leftOut(contracts), here = byMonth ? now : String(year);
  const sides = ['pay', 'receive'].filter((k) => contracts.some((c) => c.direction === k));
  if (sides.length === 2) sides.push('net');
  const side = sides.includes(S.side) ? S.side : sides[0] ?? 'pay', of = (r, k = side) => (k === 'net' ? r.receive.total - r.pay.total : r[k].total), show = (n, k = side) => (k === 'net' ? signed(n) : yen(n));
  const sum = (k) => list.reduce((a, r) => a + of(r, k), 0), max = Math.max(1, ...list.map((r) => Math.abs(of(r))));
  const cur = list.find((r) => r.key === S.pick) ?? list.find((r) => r.key === here) ?? list[0];
  const label = (r) => (byMonth ? jm(r.key) : r.key + YEAR()), span = `${jm(ranges[0].from)}〜${jm(ranges.at(-1).to)}`;
  const tabs = `<div class="tabs" role="group" aria-label="集計の単位">${[['month', '月別'], ['year', '年別']].map(([k, t]) => `<button data-act="money" data-unit="${k}" aria-pressed="${S.unit === k}">${t}</button>`).join('')}</div>`;
  const step = `<div class="period"><button class="btn" data-act="money" data-page="-1" aria-label="前の${byMonth ? '12か月' : '5年'}">‹</button><b class="num" id="money-span">${span}</b><button class="btn" data-act="money" data-page="1" aria-label="次の${byMonth ? '12か月' : '5年'}">›</button>${S.page ? '<button class="btn small" data-act="money" data-page="0">今に戻る</button>' : ''}</div>`;
  const top = `<div class="head"><h1>金額</h1><span class="grow"></span>${tabs}</div>${step}`;
  if (!contracts.length) return `${top}<div class="card empty"><p>まだ契約がありません。<br>契約を登録すると、月や年の合計が出ます。</p><a class="btn main linkbtn" href="#/new">契約を追加</a></div>`;
  const cards = `<div class="sums" role="group" aria-label="集計する金額">${sides.map((k) => `<button data-act="money" data-side="${k}" data-tone="${k}" aria-pressed="${side === k}"><span>${NAME[k]}予定</span><b class="num">${show(sum(k), k)}</b></button>`).join('')}</div>`;
  let shown = '';
  const bars = list.map((r) => {
    // 月別では、年が変わるところだけ年を付ける。
    const y = r.key.slice(0, 4), t = byMonth ? `${y !== shown ? `<small>${+y}年</small>` : ''}${+r.key.slice(5)}月` : r.key + YEAR(), v = of(r);
    shown = y;
    return `<li><button class="bar" data-act="money" data-pick="${r.key}" aria-pressed="${r === cur}" aria-label="${label(r)}　${show(v)}"><span class="when">${t}${r.key === here ? '<em>今</em>' : ''}</span><span class="track"><i data-tone="${side === 'net' ? (v < 0 ? 'pay' : 'receive') : side}" style="width:${v ? Math.max(1.5, Math.abs(v) / max * 100).toFixed(1) : 0}%"></i></span><span class="num">${show(v)}</span></button></li>`;
  }).join('');
  const r8 = rate(contracts, today), perYear = side === 'net' ? r8.receive - r8.pay : r8[side], perMonth = Math.round(perYear / 12), about = perYear % 12 ? '約' : '';
  const head = byMonth ? '' : `<div class="f headpick"><label for="year-head">1年の始まり</label><select id="year-head">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${S.head === i + 1 ? 'selected' : ''}>${i + 1}月</option>`).join('')}</select></div>`;
  const chart = `<section class="card"><h2>${byMonth ? '月別' : '年別'}の${NAME[side]}予定</h2>${head}<ul class="bars">${bars}</ul><p class="note" style="margin:12px 0 0">今の契約の目安　月額換算 ${about}${show(perMonth)}・年額換算 ${show(perYear)}</p></section>`;
  const sides2 = side === 'net' ? ['pay', 'receive'] : [side], rows = cur.rows.filter((x) => sides2.includes(x.contract.direction));
  const state = (x) => {
    const word = x.contract.direction === 'pay' ? '支払' : '受取', d = x.dates.filter(Boolean);
    if (!byMonth && x.count > 1) return `${x.count}回${x.paid ? `・うち${word}済み${x.paid}回` : ''}`;
    if (!d.length) return '日付の登録なし';
    return `${isoToField(d[0]).slice(5)}　${x.paid ? `${word}済み` : d[0] === today ? `今日が${word}日` : d[0] > today ? `${word}予定` : x.left ? `${word}が未確認` : '予定日を過ぎました'}`;
  };
  const tri = sides2.filter((k) => cur[k].total || sides2.length === 1).map((k) => `<dl class="tri3">${sides2.length > 1 ? `<div class="side">${NAME[k]}</div>` : ''}<div><dt>総額</dt><dd class="num">${yen(cur[k].total)}</dd></div><div><dt>${NAME[k]}済み</dt><dd class="num">${yen(cur[k].paid)}</dd></div><div><dt>残り</dt><dd class="num">${yen(cur[k].left)}</dd></div></dl>`).join('');
  const detail = `<section class="card" id="money-detail"><h2>${label(cur)}の内訳　<span class="badge">${rows.length}件</span></h2>${byMonth ? '' : `<p class="note num">${jm(cur.from)}〜${jm(cur.to)}</p>`}${tri}
    ${rows.length ? `<ul class="rows plain">${rows.map((x) => `<li><button class="row" data-open="${x.contract.id}"><span class="l"><span class="name">${esc(x.contract.name)}</span><small class="num">${state(x)}</small></span><span class="r"><b class="num">${yen(x.total)}</b>${side === 'net' ? `<small>${x.contract.direction === 'pay' ? '支払' : '受取'}</small>` : ''}</span></button></li>`).join('')}</ul>` : '<p class="note" style="margin:12px 0 0">この期間の予定はありません。</p>'}</section>`;
  const miss = [['amount', '金額が未入力', out.amount], ['date', '毎年の契約で、支払・受取日が未入力', out.date]].filter(([, , l]) => l.length);
  const missing = miss.length ? `<section class="card"><h2>集計に入っていない契約</h2>${miss.map(([k, t, l]) => `<div class="missing"><button class="btn small" data-act="money" data-list="${k}" aria-expanded="${S.list === k}">${t}　${l.length}件</button>${S.list === k ? `<ul class="rows plain">${l.map((c) => `<li><button class="row" data-open="${c.id}"><span class="name">${esc(c.name)}</span></button></li>`).join('')}</ul>` : ''}</div>`).join('')}</section>` : '';
  const rules = `<section class="card"><details><summary>金額の数え方</summary><ul class="log"><li>今の契約の内容で、支払・受取日のある月に入れています。過去の月も、今の金額で計算します。</li><li>契約終了日の後は入れません。更新して続ける場合は、終了日を変えると反映します。</li><li>土日・祝日で日付が動くときは、動いた後の月に入れます。</li><li>毎月の契約で日付がないものは、登録した月から毎月1回として入れます。</li><li>「残り」は、通知がオンの契約なら「済み」にするまで残ります。オフの契約は、予定日を過ぎると外れます。</li></ul></details></section>`;
  return `${top}${cards}<div class="split"><div>${chart}</div><div>${detail}${missing}</div></div>${rules}`;
}
