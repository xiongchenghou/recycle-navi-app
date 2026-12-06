import type { ReactNode } from 'react';
import type { PurchaseMatrixResponse, PurchaseMatrixCategoryTotal, PurchaseMatrixSupplierRow, PurchaseMatrixBreakdownRow,
  PurchaseMatrixCoverage, PurchaseMatrixMisfiledWarning, PurchaseMatrixCellSlip, QuantityAnalysis, QuantityBreakdown, UnitAverage } from '../types';
import { I18nContext, type I18nContextValue } from '../i18n/LanguageProvider';
import { translate } from '../i18n';
import QuantityBreakdownView from './QuantityBreakdownView';
import UnitAverageView from './UnitAverageView';
import { formatYen } from '../utils/money';
import { matrixUnitPriceChanges } from '../utils/purchaseMatrixUnits';
import { ARCHIVE_FLOOR_DATE, crossesArchiveFloor } from '../utils/purchaseMatrixPeriod';

// Business output stays Japanese, independently of the screen language or user preferences.
const japanese: I18nContextValue = { locale: 'ja-JP', setLocale: () => {}, t: (key, params) => translate('ja-JP', key, params) };
const t = japanese.t;
type PrintValue = QuantityAnalysis & { totalAmount: number; previousQuantityBreakdown?: QuantityBreakdown;
  previousUnitAverages?: UnitAverage[]; prevPeriodDeltaPct?: number | null };

function ValueCells({ value, comparison }: { value?: PrintValue; comparison?: boolean }) {
  const priceChanges = comparison ? matrixUnitPriceChanges(value?.unitAverages, value?.previousUnitAverages) : null;
  return <>
    <td className="matrix-print-money">{value ? formatYen(value.totalAmount) : '—'}
      {comparison && value?.prevPeriodDeltaPct != null && <p className="matrix-print-note">{t('matrixUnits.amountComparison')} {value.prevPeriodDeltaPct > 0 ? '+' : ''}{value.prevPeriodDeltaPct}%</p>}
    </td>
    <td><QuantityBreakdownView breakdown={value?.quantityBreakdown} compact
      comparison={value?.previousQuantityBreakdown} comparisonLabel={comparison ? t('matrixUnits.quantityComparison') : undefined} /></td>
    <td><UnitAverageView averages={value?.unitAverages} excluded={value?.excludedAmounts} />
      {comparison && <p className="matrix-print-note">{t('matrixUnits.printPriceComparison')} {' '}
        {priceChanges?.length ? priceChanges.map((row, index) => <span key={row.unit}>{index > 0 && ' · '}{row.unit}：{row.delta === null ? '—' : `${row.delta > 0 ? '+' : ''}${row.delta.toLocaleString('ja-JP', { maximumFractionDigits: 1 })}%`}</span>) : '—'}
      </p>}
    </td>
  </>;
}

function AmountTable({ children, label }: { children: ReactNode; label: string }) {
  return <table aria-label={label} className="matrix-print-table"><colgroup><col style={{ width: '28%' }} /><col style={{ width: '17%' }} /><col style={{ width: '27%' }} /><col style={{ width: '28%' }} /></colgroup>
    <thead><tr><th>{label}</th><th>{t('purchaseMatrix.grandAmount')}</th><th>{t('matrixUnits.quantity')}</th><th>{t('purchaseMatrix.avgUnitPrice')}</th></tr></thead>
    <tbody>{children}</tbody>
  </table>;
}

type Props = {
  data: PurchaseMatrixResponse; dateFrom: string; dateTo: string; products: string[]; categories: PurchaseMatrixCategoryTotal[];
  grouped: boolean; view: 'matrix' | 'supplier'; suppliers: PurchaseMatrixSupplierRow[]; breakdown: PurchaseMatrixBreakdownRow[];
  coverage: PurchaseMatrixCoverage | null; misfiled: PurchaseMatrixMisfiledWarning | null; pendingExpanded: boolean;
  missingDetailSlips: number; extrasUnavailable: boolean;
  drill: { label: string; from: string; to: string } | null; drillRows: PurchaseMatrixCellSlip[]; drillUnavailable: boolean;
};

export default function PurchaseMatrixPrint({ data, dateFrom, dateTo, products, categories, grouped, view, suppliers, breakdown,
  coverage, misfiled, pendingExpanded, missingDetailSlips, extrasUnavailable, drill, drillRows, drillUnavailable }: Props) {
  const byName = new Map(data.productTotals.map(total => [total.productName, total]));
  const columns = grouped ? categories.map(category => ({ key: category.category, total: category, conflict: category.hasCategoryConflict }))
    : products.map(product => ({ key: product, total: byName.get(product), conflict: byName.get(product)?.categoryConflict }));
  return <I18nContext.Provider value={japanese}><div className="matrix-print-document" lang="ja" data-testid="purchase-matrix-print-layout">
    <header><h1>{t('purchaseMatrix.title')}</h1><p>{dateFrom} ～ {dateTo}</p></header>
    <div className="matrix-print-intro">
      <p>{t('matrixUnits.rules')}</p><p>{t('matrixUnits.fullTotalsNote')}</p>
      {columns.some(column => column.conflict) && <p>⚠ {t('purchaseMatrix.categoryConflict')}</p>}
      {crossesArchiveFloor(dateFrom) && <p>{t('purchaseMatrix.archiveNotice', { date: ARCHIVE_FLOOR_DATE })}</p>}
      {coverage && <p>{t('purchaseMatrix.coverage', { covered: coverage.coveredDays, total: coverage.totalDays })}
        {coverage.pendingCount > 0 && <> · {t('purchaseMatrix.pendingAmount', { count: coverage.pendingCount, amount: formatYen(coverage.pendingAmount) })}</>}</p>}
      {misfiled && <>
        {misfiled.includedCount > 0 && <p>{t('purchaseMatrix.misfiledIncluded', { count: misfiled.includedCount, amount: formatYen(misfiled.includedAmount) })}</p>}
        {misfiled.excludedCount > 0 && <p>{t('purchaseMatrix.misfiledExcluded', { count: misfiled.excludedCount, amount: formatYen(misfiled.excludedAmount) })}</p>}
      </>}
      {missingDetailSlips > 0 && <p>{t('matrixUnits.partialMissing', { count: missingDetailSlips })}</p>}
      {extrasUnavailable && <p>{t('matrixUnits.extrasError')}</p>}
    </div>
    {view === 'matrix' ? <>
      {data.rows.map(row => <section key={row.bucketStart} className="matrix-print-period">
        <h2>{row.bucketLabel}</h2><AmountTable label={t('ui.slip.item.productLabel')}>
          {columns.map(column => {
            const cell = grouped ? row.categoryCells?.[column.key] : row.cells[column.key];
            return <tr key={column.key} className="matrix-print-item"><th scope="row">{column.key}{column.conflict && ' ⚠'}
              {cell && <p className="matrix-print-note">{t('purchaseMatrix.lineCount', { count: cell.count })}</p>}</th>
              {cell ? <ValueCells value={{ ...cell, totalAmount: cell.amount }} /> : <td colSpan={3}>{grouped && row.categoryCells === undefined ? t('quantityStats.unavailable') : '—'}</td>}
            </tr>;
          })}
          <tr className="matrix-print-subtotal"><th scope="row">{t('purchaseMatrix.rowTotal')}<p className="matrix-print-note">{t('purchaseMatrix.lineCount', { count: row.totalCount })}</p></th><ValueCells value={row} /></tr>
        </AmountTable>
      </section>)}
      <section className="matrix-print-totals"><h2>{t('purchaseMatrix.productTotal')}</h2><AmountTable label={t('ui.slip.item.productLabel')}>
        {columns.map(column => <tr key={column.key} className="matrix-print-item"><th scope="row">{column.key}{column.conflict && ' ⚠'}</th><ValueCells value={column.total} comparison={!grouped} /></tr>)}
        <tr className="matrix-print-subtotal"><th scope="row">{t('matrixUnits.allProducts')}<p className="matrix-print-note">{t('purchaseMatrix.lineCount', { count: data.grand.totalCount })}</p></th><ValueCells value={data.grand} comparison /></tr>
      </AmountTable></section>
    </> : <section><h2>{t('purchaseMatrix.view.supplier')}</h2><AmountTable label={t('purchaseMatrix.supplier.name')}>
      {suppliers.map(supplier => <tr key={`${supplier.customerId}:${supplier.customerName}`}><th scope="row">{supplier.customerName || t('ledger.list.noCustomerName')}
        <p className="matrix-print-note">{supplier.customerId == null ? t('matrixUnits.snapshotCustomer') : `ID ${supplier.customerId}`} · {t('purchaseMatrix.supplier.slipCount')} {supplier.slipCount} · {t('purchaseMatrix.lineCount', { count: supplier.lineCount })}</p>
        <p className="matrix-print-note">{t('purchaseMatrix.supplier.lastEntry')} {supplier.lastEntryDate || '—'}{supplier.salesPartner && ` · ${t('purchaseMatrix.supplier.salesPartner')}`}</p>
      </th><ValueCells value={supplier} /></tr>)}
      <tr className="matrix-print-subtotal"><th scope="row">{t('matrixUnits.allProducts')}</th><ValueCells value={data.grand} comparison /></tr>
    </AmountTable></section>}
    <section className="matrix-print-payments"><h2>{t('matrixUnits.breakdown')}</h2><AmountTable label={t('matrixUnits.breakdown')}>
      {breakdown.map(row => <tr key={row.paymentMethod}><th scope="row">{t(`purchaseMatrix.payment.${row.paymentMethod}`)}</th><ValueCells value={row} /></tr>)}
    </AmountTable></section>
    {pendingExpanded && !!coverage?.pendingSlips.length && <section><h2>{t('purchaseMatrix.pendingAmount', { count: coverage.pendingCount, amount: formatYen(coverage.pendingAmount) })}</h2>
      <table className="matrix-print-table"><tbody>{coverage.pendingSlips.map(slip => <tr key={slip.slipId}><td>{slip.printedAt.slice(0, 10)}</td><td>No.{slip.slipNo}</td><th scope="row">{slip.customerName || t('ledger.list.noCustomerName')}</th><td className="matrix-print-money">{formatYen(slip.totalAmount)}</td></tr>)}</tbody></table>
    </section>}
    {drill && <section><h2>{drill.label}</h2><p>{drill.from} ～ {drill.to}</p>
      {drillUnavailable ? <p>{t('purchaseMatrix.drilldownFailed')}</p> : <table className="matrix-print-table"><thead><tr><th>{t('purchaseMatrix.bucketHeader')}</th><th>No.</th><th>{t('purchaseMatrix.supplier.name')}</th><th>{t('matrixUnits.quantity')}</th><th>{t('purchaseMatrix.grandAmount')}</th></tr></thead><tbody>
        {drillRows.map(row => <tr key={row.entryId}><td>{row.entryDate}</td><td>No.{row.slipNo}</td><th scope="row">{row.customerName || t('ledger.list.noCustomerName')}</th>
          <td>{row.netWeight === 0 ? '—' : `${row.netWeight.toLocaleString('ja-JP', { maximumFractionDigits: 2 })} ${row.recordedUnit?.trim() || 'kg'}`}</td><td className="matrix-print-money">{formatYen(row.amount)}</td></tr>)}
      </tbody></table>}
    </section>}
  </div></I18nContext.Provider>;
}
