import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { fetchMetalTrend } from '../api/metalTrend';
import { HTML_LANG, translate, type Locale } from '../i18n';
import { useLocaleTable } from '../i18n/useLocaleTable';
import {
  END_LABEL,
  endLabelBase,
  TREND_GROUPS,
  TREND_PERIODS,
  chartGeometry,
  formatMd,
  formatYmd,
  followsOtherMarket,
  initialTrendLocale,
  hasSinglePrice,
  itemChangeDir,
  itemName,
  labelWidth,
  leaveTrendPage,
  midTickIndex,
  nearestIndex,
  parseTrend,
  REF_LABEL,
  refLabelSpot,
  signedPercent,
  slicePeriod,
  summarize,
  tablePoints,
  yen,
  WIDE_TREND_QUERY,
  type ChartBox,
  type TrendData,
  type TrendDir,
  type TrendGroupId,
  type TrendItem,
  type TrendPeriodId,
  type TrendPoint,
  type TrendSummary,
} from '../utils/metalTrend';
import { ARROW, DIR_CLASS, DIR_KEY, GROUP_KEY, LANG_BUTTONS, LINK_KEY, METAL_KEY, PERIOD_KEY, periodWords, type T } from './metalTrendLabels';
import MetalTrendStage, { type StageView } from './MetalTrendStage';
import '../styles/metal-trend.css';

/**
 * お客様に見せる「相場のうごき」頁（/trend・ログインなし）。大王 2026-11-19 問答卡 3 問＋草稿「照这版做」:
 * 線は市場の相場（円/kg）・横に当店の今日の買取価格と前回からの差額だけ・客が売る物（銅/真鍮/アルミ/ステンレス/電線）で分ける。
 *
 * <p>判断は全部 {@link ../utils/metalTrend} に在る。ここは並べるだけ。</p>
 * <p>言語は<b>この頁だけの物</b>（操作員の画面の言語 useLayoutStore.locale は読まない・書かない）——
 * 店の iPad で客に合わせて English にしても、操作員の画面が English にならない。</p>
 */

const LANG_STORAGE_KEY = 'metalTrend.lang';

/** 開きっぱなしの店の端末が古い値を出し続けないよう、戻ってきたときにこれより古ければ読み直す */
const REFRESH_AFTER_MS = 5 * 60 * 1000;

function readSavedLang(): string | null {
  try {
    return window.localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveLang(locale: Locale): void {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, locale);
  } catch {
    /* 保存できない端末（プライベート窓など）は、その場だけ切り替わればよい */
  }
}

type LoadStatus = 'loading' | 'ready' | 'failed';

/** 横長・幅 1024 以上なら全画面版（大王 11-21「柜台电脑屏转给客人」）。回したら（iPad の縦横）その場で切り替える */
function useWideScreen(): boolean {
  const [wide, setWide] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia(WIDE_TREND_QUERY).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(WIDE_TREND_QUERY);
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return wide;
}

export default function MetalTrendPage() {
  const [locale, setLocale] = useState<Locale>(() => initialTrendLocale(readSavedLang(), navigator.language));
  const tableVersion = useLocaleTable(locale);
  // tableVersion: 言語表が読み終わったら描き直す（読み終わるまでは日本語で出る）
  const t = useMemo<T>(() => {
    void tableVersion;
    return (key, params) => translate(locale, key, params);
  }, [locale, tableVersion]);

  const [groupId, setGroupId] = useState<TrendGroupId>('copper');
  const [periodId, setPeriodId] = useState<TrendPeriodId>('m1');
  const wide = useWideScreen();
  const [view, setView] = useState<StageView>('all');
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [data, setData] = useState<TrendData>(() => parseTrend(null));
  const loadedAt = useRef(0);
  const inflight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    try {
      const fresh = await fetchMetalTrend(ctrl.signal);
      if (ctrl.signal.aborted) return;
      loadedAt.current = Date.now();
      setData(fresh);
      setStatus('ready');
    } catch {
      if (ctrl.signal.aborted) return;
      // 前に読めた物が在れば、それを出し続ける（客の前で図を消さない）
      setStatus(prev => (prev === 'ready' ? 'ready' : 'failed'));
    }
  }, []);

  useEffect(() => {
    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > REFRESH_AFTER_MS) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      inflight.current?.abort();
    };
  }, [load]);

  const title = t('publicTrend.title');
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => { document.title = before; };
  }, [title]);

  const retry = useCallback(() => {
    setStatus('loading');
    void load();
  }, [load]);

  const chooseLocale = useCallback((next: Locale) => {
    setLocale(next);
    saveLang(next);
  }, []);

  const period = TREND_PERIODS.find(p => p.id === periodId) ?? TREND_PERIODS[1];
  const group = data.groups.find(g => g.id === groupId) ?? data.groups[0];
  const slice = useMemo(() => slicePeriod(data.metals[group.metal], period.days), [data, group.metal, period.days]);
  const summary = useMemo(() => summarize(slice.points), [slice]);
  const chipDirs = useMemo(() => {
    const out = {} as Record<TrendGroupId, TrendDir | null>;
    for (const g of TREND_GROUPS) out[g.id] = summarize(slicePeriod(data.metals[g.metal], period.days).points)?.dir ?? null;
    return out;
  }, [data, period.days]);

  const metalName = t(METAL_KEY[group.metal]);
  const { within: withinLabel, ago: agoLabel, end: endLabel } = periodWords(t, period.id, slice, summary);
  const waitText = status === 'loading' ? t('publicTrend.loading') : status === 'failed' ? t('publicTrend.failed') : t('publicTrend.noData');
  const asOf = data.asOf;
  // 真鍮・電線・ステンレスは自分の相場が無い。頭に当店の買取価格、相場は下に小さく（大王 11-22 問答卡）
  const follower = followsOtherMarket(group.id);

  const shopCard = (
    <section className="mt-card" data-testid="trend-shop">
      <h2 className="mt-stitle">{t('publicTrend.shopTitle')}</h2>
      <div className="mt-rows">
        {group.products.length === 0 ? (
          <div className="mt-row"><span className="mt-nm mt-wait">{status === 'loading' ? t('publicTrend.loading') : t('publicTrend.noItems')}</span></div>
        ) : group.products.map(item => (
          <ShopRow key={item.name} item={item} locale={locale} t={t} />
        ))}
      </div>
      <p className="mt-note">{t('publicTrend.shopNote')}</p>
    </section>
  );

  return (
    <div className="mt-page" lang={HTML_LANG[locale]} data-testid="metal-trend-page" data-layout={wide ? 'stage' : 'column'}>
      {wide ? (
        <MetalTrendStage
          t={t}
          locale={locale}
          onLocale={chooseLocale}
          title={title}
          data={data}
          status={status}
          groupId={groupId}
          onGroup={setGroupId}
          periodId={periodId}
          onPeriod={setPeriodId}
          view={view}
          onView={setView}
          onRetry={retry}
        />
      ) : null}
      {/* 横長の画面では全画面版を見せ、この一列は紙（印刷）だけが使う。品目・期間は両方で同じ物を見る */}
      <div className={wide ? 'mt-wrap mt-paper-only' : 'mt-wrap'}>
        <button type="button" className="mt-back" data-testid="trend-back" onClick={() => leaveTrendPage(window)}>
          <span aria-hidden="true">←</span> {t('publicTrend.back')}
        </button>
        <header className="mt-head">
          <div>
            <div className="mt-shop">{t('publicTrend.shop')}</div>
            <h1 className="mt-title">{title}</h1>
            <p className="mt-upd" data-testid="trend-updated">
              {asOf ? t('publicTrend.updated', { y: Number(asOf.slice(0, 4)), m: Number(asOf.slice(5, 7)), d: Number(asOf.slice(8, 10)) }) : ''}
            </p>
          </div>
          <div className="mt-lang" role="group" aria-label={t('publicTrend.lang')}>
            {LANG_BUTTONS.map(b => (
              <button key={b.code} type="button" lang={HTML_LANG[b.code]} aria-pressed={locale === b.code} onClick={() => chooseLocale(b.code)}>
                {b.label}
              </button>
            ))}
          </div>
        </header>

        <div className="mt-chips" role="group" aria-label={t('publicTrend.groups')}>
          {TREND_GROUPS.map(g => {
            const dir = chipDirs[g.id];
            return (
              <button key={g.id} type="button" className="mt-chip" aria-pressed={groupId === g.id} data-testid={`trend-chip-${g.id}`} onClick={() => setGroupId(g.id)}>
                <span>{t(GROUP_KEY[g.id])}</span>
                <span className={`mt-arw ${dir ? DIR_CLASS[dir] : ''}`} role="img" aria-label={dir ? t(DIR_KEY[dir]) : undefined}>
                  {dir ? ARROW[dir] : ''}
                </span>
              </button>
            );
          })}
        </div>

        {follower ? shopCard : null}

        <div className="mt-seg" role="group" aria-label={t('publicTrend.periods')}>
          {TREND_PERIODS.map(p => (
            <button key={p.id} type="button" aria-pressed={periodId === p.id} data-testid={`trend-period-${p.id}`} onClick={() => setPeriodId(p.id)}>
              {t(PERIOD_KEY[p.id].name)}
            </button>
          ))}
        </div>

        <section className={follower ? 'mt-card mt-card-follow' : 'mt-card'} aria-live="polite" data-testid="trend-verdict" data-follow={follower ? 'true' : undefined}>
          <p className="mt-vlabel">{t('publicTrend.verdictLabel', { metal: metalName, period: withinLabel })}</p>
          <Verdict summary={summary} waitText={waitText} t={t} />
          <p className="mt-vsub">
            {summary ? (
              <>
                {t('publicTrend.marketColon', { metal: metalName })}{agoLabel} {yen(summary.from)} → <b>{endLabel} {yen(summary.to)}</b>
              </>
            ) : ''}
          </p>
        </section>

        <section className="mt-card">
          <p className="mt-ccap">
            <span>{t(LINK_KEY[group.id] ?? METAL_KEY[group.metal])}</span>
            <span>{t('publicTrend.unit')}</span>
          </p>
          <TrendChart
            points={slice.points}
            summary={summary}
            longAxis={period.days > 200}
            refLabel={summary ? `${agoLabel} ${yen(summary.from)}` : ''}
            endLabel={summary ? `${endLabel} ${yen(summary.to)}` : ''}
            endTick={endLabel}
            ariaLabel={summary ? t('publicTrend.chartAria', { metal: metalName, period: withinLabel, dir: t(DIR_KEY[summary.dir]), diff: signedPercent(summary.pct) }) : metalName}
            waitText={waitText}
            retryLabel={status === 'failed' ? t('publicTrend.retry') : null}
            onRetry={retry}
          />
          <details className="mt-details">
            <summary>{t('publicTrend.tableOpen')}</summary>
            <table className="mt-table">
              <thead>
                <tr><th scope="col">{t('publicTrend.date')}</th><th scope="col">{t('publicTrend.price')}</th></tr>
              </thead>
              <tbody>
                {tablePoints(slice.points).map(p => (
                  <tr key={p.d}><td>{formatYmd(p.d)}</td><td>{yen(p.v)}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>

        {follower ? null : shopCard}

        <p className="mt-foot">{t('publicTrend.foot')}</p>

        {/* 紙にして客へ渡す（大王 11-19）。紙には今の画面の品目・期間がそのまま出る（印刷の見た目は metal-trend.css の @media print） */}
        <button type="button" className="mt-print" onClick={() => window.print()}>
          <span aria-hidden="true">🖨</span> {t('publicTrend.print')}
        </button>
      </div>
    </div>
  );
}

function Verdict({ summary, waitText, t }: { summary: TrendSummary | null; waitText: string; t: T }) {
  if (!summary) {
    return <div className="mt-vmain"><span className="mt-wait">{waitText}</span></div>;
  }
  return (
    <div className="mt-vmain">
      <span className={`mt-pill ${DIR_CLASS[summary.dir]}`} data-testid="trend-pill" data-dir={summary.dir}>
        {ARROW[summary.dir]} {t(DIR_KEY[summary.dir])}
      </span>
      {/* 🔴 大字は相場の割合だけ（大王 11-21）。円の差は地金の値動きで、真鍮・電線・ステンレスの値段ではない */}
      <span className="mt-vdiff" data-testid="trend-big">{signedPercent(summary.pct)}</span>
    </div>
  );
}

function ShopRow({ item, locale, t }: { item: TrendItem; locale: Locale; t: T }) {
  const unit = `/${item.unit ?? 'kg'}`;
  const dir = itemChangeDir(item.changeDiff);
  return (
    <div className="mt-row" data-testid="trend-row">
      <span className="mt-nm">{itemName(item, locale)}</span>
      {hasSinglePrice(item) ? (
        <span className="mt-pr">
          {item.mode === 'highest' ? <small className="mt-pr-cap" data-testid="trend-highest">{t('publicTrend.highest')}</small> : null}
          {yen(item.price)}<small>{unit}</small>
        </span>
      ) : item.mode === 'range' && item.priceLow !== undefined && item.priceHigh !== undefined ? (
        <span className="mt-pr">{yen(item.priceLow)} – {yen(item.priceHigh)}<small>{unit}</small></span>
      ) : (
        <span className="mt-pr-ask">{t('publicTrend.ask')}</span>
      )}
      {hasSinglePrice(item) ? (
        <span className="mt-chg">
          {item.changeDiff !== undefined && item.changeDate ? (
            <>
              <span>
                {t('publicTrend.vsLast')}{' '}
                <span className={`mt-tag ${DIR_CLASS[dir]}`} data-testid="trend-change" data-dir={dir}>
                  {ARROW[dir]} {yen(item.changeDiff)}
                </span>
              </span>
              <span>{t('publicTrend.revised', { date: formatMd(item.changeDate) })}</span>
            </>
          ) : (
            <span>{t('publicTrend.same')}</span>
          )}
        </span>
      ) : null}
    </div>
  );
}

interface TrendChartProps {
  points: TrendPoint[];
  summary: TrendSummary | null;
  longAxis: boolean;
  refLabel: string;
  endLabel: string;
  endTick: string;
  ariaLabel: string;
  waitText: string;
  retryLabel: string | null;
  onRetry: () => void;
}

const MIN_CHART_WIDTH = 280;
/**
 * 紙（A4 縦・余白 12mm＝metal-trend.css の @page mt-trend-sheet）で図に使える幅。
 * 186mm ≒ 703px − カードの内余白 16px×2 − 枠 1px×2 ＝ 668px。余白やカードの寸法を変えたらここも直す。
 */
const PRINT_CHART_WIDTH = 668;

function chartHeight(width: number): number {
  return width < 480 ? 230 : 290;
}

function axisDate(iso: string, long: boolean): string {
  return long ? `${Number(iso.slice(0, 4))}/${Number(iso.slice(5, 7))}` : formatMd(iso);
}

function TrendChart({ points, summary, longAxis, refLabel, endLabel, endTick, ariaLabel, waitText, retryLabel, onRetry }: TrendChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(MIN_CHART_WIDTH);
  const [hover, setHover] = useState<number | null>(null);
  const gradientId = useId();

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    // 刷っている間は紙の幅のまま（印刷の組版で ResizeObserver が走っても画面の幅へ戻さない）
    let printing = false;
    const measure = () => { if (!printing) setWidth(Math.max(MIN_CHART_WIDTH, Math.round(el.clientWidth))); };
    measure();
    // 刷る瞬間だけ紙の幅で描き直す（画面の幅で描いた図を縮めると、字が潰れて上下が空く）。
    // beforeprint の中で描き終えないと間に合わないので flushSync。刷り終えたら画面の幅へ戻す
    const toPaper = () => { printing = true; flushSync(() => setWidth(PRINT_CHART_WIDTH)); };
    const toScreen = () => { printing = false; flushSync(measure); };
    window.addEventListener('beforeprint', toPaper);
    window.addEventListener('afterprint', toScreen);
    const detach = () => {
      window.removeEventListener('beforeprint', toPaper);
      window.removeEventListener('afterprint', toScreen);
    };
    if (typeof ResizeObserver === 'undefined') return detach;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { detach(); ro.disconnect(); };
  }, []);

  // 品目・期間を替えたら、前の線の上に残った十字は消す
  useEffect(() => { setHover(null); }, [points]);

  const height = chartHeight(width);
  const box: ChartBox = useMemo(() => ({ width, height, left: 46, right: 16, top: 24, bottom: 26 }), [width, height]);
  const geo = useMemo(() => chartGeometry(points, box), [points, box]);

  const onPointer = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (!geo || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const i = nearestIndex(geo.xs, e.clientX - rect.left);
    setHover(i >= 0 ? i : null);
  }, [geo]);
  const onLeave = useCallback(() => setHover(null), []);

  if (!geo || !summary) {
    // 図と同じ高さの枠に一言だけ（読み込み中・準備中・失敗）。図が来ても下を押し下げない
    return (
      <div ref={wrapRef} className="mt-chart mt-empty" style={{ height }} data-testid="trend-chart-empty">
        <span>{waitText}</span>
        {retryLabel ? <button type="button" className="mt-retry" onClick={onRetry}>{retryLabel}</button> : null}
      </div>
    );
  }

  const last = points.length - 1;
  const mid = midTickIndex(geo.xs);
  const xe = geo.xs[last];
  const endY = geo.ys[last];
  const refY = geo.ys[0];
  // 札の置き場所（線に貫かれない所・図の外へ出さない）は utils が決める
  const plotBottom = height - box.bottom;
  const refSpot = refLabelSpot(geo.xs, geo.ys, labelWidth(refLabel), 12, plotBottom);
  const refRight = refSpot.side === 'right';
  const endBase = endLabelBase(geo.xs, geo.ys, labelWidth(endLabel, 13, 8), 14, plotBottom);
  const hovered = hover !== null && hover <= last ? points[hover] : null;
  const tipX = hover !== null && hovered ? Math.min(width - 56, Math.max(56, geo.xs[hover])) : 0;

  return (
    <div
      ref={wrapRef}
      className="mt-chart"
      style={{ height }}
      onPointerMove={onPointer}
      onPointerDown={onPointer}
      onPointerLeave={onLeave}
      onPointerCancel={onLeave}
    >
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 ${width} ${height}`} height={height} data-dir={summary.dir} data-testid="trend-chart">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="mt-stop-top" />
            <stop offset="1" className="mt-stop-bottom" />
          </linearGradient>
        </defs>
        {geo.ticks.map(tick => (
          <g key={tick.v}>
            <line className="mt-g-grid" x1={box.left} x2={width - box.right} y1={tick.y} y2={tick.y} />
            <text className="mt-g-tick" x={box.left - 8} y={tick.y + 4} textAnchor="end">{yen(tick.v).slice(1)}</text>
          </g>
        ))}
        <text className="mt-g-tick" x={box.left} y={height - 6} textAnchor="start">{axisDate(points[0].d, longAxis)}</text>
        {mid >= 0 ? <text className="mt-g-tick" x={geo.xs[mid]} y={height - 6} textAnchor="middle">{axisDate(points[mid].d, longAxis)}</text> : null}
        <text className="mt-g-tick" x={width - box.right} y={height - 6} textAnchor="end">{endTick}</text>
        <path d={geo.area} fill={`url(#${gradientId})`} />
        <line className="mt-g-ref" x1={box.left} x2={width - box.right} y1={refY} y2={refY} />
        {Math.abs(endY - refY) > 12 ? <line className="mt-g-drop" x1={xe} x2={xe} y1={refY} y2={endY} /> : null}
        <path className="mt-g-line" d={geo.line} />
        <text className="mt-g-reflbl" x={refRight ? xe - REF_LABEL.endGap : geo.xs[0] + REF_LABEL.startGap} y={refSpot.base} textAnchor={refRight ? 'end' : 'start'}>{refLabel}</text>
        <circle className="mt-g-dot" cx={xe} cy={endY} r={5.5} />
        <text className="mt-g-lbl" x={xe - END_LABEL.gap} y={endBase} textAnchor="end">{endLabel}</text>
        {hover !== null && hovered ? (
          <>
            <line className="mt-g-cross" x1={geo.xs[hover]} x2={geo.xs[hover]} y1={box.top} y2={geo.baseY} />
            <circle className="mt-g-dot" cx={geo.xs[hover]} cy={geo.ys[hover]} r={5} />
          </>
        ) : null}
      </svg>
      {hovered ? (
        <div className="mt-tip" style={{ left: tipX }} data-testid="trend-tip" data-no-jump="float">
          {formatYmd(hovered.d)}<br /><b>{yen(hovered.v)}</b> /kg
        </div>
      ) : null}
    </div>
  );
}
