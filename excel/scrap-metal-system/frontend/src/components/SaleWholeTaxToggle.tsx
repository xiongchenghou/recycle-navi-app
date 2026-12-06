import type { PriceTaxMode } from '../types';
import { useI18n } from '../i18n/useI18n';
import type { WholeSaleTaxState } from '../utils/saleWholeTax';

/**
 * 販売伝票の整単税別（税抜／税込）の二択（大王 2026-10-05・草稿 B）。PC は第 10 版の交易条の空槽、手機は明細の上。
 * 混在（旧伝票）のときは両方とも押されていない姿で出し、押すと全行がそろう（親が切替とトーストを持つ）。
 */
export default function SaleWholeTaxToggle({ state, legacyInternal, disabled, onChange }: {
  state: WholeSaleTaxState; legacyInternal: boolean; disabled: boolean; onChange: (mode: PriceTaxMode) => void;
}) {
  const { t } = useI18n();
  if (legacyInternal) return <span className="text-xs text-content-secondary" data-sale-whole-tax="legacy">{t('slip.sale.priceTax.legacy')}</span>;
  return <div className="inline-flex flex-wrap items-center gap-2 text-sm" role="group"
    aria-label={t('slip.sale.priceTax.whole')} data-sale-whole-tax={state}>
    <span className="text-xs font-semibold text-content-secondary">{t('slip.sale.priceTax.whole')}</span>
    <span className="inline-flex overflow-hidden rounded-md border border-line">
      {(['EXCL', 'INCL'] as const).map(mode => <button key={mode} type="button" disabled={disabled}
        aria-pressed={state === mode} data-sale-whole-tax-mode={mode}
        className="min-h-8 px-3 font-semibold text-content bg-surface-alt aria-pressed:bg-blue-600 aria-pressed:text-white disabled:opacity-50 max-md:min-h-touch"
        onClick={() => { if (state !== mode) onChange(mode); }}>
        {t(mode === 'INCL' ? 'slip.sale.priceTax.incl' : 'slip.sale.priceTax.excl')}
      </button>)}
    </span>
  </div>;
}
