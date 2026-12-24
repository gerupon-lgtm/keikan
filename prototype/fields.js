// 数字の欄の全選択と、日付欄・時刻欄。手入力と端末の選択画面を併用する。
import { formatDateTyping, formatDatePaste, formatTimeTyping, formatTimePaste, parseDateField, parseTimeField, isoToField } from './dates.js?v=trial-0.2.0';
const SELECT_DELAY = 50; // 実機で調整する待ち時間（ミリ秒）

let lastPointer = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || lastPointer; }, true);

/**
 * 欄を触ると全体を選ぶ。もう一度触ると、触った位置から直せる。
 * 指で触ったときに端末の文字選択を使うと、コピーなどのメニューが出る。
 * そのため見た目だけ全選択にし、次の入力で全体を置き換える。マウスとキーボードでは端末の選択を使う。
 * onInput より先に登録し、置き換え後の値を渡す。
 */
export function attachSelectAll(text) {
  let timer = 0, armed = false, old = '', firstTap = false;
  const cancel = () => { clearTimeout(timer); timer = 0; };
  const disarm = () => { cancel(); armed = false; text.classList.remove('all'); };
  const touch = () => lastPointer !== 'mouse';
  const toEnd = () => text.setSelectionRange(text.value.length, text.value.length);
  function arm() {
    cancel();
    if (document.activeElement !== text || !text.value) return;
    if (!touch()) { timer = setTimeout(() => { timer = 0; if (document.activeElement === text) text.select(); }, SELECT_DELAY); return; }
    const css = getComputedStyle(text), g = document.createElement('canvas').getContext('2d');
    g.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    text.style.setProperty('--w', `${Math.ceil(g.measureText(text.value).width) + 2}px`);
    toEnd();
    old = text.value; armed = true;
    text.classList.add('all');
  }
  const replace = (e) => {
    if (!armed || e.isComposing) return;
    const now = text.value, prev = old;
    disarm();
    if (e.inputType?.startsWith('delete')) text.value = '';
    else if (now.startsWith(prev)) text.value = now.slice(prev.length);
    else return;
    toEnd();
  };
  text.addEventListener('pointerdown', () => {
    firstTap = document.activeElement !== text;
    if (firstTap) return;
    disarm();
    // 全選択のままだと再タップで位置が決まらない端末があるため、先に選択を外す。
    if (text.selectionStart !== text.selectionEnd) toEnd();
  });
  text.addEventListener('focus', () => { if (!firstTap || !touch()) arm(); });
  text.addEventListener('click', () => { if (firstTap) arm(); firstTap = false; });
  text.addEventListener('blur', () => { firstTap = false; disarm(); });
  text.addEventListener('keydown', (e) => { cancel(); if (/^(Arrow|Home|End)/.test(e.key)) disarm(); });
  text.addEventListener('contextmenu', disarm); // 長押しは貼り付けのために端末の動作を残す
  text.addEventListener('input', replace);
  text.addEventListener('compositionend', replace);
  return disarm;
}

export function attachPickerField(root) {
  const text = root.querySelector('input[type=text]');
  const picker = root.querySelector('.picker');
  const isDate = picker.type === 'date';
  const typing = isDate ? formatDateTyping : formatTimeTyping;
  const paste = isDate ? formatDatePaste : formatTimePaste;
  const parse = isDate ? parseDateField : parseTimeField;
  let composing = false;
  const cancel = attachSelectAll(text);

  const changed = () => text.dispatchEvent(new CustomEvent('fieldchange', { bubbles: true }));

  text.addEventListener('compositionstart', () => { composing = true; });
  text.addEventListener('compositionend', () => { composing = false; tidy(typing); });

  function tidy(fn) {
    const before = text.value, next = fn(before);
    if (next !== before) {
      const caret = text.selectionStart ?? before.length;
      const atEnd = caret >= before.length;
      const digits = typing(before.slice(0, caret)).replace(/\D/g, '').length;
      text.value = next;
      let pos = next.length;
      if (!atEnd) { pos = 0; for (let k = 0; pos < next.length && k < digits; pos++) if (/\d/.test(next[pos])) k++; }
      if (document.activeElement === text) text.setSelectionRange(pos, pos);
    }
    changed();
  }
  text.addEventListener('input', (e) => {
    if (composing || e.isComposing) return;
    tidy(e.inputType === 'insertFromPaste' ? paste : typing);
  });

  picker.addEventListener('pointerdown', () => {
    cancel();
    const p = parse(text.value);
    picker.value = p.ok ? p.value : '';
  });
  picker.addEventListener('focus', () => { const p = parse(text.value); if (p.ok && picker.value !== p.value) picker.value = p.value; });
  picker.addEventListener('click', () => { try { picker.showPicker(); } catch { /* 標準の動作に任せる */ } });
  picker.addEventListener('change', () => {
    text.value = isDate ? isoToField(picker.value) : picker.value.slice(0, 5);
    changed();
  });
  return cancel;
}
