import type { Slip, SlipItem } from '../types';
import { detailQuantityBreakdown, detailQuantityLabel } from '../utils/slipDetailQuantities';
import QuantityBreakdownView from './QuantityBreakdownView';
import { useI18n } from '../i18n/useI18n';

export function SlipDetailQuantitySummary({ slip }: { slip: Pick<Slip, 'items' | 'totalNetWeight'> }) {
  return <QuantityBreakdownView breakdown={detailQuantityBreakdown(slip.items, slip.totalNetWeight)} compact />;
}

/** Shared only by the customer selected-slip detail and the cash ledger selected-slip detail. */
export function SlipDetailItems({ items, fullMeasurements = false }: {
  items: readonly SlipItem[];
  fullMeasurements?: boolean;
}) {
  const { t, locale } = useI18n();
  const measurements = [
    { key: 'grossWeight', label: t('slipDetail.gross') },
    { key: 'emptyWeight', label: t('slipDetail.tare') },
    { key: 'dustDeduction', label: t('slipDetail.dust') },
    { key: 'weightDeduction', label: t('slipDetail.deduction') },
  ] as const;
  const money = (amount: number | undefined) => amount != null && Number.isFinite(amount)
    ? `¥${amount.toLocaleString(locale)}` : '—';
  if (!items.length) return <p className="py-3 text-sm text-content-secondary">{t('slipDetail.empty')}</p>;
  return <div data-testid="slip-detail-items">
    <div className="hidden md:block system-data-region overflow-x-auto rounded-lg border border-line">
      <table className={`system-table w-full text-base ${fullMeasurements ? 'min-w-[960px]' : 'min-w-[450px]'}`}>
        <thead className="bg-surface-alt text-sm text-content-secondary"><tr>
          {fullMeasurements && <th className="px-3 py-3 text-left">#</th>}
          <th className="px-3 py-3 text-left">{t('slipDetail.product')}</th>
          {fullMeasurements && measurements.map(field => <th key={field.key} className="px-3 py-3 text-right whitespace-nowrap">{field.label}</th>)}
          <th className="px-3 py-3 text-right whitespace-nowrap">{t('slipDetail.net')}</th><th className="px-3 py-3 text-right">{t('slipDetail.price')}</th><th className="px-3 py-3 text-right">{t('slipDetail.amount')}</th>
        </tr></thead>
        <tbody className="divide-y t-divide">{items.map((item, index) => <tr key={item.id ?? index} className="align-top hover:bg-surface-hover">
          {fullMeasurements && <td className="px-3 py-3 text-content-secondary tabular-nums">{index + 1}</td>}
          <th scope="row" className="px-3 py-3 min-w-[130px] max-w-xs text-left font-medium text-content [overflow-wrap:anywhere]">{item.productName}</th>
          {fullMeasurements && measurements.map(field => <td key={field.key} className="px-3 py-3 text-right text-content-secondary tabular-nums">{detailQuantityLabel(item[field.key], item)}</td>)}
          <td className="px-3 py-3 text-right text-content tabular-nums">{detailQuantityLabel(item.netWeight, item)}</td>
          <td className="px-3 py-3 text-right text-content-secondary tabular-nums">{money(item.unitPrice)}</td><td className="px-3 py-3 text-right font-medium text-content tabular-nums">{money(item.amount)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <ol className="md:hidden divide-y t-divide rounded-lg border border-line">{items.map((item, index) => <li key={item.id ?? index} className="p-4 space-y-3">
      <h4 className="text-base font-semibold leading-relaxed text-content [overflow-wrap:anywhere]">{fullMeasurements && <span className="mr-2 text-sm font-normal text-content-secondary">{index + 1}.</span>}{item.productName}</h4>
      {fullMeasurements && <dl className="space-y-2">{measurements.map(field => <div key={field.key} className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-base"><dt className="text-content-secondary">{field.label}</dt><dd className="text-content tabular-nums [overflow-wrap:anywhere]">{detailQuantityLabel(item[field.key], item)}</dd></div>)}</dl>}
      <dl className={`${fullMeasurements ? 'border-t border-line pt-3 ' : ''}space-y-2 text-base`}>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-content-secondary">{t('slipDetail.net')}</dt><dd className="font-medium text-content tabular-nums [overflow-wrap:anywhere]">{detailQuantityLabel(item.netWeight, item)}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-content-secondary">{t('slipDetail.price')}</dt><dd className="text-content tabular-nums [overflow-wrap:anywhere]">{money(item.unitPrice)}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-content-secondary">{t('slipDetail.amount')}</dt><dd className="font-semibold text-content tabular-nums [overflow-wrap:anywhere]">{money(item.amount)}</dd></div>
      </dl>
    </li>)}</ol>
  </div>;
}
