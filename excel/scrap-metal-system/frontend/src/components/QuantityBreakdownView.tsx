import type { QuantityBreakdown } from '../types';
import { useI18n } from '../i18n/useI18n';
import { completeQuantityBreakdown, quantityComparisonRows, validQuantityBreakdown } from '../utils/quantityBreakdown';

export default function QuantityBreakdownView({ breakdown, compact = false, className = '', comparison, comparisonLabel }: {
  breakdown?: QuantityBreakdown; compact?: boolean; className?: string;
  comparison?: QuantityBreakdown | null; comparisonLabel?: string;
}) {
  const { t, locale } = useI18n();
  if (!validQuantityBreakdown(breakdown)) return <p className={`text-sm text-content-secondary ${className}`}>{t('quantityStats.unavailable')}</p>;
  const format = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const partial = !completeQuantityBreakdown(breakdown);
  const rows = quantityComparisonRows(breakdown, comparisonLabel ? comparison : undefined);
  return <div className={`min-w-0 space-y-1.5 ${className}`} data-quantity-breakdown>
    {partial && !compact && <p className="text-sm text-content-secondary">{t('quantityStats.partial')}</p>}
    {rows.length ? <div className="space-y-1">
      {rows.map(row => <div key={row.unit} className="min-w-0">
        <p className={`tabular-nums text-content [overflow-wrap:anywhere] ${compact ? 'text-base' : 'text-2xl font-semibold leading-tight'}`}>
          {format(row.quantity)} <span className="text-base font-medium">{row.unit}</span>
        </p>
        {row.delta !== null && comparisonLabel && <p className="text-sm text-content-secondary tabular-nums [overflow-wrap:anywhere]">
          {comparisonLabel} {row.delta > 0 ? '+' : ''}{format(row.delta)} {row.unit}
        </p>}
      </div>)}
    </div> : <p className={partial ? 'text-base text-content-secondary' : 'text-2xl font-semibold text-content'}>{partial ? t('quantityStats.noKnown') : '0'}</p>}
    {breakdown.missingDetailSlips > 0 && <p className="text-sm text-content-secondary">{t('quantityStats.missing', { count: format(breakdown.missingDetailSlips) })}</p>}
    {comparisonLabel && (!validQuantityBreakdown(comparison)
      ? <p className="text-sm text-content-secondary">{t('quantityStats.comparisonUnavailable')}</p>
      : (partial || !completeQuantityBreakdown(comparison)) && <p className="text-sm text-content-secondary">{t('quantityStats.comparisonIncomplete')}</p>)}
  </div>;
}
