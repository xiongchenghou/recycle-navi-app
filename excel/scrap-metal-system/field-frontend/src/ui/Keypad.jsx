import { useT } from '../Locale.jsx';
import { fastPress } from '../fastPress.mjs';
import {translate} from '../i18n.mjs';

// ⌫ icon (38 on the keypads, 36 on the C-V6 分類番号 keys).
export function Backspace({ size = 38 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 5.5H9.2L3 12l6.2 6.5H21z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/></svg>;
}

// Weight keypad (C-Weight: クリア row + 7-9 … . 0 ⌫) or, with decimal={false}, the 車号 keypad
// (C-V1: 7-9 … クリア 0 ⌫). onKey receives '0'–'9' or '.'. `zeros` (大秤, whole kg — S3-Big-Start):
// the weight layout with 「00」 in place of the decimal point; onKey then receives '00'.
// `disabled` (read-only pages): every key is off and nothing is typed.
export function Keypad({ onKey, onClear, onBackspace, decimal = true, zeros = false, disabled = false, locale }) {
  const inherited = useT();
  const t = locale ? value=>translate(value,locale) : inherited;
  const press = action => disabled ? { disabled: true } : fastPress(action);
  const digit = key => <button key={key} type="button" className="c-key" {...press(() => onKey(key))}>{key}</button>;
  const clear = <button key="clear" type="button" className="c-key" data-fn="" data-clear="" aria-label={t('全部消す')} {...press(onClear)}>{t('クリア')}</button>;
  const back = <button key="back" type="button" className="c-key" data-fn="" aria-label={t('1文字消す')} {...press(onBackspace)}><Backspace/></button>;
  const rows = ['7', '8', '9', '4', '5', '6', '1', '2', '3'].map(digit);
  return <section className="c-keypad" aria-label={t('数字キー')} data-layout={decimal ? 'decimal' : 'integer'}>
    {decimal
      ? [clear, ...rows, zeros ? <button key="00" type="button" className="c-key" data-zeros="" aria-label="00" {...press(() => onKey('00'))}>00</button>
        : <button key="dot" type="button" className="c-key" data-dot="" aria-label={t('小数点')} {...press(() => onKey('.'))}>.</button>, digit('0'), back]
      : [...rows, clear, digit('0'), back]}
  </section>;
}
