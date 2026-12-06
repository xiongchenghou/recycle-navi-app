import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { AccountSwapMemo } from '../../utils/counterAccountSwap';

/** D 稿 LcieJNqu6SHEYvu7TkF94f ④: 8 秒で畳む（焦点は奪わない・鼠標が乗っている間は畳まない） */
const COLLAPSE_MS = 8000;

function swapActionText(t: ReturnType<typeof useI18n>['t'], memo: AccountSwapMemo): string {
  return memo.direction === 'TO_DOCUMENT' ? t('accountSwap.back', { a: memo.originalName }) : t('accountSwap.toDocument', { b: memo.documentName });
}

/**
 * 裁定 96 の浮き条。明細表の上端に浮く（高さ 0 の sticky の中の absolute・111）。
 * 表示の可否は `accountSwapFace`。同じ格で「A に戻す」「B に替える」が入れ替わる。
 */
export function AccountSwapBar({ memo, busy, onSwap, onClose }: {
  memo: AccountSwapMemo; busy: boolean; onSwap: () => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (hover || busy) return;
    const timer = window.setTimeout(onClose, COLLAPSE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onClose は毎回作り直される。計時は版と鼠標だけで決める
  }, [hover, busy, memo.version]);
  const text = memo.direction === 'RETURNED'
    ? t('accountSwap.returned', { a: memo.originalName, b: memo.documentName })
    : memo.created ? t('accountSwap.newCustomer', { b: memo.documentName }) : t('accountSwap.changed', { b: memo.documentName });
  const pay = memo.paymentNote === 'TO_CASH' ? t('accountSwap.payToCash')
    : memo.paymentNote === 'BACK_TO_MONTHLY' ? t('accountSwap.payBack') : null;
  return (
    <div role="status" data-testid="account-swap-bar" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      className="pointer-events-auto absolute left-3 top-1.5 z-30 flex max-w-[calc(100%-24px)] items-center gap-3 whitespace-nowrap rounded-[10px] border-[1.5px] border-[#b9d6f7] bg-[#f0f7ff] py-1.5 pl-3.5 pr-2 text-[15px] font-bold text-[#0b3d73] shadow-md dark:border-blue-500/60 dark:bg-blue-950 dark:text-blue-100">
      <span className="min-w-0 truncate" data-testid="account-swap-text">{text}</span>
      {pay && <span className="shrink-0 text-[13px] font-semibold text-[#b25000] dark:text-amber-300" data-testid="account-swap-pay">{pay}</span>}
      <button type="button" onClick={onSwap} disabled={busy} data-testid="account-swap-action"
        className="h-[34px] max-w-[280px] shrink-0 truncate rounded-lg border-[1.5px] border-[#0071e3] bg-white px-3 text-sm font-bold text-[#0071e3] hover:bg-[#e8f2fd] disabled:opacity-50 dark:bg-transparent dark:text-blue-200">
        {swapActionText(t, memo)}
      </button>
      <button type="button" onClick={onClose} aria-label={t('accountSwap.close')} data-testid="account-swap-close"
        className="h-8 w-8 shrink-0 rounded-md text-lg leading-none text-[#0b3d73] hover:bg-[#dcebfb] dark:text-blue-200">×</button>
    </div>
  );
}

/**
 * 畳んだ後の小札。左の字を押すと条を開き直し、右の青い部分はその場で名義を替える。
 * `onSwap` が無い（保存・印刷の後）ときは説明だけ残す。
 */
export function AccountSwapChip({ memo, busy, onOpen, onSwap }: {
  memo: AccountSwapMemo; busy: boolean; onOpen?: () => void; onSwap?: () => void;
}) {
  const { t } = useI18n();
  const label = memo.direction === 'RETURNED' ? t('accountSwap.chipReturned')
    : memo.created ? t('accountSwap.chipNew') : t('accountSwap.chipChanged');
  const textClass = 'min-w-0 truncate px-2 text-xs font-bold text-[#0b3d73] dark:text-blue-100';
  return (
    <span data-testid="account-swap-chip" className="pointer-events-auto inline-flex h-6 min-w-0 items-stretch overflow-hidden whitespace-nowrap rounded-md border border-[#b9d6f7] bg-[#f0f7ff] dark:border-blue-500/60 dark:bg-blue-950">
      {onOpen ? <button type="button" onClick={onOpen} data-testid="account-swap-chip-open" className={`${textClass} hover:bg-[#dcebfb]`}>{label}</button>
        : <span className={`${textClass} self-center`}>{label}</span>}
      {onSwap && <button type="button" onClick={onSwap} disabled={busy} data-testid="account-swap-chip-action"
        className="max-w-[170px] shrink-0 truncate bg-[#0071e3] px-2 text-xs font-bold text-white hover:bg-[#0062c4] disabled:opacity-50">
        {swapActionText(t, memo)}
      </button>}
    </span>
  );
}
