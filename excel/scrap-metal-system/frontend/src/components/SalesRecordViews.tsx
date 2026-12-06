import type { SalesRecordRow, SalesTaxBasisGroup, SalesByCustomer, SalesByProduct, SalesMonthlyPoint } from '../api/salesRecords';
import { useI18n } from '../i18n/useI18n';
import { useIsMobile } from '../hooks/useIsMobile';
import QuantityBreakdownView from './QuantityBreakdownView';
import UnitAverageView from './UnitAverageView';
import { formatYen } from '../utils/money';
import { unitPriceExclTax, unitPriceInclTax, grossMinusEmpty, salesSlipHref } from '../utils/salesRecords';
import { salesDate, salesPrice, salesQuantity } from '../utils/salesRecordDisplay';

const cell = 'px-4 py-3 align-top text-base tabular-nums [overflow-wrap:anywhere]';
const action = 'inline-flex min-h-touch min-w-touch items-center rounded-lg px-3 py-2 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400';

export function SalesTaxAverages({ groups }: { groups?: SalesTaxBasisGroup[] }) {
  const { t } = useI18n();
  if (groups === undefined) return <p className="text-sm text-content-secondary">{t('salesRecords.averagesUnavailable')}</p>;
  if (!groups.length) return <p>—</p>;
  return <div className="space-y-3" data-sales-tax-averages>{groups.map(group => <section key={group.taxBasis} className="space-y-1.5">
    <h4 className="text-sm font-medium text-content-secondary">{t(group.taxBasis === 'EXCLUSIVE' ? 'salesRecords.exclusiveBasis' : 'salesRecords.inclusiveBasis')}</h4>
    <UnitAverageView averages={group.unitAverages} excluded={group.excludedAmounts} />
  </section>)}</div>;
}

function RecordStatus({ row }: { row: SalesRecordRow }) {
  const { t } = useI18n();
  return <div className="flex flex-wrap gap-2 text-sm">
    {row.taxRate != null && row.priceTaxMode === 'INCL' && <span className="rounded bg-surface-badge px-2 py-1 text-content-secondary">{t('slip.sale.priceTax.incl')}</span>}
    {row.taxRate == null && <span className="rounded bg-surface-badge px-2 py-1 text-content-secondary" title={t('salesRecords.legacyTaxHelp')}>{t('salesRecords.legacyTax')}</span>}
    {!row.explicitSale && <span className="rounded accent-amber-bg accent-amber px-2 py-1" title={t('salesRecords.rescuedHelp')}>{t('salesRecords.rescued')}</span>}
  </div>;
}

function RecordLink({ row }: { row: SalesRecordRow }) {
  return row.slipNo != null ? <a className={`${action} accent-blue underline`} href={salesSlipHref(row.slipNo)} target="_blank" rel="noreferrer">No.{row.slipNo}</a>
    : <span className="text-sm text-content-secondary">ID {row.slipId}</span>;
}

export function SalesRecordRows({ rows, onVoid }: { rows: SalesRecordRow[]; onVoid: (row: SalesRecordRow) => void }) {
  const { t, locale } = useI18n(); const mobile = useIsMobile();
  const quantity = (row: SalesRecordRow, value: number | null) => salesQuantity(value, row.recordedUnit, locale);
  const price = (row: SalesRecordRow, value: number | null) => salesPrice(value, row.recordedUnit, locale);
  const measure = (row: SalesRecordRow) => [
    { key: 'emptyWeight' as const, value: quantity(row, row.emptyWeight) },
    { key: 'grossWeight' as const, value: quantity(row, row.grossWeight) },
    { key: 'baseQuantity' as const, value: quantity(row, grossMinusEmpty(row.grossWeight, row.emptyWeight)) },
    { key: 'dust' as const, value: quantity(row, row.dustDeduction) },
    { key: 'weightDeduction' as const, value: quantity(row, row.weightDeduction) },
  ];
  if (!rows.length) return <p className="p-6 text-base text-content-secondary">{t('salesRecords.emptyRows')}</p>;
  if (mobile) return <div className="space-y-4 p-3" data-testid="sales-records-mobile-rows">{rows.map((row, index) => <article key={`${row.slipId}:${row.lineNo}:${index}`} className="rounded-xl border border-line p-4 space-y-4">
    <header className="space-y-2"><div className="flex items-start justify-between gap-3"><div className="min-w-0">
      <p className="text-sm text-content-secondary">{salesDate(row.transactionDate, locale)}</p>
      <h2 className="mt-1 text-lg font-semibold break-words">{row.customerName || t('salesRecords.noName')}</h2>
      <p className="text-sm text-content-secondary">{row.customerId == null ? t('salesRecords.unlinked') : `ID ${row.customerId}`}</p>
    </div><RecordLink row={row} /></div><RecordStatus row={row} /></header>
    <h3 className="border-t border-line pt-3 text-lg font-semibold break-words">{row.productName || t('salesRecords.noProduct')}</h3>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-base tabular-nums [overflow-wrap:anywhere]">
      <div><dt className="text-sm text-content-secondary">{t('salesRecords.netQuantity')}</dt><dd className="mt-1 font-semibold">{quantity(row, row.netWeight)}</dd></div>
      <div><dt className="text-sm text-content-secondary">{t('salesRecords.lineAmount')}</dt><dd className="mt-1 font-semibold">{row.amount == null ? '—' : formatYen(row.amount)}</dd></div>
      <div><dt className="text-sm text-content-secondary">{t('salesRecords.unitPriceExcl')}</dt><dd className="mt-1">{price(row, unitPriceExclTax(row.unitPrice, row.taxRate, row.priceTaxMode))}</dd></div>
      <div><dt className="text-sm text-content-secondary">{t('salesRecords.unitPriceIncl')}</dt><dd className="mt-1">{price(row, unitPriceInclTax(row.unitPrice, row.taxRate, row.priceTaxMode))}</dd></div>
    </dl>
    <details className="border-t border-line pt-1"><summary className={`${action} w-full font-medium`}>{t('salesRecords.measurements')}</summary>
      <dl className="grid grid-cols-2 gap-3 pt-2 text-base tabular-nums [overflow-wrap:anywhere]">{measure(row).map(item => <div key={item.key}><dt className="text-sm text-content-secondary">{t(`salesRecords.${item.key}`)}</dt><dd className="mt-1">{item.value}</dd></div>)}
        <div><dt className="text-sm text-content-secondary">{t('salesRecords.dustRate')}</dt><dd className="mt-1">{row.dustRate == null ? '—' : `${row.dustRate}%`}</dd></div>
      </dl>
    </details>
    <div className="border-t border-line pt-2 text-right"><button type="button" className={`${action} accent-red hover:bg-surface-hover`} onClick={() => onVoid(row)}>{t('salesRecords.void')}</button></div>
  </article>)}</div>;
  const headers = ['date', 'product', 'emptyWeight', 'grossWeight', 'baseQuantity', 'dust', 'netQuantity', 'unitPriceExcl', 'unitPriceIncl', 'lineAmount', 'customer', 'slip', 'actions'] as const;
  return <div className="overflow-auto" data-testid="sales-records-desktop-rows"><table className="w-full min-w-[1580px] border-collapse text-base">
    <thead><tr>{headers.map(key => <th key={key} scope="col" className={`${cell} bg-surface-alt border-b border-line text-left font-medium`}>{t(`salesRecords.${key}`)}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={`${row.slipId}:${row.lineNo}:${index}`} className="border-b border-line hover:bg-surface-hover">
      <td className={`${cell} whitespace-nowrap`}>{salesDate(row.transactionDate, locale)}</td>
      <td className={`${cell} min-w-[180px] max-w-[300px] font-medium`}>{row.productName || t('salesRecords.noProduct')}</td>
      <td className={cell}>{quantity(row, row.emptyWeight)}</td><td className={cell}>{quantity(row, row.grossWeight)}</td>
      <td className={cell}>{quantity(row, grossMinusEmpty(row.grossWeight, row.emptyWeight))}</td><td className={cell}>{quantity(row, row.dustDeduction)}</td>
      <td className={`${cell} font-semibold`}>{quantity(row, row.netWeight)}</td>
      <td className={cell}>{price(row, unitPriceExclTax(row.unitPrice, row.taxRate, row.priceTaxMode))}</td><td className={cell}>{price(row, unitPriceInclTax(row.unitPrice, row.taxRate, row.priceTaxMode))}</td>
      <td className={`${cell} font-semibold`}>{row.amount == null ? '—' : formatYen(row.amount)}</td>
      <td className={`${cell} min-w-[180px] max-w-[280px]`}>{row.customerName || t('salesRecords.noName')}<p className="mt-1 text-sm text-content-secondary">{row.customerId == null ? t('salesRecords.unlinked') : `ID ${row.customerId}`}</p></td>
      <td className={`${cell} min-w-[180px]`}><RecordLink row={row} /><RecordStatus row={row} /></td>
      <td className={cell}><button type="button" className={`${action} accent-red hover:bg-surface-hover`} onClick={() => onVoid(row)}>{t('salesRecords.void')}</button></td>
    </tr>)}</tbody>
  </table></div>;
}

export function SalesCustomerRows({ rows }: { rows: SalesByCustomer[] }) {
  const { t, locale } = useI18n(); const mobile = useIsMobile();
  const name = (row: SalesByCustomer) => <div className="min-w-0"><h3 className="font-semibold break-words">{row.customerName || t('salesRecords.noName')}</h3><p className="mt-1 text-sm text-content-secondary">{row.customerId == null ? t('salesRecords.unlinked') : `ID ${row.customerId}`}</p></div>;
  if (!rows.length) return <p className="p-6 text-content-secondary">{t('salesRecords.empty')}</p>;
  if (mobile) return <div className="space-y-3 p-3" data-testid="sales-records-mobile-customers">{rows.map((row, index) => <article key={`${row.customerId}:${index}`} className="space-y-3 rounded-xl border border-line p-4">
    {name(row)}<p className="text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">{formatYen(row.totalInclTax)}</p>
    <p className="text-sm text-content-secondary">{t('salesRecords.slipCountValue', { count: row.slipCount })} · {t('salesRecords.lastDate')} {salesDate(row.lastDate, locale)}</p>
    <QuantityBreakdownView breakdown={row.quantityBreakdown} compact /><SalesTaxAverages groups={row.taxBasisGroups} />
  </article>)}</div>;
  const headers = ['customer', 'slipCount', 'netQuantity', 'salesIncl', 'average', 'lastDate'] as const;
  return <div className="overflow-auto"><table className="w-full min-w-[1060px] text-base"><thead><tr>{headers.map(key => <th key={key} className={`${cell} bg-surface-alt text-left`}>{t(`salesRecords.${key}`)}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={`${row.customerId}:${index}`} className="border-t border-line"><td className={`${cell} min-w-[200px] max-w-[340px]`}>{name(row)}</td><td className={cell}>{row.slipCount}</td>
      <td className={`${cell} min-w-[180px]`}><QuantityBreakdownView breakdown={row.quantityBreakdown} compact /></td><td className={`${cell} font-semibold`}>{formatYen(row.totalInclTax)}</td>
      <td className={`${cell} min-w-[230px]`}><SalesTaxAverages groups={row.taxBasisGroups} /></td><td className={`${cell} whitespace-nowrap`}>{salesDate(row.lastDate, locale)}</td></tr>)}</tbody>
  </table></div>;
}

export function SalesProductRows({ rows }: { rows: SalesByProduct[] }) {
  const { t } = useI18n(); const mobile = useIsMobile();
  const name = (row: SalesByProduct) => <div className="space-y-2"><h3 className="font-semibold break-words">{row.productName || t('salesRecords.noProduct')}</h3>
    <p className="text-sm text-content-secondary">{row.category || t('salesRecords.noCategory')} · {t('salesRecords.lineCountValue', { count: row.lineCount })}</p>
    {row.mixedTax && <p className="text-sm accent-amber">{t('salesRecords.mixedTax')}</p>}</div>;
  if (!rows.length) return <p className="p-6 text-content-secondary">{t('salesRecords.empty')}</p>;
  if (mobile) return <div className="space-y-3 p-3" data-testid="sales-records-mobile-products">{rows.map((row, index) => <article key={`${row.productName}:${index}`} className="space-y-3 rounded-xl border border-line p-4">
    {name(row)}<QuantityBreakdownView breakdown={row.quantityBreakdown} compact /><SalesTaxAverages groups={row.taxBasisGroups} />
    <p className="border-t border-line pt-3 text-base font-semibold tabular-nums [overflow-wrap:anywhere]">{t('salesRecords.lineAmount')} {formatYen(row.lineAmount)}</p>
  </article>)}</div>;
  return <div className="overflow-auto"><table className="w-full min-w-[940px] text-base"><thead><tr>{(['product', 'netQuantity', 'average', 'lineAmount'] as const).map(key => <th key={key} className={`${cell} bg-surface-alt text-left`}>{t(`salesRecords.${key}`)}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={`${row.productName}:${index}`} className="border-t border-line"><td className={`${cell} min-w-[240px] max-w-[380px]`}>{name(row)}</td>
      <td className={`${cell} min-w-[180px]`}><QuantityBreakdownView breakdown={row.quantityBreakdown} compact /></td><td className={`${cell} min-w-[260px]`}><SalesTaxAverages groups={row.taxBasisGroups} /></td><td className={`${cell} font-semibold`}>{formatYen(row.lineAmount)}</td></tr>)}</tbody>
  </table></div>;
}

export function SalesMonthlyRows({ rows }: { rows: SalesMonthlyPoint[] }) {
  const { t } = useI18n();
  const maximum = Math.max(1, ...rows.map(row => Math.abs(Number(row.totalInclTax) || 0)));
  if (!rows.length) return <p className="p-6 text-content-secondary">{t('salesRecords.empty')}</p>;
  return <div className="grid gap-4 p-3 md:p-5 xl:grid-cols-2" data-testid="sales-records-monthly">{rows.map(row => <article key={`${row.year}:${row.month}`} className="min-w-0 rounded-xl border border-line p-4 space-y-3">
    <header className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-lg font-semibold tabular-nums">{row.year}/{String(row.month).padStart(2, '0')}</h3><p className="text-sm text-content-secondary">{t('salesRecords.slipCountValue', { count: row.slipCount })}</p></header>
    <p className="text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">{formatYen(row.totalInclTax)}</p>
    <div className="h-2 rounded bg-surface-alt" aria-hidden="true"><div className={`h-full rounded ${row.totalInclTax < 0 ? 'bg-red-500' : 'bg-blue-500'}`} style={{ width: `${Math.abs(row.totalInclTax) / maximum * 100}%` }} /></div>
    <QuantityBreakdownView breakdown={row.quantityBreakdown} compact /><SalesTaxAverages groups={row.taxBasisGroups} />
  </article>)}</div>;
}
