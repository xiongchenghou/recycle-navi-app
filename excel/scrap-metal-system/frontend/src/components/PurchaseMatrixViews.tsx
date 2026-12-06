import { useEffect, useRef, useState } from 'react';
import type { PurchaseMatrixResponse, PurchaseMatrixRow, PurchaseMatrixCell, PurchaseMatrixProductTotal,
  PurchaseMatrixCategoryTotal, PurchaseMatrixSupplierRow, QuantityAnalysis, QuantityBreakdown, UnitAverage } from '../types';
import { useI18n } from '../i18n/useI18n';
import { useIsMobile } from '../hooks/useIsMobile';
import QuantityBreakdownView from './QuantityBreakdownView';
import UnitAverageView from './UnitAverageView';
import { formatYen } from '../utils/money';
import { matrixUnitPriceChanges } from '../utils/purchaseMatrixUnits';

export type MatrixMetric = 'weight' | 'amount' | 'unitPrice';
const action = 'min-h-touch min-w-touch rounded-lg px-3 py-2 text-base text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400 hover:bg-surface-hover';

export function MatrixMetricValue({ value, amount, metric }: { value?: QuantityAnalysis; amount: number; metric: MatrixMetric }) {
  if (metric === 'amount') return <p className="text-base font-semibold tabular-nums [overflow-wrap:anywhere]">{formatYen(amount)}</p>;
  if (metric === 'unitPrice') return <UnitAverageView averages={value?.unitAverages} excluded={value?.excludedAmounts} />;
  return <QuantityBreakdownView breakdown={value?.quantityBreakdown} compact />;
}

type Total = QuantityAnalysis & { totalAmount: number; previousQuantityBreakdown?: QuantityBreakdown;
  previousUnitAverages?: UnitAverage[]; prevPeriodDeltaPct?: number | null };

export function MatrixTotalValue({ value, comparison = false }: { value?: Total; comparison?: boolean }) {
  const { t, locale } = useI18n();
  const changes = matrixUnitPriceChanges(value?.unitAverages, value?.previousUnitAverages);
  return <div className="min-w-0 space-y-3 text-base [overflow-wrap:anywhere]">
    <p className="font-semibold tabular-nums">{value ? formatYen(value.totalAmount) : '—'}</p>
    <QuantityBreakdownView breakdown={value?.quantityBreakdown} compact
      comparison={value?.previousQuantityBreakdown} comparisonLabel={comparison ? t('matrixUnits.quantityComparison') : undefined} />
    <div className="space-y-1 border-t border-line pt-2">
      <p className="text-sm text-content-secondary">{t('purchaseMatrix.avgUnitPrice')}</p>
      <UnitAverageView averages={value?.unitAverages} excluded={value?.excludedAmounts} />
    </div>
    {comparison && <div className="space-y-1 border-t border-line pt-2 text-sm text-content-secondary" data-matrix-price-comparison>
      <p>{t('matrixUnits.priceComparison')}</p>
      {changes?.length ? changes.map(row => <p key={row.unit} className="tabular-nums">
        {row.unit}：{row.delta === null ? '—' : `${row.delta > 0 ? '+' : ''}${row.delta.toLocaleString(locale, { maximumFractionDigits: 1 })}%`}
      </p>) : <p>—</p>}
      {value?.prevPeriodDeltaPct != null && <p>{t('matrixUnits.amountComparison')} {value.prevPeriodDeltaPct > 0 ? '+' : ''}{value.prevPeriodDeltaPct}%</p>}
    </div>}
  </div>;
}

type Column = { key: string; total?: PurchaseMatrixProductTotal | PurchaseMatrixCategoryTotal; conflict?: boolean };

export function PurchaseMatrixGrid({ data, products, categories, grouped, metric, fullscreen, onExitFullscreen, onDrilldown }: {
  data: PurchaseMatrixResponse; products: string[]; categories: PurchaseMatrixCategoryTotal[]; grouped: boolean;
  metric: MatrixMetric; fullscreen: boolean; onExitFullscreen: () => void;
  onDrilldown: (product: string, row: PurchaseMatrixRow) => void;
}) {
  const { t } = useI18n();
  const mobile = useIsMobile();
  const scroller = useRef<HTMLDivElement>(null); const footer = useRef<HTMLTableSectionElement>(null);
  const [stickTotals, setStickTotals] = useState(false);
  const totalByName = new Map(data.productTotals.map(total => [total.productName, total]));
  const columns: Column[] = grouped ? categories.map(category => ({ key: category.category, total: category, conflict: category.hasCategoryConflict }))
    : products.map(product => ({ key: product, total: totalByName.get(product), conflict: totalByName.get(product)?.categoryConflict }));
  useEffect(() => {
    const measure = () => {
      const height = footer.current?.getBoundingClientRect().height ?? 0;
      const available = scroller.current?.clientHeight ?? 0;
      setStickTotals(height > 0 && height <= Math.min(220, available * 0.35));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (footer.current) observer?.observe(footer.current);
    if (scroller.current) observer?.observe(scroller.current);
    return () => observer?.disconnect();
  }, [mobile, fullscreen, grouped, data, products.length, categories.length]);

  const cellFor = (row: PurchaseMatrixRow, key: string): PurchaseMatrixCell | undefined => grouped ? row.categoryCells?.[key] : row.cells[key];
  const cellContent = (cell: PurchaseMatrixCell) => <div className="space-y-1">
    <MatrixMetricValue value={cell} amount={cell.amount} metric={metric} />
    <p className="text-sm text-content-tertiary">{t('purchaseMatrix.lineCount', { count: cell.count })}</p>
  </div>;
  return <section data-owns-touch-screen={fullscreen ? '' : undefined} className={`rounded-xl border border-line bg-surface-card ${fullscreen ? 'fixed inset-0 z-50 rounded-none flex flex-col' : ''}`} data-testid="purchase-matrix-grid">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
      <div><h2 className="font-semibold text-content">{t('purchaseMatrix.view.matrix')}</h2><p className="mt-1 text-sm text-content-secondary">{t('matrixUnits.fullTotalsNote')}</p></div>
      {fullscreen && <button type="button" onClick={onExitFullscreen} className={`${action} border border-line`}>{t('purchaseMatrix.exitFullscreen')}</button>}
    </div>
    {columns.length === 0 && <p className="p-5 text-base text-content-secondary">{t('matrixUnits.noProducts')}</p>}
    <div className="purchase-matrix-screen-layout flex min-h-0 flex-1 flex-col">
    {mobile ? <div className={`${fullscreen ? 'overflow-auto h-full min-h-0' : ''} space-y-4 p-3`} data-testid="purchase-matrix-mobile">
      {data.rows.map(row => <article key={row.bucketStart} className="rounded-xl border border-line p-4 space-y-3">
        <h3 className="text-lg font-semibold">{row.bucketLabel}</h3>
        {columns.map(column => {
          const cell = cellFor(row, column.key);
          if (!cell) return grouped && row.categoryCells === undefined ? <p key={column.key} className="text-sm text-content-secondary">{column.key}：{t('quantityStats.unavailable')}</p> : null;
          return <div key={column.key} className="border-t border-line pt-3 min-w-0">
            {grouped ? <div><h4 className="font-semibold break-words">{column.key}{column.conflict && ' ⚠'}</h4>{cellContent(cell)}</div>
              : <button type="button" data-matrix-value-button className={`${action} w-full p-0`} aria-label={`${row.bucketLabel} · ${column.key}`} onClick={() => onDrilldown(column.key, row)}>
                <h4 className="font-semibold break-words">{column.key}{column.conflict && ' ⚠'}</h4>{cellContent(cell)}
              </button>}
          </div>;
        })}
        <div className="border-t-2 border-line pt-3"><h4 className="mb-2 font-semibold">{t('purchaseMatrix.rowTotal')}</h4>
          <MatrixMetricValue value={row} amount={row.totalAmount} metric={metric} />
          <p className="text-sm text-content-secondary">{t('purchaseMatrix.lineCount', { count: row.totalCount })}</p>
        </div>
      </article>)}
      <details className="rounded-xl border border-line p-4" open>
        <summary className={`${action} font-semibold`}>{t('purchaseMatrix.productTotal')}</summary>
        <div className="space-y-4 pt-3">{columns.map(column => <div key={column.key} className="border-t border-line pt-3">
          <h3 className="font-semibold mb-3 break-words">{column.key}{column.conflict && ' ⚠'}</h3>
          <MatrixTotalValue value={column.total} comparison={!grouped} />
        </div>)}<div className="border-t-2 border-line pt-3"><h3 className="font-semibold mb-3">{t('matrixUnits.allProducts')}</h3><MatrixTotalValue value={data.grand} comparison /></div></div>
      </details>
    </div> : <div ref={scroller} className={`overflow-auto ${fullscreen ? 'flex-1 min-h-0' : 'max-h-[680px]'}`}>
      <table className="w-full border-separate border-spacing-0 text-base tabular-nums" data-testid="purchase-matrix-desktop">
        <thead><tr>
          <th className="sticky top-0 left-0 z-30 bg-surface-alt border-b border-r border-line px-4 py-3 text-left min-w-[140px]">{t('purchaseMatrix.bucketHeader')}</th>
          {columns.map(column => <th key={column.key} scope="col" title={column.conflict ? t('purchaseMatrix.categoryConflict') : undefined}
            className="sticky top-0 z-20 bg-surface-alt border-b border-line px-4 py-3 text-left min-w-[190px] max-w-[260px] whitespace-normal break-words">{column.key}{column.conflict && ' ⚠'}</th>)}
          <th className="sticky top-0 right-0 z-30 bg-surface-alt border-b border-l-2 border-line px-4 py-3 text-left min-w-[200px]">{t('purchaseMatrix.rowTotal')}</th>
        </tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.bucketStart}>
          <th scope="row" className="sticky left-0 z-10 bg-surface-card border-r border-b border-line px-4 py-3 text-left font-medium align-top">{row.bucketLabel}</th>
          {columns.map(column => {
            const cell = cellFor(row, column.key);
            return <td key={column.key} className="border-b border-line p-2 align-top text-content">
              {cell ? grouped ? <div className="px-2 py-1">{cellContent(cell)}</div>
                : <button type="button" data-matrix-value-button className={`${action} w-full`} aria-label={`${row.bucketLabel} · ${column.key}`} onClick={() => onDrilldown(column.key, row)}>{cellContent(cell)}</button>
                : <span className="block px-2 py-1 text-content-tertiary">{grouped && row.categoryCells === undefined ? t('quantityStats.unavailable') : '—'}</span>}
            </td>;
          })}
          <td className="sticky right-0 z-10 bg-surface-card border-b border-l-2 border-line px-4 py-3 align-top"><MatrixMetricValue value={row} amount={row.totalAmount} metric={metric} /></td>
        </tr>)}</tbody>
        <tfoot ref={footer} className={stickTotals ? 'sticky bottom-0 z-20' : ''}><tr>
          <th scope="row" className="sticky left-0 z-10 bg-surface-alt border-t-2 border-r border-line px-4 py-4 text-left align-top">{t('purchaseMatrix.productTotal')}</th>
          {columns.map(column => <td key={column.key} className="bg-surface-alt border-t-2 border-line px-4 py-4 align-top"><MatrixTotalValue value={column.total} comparison={!grouped} /></td>)}
          <td className="sticky right-0 z-10 bg-surface-alt border-t-2 border-l-2 border-line px-4 py-4 align-top"><MatrixTotalValue value={data.grand} comparison /></td>
        </tr></tfoot>
      </table>
    </div>}
    </div>

  </section>;
}

export function PurchaseMatrixSuppliers({ suppliers, onCustomer }: { suppliers: PurchaseMatrixSupplierRow[]; onCustomer: (id: number) => void }) {
  const { t } = useI18n(); const mobile = useIsMobile();
  const identity = (supplier: PurchaseMatrixSupplierRow) => <div className="min-w-0 space-y-1">
    {supplier.customerId != null ? <button type="button" onClick={() => onCustomer(supplier.customerId!)} data-matrix-value-button className={`${action} font-semibold break-words`}>{supplier.customerName}</button>
      : <p className="font-semibold break-words">{supplier.customerName || t('ledger.list.noCustomerName')}</p>}
    <p className="text-sm text-content-secondary">{supplier.customerId != null ? `ID ${supplier.customerId}` : t('matrixUnits.snapshotCustomer')}</p>
    {supplier.salesPartner && <p className="text-sm accent-amber">{t('purchaseMatrix.supplier.salesPartner')}</p>}
  </div>;
  if (!suppliers.length) return <p className="p-5 text-content-secondary">{t('purchaseMatrix.supplier.empty')}</p>;
  return <section className="rounded-xl border border-line bg-surface-card" data-testid="purchase-matrix-suppliers">
    {mobile ? <div className="p-3 space-y-3">{suppliers.map(supplier => <article key={`${supplier.customerId}:${supplier.customerName}`} className="rounded-xl border border-line p-4 space-y-3">
      {identity(supplier)}<p className="text-sm text-content-secondary">{t('purchaseMatrix.supplier.slipCount')} {supplier.slipCount} · {t('purchaseMatrix.lineCount', { count: supplier.lineCount })}</p>
      <MatrixTotalValue value={supplier} /><p className="text-sm text-content-secondary">{t('purchaseMatrix.supplier.lastEntry')} {supplier.lastEntryDate || '—'}</p>
    </article>)}</div> : <div className="overflow-auto max-h-[640px]"><table className="w-full text-base tabular-nums">
      <thead><tr>{['supplier.name', 'supplier.slipCount', 'grandWeight', 'grandAmount', 'avgUnitPrice', 'supplier.lastEntry'].map(key => <th key={key} className="sticky top-0 z-10 bg-surface-alt border-b border-line px-4 py-3 text-left whitespace-nowrap">{key === 'grandWeight' ? t('matrixUnits.quantity') : t(`purchaseMatrix.${key}` as never)}</th>)}</tr></thead>
      <tbody>{suppliers.map(supplier => <tr key={`${supplier.customerId}:${supplier.customerName}`} className="border-b border-line">
        <td className="p-3 min-w-[180px] max-w-[320px] align-top">{identity(supplier)}</td>
        <td className="p-3 align-top">{supplier.slipCount}<p className="text-sm text-content-secondary">{t('purchaseMatrix.lineCount', { count: supplier.lineCount })}</p></td>
        <td className="p-3 min-w-[180px] align-top"><QuantityBreakdownView breakdown={supplier.quantityBreakdown} compact /></td>
        <td className="p-3 align-top font-semibold">{formatYen(supplier.totalAmount)}</td>
        <td className="p-3 min-w-[190px] align-top"><UnitAverageView averages={supplier.unitAverages} excluded={supplier.excludedAmounts} /></td>
        <td className="p-3 align-top whitespace-nowrap">{supplier.lastEntryDate || '—'}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
