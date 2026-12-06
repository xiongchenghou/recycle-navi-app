// a11y: 残存する jsx-a11y 警告は意図的に許容 — かなピッカー(plate-popup-close 相互排他制御)のため、div クリックの機械的変換は挙動を壊すリスクがある。
import { useState, useEffect, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { PLATE_GHOST_BOX, isPlateSlotFilled } from '../utils/plateFace';
import { VALID_PLATE_KANA } from '../utils/plateValidation';
// 行分けは utils/kanaTable.ts が正本（VALID_PLATE_KANA から自動で作る）。
// 以前はここに手書きの写しが在り、PlateDetailPanel 側の並べ方と食い違っていた。
import { KANA_ROWS } from '../utils/kanaTable';
import { useI18n } from '../i18n/useI18n';
import { clampPopup } from '../utils/viewportFit';

/**
 * ポップアップの幅。手機だけ広げる。
 *
 * 48px の升目 5 個 + 隙間 + 行名 ≒ 284px なので、従来の 260px では
 * 指で押せる大きさにした途端にはみ出す。PC は 260px のまま（1px も変えない）。
 *
 * ⚠️ **この値は `calcPos` の中でだけ使い、描画も同じ値を使う。**
 * 幅を class 側にも書くと、位置計算とレンダリングで別々の幅を持つことになり、
 * 片方だけ直したときに静かにズレる（PlateCard で実際に起きた形）。
 */
const POPUP_W = { mobile: 320, pc: 260 };

interface KanaPickerProps {
  value: string;
  onSelect: (kana: string) => void;
  /** Size variant: sm for compact inline editors, md for modal forms */
  size?: 'sm' | 'md';
  /** Additional class for the trigger */
  className?: string;
  /** Error state */
  error?: boolean;
  /** Placeholder text */
  placeholder?: string;
  /**
   * 見た目の系統。既定の `boxed` は入力欄らしい枠（従来どおり・他画面は一切変わらない）。
   * `plate` はナンバーの面に溶け込む薄枠で、**空のときだけ点線のゴースト**になる。
   * PlateCard だけがこれを使う — かなだけ枠付きで他が「—」だと、
   * 「押せるのはかなだけ」に見えるため（大王 2026-08-15）。
   */
  variant?: 'boxed' | 'plate';
}

/**
 * Kana picker: input field with dropdown grid of valid plate hiragana.
 * Supports both direct keyboard input and click-to-select from grid.
 */
export default function KanaPicker({ value, onSelect, size = 'md', className, error, placeholder = 'あ', variant = 'boxed' }: KanaPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0, width: POPUP_W.pc });
  const triggerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const calcPos = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const ph = 340;
    // 手書きのクランプを共通の純関数へ。PlateCard で左クランプを 1 行書き落とし、
    // 375px でパネルの左 73px が永久に画面外になった（2026-08-16 実測）
    const { left, width } = clampPopup({
      triggerLeft: rect.left,
      popupW: window.innerWidth < 768 ? POPUP_W.mobile : POPUP_W.pc,
      viewportW: window.innerWidth,
    });
    let top = rect.bottom + 4;
    if (top + ph > window.innerHeight - 8) { top = rect.top - ph - 4; if (top < 8) top = 8; }
    setPos({ top, left, width });
  }, []);

  const openPopup = useCallback(() => {
    window.dispatchEvent(new Event('plate-popup-close'));
    calcPos();
    setOpen(true);
  }, [calcPos]);

  // Listen for plate-popup-close from other pickers → close
  useEffect(() => {
    if (!open) return;
    const handler = () => setOpen(false);
    window.addEventListener('plate-popup-close', handler);
    return () => window.removeEventListener('plate-popup-close', handler);
  }, [open]);

  // Click outside → close
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (popupRef.current && !popupRef.current.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    // Take only the last character (handles IME composing producing multiple chars)
    const ch = raw.slice(-1);
    if (!ch) {
      onSelect('');
      return;
    }
    // Accept only valid plate kana
    if (VALID_PLATE_KANA.includes(ch)) {
      onSelect(ch);
      setOpen(false);
      // Blur to dismiss mobile keyboard
      inputRef.current?.blur();
    } else if (/[\u3040-\u309F]/.test(ch)) {
      // Valid hiragana but not a plate kana — reject silently, keep current value
      e.target.value = value;
    } else {
      // Non-hiragana — reject
      e.target.value = value;
    }
  }, [onSelect, value]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    } else if (e.key === 'ArrowDown' && !open) {
      e.preventDefault();
      openPopup();
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      onSelect('');
    }
  }, [open, openPopup, onSelect]);

  const isSm = size === 'sm';
  const isPlate = variant === 'plate';
  const isEmpty = !isPlateSlotFilled(value);

  return (
    <div ref={triggerRef} className="relative inline-block">
      <div
        className={
          isPlate
            ? `group ${isSm ? 'min-w-[34px] h-[26px]' : 'min-w-[40px] h-[32px]'} inline-flex items-center gap-0 px-1 transition-all cursor-pointer ${
                error
                  ? 'border border-red-400 rounded-[5px]'
                  : open
                    ? 'border border-blue-500 rounded-[5px] ring-2 ring-blue-500'
                    : `focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500 ${
                        isEmpty
                          ? PLATE_GHOST_BOX
                          : 'h-[26px] border border-transparent rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e]'
                      }`
              } ${className || ''}`
            : `${isSm ? 'min-w-[40px] h-[30px] max-md:min-w-touch max-md:min-h-touch px-1 py-0' : 'min-w-[44px] h-[36px] max-md:min-w-touch max-md:min-h-touch px-1 py-0'} inline-flex items-center gap-0 rounded-${isSm ? 'md' : 'lg'} border${isSm ? '' : '-2'} transition-all cursor-pointer ${
                error
                  ? 'border-red-400 focus-within:border-red-400'
                  : open
                    ? 'border-blue-500 ring-2 ring-blue-500'
                    : 'border-line hover:border-blue-400 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500'
              } bg-surface-input ${className || ''}`
        }
      >
        <input
          ref={inputRef}
          type="text"
          aria-label={t('plateUi.kanaSelect')}
          value={value}
          placeholder={placeholder}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          onFocus={() => { if (!open) openPopup(); }}
          // 枠だけ 48px にしても、指が当たるのは input の箱。中身も一緒に伸ばす
          // ⚠️ 48px 化は `boxed`（絞り込み欄）だけ。`plate` は**ナンバーの面そのもの**で、
          //    1 枠だけ伸ばすと実物の比率（88:43）が崩れる —— 大王が「扭曲变形」と言った形に戻る。
          className={`${isSm ? 'w-[24px] py-1.5 text-xs' : 'w-[28px] py-2 text-sm'} ${isPlate ? '' : 'self-stretch max-md:min-w-touch max-md:min-h-touch'} bg-transparent outline-none text-center cursor-pointer ${
            isPlate
              ? 'text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold placeholder:font-normal placeholder:text-[#6e6e73] dark:placeholder:text-[#a1a1a6]'
              : 'text-content placeholder:text-content-tertiary'
          }`}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => { if (open) setOpen(false); else openPopup(); }}
          // 矢印も手機では指の的にする（`tabIndex={-1}` のまま＝キーボードの順路は増やさない）
          className={`${isSm ? 'px-0.5' : 'px-0.5'} ${isPlate ? '' : 'self-stretch max-md:min-w-touch max-md:min-h-touch flex items-center justify-center'} shrink-0 outline-none cursor-pointer`}
        >
          <svg className={`${isSm ? 'w-2.5 h-2.5' : 'w-3 h-3'} text-content-tertiary shrink-0 ${
            isPlate ? 'opacity-40 group-hover:opacity-100 transition-opacity' : ''
          }`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>
      {open && ReactDOM.createPortal(
        <div
          ref={popupRef}
          role="dialog"
          aria-label={t('plateUi.kanaSelect')}
          data-kana-picker
          // 幅は style 側の 1 か所だけ（class に書くと位置計算とズレる）
          className="fixed z-[9999] bg-surface-card rounded-xl shadow-2xl border border-line overflow-hidden"
          style={{ top: pos.top, left: pos.left, width: pos.width }}
          onPointerDown={e => e.preventDefault()}
        >
          {/* Header with clear button */}
          <div className="px-3 py-2 border-b border-line flex items-center justify-between">
            <span className="text-xs font-medium text-content-secondary">{t('plateUi.kanaSelect')}</span>
            <div className="flex items-center gap-2">
              {value && (
                <button
                  onClick={() => { onSelect(''); setOpen(false); }}
                  className="max-md:min-h-touch px-3 text-sm md:px-2 md:py-0.5 md:text-xs rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/10 transition-colors"
                >✕ {t('plateUi.clear')}</button>
              )}
            </div>
          </div>
          {/* Kana grid */}
          <div className="p-2 space-y-1 max-h-[60vh] md:max-h-[280px] overflow-y-auto">
            {KANA_ROWS.map(row => (
              <div key={row.label} className="flex items-center gap-1">
                <span className="w-7 text-[9px] text-content-tertiary font-medium text-right shrink-0">{row.label}</span>
                <div className="flex gap-1 md:gap-0.5 flex-wrap">
                  {row.chars.map(ch => (
                    <button
                      key={ch}
                      onClick={() => { onSelect(ch); setOpen(false); }}
                      className={`max-md:min-w-touch max-md:min-h-touch text-lg md:w-7 md:h-7 md:text-sm rounded-lg transition-colors font-medium ${
                        ch === value
                          ? 'bg-blue-500 text-white shadow-sm'
                          : VALID_PLATE_KANA.includes(ch)
                            ? 'bg-surface-alt text-content hover:bg-blue-100 dark:hover:bg-blue-900/20'
                            : 'bg-surface-alt text-content-tertiary opacity-40 cursor-not-allowed'
                      }`}
                      disabled={!VALID_PLATE_KANA.includes(ch)}
                    >{ch}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
