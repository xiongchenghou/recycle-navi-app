import type { QuantityAnalysis } from '../../types';
import type { AsyncSlice } from '../../hooks/useLedgerStats';
import { useI18n } from '../../i18n/useI18n';
import QuantityBreakdownView from '../QuantityBreakdownView';
import UnitAverageView from '../UnitAverageView';

export function LedgerQuantitySummary({ summary, onRetry }: {
  summary: AsyncSlice<QuantityAnalysis>; onRetry: () => void;
}) {
  const { t } = useI18n();
  return <section className="rounded-lg border border-line p-4 space-y-3" aria-label={t('quantityStats.ledgerTitle')} aria-busy={summary.loading}>
    <h3 className="text-base font-semibold text-content">{t('quantityStats.ledgerTitle')}</h3>
    <p className="text-sm leading-relaxed text-content-secondary">{t('quantityStats.ledgerScope')}</p>
    {summary.loading ? <p role="status" className="text-base text-content-secondary">{t('ui.common.loading')}</p>
      : summary.error ? <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-content-secondary">{t('quantityStats.loadFailed')}</p>
        <button type="button" onClick={onRetry} className="system-action min-h-12 rounded-md border border-line px-4 text-base text-content">{t('quantityStats.retry')}</button>
      </div>
      : <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div><p className="mb-2 text-sm text-content-secondary">{t('quantityStats.column')}</p><QuantityBreakdownView breakdown={summary.data?.quantityBreakdown} /></div>
        <div><p className="mb-2 text-sm text-content-secondary">{t('quantityStats.unitAverage')}</p><UnitAverageView averages={summary.data?.unitAverages} excluded={summary.data?.excludedAmounts} /></div>
      </div>}
    <p className="text-sm leading-relaxed text-content-secondary">{t('quantityStats.averageBasis')}</p>
  </section>;
}
