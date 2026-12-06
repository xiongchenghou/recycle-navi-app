import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { HTML_LANG, type Locale } from '../i18n';
import {
  END_LABEL,
  REF_LABEL,
  TREND_GROUPS,
  TREND_PERIODS,
  TREND_STAGE,
  chartGeometry,
  endLabelBase,
  formatMd,
  hasSinglePrice,
  itemChangeDir,
  itemName,
  labelWidth,
  leaveTrendPage,
  nearestIndex,
  overviewItems,
  refLabelSpot,
  signedPercent,
  slicePeriod,
  stageFit,
  stageKeyAction,
  summarize,
  tablePoints,
  yen,
  type ChartBox,
  type TrendData,
  type TrendDir,
  type TrendGroupId,
  type TrendItem,
  type TrendPeriodId,
  type TrendPoint,
  type TrendSlice,
  type TrendSummary,
} from '../utils/metalTrend';
import {
  ARROW,
  DIR_KEY,
  GROUP_KEY,
  LANG_BUTTONS,
  LINK_KEY,
  LINK_SHORT_KEY,
  METAL_KEY,
  PERIOD_KEY,
  periodWords,
  type T,
} from './metalTrendLabels';

/**
 * 「相場のうごき」の全画面版（柜台の横長の画面を客へ向ける）。大王 2026-11-21 問答卡 4 問＋草稿 AabsNtnNQvUcrXRCgszWQj「照这版做」:
 * 開くと 5 種の一覧・札を押すとその 1 種を画面いっぱい・自動では切り替えない・赤＝値上がり／緑＝値下がり＋矢印と言葉。
 *
 * <p>1600×900 の舞台を組み、画面へは縦横比を保って拡大縮小する（{@link stageFit}）。27 寸でも iPad でも配置は同じで、
 * 字は画面なりに大きい。切り替えても他の物は 1px も動かさない（裁定 111）—— 読み込み中・失敗も同じ大きさの枠。</p>
 * <p>紙は今までの一列の頁が受け持つ（印刷の CSS は変えない）。ここで選んだ品目・期間がそのまま紙に出る。</p>
 */

export type StageView = 'all' | 'one';
type LoadStatus = 'loading' | 'ready' | 'failed';

export interface MetalTrendStageProps {
  t: T;
  locale: Locale;
  onLocale: (next: Locale) => void;
  title: string;
  data: TrendData;
  status: LoadStatus;
  groupId: TrendGroupId;
  onGroup: (id: TrendGroupId) => void;
  periodId: TrendPeriodId;
  onPeriod: (id: TrendPeriodId) => void;
  view: StageView;
  onView: (view: StageView) => void;
  onRetry: () => void;
}

const DIR_V: Record<TrendDir, string> = { up: 'mt-v-up', down: 'mt-v-down', flat: 'mt-v-flat' };

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

function useStageFit() {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(() => stageFit(0, 0));
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setFit(stageFit(el.clientWidth, el.clientHeight));
    measure();
    window.addEventListener('resize', measure);
    if (typeof ResizeObserver === 'undefined') return () => window.removeEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { window.removeEventListener('resize', measure); ro.disconnect(); };
  }, []);
  return { ref, fit };
}

/** 全画面の釦。出来ない端末（iPhone の Safari など）では釦ごと出さない —— 押しても何も起きない釦を置かない */
function useFullscreen() {
  const canFull = typeof document !== 'undefined' && document.fullscreenEnabled === true && typeof document.documentElement.requestFullscreen === 'function';
  const [isFull, setIsFull] = useState(() => typeof document !== 'undefined' && document.fullscreenElement !== null && document.fullscreenElement !== undefined);
  useEffect(() => {
    const onChange = () => setIsFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggle = useCallback(() => {
    const p = document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.();
    // 断られても（設定・権限）画面はそのまま使える。釦の言葉は fullscreenchange が来たときだけ替わる
    void Promise.resolve(p).catch(() => undefined);
  }, []);
  return { canFull, isFull, toggle };
}

export default function MetalTrendStage(props: MetalTrendStageProps) {
  const { t, locale, onLocale, title, data, status, onGroup, periodId, onPeriod, view, onView, onRetry } = props;
  const { ref, fit } = useStageFit();
  const full = useFullscreen();
  const [table, setTable] = useState(false);

  const period = TREND_PERIODS.find(p => p.id === periodId) ?? TREND_PERIODS[1];
  const perGroup = useMemo(() => {
    const out = {} as Record<TrendGroupId, { slice: TrendSlice; summary: TrendSummary | null }>;
    for (const g of TREND_GROUPS) {
      const slice = slicePeriod(data.metals[g.metal], period.days);
      out[g.id] = { slice, summary: summarize(slice.points) };
    }
    return out;
  }, [data, period.days]);

  const open = useCallback((id: TrendGroupId) => {
    onGroup(id);
    setTable(false);
    onView('one');
  }, [onGroup, onView]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTyping(e.target)) return;
      const action = stageKeyAction(e.key, e, TREND_GROUPS.length);
      if (!action) return;
      if (action.kind === 'back') {
        if (view === 'one') onView('all');
        return;
      }
      open(TREND_GROUPS[action.index].id);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onView, view]);

  const asOf = data.asOf;
  const asOfText = asOf ? t('publicTrend.updated', { y: Number(asOf.slice(0, 4)), m: Number(asOf.slice(5, 7)), d: Number(asOf.slice(8, 10)) }) : '';

  const tools = (
    <div className="mt-s-tool">
      <div className="mt-s-langs" role="group" aria-label={t('publicTrend.lang')}>
        {LANG_BUTTONS.map(b => (
          <button key={b.code} type="button" className="mt-s-btn mt-s-lang" lang={HTML_LANG[b.code]} aria-pressed={locale === b.code} onClick={() => onLocale(b.code)}>
            {b.label}
          </button>
        ))}
      </div>
      {full.canFull ? (
        <button type="button" className="mt-s-btn mt-s-full" data-testid="stage-full" onClick={full.toggle}>
          <span aria-hidden="true">⛶</span> {full.isFull ? t('publicTrend.stage.exitFull') : t('publicTrend.stage.full')}
        </button>
      ) : null}
    </div>
  );

  const periodSeg = (testPrefix: string) => (
    <div className="mt-s-seg" role="group" aria-label={t('publicTrend.periods')}>
      {TREND_PERIODS.map(p => (
        <button key={p.id} type="button" aria-pressed={periodId === p.id} data-testid={`${testPrefix}-${p.id}`} onClick={() => onPeriod(p.id)}>
          {t(PERIOD_KEY[p.id].name)}
        </button>
      ))}
    </div>
  );

  return (
    <div ref={ref} className="mt-stage" data-testid="trend-stage" data-view={view}>
      <div
        className="mt-s-board"
        style={{ width: TREND_STAGE.width, height: TREND_STAGE.height, transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})` }}
      >
        {view === 'all' ? (
          <>
            <div className="mt-s-top">
              <div className="mt-s-brand">
                <span className="mt-s-shop">{t('publicTrend.shop')}</span>
                <h1 className="mt-s-ttl">{title}</h1>
                <span className="mt-s-asof" data-testid="stage-updated">{asOfText}</span>
              </div>
              <span className="mt-s-spacer" />
              {/* このタブを閉じて元の画面へ（大王 11-24）。1 種の画面には出さない —— あちらの「‹ 5種の一覧」と二つ並ぶと押し間違える */}
              <button type="button" className="mt-s-btn mt-s-leave" data-testid="stage-leave" onClick={() => leaveTrendPage(window)}>
                <span aria-hidden="true">←</span> {t('publicTrend.back')}
              </button>
              {periodSeg('stage-period')}
              {tools}
            </div>
            <div className="mt-s-grid">
              {status === 'failed' ? (
                <div className="mt-s-fail mt-s-fail-all" data-testid="stage-failed">
                  <span className="mt-s-wait">{t('publicTrend.failed')}</span>
                  <button type="button" className="mt-s-retry" onClick={onRetry}>{t('publicTrend.retry')}</button>
                </div>
              ) : TREND_GROUPS.map((g, i) => {
                const group = data.groups.find(x => x.id === g.id);
                return (
                  <OverviewCard
                    key={g.id}
                    id={g.id}
                    index={i}
                    t={t}
                    locale={locale}
                    loading={status === 'loading'}
                    summary={perGroup[g.id].summary}
                    within={periodWords(t, period.id, perGroup[g.id].slice, perGroup[g.id].summary).within}
                    items={group?.products ?? []}
                    onOpen={open}
                  />
                );
              })}
            </div>
            <div className="mt-s-foot">
              <span>{t('publicTrend.foot')}</span>
              <span>{t('publicTrend.stage.tap')}</span>
            </div>
          </>
        ) : (
          <Detail
            {...props}
            period={period.id}
            perGroup={perGroup}
            table={table}
            onTable={() => setTable(v => !v)}
            tools={tools}
            periodSeg={periodSeg('stage-dperiod')}
          />
        )}
      </div>
    </div>
  );
}

interface CardProps {
  id: TrendGroupId;
  index: number;
  t: T;
  locale: Locale;
  loading: boolean;
  summary: TrendSummary | null;
  within: string;
  items: TrendItem[];
  onOpen: (id: TrendGroupId) => void;
}

function OverviewCard({ id, index, t, locale, loading, summary, within, items, onOpen }: CardProps) {
  const dir = summary?.dir ?? 'flat';
  const metal = (TREND_GROUPS.find(g => g.id === id) ?? TREND_GROUPS[0]).metal;
  const link = LINK_SHORT_KEY[id];
  const { shown, rest } = overviewItems(items);
  return (
    <button
      type="button"
      className={`mt-s-card ${DIR_V[dir]}`}
      data-testid={`stage-card-${id}`}
      data-dir={summary && !loading ? summary.dir : undefined}
      aria-keyshortcuts={String(index + 1)}
      onClick={() => onOpen(id)}
    >
      <span className="mt-s-nm">{t(GROUP_KEY[id])}</span>
      <span className="mt-s-lk">{link ? t(link) : ''}</span>
      {loading ? (
        <>
          <span className="mt-s-dirbox mt-s-skel" />
          <span className="mt-s-df mt-s-skel mt-s-skel-line" />
          <span className="mt-s-pc">{' '}</span>
          <span className="mt-s-pc">{' '}</span>
        </>
      ) : summary ? (
        <>
          <span className="mt-s-dirbox" data-testid="stage-card-dir">
            <span className="mt-s-ar" aria-hidden="true">{ARROW[summary.dir]}</span>
            <span className="mt-s-wd">{t(DIR_KEY[summary.dir])}</span>
          </span>
          {/* 🔴 大字は相場の割合だけ（大王 11-21）。円の差は地金の値動きで、札の名（真鍮・電線・ステンレス）の値段ではない */}
          <span className="mt-s-df" data-testid="stage-card-move">{signedPercent(summary.pct)}</span>
          {/* 相場名と期間は 2 行に分ける（1 行だと ja「ニッケルの相場 ・ この1か月で」・en が札の幅を超えて切れた・11-21 実測） */}
          <span className="mt-s-pc" data-testid="stage-card-metal">{t(METAL_KEY[metal])}</span>
          <span className="mt-s-pc">{within}</span>
        </>
      ) : (
        <>
          <span className="mt-s-dirbox mt-s-dirbox-none"><span className="mt-s-wait">{t('publicTrend.noData')}</span></span>
          <span className="mt-s-df">{' '}</span>
          <span className="mt-s-pc">{' '}</span>
          <span className="mt-s-pc">{' '}</span>
        </>
      )}
      <span className="mt-s-shopbox">
        <span className="mt-s-cap">{t('publicTrend.stage.shopCap')}</span>
        {loading ? (
          <span className="mt-s-skel mt-s-skel-shop" />
        ) : shown.length === 0 ? (
          <span className="mt-s-wait mt-s-noitem">{t('publicTrend.noItems')}</span>
        ) : shown.map(item => (
          <span key={item.name} className="mt-s-it" data-testid="stage-card-item">
            <span className="mt-s-n" title={itemName(item, locale)}>{itemName(item, locale)}</span>
            <StagePrice item={item} t={t} />
          </span>
        ))}
        <span className="mt-s-more" data-testid="stage-more">{!loading && rest > 0 ? t('publicTrend.stage.more', { n: rest }) : ''}</span>
      </span>
      <span className="mt-s-go">{t('publicTrend.stage.open')}</span>
    </button>
  );
}

function StagePrice({ item, t }: { item: TrendItem; t: T }) {
  const unit = `/${item.unit ?? 'kg'}`;
  if (hasSinglePrice(item)) {
    return (
      <span className="mt-s-p">
        {item.mode === 'highest' ? <small className="mt-s-pcap" data-testid="stage-highest">{t('publicTrend.highest')} </small> : null}
        {yen(item.price)}<small>{unit}</small>
      </span>
    );
  }
  if (item.mode === 'range' && item.priceLow !== undefined && item.priceHigh !== undefined) {
    return <span className="mt-s-p">{yen(item.priceLow)}–{yen(item.priceHigh).slice(1)}<small>{unit}</small></span>;
  }
  return <span className="mt-s-p mt-s-ask">{t('publicTrend.ask')}</span>;
}

interface DetailProps extends MetalTrendStageProps {
  period: TrendPeriodId;
  perGroup: Record<TrendGroupId, { slice: TrendSlice; summary: TrendSummary | null }>;
  table: boolean;
  onTable: () => void;
  tools: ReactNode;
  periodSeg: ReactNode;
}

function Detail({ t, locale, data, status, groupId, onGroup, onView, onRetry, period, perGroup, table, onTable, tools, periodSeg }: DetailProps) {
  const groupDef = TREND_GROUPS.find(g => g.id === groupId) ?? TREND_GROUPS[0];
  const group = data.groups.find(g => g.id === groupDef.id);
  const { slice, summary } = perGroup[groupDef.id];
  const words = periodWords(t, period, slice, summary);
  const metalName = t(LINK_KEY[groupDef.id] ?? METAL_KEY[groupDef.metal]);
  const vcls = summary && status !== 'loading' ? DIR_V[summary.dir] : DIR_V.flat;
  const items = group?.products ?? [];
  const waitText = status === 'loading' ? t('publicTrend.loading') : status === 'failed' ? t('publicTrend.failed') : t('publicTrend.noData');
  const ok = summary !== null && status !== 'loading';

  return (
    <>
      <div className="mt-s-top">
        <button type="button" className="mt-s-btn mt-s-back" data-testid="stage-back" onClick={() => onView('all')}>{t('publicTrend.stage.back')}</button>
        <div className="mt-s-tabs" role="group" aria-label={t('publicTrend.groups')}>
          {TREND_GROUPS.map((g, i) => {
            const d = status === 'loading' ? null : perGroup[g.id].summary?.dir ?? null;
            return (
              <button
                key={g.id}
                type="button"
                className={`mt-s-btn mt-s-tab ${d ? DIR_V[d] : ''}`}
                aria-pressed={groupId === g.id}
                aria-keyshortcuts={String(i + 1)}
                data-testid={`stage-tab-${g.id}`}
                onClick={() => onGroup(g.id)}
              >
                {t(GROUP_KEY[g.id])}
                <span className="mt-s-a" role="img" aria-label={d ? t(DIR_KEY[d]) : undefined}>{d ? ARROW[d] : ''}</span>
              </button>
            );
          })}
        </div>
        <span className="mt-s-spacer" />
        {tools}
      </div>

      <div className={`mt-s-left ${vcls}`}>
        <section className="mt-s-head" aria-live="polite" data-testid="stage-verdict">
          <p className="mt-s-l1">{t('publicTrend.verdictLabel', { metal: metalName, period: words.within })}</p>
          <div className="mt-s-l2">
            {status === 'loading' ? (
              <span className="mt-s-skel mt-s-skel-l2" />
            ) : summary ? (
              <>
                <span className="mt-s-pill" data-testid="stage-pill" data-dir={summary.dir}>{ARROW[summary.dir]} {t(DIR_KEY[summary.dir])}</span>
                <span className="mt-s-big" data-testid="stage-big">{signedPercent(summary.pct)}</span>
              </>
            ) : (
              <span className="mt-s-wait">—</span>
            )}
          </div>
          <p className="mt-s-l3">
            {ok && summary ? <>{t('publicTrend.marketColon', { metal: t(METAL_KEY[groupDef.metal]) })}{words.ago} {yen(summary.from)} → <b>{words.end} {yen(summary.to)}</b></> : ' '}
          </p>
        </section>

        <div className="mt-s-prow">
          {periodSeg}
          <button type="button" className="mt-s-btn mt-s-tbl" data-testid="stage-table-toggle" aria-pressed={table} disabled={!ok} onClick={onTable}>
            {table ? t('publicTrend.stage.chart') : t('publicTrend.tableOpen')}
          </button>
        </div>

        <div className="mt-s-chartbox">
          {!ok || !summary ? (
            <div className="mt-s-fail" data-testid="stage-chart-empty">
              <span className="mt-s-wait">{waitText}</span>
              {status === 'failed' ? <button type="button" className="mt-s-retry" onClick={onRetry}>{t('publicTrend.retry')}</button> : null}
            </div>
          ) : table ? (
            <StageTable points={slice.points} t={t} />
          ) : (
            <StageChart
              points={slice.points}
              summary={summary}
              refLabel={`${words.ago} ${yen(summary.from)}`}
              endLabel={`${words.end} ${yen(summary.to)}`}
              ariaLabel={t('publicTrend.chartAria', { metal: metalName, period: words.within, dir: t(DIR_KEY[summary.dir]), diff: signedPercent(summary.pct) })}
            />
          )}
        </div>
      </div>

      <section className="mt-s-right" data-testid="stage-shop">
        <h2 className="mt-s-h3">
          {t('publicTrend.shopTitle')}
          <span className="mt-s-chipcap">{t('publicTrend.stage.chipCap')}</span>
        </h2>
        {/* 種類ごとに別の欄（key）にして、前の種類で送った位置を持ち越さない（12 品目の種類どうしを行き来しても頭から） */}
        <div key={groupDef.id} className="mt-s-rows" data-testid="stage-rows">
          {status === 'loading' ? (
            <span className="mt-s-skel mt-s-skel-rows" />
          ) : items.length === 0 ? (
            <span className="mt-s-wait">{t('publicTrend.noItems')}</span>
          ) : items.map(item => <StageRow key={item.name} item={item} locale={locale} t={t} />)}
        </div>
        <p className="mt-s-note">{t('publicTrend.shopNote')}</p>
        {/* 紙は一列の頁が刷る（同じ品目・期間）。印刷の見た目は metal-trend.css の @media print のまま */}
        <button type="button" className="mt-s-btn mt-s-print" data-testid="stage-print" onClick={() => window.print()}>
          <span aria-hidden="true">🖨</span> {t('publicTrend.print')}
        </button>
      </section>
    </>
  );
}

function StageRow({ item, locale, t }: { item: TrendItem; locale: Locale; t: T }) {
  const single = hasSinglePrice(item);
  const changed = single && item.changeDiff !== undefined && item.changeDate !== undefined;
  const dir = itemChangeDir(item.changeDiff);
  return (
    <div className="mt-s-row" data-testid="stage-row">
      <span className="mt-s-n" title={itemName(item, locale)}>{itemName(item, locale)}</span>
      <span className="mt-s-pp">
        <StagePrice item={item} t={t} />
        {changed && item.changeDate ? (
          <span className={`mt-s-chip ${DIR_V[dir]}`} data-testid="stage-change" data-dir={dir}>
            {ARROW[dir]} {yen(item.changeDiff ?? 0)} ({formatMd(item.changeDate)})
          </span>
        ) : single ? (
          <span className="mt-s-same">{t('publicTrend.same')}</span>
        ) : null}
      </span>
    </div>
  );
}

function StageTable({ points, t }: { points: TrendPoint[]; t: T }) {
  const rows = tablePoints(points);
  const half = Math.ceil(rows.length / 2);
  const cols = [rows.slice(0, half), rows.slice(half)];
  return (
    <div className="mt-s-ttab" data-testid="stage-table">
      {cols.map((col, i) => (
        <table key={i}>
          <thead>
            <tr><th scope="col">{t('publicTrend.date')}</th><th scope="col">{t('publicTrend.price')}</th></tr>
          </thead>
          <tbody>
            {col.map(p => <tr key={p.d}><td>{formatMd(p.d)}</td><td>{yen(p.v)}</td></tr>)}
          </tbody>
        </table>
      ))}
    </div>
  );
}

/**
 * 舞台の図。viewBox は一列の頁と同じ寸法の作り（485×189・余白も同じ）で、2 倍に引き伸ばして描く ——
 * 札の置き場所の計算（refLabelSpot / endLabelBase）をそのまま使え、線も字も 2 倍の太さ・大きさになる。
 */
const STAGE_BOX: ChartBox = { width: 485, height: 189, left: 46, right: 16, top: 24, bottom: 26 };

function StageChart({ points, summary, refLabel, endLabel, ariaLabel }: { points: TrendPoint[]; summary: TrendSummary; refLabel: string; endLabel: string; ariaLabel: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const geo = useMemo(() => chartGeometry(points, STAGE_BOX), [points]);
  useEffect(() => { setHover(null); }, [points]);

  const onPointer = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const el = wrapRef.current;
    if (!geo || !el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const i = nearestIndex(geo.xs, ((e.clientX - rect.left) / rect.width) * STAGE_BOX.width);
    setHover(i >= 0 ? i : null);
  }, [geo]);
  const onLeave = useCallback(() => setHover(null), []);

  if (!geo) return null;
  const { width, height } = STAGE_BOX;
  const last = points.length - 1;
  const xe = geo.xs[last];
  const endY = geo.ys[last];
  const refY = geo.ys[0];
  const plotBottom = height - STAGE_BOX.bottom;
  const refSpot = refLabelSpot(geo.xs, geo.ys, labelWidth(refLabel), 12, plotBottom);
  const refRight = refSpot.side === 'right';
  const endBase = endLabelBase(geo.xs, geo.ys, labelWidth(endLabel, 13, 8), 14, plotBottom);
  const hovered = hover !== null && hover <= last ? points[hover] : null;
  const tipLeft = hover !== null && hovered ? Math.min(88, Math.max(12, (geo.xs[hover] / width) * 100)) : 0;

  return (
    <div ref={wrapRef} className="mt-s-chart" onPointerMove={onPointer} onPointerDown={onPointer} onPointerLeave={onLeave} onPointerCancel={onLeave}>
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 ${width} ${height}`} data-dir={summary.dir} data-testid="stage-chart">
        {geo.ticks.map(tick => (
          <g key={tick.v}>
            <line className="mt-s-g-grid" x1={STAGE_BOX.left} x2={width - STAGE_BOX.right} y1={tick.y} y2={tick.y} />
            <text className="mt-s-g-tick" x={STAGE_BOX.left - 6} y={tick.y + 4} textAnchor="end">{yen(tick.v).slice(1)}</text>
          </g>
        ))}
        <text className="mt-s-g-tick" x={STAGE_BOX.left} y={height - 5} textAnchor="start">{formatMd(points[0].d)}</text>
        <text className="mt-s-g-tick" x={width - STAGE_BOX.right} y={height - 5} textAnchor="end">{formatMd(points[last].d)}</text>
        <path className="mt-s-g-area" d={geo.area} />
        <line className="mt-s-g-ref" x1={STAGE_BOX.left} x2={width - STAGE_BOX.right} y1={refY} y2={refY} />
        <path className="mt-s-g-line" d={geo.line} />
        <text className="mt-s-g-reflbl" x={refRight ? xe - REF_LABEL.endGap : geo.xs[0] + REF_LABEL.startGap} y={refSpot.base} textAnchor={refRight ? 'end' : 'start'}>{refLabel}</text>
        <circle className="mt-s-g-dot" cx={xe} cy={endY} r={6} />
        <text className="mt-s-g-lbl" x={xe - END_LABEL.gap} y={endBase} textAnchor="end">{endLabel}</text>
        {hover !== null && hovered ? (
          <>
            <line className="mt-s-g-cross" x1={geo.xs[hover]} x2={geo.xs[hover]} y1={STAGE_BOX.top} y2={geo.baseY} />
            <circle className="mt-s-g-dot" cx={geo.xs[hover]} cy={geo.ys[hover]} r={5} />
          </>
        ) : null}
      </svg>
      {hovered ? (
        <div className="mt-s-tip" style={{ left: `${tipLeft}%` }} data-testid="stage-tip" data-no-jump="float">
          {formatMd(hovered.d)} <b>{yen(hovered.v)}</b> /kg
        </div>
      ) : null}
    </div>
  );
}
