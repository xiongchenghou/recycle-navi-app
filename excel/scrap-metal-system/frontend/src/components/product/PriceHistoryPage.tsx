import { Fragment, useEffect, useMemo, useState } from 'react';
import { productApi } from '../../api/products';
import { useI18n } from '../../i18n/useI18n';
import { useProductStore } from '../../stores/useProductStore';
import type { PriceHistory } from '../../types';
import { Skeleton } from '../ui';
import PriceHistoryPanel from './PriceHistoryPanel';
import {
  formatHistoryDay, formatHistoryTime, PRICE_VIA_LABEL, PriceDiff, PricePeriodPicker,
} from './ProductPriceHistory';
import {
  jstToday, presetPeriod, summarizeByDay, summarizeByProduct,
  type HistoryPeriod, type PeriodPreset, type PriceHistorySummary, type PriceSide, type ProductHistoryRow,
} from '../../utils/priceHistoryStats';

/**
 * 「调价历史」頁（旧「変更履歴」・D 稿 DdU9utkGeoVAS3aqJKKsxz「③ 调价历史页」・大王 2026-11-20 問答卡①）。
 * 按商品／按调价日は期間の変更を一度だけ取り、画面で数える（数え方は utils/priceHistoryStats）。
 * 全部变更は従来の流水（PriceHistoryPanel）をそのまま出す（統合の「元に戻す」も込み）。
 */
type View = 'product' | 'day' | 'all';
type SortKey = 'count' | 'change' | 'last';

function Sparkline({ summary }: { summary: PriceHistorySummary }) {
  const pts = summary.series.map(p => ({ t: Date.parse(p.at), v: p.value }))
    .filter((p): p is { t: number; v: number } => Number.isFinite(p.t) && p.v !== null);
  if (pts.length < 2) return null;
  const W = 84, H = 22;
  const t0 = pts[0].t, t1 = Math.max(Date.now(), pts[pts.length - 1].t);
  let hi = Math.max(...pts.map(p => p.v)), lo = Math.min(...pts.map(p => p.v));
  if (hi === lo) { hi += 1; lo -= 1; }
  const x = (t: number) => 1 + (t - t0) / Math.max(1, t1 - t0) * (W - 2);
  const y = (v: number) => 2 + (hi - v) / (hi - lo) * (H - 4);
  let d = `M${x(pts[0].t).toFixed(1)},${y(pts[0].v).toFixed(1)}`;
  for (const p of pts.slice(1)) d += `H${x(p.t).toFixed(1)}V${y(p.v).toFixed(1)}`;
  d += `H${(W - 1).toFixed(1)}`;
  return <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden className="text-[#0071e3]">
    <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} />
  </svg>;
}

export default function PriceHistoryPage() {
  const { t, locale } = useI18n();
  const products = useProductStore(s => s.products);
  const fetchProducts = useProductStore(s => s.fetchProducts);
  const [view, setView] = useState<View>('product');
  const [side, setSide] = useState<PriceSide>('buy');
  const [preset, setPreset] = useState<PeriodPreset | 'custom'>('30');
  const [custom, setCustom] = useState<HistoryPeriod>({});
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('count');
  const [open, setOpen] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const today = jstToday();
  const period: HistoryPeriod = preset === 'custom' ? { from: custom.from, to: custom.to ?? today } : presetPeriod(preset, today);
  const key = `${period.from ?? ''}|${period.to ?? ''}|${attempt}`;
  const [result, setResult] = useState<{ key: string; rows: PriceHistory[]; status: 'ready' | 'error' }>({ key: '', rows: [], status: 'ready' });

  useEffect(() => { if (products.length === 0) void fetchProducts(); }, [products.length, fetchProducts]);
  const wantRows = view !== 'all';
  useEffect(() => {
    if (!wantRows) return;
    let active = true;
    productApi.getProductChangesBetween(period.from, period.to)
      .then(({ data }) => { if (active) setResult({ key, rows: data, status: 'ready' }); })
      .catch(() => { if (active) setResult({ key, rows: [], status: 'error' }); });
    return () => { active = false; };
    // key に期間と再試行が入っている
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wantRows]);

  const loading = result.key !== key;
  const rows = useMemo(() => (loading ? [] : result.rows), [loading, result.rows]);
  const categoryOf = useMemo(() => new Map(products.map(p => [p.id, p.category ?? ''])), [products]);
  const needle = search.trim().toLowerCase();
  const matches = (name: string) => !needle || name.toLowerCase().includes(needle);

  const byProduct = useMemo(() => summarizeByProduct(rows, side, period), // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, side, period.from, period.to]);
  const byDay = useMemo(() => summarizeByDay(rows, side, period), // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, side, period.from, period.to]);
  const productRows = byProduct.filter(r => matches(r.productName)).sort((a, b) => {
    if (sort === 'last') return (b.lastAt ?? '').localeCompare(a.lastAt ?? '');
    if (sort === 'change') return (b.summary.pct ?? b.summary.diff ?? -Infinity) - (a.summary.pct ?? a.summary.diff ?? -Infinity);
    return b.summary.count - a.summary.count || (b.lastAt ?? '').localeCompare(a.lastAt ?? '');
  });
  // 検索で絞ったら、その日の商品数・上げ下げも絞った行で数え直す（見出しと開いた中身が食い違わない）
  const dayRows = byDay.map(d => {
    if (!needle) return d;
    const entries = d.entries.filter(e => matches(e.row.productName ?? ''));
    return { ...d, entries, products: new Set(entries.map(e => e.productId)).size,
      ups: entries.filter(e => (e.diff ?? 0) > 0).length, downs: entries.filter(e => (e.diff ?? 0) < 0).length };
  }).filter(d => d.entries.length > 0);
  // 合計の一行も検索で絞った後の数（一覧が「没有符合」なのに合計だけ 1 商品と言わない）
  const total = {
    n: productRows.reduce((a, r) => a + r.summary.count, 0),
    p: productRows.length,
    d: dayRows.length,
  };
  const span = t('priceHist.span', {
    a: period.from ? formatHistoryDay(period.from, locale) : t('priceHist.pAll'),
    b: formatHistoryDay(period.to ?? today, locale),
  });
  const money = (v: number | null) => v === null ? t('priceHist.unset') : v.toLocaleString(locale);
  const toggle = (id: string) => setOpen(cur => (cur === id ? null : id));

  const tabs = <div role="tablist" aria-label={t('priceHist.tab.history')} className="inline-flex rounded-[9px] bg-[#e8e8ed] p-0.5 dark:bg-white/10">
    {(['product', 'day', 'all'] as const).map(v => (
      <button key={v} type="button" role="tab" aria-selected={view === v} data-testid={`price-hist-view-${v}`}
        onClick={() => { setView(v); setOpen(null); }}
        className={`system-action min-h-9 max-md:min-h-touch rounded-[7px] px-4 text-sm ${view === v ? 'bg-surface-card font-semibold text-content shadow-sm' : 'text-content-secondary'}`}>
        {t(v === 'product' ? 'priceHist.view.product' : v === 'day' ? 'priceHist.view.day' : 'priceHist.view.all')}
      </button>
    ))}
  </div>;

  if (view === 'all') {
    return <div className="min-w-0 space-y-4">{tabs}<PriceHistoryPanel /></div>;
  }

  const entryLine = (e: ProductHistoryRow['summary']['entries'][number], withProduct: boolean) => (
    <li key={e.row.id} className={`grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-t border-line px-4 py-2 text-sm tabular-nums ${e.undone ? 'text-content-tertiary' : ''}`}>
      <time dateTime={e.row.createdAt} className="text-content-secondary">{formatHistoryTime(e.row.createdAt, locale)}</time>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {withProduct && <b className="mr-2 font-medium">{e.row.productName}</b>}
        <span className={e.undone ? 'line-through' : ''}>{money(e.old)} → <b className="font-semibold">{money(e.next)}</b></span>
      </span>
      <span className="text-right">{e.undone ? t('priceHist.undone') : <PriceDiff diff={e.diff} pct={e.pct} locale={locale} />}</span>
      <span className="col-start-2 col-span-2 text-xs text-content-secondary">{e.row.operatorName || '—'} {t('priceHist.sep')} {t(PRICE_VIA_LABEL[e.via])}</span>
    </li>
  );

  return <section className="min-w-0 space-y-4" aria-label={t('priceHist.tab.history')} data-testid="price-history-page">
    {tabs}
    <div className="system-panel flex flex-wrap items-center gap-x-4 gap-y-2.5 bg-surface-card p-4">
      <div className="inline-flex rounded-[9px] bg-[#e8e8ed] p-0.5 dark:bg-white/10" role="group" aria-label={t('priceHist.side')}>
        {(['buy', 'sale'] as const).map(s => (
          <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide(s)} data-testid={`price-page-side-${s}`}
            className={`system-action min-h-9 max-md:min-h-touch rounded-[7px] px-3 text-sm ${side === s ? 'bg-surface-card font-semibold text-content shadow-sm' : 'text-content-secondary'}`}>
            {t(s === 'buy' ? 'priceHist.buy' : 'priceHist.sale')}
          </button>
        ))}
      </div>
      <PricePeriodPicker preset={preset} period={period}
        onPreset={p => { setPreset(p); setOpen(null); }}
        onCustom={p => { setCustom(p); setPreset('custom'); setOpen(null); }} />
      <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('priceHist.search')}
        aria-label={t('priceHist.search')} data-testid="price-page-search"
        className="system-field min-h-9 max-md:min-h-touch w-full rounded-lg border border-line bg-input-bg px-3 text-sm text-content md:ml-auto md:w-56" />
    </div>
    <p role="status" className="min-h-6 text-[15px] text-content tabular-nums" data-testid="price-page-total">
      {loading ? t('ui.common.loading') : result.status === 'error' ? '—' : t('priceHist.total', { span, n: total.n, p: total.p, d: total.d })}
    </p>

    <div className="system-panel min-w-0 overflow-hidden bg-surface-card" aria-busy={loading}>
      {loading ? <div className="space-y-3 p-4" aria-hidden="true">{[1, 2, 3].map(v => <Skeleton key={v} className="h-12" />)}</div>
        : result.status === 'error' ? <div role="alert" className="space-y-3 p-6 text-base text-content-secondary">
          <p>{t('priceHist.failed')}</p>
          <button type="button" className="system-action system-option border px-4" onClick={() => setAttempt(v => v + 1)}>{t('priceHist.retry')}</button>
        </div>
        : (view === 'product' ? productRows.length : dayRows.length) === 0
          ? <p className="p-8 text-center text-base text-content-secondary">{t(needle ? 'priceHist.noMatch' : 'priceHist.noRows')}</p>
          : view === 'product'
            ? <div className="system-data-region overflow-x-auto">
              <table className="system-table w-full min-w-[760px] table-fixed text-sm" data-testid="price-page-products">
                <colgroup><col className="w-[22%]" /><col className="w-[13%]" /><col className="w-[9%]" /><col className="w-[20%]" /><col className="w-[13%]" /><col className="w-[11%]" /><col className="w-[12%]" /></colgroup>
                <thead className="bg-surface-alt"><tr>
                  <th scope="col" className="p-3 text-left text-content-secondary">{t('priceHist.col.product')}</th>
                  <th scope="col" className="p-3 text-left text-content-secondary">{t('priceHist.col.category')}</th>
                  {(['count', 'startEnd', 'change', 'trend', 'last'] as const).map(c => {
                    const sortKey: SortKey | null = c === 'count' ? 'count' : c === 'change' ? 'change' : c === 'last' ? 'last' : null;
                    const label = t(`priceHist.col.${c}`);
                    return <th key={c} scope="col" aria-sort={sortKey && sort === sortKey ? 'descending' : undefined}
                      className={`p-3 text-content-secondary ${c === 'count' || c === 'change' ? 'text-right' : 'text-left'}`}>
                      {sortKey
                        ? <button type="button" onClick={() => setSort(sortKey)} data-testid={`price-page-sort-${sortKey}`}
                          className={`system-action min-h-8 ${sort === sortKey ? 'font-semibold text-content' : ''}`}>{label}{sort === sortKey ? ' ↓' : ''}</button>
                        : label}
                    </th>;
                  })}
                </tr></thead>
                <tbody>{productRows.map(r => {
                  const id = `p${r.productId}`;
                  const expanded = open === id;
                  return <Fragment key={id}>
                    <tr className="cursor-pointer border-t border-line align-middle hover:bg-surface-hover" onClick={() => toggle(id)} data-testid="price-page-product-row">
                      <td className="p-3 font-medium text-content [overflow-wrap:anywhere]">
                        <button type="button" aria-expanded={expanded} className="system-action text-left" onClick={e => { e.stopPropagation(); toggle(id); }}>{r.productName || '—'}</button>
                      </td>
                      <td className="p-3 text-content-secondary [overflow-wrap:anywhere]">{categoryOf.get(r.productId) || '—'}</td>
                      <td className="p-3 text-right tabular-nums">{r.summary.count}</td>
                      <td className="p-3 tabular-nums">{money(r.summary.start)} → <b>{money(r.summary.end)}</b></td>
                      <td className="p-3 text-right"><PriceDiff diff={r.summary.diff} pct={r.summary.pct} locale={locale} /></td>
                      <td className="p-3"><Sparkline summary={r.summary} /></td>
                      <td className="p-3 text-content-secondary tabular-nums">{r.lastAt ? formatHistoryTime(r.lastAt, locale) : '—'}</td>
                    </tr>
                    {expanded && <tr className="bg-surface-alt/50"><td colSpan={7} className="p-0">
                      <ul className="m-0 list-none p-0">{r.summary.entries.filter(e => e.counted || e.undone).map(e => entryLine(e, false))}</ul>
                    </td></tr>}
                  </Fragment>;
                })}</tbody>
              </table>
            </div>
            : <ul className="m-0 list-none p-0" data-testid="price-page-days">{dayRows.map(d => {
              const id = `d${d.day}`;
              const expanded = open === id;
              return <li key={id} className="border-t border-line first:border-t-0">
                <button type="button" aria-expanded={expanded} onClick={() => toggle(id)} data-testid="price-page-day-row"
                  className="system-action grid w-full grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-left text-sm hover:bg-surface-hover max-md:grid-cols-[1fr_auto]">
                  <b className="text-[15px] font-semibold">{formatHistoryDay(d.day, locale)}</b>
                  <span className="text-content-secondary tabular-nums max-md:order-3 max-md:col-span-2">
                    {d.firstAt.slice(11, 16) === d.lastAt.slice(11, 16) ? d.firstAt.slice(11, 16) : t('priceHist.dayLine', { first: d.firstAt.slice(11, 16), last: d.lastAt.slice(11, 16) })} {t('priceHist.sep')} {d.operators.join(t('priceHist.sep')) || '—'}
                  </span>
                  <span className="text-right tabular-nums">
                    {t('priceHist.dayProducts', { n: d.products })}
                    {d.ups > 0 && <span className="ml-2"><span aria-hidden className="text-red-500">▲</span>{d.ups}</span>}
                    {d.downs > 0 && <span className="ml-2"><span aria-hidden className="text-blue-500">▼</span>{d.downs}</span>}
                  </span>
                </button>
                {expanded && <ul className="m-0 list-none bg-surface-alt/50 p-0">{d.entries.map(e => entryLine(e, true))}</ul>}
              </li>;
            })}</ul>}
    </div>
  </section>;
}
