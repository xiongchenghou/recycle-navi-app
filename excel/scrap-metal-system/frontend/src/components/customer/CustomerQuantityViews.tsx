import type { CustomerDetail, CustomerTaxBasisGroup, CustomerTransactionItem, ProductStatItem } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useIsMobile } from '../../hooks/useIsMobile';
import QuantityBreakdownView from '../QuantityBreakdownView';
import UnitAverageView from '../UnitAverageView';
import { formatYen } from '../../utils/money';

const action = 'inline-flex min-h-touch min-w-touch items-center justify-center rounded-lg px-3 py-2 text-base accent-blue hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400';
const cell = 'px-3 py-3 align-top text-base tabular-nums [overflow-wrap:anywhere]';

export function CustomerQuantitySummary({ detail }: { detail: CustomerDetail }) {
  const { t, locale } = useI18n();
  const coverage = detail.archivedQuantityCoverage;
  const hasArchive = (detail.archivedTransactions ?? 0) > 0 || (coverage?.baselineTransactions ?? 0) > 0;
  return <section className="rounded-xl border border-line bg-surface-card p-4 space-y-3" data-testid="customer-cumulative-quantity">
    <h4 className="text-base font-medium text-content-secondary">{t('customerQuantity.cumulative')}</h4>
    <QuantityBreakdownView breakdown={detail.quantityBreakdown} />
    {hasArchive && <div className="border-t border-line pt-3 space-y-2 text-sm leading-relaxed text-content-secondary" data-testid="customer-archive-quantity-coverage">
      <p>{!coverage ? t('customerQuantity.archiveUnavailable') : coverage.complete
        ? t('customerQuantity.archiveComplete', { matched: coverage.matchedTransactions, total: coverage.baselineTransactions })
        : t('customerQuantity.archiveIncomplete', { matched: coverage.matchedTransactions, total: coverage.baselineTransactions })}</p>
      {coverage && <details><summary className={`${action} justify-start px-0 text-sm cursor-pointer`}>{t('customerQuantity.archiveReference')}</summary>
        <p>{t('customerQuantity.archiveLegacy', { quantity: coverage.legacyTotalQuantity.toLocaleString(locale, { maximumFractionDigits: 2 }) })}</p>
      </details>}
    </div>}
  </section>;
}

function TaxAverages({ groups }: { groups?: CustomerTaxBasisGroup[] }) {
  const { t } = useI18n();
  if (groups === undefined) return <p className="text-sm text-content-secondary">{t('customerQuantity.averageUnavailable')}</p>;
  if (!groups.length) return <p>—</p>;
  return <div className="space-y-3" data-customer-tax-averages>{groups.map(group => <section key={group.taxBasis} className="space-y-1.5">
    <h5 className="text-sm font-medium text-content-secondary">{t(group.taxBasis === 'EXCLUSIVE' ? 'customerQuantity.exclusive' : 'customerQuantity.inclusive')}</h5>
    <UnitAverageView averages={group.unitAverages} excluded={group.excludedAmounts} />
  </section>)}</div>;
}

function ProductCards({ products, ranked = false }: { products: ProductStatItem[]; ranked?: boolean }) {
  const { t } = useI18n();
  const total = products.reduce((sum, product) => sum + product.totalAmount, 0);
  return <div className="space-y-3">{products.map((product, index) => <article key={index} className="rounded-xl border border-line p-4 space-y-3" data-customer-product-row>
    <header className="space-y-1"><h5 className="text-lg font-semibold [overflow-wrap:anywhere]">{ranked && <span className="mr-2 text-content-secondary">#{index + 1}</span>}{product.productName ?? t('customerQuantity.noProduct')}</h5>
      <div className="flex flex-wrap justify-between gap-2 text-base"><span className="text-content-secondary">{t('customerQuantity.lines', { count: product.txCount })}</span><strong className="tabular-nums [overflow-wrap:anywhere]">{formatYen(product.totalAmount)}</strong></div>
      {!ranked && <p className="text-sm text-content-secondary">{t('customerQuantity.share')} {total > 0 ? `${(product.totalAmount / total * 100).toFixed(1)}%` : '—'}</p>}
    </header>
    <div className="grid gap-3 sm:grid-cols-2"><div><p className="mb-1 text-sm text-content-secondary">{t('customerQuantity.quantity')}</p><QuantityBreakdownView breakdown={product.quantityBreakdown} compact /></div>
      <div><p className="mb-1 text-sm text-content-secondary">{t('customerQuantity.average')}</p><TaxAverages groups={product.taxBasisGroups} /></div></div>
  </article>)}</div>;
}

export function CustomerStatistics({ detail }: { detail: CustomerDetail }) {
  const { t } = useI18n(); const mobile = useIsMobile();
  const months = (detail.monthlyTrend ?? []).slice(-12);
  const products = detail.productComposition ?? [];
  const top = detail.topProducts ?? [];
  const maxAmount = Math.max(1, ...months.map(month => Math.abs(month.totalAmount)));
  const total = products.reduce((sum, product) => sum + product.totalAmount, 0);
  return <div className="space-y-6" data-testid="customer-quantity-statistics">
    <p className="text-sm leading-relaxed text-content-secondary">{t('customerQuantity.publicScope')}</p>
    {months.length > 0 && <section className="space-y-3"><h4 className="text-lg font-semibold">{t('customerQuantity.monthly')}</h4>
      <div className="space-y-3">{months.map(month => <article key={month.month} className="rounded-xl border border-line p-4" data-customer-month>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(180px,1fr)]"><div>
          <div className="flex flex-wrap items-baseline justify-between gap-2"><h5 className="text-base font-semibold">{month.month}</h5><p className="text-base font-semibold tabular-nums [overflow-wrap:anywhere]">{formatYen(month.totalAmount)}</p></div>
          <p className="mt-1 text-sm text-content-secondary">{t('customerQuantity.transactions', { count: month.txCount })}</p>
          <div aria-hidden="true" className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-alt"><div className={`h-full ${month.totalAmount < 0 ? 'bg-amber-500' : 'bg-blue-500'}`} style={{ width: `${Math.abs(month.totalAmount) / maxAmount * 100}%` }} /></div>
        </div><div><p className="mb-1 text-sm text-content-secondary">{t('customerQuantity.quantity')}</p><QuantityBreakdownView breakdown={month.quantityBreakdown} compact /></div></div>
      </article>)}</div>
    </section>}
    {products.length > 0 && <section className="space-y-3"><h4 className="text-lg font-semibold">{t('customerQuantity.composition')}</h4>
      <p className="text-sm leading-relaxed text-content-secondary">{t('customerQuantity.averageRules')}</p>
      {mobile ? <ProductCards products={products} /> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] table-fixed" aria-label={t('customerQuantity.composition')}><colgroup><col className="w-[24%]" /><col className="w-[22%]" /><col className="w-[22%]" /><col className="w-[32%]" /></colgroup>
        <thead><tr className="border-b border-line text-sm text-content-secondary"><th className="p-3 text-left">{t('customerQuantity.product')}</th><th className="p-3 text-right">{t('customerQuantity.lineAmount')}</th><th className="p-3 text-left">{t('customerQuantity.quantity')}</th><th className="p-3 text-left">{t('customerQuantity.average')}</th></tr></thead>
        <tbody>{products.map((product, index) => <tr key={index} className="border-b border-line" data-customer-product-row>
          <th scope="row" className={`${cell} text-left font-medium`}>{product.productName ?? t('customerQuantity.noProduct')}<p className="mt-1 text-sm font-normal text-content-secondary">{t('customerQuantity.lines', { count: product.txCount })}</p></th>
          <td className={`${cell} text-right font-semibold`}>{formatYen(product.totalAmount)}<p className="mt-1 text-sm font-normal text-content-secondary">{t('customerQuantity.share')} {total > 0 ? `${(product.totalAmount / total * 100).toFixed(1)}%` : '—'}</p></td>
          <td className={cell}><QuantityBreakdownView breakdown={product.quantityBreakdown} compact /></td><td className={cell}><TaxAverages groups={product.taxBasisGroups} /></td>
        </tr>)}</tbody></table></div>}
    </section>}
    {top.length > 0 && <section className="space-y-3"><h4 className="text-lg font-semibold">{t('customerQuantity.topProducts')}</h4><ProductCards products={top} ranked /></section>}
    {!months.length && !products.length && !top.length && <p className="py-6 text-base text-content-secondary">{t('customerQuantity.noStatistics')}</p>}
  </div>;
}

export function CustomerTransactionRows({ rows, onSelect }: { rows: CustomerTransactionItem[]; onSelect: (row: CustomerTransactionItem) => void }) {
  const { t, locale } = useI18n(); const mobile = useIsMobile();
  const date = (value: string) => { const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString(locale, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); };
  const link = (row: CustomerTransactionItem) => <button type="button" className={action} onClick={() => onSelect(row)}>No.{row.slipNo}</button>;
  if (mobile) return <div className="space-y-3" data-testid="customer-transactions-mobile">{rows.map(row => <article key={row.id} className="rounded-xl border border-line p-4 space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-2">{link(row)}<p className="text-sm text-content-secondary">{date(row.transactionDate)}</p></header>
    <div className="flex flex-wrap justify-between gap-3"><div><p className="mb-1 text-sm text-content-secondary">{t('customerQuantity.quantity')}</p><QuantityBreakdownView breakdown={row.quantityBreakdown} compact /></div><div><p className="mb-1 text-sm text-content-secondary">{t('customerQuantity.amount')}</p><p className="text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">{formatYen(row.totalAmount)}</p></div></div>
    <p className="text-sm text-content-secondary [overflow-wrap:anywhere]">{t('customerQuantity.operator')}：{row.operatorName || '—'}</p>
    {row.remarks && <p className="border-t border-line pt-3 text-base whitespace-pre-wrap [overflow-wrap:anywhere]">{row.remarks}</p>}
  </article>)}</div>;
  return <div className="overflow-x-auto" data-testid="customer-transactions-desktop"><table className="w-full min-w-[700px] table-fixed" aria-label={t('customerQuantity.history')}><colgroup><col className="w-[14%]" /><col className="w-[23%]" /><col className="w-[23%]" /><col className="w-[22%]" /><col className="w-[18%]" /></colgroup>
    <thead><tr className="border-b border-line text-sm text-content-secondary"><th className="p-3 text-left">{t('customerQuantity.slipNo')}</th><th className="p-3 text-left">{t('customerQuantity.date')} / {t('customerQuantity.operator')}</th><th className="p-3 text-left">{t('customerQuantity.quantity')}</th><th className="p-3 text-right">{t('customerQuantity.amount')}</th><th className="p-3 text-left">{t('customerQuantity.remarks')}</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id} className="border-b border-line hover:bg-surface-hover"><td className={cell}>{link(row)}</td><td className={cell}>{date(row.transactionDate)}<p className="mt-1 text-sm text-content-secondary">{row.operatorName || '—'}</p></td><td className={cell}><QuantityBreakdownView breakdown={row.quantityBreakdown} compact /></td><td className={`${cell} text-right font-semibold`}>{formatYen(row.totalAmount)}</td><td className={`${cell} whitespace-pre-wrap`}>{row.remarks || '—'}</td></tr>)}</tbody>
  </table></div>;
}
