import { useCallback, useEffect, useRef, useState } from 'react';
import { honninBulkApi, bulkErrorMessage } from '../../api/honninBulk';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { usePageShortcuts } from '../../hooks/usePageShortcuts';
import { downloadBlob } from '../../utils/downloadBlob';
import { createEpochGuard } from '../../utils/epochGuard';
import {
  bulkQuickRange, dayLabel, excludedParts, fallbackFileName, fileDays, historyFilesTone, historyScope, historyTime,
  isFreshRun, mainButton, mainTargets, mimeOf, newBatchId, parseCount, parseSkipped, previous, progress, progressPercent,
  rangeProblem, rowAction, rowStatus,
  type BulkDay, type BulkFormat, type BulkHistoryRow, type BulkPlan, type PlanState, type RowStates, type RowStatus,
} from '../../utils/honninBulk';
import { HONNIN_BULK_SHORTCUTS } from '../../utils/honninBulkShortcuts';
import PageShortcutDialog from '../PageShortcutDialog';
import { DateField } from '../ui';

/**
 * 法定台帳 →「本人確認書をまとめて落とす」（大王 2026-11-18 問答卡・D 稿 N82XUTBLjpxxB569FLz9KW）。<b>ADMIN のみ</b>
 * （この頁そのものが管理者だけ・後端の口も `@RequireRole("ADMIN")`）。
 *
 * <p>期間を選ぶ → 日ごとの一覧（1 日 1 ファイル）→「まとめて落とす」で上から順に 1 本ずつ落とす。
 * 判断は全部 `utils/honninBulk.ts`。ここは並べるだけ。</p>
 *
 * <p>🔴 裁定 111: 件数・一覧・進み具合・理由・前回・記録は<b>最初から高さを取ってある枠</b>の中で差し替える。
 * 読み込みや状態の出入りで、この段の下（要補完・保管の一覧）を 1px も動かさない。</p>
 *
 * <p>「中断」は<b>いま作っている 1 本が済んでから</b>止まる —— 途中で切ると、後端には「落とした」の監査が残ったのに
 * 手元にファイルが無い、になる。</p>
 */
export default function HonninBulkSection() {
  const { t } = useI18n();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [format, setFormat] = useState<BulkFormat>('PDF');
  const [plan, setPlan] = useState<PlanState>(undefined);
  const [rows, setRows] = useState<RowStates>({});
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [durations, setDurations] = useState<number[]>([]);
  /** undefined = 読んでいる最中 ／ null = 読めなかった */
  const [history, setHistory] = useState<BulkHistoryRow[] | null | undefined>(undefined);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const runningRef = useRef(false);
  const stopRef = useRef(false);
  const batchRef = useRef<string | null>(null);
  const aliveRef = useRef(true);
  const [planGuard] = useState(() => createEpochGuard());

  const problem = rangeProblem(from, to);

  const loadHistory = useCallback(() => {
    honninBulkApi.history()
      .then(res => { if (aliveRef.current) setHistory(Array.isArray(res.data) ? res.data : []); })
      .catch(() => { if (aliveRef.current) setHistory(null); });
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    loadHistory();
    // 画面を離れたら、いまの 1 本で止める（見ていない所で落とし続けない）
    return () => { aliveRef.current = false; stopRef.current = true; };
  }, [loadHistory]);

  const loadPlan = useCallback((f: string, tt: string) => {
    const mine = planGuard.next();
    setRows({});
    setDurations([]);
    batchRef.current = null;
    if (rangeProblem(f, tt)) { setPlan(undefined); return; }
    setPlan('loading');
    honninBulkApi.plan(f, tt)
      .then(res => { if (planGuard.isCurrent(mine)) setPlan(res.data); })
      .catch(() => { if (planGuard.isCurrent(mine)) setPlan('failed'); });
  }, [planGuard]);

  const setRange = (f: string, tt: string) => {
    if (runningRef.current) return;
    setFrom(f);
    setTo(tt);
    loadPlan(f, tt);
  };

  const chooseFormat = (next: BulkFormat) => {
    if (runningRef.current || next === format) return;
    setFormat(next);
    // 形式を変えたら別の回（同じ日の PDF と ZIP を 1 行の記録に混ぜない）
    setRows({});
    setDurations([]);
    batchRef.current = null;
  };

  const runDays = async (p: BulkPlan, dates: string[], fresh: boolean) => {
    if (runningRef.current || dates.length === 0) return;
    runningRef.current = true;
    stopRef.current = false;
    setRunning(true);
    setStopping(false);
    if (fresh) {
      batchRef.current = null;
      setRows({});
    }
    const batchId = batchRef.current ?? (batchRef.current = newBatchId());
    const files = fileDays(p).length;
    const planned = new Map(p.days.map(d => [d.date, d.count]));
    try {
      for (const date of dates) {
        if (stopRef.current) break;
        setCurrent(date);
        setRows(r => ({ ...r, [date]: { status: 'run' } }));
        const started = Date.now();
        try {
          const res = await honninBulkApi.day({ date, format, batchId, from: p.from, to: p.to, files });
          const count = parseCount(res.headers?.['x-honnin-count'], planned.get(date) ?? 0);
          downloadBlob(res.data, mimeOf(format), fallbackFileName(date, count, format),
            res.headers?.['content-disposition'] as string | undefined);
          const took = Date.now() - started;
          setDurations(d => [...d, took]);
          setRows(r => ({
            ...r, [date]: { status: 'done', count, skipped: parseSkipped(res.headers?.['x-honnin-skipped']) },
          }));
        } catch (err) {
          const error = await bulkErrorMessage(err, t('honninBulk.row.failed'));
          setRows(r => ({ ...r, [date]: { status: 'fail', error } }));
        }
      }
    } finally {
      runningRef.current = false;
      if (aliveRef.current) {
        setRunning(false);
        setStopping(false);
        setCurrent(null);
        loadHistory();
      }
    }
  };

  const main = mainButton({ problem, plan, rows, running });
  const livePlan = plan && typeof plan === 'object' ? plan : null;

  const runMain = () => {
    if (!livePlan || main.disabled) return;
    void runDays(livePlan, mainTargets(livePlan, rows), isFreshRun(livePlan, rows));
  };
  const stop = () => {
    if (!runningRef.current) return;
    stopRef.current = true;
    setStopping(true);
  };

  const shortcuts = usePageShortcuts(HONNIN_BULK_SHORTCUTS, { run: runMain, stop });

  const prog = progress({ plan, rows, running, current, stopping, durationsMs: durations });
  const percent = progressPercent(plan, rows);
  const prev = previous(history);
  const today = new Date();
  const day = (date: string) => {
    const d = dayLabel(date);
    return d.weekday === null ? d.md : `${d.md}（${t(`dateField.wd.${d.weekday}` as TranslationKey)}）`;
  };
  const num = (n: number) => n.toLocaleString('en-US');
  const excludedText = (p: BulkPlan) => excludedParts(p.excluded)
    .map(x => `${t(`honninBulk.excluded.${x.kind}`)} ${num(x.count)}`).join(t('honninBulk.sep'));

  const quick = (kind: 'lastMonth' | 'thisMonth') => {
    const r = bulkQuickRange(kind, new Date());
    setRange(r.from, r.to);
  };

  const quickClass = 'system-action min-h-11 max-md:min-h-touch rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-40';
  const formatClass = (on: boolean) => `system-action min-h-11 max-md:min-h-touch flex-1 md:flex-none md:w-[168px] rounded-lg border px-3 py-1 text-left disabled:opacity-40 ${
    on ? 'border-blue-600 bg-blue-600/10 ring-1 ring-inset ring-blue-600' : 'border-line bg-surface-card hover:bg-surface-hover'}`;

  return (
    <section aria-labelledby="honnin-bulk-h" data-testid="honnin-bulk"
      className="rounded-xl border border-line bg-surface-card px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="honnin-bulk-h" className="text-sm font-semibold text-content">{t('honninBulk.heading')}</h2>
          <span className="rounded bg-surface-alt px-1.5 py-0.5 text-[11px] font-semibold text-content-secondary">
            {t('honninBulk.adminOnly')}
          </span>
        </div>
        <button type="button" onClick={() => setShortcutsOpen(true)}
          className="system-action min-h-10 max-md:min-h-touch rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content-secondary hover:bg-surface-hover">
          {t('honninBulk.shortcuts.open')}
        </button>
      </div>

      <p data-testid="honnin-bulk-range-note" className="mt-2 text-sm text-content-secondary">{t('honninSearch.scope')}</p>

      {/* ── 期間と形式 ── */}
      <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3">
        {/* 手機は 1 行まるごと使う（幅が親の中身任せだと日付が「2026/1」で切れる・375px 実測） */}
        <div className="flex flex-col gap-1 max-md:w-full">
          <span className="text-xs text-content-secondary">{t('honninBulk.range')}</span>
          <div className="flex flex-wrap items-center gap-2 max-md:w-full">
            <DateField kind="range" from={from} to={to} disabled={running} className="h-11 max-md:h-auto"
              ariaLabelFrom={t('honninBulk.from')} ariaLabelTo={t('honninBulk.to')}
              testIdFrom="honnin-bulk-from" testIdTo="honnin-bulk-to"
              onChange={r => setRange(r.from ?? '', r.to ?? '')} />
            {/* 同じ頁の「紙に刷る」にも「先月」「今月」が在る。読み上げの名前は別にする */}
            <button type="button" className={quickClass} disabled={running} onClick={() => quick('lastMonth')}
              aria-label={t('honninBulk.quick.lastMonth.aria')}>
              {t('honninBulk.quick.lastMonth')}
            </button>
            <button type="button" className={quickClass} disabled={running} onClick={() => quick('thisMonth')}
              aria-label={t('honninBulk.quick.thisMonth.aria')}>
              {t('honninBulk.quick.thisMonth')}
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-1 max-md:w-full">
          <span className="text-xs text-content-secondary">{t('honninBulk.format')}</span>
          <div className="flex gap-2" role="group" aria-label={t('honninBulk.format')}>
            {(['PDF', 'ZIP'] as BulkFormat[]).map(f => (
              <button key={f} type="button" aria-pressed={format === f} disabled={running}
                data-testid={`honnin-bulk-format-${f}`}
                className={formatClass(format === f)} onClick={() => chooseFormat(f)}>
                <span className="block text-sm font-semibold leading-tight text-content">{t(`honninBulk.format.${f}`)}</span>
                <span className="block text-[11px] leading-tight text-content-secondary">{t(`honninBulk.format.${f}.note`)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── 前回（高さを取ってある 1 行） ── */}
      <p data-testid="honnin-bulk-previous"
        className="mt-3 h-5 max-md:h-10 overflow-hidden text-xs leading-5 text-content-secondary">
        {prev.kind === 'never' && t('honninBulk.previous.never')}
        {prev.kind === 'unreadable' && t('honninBulk.previous.unreadable')}
        {prev.kind === 'last' && t('honninBulk.previous.last', { until: prev.until, at: prev.at, by: prev.by })}
      </p>

      {/* ── 対象の件数（高さを取ってある 1 行） ── */}
      <p data-testid="honnin-bulk-range-note" aria-live="polite"
        className="mt-1 h-7 max-md:h-11 overflow-hidden text-sm leading-7 max-md:leading-[22px] text-content">
        {plan === undefined && (
          <span className="text-content-secondary">
            {t(problem === 'order' ? 'honninBulk.why.order' : problem === 'tooLong' ? 'honninBulk.why.tooLong' : 'honninBulk.scope.pick')}
          </span>
        )}
        {plan === 'loading' && <span className="text-content-secondary">{t('honninBulk.scope.counting')}</span>}
        {/* この <p> は高さを取ってある 1 行（h-7・overflow-hidden）＝中身が替わっても下は動かない */}
        {plan === 'failed' && <span data-no-jump="reserved" className="text-red-600">{t('honninBulk.scope.failed')}</span>}
        {livePlan && (
          <>
            {t('honninBulk.scope.count', { total: num(livePlan.total), files: num(livePlan.files) })}
            {excludedText(livePlan) !== '' && (
              <span className="text-content-secondary">
                {t('honninBulk.scope.excluded', { parts: excludedText(livePlan) })}
              </span>
            )}
          </>
        )}
      </p>

      {/* ── 日ごとの一覧（高さ固定・中だけ送る） ── */}
      <div className="mt-2 overflow-hidden rounded-lg border border-line">
        <div className="hidden h-[34px] grid-cols-[110px_70px_1fr_120px_112px] items-center gap-x-2 border-b border-line bg-surface-alt px-3 text-xs font-semibold text-content-secondary md:grid">
          <span>{t('honninBulk.col.date')}</span>
          <span className="text-right">{t('honninBulk.col.count')}</span>
          <span>{t('honninBulk.col.slipNo')}</span>
          <span>{t('honninBulk.col.status')}</span>
          <span />
        </div>
        <div data-testid="honnin-bulk-list" className="h-[385px] overflow-y-auto overscroll-contain">
          {livePlan && livePlan.total > 0 ? (
            <ul>
              {livePlan.days.map(d => (
                <DayRow key={d.date} day={d} rows={rows} running={running} label={day(d.date)} num={num}
                  onRun={() => void runDays(livePlan, [d.date], false)} />
              ))}
            </ul>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
              {plan === undefined && (
                <>
                  <p className="text-sm font-semibold text-content">{t('honninBulk.empty.pick')}</p>
                  <p className="text-xs text-content-secondary">{t('honninBulk.empty.pickNote')}</p>
                </>
              )}
              {plan === 'loading' && <p className="text-sm text-content-secondary">{t('honninBulk.scope.counting')}</p>}
              {plan === 'failed' && (
                <>
                  <p className="text-sm font-semibold text-content">{t('honninBulk.scope.failed')}</p>
                  <button type="button" onClick={() => loadPlan(from, to)}
                    className="system-action mt-2 min-h-11 max-md:min-h-touch rounded-lg border border-line bg-surface-card px-4 text-sm font-semibold text-content hover:bg-surface-hover">
                    {t('honninBulk.reload')}
                  </button>
                </>
              )}
              {livePlan && (
                <>
                  <p className="text-sm font-semibold text-content">{t('honninBulk.empty.none')}</p>
                  {excludedText(livePlan) !== '' && (
                    <p className="text-xs text-content-secondary">
                      {t('honninBulk.empty.noneNote', { parts: excludedText(livePlan) })}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── 落とす ── */}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" data-testid="honnin-bulk-run" onClick={runMain} disabled={main.disabled}
          className="system-action min-h-[52px] w-full rounded-lg bg-blue-600 px-4 text-base font-bold text-white hover:bg-blue-700 disabled:opacity-40 md:w-[320px]">
          {main.label === 'idle' && t('honninBulk.run.idle')}
          {main.label === 'count' && t('honninBulk.run.count', { n: num(main.n) })}
          {main.label === 'again' && t('honninBulk.run.again', { n: num(main.n) })}
          {main.label === 'running' && t('honninBulk.run.running', { done: num(main.n), files: num(main.total) })}
        </button>
        <button type="button" data-testid="honnin-bulk-stop" onClick={stop} disabled={!running || stopping}
          className="system-action min-h-[52px] w-24 rounded-lg border border-line bg-surface-card px-3 text-sm font-semibold text-content hover:bg-surface-hover disabled:opacity-40">
          {t('honninBulk.stop')}
        </button>
        <div className="min-w-0 flex-1 basis-full md:basis-0">
          <div className="h-2 overflow-hidden rounded-full bg-surface-alt" role="progressbar"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <div className={`h-full rounded-full ${prog.kind === 'failed' ? 'bg-red-600' : 'bg-blue-600'}`}
              style={{ width: `${percent}%` }} />
          </div>
          <p data-testid="honnin-bulk-progress" aria-live="polite"
            className={`mt-1 h-5 max-md:h-10 overflow-hidden text-xs leading-5 ${prog.kind === 'failed' ? 'text-red-600' : 'text-content-secondary'}`}>
            {prog.kind === 'running' && !prog.stopping && (
              <>
                {t('honninBulk.progress.running', {
                  done: num(prog.done), files: num(prog.files), day: prog.current ? day(prog.current) : '',
                })}
                {prog.avgSeconds !== null && t('honninBulk.progress.avg', { n: String(prog.avgSeconds) })}
              </>
            )}
            {prog.kind === 'running' && prog.stopping
              && t('honninBulk.progress.stopping', { done: num(prog.done), files: num(prog.files) })}
            {prog.kind === 'failed' && t('honninBulk.progress.failed', {
              done: num(prog.done), files: num(prog.files), n: String(prog.failed.length),
              days: prog.failed.slice(0, 3).map(d => dayLabel(d).md).join(t('honninBulk.sep')) + (prog.failed.length > 3 ? '…' : ''),
            })}
            {prog.kind === 'allDone' && t('honninBulk.progress.allDone', { files: num(prog.files) })}
            {prog.kind === 'partial' && t('honninBulk.progress.partial', { done: num(prog.done), files: num(prog.files) })}
          </p>
        </div>
      </div>
      <p data-testid="honnin-bulk-why" className="mt-1 h-[18px] overflow-hidden text-xs leading-[18px] text-content-secondary">
        {main.why === 'pickRange' && t('honninBulk.why.pickRange')}
        {main.why === 'order' && t('honninBulk.why.order')}
        {main.why === 'tooLong' && t('honninBulk.why.tooLong')}
        {main.why === 'failed' && t('honninBulk.why.failed')}
        {main.why === 'nothing' && t('honninBulk.why.nothing')}
      </p>

      <p className="mt-2 text-xs text-content-secondary">{t('honninBulk.caution')}</p>
      <p className="mt-1 text-xs text-content-secondary">{t('honninBulk.browserHint')}</p>

      {/* ── これまでに落とした記録（高さ固定・中だけ送る） ── */}
      <h3 className="mt-4 text-xs font-semibold text-content">{t('honninBulk.history.heading')}</h3>
      <div data-testid="honnin-bulk-history" className="mt-1 h-[168px] overflow-auto rounded-lg border border-line">
        {history && history.length > 0 ? (
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead className="sticky top-0 bg-surface-alt text-content-secondary">
              <tr>
                {(['at', 'by', 'period', 'format', 'slips', 'files'] as const).map(c => (
                  <th key={c} className="h-8 whitespace-nowrap px-3 font-semibold">{t(`honninBulk.history.col.${c}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {history.map(h => (
                <tr key={h.batchId} className="border-t border-line text-content">
                  <td className="h-8 whitespace-nowrap px-3 tabular-nums">{historyTime(h.startedAt)}</td>
                  <td className="whitespace-nowrap px-3">{h.operatorName ?? ''}</td>
                  <td className="whitespace-nowrap px-3 tabular-nums">{historyScope(h, today) ?? t('honninBulk.history.selected')}</td>
                  <td className="whitespace-nowrap px-3">{h.format}</td>
                  <td className="whitespace-nowrap px-3 tabular-nums">{t('honninBulk.history.slips', { n: num(h.slips) })}</td>
                  <td className={`whitespace-nowrap px-3 font-semibold tabular-nums ${historyFilesTone(h) === 'ok' ? 'text-emerald-600' : 'text-red-600'}`}>
                    {t('honninBulk.history.files', { done: num(h.filesDone), files: num(h.files) })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="flex h-full items-center justify-center px-4 text-xs text-content-secondary">
            {history === null && t('honninBulk.history.unreadable')}
            {history && history.length === 0 && t('honninBulk.history.empty')}
          </p>
        )}
      </div>

      {shortcutsOpen && (
        <PageShortcutDialog spec={HONNIN_BULK_SHORTCUTS} bindings={shortcuts.bindings} onChange={shortcuts.save}
          onClose={() => setShortcutsOpen(false)} />
      )}
    </section>
  );
}

const STATUS_DOT: Record<RowStatus, string> = {
  wait: 'bg-content-tertiary',
  run: 'bg-blue-600 animate-pulse',
  done: 'bg-emerald-600',
  fail: 'bg-red-600',
};

/** 1 日 1 行。PC は 48px の 1 行、手機は 72px の 2 行（釦は 48px）。状態が変わっても行の寸法は変わらない */
function DayRow({ day, rows, running, label, num, onRun }: {
  day: BulkDay;
  rows: RowStates;
  running: boolean;
  label: string;
  num: (n: number) => string;
  onRun: () => void;
}) {
  const { t } = useI18n();
  const status = rowStatus(rows, day.date);
  const state = rows[day.date];
  const action = rowAction(day, rows, running);
  const empty = day.count <= 0;
  const count = status === 'done' && state?.count !== undefined ? state.count : day.count;

  let detail: string;
  let detailTone = 'text-content-secondary';
  if (empty) {
    detail = t('honninBulk.row.noFile');
  } else if (status === 'fail') {
    detail = state?.error ?? t('honninBulk.row.failed');
    detailTone = 'text-red-600';
  } else if (status === 'done' && state?.skipped && state.skipped.length > 0) {
    detail = t('honninBulk.row.skipped', { nos: state.skipped.join(t('honninBulk.sep')) });
    detailTone = 'text-red-600';
  } else if (day.slipNoFrom !== undefined && day.slipNoTo !== undefined) {
    detail = day.slipNoFrom === day.slipNoTo
      ? t('honninBulk.row.slipNoOne', { no: String(day.slipNoFrom) })
      : t('honninBulk.row.slipNo', { from: String(day.slipNoFrom), to: String(day.slipNoTo) });
  } else {
    detail = '';
  }

  return (
    <li data-testid={`honnin-bulk-row-${day.date}`} data-status={empty ? 'none' : status}
      className={`grid h-[72px] grid-cols-[1fr_104px] items-center gap-x-2 border-b border-line px-3 text-sm md:h-12 md:grid-cols-[110px_70px_1fr_120px_112px] ${empty ? 'text-content-tertiary' : 'text-content'}`}>
      <div className="min-w-0 md:contents">
        <div className="flex items-baseline gap-2 md:contents">
          <span className="whitespace-nowrap font-semibold tabular-nums">{label}</span>
          <span className="whitespace-nowrap tabular-nums md:text-right">{t('honninBulk.row.count', { n: num(count) })}</span>
        </div>
        <div className="flex items-center gap-2 md:contents">
          {/* 手機は 2 行まで折る（行の高さ 72px の内）。1 行で切ると伝票番号も失敗の理由も読めない */}
          <span className={`min-w-0 flex-1 text-xs tabular-nums max-md:line-clamp-2 md:flex-none md:truncate ${detailTone}`} title={detail}>{detail}</span>
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs md:w-[110px]">
            {empty ? '—' : (
              <>
                <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${STATUS_DOT[status]}`} />
                {t(`honninBulk.status.${status}`)}
              </>
            )}
          </span>
        </div>
      </div>
      <div className="flex justify-end">
        {action && (
          <button type="button" onClick={onRun} disabled={action.disabled}
            className={`system-action min-h-9 max-md:min-h-touch w-[104px] rounded-lg border px-2 text-xs font-semibold disabled:opacity-40 ${
              action.danger ? 'border-red-600 text-red-600 hover:bg-red-600/10' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`}>
            {t(`honninBulk.rowAction.${action.label}`)}
          </button>
        )}
      </div>
    </li>
  );
}
