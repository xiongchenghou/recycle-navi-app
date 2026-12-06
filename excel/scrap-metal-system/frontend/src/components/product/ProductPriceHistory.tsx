import { useEffect, useMemo, useState } from 'react';
import { productApi } from '../../api/products';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';
import type { PriceHistory } from '../../types';
import DateField from '../ui/DateField';
import { productChangeLabelKey } from '../../utils/productHistory';
import {
  jstToday, PERIOD_PRESETS, presetPeriod, sideValues, summarizePriceHistory,
  type HistoryPeriod, type PeriodPreset, type PriceChangeVia, type PriceHistoryEntry, type PriceHistorySummary, type PriceSide,
} from '../../utils/priceHistoryStats';

/**
 * 1 商品の調価履歴（大王 2026-11-20 問答卡①・D 稿 DdU9utkGeoVAS3aqJKKsxz「② 一个商品的调价历史」）。
 * 商品管理の右欄・開単の選品窓で共用する。数え方は utils/priceHistoryStats だけが持つ。
 *
 * 期間を替えても取り直さない（1 商品の履歴は多くても数十行。期初を出すため全部持つ）。
 */

export const PRICE_PERIOD_LABEL: Record<PeriodPreset, TranslationKey> = {
  30: 'priceHist.p30', 90: 'priceHist.p90', 180: 'priceHist.p180', 365: 'priceHist.p365', all: 'priceHist.pAll',
};

export const PRICE_VIA_LABEL: Record<PriceChangeVia, TranslationKey> = {
  board: 'priceHist.via.board', selector: 'priceHist.via.selector', grid: 'priceHist.via.grid', undo: 'priceHist.via.undo',
  competitor: 'priceHist.via.competitor', batch: 'priceHist.via.batch', relation: 'priceHist.via.relation',
  import: 'priceHist.via.import', center: 'priceHist.via.center', manual: 'priceHist.via.manual',
};

/** 期間の札＋自選の日付（調価履歴ページと共用）。選んだ札は 1 つ・日付を直すと「自選」 */
export function PricePeriodPicker({ preset, period, onPreset, onCustom, compact = false }: {
  preset: PeriodPreset | 'custom';
  period: HistoryPeriod;
  onPreset: (preset: PeriodPreset) => void;
  onCustom: (period: HistoryPeriod) => void;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const today = jstToday();
  return <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('priceHist.period')}>
    {PERIOD_PRESETS.map(p => (
      <button key={p} type="button" aria-pressed={preset === p} onClick={() => onPreset(p)} data-testid={`price-period-${p}`}
        className={`system-action min-h-9 max-md:min-h-touch rounded-full border px-3 text-sm ${preset === p
          ? 'border-[#0071e3] bg-[#0071e3] text-white' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`}>
        {t(PRICE_PERIOD_LABEL[p])}
      </button>
    ))}
    {/* 手機では文字が 16px になり、「自选」と横並びだと日付が「2026/10/2」で切れる（375px 実測）→ 札を上の行へ */}
    <span className={`inline-flex items-center gap-1 text-xs text-content-secondary max-md:w-full max-md:flex-wrap ${compact ? 'w-full' : ''}`}>
      <span className="flex-none max-md:w-full">{t('priceHist.custom')}</span>
      <DateField kind="range" size="s" allowOpen from={period.from ?? ''} to={period.to ?? today} max={today}
        ariaLabelFrom={t('priceHist.from')} ariaLabelTo={t('priceHist.to')}
        testIdFrom="price-period-from" testIdTo="price-period-to"
        onChange={r => onCustom({ from: r.from || undefined, to: r.to || today })} />
    </span>
  </div>;
}

/** ▲ 赤・▼ 青は矢印だけ（配色宪法 4・相場の慣例）。数字は無彩 */
export function PriceDiff({ diff, pct, locale }: { diff: number | null; pct?: number | null; locale: string }) {
  if (diff === null) return <span className="text-content-tertiary">—</span>;
  if (diff === 0) return <span className="text-content-tertiary">±0</span>;
  // relative: 中の sr-only（absolute）が横スクロールの表から抜け出して手機の幅を 539px に広げた（375px 実測）
  return <span className="relative tabular-nums">
    <span aria-hidden className={diff > 0 ? 'text-red-500' : 'text-blue-500'}>{diff > 0 ? '▲' : '▼'}</span>
    <span className="sr-only">{diff > 0 ? '+' : '−'}</span>
    {Math.abs(diff).toLocaleString(locale)}
    {pct != null && <span className="ml-1 text-xs text-content-secondary">{diff > 0 ? '+' : '−'}{Math.abs(pct).toFixed(1)}%</span>}
  </span>;
}

const parseMs = (s: string) => {
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
};

/** 階段の走勢（期初から期末まで）。値が分からない点（売値の未設定）は線を切る */
export function PriceStepChart({ summary, period, label }: { summary: PriceHistorySummary; period: HistoryPeriod; label: string }) {
  const { locale } = useI18n();
  const points = summary.series.map(p => ({ t: parseMs(p.at), v: p.value })).filter((p): p is { t: number; v: number | null } => p.t !== null);
  const values = points.map(p => p.v).filter((v): v is number => v !== null);
  if (points.length === 0 || values.length === 0) return null;
  const nowMs = Date.now();
  const a = points[0].t;
  const endOfTo = period.to ? parseMs(`${period.to}T23:59:59`) : null;
  const b = Math.max(a + 1, Math.min(endOfTo ?? nowMs, nowMs), points[points.length - 1].t);
  const W = 340, H = 132, PL = 48, PR = 10, PT = 12, PB = 22;
  let hi = Math.max(...values), lo = Math.min(...values);
  if (hi === lo) { hi += 1; lo -= 1; }
  const x = (t: number) => (PL + (t - a) / (b - a) * (W - PL - PR));
  const y = (v: number) => (PT + (hi - v) / (hi - lo) * (H - PT - PB));
  let d = '';
  let last: number | null = null;
  for (const p of points) {
    if (p.v === null) { if (last !== null) d += `H${x(p.t).toFixed(1)}`; last = null; continue; }
    d += last === null ? `M${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}` : `H${x(p.t).toFixed(1)}V${y(p.v).toFixed(1)}`;
    last = p.v;
  }
  if (last !== null) d += `H${x(b).toFixed(1)}`;
  const fmt = (ms: number) => new Date(ms).toLocaleDateString(locale, { month: 'numeric', day: 'numeric' });
  const showHi = Math.max(...values), showLo = Math.min(...values);
  return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="block h-auto w-full text-[#0071e3]" data-testid="price-step-chart">
    <line x1={PL} x2={W - PR} y1={PT} y2={PT} className="stroke-line" strokeWidth={1} />
    <line x1={PL} x2={W - PR} y1={H - PB} y2={H - PB} className="stroke-line" strokeWidth={1} />
    <path d={d} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
    {last !== null && <circle cx={x(b)} cy={y(last)} r={4} fill="currentColor" className="stroke-surface-card" strokeWidth={2} />}
    {showHi === showLo
      // 期間中ずっと同じ値なら目盛りは線の高さに 1 つだけ（上下に同じ数字を 2 度書かない）
      ? <text x={PL - 6} y={y(showHi) + 3} textAnchor="end" className="fill-content-secondary text-[10px]" data-testid="price-step-axis">{showHi.toLocaleString(locale)}</text>
      : <>
        <text x={PL - 6} y={PT + 4} textAnchor="end" className="fill-content-secondary text-[10px]" data-testid="price-step-axis">{showHi.toLocaleString(locale)}</text>
        <text x={PL - 6} y={H - PB + 3} textAnchor="end" className="fill-content-secondary text-[10px]" data-testid="price-step-axis">{showLo.toLocaleString(locale)}</text>
      </>}
    <text x={PL} y={H - 6} className="fill-content-secondary text-[10px]">{fmt(a)}</text>
    <text x={W - PR} y={H - 6} textAnchor="end" className="fill-content-secondary text-[10px]">{fmt(b)}</text>
  </svg>;
}

export function formatHistoryTime(at: string, locale: string, withYear = false) {
  const ms = parseMs(at);
  if (ms === null) return '—';
  const d = new Date(ms);
  const thisYear = new Date().getFullYear();
  return d.toLocaleString(locale, {
    ...(withYear || d.getFullYear() !== thisYear ? { year: 'numeric' } : {}),
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function formatHistoryDay(day: string, locale: string) {
  const ms = parseMs(`${day}T00:00:00`);
  if (ms === null) return day;
  const d = new Date(ms);
  return d.toLocaleDateString(locale, {
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
    month: 'numeric', day: 'numeric', weekday: 'short',
  });
}

function EntryRow({ entry, side, locale }: { entry: PriceHistoryEntry; side: PriceSide; locale: string }) {
  const { t } = useI18n();
  const money = (v: number | null) => v === null ? t('priceHist.unset') : v.toLocaleString(locale);
  const time = <time dateTime={entry.row.createdAt} className="text-content-secondary">{formatHistoryTime(entry.row.createdAt, locale)}</time>;
  if (entry.metadata || (side === 'sale' && entry.row.changeType === 'SALE_PRICE' && entry.old === null && entry.next === null)) {
    return <li className="grid grid-cols-[minmax(0,6.5rem)_1fr] gap-x-2 border-t border-line py-1.5 text-content-secondary" data-testid="price-hist-meta">
      {time}
      <span className="min-w-0 [overflow-wrap:anywhere]">{t(productChangeLabelKey(entry.row.changeType), { type: entry.row.changeType || t('ui.productHistory.unknownCode') })}{entry.row.changeReason ? <span className="ml-2">{entry.row.changeReason}</span> : null}</span>
    </li>;
  }
  return <li className={`grid grid-cols-[minmax(0,6.5rem)_1fr_auto] gap-x-2 gap-y-0.5 border-t border-line py-1.5 ${entry.undone ? 'text-content-tertiary' : ''}`}
    data-testid="price-hist-row">
    {time}
    <span className={`tabular-nums ${entry.undone ? 'line-through' : ''}`}>{money(entry.old)} → <b className="font-semibold">{money(entry.next)}</b></span>
    <span className="text-right">{entry.undone ? t('priceHist.undone') : <PriceDiff diff={entry.diff} pct={entry.pct} locale={locale} />}</span>
    <span className="col-start-2 col-span-2 text-xs text-content-secondary">
      {entry.row.operatorName || '—'} {t('priceHist.sep')} {t(PRICE_VIA_LABEL[entry.via])}
    </span>
  </li>;
}

export function PriceSummaryBox({ summary, period, locale }: { summary: PriceHistorySummary; period: HistoryPeriod; locale: string }) {
  const { t } = useI18n();
  const span = t('priceHist.span', {
    a: period.from ? formatHistoryDay(period.from, locale) : (summary.series[0] ? formatHistoryTime(summary.series[0].at, locale) : '—'),
    b: formatHistoryDay(period.to ?? jstToday(), locale),
  });
  const money = (v: number | null) => v === null ? t('priceHist.unset') : v.toLocaleString(locale);
  if (summary.count === 0) {
    return <div className="rounded-[10px] bg-surface-alt px-3 py-3 text-sm text-content" data-testid="price-hist-none">
      {summary.start === null ? t('priceHist.noneUnknown', { span }) : t('priceHist.none', { span, v: money(summary.start) })}
    </div>;
  }
  return <div className="grid grid-cols-[auto_1fr] items-center gap-x-3.5 gap-y-0.5 rounded-[10px] bg-surface-alt px-3 py-2.5" data-testid="price-hist-summary">
    <div className="row-span-2 text-center leading-tight">
      <b className="text-[34px] font-bold tabular-nums">{summary.count}</b> <span className="text-sm">{t('priceHist.timesUnit')}</span>
      <small className="block text-[11px] text-content-secondary">{t('priceHist.adjustDays', { n: summary.adjustDays })}</small>
    </div>
    <div className="text-[17px] tabular-nums">
      {money(summary.start)} → <b className="text-xl">{money(summary.end)}</b><span className="ml-3"><PriceDiff diff={summary.diff} pct={summary.pct} locale={locale} /></span>
    </div>
    <div className="text-xs text-content-secondary tabular-nums">
      {span} {t('priceHist.sep')} {t('priceHist.high')} {money(summary.high)} {t('priceHist.sep')} {t('priceHist.low')} {money(summary.low)}
    </div>
  </div>;
}

export default function ProductPriceHistory({ productId, currentBuy, currentSale, reloadKey = 0 }: {
  productId: number;
  /** 今の買値・売値（履歴が無い期間の「ずっと ¥X」に使う） */
  currentBuy: number | null;
  currentSale: number | null;
  /** 保存の後に取り直す合図 */
  reloadKey?: string | number;
}) {
  const { t, locale } = useI18n();
  const [side, setSide] = useState<PriceSide>('buy');
  const [preset, setPreset] = useState<PeriodPreset | 'custom'>('30');
  const [custom, setCustom] = useState<HistoryPeriod>({});
  const [showMeta, setShowMeta] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: PriceHistory[]; status: 'loading' | 'ready' | 'error' }>({ key: '', rows: [], status: 'loading' });
  const key = `${productId}:${reloadKey}:${attempt}`;

  useEffect(() => {
    let active = true;
    productApi.getPriceHistoryBetween(productId, '1970-01-01', jstToday())
      .then(({ data }) => { if (active) setResult({ key, rows: data, status: 'ready' }); })
      .catch(() => { if (active) setResult({ key, rows: [], status: 'error' }); });
    return () => { active = false; };
  }, [productId, key]);

  const today = jstToday();
  const period: HistoryPeriod = preset === 'custom' ? { from: custom.from, to: custom.to ?? today } : presetPeriod(preset, today);
  const ready = result.key === key && result.status === 'ready';
  const summary = useMemo(
    () => summarizePriceHistory(ready ? result.rows : [], side, period, side === 'buy' ? currentBuy : currentSale),
    // period は preset/custom から毎回作るので中身で比べる
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, result.rows, side, period.from, period.to, currentBuy, currentSale],
  );
  const neverSale = side === 'sale' && currentSale == null && ready && !result.rows.some(r => r.changeType === 'SALE_PRICE');
  // 「显示改名等」で足すのは改名などと、この見方の同値の行だけ（もう一方の価格の行は「未设定 → 未设定」になるので出さない）
  const rows = summary.entries.filter(e => e.counted || e.undone || (showMeta && (e.metadata || sideValues(e.row, side) !== null)));

  return <div className="min-w-0 space-y-2.5 text-sm" data-testid="product-price-history">
    <div className="inline-flex rounded-[9px] bg-[#e8e8ed] p-0.5 dark:bg-white/10" role="group" aria-label={t('priceHist.side')}>
      {(['buy', 'sale'] as const).map(s => (
        <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide(s)} data-testid={`price-side-${s}`}
          className={`system-action min-h-8 max-md:min-h-touch rounded-[7px] px-3 text-sm ${side === s ? 'bg-surface-card font-semibold text-content shadow-sm' : 'text-content-secondary'}`}>
          {t(s === 'buy' ? 'priceHist.buy' : 'priceHist.sale')}
        </button>
      ))}
    </div>
    <PricePeriodPicker preset={preset} period={period} compact
      onPreset={p => setPreset(p)}
      onCustom={p => { setCustom(p); setPreset('custom'); }} />

    {result.key !== key || result.status === 'loading'
      ? <div className="space-y-2" aria-busy="true"><p role="status" className="text-content-secondary">{t('ui.common.loading')}</p><div className="h-[188px] rounded-[10px] bg-surface-alt" /></div>
      : result.status === 'error'
        ? <div role="alert" className="space-y-2 text-content-secondary">
          <p>{t('priceHist.failed')}</p>
          <button type="button" className="system-action system-option border px-4" onClick={event => {
            // 押した釦は読み込み中に消える。開単の選品窓の中では焦点を窓に残す（Esc が選品窓ごと閉じないように）
            event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
            setAttempt(v => v + 1);
          }}>{t('priceHist.retry')}</button>
        </div>
        : neverSale
          ? <div className="rounded-[10px] bg-surface-alt px-3 py-3 text-content" data-testid="price-hist-no-sale">{t('priceHist.noSale')}</div>
          : <>
            <PriceSummaryBox summary={summary} period={period} locale={locale} />
            {summary.count > 0 && <PriceStepChart summary={summary} period={period} label={t(side === 'buy' ? 'priceHist.chartBuy' : 'priceHist.chartSale')} />}
            <label className="flex min-h-9 items-center gap-1.5 text-xs text-content-secondary">
              <input type="checkbox" checked={showMeta} onChange={e => setShowMeta(e.target.checked)} data-testid="price-hist-show-meta" />
              {t('priceHist.showMeta')}
            </label>
            {rows.length > 0 && <ul className="m-0 list-none p-0 text-[13px] tabular-nums">
              {rows.map(entry => <EntryRow key={entry.row.id} entry={entry} side={side} locale={locale} />)}
            </ul>}
          </>}
  </div>;
}
