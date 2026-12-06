import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { readReportLinkParams } from '../utils/reportLinks';
import { toast } from 'sonner';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import { statsApi } from '../api/statistics';
import type { CustomerContribution, ProductMargin, CopperCorrelationPoint } from '../api/statistics';
import { getApiErrorMessage } from '../api/client';
import { Badge, Skeleton } from '../components/ui';
import type { DashboardV2, QuantityBreakdown } from '../types';
import QuantityBreakdownView from '../components/QuantityBreakdownView';
import { mergeQuantityBreakdowns } from '../utils/quantityBreakdown';
import { recordedKg, reportRangeError, unitPickerKind } from '../utils/reportUnitAnalysis';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  ComposedChart,
  Line,
  PieChart,
  Pie,
  Cell,
  Label,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceLine,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { CHART_COLORS, useChartAxisColors } from '../utils/chartColors';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';
import type { I18nContextValue } from '../i18n/LanguageProvider';
import { DateField } from '../components/ui';
import SelectField from '../components/ui/SelectField';
import Segmented from '../components/ui/Segmented';

type Translate = I18nContextValue['t'];

interface DailyStat {
  quantityBreakdown?: QuantityBreakdown;
  productName: string;
  totalWeight: number;
  totalAmount: number;
  transactionCount: number;
}


function fmt(n: number): string {
  return n.toLocaleString('ja-JP');
}

function fmtCompact(n: number, locale: string): string {
  return n.toLocaleString(locale, { notation: 'compact', maximumFractionDigits: 1 });
}

/* ── Skeleton ── */
function SkeletonReports() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-14 rounded-xl" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/* ── KPI card ── */
function KpiCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="system-panel bg-surface-card p-5">
      <p className="system-note font-medium text-content-secondary">{label}</p>
      <p className="system-metric text-content mt-2">{value}</p>
      {sub && <p className="system-note text-content-secondary mt-2">{sub}</p>}
    </div>
  );
}

/* ── Trend tooltip ── */
function TrendTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ value: number; dataKey: string }>;
  label?: string;
}) {
  const { t } = useI18n();
  if (!active || !payload?.length) return null;
  return (
    <div
      className="system-caption backdrop-blur shadow-lg rounded-lg px-3 py-2 text-xs border border-line"
      style={{ backgroundColor: 'rgb(var(--card-bg) / 0.95)' }}
    >
      <div className="font-medium text-content mb-1">{label}</div>
      {payload.map((p, i) => (
        <div key={i} className="flex justify-between gap-4">
          <span className="text-content-secondary">{p.dataKey === 'totalAmount' ? t('reports.chart.amount') : t('reports.chart.count')}</span>
          <span className="font-medium">
            {p.dataKey === 'totalAmount' ? `¥${fmt(p.value)}` : t('reports.count.transactions', { count: p.value })}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ── Donut center label ── */
// recharts 3.x は <Label content> に極座標 {cx,cy} ではなく矩形 {x,y,width,height} を
// 渡す。固定値や cx 直読みだと SVG 原点(左上)に描かれて見切れる。両対応で中心を取る。
function DonutCenter({ viewBox, total }: {
  viewBox?: { cx?: number; cy?: number; x?: number; y?: number; width?: number; height?: number };
  total: number;
}) {
  const { t, locale } = useI18n();
  const cx = viewBox?.cx ?? ((viewBox?.x ?? 0) + (viewBox?.width ?? 0) / 2);
  const cy = viewBox?.cy ?? ((viewBox?.y ?? 0) + (viewBox?.height ?? 0) / 2);
  return (
    <>
      <text x={cx} y={cy - 8} textAnchor="middle" className="fill-current text-content-tertiary text-[10px]">
        {t('reports.total')}
      </text>
      <text
        x={cx}
        y={cy + 14}
        textAnchor="middle"
        className="fill-current text-content text-sm font-bold"
      >{`¥${fmtCompact(total, locale)}`}</text>
    </>
  );
}

/* ── Chart section: empty state ── */
function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="h-full min-h-[200px] flex items-center justify-center text-content-tertiary text-sm">
      {message}
    </div>
  );
}

/* ── Ranking badge (top-3 highlighted) ── */
function RankCell({ rank }: { rank: number }) {
  const { t } = useI18n();
  if (rank === 1) return <Badge variant="orange" size="sm">{t('reports.rank', { rank })}</Badge>;
  if (rank === 2) return <Badge variant="gray" size="sm">{t('reports.rank', { rank })}</Badge>;
  if (rank === 3) return <Badge variant="blue" size="sm">{t('reports.rank', { rank })}</Badge>;
  return <span className="system-caption system-number text-xs text-content-tertiary tabular-nums">{rank}</span>;
}

/* ── Unit-aware analysis presentation ── */
function analysisNumber(value: number | null | undefined): string {
  return value != null && Number.isFinite(value)
    ? value.toLocaleString('ja-JP', { maximumFractionDigits: 2 }) : '—';
}

function analysisPrice(value: number | null | undefined, unit: string, signed = false): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  return `${sign}¥${analysisNumber(Math.abs(value))}/${unit}`;
}

function ExcludedAmountNote({ amounts }: { amounts?: { zeroQuantityAmount: number; unknownUnitAmount: number } }) {
  const { t } = useI18n();
  if (!amounts) return null;
  const hasZero = Number.isFinite(amounts.zeroQuantityAmount) && amounts.zeroQuantityAmount !== 0;
  if (!hasZero) return null;
  const details = [
    hasZero ? t('reports.excluded.zeroQuantity', { amount: analysisNumber(amounts.zeroQuantityAmount) }) : '',
  ].filter(Boolean).join(t('reports.separator'));
  return <p className="mt-2 text-sm leading-relaxed text-content-secondary [overflow-wrap:anywhere]">{t('reports.excluded.prefix', { details })}</p>;
}

function UnitAverageList({ averages }: { averages: CustomerContribution['unitAverages'] }) {
  const { t } = useI18n();
  if (!averages) return <p className="text-sm text-content-secondary">{t('reports.average.unavailable')}</p>;
  if (averages.length === 0) return <span className="text-content-secondary">—</span>;
  return <div className="space-y-1.5 tabular-nums [overflow-wrap:anywhere]">
    {averages.map(row => <p key={row.unit}>{analysisPrice(row.avgUnitPrice, row.unit)}{row.avgUnitPrice == null && `（${row.unit}）`}</p>)}
  </div>;
}

/* ── Section: 顧客貢献度ランキング ── */
function CustomerContributionSection({ rows }: { rows: CustomerContribution[] }) {
  const ax = useChartAxisColors();
  const { t, locale } = useI18n();
  if (rows.length === 0) return <div className="system-panel bg-surface-card p-5"><ChartEmpty message={t('reports.empty.purchase')} /></div>;
  const customerKey = (row: CustomerContribution) => `${row.customerId ?? 'unregistered'}:${row.customerName}`;
  const chartRows = rows.slice(0, 10).map((row, index) => ({ ...row, chartLabel: `${index + 1}. ${row.customerName}` }));
  const identityText = (row: CustomerContribution) => row.customerId != null
    ? t('reports.customer.id', { id: row.customerId })
    : row.quantityBreakdown ? t('reports.customer.unregistered') : t('reports.customer.identityUnknown');
  const identity = (row: CustomerContribution) => <p className="mt-1 text-sm text-content-secondary [overflow-wrap:anywhere]">
    {row.plateNo && `${t('reports.customer.plate', { plate: row.plateNo })} · `}{identityText(row)}
  </p>;
  return (
    <div className="space-y-5" data-testid="report-customer-analysis">
      <div className="system-panel bg-surface-card p-4 sm:p-5">
        <h3 className="system-section-title font-semibold text-content mb-4">{t('reports.customer.topPurchase', { count: chartRows.length })}</h3>
        <ResponsiveContainer width="100%" height={Math.max(240, chartRows.length * 48)}>
          <BarChart data={chartRows} layout="vertical" margin={{ left: 0, right: 20, top: 5, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 12, fill: 'rgb(var(--text-secondary))' }} stroke={ax.axis} tickFormatter={(v: number) => fmtCompact(v, locale)} />
            <YAxis type="category" dataKey="chartLabel" width={100} tick={{ fontSize: 12, fill: 'rgb(var(--text-secondary))' }} stroke={ax.axis}
              tickFormatter={(label: string) => label.length > 10 ? `${label.slice(0, 9)}…` : label} />
            <Tooltip itemStyle={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}
              formatter={(v) => [`¥${fmt(Number(v))}`, t('reports.customer.purchaseAmount')]}
              labelFormatter={(label) => {
                const row = chartRows.find(item => item.chartLabel === label);
                return row ? t('reports.customer.tooltip', {
                  name: row.customerName,
                  identity: identityText(row),
                  plate: row.plateNo ? ` · ${t('reports.customer.plate', { plate: row.plateNo })}` : '',
                  count: row.slipCount,
                  share: row.sharePercent,
                }) : String(label);
              }}
              contentStyle={{ background: 'rgb(var(--card-bg))', borderColor: 'rgb(var(--border-color))', maxWidth: 280, whiteSpace: 'normal', overflowWrap: 'anywhere' }}
            />
            <Bar dataKey="totalAmount" radius={[0, 4, 4, 0]} maxBarSize={32} isAnimationActive={false}>
              {chartRows.map((row, i) => <Cell key={customerKey(row)} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="system-panel bg-surface-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-line">
          <h3 className="system-section-title font-semibold text-content">{t('reports.customer.ranking')}</h3>
          <p className="mt-2 text-sm leading-relaxed text-content-secondary">{t('reports.customer.averageHelp')}</p>
        </div>
        <div className="hidden md:block system-data-region overflow-x-auto">
          <table className="system-table w-full min-w-[900px] text-base">
            <thead className="bg-surface-alt text-sm text-content-secondary">
              <tr>
                <th className="px-4 py-3 text-left">{t('reports.column.rank')}</th>
                <th className="px-4 py-3 text-left">{t('reports.column.customer')}</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">{t('reports.column.slips')}</th>
                <th className="px-4 py-3 text-right">{t('reports.column.quantity')}</th>
                <th className="px-4 py-3 text-right">{t('reports.customer.purchaseAmount')}</th>
                <th className="px-4 py-3 text-right">{t('reports.column.unitAverage')}</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">{t('reports.column.share')}</th>
              </tr>
            </thead>
            <tbody className="divide-y t-divide">
              {rows.map((row, index) => <tr key={customerKey(row)} className="align-top hover:bg-surface-hover">
                <td className="px-4 py-4"><RankCell rank={index + 1} /></td>
                <td className="px-4 py-4 min-w-[180px] max-w-xs"><p className="font-medium text-content [overflow-wrap:anywhere]">{row.customerName}</p>{identity(row)}</td>
                <td className="px-4 py-4 text-right tabular-nums">{fmt(row.slipCount)}</td>
                <td className="px-4 py-4 min-w-[145px] text-right"><QuantityBreakdownView breakdown={row.quantityBreakdown} compact /></td>
                <td className="px-4 py-4 text-right font-semibold tabular-nums whitespace-nowrap">¥{fmt(Math.floor(row.totalAmount))}</td>
                <td className="px-4 py-4 min-w-[180px] max-w-xs text-right"><UnitAverageList averages={row.unitAverages} /><ExcludedAmountNote amounts={row.excludedAmounts} /></td>
                <td className="px-4 py-4 text-right tabular-nums">{row.sharePercent.toFixed(1)}%</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <ol className="md:hidden divide-y t-divide">
          {rows.map((row, index) => <li key={customerKey(row)} className="p-4 space-y-4">
            <div className="flex items-start gap-3"><div className="shrink-0 pt-0.5"><RankCell rank={index + 1} /></div><div className="min-w-0"><p className="text-base font-semibold leading-relaxed text-content [overflow-wrap:anywhere]">{row.customerName}</p>{identity(row)}</div></div>
            <div><p className="text-sm text-content-secondary">{t('reports.customer.purchaseAmount')}</p><p className="mt-1 text-2xl font-semibold text-content tabular-nums [overflow-wrap:anywhere]">¥{fmt(Math.floor(row.totalAmount))}</p><p className="mt-1 text-sm text-content-secondary">{t('reports.customer.cardMeta', { count: fmt(row.slipCount), share: row.sharePercent.toFixed(1) })}</p></div>
            <div className="border-t border-line pt-3 space-y-3">
              <div><p className="mb-1.5 text-sm text-content-secondary">{t('reports.column.quantity')}</p><QuantityBreakdownView breakdown={row.quantityBreakdown} compact /></div>
              <div><p className="mb-1.5 text-sm text-content-secondary">{t('reports.column.unitAverage')}</p><UnitAverageList averages={row.unitAverages} /><ExcludedAmountNote amounts={row.excludedAmounts} /></div>
            </div>
          </li>)}
        </ol>
      </div>
    </div>
  );
}

/* ── Section: 品目マージン分析 ── */
function ProductMarginSection({ rows }: { rows: ProductMargin[] }) {
  const ax = useChartAxisColors();
  const { t, locale } = useI18n();
  const [chosenUnit, setChosenUnit] = useState('kg');
  const units = Array.from(new Set(rows.flatMap(row => row.unitMargins?.map(value => value.unit) ?? []))).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const unit = units.includes(chosenUnit) ? chosenUnit : units[0];
  const unitPicker = unitPickerKind(units.length);
  const chartRows = rows.flatMap(row => {
    const entry = row.unitMargins?.find(value => value.unit === unit);
    return entry?.margin != null && Number.isFinite(entry.margin) ? [{ productName: row.productName, margin: entry.margin }] : [];
  });
  if (rows.length === 0) return <div className="system-panel bg-surface-card p-5"><ChartEmpty message={t('reports.empty.transactions')} /></div>;
  const amount = (value: number | null) => value == null ? '—' : `¥${fmt(Math.floor(value))}`;
  const differenceClass = (value: number | null | undefined) => value == null ? 'text-content-secondary' : value < 0 ? 'accent-red' : 'text-content';
  const side = (row: ProductMargin, purchase: boolean) => <div className="min-w-0 space-y-1">
    <p className="text-sm text-content-secondary">{purchase ? t('reports.margin.purchaseAmount') : t('reports.margin.saleAmount')}</p>
    <p className="text-lg font-semibold tabular-nums text-content [overflow-wrap:anywhere]">{amount(purchase ? row.purchaseAmount : row.saleAmount)}</p>
    <QuantityBreakdownView breakdown={purchase ? row.purchaseQuantityBreakdown : row.saleQuantityBreakdown} compact />
    <ExcludedAmountNote amounts={purchase ? row.purchaseExcludedAmounts : row.saleExcludedAmounts} />
  </div>;
  return (
    <div className="space-y-5" data-testid="report-margin-analysis">
      <div className="system-panel bg-surface-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1"><h3 className="system-section-title font-semibold text-content">{t('reports.margin.unitDifference')}</h3><p className="mt-2 text-sm leading-relaxed text-content-secondary">{t('reports.margin.unitDifferenceHelp')}</p></div>
          {unitPicker === 'segmented' && <div className="flex items-center gap-2 text-sm text-content-secondary shrink-0">
            <span aria-hidden="true">{t('reports.column.unit')}</span>
            <Segmented ariaLabel={t('reports.margin.unitSelect')} value={unit} onChange={setChosenUnit} touch
              options={units.map(value => ({ value, label: value }))} testId="report-margin-unit" />
          </div>}
          {unitPicker === 'menu' && <label className="flex items-center gap-2 text-sm text-content-secondary shrink-0">{t('reports.column.unit')}
            <SelectField aria-label={t('reports.margin.unitSelect')} value={unit} onChange={event => setChosenUnit(event.target.value)} className="system-field min-h-12 min-w-24 bg-surface-input border border-line rounded-md px-3 py-2 text-content">
              {units.map(value => <option key={value} value={value}>{value}</option>)}
            </SelectField>
          </label>}
        </div>
        {chartRows.length > 0 ? <div className="mt-4"><p className="mb-2 text-sm text-content-secondary">{t('reports.margin.differenceUnit', { unit })}</p>
          <ResponsiveContainer width="100%" height={Math.max(240, chartRows.length * 48)}>
            <BarChart data={chartRows} layout="vertical" margin={{ left: 0, right: 20, top: 5, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} horizontal={false} />
              <XAxis type="number" domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} tick={{ fontSize: 12, fill: 'rgb(var(--text-secondary))' }} stroke={ax.axis} tickFormatter={(v: number) => `${v < 0 ? '−' : ''}¥${fmtCompact(Math.abs(v), locale)}`} />
              <ReferenceLine x={0} stroke="rgb(var(--text-secondary))" />
              <YAxis type="category" dataKey="productName" width={100} tick={{ fontSize: 12, fill: 'rgb(var(--text-secondary))' }} stroke={ax.axis} tickFormatter={(name: string) => name.length > 9 ? `${name.slice(0, 8)}…` : name} />
              <Tooltip itemStyle={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }} formatter={(v) => [analysisPrice(Number(v), unit, true), t('reports.margin.difference')]} contentStyle={{ background: 'rgb(var(--card-bg))', maxWidth: 280, whiteSpace: 'normal', overflowWrap: 'anywhere' }} />
              <Bar dataKey="margin" radius={[0, 4, 4, 0]} maxBarSize={32} isAnimationActive={false}>
                {chartRows.map(row => <Cell key={row.productName} fill={row.margin < 0 ? '#c45454' : '#43818a'} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div> : <ChartEmpty message={units.length ? t('reports.margin.noComparableData') : t('reports.margin.unavailable')} />}
        <p className="mt-3 text-sm leading-relaxed text-content-secondary">{t('reports.margin.disclaimer')}</p>
      </div>
      <div className="system-panel bg-surface-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-line"><h3 className="system-section-title font-semibold text-content">{t('reports.margin.performance')}</h3><p className="mt-2 text-sm text-content-secondary">{t('reports.margin.dashHelp')}</p></div>
        <div className="hidden md:block system-data-region overflow-x-auto">
          <table className="system-table w-full min-w-[820px] text-base">
            <thead className="bg-surface-alt text-sm text-content-secondary"><tr>
              <th className="px-4 py-3 text-left">{t('reports.column.unit')}</th><th className="px-4 py-3 text-right">{t('reports.margin.purchaseQuantity')}</th><th className="px-4 py-3 text-right">{t('reports.margin.purchaseAverage')}</th><th className="px-4 py-3 text-right">{t('reports.margin.saleQuantity')}</th><th className="px-4 py-3 text-right">{t('reports.margin.saleAverage')}</th><th className="px-4 py-3 text-right">{t('reports.margin.difference')}</th>
            </tr></thead>
            {rows.map(row => <tbody key={row.productName} className="border-t border-line">
              <tr className="bg-surface-alt/60"><th colSpan={6} scope="rowgroup" className="px-4 py-4 text-left font-normal">
                <p className="mb-3 text-base font-semibold text-content [overflow-wrap:anywhere]">{row.productName}</p><div className="grid grid-cols-2 gap-6">{side(row, true)}{side(row, false)}</div>
              </th></tr>
              {row.unitMargins?.length ? row.unitMargins.map(value => <tr key={value.unit} className="border-t border-line align-top hover:bg-surface-hover">
                <th scope="row" className="px-4 py-3 text-left font-medium">{value.unit}</th>
                <td className="px-4 py-3 text-right tabular-nums">{analysisNumber(value.purchaseQuantity)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{analysisPrice(value.purchaseAvgPrice, value.unit)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{analysisNumber(value.saleQuantity)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{analysisPrice(value.saleAvgPrice, value.unit)}</td>
                <td className={`px-4 py-3 text-right font-semibold tabular-nums ${differenceClass(value.margin)}`}>{analysisPrice(value.margin, value.unit, true)}</td>
              </tr>) : <tr><td colSpan={6} className="px-4 py-3 text-sm text-content-secondary">{row.unitMargins ? t('reports.average.noEligibleRows') : t('reports.average.unavailable')}</td></tr>}
            </tbody>)}
          </table>
        </div>
        <div className="md:hidden divide-y t-divide">
          {rows.map(row => <article key={row.productName} className="p-4 space-y-4">
            <h4 className="text-lg font-semibold leading-relaxed text-content [overflow-wrap:anywhere]">{row.productName}</h4>
            <div className="space-y-4">{side(row, true)}{side(row, false)}</div>
            {row.unitMargins?.length ? <div className="border-t border-line pt-4 space-y-4">{row.unitMargins.map(value => <div key={value.unit} className="rounded-lg bg-surface-alt p-3 space-y-3">
              <p className="font-semibold text-content">{t('reports.margin.unitComparison', { unit: value.unit })}</p>
              <dl className="space-y-2 text-base">
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-content-secondary">{t('reports.margin.purchaseQuantity')}</dt><dd className="tabular-nums [overflow-wrap:anywhere]">{analysisNumber(value.purchaseQuantity)}{value.purchaseQuantity != null && ` ${value.unit}`}</dd></div>
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-content-secondary">{t('reports.margin.purchaseAverage')}</dt><dd className="tabular-nums [overflow-wrap:anywhere]">{analysisPrice(value.purchaseAvgPrice, value.unit)}</dd></div>
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-content-secondary">{t('reports.margin.saleQuantity')}</dt><dd className="tabular-nums [overflow-wrap:anywhere]">{analysisNumber(value.saleQuantity)}{value.saleQuantity != null && ` ${value.unit}`}</dd></div>
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-content-secondary">{t('reports.margin.saleAverage')}</dt><dd className="tabular-nums [overflow-wrap:anywhere]">{analysisPrice(value.saleAvgPrice, value.unit)}</dd></div>
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line pt-2"><dt className="text-content-secondary">{t('reports.margin.difference')}</dt><dd className={`font-semibold tabular-nums [overflow-wrap:anywhere] ${differenceClass(value.margin)}`}>{analysisPrice(value.margin, value.unit, true)}</dd></div>
              </dl>
            </div>)}</div> : <p className="text-sm text-content-secondary">{row.unitMargins ? t('reports.average.noEligibleRows') : t('reports.average.unavailable')}</p>}
          </article>)}
        </div>
      </div>
    </div>
  );
}

/* ── Section: 銅価×銅類仕入 連動チャート ── */
function CopperCorrelationSection({ points }: { points: CopperCorrelationPoint[] }) {
  const ax = useChartAxisColors();
  const { t, locale } = useI18n();
  if (points.length === 0) return <div className="system-panel bg-surface-card p-5"><ChartEmpty message={t('reports.copper.empty')} /></div>;
  const quantityBreakdown = mergeQuantityBreakdowns(points.map(point => point.quantityBreakdown));
  const totalAmount = points.reduce((sum, point) => sum + (point.purchaseAmount || 0), 0);
  const chartData = points.map(point => ({ ...point, recordedKg: recordedKg(point.quantityBreakdown), dateLabel: point.date.slice(5).replace('-', '/') }));
  return (
    <div className="space-y-5" data-testid="report-copper-analysis">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="system-panel bg-surface-card p-4 sm:p-5"><p className="mb-2 text-sm text-content-secondary">{t('reports.copper.purchaseQuantity')}</p><QuantityBreakdownView breakdown={quantityBreakdown} /></div>
        <div className="system-panel min-w-0 bg-surface-card p-4 sm:p-5"><p className="text-sm text-content-secondary">{t('reports.copper.purchaseAmount')}</p><p className="mt-2 text-2xl font-semibold leading-tight text-content tabular-nums [overflow-wrap:anywhere]">¥{fmt(Math.floor(totalAmount))}</p><p className="mt-2 text-sm text-content-secondary">{t('reports.copper.amountHelp')}</p></div>
      </div>
      <div className="system-panel bg-surface-card p-4 sm:p-5">
        <h3 className="system-section-title font-semibold text-content">{t('reports.copper.chartTitle')}</h3>
        <p className="mt-2 mb-4 text-sm leading-relaxed text-content-secondary">{t('reports.copper.chartHelp')}</p>
        <ResponsiveContainer width="100%" height={320}>
          <ComposedChart data={chartData} margin={{ left: 0, right: 0, top: 5, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} />
            <XAxis dataKey="dateLabel" tick={{ fontSize: 12, fill: 'rgb(var(--text-secondary))' }} stroke={ax.axis} minTickGap={20} />
            <YAxis yAxisId="weight" width={55} tick={{ fontSize: 12, fill: 'rgb(var(--text-secondary))' }} stroke={ax.axis} tickFormatter={(value: number) => `${fmtCompact(value, locale)}kg`} />
            <YAxis yAxisId="price" width={65} orientation="right" tick={{ fontSize: 12, fill: 'rgb(var(--text-secondary))' }} stroke="#b87333" domain={['auto', 'auto']} tickFormatter={(value: number) => `¥${fmtCompact(value, locale)}`} />
            <Tooltip itemStyle={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }} formatter={(value, name) => name === 'recordedKg' ? [`${analysisNumber(Number(value))} kg`, t('reports.copper.recordedKg')] : [analysisPrice(Number(value), 'kg'), t('reports.copper.price')]}
              contentStyle={{ background: 'rgb(var(--card-bg))', maxWidth: 280, whiteSpace: 'normal', overflowWrap: 'anywhere' }} />
            <Legend formatter={(value: string) => value === 'recordedKg' ? t('reports.copper.recordedKg') : t('reports.copper.price')} wrapperStyle={{ fontSize: 12 }} />
            <Bar yAxisId="weight" dataKey="recordedKg" fill="#d98e5f" fillOpacity={0.6} radius={[3, 3, 0, 0]} maxBarSize={40} isAnimationActive={false} />
            <Line yAxisId="price" type="monotone" dataKey="copperPrice" stroke="#b87333" strokeWidth={2.5} dot={false} connectNulls isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <p className="mt-3 text-sm leading-relaxed text-content-secondary">{t('reports.copper.disclaimer')}</p>
      </div>
      <div className="system-panel bg-surface-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-line"><h3 className="system-section-title font-semibold text-content">{t('reports.copper.dailyPerformance')}</h3></div>
        <div className="hidden md:block system-data-region overflow-x-auto">
          <table className="system-table w-full min-w-[700px] text-base">
            <thead className="bg-surface-alt text-sm text-content-secondary"><tr><th className="px-4 py-3 text-left">{t('reports.column.date')}</th><th className="px-4 py-3 text-right">{t('reports.copper.price')}</th><th className="px-4 py-3 text-right">{t('reports.copper.purchaseQuantityWithUnit')}</th><th className="px-4 py-3 text-right">{t('reports.copper.purchaseAmount')}</th></tr></thead>
            <tbody className="divide-y t-divide">{points.map(point => <tr key={point.date} className="align-top hover:bg-surface-hover"><th scope="row" className="px-4 py-4 text-left font-medium tabular-nums">{point.date}</th><td className="px-4 py-4 text-right tabular-nums">{analysisPrice(point.copperPrice, 'kg')}</td><td className="px-4 py-4 text-right"><QuantityBreakdownView breakdown={point.quantityBreakdown} compact /></td><td className="px-4 py-4 text-right font-medium tabular-nums">¥{fmt(Math.floor(point.purchaseAmount))}</td></tr>)}</tbody>
          </table>
        </div>
        <ol className="md:hidden divide-y t-divide">{points.map(point => <li key={point.date} className="p-4 space-y-3">
          <p className="font-semibold text-content tabular-nums">{point.date}</p>
          <div><p className="mb-1 text-sm text-content-secondary">{t('reports.copper.price')}</p><p className="text-base tabular-nums text-content [overflow-wrap:anywhere]">{analysisPrice(point.copperPrice, 'kg')}</p></div>
          <div><p className="mb-1.5 text-sm text-content-secondary">{t('reports.copper.purchaseQuantityWithUnit')}</p><QuantityBreakdownView breakdown={point.quantityBreakdown} compact /></div>
          <div><p className="mb-1 text-sm text-content-secondary">{t('reports.copper.purchaseAmount')}</p><p className="text-xl font-semibold tabular-nums text-content [overflow-wrap:anywhere]">¥{fmt(Math.floor(point.purchaseAmount))}</p></div>
        </li>)}</ol>
      </div>
    </div>
  );
}

type ReportMode = 'daily' | 'monthly' | 'customer' | 'margin' | 'copper';

const MODE_TABS: { key: ReportMode; labelKey: Parameters<Translate>[0] }[] = [
  { key: 'daily', labelKey: 'reports.tab.daily' },
  { key: 'monthly', labelKey: 'reports.tab.monthly' },
  { key: 'customer', labelKey: 'reports.tab.customer' },
  { key: 'margin', labelKey: 'reports.tab.margin' },
  { key: 'copper', labelKey: 'reports.tab.copper' },
];

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function monthStartStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

export default function Reports() {
  const ax = useChartAxisColors();
  const { t, locale } = useI18n();
  // ホーム「詳しく」からの入口（?tab=&from=&to=）は最初の値だけに使う。以後は画面の操作に従う
  const [searchParams] = useSearchParams();
  const [initial] = useState(() => readReportLinkParams(searchParams, { today: todayStr(), monthStart: monthStartStr() }));
  const [mode, setMode] = useState<ReportMode>(initial.tab);
  const [date, setDate] = useState(initial.date);
  const [year, setYear] = useState(initial.year);
  const [month, setMonth] = useState(initial.month);
  // 新レポート（顧客貢献/品目マージン/銅価連動）共通の期間指定
  const [rangeFrom, setRangeFrom] = useState(initial.from);
  const [rangeTo, setRangeTo] = useState(initial.to);
  const [data, setData] = useState<DailyStat[]>([]);
  const [chartData, setChartData] = useState<DashboardV2 | null>(null);
  const [contribData, setContribData] = useState<CustomerContribution[]>([]);
  const [marginData, setMarginData] = useState<ProductMargin[]>([]);
  const [copperData, setCopperData] = useState<CopperCorrelationPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const isRangeMode = mode === 'customer' || mode === 'margin' || mode === 'copper';
  const rangeValidation = isRangeMode ? reportRangeError(rangeFrom, rangeTo) : null;
  const rangeError = rangeValidation === '開始日と終了日を入力してください。'
    ? t('reports.range.required')
    : rangeValidation === '有効な日付を入力してください。'
      ? t('reports.range.invalid')
      : rangeValidation ? t('reports.range.order') : null;

  // 年→月と連続で変えると 2 リクエストが競走し、遅く返った方（古い月）が
  // 新しい方を上書きして KPI カードとグラフの月がズレる。最新リクエスト以外は捨てる。
  const reqSeqRef = useRef(0);

  const loadData = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    const isStale = () => seq !== reqSeqRef.current;
    if (isRangeMode && reportRangeError(rangeFrom, rangeTo)) {
      setLoading(false); setDataError(null);
      return;
    }
    setLoading(true); setDataError(null);
    try {
      if (mode === 'customer') {
        const res = await statsApi.getCustomerContribution(rangeFrom, rangeTo, 20);
        if (isStale()) return;
        setContribData(res.data || []);
        return;
      }
      if (mode === 'margin') {
        const res = await statsApi.getProductMargin(rangeFrom, rangeTo);
        if (isStale()) return;
        setMarginData(res.data || []);
        return;
      }
      if (mode === 'copper') {
        const res = await statsApi.getCopperCorrelation(rangeFrom, rangeTo);
        if (isStale()) return;
        setCopperData(res.data || []);
        return;
      }

      // Fetch table data
      let res;
      if (mode === 'daily') {
        res = await statsApi.getDailyStats(date);
      } else {
        res = await statsApi.getMonthlyStats(year, month);
      }
      if (isStale()) return;
      setData(res.data || []);

      // Fetch chart data (dashboard V2)
      // from だけ渡すと後端は「その日以降ぜんぶ」を集計してしまい、上の KPI カード
      // （当月/当日集計）と口径がズレる。必ず閉区間 from~to で渡す。
      const mm = String(month).padStart(2, '0');
      const lastDay = String(new Date(year, month, 0).getDate()).padStart(2, '0');
      const chartFrom = mode === 'daily' ? date : `${year}-${mm}-01`;
      const chartTo = mode === 'daily' ? date : `${year}-${mm}-${lastDay}`;
      try {
        const chartRes = await statsApi.getDashboardV2(chartFrom, chartTo);
        if (isStale()) return;
        setChartData(chartRes.data);
      } catch {
        if (!isStale()) setChartData(null);
      }
    } catch (err) {
      if (isStale()) return;
      if (mode === 'customer') setContribData([]);
      else if (mode === 'margin') setMarginData([]);
      else if (mode === 'copper') setCopperData([]);
      else {
        setData([]);
        setChartData(null);
      }
      const message = getApiErrorMessage(err, t('reports.error.load'));
      setDataError(message); toast.error(message);
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [date, isRangeMode, mode, month, rangeFrom, rangeTo, t, year]);

  useEffect(() => {
    loadData();
    return () => { reqSeqRef.current += 1; };
  }, [loadData]);

  const totalQuantities = mergeQuantityBreakdowns(data.map(row => row.quantityBreakdown));
  const sortedData = [...data].sort((a, b) => (b.totalAmount || 0) - (a.totalAmount || 0));
  const totalAmount = data.reduce((sum, d) => sum + (d.totalAmount || 0), 0);
  const totalCount = data.reduce((sum, d) => sum + (d.transactionCount || 0), 0);
  const catTotal = chartData?.categoryBreakdown.reduce((acc, c) => acc + c.totalAmount, 0) ?? 0;

  return (
    <div className="system-page" data-system-page="Reports">
      <PageHeader
        title={t('reports.title')}
        subtitle={mode === 'daily' ? date : mode === 'monthly'
          ? new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(new Date(year, month - 1, 1))
          : `${rangeFrom} 〜 ${rangeTo}`}
      />
      <div className="px-4 pb-4 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 max-w-[1600px] space-y-5">
      {/* ── Mode switch + filters ── */}
      <div className="system-filter-panel">
        <div className="system-filter-row">
          <div className="system-tab-track rounded-md border border-line">
            {MODE_TABS.map((tab) => (
              <button
                key={tab.key}
                aria-pressed={mode === tab.key}
                onClick={() => setMode(tab.key)}
                className={`system-action px-4 py-2 text-sm font-medium transition-colors ${
                  mode === tab.key ? 'bg-blue-600 text-white' : 'bg-surface-card text-content-secondary hover:bg-surface-hover'
                }`}
              >
                {t(tab.labelKey)}
              </button>
            ))}
          </div>

          {mode === 'daily' && (
            <DateField required value={date} onChange={(v) => { if (v) setDate(v); }} />
          )}
          {mode === 'monthly' && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={year}
                onChange={(e) => setYear(parseInt(toHalfWidthNum(e.target.value)) || year)}
                className="system-field border border-line rounded-lg px-3 py-2 text-sm w-24 bg-surface-input text-content    transition-colors"
                min="2020"
                max="2030"
              />
              <span className="text-content-secondary">{t('reports.date.year')}</span>
              <SelectField
                value={month}
                onChange={(e) => setMonth(parseInt(e.target.value))}
                className="system-field border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content    transition-colors"
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {t('reports.date.month', { month: i + 1 })}
                  </option>
                ))}
              </SelectField>
            </div>
          )}
          {isRangeMode && (
            <DateField kind="range" allowOpen className="h-10 max-md:h-auto" from={rangeFrom} to={rangeTo}
              ariaLabelFrom={t('reports.range.start')} ariaLabelTo={t('reports.range.end')}
              invalid={!!rangeError} ariaDescribedBy={rangeError ? 'report-range-error' : undefined}
              onChange={r => { setRangeFrom(r.from); setRangeTo(r.to); }} />
          )}
        </div>
      </div>

      {rangeError ? (
        <p id="report-range-error" role="alert" className="system-panel p-4 text-content">{rangeError}</p>
      ) : loading ? (
        <SkeletonReports />
      ) : dataError ? (
        <div role="alert" className="system-panel p-5 space-y-3 text-content">
          <p>{dataError}</p><button type="button" className="system-action border border-line px-4" onClick={loadData}>{t('common.retry')}</button>
        </div>
      ) : mode === 'customer' ? (
        <CustomerContributionSection rows={contribData} />
      ) : mode === 'margin' ? (
        <ProductMarginSection rows={marginData} />
      ) : mode === 'copper' ? (
        <CopperCorrelationSection points={copperData} />
      ) : (
        <>
          {/* ── KPI cards ── */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:gap-4">
            <KpiCard
              label={t('reports.kpi.items')}
              value={`${data.length}`}
              sub={t('reports.count.transactions', { count: totalCount })}
            />
            <div className="system-panel min-w-0 bg-surface-card p-5" data-testid="reports-quantities">
              <h2 className="system-note font-medium text-content-secondary mb-2">{t('reports.kpi.quantity')}</h2>
              <QuantityBreakdownView breakdown={totalQuantities} />
              {!!chartData?.todaySummary.quantityBreakdown?.missingDetailSlips && <p className="mt-2 text-sm text-content-secondary">{t('reports.kpi.missingDetails', { count: chartData.todaySummary.quantityBreakdown.missingDetailSlips })}</p>}
            </div>
            <KpiCard
              label={t('reports.kpi.totalAmount')}
              value={`¥${Math.floor(totalAmount).toLocaleString(locale)}`}
              sub={
                totalCount > 0
                  ? t('reports.kpi.averagePerTransaction', { amount: Math.floor(totalAmount / totalCount).toLocaleString(locale) })
                  : undefined
              }
            />
          </div>

          {/* ══════════ Charts Section ══════════ */}
          {chartData && (
            <div className="space-y-5">
              {/* Row 1: Weekly Trend + Category Donut */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Weekly Trend AreaChart */}
                <div className="system-panel lg:col-span-7 bg-surface-card rounded-xl shadow-sm p-5">
                  <h3 className="system-section-title text-sm font-semibold text-content mb-4">{t('reports.chart.periodTrend')}</h3>
                  {chartData.weeklyTrend.length > 0 ? (
                    <ResponsiveContainer width="100%" height={240} minHeight={200}>
                      <AreaChart data={chartData.weeklyTrend}>
                        <defs>
                          <linearGradient id="rptGradAmount" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.25} />
                            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke={ax.axis} />
                        <YAxis
                          yAxisId="left"
                          tick={{ fontSize: 11 }}
                          stroke={ax.axis}
                          tickFormatter={(v: number) => fmtCompact(v, locale)}
                        />
                        <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} stroke={ax.axis} />
                        <Tooltip content={<TrendTooltip />} />
                        <Legend
                          formatter={(v: string) => (v === 'totalAmount' ? t('reports.chart.amount') : t('reports.chart.count'))}
                          wrapperStyle={{ fontSize: 11 }}
                        />
                        <Area
                          yAxisId="left"
                          type="monotone"
                          dataKey="totalAmount"
                          stroke="#3b82f6"
                          fill="url(#rptGradAmount)"
                          strokeWidth={2.5}
                          animationDuration={800}
                        />
                        <Area
                          yAxisId="right"
                          type="monotone"
                          dataKey="slipCount"
                          stroke="#10b981"
                          fill="none"
                          strokeWidth={2}
                          strokeDasharray="5 5"
                          animationDuration={800}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : (
                    <ChartEmpty message={t('reports.chart.noTrend')} />
                  )}
                </div>

                {/* Category Breakdown PieChart */}
                <div className="system-panel lg:col-span-5 bg-surface-card rounded-xl shadow-sm p-5">
                  <h3 className="system-section-title text-sm font-semibold text-content mb-4">{t('reports.chart.categoryMix')}</h3>
                  {chartData.categoryBreakdown.length > 0 ? (
                    <ResponsiveContainer width="100%" height={240} minHeight={200}>
                      <PieChart>
                        <Pie
                          data={chartData.categoryBreakdown}
                          dataKey="totalAmount"
                          nameKey="categoryName"
                          cx="50%"
                          cy="50%"
                          innerRadius={50}
                          outerRadius={85}
                          paddingAngle={3}
                          isAnimationActive={false}
                        >
                          {chartData.categoryBreakdown.map((entry, i) => (
                            <Cell key={i} fill={entry.color || CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                          <Label content={<DonutCenter total={catTotal} />} position="center" />
                        </Pie>
                        <Tooltip formatter={(v) => `¥${fmt(Number(v))}`} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <ChartEmpty message={t('reports.chart.noCategory')} />
                  )}
                </div>
              </div>

              {/* Row 2: Top Customers BarChart */}
              {chartData.topCustomers.length > 0 && (
                <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5">
                  <h3 className="system-section-title text-sm font-semibold text-content mb-4">{t('reports.chart.topCustomers')}</h3>
                  <ResponsiveContainer
                    width="100%"
                    height={Math.max(200, chartData.topCustomers.length * 48)}
                  >
                    <BarChart
                      data={chartData.topCustomers}
                      layout="vertical"
                      margin={{ left: 10, right: 30, top: 5, bottom: 5 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} horizontal={false} />
                      <XAxis
                        type="number"
                        tick={{ fontSize: 11 }}
                        stroke={ax.axis}
                        tickFormatter={(v: number) => fmtCompact(v, locale)}
                      />
                      <YAxis
                        type="category"
                        dataKey="customerName"
                        width={100}
                        tick={{ fontSize: 12 }}
                        stroke={ax.axis}
                      />
                      <Tooltip
                        formatter={(v) => [`¥${fmt(Number(v))}`, t('reports.chart.amount')]}
                        labelFormatter={(name) => {
                          const c = chartData.topCustomers.find((x) => x.customerName === name);
                          return c ? t('reports.chart.customerTooltip', { name: String(name), count: c.slipCount }) : name;
                        }}
                      />
                      <Bar dataKey="totalAmount" radius={[0, 6, 6, 0]} isAnimationActive={false}>
                        {chartData.topCustomers.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}

          {/* ── Data table ── */}
          <div className="system-panel bg-surface-card rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-line">
              <h3 className="system-section-title text-sm font-semibold text-content">
                {mode === 'daily' ? t('reports.table.dailyTitle') : t('reports.table.monthlyTitle')}
              </h3>
            </div>
            {data.length === 0 ? (
              <div className="p-12 text-center">
                <svg
                  className="mx-auto h-12 w-12 text-content-tertiary"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.5}
                    d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
                <p className="mt-2 text-sm text-content-tertiary">{t('common.noData')}</p>
              </div>
            ) : (
              <>
              <ul className="md:hidden divide-y divide-line" aria-label={t('reports.table.dailyTitle')}>
                {sortedData.map(stat => <li key={stat.productName} className="p-4 space-y-3">
                  <h4 className="text-base font-semibold text-content [overflow-wrap:anywhere]">{stat.productName}</h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div><p className="text-sm text-content-secondary mb-1">{t('reports.column.quantity')}</p><QuantityBreakdownView breakdown={stat.quantityBreakdown} compact /></div>
                    <div className="text-right min-w-0"><p className="text-sm text-content-secondary mb-1">{t('reports.kpi.totalAmount')}</p><p className="text-lg font-semibold text-content tabular-nums [overflow-wrap:anywhere]">¥{Math.floor(stat.totalAmount || 0).toLocaleString(locale)}</p></div>
                  </div>
                  <div className="flex justify-between gap-3 text-sm text-content-secondary"><span>{t('reports.table.transactionCount', { count: stat.transactionCount || 0 })}</span><span>{t('reports.table.share', { share: totalAmount > 0 && stat.totalAmount > 0 ? `${(stat.totalAmount / totalAmount * 100).toFixed(1)}%` : '—' })}</span></div>
                </li>)}
                <li className="p-4 space-y-3 bg-surface-alt"><h4 className="text-base font-semibold text-content">{t('reports.total')}</h4><QuantityBreakdownView breakdown={totalQuantities} compact /><p className="text-lg font-semibold text-content tabular-nums [overflow-wrap:anywhere]">¥{Math.floor(totalAmount).toLocaleString(locale)}</p><p className="text-sm text-content-secondary">{t('reports.table.transactionCount', { count: totalCount })}</p></li>
              </ul>
              <div className="system-data-region hidden md:block overflow-x-auto">
                <table className="system-table w-full text-sm min-w-[600px]">
                  <thead className="bg-surface-alt">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-content-secondary uppercase tracking-wider">
                        {t('reports.column.product')}
                      </th>
                      <th className="px-4 py-3 text-right text-xs font-semibold text-content-secondary uppercase tracking-wider">
                        {t('reports.column.transactions')}
                      </th>
                      <th className="px-4 py-3 text-right text-xs font-semibold text-content-secondary uppercase tracking-wider">
                        {t('reports.column.quantity')}
                      </th>
                      <th className="px-4 py-3 text-right text-xs font-semibold text-content-secondary uppercase tracking-wider">
                        {t('reports.column.totalAmount')}
                      </th>
                      <th className="px-4 py-3 text-right text-xs font-semibold text-content-secondary uppercase tracking-wider">
                        {t('reports.column.share')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y t-divide">
                    {sortedData.map((stat, idx) => {
                        const pct = totalAmount > 0 ? (stat.totalAmount / totalAmount) * 100 : 0;
                        return (
                          <tr key={idx} className="hover:bg-surface-hover transition-colors">
                            <td className="px-4 py-3 font-medium text-content">{stat.productName}</td>
                            <td className="px-4 py-3 text-right text-content-secondary">
                              {stat.transactionCount || 0}
                            </td>
                            <td className="px-4 py-3 text-right text-content-secondary">
                              <QuantityBreakdownView breakdown={stat.quantityBreakdown} compact />
                            </td>
                            <td className="px-4 py-3 text-right font-bold accent-blue">
                              ¥{Math.floor(stat.totalAmount || 0).toLocaleString(locale)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <div className="w-16 h-1.5 bg-surface-alt rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-blue-400 rounded-full"
                                    style={{ width: `${Math.max(0, Math.min(pct, 100))}%` }}
                                  />
                                </div>
                                <span className="system-caption text-xs text-content-secondary w-12 text-right">
                                  {pct > 0 ? `${pct.toFixed(1)}%` : '-'}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                  <tfoot className="bg-surface-alt font-bold">
                    <tr>
                      <td className="px-4 py-3 text-content">{t('reports.total')}</td>
                      <td className="px-4 py-3 text-right text-content">{totalCount}</td>
                      <td className="px-4 py-3 text-right text-content">
                        <QuantityBreakdownView breakdown={totalQuantities} compact />
                      </td>
                      <td className="px-4 py-3 text-right accent-blue">
                        ¥{Math.floor(totalAmount).toLocaleString(locale)}
                      </td>
                      <td className="px-4 py-3 text-right text-content-secondary">100%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              </>
            )}
          </div>
        </>
      )}
      </div>
    </div>
  );
}
