import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import PageHeader from '../components/PageHeader';
import { counterUxStatsApi } from '../api/counterUxStats';
import { getApiErrorMessage } from '../api/client';
import { tNow } from '../utils/tNow';
import { createEpochGuard } from '../utils/epochGuard';
import { jstToday } from '../utils/transitionalDeduction';
import {
  uxCompareRows,
  uxCompareWindows,
  uxComparableVersions,
  uxControlRows,
  uxDropRows,
  uxDwellRows,
  uxFillDays,
  uxPageName,
  uxPhaseTable,
  uxPreviousRange,
  uxRangePreset,
  uxReleaseMarks,
  uxRestartStepLabel,
  uxRestartTable, uxReviewTable,
  uxSummary,
  uxTrendSegments,
  uxTrendValue,
  uxVersionLabel,
  UX_FEW_SAMPLES,
  UX_METHOD_CHANGED_ON,
  UX_RESTART_STEPS,
  type UxPhaseCell,
  type UxStats,
  type UxTrendMetric,
  type UxVersionSeen,
} from '../utils/counterUxStats';
import FloatingNotice from '../components/ui/FloatingNotice';
import SelectMenu from '../components/ui/SelectMenu';
import Segmented from '../components/ui/Segmented';
import Switch from '../components/ui/Switch';

/**
 * OCR 利用統計（ADMIN・大王 2026-10-18「就好像 google 广告分析一下」・D 草稿 v2 点頭）。
 * 判断は全部 `utils/counterUxStats.ts`。ここは並べるだけ。
 */

const RANGES = [7, 14, 30, 90] as const;
const COMPARE_DAYS = [3, 7, 14] as const;

const seg = 'inline-flex rounded-lg bg-surface-alt p-0.5';
const segBtn = (on: boolean) =>
  `rounded-md px-3 py-1 text-sm max-md:min-h-touch ${on ? 'bg-surface-card font-semibold shadow-sm text-content' : 'text-content-secondary'}`;
const card = 'rounded-2xl border border-line bg-surface-card p-4 min-w-0';

function FewTag({ n }: { n?: number }) {
  return (
    <span title={n != null ? `${n} 件しかないので参考程度` : `${UX_FEW_SAMPLES} 件に届かないので参考程度`}
      className="ml-1 inline-block rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-700 dark:text-amber-300">
      サンプル少
    </span>
  );
}

function Delta({ v, unit, upIsBad, flat }: { v: number | null; unit: string; upIsBad: boolean; flat: number }) {
  if (v == null) return <span className="text-content-secondary">—</span>;
  if (Math.abs(v) < flat) return <span className="text-content-secondary">±0</span>;
  const bad = upIsBad ? v > 0 : v < 0;
  return (
    <span className={`font-semibold ${bad ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
      {v > 0 ? `▲ +${v}` : `▼ ${v}`}{unit}
    </span>
  );
}

function Kpi({ label, value, unit, note }: { label: string; value: string; unit?: string; note: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface-card px-3.5 py-3">
      <div className="text-xs text-content-secondary">{label}</div>
      <div className="text-2xl font-bold tabular-nums text-content">
        {value}{unit && value !== '—' && <small className="ml-0.5 text-sm font-medium text-content-secondary">{unit}</small>}
      </div>
      <div className="text-xs tabular-nums">{note}</div>
    </div>
  );
}

function TrendChart({ labels, values, marks, metric }: {
  labels: string[]; values: Array<number | null>; marks: Map<number, string>; metric: UxTrendMetric;
}) {
  const W = 720, H = 220, L = 40, R = 12, T = 14, B = 30, pw = W - L - R, ph = H - T - B;
  const present = values.filter((v): v is number => v != null);
  const mx = Math.max(1, ...present);
  const step = metric === 'leave' ? (mx > 20 ? 10 : 2) : mx > 200 ? 100 : metric === 'med' ? 20 : mx > 50 ? 25 : 5;
  const top = Math.ceil(mx / step) * step || step;
  const x = (i: number) => L + (labels.length <= 1 ? pw / 2 : (i * pw) / (labels.length - 1));
  const y = (v: number) => T + ph - (v / top) * ph;
  const grid: number[] = [];
  for (let g = 0; g <= top; g += step) grid.push(g);
  const segs = uxTrendSegments(values);
  const last = values.length - 1;
  const every = Math.max(1, Math.ceil(labels.length / 8));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="推移">
      {grid.map(g => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} className="stroke-line" />
          <text x={L - 6} y={y(g) + 4} textAnchor="end" className="fill-content-secondary text-[11px]">{g}</text>
        </g>
      ))}
      {Array.from(marks, ([i, label]) => (
        <g key={`m${i}`}>
          <line x1={x(i)} x2={x(i)} y1={T} y2={T + ph} strokeDasharray="3 3" className="stroke-content-secondary" />
          <text x={x(i) + 4} y={T + 10} className="fill-content-secondary text-[11px]">▲{label}</text>
        </g>
      ))}
      {segs.map(sg => {
        const pts = sg.map(i => `${x(i)},${y(values[i] as number)}`);
        return (
          <g key={sg[0]}>
            {sg.length > 1 && (
              <path d={`M${x(sg[0])} ${T + ph} L${pts.join(' L')} L${x(sg[sg.length - 1])} ${T + ph} Z`}
                className="fill-blue-600/10 dark:fill-blue-400/15" />
            )}
            <polyline points={pts.join(' ')} fill="none" strokeWidth={2.5} strokeLinejoin="round"
              className="stroke-blue-600 dark:stroke-blue-400" />
          </g>
        );
      })}
      {values.map((v, i) => v != null && (
        <circle key={`c${i}`} cx={x(i)} cy={y(v)} r={i === last ? 5 : 3}
          className="fill-blue-600 stroke-surface-card dark:fill-blue-400" strokeWidth={1.5} />
      ))}
      {values[last] != null && (
        <text x={x(last) - 6} y={y(values[last] as number) - 10} textAnchor="end"
          className="fill-content text-[13px] font-bold">{values[last]}</text>
      )}
      {/* 最後の日付は右端で切れないように右寄せ・すぐ手前の目盛りは重なるので出さない */}
      {labels.map((d, i) => (i === last || (i % every === 0 && last - i >= every)) && (
        <text key={`l${i}`} x={i === last && last > 0 ? W : x(i)} y={H - 8} textAnchor={i === last && last > 0 ? 'end' : 'middle'} className="fill-content-secondary text-[11px]">{d}</text>
      ))}
    </svg>
  );
}

function PhaseCell({ c }: { c: UxPhaseCell | null }) {
  if (!c) return <span className="text-content-secondary">—</span>;
  return <><b>{fmtSec(c.medianMs)}</b><small className="text-content-secondary"> / {fmtSec(c.p90Ms)} 秒</small></>;
}

const mmdd = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
const fmtSec = (ms: number) => `${Math.round(ms / 1000)}`;

export default function CounterUxStatsPage() {
  const today = jstToday();
  const [days, setDays] = useState<number>(14);
  const [unit, setUnit] = useState<'day' | 'week'>('day');
  const [includeTest, setIncludeTest] = useState(false);
  const [sortSlow, setSortSlow] = useState(false);
  const [ctlPage, setCtlPage] = useState('');
  const [metric, setMetric] = useState<UxTrendMetric>('done');
  const [cur, setCur] = useState<UxStats | null>(null);
  const [prev, setPrev] = useState<UxStats | null>(null);
  const [versions, setVersions] = useState<UxVersionSeen[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [verIdx, setVerIdx] = useState(0);
  const [cmpDays, setCmpDays] = useState<number>(7);
  const [cmp, setCmp] = useState<{ before: UxStats; after: UxStats } | null>(null);
  const mainGuard = useRef(createEpochGuard());
  const cmpGuard = useRef(createEpochGuard());

  const range = useMemo(() => uxRangePreset(days, today), [days, today]);

  useEffect(() => {
    const ep = mainGuard.current.next();
    setLoading(true);
    setError(null);
    const p = uxPreviousRange(range.from, range.to);
    Promise.all([
      counterUxStatsApi.stats(range.from, range.to, includeTest),
      counterUxStatsApi.stats(p.from, p.to, includeTest).catch(() => null),
      counterUxStatsApi.versions().catch(() => null),
    ]).then(([c, pr, v]) => {
      if (!mainGuard.current.isCurrent(ep)) return;
      setCur(c.data);
      setPrev(pr?.data ?? null);
      if (v) setVersions(v.data);
    }).catch(err => {
      if (mainGuard.current.isCurrent(ep)) setError(getApiErrorMessage(err, tNow('counterUxStats.loadFailed')));
    }).finally(() => {
      if (mainGuard.current.isCurrent(ep)) setLoading(false);
    });
  }, [range.from, range.to, includeTest]);

  const comparable = useMemo(() => uxComparableVersions(versions), [versions]);
  const ver = comparable[verIdx] ?? null;

  useEffect(() => {
    if (!ver) { setCmp(null); return; }
    const ep = cmpGuard.current.next();
    const w = uxCompareWindows(ver.firstSeen, cmpDays);
    Promise.all([
      counterUxStatsApi.stats(w.before.from, w.before.to, includeTest),
      counterUxStatsApi.stats(w.after.from, w.after.to, includeTest),
    ]).then(([b, a]) => {
      if (cmpGuard.current.isCurrent(ep)) setCmp({ before: b.data, after: a.data });
    }).catch(() => {
      if (cmpGuard.current.isCurrent(ep)) setCmp(null);
    });
  }, [ver, cmpDays, includeTest]);

  const total = cur?.total?.sessions ?? 0;
  const summary = useMemo(() => (cur ? uxSummary(cur, prev) : null), [cur, prev]);
  const dwell = useMemo(() => uxDwellRows(cur?.pages ?? [], sortSlow ? 'slow' : 'flow', cur?.phases), [cur, sortSlow]);
  const drops = useMemo(() => uxDropRows(cur?.pages ?? []), [cur]);
  const restart = useMemo(() => uxRestartTable(cur?.restarts), [cur]);
  const review = useMemo(() => uxReviewTable(cur?.reviewDaily), [cur]);
  const dropSplit = drops.some(d => d.split);
  const dropMax = Math.max(5, ...drops.map(d => d.ratePct + d.staffPct));
  const phaseTable = useMemo(() => uxPhaseTable(cur?.phases), [cur]);
  const ctlPages = useMemo(() => Array.from(new Set((cur?.controls ?? []).map(c => c.page))), [cur]);
  const ctlRows = useMemo(() => uxControlRows(cur?.controls ?? [], ctlPage, total), [cur, ctlPage, total]);
  const trend = useMemo(() => {
    if (!cur) return { labels: [], values: [], marks: new Map<number, string>() };
    if (unit === 'week') {
      return {
        labels: cur.weekly.map(w => `${mmdd(String(w.bucket))}週`),
        values: cur.weekly.map(w => uxTrendValue(w, metric)),
        marks: new Map<number, string>(),
      };
    }
    const filled = uxFillDays(range.from, range.to, cur.daily);
    const idx = new Map(filled.map((d, i) => [d.date, i]));
    const marks = new Map<number, string>();
    for (const m of uxReleaseMarks(versions, range.from, range.to)) {
      const i = idx.get(m.date);
      if (i != null) marks.set(i, m.label.replace(/（.*$/, ''));
    }
    return { labels: filled.map(d => mmdd(d.date)), values: filled.map(d => uxTrendValue(d.point, metric)), marks };
  }, [cur, unit, metric, range.from, range.to, versions]);
  const cmpRows = useMemo(() => (cmp ? uxCompareRows(cmp.before, cmp.after) : []), [cmp]);

  const empty = !loading && !error && cur != null && total === 0 && cur.pages.length === 0;
  const metricName: Record<UxTrendMetric, string> = {
    done: '完了数（件）', med: '完了までの時間・中央値（秒）', leave: '離脱率（%）',
  };

  return (
    <div className="system-page" data-system-page="CounterUxStatsPage">
      <PageHeader
        title="OCR 利用統計"
        subtitle="お客様端末（受付）の操作記録から自動集計・管理者のみ"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented ariaLabel="期間（直近）" testId="ux-range" value={days} onChange={setDays}
              options={RANGES.map(n => ({ value: n, label: `${n} 日` }))} />
            <div className={seg} role="group" aria-label="集計単位">
              <button type="button" aria-pressed={unit === 'day'} className={segBtn(unit === 'day')} onClick={() => setUnit('day')}>日別</button>
              <button type="button" aria-pressed={unit === 'week'} className={segBtn(unit === 'week')} onClick={() => setUnit('week')}>週別</button>
            </div>
            <label htmlFor="ux-include-test" className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-card px-2.5 py-1.5 text-sm text-content max-md:min-h-touch">
              <Switch id="ux-include-test" checked={includeTest} onChange={setIncludeTest} ariaLabel="テスト受付を含む" testId="ux-include-test" />
              テスト受付を含む
            </label>
          </div>
        }
      />
      <div className="mx-auto max-w-[1180px] space-y-4 px-4 pb-6 md:px-6" data-testid="ux-stats-body">
        <FloatingNotice>{error && (
          <div data-no-jump="float" role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}</FloatingNotice>

        <section aria-label="要約" className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
          <Kpi label="完了した受付" value={summary && !empty ? summary.completed.toLocaleString() : '—'} unit="件"
            note={summary && !empty && summary.prevCompleted != null
              ? <span className="text-content-secondary">前の {days} 日 {summary.prevCompleted.toLocaleString()} 件{summary.completedDeltaPct != null && ` ${summary.completedDeltaPct >= 0 ? '+' : ''}${summary.completedDeltaPct}%`}</span>
              : <span className="text-content-secondary">記録待ち</span>} />
          <Kpi label="完了までの時間（中央値）" value={summary?.medianSec != null ? String(Math.round(summary.medianSec)) : '—'} unit="秒"
            note={summary?.medianSec != null
              ? <><Delta v={summary.medianDeltaSec} unit=" 秒" upIsBad flat={1} />{summary.prevMedianSec != null && <span className="text-content-secondary">（前 {Math.round(summary.prevMedianSec)} 秒）</span>}</>
              : <span className="text-content-secondary">記録待ち</span>} />
          <Kpi label="途中で終わった割合" value={summary?.dropPct != null ? String(summary.dropPct) : '—'} unit="%"
            note={summary?.dropPct != null
              ? <><Delta v={summary.dropDeltaPt} unit=" pt" upIsBad flat={0.2} />{summary.prevDropPct != null && <span className="text-content-secondary">（前 {summary.prevDropPct}%）</span>}
                {summary.resent != null && <div className="text-content-secondary">別に 係員の送り直し {summary.resent}・取消 {summary.staffCancelled}</div>}</>
              : <span className="text-content-secondary">記録待ち</span>} />
          <Kpi label="係員呼び出し・証明書なし" value={summary && !empty ? String(summary.calls) : '—'} unit="回"
            note={summary && !empty
              ? <span className="text-content-secondary">呼び出し {summary.staffCalls}・証明書なし {summary.noId}</span>
              : <span className="text-content-secondary">記録待ち</span>} />
        </section>

        {loading && !cur && <div className="py-10 text-center text-sm text-content-secondary">読み込み中…</div>}

        {empty && (
          <section className={card}>
            <div className="grid place-items-center gap-1.5 rounded-xl border border-dashed border-line px-3 py-7 text-center text-sm text-content-secondary" data-testid="ux-stats-empty">
              <div className="grid h-10 w-10 place-items-center rounded-full bg-blue-600/10 font-bold text-blue-600 dark:text-blue-400">0</div>
              <b className="text-content">まだ記録がありません</b>
              <div>お客様端末で受付が 1 件終わると、ここに出始めます。</div>
              <div>画面ごとの比較は、各画面 {UX_FEW_SAMPLES} 件くらい貯まると読めるようになります（目安 2〜3 営業日）。</div>
              <div className="text-xs">テスト受付は「テスト受付を含む」を入れたときだけ数えます。</div>
            </div>
          </section>
        )}

        {cur && !empty && (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <section className={card} aria-labelledby="ux-h1">
                <h2 id="ux-h1" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400">1</span>ページ別の滞在時間
                </h2>
                <p className="mb-3 mt-0.5 text-xs text-content-secondary">お客様が各画面にいた時間。濃い青＝中央値、薄い青＝10 人中 9 人が収まる時間（P90）。
                  {phaseTable && <> 「確認後の待ち」は、お客様が明細を確認してから係員が「印刷成功」を押すまで（閉じるまでの 30 秒は入れません）。</>}</p>
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-3 text-xs text-content-secondary">
                    <span><i className="mr-1 inline-block h-2 w-3 rounded-sm bg-blue-600 align-middle" />中央値</span>
                    <span><i className="mr-1 inline-block h-2 w-3 rounded-sm bg-blue-300 align-middle" />P90</span>
                  </div>
                  <div className={seg} role="group" aria-label="並び順">
                    <button type="button" aria-pressed={!sortSlow} className={segBtn(!sortSlow)} onClick={() => setSortSlow(false)}>画面の順</button>
                    <button type="button" aria-pressed={sortSlow} className={segBtn(sortSlow)} onClick={() => setSortSlow(true)}>遅い順</button>
                  </div>
                </div>
                <div className="grid gap-1">
                  {dwell.length === 0 && <p className="text-sm text-content-secondary">この期間の記録はまだありません</p>}
                  {dwell.map(r => (
                    <div key={r.page} title={`${[r.code, r.label].filter(Boolean).join(' ')} ${r.samples} 件`}
                      className="grid min-h-[28px] grid-cols-[96px_minmax(0,1fr)_84px] items-center gap-2 text-xs md:grid-cols-[150px_minmax(0,1fr)_96px] md:text-[13px]">
                      <div className={`truncate ${r.worst ? 'font-bold' : ''} text-content`}>
                        {r.code && <span className="mr-1 text-[11px] text-content-secondary max-md:hidden">{r.code}</span>}{r.label}
                      </div>
                      <div className={`relative h-3.5 rounded bg-surface-alt ${r.few ? 'opacity-45' : ''}`}>
                        <div className="absolute inset-y-0 left-0 rounded bg-blue-300/60 dark:bg-blue-800/70" style={{ width: `${r.p90Pct}%` }} />
                        <div className="absolute inset-y-0 left-0 rounded bg-blue-600 dark:bg-blue-400" style={{ width: `${r.medPct}%` }} />
                      </div>
                      <div className="whitespace-nowrap text-right tabular-nums text-content">
                        <b>{fmtSec(r.medianMs)}</b><small className="text-content-secondary"> / {fmtSec(r.p90Ms)} 秒</small>
                        {r.few && <div><FewTag n={r.samples} /></div>}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className={card} aria-labelledby="ux-h2">
                <h2 id="ux-h2" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400">2</span>ページ別の離脱
                </h2>
                <p className="mb-3 mt-0.5 text-xs text-content-secondary">その画面に入った受付のうち、{dropSplit
                  ? 'お客様の側（時間切れ・「私ではありません」）で終わった割合。係員の送り直し・取消は灰色で、割合には入れません。行を押すと内訳。'
                  : 'そこで完了せずに終わった割合。行を押すと内訳。'}</p>
                <div className="mb-2.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-content-secondary">
                  <span><i className="mr-1 inline-block h-2 w-3 rounded-sm bg-red-600 align-middle" />時間切れ</span>
                  <span><i className="mr-1 inline-block h-2 w-3 rounded-sm bg-amber-500 align-middle" />{dropSplit ? '「私ではありません」' : '係員が取消'}</span>
                  {dropSplit && <span><i className="mr-1 inline-block h-2 w-3 rounded-sm bg-gray-400 align-middle dark:bg-gray-500" />係員の送り直し・取消</span>}
                </div>
                {drops.length === 0 && <p className="text-sm text-content-secondary">この期間の記録はまだありません</p>}
                {drops.map(r => (
                  <details key={r.page} className="group border-b border-line last:border-b-0">
                    <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <div className="grid min-h-[28px] grid-cols-[96px_minmax(0,1fr)_84px] items-center gap-2 text-xs max-md:min-h-touch md:grid-cols-[150px_minmax(0,1fr)_96px] md:text-[13px]">
                        <div className="truncate text-content">
                          <span className="mr-1 inline-block w-3 text-content-secondary transition-transform group-open:rotate-90">›</span>
                          {r.code && <span className="mr-1 text-[11px] text-content-secondary max-md:hidden">{r.code}</span>}{r.label}
                        </div>
                        <div className={`relative h-3.5 rounded bg-surface-alt ${r.few ? 'opacity-45' : ''}`}>
                          <div className="absolute inset-y-0 left-0 rounded-l bg-red-600" style={{ width: `${(r.timeoutPct / dropMax) * 100}%` }} />
                          <div className="absolute inset-y-0 bg-amber-500" style={{ left: `${(r.timeoutPct / dropMax) * 100}%`, width: `${((r.split ? r.notMePct : r.cancelPct) / dropMax) * 100}%` }} />
                          {r.split && (
                            <div className="absolute inset-y-0 bg-gray-400 dark:bg-gray-500"
                              style={{ left: `${((r.timeoutPct + r.notMePct) / dropMax) * 100}%`, width: `${(r.staffPct / dropMax) * 100}%` }} />
                          )}
                        </div>
                        <div className="text-right tabular-nums text-content">
                          <b>{r.ratePct.toFixed(1)}%</b>{r.few && <div><FewTag n={r.sessions} /></div>}
                        </div>
                      </div>
                    </summary>
                    <div className="grid grid-cols-3 gap-2 pb-2.5 pl-3 pt-1.5 text-xs tabular-nums text-content-secondary">
                      <div className="rounded-lg bg-surface-alt px-2 py-1.5">入った受付<b className="block text-[15px] text-content">{r.sessions.toLocaleString()}</b></div>
                      <div className="rounded-lg bg-surface-alt px-2 py-1.5">時間切れ<b className="block text-[15px] text-content">{r.timeouts} 件</b></div>
                      {r.split ? (
                        <>
                          <div className="rounded-lg bg-surface-alt px-2 py-1.5">私ではありません<b className="block text-[15px] text-content">{r.notMe} 件</b></div>
                          <div className="rounded-lg bg-surface-alt px-2 py-1.5">係員の送り直し<b className="block text-[15px] text-content">{r.resends} 件</b></div>
                          <div className="rounded-lg bg-surface-alt px-2 py-1.5">係員の取消<b className="block text-[15px] text-content">{r.staffCancels} 件</b></div>
                        </>
                      ) : (
                        <div className="rounded-lg bg-surface-alt px-2 py-1.5">係員が取消<b className="block text-[15px] text-content">{r.cancels} 件</b></div>
                      )}
                    </div>
                  </details>
                ))}
              </section>
            </div>

            {phaseTable && (
              <section className={card} aria-labelledby="ux-h3" data-testid="ux-phases">
                <h2 id="ux-h3" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400">3</span>初めての方と来たことのある方
                </h2>
                <p className="mb-3 mt-0.5 text-xs text-content-secondary">明細を確認した受付だけ。太字＝中央値、小さい字＝10 人中 9 人が収まる時間。「来たことがある」＝この受付より前に伝票か受付がある顧客（会社は会社ごと）。顧客が付かなかった受付は「初めて」に入ります。</p>
                <div className="-mx-1 overflow-x-auto">
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr className="text-[11px] text-content-secondary">
                        <th className="border-b border-line px-2 py-1.5 text-left font-semibold">時間</th>
                        <th className="border-b border-line px-2 py-1.5 text-right font-semibold">初めて {phaseTable.first.toLocaleString()} 件{phaseTable.firstFew && <FewTag n={phaseTable.first} />}</th>
                        <th className="border-b border-line px-2 py-1.5 text-right font-semibold">来たことがある {phaseTable.back.toLocaleString()} 件{phaseTable.backFew && <FewTag n={phaseTable.back} />}</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums text-content">
                      {phaseTable.rows.map(r => (
                        <tr key={r.key}>
                          <td className="border-b border-line px-2 py-1.5">{r.label}</td>
                          <td className="whitespace-nowrap border-b border-line px-2 py-1.5 text-right"><PhaseCell c={r.first} /></td>
                          <td className="whitespace-nowrap border-b border-line px-2 py-1.5 text-right"><PhaseCell c={r.back} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section className={card} aria-labelledby="ux-h4">
              <h2 id="ux-h4" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                <span className="text-sm font-bold text-blue-600 dark:text-blue-400">4</span>ボタン・入力欄ランキング
              </h2>
              <p className="mb-3 mt-0.5 text-xs text-content-secondary">押された回数・お客様が直した回数・入力不足で止められた回数。止められた回数が多い欄は赤。</p>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <SelectMenu ariaLabel="ページで絞り込み" testId="ux-ctl-page" value={ctlPage} onChange={setCtlPage}
                  options={[{ value: '', label: 'すべての画面' }, ...ctlPages.map(p => ({ value: p, label: uxPageName(p) }))]} />
                <span className="text-xs text-content-secondary">{ctlRows.length} 項目・受付 {total.toLocaleString()} 件中</span>
              </div>
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="text-[11px] text-content-secondary">
                      <th className="border-b border-line px-2 py-1.5 text-left font-semibold">ボタン・入力欄</th>
                      <th className="border-b border-line px-2 py-1.5 text-left font-semibold">画面</th>
                      <th className="border-b border-line px-2 py-1.5 text-right font-semibold">押した</th>
                      <th className="border-b border-line px-2 py-1.5 text-right font-semibold">直した</th>
                      <th className="border-b border-line px-2 py-1.5 text-right font-semibold">止められた</th>
                      <th className="border-b border-line px-2 py-1.5 text-right font-semibold">受付あたり</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums text-content">
                    {ctlRows.length === 0 && (
                      <tr><td colSpan={6} className="px-2 py-2 text-xs text-content-secondary">この画面の記録はまだありません</td></tr>
                    )}
                    {ctlRows.map(r => (
                      <tr key={`${r.page}/${r.control}`}>
                        <td className="whitespace-nowrap border-b border-line px-2 py-1.5">
                          {r.label}{r.label !== r.control && <span className="ml-1.5 text-[11px] text-content-secondary">{r.control}</span>}
                        </td>
                        <td className="whitespace-nowrap border-b border-line px-2 py-1.5 text-xs text-content-secondary">{uxPageName(r.page)}</td>
                        <td className="border-b border-line px-2 py-1.5 text-right">{r.taps || '—'}</td>
                        <td className="border-b border-line px-2 py-1.5 text-right">{r.edits || '—'}</td>
                        <td className="border-b border-line px-2 py-1.5 text-right">
                          {r.blocks ? (r.hot ? <span className="rounded bg-red-500/10 px-1.5 py-px font-bold text-red-600 dark:text-red-400">{r.blocks}</span> : r.blocks) : '—'}
                        </td>
                        <td className="border-b border-line px-2 py-1.5 text-right">{r.perSession != null ? r.perSession.toFixed(2) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className={card} aria-labelledby="ux-h5">
              <h2 id="ux-h5" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                <span className="text-sm font-bold text-blue-600 dark:text-blue-400">5</span>推移
              </h2>
              <p className="mb-3 mt-0.5 text-xs text-content-secondary">
                {metricName[metric]}。{unit === 'day' ? '日別（記録の無い日＝定休日などは 0 ではなく空白）。' : '週別（月曜から）。'}
              </p>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className={seg} role="group" aria-label="指標">
                  <button type="button" aria-pressed={metric === 'done'} className={segBtn(metric === 'done')} onClick={() => setMetric('done')}>完了数</button>
                  <button type="button" aria-pressed={metric === 'med'} className={segBtn(metric === 'med')} onClick={() => setMetric('med')}>完了までの時間</button>
                  <button type="button" aria-pressed={metric === 'leave'} className={segBtn(metric === 'leave')} onClick={() => setMetric('leave')}>離脱率</button>
                </div>
                {unit === 'day' && <span className="text-xs text-content-secondary">▲ 縦線＝本番更新日</span>}
              </div>
              <TrendChart labels={trend.labels} values={trend.values} marks={trend.marks} metric={metric} />
            </section>

            <section className={card} aria-labelledby="ux-h6">
              <h2 id="ux-h6" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                <span className="text-sm font-bold text-blue-600 dark:text-blue-400">6</span>更新の前後比較
              </h2>
              <p className="mb-3 mt-0.5 text-xs text-content-secondary">選んだ更新の前 N 日と後 N 日を比べる。遅くなった・離脱が増えたところは赤。</p>
              {comparable.length === 0 ? (
                <p className="text-sm text-content-secondary">比べられる更新がまだありません（本番の版が記録されると選べます）。</p>
              ) : (
                <>
                  <div className="mb-2.5 flex flex-wrap items-center gap-2 text-[13px] text-content">
                    <label htmlFor="ux-ver">更新</label>
                    <SelectMenu id="ux-ver" ariaLabel="更新" testId="ux-ver" value={verIdx} onChange={setVerIdx}
                      options={comparable.map((v, i) => ({ value: i, label: uxVersionLabel(v.appVersion) }))} />
                    <span>前後</span>
                    <Segmented ariaLabel="前後の日数" testId="ux-n" value={cmpDays} onChange={setCmpDays}
                      options={COMPARE_DAYS.map(n => ({ value: n, label: `${n} 日` }))} />
                    {cmp && (
                      <span className="text-xs text-content-secondary">
                        前 {cmpDays} 日 {(cmp.before.total?.sessions ?? 0).toLocaleString()} 件・後 {cmpDays} 日 {(cmp.after.total?.sessions ?? 0).toLocaleString()} 件
                      </span>
                    )}
                  </div>
                  <div className="-mx-1 overflow-x-auto">
                    <table className="w-full border-collapse text-[13px]">
                      <thead>
                        <tr className="text-[11px] text-content-secondary">
                          {['画面', '滞在 前', '後', '差', '離脱 前', '後', '差'].map((h, i) => (
                            <th key={i} className={`border-b border-line px-2 py-1.5 font-semibold ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="tabular-nums text-content">
                        {cmpRows.length === 0 && (
                          <tr><td colSpan={7} className="px-2 py-2 text-xs text-content-secondary">この前後の記録はまだありません</td></tr>
                        )}
                        {cmpRows.map(r => (
                          <tr key={r.page}>
                            <td className={`whitespace-nowrap border-b border-line px-2 py-1.5 ${r.bad ? 'shadow-[inset_3px_0_0_theme(colors.red.600)]' : ''}`}>
                              {uxPageName(r.page)}{r.few && <FewTag />}
                            </td>
                            <td className="border-b border-line px-2 py-1.5 text-right">{r.beforeSec != null ? `${Math.round(r.beforeSec)} 秒` : '—'}</td>
                            <td className="border-b border-line px-2 py-1.5 text-right">{r.afterSec != null ? `${Math.round(r.afterSec)} 秒` : '—'}</td>
                            <td className="border-b border-line px-2 py-1.5 text-right">
                              {r.few ? <span className="text-[11px] text-content-secondary">参考</span> : <Delta v={r.deltaSec} unit=" 秒" upIsBad flat={1} />}
                            </td>
                            <td className="border-b border-line px-2 py-1.5 text-right">{r.beforeDropPct != null ? `${r.beforeDropPct}%` : '—'}</td>
                            <td className="border-b border-line px-2 py-1.5 text-right">{r.afterDropPct != null ? `${r.afterDropPct}%` : '—'}</td>
                            <td className="border-b border-line px-2 py-1.5 text-right">
                              {r.few ? <span className="text-[11px] text-content-secondary">参考</span> : <Delta v={r.deltaPt} unit=" pt" upIsBad flat={0.2} />}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>

            <section className={card} aria-labelledby="ux-h7" data-testid="ux-restart">
              <h2 id="ux-h7" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                <span className="text-sm font-bold text-blue-600 dark:text-blue-400">7</span>なぜやり直したか
              </h2>
              <p className="mb-3 mt-0.5 text-xs text-content-secondary">
                完了しなかった受付を「どこで止めたか」と「どの画面で止まったか」で数える。店員が押した釦から自動で記録（理由の入力はなし）。
              </p>
              {restart.total === 0 ? (
                <p className="text-sm text-content-secondary">この期間にやり直した受付はありません。</p>
              ) : (
                <>
                  <p className="mb-2.5 text-xs text-content-secondary">
                    {restart.total.toLocaleString()} 件中、止めた所がわかったのは {restart.knownPct}%（「不明」は記録を始める前の取消）
                  </p>
                  <div className="-mx-1 overflow-x-auto">
                    <table className="w-full border-collapse text-[13px]">
                      <thead>
                        <tr className="text-[11px] text-content-secondary">
                          <th className="border-b border-line px-2 py-1.5 text-left font-semibold">止めた所</th>
                          {[...UX_RESTART_STEPS, 'OTHER'].map(st => (
                            <th key={st} className="border-b border-line px-2 py-1.5 text-right font-semibold">{uxRestartStepLabel(st)}</th>
                          ))}
                          <th className="border-b border-line px-2 py-1.5 text-right font-semibold">計</th>
                        </tr>
                      </thead>
                      <tbody className="tabular-nums text-content">
                        {restart.rows.map(r => (
                          <tr key={r.source}>
                            <td className="whitespace-nowrap border-b border-line px-2 py-1.5">{r.label}</td>
                            {r.byStep.map((n, i) => (
                              <td key={i} className="border-b border-line px-2 py-1.5 text-right">{n || '—'}</td>
                            ))}
                            <td className="border-b border-line px-2 py-1.5 text-right font-semibold">{r.total}</td>
                          </tr>
                        ))}
                        <tr className="text-content-secondary">
                          <td className="px-2 py-1.5 text-xs">計</td>
                          {restart.stepTotals.map((n, i) => (
                            <td key={i} className="px-2 py-1.5 text-right">{n || '—'}</td>
                          ))}
                          <td className="px-2 py-1.5 text-right font-semibold">{restart.total}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>

            <section className={card} aria-labelledby="ux-h8" data-testid="ux-review">
              <h2 id="ux-h8" className="flex flex-wrap items-baseline gap-2 text-base font-semibold text-content">
                <span className="text-sm font-bold text-blue-600 dark:text-blue-400">8</span>Google 口コミのお願い
              </h2>
              <p className="mb-3 mt-0.5 text-xs text-content-secondary">
                iPad がお願いを見せた回数（週の転化率の分母）。口コミが何件増えたかは Google のビジネス プロフィールで見て、この「見せた」で割ります。
              </p>
              {review.rows.length === 0 ? (
                <p className="text-sm text-content-secondary">この期間はまだ見せていません（会社設定のリンクが空の間は出ません）。</p>
              ) : (
                <div className="-mx-1 overflow-x-auto">
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr className="text-[11px] text-content-secondary">
                        <th className="border-b border-line px-2 py-1.5 text-left font-semibold">日</th>
                        <th className="border-b border-line px-2 py-1.5 text-right font-semibold">大きい画面</th>
                        <th className="border-b border-line px-2 py-1.5 text-right font-semibold">角の小さい QR</th>
                        <th className="border-b border-line px-2 py-1.5 text-right font-semibold">見せた 計</th>
                        <th className="border-b border-line px-2 py-1.5 text-right font-semibold">小さい QR を押した</th>
                        <th className="border-b border-line px-2 py-1.5 text-right font-semibold">大きい QR を閉じた</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums text-content">
                      {review.rows.map(r => (
                        <tr key={r.day}>
                          <td className="whitespace-nowrap border-b border-line px-2 py-1.5">{r.day}</td>
                          <td className="border-b border-line px-2 py-1.5 text-right">{r.fullShown || '—'}</td>
                          <td className="border-b border-line px-2 py-1.5 text-right">{r.smallShown || '—'}</td>
                          <td className="border-b border-line px-2 py-1.5 text-right font-semibold">{r.shown || '—'}</td>
                          <td className="border-b border-line px-2 py-1.5 text-right">{r.smallTaps || '—'}</td>
                          <td className="border-b border-line px-2 py-1.5 text-right">{r.bigClosed || '—'}</td>
                        </tr>
                      ))}
                      <tr className="text-content-secondary">
                        <td className="px-2 py-1.5 text-xs">計</td>
                        <td className="px-2 py-1.5 text-right">{review.total.fullShown}</td>
                        <td className="px-2 py-1.5 text-right">{review.total.smallShown}</td>
                        <td className="px-2 py-1.5 text-right font-semibold">{review.total.shown}</td>
                        <td className="px-2 py-1.5 text-right">{review.total.smallTaps}</td>
                        <td className="px-2 py-1.5 text-right">{review.total.bigClosed}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        <p className="text-xs text-content-secondary">
          集計は開くたびにその場で数え直します（締めの時刻はありません）。氏名・住所・電話・証明書の内容は記録していません。受付番号は内部の番号だけ。
        </p>
        {phaseTable && (
          <p className="text-xs text-content-secondary" data-testid="ux-method-note" data-no-jump="tail">
            {UX_METHOD_CHANGED_ON.replace(/-/g, '/')} に数え方を変えました（明細の時間を 2 つに分け、係員の送り直し・取消を離脱から外しました）。古い期間も新しい数え方で出し直すので、それより前に控えた数字とは合いません。
          </p>
        )}
      </div>
    </div>
  );
}
