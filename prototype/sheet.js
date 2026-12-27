// 表のファイル（.xlsx・CSV）を、文字の表として読む。通信も外部の部品も使わない。
export class SheetError extends Error {}
const MAX = 5 * 1024 * 1024, MAX_OPEN = 40 * 1024 * 1024;

export async function readTable(name, buffer) {
  if (buffer.byteLength > MAX) throw new SheetError('ファイルが大きすぎます。5MBまでのファイルを選んでください。');
  const b = new Uint8Array(buffer);
  if (b[0] === 0x50 && b[1] === 0x4b) return readXlsx(b);
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new SheetError('古い形式のExcelか、パスワード付きのファイルです。パスワードを外し、「Excelブック（.xlsx）」で保存し直してください。');
  if (!/\.(csv|tsv|txt)$/i.test(name)) throw new SheetError('Excel（.xlsx）かCSVのファイルを選んでください。');
  return readCsv(decode(b));
}
/** ExcelのCSVはShift_JISのことがある。UTF-8として読めなければ切り替える。 */
function decode(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('shift_jis').decode(b); }
}
export function readCsv(text) {
  const s = text.replace(/^\uFEFF/, ''), first = s.split(/\r?\n/, 1)[0], sep = first.includes('\t') && !first.includes(',') ? '\t' : ',';
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return { rows, date1904: false };
}

// ---- xlsx（中身はzipで固めたXML） ----
const broken = () => new SheetError('ファイルを読み取れませんでした。Excelで開き直し、保存してからお試しください。');
function entries(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out = new Map();
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw broken();
    const nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    out.set(new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)), { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), start: at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true) });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
async function inflate(b, e) {
  const data = b.subarray(e.start, e.start + e.size);
  if (e.method === 0) return new TextDecoder().decode(data);
  if (e.method !== 8) throw broken();
  const r = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), d = new TextDecoder(); let total = 0, text = '';
  for (;;) {
    const { done, value } = await r.read();
    if (done) return text + d.decode();
    // 小さく固めた巨大なファイルで、端末が止まらないようにする。
    if ((total += value.length) > MAX_OPEN) { r.cancel(); throw new SheetError('表が大きすぎます。契約の表だけのファイルにしてください。'); }
    text += d.decode(value, { stream: true });
  }
}
const text = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[n] ?? m)).replace(/_x([\dA-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const attr = (tag, k) => { const m = new RegExp(`\\s${k}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag); return m ? text(m[2] ?? m[3]) : undefined; };
/** 文字の部分だけをつなぐ。Excelが付けるふりがな（rPh）は除く。 */
const strings = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => text(m[1])).join('');
async function readXlsx(b) {
  try {
    const zip = entries(b), open = async (p) => (zip.has(p) ? (await inflate(b, zip.get(p))).replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1') : null);
    const book = await open('xl/workbook.xml'), rels = await open('xl/_rels/workbook.xml.rels');
    if (!book || !rels) throw broken();
    const sheets = [...book.matchAll(/<sheet\b[^>]*>/g)].map(([t]) => ({ name: attr(t, 'name'), rid: attr(t, '[\\w]+:id') })), pick = sheets.find((x) => x.name === '契約') ?? sheets[0];
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map(([t]) => t).find((t) => attr(t, 'Id') === pick?.rid), target = rel && attr(rel, 'Target');
    const xml = target && await open(target.startsWith('/') ? target.slice(1) : `xl/${target}`.replace(/[^/]+\/\.\.\//g, ''));
    if (!xml) throw broken();
    const shared = [...((await open('xl/sharedStrings.xml')) ?? '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => strings(m[1] ?? ''));
    const rows = []; let last = 0;
    for (const m of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const n = Number(attr(m[1], 'r')) || last + 1, row = []; last = n;
      let col = -1;
      for (const c of (m[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /^[A-Z]+/.exec(attr(c[1], 'r') ?? '')?.[0], type = attr(c[1], 't'), body = c[2] ?? '', v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1];
        col = ref ? [...ref].reduce((a, x) => a * 26 + x.charCodeAt(0) - 64, 0) - 1 : col + 1;
        if (col > 200) continue;
        // 計算や入力で得た数値は数のまま渡し、日付や時刻としての読み方は列の側で決める。
        row[col] = type === 's' ? shared[+v] ?? '' : type === 'inlineStr' ? strings(body) : v === undefined ? '' : type === 'b' ? (v === '1' ? 'はい' : 'いいえ') : !type || type === 'n' ? Number(v) : text(v);
      }
      if (n <= 20000) rows[n - 1] = row;
    }
    return { rows: Array.from(rows, (r) => Array.from(r ?? [], (x) => x ?? '')), date1904: /<workbookPr\b[^>]*date1904\s*=\s*["'](1|true)["']/.test(book) };
  } catch (e) { throw e instanceof SheetError ? e : broken(); }
}
