import type { ExcludedAmounts, UnitAverage } from '../types';
import { useI18n } from '../i18n/useI18n';

/** Display API averages as recorded; never derive them from mixed header totals. */
export default function UnitAverageView({ averages, excluded }: {
  averages?: readonly UnitAverage[];
  excluded?: ExcludedAmounts;
}) {
  const { t, locale } = useI18n();
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
  const yen = (value: number) => `${value < 0 ? '−' : ''}¥${number(Math.abs(value))}`;
  return <div className="min-w-0 space-y-1.5 text-base tabular-nums text-content [overflow-wrap:anywhere]">
    {averages === undefined ? <p className="text-sm text-content-secondary">{t('quantityStats.averageUnavailable')}</p>
      : averages.length === 0 ? <p>—</p>
      : averages.map(row => <p key={row.unit}>{row.avgUnitPrice != null && Number.isFinite(row.avgUnitPrice)
        ? `${yen(row.avgUnitPrice)}/${row.unit}` : `—（${row.unit}）`}</p>)}
    {excluded && Number.isFinite(excluded.zeroQuantityAmount) && excluded.zeroQuantityAmount !== 0
      && <p className="text-sm text-content-secondary">{t('quantityStats.excludedZero', { amount: yen(excluded.zeroQuantityAmount) })}</p>}
  </div>;
}
