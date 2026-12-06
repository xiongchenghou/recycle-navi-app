// a11y: 残存する jsx-a11y 警告は意図的に許容 — 分類番号テンキーピッカー(plate-popup-close 相互排他制御)のため、div クリックの機械的変換は挙動を壊すリスクがある。
import { useState, useEffect, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { filterPlateClass, explainPlateClassInput, VALID_PLATE_CLASS_LETTERS } from '../utils/plateValidation';
import { useI18n } from '../i18n/useI18n';

interface ClassNumPadProps {
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  size?: 'sm' | 'md';
  error?: boolean;
  className?: string;
  onEnterConfirm?: () => void;
}

/** 分類番号用キーパッド — 数字 0-9 + 英字 A,C,F,H,K,L,M,P,X,Y（国土交通省ルール） */
export default function ClassNumPad({
  value,
  onChange,
  maxLength = 3,
  placeholder,
  size = 'sm',
  error,
  className,
  onEnterConfirm,
}: ClassNumPadProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  /**
   * 打ち間違いの理由。この部品は `error?: boolean` を受け取るのに**表示する場所が無く**、
   * 不正な字は黙って消えていた（PlateCard 側と同じ穴。文言も同じ関数から取る）。
   */
  const [hint, setHint] = useState('');
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => { setDraft(value); }, [value]);

  const saveAndClose = useCallback(() => {
    onChange(draftRef.current);
    setOpen(false);
  }, [onChange]);

  const openPopup = useCallback(() => {
    window.dispatchEvent(new Event('plate-popup-close'));
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const pw = 240, ph = 420;
      let left = rect.left + rect.width / 2 - pw / 2;
      let top = rect.bottom + 6;
      if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
      if (left < 8) left = 8;
      if (top + ph > window.innerHeight - 8) { top = rect.top - ph - 6; if (top < 8) top = 8; }
      setPos({ top, left });
    }
    setDraft(value);
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [value]);

  const confirm = useCallback(() => {
    onChange(draft);
    setOpen(false);
  }, [draft, onChange]);

  // Listen for plate-popup-close from other pickers → save & close
  useEffect(() => {
    if (!open) return;
    const handler = () => saveAndClose();
    window.addEventListener('plate-popup-close', handler);
    return () => window.removeEventListener('plate-popup-close', handler);
  }, [open, saveAndClose]);

  // Click outside → save & close
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (popupRef.current?.contains(t)) return;
      saveAndClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, saveAndClose]);

  // Keyboard: Escape/Enter only (input handles the rest natively)
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        saveAndClose();
      } else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        confirm();
        onEnterConfirm?.();
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [open, confirm, saveAndClose, onEnterConfirm]);

  const press = (ch: string) => {
    setDraft(d => {
      const next = filterPlateClass(d + ch);
      const accepted = next.length <= maxLength ? next : d;
      // 押したのに増えなかったら、なぜ増えなかったのかを言う
      const rawHint = explainPlateClassInput(d + ch);
      setHint(accepted === d && rawHint ? t(rawHint.key, rawHint.params) : '');
      return accepted;
    });
    inputRef.current?.focus();
  };
  const backspace = () => { setDraft(d => d.slice(0, -1)); setHint(''); inputRef.current?.focus(); };
  const clear = () => { setDraft(''); setHint(''); setTimeout(() => inputRef.current?.focus(), 0); };

  const LETTERS = VALID_PLATE_CLASS_LETTERS.split('');
  const isSm = size === 'sm';

  const digitBtn = 'flex items-center justify-center rounded-xl font-bold text-lg bg-surface-alt text-content border border-line hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:border-blue-400 transition-all active:scale-95 select-none shadow-sm';
  const letterBtn = 'flex items-center justify-center rounded-lg font-bold text-sm border border-line transition-all active:scale-95 select-none shadow-sm';

  return (
    <div ref={triggerRef} className="relative inline-block">
      <button
        type="button"
        onClick={openPopup}
        data-class-numpad
        className={`${isSm ? 'max-md:min-h-touch md:h-[30px] min-w-[56px] px-2 text-sm' : 'max-md:min-h-touch md:h-[36px] min-w-[60px] px-3 text-base'} inline-flex items-center justify-center gap-0.5 rounded-md border text-center transition-all outline-none cursor-pointer ${
          error
            ? 'border-red-400 focus:border-red-400'
            : open
              ? 'border-blue-500 ring-2 ring-blue-500 bg-white dark:bg-gray-800'
              : 'border-line hover:border-blue-400 bg-surface-input'
        } text-content ${className || ''}`}
      >
        {value ? (
          <span className="font-semibold tabular-nums">{value}</span>
        ) : (
          <span className="text-content-tertiary text-xs">{placeholder ?? t('plateUi.classShort')}</span>
        )}
        <svg className={`${isSm ? 'w-2 h-2' : 'w-2.5 h-2.5'} text-content-tertiary shrink-0 ml-0.5`} viewBox="0 0 10 10" fill="currentColor">
          <rect x="0" y="0" width="4" height="4" rx="0.5" />
          <rect x="6" y="0" width="4" height="4" rx="0.5" />
          <rect x="0" y="6" width="4" height="4" rx="0.5" />
          <rect x="6" y="6" width="4" height="4" rx="0.5" />
        </svg>
      </button>

      {open && ReactDOM.createPortal(
        <div
          ref={popupRef}
          role="dialog"
          aria-label={t('plateUi.numberInput')}
          data-class-numpad
          className="fixed z-[9999] w-[240px] bg-surface-card rounded-2xl shadow-2xl border border-line overflow-hidden"
          style={{ top: pos.top, left: pos.left }}
          onPointerDown={e => {
            // Allow native interaction for the input; prevent blur for everything else
            if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault();
          }}
        >
          {/* Editable input + clear button */}
          <div className="px-3 pt-3 pb-2 relative">
            <input
              ref={inputRef}
              value={draft}
              onChange={e => {
                const raw = e.target.value;
                setDraft(filterPlateClass(raw).slice(0, maxLength));
                const rawHint = explainPlateClassInput(raw);
                setHint(rawHint ? t(rawHint.key, rawHint.params) : '');
              }}
              placeholder={t('plateUi.classNumber')}
              maxLength={maxLength}
              className="w-full text-center font-mono font-black text-2xl tracking-[0.25em] text-content tabular-nums rounded-xl bg-surface-alt border border-line min-h-[44px] max-md:min-h-touch px-3 pr-8 outline-none focus:ring-2 focus:ring-green-400 focus:border-green-400 placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-content-tertiary"
            />
            {draft && (
              <button
                onClick={e => { e.preventDefault(); e.stopPropagation(); clear(); }}
                className="absolute right-5 top-1/2 -translate-y-1/2 w-5 h-5 max-md:w-touch max-md:h-touch flex items-center justify-center rounded-full text-content-tertiary hover:text-content hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                title={t('plateUi.clear')}
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" /></svg>
              </button>
            )}
            {hint && (
              <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-[11px] leading-tight text-center">
                {hint}
              </div>
            )}
          </div>

          {/* Number grid 3x4 */}
          <div className="px-3 pb-1.5">
            <div className="grid grid-cols-3 gap-1.5">
              {['1','2','3','4','5','6','7','8','9'].map(d => (
                <button
                  key={d}
                  onClick={e => { e.preventDefault(); press(d); }}
                  className={`${digitBtn} h-10 max-md:h-touch`}
                >
                  {d}
                </button>
              ))}
              <button
                onClick={e => { e.preventDefault(); clear(); }}
                className="h-10 max-md:h-touch flex items-center justify-center rounded-xl font-bold text-sm text-red-500 border border-line bg-surface-alt hover:bg-red-50 dark:hover:bg-red-900/20 transition-all active:scale-95 select-none shadow-sm"
              >
                AC
              </button>
              <button
                onClick={e => { e.preventDefault(); press('0'); }}
                className={`${digitBtn} h-10 max-md:h-touch`}
              >
                0
              </button>
              <button
                onClick={e => { e.preventDefault(); backspace(); }}
                className="h-10 max-md:h-touch flex items-center justify-center rounded-xl text-amber-600 dark:text-amber-400 border border-line bg-surface-alt hover:bg-amber-50 dark:hover:bg-amber-900/20 transition-all active:scale-95 select-none shadow-sm"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9.75L14.25 12m0 0l2.25 2.25M14.25 12l2.25-2.25M14.25 12L12 14.25m-2.58 4.92l-6.375-6.375a1.125 1.125 0 010-1.59L9.42 4.83c.211-.211.498-.33.796-.33H19.5a2.25 2.25 0 012.25 2.25v10.5a2.25 2.25 0 01-2.25 2.25h-9.284c-.298 0-.585-.119-.796-.33z" />
                </svg>
              </button>
            </div>
          </div>

          {/* Letter buttons: A,C,F,H,K,L,M,P,X,Y */}
          <div className="px-3 pb-2">
            <div className="text-[9px] font-medium text-content-tertiary mb-1 text-center tracking-wider">{t('plateUi.classLetters')}</div>
            <div className="grid grid-cols-5 gap-1">
              {LETTERS.map(ch => (
                <button
                  key={ch}
                  onClick={e => { e.preventDefault(); press(ch); }}
                  className={`${letterBtn} h-8 max-md:h-touch ${
                    draft.includes(ch)
                      ? 'bg-blue-500 text-white border-blue-500'
                      : 'bg-surface-alt text-content hover:bg-indigo-50 dark:hover:bg-indigo-900/20 hover:border-indigo-400'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>

          {/* Confirm */}
          <div className="px-3 pb-3">
            <button
              onClick={e => { e.preventDefault(); confirm(); }}
              className="w-full h-10 max-md:h-touch rounded-xl font-bold text-sm text-white bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 active:scale-[0.98] transition-all shadow-md select-none flex items-center justify-center gap-1.5"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
              </svg>
              {t('plateUi.confirm')}
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
