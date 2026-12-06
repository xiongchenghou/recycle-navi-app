import { useI18n } from '../../i18n/useI18n';
import type { PriceHistory } from '../../types';
import { productChangeLabelKey, productChangePresentation } from '../../utils/productHistory';

export function ProductChangeBadge({ history }: { history: PriceHistory }) {
  const { t } = useI18n();
  return <span className="inline-flex max-w-full rounded border border-line bg-surface-alt px-2 py-1 text-sm font-medium leading-5 text-content-secondary break-words">
    {t(productChangeLabelKey(history.changeType), { type: history.changeType || t('ui.productHistory.unknownCode') })}
  </span>;
}

export function ProductChangeDate({ history }: { history: PriceHistory }) {
  const { locale } = useI18n();
  const date = new Date(history.createdAt);
  return <time dateTime={history.createdAt} className="text-sm text-content-secondary tabular-nums">
    {Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(locale, {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    })}
  </time>;
}

export function ProductChangeDetails({ history }: { history: PriceHistory }) {
  const { t, locale } = useI18n();
  const view = productChangePresentation(history);
  const money = (value: number) => `¥${value.toLocaleString(locale, { maximumFractionDigits: 4 })}`;
  const reason = history.changeReason?.trim();
  return <div className="min-w-0 space-y-1.5 text-base leading-6 text-content">
    {(!view.metadata || view.difference !== 0) && view.pricesAvailable && (
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
        <span className="sr-only">{t('ui.productHistory.price')}</span>
        <span className="text-content-secondary">{money(history.oldPrice)}</span>
        <span aria-hidden="true" className="text-content-tertiary">→</span>
        <strong className="font-semibold">{money(history.newPrice)}</strong>
        {view.difference !== null && view.difference !== 0 && <span className="text-sm text-content-secondary">
          {t('ui.productHistory.difference')} {view.difference > 0 ? '+' : ''}{money(view.difference)}
          {view.percentage !== null && ` (${view.difference > 0 ? '+' : ''}${view.percentage}%)`}
        </span>}
      </div>
    )}
    {(view.metadata || reason) && <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
      {reason || t('ui.productHistory.missingReason')}
    </p>}
    {view.noPriceChangeNote && <p className="text-sm text-content-secondary">{t('ui.productHistory.noPriceChange')}</p>}
    {view.dustChanged && <p className="text-sm text-content-secondary tabular-nums">
      {t('ui.productHistory.dust')} {history.oldDustRate}% → {history.newDustRate}%
    </p>}
  </div>;
}

/** Shared by the full history page, product-row expansion and the slip's product picker. */
export default function ProductChangeRecord({ history, showProduct = false }: { history: PriceHistory; showProduct?: boolean }) {
  const { t } = useI18n();
  return <article className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <ProductChangeBadge history={history} />
      <ProductChangeDate history={history} />
    </div>
    {showProduct && <h3 className="text-base font-semibold leading-6 text-content [overflow-wrap:anywhere]">{history.productName || '—'}</h3>}
    <ProductChangeDetails history={history} />
    <p className="text-sm text-content-secondary [overflow-wrap:anywhere]">{t('ui.productHistory.operator')} · {history.operatorName || '—'}</p>
  </article>;
}
