// 日付欄と時刻欄。手入力と端末の選択画面を併用する。
import { formatDateTyping, formatDatePaste, formatTimeTyping, formatTimePaste, parseDateField, parseTimeField, isoToField } from './dates.js?v=trial-0.1.0';
const SELECT_DELAY = 50; // 実機で調整する待ち時間（ミリ秒）

export function attachPickerField(root) {
  const text = root.querySelector('input[type=text]');
  const picker = root.querySelector('.picker');
  const isDate = picker.type === 'date';
  const typing = isDate ? formatDateTyping : formatTimeTyping;
  const paste = isDate ? formatDatePaste : formatTimePaste;
  const parse = isDate ? parseDateField : parseTimeField;
  let timer = 0, composing = false, firstTap = false;

  const cancel = () => { clearTimeout(timer); timer = 0; };
  const plan = () => { cancel(); timer = setTimeout(() => { timer = 0; if (document.activeElement === text && !composing) text.select(); }, SELECT_DELAY); };
  const changed = () => text.dispatchEvent(new CustomEvent('fieldchange', { bubbles: true }));

  text.addEventListener('pointerdown', () => { firstTap = document.activeElement !== text; if (firstTap) return;
    cancel();
    // 全選択のままだと再タップで位置が決まらない端末があるため、先に選択を外す。
    if (text.selectionStart !== text.selectionEnd) text.setSelectionRange(text.value.length, text.value.length);
  });
  text.addEventListener('focus', plan);
  text.addEventListener('click', () => { if (firstTap) plan(); firstTap = false; });
  text.addEventListener('blur', cancel);
  text.addEventListener('keydown', cancel);
  text.addEventListener('compositionstart', () => { composing = true; cancel(); });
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
    cancel();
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
