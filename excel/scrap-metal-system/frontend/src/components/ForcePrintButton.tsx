import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useI18n } from '../i18n/useI18n';

/**
 * 🔴 印刷が止められたときの出口「署名なしで強制印刷」（大王 2026-10-14「绝对强制，别再挡营业」・草稿 D pc-force-print-v1 を問答卡で採用）。
 *
 * <p>出す・出さないは呼出し側（{@code shouldOfferForcePrint}）。ここは見た目と一言の確認だけ:
 * 押すと<b>ボタンの横に小さな枠</b>（ブラウザの confirm ではない・画面全体を塞がない）で一言だけ聞き、
 * 「強制印刷する」で {@code onConfirm}。理由も暗証も聞かない。焦点は「強制印刷する」・Enter で決定・Esc で閉じる。</p>
 *
 * <ul>
 *   <li>banner: 赤帯の理由の直後。赤地白字。確認の枠はボタンの下</li>
 *   <li>bar: 右下の実行ボタンの左。赤枠赤字・高さ 40px・15px 太字。確認の枠はボタンの上</li>
 *   <li>dialog: 認人の三択の足元左。bar と同じ見た目</li>
 *   <li>rail: 新しい配置の右栏・状態行の右端（大王 2026-11-25）。絵なし・高さは席（32／低い画面 30）・見た目は rail-checkout.css の
 *     rail-co__force。確認の枠は右揃えで上へ・幅 386px（右栏の内側）</li>
 * </ul>
 *
 * <p>確認の枠は草稿どおり幅 520px・16px 太字・上縁 4px 赤・ボタンを指す小さな矢印（D 対照 10-14）。
 * 🔴 枠に入力欄は置かない（大王 2026-10-14「强制打印时，必须有内容才能强制打印，不然不能强制打印」・草稿 D v4）——
 * 車番・顧客名は画面のいつもの欄で入れてもらい、どちらかが空なら {@code needsInput} で<b>真の灰色</b>（#c7ccd1・半透明の赤ではない）にして押せず、
 * 枠も開かない。赤帯の中では灰色の釦の左に短い一言（右下の長い一行は呼出し側）。</p>
 */
export function ForcePrintButton({ variant, onConfirm, disabled = false, needsInput = false, slotOnly = false }: {
  variant: 'banner' | 'bar' | 'dialog' | 'rail';
  onConfirm: () => void;
  /** 印刷中など一時的に押せない（従来どおり薄くする） */
  disabled?: boolean;
  /** 車番か顧客名が空 —— 灰色で押せない（大王 10-14「必须有内容才能强制打印」） */
  needsInput?: boolean;
  /** 見えない・押せない枠だけ（行き止まりで消した釦の幅を残す・裁定 111。判断は forcePrintBarHeld） */
  slotOnly?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) confirmRef.current?.focus(); }, [open]);
  const off = disabled || needsInput || slotOnly;
  // 開いた後で車番・顧客名が消えたら（押せなくなったら）枠も閉じる —— 空のまま刷らせない
  useEffect(() => { if (off) setOpen(false); }, [off]);
  const go = () => { if (off) return; setOpen(false); onConfirm(); };
  // Esc で閉じる（焦点は枠の中の釦にある）。伝票の Esc（タブを閉じる等）へは渡さない
  const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };

  const face = needsInput
    ? (variant === 'banner'
      ? 'cursor-not-allowed bg-[#c7ccd1] text-white border border-[#c7ccd1]'
      : 'cursor-not-allowed bg-white text-[#a3aab2] border-2 border-[#c7ccd1] dark:bg-gray-900')
    : variant === 'banner'
      ? 'bg-[#d70015] text-white hover:bg-[#b80012] border border-[#d70015] disabled:opacity-40'
      : 'bg-white text-[#d70015] border-2 border-[#d70015] hover:bg-red-50 dark:bg-gray-900 dark:hover:bg-red-950 disabled:opacity-40';
  return (
    <span className={`relative inline-flex shrink-0 items-center gap-2${slotOnly ? ' invisible' : ''}`} data-force-print={variant}
      {...(slotOnly ? { 'data-testid': `force-print-${variant}-slot`, 'data-no-jump': 'reserved', 'aria-hidden': true, inert: true } : {})}>
      {needsInput && variant === 'banner' && (
        <span data-testid="force-print-needs-input-short" className="whitespace-nowrap text-[13px] font-bold text-[#52606e] dark:text-gray-400">
          {t('slip.forcePrint.needsInputShort')}
        </span>
      )}
      <button type="button" disabled={off} aria-expanded={open} data-testid={slotOnly ? undefined : `force-print-${variant}`}
        onClick={() => setOpen(o => !o)}
        title={variant === 'rail' ? t('slip.forcePrint.button') : undefined}
        className={variant === 'rail' ? 'rail-co__force'
          : `inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[15px] font-bold ${face}`}>
        {variant !== 'rail' && <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
          <path fillRule="evenodd" d="M5 4v3H4a2 2 0 00-2 2v3a2 2 0 002 2h1v2a1 1 0 001 1h8a1 1 0 001-1v-2h1a2 2 0 002-2V9a2 2 0 00-2-2h-1V4a1 1 0 00-1-1H6a1 1 0 00-1 1zm2 0h6v3H7V4zm-1 9v-1h8v4H6v-3z" clipRule="evenodd" />
        </svg>}
        {t(variant === 'rail' ? 'slip.rail.action.force' : 'slip.forcePrint.button')}
      </button>
      {open && (
        <span role="group" aria-label={t('slip.forcePrint.button')} data-testid="force-print-confirm"
          className={`absolute z-40 flex ${variant === 'rail' ? 'w-[386px]' : 'w-[520px]'} max-w-[90vw] flex-col gap-3.5 whitespace-normal rounded-xl border border-line border-t-4 border-t-[#d70015] bg-surface-card px-[18px] py-4 text-left shadow-[0_18px_40px_rgba(0,0,0,0.22)] ${
            variant === 'banner' ? 'top-full mt-4 right-[calc(50%-150px)]'
              : variant === 'rail' ? 'bottom-full mb-3 right-0'
              : variant === 'dialog' ? 'bottom-full mb-4 left-[calc(50%-150px)]' : 'bottom-full mb-4 right-[calc(50%-150px)]'}`}>
          {/* ボタンを指す矢印（枠の端から 142px ＝ ボタンの中心。rail は右揃えなので釦の内側 48px） */}
          <span aria-hidden="true" className={`absolute h-4 w-4 rotate-45 bg-surface-card ${
            variant === 'banner' ? '-top-[11px] right-[142px] border-l-4 border-t-4 border-[#d70015]'
              : `-bottom-[9px] border-b border-r border-line ${variant === 'rail' ? 'right-[48px]' : variant === 'dialog' ? 'left-[142px]' : 'right-[142px]'}`}`} />
          <span className="text-base font-bold leading-relaxed text-content">{t('slip.forcePrint.confirm')}</span>
          <span className="flex justify-end gap-2.5">
            <button type="button" onClick={() => setOpen(false)} onKeyDown={closeOnEscape} data-testid="force-print-cancel"
              className="min-h-9 rounded-lg border border-line px-3 text-sm text-content-secondary hover:bg-surface-hover">
              {t('slip.forcePrint.cancel')}
            </button>
            <button type="button" ref={confirmRef} onKeyDown={closeOnEscape} data-testid="force-print-go"
              onClick={go}
              className="min-h-9 rounded-lg bg-[#d70015] px-3 text-sm font-bold text-white hover:bg-[#b80012] disabled:opacity-40">
              {t('slip.forcePrint.go')}
            </button>
          </span>
        </span>
      )}
    </span>
  );
}
