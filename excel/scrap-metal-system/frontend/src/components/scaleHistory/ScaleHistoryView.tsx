import { endUsagePage, traceUsage } from '../../utils/pcTrace/usageTrace';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  scaleHistoryApi, type ScaleHistoryCell, type ScaleHistoryGap, type ScaleHistoryRow, type ScaleHistorySearchResult,
  type ScaleHistorySlipDetail, type ScaleHistorySlipLine, type ScaleHistorySlipSearch, type ScaleHistoryTrust,
} from '../../api/scaleHistory';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { createEpochGuard } from '../../utils/epochGuard';
import {
  HEAD_RANGE_KEYS, MORE_RANGE_KEYS, RANGE_KEYS, WEIGHT_LADDER, cellDot, dateButton, dayCheck, foldPlain, dayCountsOf, dayOf, hm, hms, hourOf, isTrustWarn, parseScaleQuery, rangeCount,
  purgeCover, rangeDays, rowLook, takeModeSuffix, searchPlan, secOfDay, secondsOnScale, timelineHours, toggleLadder, trustState, writeBlockedBy, widerRange,
  withGaps, type DayCounts, type ListFilter, type ListItem, type QueryChip, type RangeKey, type ReadMode, type RowDot,
} from '../../utils/scaleHistoryQuery';
import { camFullText, camLabel, camOnlyRows, diffCam } from '../../utils/scaleCamPlate';
import CamPlate, { CamPlateBox } from './CamPlate';
import RangeCalendar from './RangeCalendar';
import ScaleHistoryAdminPanel from './ScaleHistoryAdminPanel';
import ScaleWeightCurve from './ScaleWeightCurve';
import { useScaleCars } from './useScaleCars';
import './scaleHistory.css';

/** 開単の履歴から開いたとき。押した人の操作でだけ伝票へ書く */
export interface ScaleHistoryWriteTarget {
  /** 例「1 行目 総重量」。入れる格が無ければ null */
  label: string | null;
  /** 入れる。だめなら理由の文言キー */
  use: (row: ScaleHistoryRow) => Promise<TranslationKey | null>;
  undo: (row: ScaleHistoryRow) => Promise<void>;
}

interface Props {
  isAdmin?: boolean;
  writeTarget?: ScaleHistoryWriteTarget;
  onBack?: () => void;
  /** 開単中の車番（開単から開いたとき。「最近 30 分」でその車を黄色にする） */
  plate?: string | null;
}

interface Data {
  slip: ScaleHistorySlipDetail | null;
  plate: ScaleHistorySlipSearch | null;
  plateAll: ScaleHistorySlipSearch | null;
  /** カメラがこの車番を見た読数（伝票の車番では引けない物も） */
  camRows: ScaleHistoryRow[];
  weight: ScaleHistorySearchResult | null;
  dayRows: ScaleHistoryRow[];
  gaps: Record<string, ScaleHistoryGap[]>;
  jumpDay: string | null;
  from: string;
  to: string;
}

const PAGE = 200;
const TRUST_POLL_MS = 30_000;
const kg = (n: number) => Number(n).toLocaleString('en-US');
const jstToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
const eachDay = (a: string, b: string): string[] => {
  const out: string[] = [];
  for (let d = new Date(`${a}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10);
    if (s > b) return out;
    out.push(s);
  }
};

export default function ScaleHistoryView({ isAdmin, writeTarget, onBack, plate }: Props) {
  const { t, locale } = useI18n();
  const dark = useLayoutStore((s) => s.resolvedTheme) === 'dark';
  const phone = useIsMobile();

  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [read, setRead] = useState<ReadMode>('both');
  const [rangeKey, setRangeKey] = useState<RangeKey>('today');
  const [pick, setPick] = useState<{ from: string; to: string } | null>(null);
  const [filter, setFilter] = useState<ListFilter>('all');
  const [hours, setHours] = useState<[number, number] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [cell, setCell] = useState<'gross' | 'tare'>('tare');
  const [limit, setLimit] = useState(PAGE);
  const [reload, setReload] = useState(0);

  const [trust, setTrust] = useState<ScaleHistoryTrust | null>(null);
  const [trustFailed, setTrustFailed] = useState(false);
  const [trustAt, setTrustAt] = useState<string | null>(null);
  const [trustOpen, setTrustOpen] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [panel, setPanel] = useState(false);
  const [sheet, setSheet] = useState(false);
  /** 手機：日付・絞り込みは下からの層に収める（一屏に記録を多く出す） */
  const [phSheet, setPhSheet] = useState<null | 'range' | 'filter'>(null);
  /** 時間帯の帯は既定で畳む（手機は帯の上の釦・PC は「更多▾」の中から開く・裁定 347〔仮番〕。自分で開くのは跳ねに数えない・裁定 111） */
  const [tlOpen, setTlOpen] = useState(false);
  /** 按时间の素の一覧で、畳んだ読数（没停稳・人が乗った・700kg 未満）も出すか。開くたびに畳んだ姿から（裁定 347〔仮番〕A） */
  const [showAll, setShowAll] = useState(false);

  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [baseline, setBaseline] = useState<number | null>(null);
  const [copied, setCopied] = useState<{ k: string; v: string } | null>(null);
  const [written, setWritten] = useState<{ row: ScaleHistoryRow; label: string } | null>(null);
  const [writeErr, setWriteErr] = useState<TranslationKey | null>(null);
  const [writing, setWriting] = useState(false);
  const [tip, setTip] = useState<{ text: string; value: string; left: number } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const guard = useRef(createEpochGuard());
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const today = trust?.today ?? jstToday();
  const recordStart = trust?.recordStart ?? null;

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q), 120);
    return () => clearTimeout(id);
  }, [q]);

  // ── 確かさ ──
  const loadTrust = useCallback(async () => {
    try {
      const r = await scaleHistoryApi.trust();
      setTrust(r);
      setTrustFailed(false);
      setTrustAt(new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' }));
    } catch {
      setTrustFailed(true);
    }
  }, []);
  useEffect(() => {
    void loadTrust();
    const id = setInterval(() => { if (!document.hidden) void loadTrust(); }, TRUST_POLL_MS);
    return () => clearInterval(id);
  }, [loadTrust]);

  const parsed = useMemo(() => parseScaleQuery(debounced), [debounced]);
  const plan = useMemo(() => searchPlan(parsed, read, filter, hours), [parsed, read, filter, hours]);

  // ── 使い方の記録（大王 11-09）。打った値は載せない: 何で探したか・範囲・絞り・時間帯の有無だけ ──
  const inSlip = !!writeTarget;
  const usage = useRef({ openAt: Date.now(), queries: 0, selects: 0, copies: 0, used: 0, undos: 0, firstActMs: null as number | null });
  const act = () => { if (usage.current.firstActMs === null) usage.current.firstActMs = Date.now() - usage.current.openAt; };
  useEffect(() => {
    const u = usage.current;
    if (!inSlip) traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
    return () => {
      traceUsage('SCALE_HISTORY_CLOSE', {
        from: inSlip ? 'slip' : 'menu', openMs: Date.now() - u.openAt, firstActMs: u.firstActMs,
        queries: u.queries, selects: u.selects, copies: u.copies, used: u.used, undos: u.undos,
      }, inSlip);
      if (!inSlip) endUsagePage();
    };
  }, [inSlip]);
  const firstQuery = useRef(true);
  useEffect(() => {
    if (firstQuery.current) { firstQuery.current = false; return; } // 開いた直後の既定（今日・全部）は検索に数えない
    const kinds = [plan.slipNo !== null ? 'slip' : null, plan.plate !== null ? 'plate' : null, plan.weight ? 'weight' : null].filter((k): k is string => !!k);
    usage.current.queries += 1;
    act();
    traceUsage('SCALE_HISTORY_QUERY', { kinds: kinds.length ? kinds : ['none'], range: rangeKey, filter, read, hours: !!hours }, inSlip);
  }, [plan, rangeKey, pick, filter, read, hours, inSlip]);
  const noteSelect = (what: string) => { usage.current.selects += 1; act(); traceUsage('SCALE_HISTORY_SELECT', { what }, inSlip); };
  const [wantFrom, wantTo] = rangeDays(rangeKey, today, pick);
  const mdw = useCallback((d: string) => {
    const wd = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
    return `${Number(d.slice(5, 7))}/${Number(d.slice(8))}(${wd})`;
  }, [locale]);

  // ── 検索 ──
  useEffect(() => {
    const myEpoch = guard.current.next();
    const ctrl = new AbortController();
    const s = ctrl.signal;
    setLoading(true);
    (async () => {
      try {
        const slip = plan.slipNo !== null ? await scaleHistoryApi.bySlip(plan.slipNo, s) : null;
        const jumpDay = plan.slipOnly && slip?.found && slip.day ? slip.day : null;
        const from = jumpDay ?? wantFrom;
        const to = jumpDay ?? wantTo;
        const [plate, plateAll, camRows, weight, gaps, dayRows] = await Promise.all([
          plan.plate !== null ? scaleHistoryApi.byPlate(plan.plate, from, to, s) : Promise.resolve(null),
          plan.plate !== null ? scaleHistoryApi.byPlate(plan.plate, '2000-01-01', today, s) : Promise.resolve(null),
          // カメラだけが見た読数は足し物。落ちても伝票の車番の結果は出す（A #1856 指摘・空と同じ扱い）
          plan.plate !== null ? scaleHistoryApi.byCamPlate(plan.plate, from, to, s).catch(() => [] as ScaleHistoryRow[]) : Promise.resolve([] as ScaleHistoryRow[]),
          plan.weight ? scaleHistoryApi.searchUpTo({
            from, to, ...plan.weight, ...(filter === 'all' ? {} : { filter }),
          }, limit, s) : Promise.resolve(null),
          scaleHistoryApi.gaps(from === '2000-01-01' ? (recordStart ?? from) : from, to, s),
          from === to ? scaleHistoryApi.day(from, s) : Promise.resolve([] as ScaleHistoryRow[]),
        ]);
        if (!guard.current.isCurrent(myEpoch)) return;
        setData({ slip, plate, plateAll, camRows, weight, gaps, dayRows, jumpDay, from, to });
        setFailed(false);
        setLoading(false);
      } catch {
        if (s.aborted || !guard.current.isCurrent(myEpoch)) return;
        setFailed(true);
        setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [plan, filter, wantFrom, wantTo, limit, reload, today, recordStart]);

  // ── 一覧の形 ──
  const counts: DayCounts = useMemo(() => {
    if (!data) return {};
    const plateByDay: DayCounts = {};
    for (const l of data.plateAll?.lines ?? []) { const d = dayOf(l.at); plateByDay[d] = (plateByDay[d] ?? 0) + 1; }
    return dayCountsOf(data.weight?.byDay, Object.keys(plateByDay), plateByDay);
  }, [data]);

  const slipOf = (l: ScaleHistorySlipLine) => `s:${l.slipId}:${l.lineNo}`;
  const single = data ? data.from === data.to : wantFrom === wantTo;
  const slipLines = data?.slip?.lines ?? [];
  const plateLines = data?.plate?.lines ?? [];
  const camRows = useMemo(() => (data && plan.plate !== null ? camOnlyRows(data.camRows, data.plate?.lines ?? [], plan.plate) : []), [data, plan.plate]);
  const weightRows = data?.weight?.rows ?? [];
  const nearRows = data?.weight?.nearRows ?? [];
  const slipReads = data?.slip?.readings ?? [];
  const exactMode = !!plan.weight && plan.weight.exact !== undefined;
  const plainItems: ListItem[] = useMemo(() => {
    if (!data || !data.weight) return [];
    const showGaps = single && !exactMode && filter === 'all' && !hours && parsed.tokens.length === 0;
    return showGaps ? withGaps(weightRows, data.gaps[data.from] ?? []) : weightRows.map((row) => ({ type: 'row' as const, row }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, single, exactMode, filter, hours, parsed.tokens.length]);

  // ── 車ごと・時刻順の並べ替えと絞り込み（裁定 247・248〔仮番〕）。検索語・梯子・時刻帯の間は今までの検索の一覧 ──
  const searching = !!debounced || !!hours || filter !== 'all';
  const resetView = () => { setSel(null); setLimit(PAGE); if (listRef.current) listRef.current.scrollTop = 0; };
  const typeQ = (v: string) => { setQ(v); setDebounced(v); resetView(); setCopied(null); };

  // ── 按时间の素の一覧は停稳 700kg 以上の真称重だけ出し、他は畳む（裁定 347〔仮番〕A・判断は utils の foldPlain）。
  //    画面だけ: 検索・頂上の数・車ごとの束・「对不上」には使わない。伝票に使った読み・車番の付いた読みは畳まない ──
  const fold = useMemo(() => foldPlain(plainItems, showAll), [plainItems, showAll]);
  const partLoaded = !!data?.weight && data.weight.total > weightRows.length;
  const toggleFold = () => {
    const next = !showAll;
    // 畳む側へ戻すとき、畳まれる読数を選んだままにしない（右欄と左が食い違う）
    if (!next && sel?.startsWith('r:') && fold.dim.has(Number(sel.slice(2)))) setSel(null);
    setShowAll(next);
    traceUsage('SCALE_HISTORY_FILTER', { what: next ? 'fold:show' : 'fold:hide', view: 'time' }, inSlip);
  };
  const toggleTimeline = () => {
    setTlOpen((v) => !v);
    traceUsage('SCALE_HISTORY_FILTER', { what: tlOpen ? 'timeline:shut' : 'timeline:open' }, inSlip);
  };

  // ── 「更多▾」の下段（PC）／手機の下からの層に入れる物：吨位の梯子・読数の 3 分け ──
  const filterCounts = data?.weight;
  const dash = failed || (loading && !data);
  const filterSeg = (
    <div className="shv-seg sm">
      {([['all', filterCounts?.all], ['unused', filterCounts?.unused], ['peak', filterCounts?.peak]] as const).map(([k, n]) => (
        <button type="button" key={k} className={filter === k ? 'on' : ''} onClick={() => { setFilter(k); resetView(); }}>
          {t(`scaleHistory.filter.${k}` as TranslationKey)}
          <small className={k === 'unused' && n ? 'n' : ''}>{dash || n === undefined ? '—' : kg(n)}</small>
        </button>
      ))}
    </div>
  );
  const ladder = (
    <div className="shv-tn">
      {WEIGHT_LADDER.map(({ token, label }) => (
        <button type="button" key={token} className={parsed.tokens.includes(token) ? 'on' : ''} onClick={() => typeQ(toggleLadder(q, token))}>{label}</button>
      ))}
    </div>
  );
  /** 「更多▾」の中で効いている数（吨位・读数の分け）。時間軸の開閉は条件ではないので数えない */
  const picked = WEIGHT_LADDER.filter(({ token }) => parsed.tokens.includes(token)).length + (filter !== 'all' ? 1 : 0);
  const popExtra = (
    <>
      <div className="sec">
        <b>{t('scaleHistory.weightLabel')}</b>
        {ladder}
      </div>
      <div className="sec">
        <b>{t('scaleHistory.ph.reads')}</b>
        {filterSeg}
      </div>
      <div className="sec">
        <b>{t('scaleHistory.pop.view')}</b>
        <div className="shv-wr">
          <button type="button" className={`shv-pr ${tlOpen ? 'on' : ''}`} aria-pressed={tlOpen} onClick={toggleTimeline}>
            {t('scaleHistory.ph.timeline')} {t(tlOpen ? 'scaleHistory.ph.shut' : 'scaleHistory.ph.open')}
          </button>
        </div>
      </div>
    </>
  );

  const cars = useScaleCars({
    t, kg, mdw, phone, searching, from: wantFrom, to: wantTo, today, reload,
    onRetry: () => { setReload((n) => n + 1); void loadTrust(); },
    errBody: t(trust?.agentKnown ? 'scaleHistory.err.body' : 'scaleHistory.err.bodyServer', { at: trustAt ?? '—' }),
    dayRows: data && data.from === data.to ? data.dayRows : [],
    gaps: data?.gaps[wantFrom] ?? [],
    sel, setSel,
    openSheet: () => { setSheet(true); setCopied(null); },
    noteSelect: (what) => noteSelect(what),
    copy: (k, v, shown) => copy(k, v, shown),
    copied,
    curPlate: plate && String(plate) !== '0' ? String(plate) : null,
    inSlip,
    popExtra: phone ? undefined : popExtra,
    extraBadge: phone ? 0 : picked,
    // 「全部称重」を押すと素の一覧になるときは、その一覧に出る行数（畳んだ後）。まだ全部読めていなければ「N+」
    plainAll: !searching && data?.weight && !exactMode ? `${kg(fold.shown)}${partLoaded ? '+' : ''}` : null,
    onShowAll: toggleFold,
    onTimeline: toggleTimeline,
  });
  const carMode = cars.mode === 'car' || cars.mode === 'events';
  /** 畳むのは条件なしの「按时间」（素の一覧）だけ。探している・絞っているときは全部出す */
  const plainMode = cars.mode === 'plain';
  const listItems = plainMode ? fold.items : plainItems;
  /** 畳んだ読数の数と「显示」。PC は帯の予約席、手機は一覧の頭の 1 行（手機に入口が無いと畳んだ読みを見られない） */
  const foldBody = plainMode && data?.weight && !exactMode && (fold.hidden > 0 || showAll) ? (
    <>
      <span className="tx">
        {showAll
          ? t('scaleHistory.fold.all', { n: `${kg(fold.shown + fold.hidden)}${partLoaded ? '+' : ''}` })
          : t('scaleHistory.fold.hidden', { n: `${kg(fold.hidden)}${partLoaded ? '+' : ''}` })}
      </span>
      <button type="button" onClick={toggleFold}>{t(showAll ? 'scaleHistory.fold.only' : 'scaleHistory.fold.show')}</button>
    </>
  ) : null;

  const searchIds = useMemo(() => [
    ...slipLines.map(slipOf), ...slipReads.map((r) => `r:${r.id}`),
    ...plateLines.map(slipOf), ...camRows.map((r) => `r:${r.id}`),
    // ↑↓ で選べるのは画面に出ている行だけ（畳んだ読数は飛ばす）
    ...(plainMode ? listItems.flatMap((it) => (it.type === 'row' ? [`r:${it.row.id}`] : [])) : weightRows.map((r) => `r:${r.id}`)),
    ...nearRows.map((r) => `r:${r.id}`),
  ], [slipLines, slipReads, plateLines, camRows, weightRows, nearRows, plainMode, listItems]);
  const ids = carMode ? cars.ids : searchIds;

  const allRows = useMemo(() => {
    const m = new Map<number, ScaleHistoryRow>();
    for (const r of [...(data?.dayRows ?? []), ...cars.rows, ...slipReads, ...camRows, ...weightRows, ...nearRows]) m.set(r.id, r);
    return m;
  }, [data, cars.rows, slipReads, camRows, weightRows, nearRows]);
  const allLines = useMemo(() => {
    const m = new Map<string, ScaleHistorySlipLine>();
    for (const l of [...slipLines, ...plateLines]) m.set(slipOf(l), l);
    return m;
  }, [slipLines, plateLines]);

  const selRow = sel?.startsWith('r:') ? allRows.get(Number(sel.slice(2))) ?? null : null;
  const selLine = sel?.startsWith('s:') ? allLines.get(sel) ?? null : null;

  // 打って探したら先頭を選ぶ（Enter ですぐコピーできる）
  useEffect(() => {
    if (!data || loading) return;
    // 車の趟（t:）・車番の履歴（p:）は車ごと／条件つき時刻順の一覧からしか開けない。他の一覧に替わったら古い選択は捨てて先頭を選ぶ
    // （右欄が前の趟のまま左と食い違い、Enter で写せなかった・PR #1495 の Codex 意見）
    const carSel = !!sel && (sel.startsWith('t:') || sel.startsWith('p:'));
    if (sel && (carSel ? carMode : allRows.has(Number(sel.slice(2))) || allLines.has(sel))) return;
    setSel(debounced && !phone && ids.length ? ids[0] : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, loading]);

  useEffect(() => { if (!phone && !panel) inputRef.current?.focus({ preventScroll: true }); }, [phone, panel]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('.shv-row.sel,.shv-sl.sel,.shv-car.sel,.shv-er.sel');
    const l = listRef.current;
    if (!el || !l) return;
    const pad = 60;
    if (el.offsetTop < l.scrollTop + pad) l.scrollTop = Math.max(0, el.offsetTop - pad);
    else if (el.offsetTop + el.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = el.offsetTop + el.offsetHeight - l.clientHeight;
  }, [sel]);

  // 新しい記録（見ている最中に一覧を動かさない。押した人だけ読み直す）
  const todayServer = trust?.days?.find((d) => d.day === today)?.serverCount ?? null;
  useEffect(() => {
    if (todayServer !== null && baseline === null) setBaseline(todayServer);
  }, [todayServer, baseline]);
  const fresh = todayServer !== null && baseline !== null && todayServer > baseline && data?.to === today ? todayServer - baseline : 0;
  const takeFresh = () => { setBaseline(todayServer); setReload((n) => n + 1); };

  // ── 操作 ──
  const clearAll = () => {
    setQ(''); setDebounced(''); setRead('both'); setRangeKey('today'); setPick(null); setFilter('all'); setHours(null);
    resetView(); setCalOpen(false); setTrustOpen(false); setSheet(false);
  };
  const chooseRange = (k: RangeKey) => {
    if (data?.jumpDay) { setQ(''); setDebounced(''); }
    setRangeKey(k); setHours(null); setCalOpen(false); resetView();
  };
  const showDay = (d: string) => { setRangeKey('pick'); setPick({ from: d, to: d }); setHours(null); resetView(); setCalOpen(false); };
  const pressHour = (h: number) => {
    setHours((cur) => {
      if (!cur) return [h, h];
      if (cur[0] === cur[1] && cur[0] === h) return null;
      if (cur[0] === cur[1]) return [Math.min(h, cur[0]), Math.max(h, cur[0])];
      return [h, h];
    });
    setSel(null);
  };
  /** shown: 「コピーしました」に出す短い言葉（文を丸ごと写すとき） */
  const copy = (k: string, v: string | number, shown?: string) => {
    usage.current.copies += 1; act();
    traceUsage('SCALE_HISTORY_COPY', { what: k.split(':')[0] }, inSlip);
    const text = String(v);
    const done = () => {
      setCopied({ k, v: shown ?? (typeof v === 'number' ? kg(v) : text) });
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 1600);
    };
    if (navigator.clipboard) void navigator.clipboard.writeText(text).then(done, done);
    else done();
  };
  /** 伝票から読数へ: 今の条件を外してその日を出す */
  const goReading = (id: number, at: string) => {
    setQ(''); setDebounced(''); setFilter('all'); setRead('both');
    showDay(dayOf(at));
    setSel(`r:${id}`);
    setSheet(true);
  };
  const goSlip = (no: number) => { typeQ(String(no)); };
  const writeIn = async (row: ScaleHistoryRow) => {
    if (!writeTarget || writing) return;
    setWriting(true);
    setWriteErr(null);
    try {
      const why = await writeTarget.use(row);
      if (!why) usage.current.used += 1;
      act();
      traceUsage('SCALE_HISTORY_USE', { ok: !why, reason: why ?? null, msFromOpen: Date.now() - usage.current.openAt }, inSlip);
      if (why) setWriteErr(why);
      else { setWritten({ row, label: writeTarget.label ?? '' }); setReload((n) => n + 1); }
    } finally {
      setWriting(false);
    }
  };
  const undoWrite = async () => {
    if (!writeTarget || !written || writing) return;
    setWriting(true);
    setWriteErr(null);
    try {
      await writeTarget.undo(written.row);
      usage.current.undos += 1;
      traceUsage('SCALE_HISTORY_UNDO', {}, inSlip);
      setWritten(null);
      setReload((n) => n + 1);
    } catch {
      setWriteErr('scale.err.failed'); // 格は戻っていない。もう一度押せる
    } finally {
      setWriting(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // 開単の裏へキーを漏らさない
    e.stopPropagation();
    if (panel) return;
    if (cars.onKey(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (calOpen) setCalOpen(false);
      else if (trustOpen) setTrustOpen(false);
      else if (phSheet) setPhSheet(null); // 手機の下からの層を先に閉じる（裏の画面や条件を動かさない）
      else if (sheet) setSheet(false);
      else if (q || hours || filter !== 'all' || rangeKey !== 'today') clearAll();
      else onBack?.();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!ids.length) return;
      const i = sel ? ids.indexOf(sel) : -1;
      setSel(ids[e.key === 'ArrowDown' ? Math.min(ids.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1)]);
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && selLine) {
      e.preventDefault();
      setCell(e.key === 'ArrowLeft' ? 'gross' : 'tare');
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!sel) { if (ids.length) setSel(ids[0]); return; }
      if (selLine) copy(cell, selLine[cell].value);
      else if (selRow) copy('w', selRow.value);
    }
  };

  // ── 言葉 ──
  const fieldName = (f: string | null | undefined) => t(f === 'tare' ? 'scale.field.tare' : 'scale.field.gross');
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  const dur = (sec: number) => {
    if (sec >= 3600) return t('scaleHistory.dur.hm', { h: Math.floor(sec / 3600), m: Math.floor(sec / 60) % 60 });
    if (sec >= 60) return sec % 60 ? t('scaleHistory.dur.ms', { m: Math.floor(sec / 60), s: sec % 60 }) : t('scaleHistory.dur.m', { m: Math.floor(sec / 60) });
    return t('scaleHistory.dur.s', { s: sec });
  };
  const statusText = (r: ScaleHistoryRow) => {
    const look = rowLook(r);
    return t(`scaleHistory.status.${look.key}` as TranslationKey, { field: fieldName(r.field), to: kg(r.slipValue ?? 0) }) + takeModeSuffix(r.takeMode, t);
  };
  const chipText = (c: QueryChip) => {
    switch (c.kind) {
      case 'slip': return t('scaleHistory.chip.slip', { no: c.no });
      case 'plate': return t('scaleHistory.chip.plate', { no: c.no });
      case 'under1t': return t('scaleHistory.chip.under1t');
      case 'tons': return t('scaleHistory.chip.tons', { label: c.label, min: kg(c.min), max: kg(c.max) });
      case 'tonsFrom': return t('scaleHistory.chip.tonsFrom', { t: c.tons });
      case 'weightRange': return t('scaleHistory.chip.weightRange', { min: kg(c.min), max: kg(c.max) });
      case 'hour': return t('scaleHistory.chip.hour', { h: c.hour });
      default: return t('scaleHistory.chip.exact', { v: kg(c.value) });
    }
  };
  const rangeLabel = (k: RangeKey) => t(`scaleHistory.range.${k}` as TranslationKey);
  const whereText = data
    ? data.from === data.to ? mdw(data.from) : (rangeKey === 'all' ? t('scaleHistory.range.allPeriod') : `${md(data.from)}〜${md(data.to)}`)
    : '';
  const showSkeleton = loading && !data;

  // ── 確かさの行 ──
  const ts = trustState(trust, trustFailed);
  const Sep = () => <u>·</u>;
  const more = <em>{t('scaleHistory.trust.more')} ›</em>;
  // 狭いとき（PC の頭の一行）: 要の句だけが「…」で縮み、後ろの句は丸ごと隠れる（CSS の .trw）。区切りの「·」は句の中に入れ、
  // 句が消えるときに一緒に消える（「· ·」を残さない）。「详情 ›」は .trw の外なので必ず残る。
  // 警告（時計のずれ・未送信など）は要の句を先頭に置く＝件数より先に消えない（1366＋メニューで警告が 0 幅になっていた）
  const todayText = (n: number) => t('scaleHistory.trust.today', { n });
  const warnLine = (key: string, rest: { text: string; paren?: boolean }[]) => (
    <>
      <span className="trw">
        <b className="k">{key}</b>
        {rest.map((r, i) => <span key={i} className={`ph ${r.paren ? 'pc' : ''}`}>{!r.paren && <Sep />}{r.text}</span>)}
      </span>{more}
    </>
  );
  const trustNode: ReactNode = (() => {
    switch (ts.kind) {
      case 'loading': return <span>{t('scaleHistory.trust.loading')}</span>;
      case 'error': return warnLine(t('scaleHistory.trust.error'), trustAt ? [{ text: t('scaleHistory.trust.lastOk', { at: trustAt }) }] : []);
      case 'stale': return warnLine(t('scaleHistory.trust.stale', { at: hm(ts.lastSync) || '—' }), [{ text: t('scaleHistory.trust.staleAfter') }]);
      case 'unsent': return warnLine(t('scaleHistory.trust.unsent', { n: ts.pending }), [{ text: t('scaleHistory.trust.unsentAuto'), paren: true }, { text: todayText(ts.today) }]);
      case 'clock': return warnLine(t('scaleHistory.trust.clock', { s: ts.skewSeconds }), [{ text: todayText(ts.today) }]);
      case 'diff': return warnLine(t('scaleHistory.trust.diff', { a: ts.agent, s: ts.server }), [{ text: t('scaleHistory.trust.diffN', { n: Math.abs(ts.agent - ts.server) }), paren: true }]);
      case 'notZero': return warnLine(t('scale.band.empty', { w: kg(ts.value), m: ts.minutes }), [{ text: todayText(ts.today) }]);
      default: return (
        <>
          <span className="trw">
            {/* 幅 0 の目印: 件数も入らないほど狭ければ件数ごと隠れる（欠片を残さない） */}
            <i className="s0" aria-hidden="true" />
            <span className="t0">{todayText(ts.today)}</span>
            <span className={`ph ${ts.kind === 'ok' ? 'ok' : ''}`}><Sep />{t(ts.kind === 'ok' ? 'scaleHistory.trust.match' : 'scaleHistory.trust.serverOnly')}</span>
            <span className="ph"><Sep />{ts.gapCount ? t('scaleHistory.trust.gaps', { n: ts.gapCount, m: ts.gapMinutes }) : t(ts.linkedNow ? 'scaleHistory.trust.noGaps' : 'scaleHistory.trust.notLinkedNow')}</span>
          </span>{more}
        </>
      );
    }
  })();

  const trustPop = trustOpen && (
    <div className="shv-trp" onClick={(e) => e.stopPropagation()}>
      <h4>{t('scaleHistory.trust.title')}</h4>
      {(phone || isTrustWarn(ts)) && <p className="shv-trs">{trustNode}</p>}
      <p>{t(trust?.agentKnown ? 'scaleHistory.trust.explain' : 'scaleHistory.trust.explainServer')}</p>
      <table>
        <thead><tr>
          <th>{t('scaleHistory.trust.th.day')}</th><th>{t('scaleHistory.trust.th.agent')}</th><th>{t('scaleHistory.trust.th.server')}</th>
          <th>{t('scaleHistory.trust.th.gaps')}</th><th>{t('scaleHistory.trust.th.check')}</th>
        </tr></thead>
        <tbody>
          {(trust?.days ?? []).map((d) => {
            const c = dayCheck(d);
            const g = d.gaps ?? [];
            return (
              <tr key={d.day}>
                <td>{mdw(d.day)}{d.day === today ? ` ${t('scaleHistory.range.today')}` : ''}</td>
                <td>{d.agentCount ?? '—'}</td>
                <td>{d.serverCount}</td>
                <td>{g.length ? t('scaleHistory.trust.gapsCell', { n: g.length, m: g.reduce((a, b) => a + b.minutes, 0) }) : t('scaleHistory.trust.none')}</td>
                {c === 'ok' && <td className="ok">{t('scaleHistory.trust.checkOk')}</td>}
                {c === 'diff' && <td className="wn">{t('scaleHistory.trust.checkDiff', { n: Math.abs((d.agentCount ?? 0) - d.agentRows) })}</td>}
                {c === 'unknown' && <td>{t('scaleHistory.trust.checkUnknown')}</td>}
                {c === 'purged' && <td>{t('scaleHistory.trust.checkPurged')}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {ts.kind === 'clock' && <p className="shv-mt">{t('scaleHistory.trust.clockNote', { s: ts.skewSeconds })}</p>}
    </div>
  );

  // ── 範囲（件数の席は固定） ──
  const plainCounts = !loading || data ? counts : {};
  const rangeBtn = (k: Exclude<RangeKey, 'pick'>) => {
    const [a, b] = rangeDays(k, today, null);
    const n = rangeCount(plainCounts, a, b);
    return (
      <button type="button" key={k} className={rangeKey === k && !data?.jumpDay ? 'on' : ''} onClick={() => chooseRange(k)}>
        {rangeLabel(k)}<small>{failed || showSkeleton || plan.slipNo !== null ? '—' : kg(n)}</small>
      </button>
    );
  };
  const rangeSeg = (
    <div className="shv-seg">
      {RANGE_KEYS.map(rangeBtn)}
      <button type="button" className={rangeKey === 'pick' || data?.jumpDay ? 'on' : ''} onClick={(e) => { e.stopPropagation(); setCalOpen((v) => !v); setTrustOpen(false); }}>
        {data?.jumpDay ? mdw(data.jumpDay) : rangeKey === 'pick' && pick ? (pick.from === pick.to ? mdw(pick.from) : `${md(pick.from)}〜${md(pick.to)}`) : rangeLabel('pick')} ▾
      </button>
    </div>
  );
  const calendar = calOpen && (
    <RangeCalendar
      today={today} recordStart={recordStart} from={pick?.from ?? null} to={pick?.to ?? null}
      onPick={(a, b) => { setRangeKey('pick'); setPick({ from: a, to: b }); setHours(null); setCalOpen(false); resetView(); setQ((v) => (data?.jumpDay ? '' : v)); if (data?.jumpDay) setDebounced(''); }}
    />
  );
  // PC の頭の日付: 今天・昨天・「日期 ▾」（7 天・30 天・全部と暦は ▾ の中・件数つき。裁定 347〔仮番〕・判断は utils の dateButton）
  const db = dateButton(rangeKey, pick, data?.jumpDay ?? null);
  const dateText = db.kind === 'jump' ? mdw(db.day)
    : db.kind === 'pick' ? (db.from === db.to ? mdw(db.from) : `${md(db.from)}〜${md(db.to)}`)
      : db.kind === 'range' ? rangeLabel(db.key) : t('scaleHistory.date.btn');
  const headDate = (
    <div className="shv-relpop shv-dt">
      <div className="shv-seg">
        {HEAD_RANGE_KEYS.map(rangeBtn)}
        <button
          type="button" className={`shv-dtb ${db.kind === 'idle' ? '' : 'on'}`} aria-expanded={calOpen}
          onClick={(e) => { e.stopPropagation(); setCalOpen((v) => !v); setTrustOpen(false); cars.closePop(); }}
        >
          <span>{dateText}</span> ▾
        </button>
      </div>
      {calOpen && (
        <div className="shv-dtp" role="presentation" onClick={(e) => e.stopPropagation()}>
          <div className="shv-seg sm">{MORE_RANGE_KEYS.map(rangeBtn)}</div>
          {calendar}
        </div>
      )}
    </div>
  );

  // ── 読み取り行 ──
  // 手機は検索中に要約の行を説明の行へ差し替えるので、記録が欠けている知らせだけは説明の行の先頭に残す
  const phoneGapNote = (() => {
    if (!phone || !data || plan.slipNo !== null) return null;
    const purged = purgeCover(trust?.purgedRanges, data.from, data.to) !== 'none';
    const gapN = Object.values(data.gaps).flat().length;
    if (!purged && !gapN) return null;
    return (
      <span className="shv-ch bad" data-testid="shv-gap-note">
        {purged ? t('scaleHistory.sum.somePurged') : t('scaleHistory.ph.gapsShort', { n: gapN })}
      </span>
    );
  })();
  const hintNode = (
    <div className="shv-hn">
      {phoneGapNote}
      {data?.jumpDay ? (
        <><span className="shv-ch">{t('scaleHistory.chip.slip', { no: plan.slipNo ?? 0 })}</span><span>{t('scaleHistory.hint.jumped', { day: mdw(data.jumpDay) })}</span></>
      ) : parsed.tokens.length ? (
        <>
          {parsed.chips.map((c, i) => <span key={i} className="shv-ch">{chipText(c)}</span>)}
          {parsed.amb !== null && (
            <>
              <span><b>{parsed.amb}</b> {t('scaleHistory.hint.amb')}</span>
              <div className="shv-seg">
                {(['both', 'plate', 'weight'] as const).map((m) => (
                  <button type="button" key={m} className={read === m ? 'on' : ''} onClick={() => { setRead(m); setSel(null); }}>{t(`scaleHistory.read.${m}` as TranslationKey)}</button>
                ))}
              </div>
            </>
          )}
          {parsed.bad.map((b) => <span key={b} className="shv-ch bad">{t('scaleHistory.hint.bad', { word: b })}</span>)}
        </>
      ) : <span>{t('scaleHistory.hint.empty')}</span>}
      {hours && (
        <span className="shv-ch">
          {hours[0] === hours[1] ? t('scaleHistory.chip.hour', { h: hours[0] }) : t('scaleHistory.chip.hours', { a: hours[0], b: hours[1] })}
          <button type="button" aria-label={t('scaleHistory.hint.removeHour')} onClick={() => setHours(null)}>×</button>
        </span>
      )}
      {copied ? <span className="ky cp">{t('scaleHistory.copied', { v: copied.v })}</span> : (
        <span className="ky">
          <span><kbd>↑</kbd> <kbd>↓</kbd> {t('scaleHistory.key.choose')}</span>
          {selLine && <span><kbd>←</kbd> <kbd>→</kbd> {t('scale.field.gross')}／{t('scale.field.tare')}</span>}
          <span><kbd>Enter</kbd> {t('scaleHistory.key.copy')}</span>
        </span>
      )}
    </div>
  );

  // ── 時間軸 ──
  const shownIds = useMemo(() => new Set(ids.filter((x) => x.startsWith('r:')).map((x) => Number(x.slice(2)))), [ids]);
  const anyCondition = parsed.tokens.length > 0 || filter !== 'all';
  const showTip = (e: React.MouseEvent, text: string, value: string) => {
    const box = stripRef.current?.getBoundingClientRect();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (box) setTip({ text, value, left: Math.max(0, Math.min(box.width - 170, r.left + r.width / 2 - box.left - 60)) });
  };
  const stripNode = (() => {
    if (dash || !data) {
      return (
        <>
          <div className="shv-pl" />
          <div className="shv-hl">{Array.from({ length: 14 }, (_, i) => <span key={i}>{t('scaleHistory.hourLabel', { h: i + 6 })}</span>)}</div>
        </>
      );
    }
    if (data.from === data.to) {
      const d = data.from;
      const [h0, h1] = timelineHours(data.dayRows);
      const len = (h1 - h0) * 3600;
      const pct = (s: number) => Math.min(100, Math.max(0, ((s - h0 * 3600) / len) * 100));
      const nowSec = secOfDay(new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Tokyo' }).replace(' ', 'T'));
      const gaps = data.gaps[d] ?? [];
      return (
        <>
          <div className="shv-pl">
            <div className="shv-hrs">
              {Array.from({ length: h1 - h0 }, (_, i) => {
                const h = h0 + i;
                return <button type="button" key={h} className={`shv-hr ${hours && h >= hours[0] && h <= hours[1] ? 'on' : ''}`} aria-label={t('scaleHistory.chip.hour', { h })} onClick={() => pressHour(h)} />;
              })}
            </div>
            {gaps.map((g, i) => {
              const a = dayOf(g.from) === d ? secOfDay(g.from) : h0 * 3600;
              const b = dayOf(g.to) === d ? secOfDay(g.to) : h1 * 3600;
              return <i key={i} className="shv-of" style={{ left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%` }} />;
            })}
            {d === today && <><i className="shv-ft" style={{ width: `${100 - pct(nowSec)}%` }} /><i className="shv-now" style={{ left: `${pct(nowSec)}%` }} /></>}
            {data.dayRows.map((r) => {
              const look = rowLook(r);
              const height = Math.round(8 + (Math.min(r.value, 14500) / 14500) * 42);
              const on = carMode && cars.tickLit ? cars.tickLit(r)
                : !(anyCondition || hours) || shownIds.has(r.id) || (hours ? hourOf(r.tripStartedAt) >= hours[0] && hourOf(r.tripStartedAt) <= hours[1] && !anyCondition : false);
              const c = look.dot === 'un' ? 'un' : look.dot === 'gs' ? 'gs' : look.dot === 'pk' ? 'pk' : look.dot === 'ed' ? 'ed' : '';
              return (
                <button
                  type="button" key={r.id} className={`shv-tk ${c} ${on ? '' : 'dim'} ${sel === `r:${r.id}` ? 'sel' : ''}`}
                  style={{ left: `${pct(secOfDay(r.tripStartedAt))}%`, height }}
                  aria-label={`${hms(r.tripStartedAt)} ${kg(r.value)}kg`}
                  onMouseEnter={(e) => showTip(e, hm(r.startedAt), `${kg(r.value)} kg`)}
                  onMouseLeave={() => setTip(null)}
                  onClick={() => { noteSelect('tick'); setSel(`r:${r.id}`); setSheet(true); }}
                />
              );
            })}
          </div>
          <div className="shv-hl">
            {Array.from({ length: h1 - h0 }, (_, i) => {
              const h = h0 + i;
              return <span key={h} className={hours && h >= hours[0] && h <= hours[1] ? 'on' : ''}>{t('scaleHistory.hourLabel', { h })}</span>;
            })}
          </div>
        </>
      );
    }
    const first = data.from === '2000-01-01' ? (recordStart ?? Object.keys(counts).sort()[0] ?? data.to) : data.from;
    const days = eachDay(first, data.to).slice(-180);
    const max = Math.max(1, ...days.map((d) => counts[d] ?? 0));
    return (
      <>
        <div className="shv-pl shv-dys">
          <div className="shv-hrs">
            {days.map((d) => {
              const v = counts[d] ?? 0;
              const g = data.gaps[d] ?? [];
              const gm = g.reduce((a, b) => a + b.minutes, 0);
              return (
                <button
                  type="button" key={d} className="shv-hr" aria-label={`${mdw(d)} ${v}`} onClick={() => showDay(d)}
                  onMouseEnter={(e) => showTip(e, mdw(d), `${v}${g.length ? ` · ${t('scaleHistory.tip.gap', { m: gm })}` : ''}`)}
                  onMouseLeave={() => setTip(null)}
                >
                  {g.length > 0 && <i className="shv-dcap" />}
                  <span className={`shv-dbar ${debounced ? 'h' : ''}`} style={{ height: v ? Math.max(3, Math.round((v / max) * 44)) : 0 }} />
                </button>
              );
            })}
          </div>
        </div>
        <div className="shv-hl shv-hlclip">
          {days.map((d, i) => <span key={d} style={{ visibility: new Date(`${d}T00:00:00Z`).getUTCDay() === 1 || i === 0 ? 'visible' : 'hidden' }}>{md(d)}</span>)}
        </div>
      </>
    );
  })();

  // ── まとめ行 ──
  const legend = (
    <span className="shv-key">
      <span><i className="shv-dot" />{t('scaleHistory.legend.used')}</span>
      <span><i className="shv-dot ed" />{t('scaleHistory.legend.edited')}</span>
      <span><i className="shv-dot gs" />{t('scaleHistory.legend.guess')}</span>
      <span><i className="shv-dot un" />{t('scaleHistory.legend.unused')}</span>
      <span><i className="shv-dot pk" />{t('scaleHistory.legend.peak')}</span>
      <span><i className="shv-of shv-ofkey" />{t('scaleHistory.legend.gap')}</span>
    </span>
  );
  const summary = (() => {
    if (showSkeleton) return <span>{t('scaleHistory.sum.loading')}</span>;
    if (failed) return <span>{t('scaleHistory.sum.failed')}</span>;
    if (!data) return null;
    const parts: ReactNode[] = [];
    if (plan.slipNo !== null) {
      parts.push(<span key="a">{t('scaleHistory.sum.lines')} <b>{slipLines.length}</b></span>, <span key="b">{t('scaleHistory.sum.reads')} <b>{kg(slipReads.length)}</b></span>);
    } else {
      if (plan.plate !== null) parts.push(<span key="p">{t('scaleHistory.sum.lines')} <b>{kg(data.plate?.total ?? 0)}</b></span>);
      if (data.weight) {
        parts.push(<span key="w">{exactMode ? t('scaleHistory.sum.exact') : t('scaleHistory.sum.rows')} <b>{kg(data.weight.total)}</b></span>);
        if (data.weight.nearTotal) parts.push(<span key="n">{t('scaleHistory.sum.near')} <b>{kg(data.weight.nearTotal)}</b></span>);
      }
    }
    const allGaps = Object.values(data.gaps).flat();
    const gm = allGaps.reduce((a, b) => a + b.minutes, 0);
    return (
      <>
        {parts.flatMap((p, i) => (i ? [<span key={`s${i}`}>·</span>, p] : [p]))}
        <span>{plan.slipNo !== null && data.slip?.day ? mdw(data.slip.day) : whereText}</span>
        {plan.slipNo === null && purgeCover(trust?.purgedRanges, data.from, data.to) !== 'none' && <span>· {t('scaleHistory.sum.somePurged')}</span>}
        {allGaps.length > 0 && plan.slipNo === null && <span>· {t('scaleHistory.sum.gaps', { n: allGaps.length, t: gm >= 60 ? t('scaleHistory.dur.hmShort', { h: Math.floor(gm / 60), m: gm % 60 }) : t('scaleHistory.dur.m', { m: gm }) })}</span>}
      </>
    );
  })();

  // ── 一覧 ──
  const Dot = ({ d }: { d: RowDot }) => <i className={`shv-dot ${d}`} />;
  // 条件なしの時刻順では見出しを押して並べ替えられる（押すと並べ替えの一覧へ移る）
  const headCell = (k: 'tm' | 'w' | 'plate' | 'slip' | 'use', label: string, right = false) =>
    (cars.mode === 'plain' && !phone ? cars.timeSortBtn(k, label, right) : label);
  const tableHead = (
    <div className="shv-th">
      <span>{headCell('tm', (data ? data.from !== data.to : false) ? t('scaleHistory.th.dayTime') : t('scaleHistory.th.time'))}</span>
      <span className="r">{headCell('w', t('scaleHistory.th.weight'), true)}</span>
      <span className="cph">{t('scaleHistory.th.camPlate')}</span>
      <span className="pr">{headCell('slip', t('scaleHistory.sort.slip'))}<i>·</i>{headCell('plate', t('scaleHistory.th.slipPlate'))}</span>
      <span>{headCell('use', t('scaleHistory.th.how'))}</span>
    </div>
  );
  /** カメラが見た車（伝票の車番が無い行だけ一覧に出す・詳細の「証拠」には常に 1 行） */
  const camText = (r: ScaleHistoryRow): string | null => {
    const l = camLabel(r.cam);
    return l ? t(l.key, l.params) : null;
  };
  /** dim: 「显示」で出した畳み対象の読数（灰色・裁定 347〔仮番〕A） */
  const rowNode = (r: ScaleHistoryRow, showDate: boolean, prevDay: string | null, muted: boolean, dim = false) => {
    const look = rowLook(r);
    const id = `r:${r.id}`;
    const isWritten = written?.row.id === r.id;
    return (
      <div
        key={id} role="button" tabIndex={-1}
        className={`shv-row ${sel === id ? 'sel' : ''} ${muted ? 'mu' : ''} ${dim ? 'dm' : ''} ${showDate && prevDay && prevDay !== dayOf(r.startedAt) ? 'br' : ''}`}
        onClick={() => { noteSelect('reading'); setSel(id); setSheet(true); setCopied(null); }}
      >
        <span className="shv-t">{showDate && <small>{mdw(dayOf(r.startedAt))}</small>}{hms(r.startedAt)}</span>
        <span className={`shv-w ${r.kind === 'PEAK' ? 'pk' : ''}`}>{r.kind === 'PEAK' ? '〜' : ''}{kg(r.value)}<small>kg</small></span>
        <span className="shv-c"><CamPlate cam={r.cam} diff={!!diffCam(r.plate, r.cam, null)} t={t} /></span>
        <span className={`shv-n ${r.slipNo ? '' : 'e'}`}>
          {r.slipNo ? (r.slipVoid ? <s>{r.slipNo}</s> : r.slipNo) : '—'}{r.plate ? <small className="sp2"> · {r.plate}</small> : null}
        </span>
        <span className={`shv-s ${isWritten ? '' : look.warn ? 'un' : look.muted ? 'mu' : ''}`}>
          <Dot d={isWritten ? '' : look.dot} /><span>{isWritten ? t('scaleHistory.status.written', { label: written?.label ?? '' }) : statusText(r)}</span>
        </span>
      </div>
    );
  };
  const rowsWithTrip = (rows: readonly ScaleHistoryRow[], showDate: boolean) => {
    let prev: string | null = null;
    return rows.map((r, i) => {
      const mu = rows[i - 1]?.tripStartedAt === r.tripStartedAt || rows[i + 1]?.tripStartedAt === r.tripStartedAt;
      const node = rowNode(r, showDate, prev, mu);
      prev = dayOf(r.startedAt);
      return node;
    });
  };
  const cellNode = (l: ScaleHistorySlipLine, k: 'gross' | 'tare') => {
    const c = l[k];
    const on = sel === slipOf(l) && cell === k;
    return (
      <div className={`shv-cl ${on ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); noteSelect('cell'); setSel(slipOf(l)); setCell(k); setSheet(true); setCopied(null); }}>
        <em>{fieldName(k)}</em>
        <span className="shv-w">{kg(c.value)}<small>kg</small></span>
        <Dot d={cellDot(c)} />
      </div>
    );
  };
  const slipLineNode = (l: ScaleHistorySlipLine) => {
    const how = [l.gross.how, l.tare.how];
    const txt = l.isVoid ? 'void' : how.includes('EDITED') ? 'edited' : how.includes('GUESS') ? 'guess' : how.every((x) => x === 'TYPED') ? 'typed' : 'scale';
    return (
      <div key={slipOf(l)} className={`shv-sl ${sel === slipOf(l) ? 'sel' : ''}`} role="button" tabIndex={-1} onClick={() => { noteSelect('slip'); setSel(slipOf(l)); setSheet(true); setCopied(null); }}>
        <span className="shv-t"><small>{mdw(dayOf(l.at))}</small>{secOfDay(l.at) === 0 ? '' : hm(l.at)}</span>
        {cellNode(l, 'gross')}
        {cellNode(l, 'tare')}
        <span className="shv-n">{l.isVoid ? <s>{l.slipNo}</s> : l.slipNo}</span>
        <span className={`shv-s ${l.isVoid ? 'mu' : ''}`}><span>{t(`scaleHistory.line.${txt}` as TranslationKey)}</span></span>
      </div>
    );
  };

  const listNode = (() => {
    if (failed) {
      return (
        <div className="shv-em">
          <b>{t('scaleHistory.err.title')}</b>
          <p>{t(trust?.agentKnown ? 'scaleHistory.err.body' : 'scaleHistory.err.bodyServer', { at: trustAt ?? '—' })}</p>
          <button type="button" className="shv-bt" onClick={() => { setReload((n) => n + 1); void loadTrust(); }}>{t('scaleHistory.err.retry')}</button>
        </div>
      );
    }
    if (showSkeleton || !data) {
      return (
        <>
          {tableHead}
          {Array.from({ length: phone ? 7 : 14 }, (_, i) => (
            <div className="shv-row shv-sk" key={i} style={{ cursor: 'default' }}>
              <i style={{ width: `${60 + (i * 3) % 30}%` }} /><i style={{ width: '70%', marginLeft: '30%' }} /><i style={{ width: '60%', marginLeft: '40%' }} />
              <i style={{ width: '70%' }} /><i style={{ width: `${30 + (i * 7) % 40}%` }} />
            </div>
          ))}
        </>
      );
    }
    const a = data.from;
    const b = data.to;
    const purged = trust?.purgedRanges;
    const cover = purgeCover(purged, a, b);
    if (cover === 'all' && plan.slipNo === null) {
      return <div className="shv-em"><b>{t('scaleHistory.empty.purged', { day: a === b ? mdw(a) : `${md(a)}〜${md(b)}` })}</b><p>{t('scaleHistory.empty.purgedBody')}</p></div>;
    }
    if (recordStart && b < recordStart && plan.slipNo === null) {
      return (
        <div className="shv-em">
          <b>{t('scaleHistory.empty.before', { day: a === b ? mdw(a) : `${md(a)}〜${md(b)}` })}</b>
          {/* 前を消していれば「そこから始まった」は嘘になる */}
          <p>{t((purged ?? []).some((r) => r.to < recordStart) ? 'scaleHistory.empty.beforeBodyKept' : 'scaleHistory.empty.beforeBody', { day: `${Number(recordStart.slice(5, 7))}/${Number(recordStart.slice(8))}` })}</p>
          <button type="button" className="shv-bt" onClick={() => showDay(recordStart)}>{t('scaleHistory.empty.toStart')}</button>
        </div>
      );
    }
    const hasBad = parsed.bad.length > 0;
    if (plan.slipNo !== null && !data.slip?.found) {
      return <div className="shv-em"><b>{t('scaleHistory.empty.noSlip', { no: plan.slipNo })}</b><p>{t('scaleHistory.empty.noSlipBody')}</p></div>;
    }
    const staleUnknown = !!trust?.syncStale && !!trust.agentKnown && b === today;
    const unRow = staleUnknown && (
      <div className="shv-ofr un"><b>{t('scaleHistory.stale.row', { at: hm(trust?.lastSync) || '—' })}</b><span>{t('scaleHistory.stale.rowBody')}</span></div>
    );
    const nothing = !slipLines.length && !slipReads.length && !plateLines.length && !camRows.length && !weightRows.length && !nearRows.length;
    if (nothing) {
      if (hasBad && parsed.chips.length === 0 && parsed.amb === null) {
        return <div className="shv-em"><b>{t('scaleHistory.empty.bad', { word: parsed.bad.join(' ') })}</b><p>{t('scaleHistory.empty.badBody')}</p></div>;
      }
      const wider = widerRange(counts, rangeKey, today);
      const allGaps = Object.entries(data.gaps).flatMap(([, g]) => g);
      const gm = allGaps.reduce((x, y) => x + y.minutes, 0);
      return (
        <>
          {unRow}
          <div className="shv-em">
            <b>{t('scaleHistory.empty.title', { where: a === b ? mdw(a) : whereText })}</b>
            {staleUnknown && <p>{t('scaleHistory.empty.staleNote', { at: hm(trust?.lastSync) || '—' })}</p>}
            {allGaps.length > 0 && <p>{t('scaleHistory.empty.gapNote', { n: allGaps.length, m: gm })}</p>}
            {cover === 'some' && <p>{t('scaleHistory.sum.somePurged')}</p>}
            {wider ? (
              <>
                <p>{t('scaleHistory.empty.others', { n: kg(Object.values(counts).reduce((x, y) => x + y, 0)) })}</p>
                <button type="button" className="shv-bt" onClick={() => chooseRange(wider.key)}>{t('scaleHistory.empty.seeRange', { range: rangeLabel(wider.key), n: kg(wider.count) })}</button>
              </>
            ) : (debounced || hours || filter !== 'all') && <button type="button" className="shv-bt sub" onClick={clearAll}>{t('scaleHistory.clear')}</button>}
          </div>
        </>
      );
    }
    const anyRows = slipReads.length > 0 || camRows.length > 0 || weightRows.length > 0 || nearRows.length > 0 || (exactMode && !!data.weight);
    const multi = a !== b;
    const plateOther = plan.plate !== null && !plateLines.length && (data.plateAll?.total ?? 0) > 0 ? data.plateAll : null;
    const plateRange = plateOther ? widerRange(Object.fromEntries((plateOther.days ?? []).map((d) => [d, 1])), rangeKey, today) : null;
    return (
      <>
        {anyRows && !phone && tableHead}
        {unRow}
        {plan.slipNo !== null && (
          <>
            <div className={`shv-sh2 ${anyRows && !phone ? 'under' : ''}`}>{t('scaleHistory.chip.slip', { no: plan.slipNo })}<small>{data.slip?.day ? mdw(data.slip.day) : ''}{data.slip?.plate ? ` · ${t('scaleHistory.chip.plate', { no: data.slip.plate })}` : ''}</small></div>
            {slipLines.map(slipLineNode)}
            {slipReads.length > 0 && <div className={`shv-sh2 ${anyRows && !phone ? 'under' : ''}`}>{t('scaleHistory.sec.slipReads')}</div>}
            {rowsWithTrip(slipReads, false)}
          </>
        )}
        {plan.plate !== null && (plateLines.length > 0 || plateOther || parsed.amb === null) && (
          <>
            <div className={`shv-sh2 ${anyRows && !phone ? 'under' : ''}`}>
              {t('scaleHistory.chip.plate', { no: plan.plate })}
              <small>{plateLines.length ? t('scaleHistory.sec.plateSub', { n: kg(data.plate?.total ?? 0) }) : ''}</small>
            </div>
            {plateOther && (
              <div className="shv-ofr shv-ofplain">
                <b>{t('scaleHistory.sec.plateNone')}</b>
                <span>{t('scaleHistory.sec.plateOther', { n: kg(plateOther.total), day: plateOther.days?.length ? mdw(plateOther.days[0]) : '—' })}</span>
                {plateRange && <button type="button" className="shv-bt sub shv-btsm" onClick={() => chooseRange(plateRange.key)}>{t('scaleHistory.sec.seeIn', { range: rangeLabel(plateRange.key) })}</button>}
              </div>
            )}
            {plateLines.map(slipLineNode)}
          </>
        )}
        {camRows.length > 0 && (
          <>
            <div className={`shv-sh2 ${!phone ? 'under' : ''}`}>{t('scaleHistory.sec.camReads', { no: plan.plate ?? '' })}<small>{t('scaleHistory.sec.camReadsSub', { n: kg(camRows.length) })}</small></div>
            {rowsWithTrip(camRows, true)}
          </>
        )}
        {data.weight && exactMode && (
          <>
            <div className={`shv-sh2 ${!phone ? 'under' : ''}`}>{t('scaleHistory.sec.weight', { v: kg(plan.weight?.exact ?? 0) })}<small>{t('scaleHistory.sec.exactN', { n: kg(data.weight.total) })}</small></div>
            {rowsWithTrip(weightRows, true)}
            {nearRows.length > 0 && <div className={`shv-sh2 nr ${!phone ? 'under' : ''}`}>{t('scaleHistory.sec.near')}<small>{t('scaleHistory.sec.nearSub', { n: kg(data.weight.nearTotal) })}</small></div>}
            {rowsWithTrip(nearRows, true)}
          </>
        )}
        {data.weight && !exactMode && (() => {
          let prev: string | null = null;
          return listItems.map((it, i) => {
            if (it.type === 'gap') {
              return (
                <div className="shv-ofr" key={`g${i}`}>
                  <b>{t('scaleHistory.gap.row', { a: hm(it.gap.from), b: hm(it.gap.to) })}</b>
                  <span>{t('scaleHistory.gap.rowBody', { m: it.gap.minutes })}</span>
                </div>
              );
            }
            const nb = listItems[i - 1];
            const na = listItems[i + 1];
            const same = (o?: ListItem) => o?.type === 'row' && o.row.tripStartedAt === it.row.tripStartedAt;
            const node = rowNode(it.row, multi, prev, same(nb) || same(na), plainMode && fold.dim.has(it.row.id));
            prev = dayOf(it.row.startedAt);
            return node;
          });
        })()}
        {data.weight && (data.weight.total > weightRows.length || data.weight.nearTotal > nearRows.length) && (
          <button type="button" className="shv-more" onClick={() => setLimit((n) => n + PAGE)}>
            {t('scaleHistory.more', { n: kg(data.weight.total - weightRows.length + data.weight.nearTotal - nearRows.length) })}
          </button>
        )}
      </>
    );
  })();

  // ── 詳しく ──
  const copyBtn = (k: string, v: string | number, label?: string) => (
    <button type="button" className="shv-bt sub" onClick={() => copy(k, v)}>{copied?.k === k ? t('scaleHistory.copiedShort') : (label ?? t('scaleHistory.copy'))}</button>
  );
  const closeBtn = phone && <button type="button" className="shv-x" onClick={() => setSheet(false)}>{t('scaleHistory.close')}</button>;
  const cellDetail = (l: ScaleHistorySlipLine, k: 'gross' | 'tare', c: ScaleHistoryCell) => (
    <>
      <span className="lb">{fieldName(k)}</span>
      <strong>{kg(c.value)}<small>kg</small></strong>
      {copyBtn(k, c.value)}
      <div className="sub2">
        <Dot d={cellDot(c)} />
        {c.how === 'SCALE' && <>{t('scaleHistory.cell.scale')} {c.readingId && c.readingAt && <button type="button" className="shv-lk shv-lk0" onClick={() => goReading(c.readingId as number, c.readingAt as string)}>{t('scaleHistory.cell.reading', { at: hms(c.readingAt) })} ›</button>}</>}
        {c.how === 'EDITED' && <>{t('scaleHistory.cell.edited', { v: kg(c.readingValue ?? 0) })} {c.readingId && c.readingAt && <button type="button" className="shv-lk shv-lk0" onClick={() => goReading(c.readingId as number, c.readingAt as string)}>{t('scaleHistory.cell.readingShort')} ›</button>}</>}
        {c.how === 'GUESS' && <>{t('scaleHistory.cell.guess')} {c.readingId && c.readingAt && <button type="button" className="shv-lk shv-lk0" onClick={() => goReading(c.readingId as number, c.readingAt as string)}>{t('scaleHistory.cell.guessLink', { at: hm(c.readingAt), v: kg(c.readingValue ?? 0) })} ›</button>}</>}
        {c.how === 'TYPED' && t('scaleHistory.cell.typed')}
        {takeModeSuffix(c.takeMode, t)}
      </div>
    </>
  );
  const detailNode = (() => {
    if (failed || showSkeleton) return <p className="ph0">{failed ? t('scaleHistory.detail.failed') : t('scaleHistory.detail.pick')}</p>;
    if (selLine) {
      return (
        <>
          {closeBtn}
          <div>
            <b className="shv-dno">No.{selLine.slipNo}</b>{selLine.isVoid && <> <span className="shv-bg">{t('scaleHistory.detail.void')}</span></>}
            <div className="shv-note">{mdw(dayOf(selLine.at))} · {t('scaleHistory.chip.plate', { no: selLine.plate ?? '—' })} · {t('scaleHistory.detail.line', { n: selLine.lineNo })}</div>
          </div>
          <div className="shv-2">
            {cellDetail(selLine, 'gross', selLine.gross)}
            {cellDetail(selLine, 'tare', selLine.tare)}
          </div>
        </>
      );
    }
    if (!selRow) return <p className="ph0">{t('scaleHistory.detail.pick')}</p>;
    const r = selRow;
    const blocked = writeBlockedBy(r);
    const look = rowLook(r);
    const isWritten = written?.row.id === r.id;
    const offDay = r.endedAt && dayOf(r.endedAt) !== dayOf(r.tripStartedAt) ? `${md(dayOf(r.endedAt))} ` : '';
    const sec = secondsOnScale(r);
    const writeLabel = blocked === 'peak' ? t('scaleHistory.write.peak')
      : blocked === 'used' ? (r.slipNo ? t('scaleHistory.write.usedNo', { no: r.slipNo }) : t('scaleHistory.write.used'))
        : blocked === 'zero' ? t('scaleHistory.write.zero')
          : !writeTarget?.label ? t('scaleHistory.write.noCell') : written ? t('scaleHistory.write.onlyOne') : t('scaleHistory.write.go');
    const canWrite = !blocked && !!writeTarget?.label && !written && !writing;
    return (
      <>
        {closeBtn}
        <div className={`shv-big ${r.kind === 'PEAK' ? 'pk' : ''}`}>
          <strong>{r.kind === 'PEAK' ? '〜' : ''}{kg(r.value)}<small>kg</small></strong>
          {copyBtn('w', r.value)}
        </div>
        {writeTarget && !phone && (
          <div className="shv-ws">
            {isWritten ? (
              <>
                <div>{writeErr ? t(writeErr) : t('scaleHistory.write.done', { label: written?.label ?? '' })}</div>
                <button type="button" className="shv-bt sub" disabled={writing} onClick={undoWrite}>{t('scaleHistory.write.undo')}</button>
              </>
            ) : (
              <>
                <b>{t('scaleHistory.write.title')}</b>{writeTarget.label && `（${writeTarget.label}）`}
                <button type="button" className="shv-bt" disabled={!canWrite} onClick={() => writeIn(r)}>{writeLabel}</button>
                <div className="shv-note">{writeErr ? t(writeErr) : t('scaleHistory.write.note')}</div>
              </>
            )}
          </div>
        )}
        <CamPlateBox cam={r.cam} diff={!!diffCam(r.plate, r.cam, null)} t={t} withDay={!!data && data.from !== data.to} />
        <div className="shv-sec">
          <h5>{t('scaleHistory.th.slip')}</h5>
          {(r.status === 'USED' || r.status === 'EDITED') && r.slipNo ? (
            <>
              <div><b>No.{r.slipVoid ? <><s>{r.slipNo}</s> {t('scaleHistory.detail.void')}</> : r.slipNo}</b>{'\u3000'}{r.lineNo ? `${t('scaleHistory.detail.line', { n: r.lineNo })} ` : ''}{fieldName(r.field)}{r.plate ? `\u3000${t('scaleHistory.chip.plate', { no: r.plate })}` : ''}</div>
              {r.status === 'EDITED' && <p className="shv-note"><Dot d="ed" /> {t('scaleHistory.detail.editedNote', { a: kg(r.value), b: kg(r.slipValue ?? 0) })}</p>}
              <button type="button" className="shv-lk" onClick={() => goSlip(r.slipNo as number)}>{t('scaleHistory.detail.seeSlip')} ›</button>
            </>
          ) : r.status === 'GUESS' && r.slipNo ? (
            <>
              <div><Dot d="gs" /> {t('scaleHistory.detail.guess', { no: r.slipNo, field: fieldName(r.field) })}</div>
              <p className="shv-note">{t('scaleHistory.detail.guessNote')}</p>
              <button type="button" className="shv-lk" onClick={() => goSlip(r.slipNo as number)}>{t('scaleHistory.detail.seeSlipShort')} ›</button>
            </>
          ) : r.kind === 'PEAK' ? (
            <>
              <div>{t('scaleHistory.detail.peak')}</div>
              <p className="shv-note">{t('scaleHistory.detail.peakNote')}</p>
            </>
          ) : <div><Dot d={look.dot} /> {statusText(r)}</div>}
        </div>
        <ScaleWeightCurve row={r} t={t} />
        {/* 在秤上の秒数・記録番号などは一覧から外して、ここへ畳んで残す（裁定 347〔仮番〕・一押しで開く） */}
        <details className="shv-sec shv-evd">
          <summary>{t('scaleHistory.detail.evidence')} <small>{t('scaleHistory.evidence.hint')}</small></summary>
          <dl className="shv-ev">
            <dt>{t('scaleHistory.ev.on')}</dt><dd>{mdw(dayOf(r.tripStartedAt))} {hms(r.tripStartedAt)}</dd>
            <dt>{t('scaleHistory.ev.stable')}</dt><dd>{r.kind === 'PEAK' ? t('scaleHistory.ev.notStable') : hms(r.startedAt)}</dd>
            <dt>{t('scaleHistory.ev.off')}</dt><dd>{r.endedAt ? `${offDay}${hms(r.endedAt)}` : t('scaleHistory.onScaleNow')}</dd>
            <dt>{t('scaleHistory.ev.duration')}</dt><dd>{sec === null ? '—' : dur(sec)}</dd>
            <dt>{t('scaleHistory.ev.cam')}</dt><dd>{camFullText(r.cam) ?? camText(r) ?? '—'}</dd>
            <dt>{t('scaleHistory.ev.machine')}</dt><dd>{r.agentId ?? '—'}</dd>
            <dt>{t('scaleHistory.ev.no')}</dt><dd>{r.id}</dd>
            {r.clockSkewMs != null && Math.abs(r.clockSkewMs) >= 5000 && <><dt>{t('scaleHistory.ev.skew')}</dt><dd>{t('scaleHistory.ev.skewV', { s: Math.round(r.clockSkewMs / 1000) })}</dd></>}
          </dl>
        </details>
        <div className="shv-sec">
          <h5>{t('scaleHistory.detail.video')}</h5>
          <div className="shv-ln"><span>{hms(r.tripStartedAt)}</span>{copyBtn('t', hms(r.tripStartedAt))}</div>
          <p className="shv-note">{t('scaleHistory.detail.videoNote')}</p>
        </div>
      </>
    );
  })();

  const search = (
    <div className="shv-qw">
      <input
        ref={inputRef} className="shv-q" value={q} autoComplete="off" aria-label={t('scaleHistory.search')}
        placeholder={t(phone ? 'scaleHistory.placeholderShort' : 'scaleHistory.placeholder')}
        onChange={(e) => { setQ(e.target.value); resetView(); setCopied(null); }}
      />
      <button type="button" className={`shv-qx ${q ? 'show' : ''}`} aria-label={t('scaleHistory.clearWord')} onClick={() => typeQ('')}>×</button>
    </div>
  );
  // 幅は「この言語で一番長い姿」（接続中＋5 桁・未確認・不明）で決める。読み値や接続の状態が変わっても
  // 隣の「返回开单」や確かさの行を 1px も動かさない（裁定 111）。見えない写しを同じ升目に重ねて幅だけ取る
  const liveOn = (v?: string) => `${t('scaleHistory.live.on')}${v != null ? ` · ${t('scaleHistory.live.now', { v })}` : ''}`;
  const liveSizes = [liveOn(phone ? undefined : kg(88888)), t('scaleHistory.live.off'), t('scaleHistory.live.unknown')];
  const live = (
    <span className="shv-live">
      {trustFailed ? <i className="gr" /> : !trust ? <i className="gr" /> : trust.connected ? <i /> : <i className="wn" />}
      <span className="lv">
        <span>{trustFailed ? t('scaleHistory.live.unknown')
          : !trust ? '…'
            : trust.connected ? liveOn(!phone && trust.liveValue != null ? kg(trust.liveValue) : undefined)
              : t('scaleHistory.live.off')}</span>
        {liveSizes.map((s, i) => <span key={i} className="sz" aria-hidden="true">{s}</span>)}
      </span>
    </span>
  );
  const dirty = !!q || !!hours || filter !== 'all' || rangeKey !== 'today';
  const trustBtn = (
    <button type="button" className={`shv-tr ${isTrustWarn(ts) ? 'wn' : ''}`} onClick={(e) => { e.stopPropagation(); setTrustOpen((v) => !v); setCalOpen(false); }}>{trustNode}</button>
  );

  const rootProps = {
    className: `shv ${phone ? 'shv-ph' : ''}`,
    ...(dark ? { 'data-dark': '' } : {}),
    'data-testid': 'scale-history',
    onKeyDown,
    onClick: () => {
      if (calOpen) setCalOpen(false);
      if (trustOpen) setTrustOpen(false);
      cars.closePop();
      if (!phone && !panel) inputRef.current?.focus({ preventScroll: true });
    },
  };

  if (phone) {
    const warn = isTrustWarn(ts);
    const rangeNow = data?.jumpDay ? mdw(data.jumpDay)
      : rangeKey === 'pick' ? (pick ? (pick.from === pick.to ? mdw(pick.from) : `${md(pick.from)}〜${md(pick.to)}`) : rangeLabel('pick'))
        : rangeLabel(rangeKey);
    const closeSheet = () => { setPhSheet(null); setCalOpen(false); };
    const busyHint = !!data?.jumpDay || parsed.tokens.length > 0 || !!hours;
    return (
      <div {...rootProps}>
        <div className="shv-head">
          <h3>{t('nav.menu.scaleHistory')}</h3>
          {/* 「!」は席を常に取る（出た時に題名を押し縮めない・裁定 111） */}
          <button type="button" className={`shv-livebtn ${warn ? 'wn' : ''}`} aria-expanded={trustOpen}
            onClick={(e) => { e.stopPropagation(); setTrustOpen((v) => !v); setCalOpen(false); }}>
            {live}<em className={warn ? '' : 'z'} aria-hidden={!warn}>!</em>
          </button>
        </div>
        {/* 頂上の 2 つの数は手機では頭の下に 1 行で常に置く（頭に並べると 375px で横に溢れる） */}
        {cars.topNode}
        {trustPop}
        <div className="shv-phr">
          <button type="button" className={`shv-phb ${phSheet === 'range' ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); setTrustOpen(false); cars.closePop(); setPhSheet('range'); }}>
            {rangeNow} ▾
          </button>
          <div className="shv-f shv-sr">{search}</div>
          <button type="button" className={`shv-phb ${picked ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); setTrustOpen(false); cars.closePop(); setPhSheet('filter'); }}>
            {t('scaleHistory.ph.filter')}<i className={picked ? '' : 'z'}>{picked}</i>
          </button>
        </div>
        <div className="shv-sc">{cars.barNode}</div>
        {cars.condNode}
        {cars.phonePop}
        <button type="button" className="shv-tlb" aria-expanded={tlOpen} onClick={() => setTlOpen((v) => !v)}>
          <span>{t('scaleHistory.ph.timeline')}</span><span>{t(tlOpen ? 'scaleHistory.ph.shut' : 'scaleHistory.ph.open')}</span>
        </button>
        <div className="shv-tl" hidden={!tlOpen}><div className="in"><div ref={stripRef}>{stripNode}</div></div></div>
        {busyHint ? hintNode : <div className="shv-sum">{summary}</div>}
        {/* 畳みの知らせと「显示」は一覧の頭の 1 行（一覧の中なので外の物は動かない・裁定 111） */}
        <div className="shv-list" ref={listRef}>
          {carMode ? cars.listNode : <>{foldBody && <div className="shv-phfd" data-testid="shv-fold">{foldBody}</div>}{listNode}</>}
        </div>
        {phSheet && (
          <div className="shv-shw" onClick={closeSheet}>
            <div className="shv-phs" onClick={(e) => e.stopPropagation()}>
              <div className="shv-phsh">
                <b>{t(phSheet === 'range' ? 'scaleHistory.ph.range' : 'scaleHistory.ph.filterTitle')}</b>
                <button type="button" className="shv-x" onClick={closeSheet}>{t('scaleHistory.ph.done')}</button>
              </div>
              {phSheet === 'range' ? (
                <div className="shv-relpop">{rangeSeg}{calendar}</div>
              ) : (
                <>
                  <span className="shv-phl">{t('scaleHistory.weightLabel')}</span>
                  {ladder}
                  <span className="shv-phl">{t('scaleHistory.ph.reads')}</span>
                  {filterSeg}
                </>
              )}
            </div>
          </div>
        )}
        {sheet && sel && (
          <div className="shv-shw" onClick={() => setSheet(false)}>
            <div className="shv-d" onClick={(e) => e.stopPropagation()}>{cars.detailNode ?? detailNode}</div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div {...rootProps}>
      {/* 頭の 1 行: 標題・日付・探す・頂上の 2 つの数・確かさ・秤・戻る（裁定 347〔仮番〕・D 稿 HAU5） */}
      <div className="shv-head shv-head1">
        <h3>{t('nav.menu.scaleHistory')}</h3>
        {headDate}
        {search}
        {cars.topNode}
        {trustBtn}
        {live}
        {onBack
          ? <button type="button" className="shv-back" onClick={onBack}>{t('scaleHistory.back')}</button>
          : isAdmin && <button type="button" className="shv-gear" onClick={() => setPanel(true)}>{t('scaleHistory.admin.title')}</button>}
      </div>
      {trustPop}
      {hintNode}
      <div className="shv-f shv-lf">
        {cars.barNode}
        <span className="shv-ml" />
        {/* 畳んだ読数の数と「显示」。席は常に取る（押した物だけ変わる・裁定 111） */}
        <span className="shv-hid" data-testid="shv-fold">{foldBody}</span>
        <button type="button" className="shv-clr" disabled={!dirty} onClick={clearAll}>{t('scaleHistory.clear')} <span className="shv-esc">Esc</span></button>
      </div>
      {cars.condNode}
      {tlOpen && (
        <div className="shv-tl" ref={stripRef}>
          {stripNode}
          <div className="shv-tip" style={{ visibility: tip ? 'visible' : 'hidden', left: tip?.left ?? 0 }}>{tip?.text}<b>{tip?.value}</b></div>
        </div>
      )}
      <div className="shv-sum">
        {summary}
        <span className="shv-ml" />
        {!carMode && legend}
        <button type="button" className={`shv-new ${fresh ? 'show' : ''}`} onClick={takeFresh}>{t('scaleHistory.fresh', { n: fresh })}</button>
      </div>
      <div className="shv-body">
        <div className="shv-list" ref={listRef}>{carMode ? cars.listNode : listNode}</div>
        <div className="shv-d">{cars.detailNode ?? detailNode}</div>
      </div>
      {panel && (
        <ScaleHistoryAdminPanel
          today={today} recordStart={recordStart} onClose={() => setPanel(false)}
          onChanged={() => { setReload((n) => n + 1); void loadTrust(); }}
        />
      )}
    </div>
  );
}
