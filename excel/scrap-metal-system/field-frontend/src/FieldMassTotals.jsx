import { useT } from './Locale.jsx';
import { demoMassTotals } from './demoMassAllocation.mjs';
import { formatAmount } from './visitRecords.mjs';
import './FieldMassTotals.css';

export function FieldMassTotals({ visit }) {
  const t = useT();
  return <div className="c-list-total b-mass-totals" aria-label={t('合計')}>
    <span><b>{visit.items.length}</b> {t('品目')}</span>
    {demoMassTotals(visit).map(row => <div key={row.unit} className="b-mass-total-unit">
      <span>{t(row.unit === 'kg' ? '実称合計' : '数量')} <b data-weight-kind="gross" data-unit={row.unit}>{formatAmount(row.gross, row.unit)}</b> {t(row.unit)}</span>
      {row.unit === 'kg' && <>
        <span>{t('ゴミ控除')} <b data-weight-kind="deduction">{formatAmount(row.deduction, 'kg')}</b> kg</span>
        {row.remeasured > 0 && <span>{t('うち分出先の再計量')} <b data-weight-kind="remeasured">{formatAmount(row.remeasured, 'kg')}</b> kg</span>}
        <strong>{t('正味合計')} <b data-weight-kind="net">{formatAmount(row.net, 'kg')}</b> kg</strong>
      </>}
    </div>)}
  </div>;
}
