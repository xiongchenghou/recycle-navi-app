import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';

/**
 * 交易住所が登録と違うときの印（大王 2026-11-27 草稿・最高指示 111）。
 * 🔴 以前は顧客名の下へ「最終住所：…」の 1 行を足していた —— 出た瞬間に客区が 28px 伸び、
 * 下端揃えの車号と右の釦が一緒に下へ跳んだ（大王の実画面 2026-11-25）。行は足さず、見出し行の小札にする。
 * 全文は指を載せる・焦点を当てると浮き層で出る（見出し行は overflow:hidden なので portal で body へ出す）。印刷の中身は変えない。
 * 浮き層は札の<b>上</b>へ出す —— 下へ出すと「OCR へ渡す」の釦と顧客名の入力に掛かる（2026-11-27 実測）。
 */
export default function FinalAddressChip({ address }: { address: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const show = () => { const r = ref.current?.getBoundingClientRect(); if (r) setAt({ left: r.left, top: r.top - 4 }); };
  const hide = () => setAt(null);
  return (
    <>
      <button ref={ref} type="button" data-testid="final-address-chip"
        aria-label={`${t('transactionProfileChoice.finalAddress')}${t('common.colon')}${address}`}
        onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}
        className="pointer-events-auto inline-flex h-[26px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-xs font-medium accent-amber-bg accent-amber accent-amber-border">
        <span aria-hidden="true">⌂</span>
        <span className="badge-label__full">{t('transactionProfileChoice.addressDiffers')}</span>
        <span className="badge-label__short" aria-hidden="true">{t('transactionProfileChoice.addressDiffersShort')}</span>
      </button>
      {at && createPortal(
        <div role="tooltip" data-testid="final-address-pop" style={{ left: at.left, top: at.top, transform: 'translateY(-100%)' }}
          className="pointer-events-none fixed z-50 max-w-[36rem] rounded-lg border border-line bg-surface-card px-3 py-2 text-sm text-content-primary shadow-xl">
          <span className="text-content-secondary">{t('transactionProfileChoice.finalAddress')}{t('common.colon')}</span>
          <span className="break-words">{address}</span>
        </div>, document.body)}
    </>
  );
}
