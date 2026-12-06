import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { scaleHistoryApi, type ScaleHistoryGap, type ScaleHistoryRow } from '../../api/scaleHistory';
import type { TranslationKey } from '../../i18n/types';
import type { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import { useOrderShortcutStore } from '../../stores/useOrderShortcutStore';
import { buildHistoryUrl } from '../../utils/historyLinks';
import { actionForEvent, comboParts, isScaleHistoryAction, type ShortcutActionId } from '../../utils/orderShortcuts';
import { traceUsage } from '../../utils/pcTrace/usageTrace';
import { HEAVY_KG, hm, hms, secondsOnScale } from '../../utils/scaleHistoryQuery';
import { camFullText, camLabel, camSwapped, shownTripCam } from '../../utils/scaleCamPlate';
import CamPlate, { CamPlateBox } from './CamPlate';
import type { ScaleHistoryCam } from '../../api/scaleHistory';
import {
  CAR_STATUSES, camDiffCount, COND_STORAGE_KEY, QUICK_CHIPS, TOP_STATUSES, allChipIsPlain, applyQuickChip, moreBadge, onlyStatus, onlyStatusOn, quickChipCounts, quickChipOn, DEFAULT_CAR_SORT, DEFAULT_TIME_SORT, WEIGHT_PRESETS, carList, clearMore, customerOptions, cycleWeightSort,
  effectiveCond, emptyCond, eventList, eventsOf, hasCond, isDefaultSort, kindIdle, listMode, moreCount, nextSort, normalizeTrucks, parseSaved,
  parseTon, plateVisits, recentItems, reverseSort, serializeSaved, sortCars, sortEvents, statusCounts, summarize, toggleCust, toggleStatus, tonText,
  tripCopyText, weightIdle,
  type CarItem, type CarSortKey, type CarStatus, type Cond, type Leg, type ListMode, type PlateVisits, type QuickChip, type ScaleEvent, type Sort, type TimeSortKey,
  eventHowText, type Trip, type ViewKind,
} from '../../utils/scaleHistoryFilter';

/**
 * 大秤記録頁の「車ごと／時刻順」・状態の 5 釦・絞り込み・並べ替え（裁定 247・248〔仮番〕・D 稿 JDwL45hadqjVC9atzzwkBs）。
 * 判定は utils/scaleHistoryFilter.ts。ここは状態と描画だけ。客の名前は画面にだけ出す（保存・記録には入れない）。
 */

type T = ReturnType<typeof useI18n>['t'];

export interface ScaleCarsOpts {
  t: T;
  kg: (n: number) => string;
  mdw: (d: string) => string;
  phone: boolean;
  /** 検索語・重さ梯子・時刻帯が掛かっている（今までの検索の一覧を出す） */
  searching: boolean;
  from: string;
  to: string;
  today: string;
  reload: number;
  onRetry: () => void;
  /** 繋がらないときの本文（最後に確認できた時刻入り） */
  errBody: string;
  /** その日の読み（1 日のときだけ）。秤の上にいた秒数と「外した小読み」の数に使う */
  dayRows: readonly ScaleHistoryRow[];
  gaps: readonly ScaleHistoryGap[];
  sel: string | null;
  setSel: (id: string | null) => void;
  openSheet: () => void;
  noteSelect: (what: string) => void;
  copy: (k: string, v: string | number, shown?: string) => void;
  copied: { k: string; v: string } | null;
  /** 開単中の車番（開単から開いたとき） */
  curPlate: string | null;
  inSlip: boolean;
  /** 「更多▾」の下段に足す物（時刻順の吨位・读数・时间轴。手機は別の層なので渡さない） */
  popExtra?: ReactNode;
  /** popExtra の中で効いている数（「更多▾」の数へ足す） */
  extraBadge?: number;
  /** 時刻順で「全部称重」を押すと素の一覧になるとき、その一覧に出る行数（畳んだ後。全部読み込めていなければ「N+」） */
  plainAll?: string | null;
  /** 快捷键: 畳んだ読数を出す／しまう・时间轴を開く／閉じる（画面が持つ状態） */
  onShowAll?: () => void;
  onTimeline?: () => void;
}

export interface ScaleCars {
  mode: ListMode;
  barNode: ReactNode;
  /** 頂上の 2 つの数（对不上 N 张・空车偏轻 N 车）。全部のデータで数え、押すとその状態だけ（12-05「留在顶部」） */
  topNode: ReactNode;
  condNode: ReactNode;
  /** 手機では浮き層を一覧の外に置く（横に流れる行の中では切れる） */
  phonePop: ReactNode;
  listNode: ReactNode;
  detailNode: ReactNode | null;
  ids: string[];
  rows: readonly ScaleHistoryRow[];
  onKey: (e: React.KeyboardEvent) => boolean;
  closePop: () => void;
  timeSortBtn: (k: TimeSortKey, label: string, right?: boolean) => ReactNode;
  /** 条件が効いているとき、時間軸の点を灯すか（null＝条件なし・全部灯す）。D 稿「合わない点は淡く・位置は変えない」 */
  tickLit: ((r: ScaleHistoryRow) => boolean) | null;
}

const ST_LABEL: Record<CarStatus, TranslationKey> = {
  diff: 'scaleHistory.st.diff', noslip: 'scaleHistory.st.noslip', light: 'scaleHistory.st.light', wait: 'scaleHistory.st.wait', ok: 'scaleHistory.st.ok',
};
const ST_UNIT: Record<CarStatus, TranslationKey> = {
  diff: 'scaleHistory.st.unit.diff', noslip: 'scaleHistory.st.unit.noslip', light: 'scaleHistory.st.unit.light', wait: 'scaleHistory.st.unit.wait', ok: 'scaleHistory.st.unit.ok',
};
const ST_TIP: Record<CarStatus, TranslationKey> = {
  diff: 'scaleHistory.st.tip.diff', noslip: 'scaleHistory.st.tip.noslip', light: 'scaleHistory.st.tip.light', wait: 'scaleHistory.st.tip.wait', ok: 'scaleHistory.st.tip.ok',
};
const ST_ACTION: Record<CarStatus, ShortcutActionId> = {
  diff: 'shFilterDiff', noslip: 'shFilterNoslip', light: 'shFilterLight', wait: 'shFilterWait', ok: 'shFilterOk',
};
const QUICK_LABEL: Record<QuickChip, TranslationKey> = {
  all: 'scaleHistory.quick.all', noslip: 'scaleHistory.quick.noslip', camdiff: 'scaleHistory.quick.camdiff',
};
const QUICK_TIP: Record<QuickChip, TranslationKey> = {
  all: 'scaleHistory.quick.tip.all', noslip: 'scaleHistory.st.tip.noslip', camdiff: 'scaleHistory.cam.diffTip',
};
const QUICK_ACTION: Record<QuickChip, ShortcutActionId> = { all: 'shQuickAll', noslip: 'shQuickNoslip', camdiff: 'shQuickCamDiff' };
const TOP_ACTION: Partial<Record<CarStatus, ShortcutActionId>> = { diff: 'shOnlyDiff', light: 'shOnlyLight' };
const VIEW_LABEL: Record<ViewKind, TranslationKey> = { car: 'scaleHistory.car.view.car', time: 'scaleHistory.car.view.time' };
const SORT_NAME: Record<CarSortKey | TimeSortKey, TranslationKey> = {
  plate: 'scaleHistory.sort.plate', inT: 'scaleHistory.sort.inT', outT: 'scaleHistory.sort.outT', gross: 'scaleHistory.sort.gross',
  tare: 'scaleHistory.sort.tare', net: 'scaleHistory.sort.net', use: 'scaleHistory.sort.use', tm: 'scaleHistory.sort.tm',
  w: 'scaleHistory.sort.w', slip: 'scaleHistory.sort.slip',
};
type DirKind = 'time' | 'w' | 'n' | 'q' | 'use';
const SORT_DIR: Record<CarSortKey | TimeSortKey, DirKind> = {
  plate: 'n', inT: 'time', outT: 'time', gross: 'w', tare: 'w', net: 'q', use: 'use', tm: 'time', w: 'w', slip: 'n',
};
const DIR_LABEL: Record<DirKind, [TranslationKey, TranslationKey]> = {
  time: ['scaleHistory.sort.asc.time', 'scaleHistory.sort.desc.time'],
  w: ['scaleHistory.sort.asc.w', 'scaleHistory.sort.desc.w'],
  n: ['scaleHistory.sort.asc.n', 'scaleHistory.sort.desc.n'],
  q: ['scaleHistory.sort.asc.q', 'scaleHistory.sort.desc.q'],
  use: ['scaleHistory.sort.asc.use', 'scaleHistory.sort.desc.use'],
};
const PRESET_LABEL: TranslationKey[] = ['scaleHistory.pop.p0', 'scaleHistory.pop.p1', 'scaleHistory.pop.p2'];

const EMPTY_TRIPS: Trip[] = [];
const EMPTY_ROWS: ScaleHistoryRow[] = [];
const SKELETON = 12;
/** 車番の履歴は直近 1 年を見る（後端の 200 行で切れる） */
const PLATE_DAYS = 366;

const readSaved = () => {
  let raw: string | null = null;
  try { raw = localStorage.getItem(COND_STORAGE_KEY); } catch { /* 読めない PC は既定で動く */ }
  return parseSaved(raw);
};
/** JST の壁時計 ISO（「最近 30 分」・まとめの時刻） */
const nowJst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 19);
const minusDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() - n);
  return x.toISOString().slice(0, 10);
};
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

const CopyIcon = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <rect x="6.5" y="6.5" width="10" height="11" rx="2" />
    <path d="M13.5 6.5V4.5a2 2 0 0 0-2-2h-6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1" />
  </svg>
);

export function useScaleCars(o: ScaleCarsOpts): ScaleCars {
  const { t, kg, mdw, phone, searching, from, to, today, reload, sel } = o;
  const multi = from !== to;

  // ───── 見方・条件・並び（同じ PC に残す。日付は残さない） ─────
  const [init] = useState(readSaved);
  const [view, setViewRaw] = useState<ViewKind>(init.saved.view);
  const [cond, setCondRaw] = useState<Cond>(init.saved.cond);
  const [sc, setScRaw] = useState<Sort<CarSortKey>>(init.saved.sc);
  const [stt, setSttRaw] = useState<Sort<TimeSortKey>>(init.saved.stt);
  const [restored, setRestored] = useState(init.restored);
  const [popOpen, setPopOpen] = useState(false);
  const [custQ, setCustQ] = useState('');
  const [loT, setLoT] = useState(tonText(init.saved.cond.wlo));
  const [hiT, setHiT] = useState(tonText(init.saved.cond.whi));
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try { localStorage.setItem(COND_STORAGE_KEY, serializeSaved({ view, cond, sc, stt })); } catch { /* 残せなくても画面は動く */ }
  }, [view, cond, sc, stt]);

  const note = (what: string, by: 'key' | 'mouse') => traceUsage('SCALE_HISTORY_FILTER', { what, by, view }, o.inSlip);
  const setCond = (c: Cond, what: string, by: 'key' | 'mouse' = 'mouse') => { setCondRaw(c); setRestored(false); note(what, by); };
  const setView = (v: ViewKind, by: 'key' | 'mouse' = 'mouse') => { if (v === view) return; setViewRaw(v); note(`view:${v}`, by); };
  const setSc = (s: Sort<CarSortKey>, by: 'key' | 'mouse' = 'mouse') => { setScRaw(s); setRestored(false); note(`sort:${s.k}`, by); };
  const setStt = (s: Sort<TimeSortKey>, by: 'key' | 'mouse' = 'mouse') => { setSttRaw(s); setRestored(false); note(`sort:${s.k}`, by); };
  const setWeight = (lo: number | null, hi: number | null, what = 'weight') => {
    setLoT(tonText(lo)); setHiT(tonText(hi));
    setCond({ ...cond, wlo: lo, whi: hi }, what);
  };
  const clear = (by: 'key' | 'mouse' = 'mouse') => { setLoT(''); setHiT(''); setCustQ(''); setCond(emptyCond(), 'clear', by); };

  // ───── 車ごとの束を読む（期間が変わったときと「読み直す」） ─────
  const [truck, setTruck] = useState<{ span: string; trips: Trip[]; rows: ScaleHistoryRow[]; clamped: boolean } | null>(null);
  const [failedSpan, setFailedSpan] = useState<string | null>(null);
  const span = `${from}|${to}|${reload}`;
  useEffect(() => {
    const ac = new AbortController();
    const p = from === to
      ? scaleHistoryApi.trucks(from, ac.signal).then((d) => ({ days: [d], clamped: false }))
      : scaleHistoryApi.trucksRange(from, to, ac.signal).then((r) => ({ days: r.days ?? [], clamped: !!r.clamped }));
    p.then((r) => {
      if (ac.signal.aborted) return;
      setTruck({ span, ...normalizeTrucks(r.days), clamped: r.clamped });
      setFailedSpan(null);
    }).catch(() => { if (!ac.signal.aborted) setFailedSpan(span); });
    return () => ac.abort();
  }, [from, to, span]);
  const ready = truck?.span === span;
  const failed = failedSpan === span;
  const trips = truck?.trips ?? EMPTY_TRIPS;
  const rows = truck?.rows ?? EMPTY_ROWS;

  const mode = listMode({ searching, view, cond, sort: stt });
  const counts = useMemo(() => statusCounts(trips, rows, cond, view), [trips, rows, cond, view]);
  const camDiffN = useMemo(() => camDiffCount(trips, cond, view), [trips, cond, view]);
  const quick = useMemo(() => quickChipCounts(trips, rows, cond, view), [trips, rows, cond, view]);
  /** 頂上の 2 つの数・右欄のまとめ。条件・畳みに関係なく全部で数える（硬约束 e） */
  const day = useMemo(() => summarize(trips, rows), [trips, rows]);
  const car = useMemo(() => carList(trips, rows, cond), [trips, rows, cond]);
  const carItems = useMemo(() => sortCars(car.items, sc), [car, sc]);
  const events = useMemo(() => eventsOf(trips, rows), [trips, rows]);
  const evItems = useMemo(() => sortEvents(eventList(events, cond), stt), [events, cond, stt]);
  const showRecent = o.inSlip && !multi && from === today && mode === 'car';
  const recent = useMemo(() => (showRecent ? recentItems(trips, rows, nowJst()) : []), [showRecent, trips, rows]);
  const custNames = useMemo(() => new Map(customerOptions(trips, '').map((c) => [c.key, c.name])), [trips]);
  const custOpts = useMemo(() => customerOptions(trips, custQ), [trips, custQ]);
  const tripBySel = useMemo(() => new Map(trips.map((x) => [`t:${x.key}`, x])), [trips]);

  const ids = useMemo(() => {
    if (mode === 'car') return [...new Set([...recent.map((i) => i.key), ...carItems.map((i) => i.key)])];
    if (mode === 'events') return evItems.map((e) => e.key);
    return [];
  }, [mode, recent, carItems, evItems]);

  const tickLit = useMemo<((r: ScaleHistoryRow) => boolean) | null>(() => {
    if ((mode !== 'car' && mode !== 'events') || !effectiveCond(cond, view)) return null;
    const keys = new Set<string>();
    const rowIds = new Set<number>();
    if (mode === 'car') {
      for (const it of car.items) {
        if (it.type === 'trip') it.trip.slipIds.forEach((id) => keys.add(String(id)));
        else rowIds.add(it.row.id);
      }
      return (r) => (r.slipId != null ? keys.has(String(r.slipId)) : rowIds.has(r.id));
    }
    for (const e of evItems) {
      if (e.trip && e.role) e.trip.slipIds.forEach((id) => keys.add(`${id}:${e.role}`));
      else if (e.row) rowIds.add(e.row.id);
    }
    return (r) => (r.slipId != null ? keys.has(`${r.slipId}:${r.field ?? ''}`) : rowIds.has(r.id));
  }, [mode, cond, view, car, evItems]);

  // ───── 車番の履歴 ─────
  const plateSel = sel?.startsWith('p:') ? sel.slice(2) : null;
  const [ph, setPh] = useState<{ plate: string; data: PlateVisits | null; failed: boolean } | null>(null);
  const [phShow, setPhShow] = useState(10);
  useEffect(() => {
    if (!plateSel) return;
    const ac = new AbortController();
    scaleHistoryApi.byPlate(Number(plateSel), minusDays(today, PLATE_DAYS), today, ac.signal)
      .then((r) => { if (!ac.signal.aborted) setPh({ plate: plateSel, data: plateVisits(r.lines ?? []), failed: false }); })
      .catch(() => { if (!ac.signal.aborted) setPh({ plate: plateSel, data: null, failed: true }); });
    return () => ac.abort();
  }, [plateSel, today]);

  // ───── 操作 ─────
  const pick = (key: string) => { o.noteSelect('trip'); o.setSel(key); o.openSheet(); };
  const pickPlate = (p: string) => { o.noteSelect('plate'); setPhShow(10); o.setSel(`p:${p}`); o.openSheet(); };
  const toggleSt = (s: CarStatus, by: 'key' | 'mouse' = 'mouse') => setCond(toggleStatus(cond, s), `st:${s}`, by);
  const quickPick = (k: QuickChip, by: 'key' | 'mouse' = 'mouse') => setCond(applyQuickChip(cond, k), `quick:${k}`, by);
  const only = (s: CarStatus, by: 'key' | 'mouse' = 'mouse') => setCond(onlyStatus(cond, s), `only:${s}`, by);
  const sortTime = (by: 'key' | 'mouse') => (view === 'car' ? setSc(nextSort(sc, 'inT'), by) : setStt(nextSort(stt, 'tm'), by));
  const sortWeight = (by: 'key' | 'mouse') => (view === 'car' ? setSc(cycleWeightSort(sc), by) : setStt(nextSort(stt, 'w'), by));

  const run = (id: ShortcutActionId) => {
    switch (id) {
      case 'shViewToggle': setView(view === 'car' ? 'time' : 'car', 'key'); return;
      case 'shFilterDiff': toggleSt('diff', 'key'); return;
      case 'shFilterNoslip': toggleSt('noslip', 'key'); return;
      case 'shFilterLight': toggleSt('light', 'key'); return;
      case 'shFilterWait': toggleSt('wait', 'key'); return;
      case 'shFilterOk': toggleSt('ok', 'key'); return;
      case 'shFilterMore': setPopOpen((v) => !v); return;
      case 'shQuickAll': quickPick('all', 'key'); return;
      case 'shQuickNoslip': quickPick('noslip', 'key'); return;
      case 'shQuickCamDiff': quickPick('camdiff', 'key'); return;
      case 'shOnlyDiff': only('diff', 'key'); return;
      case 'shOnlyLight': only('light', 'key'); return;
      // 畳むのは「按时间」で条件なしの一覧だけ（探す・絞るときは畳まない）
      case 'shShowAll': if (mode === 'plain') o.onShowAll?.(); return;
      case 'shTimeline': o.onTimeline?.(); return;
      case 'shFilterClear': clear('key'); return;
      case 'shSortTime': sortTime('key'); return;
      case 'shSortWeight': sortWeight('key'); return;
      case 'shSortReverse': if (view === 'car') setSc(reverseSort(sc), 'key'); else setStt(reverseSort(stt), 'key'); return;
      default:
    }
  };

  // 快捷键（開単の ☰ で本人が決めた物・既定は無し・裁定 234）
  const bindings = useOrderShortcutStore((s) => s.bindings);
  const loadShortcuts = useOrderShortcutStore((s) => s.load);
  const operatorId = useAuthStore((s) => s.operatorId);
  useEffect(() => { if (operatorId != null) void loadShortcuts(operatorId); }, [operatorId, loadShortcuts]);

  const onKey = (e: React.KeyboardEvent): boolean => {
    if (popOpen && e.key === 'Escape') { e.preventDefault(); setPopOpen(false); return true; }
    if (popRef.current?.contains(e.target as Node)) return true;
    if (e.nativeEvent.isComposing || e.repeat) return false;
    const id = actionForEvent(bindings, e.nativeEvent);
    if (!id || !isScaleHistoryAction(id)) return false;
    // 探している間は車の条件が効かない（釦も押せない）。「更多▾」と时间轴だけは探していても開ける
    if (searching && id !== 'shFilterMore' && id !== 'shTimeline') return false;
    e.preventDefault();
    run(id);
    return true;
  };
  const kbd = (id: ShortcutActionId) => {
    const c = bindings[id];
    return c && !phone ? <span className="shv-kb">{comboParts(c).join('+')}</span> : null;
  };

  // ───── 文言 ─────
  const roleName = (leg: Leg, out: boolean) =>
    t(leg.role === 'gross' ? (out ? 'scaleHistory.trip.roleLoaded' : 'scale.field.gross') : 'scaleHistory.trip.roleTare');
  const sortName = (k: CarSortKey | TimeSortKey) => t(SORT_NAME[k]);
  const dirName = (k: CarSortKey | TimeSortKey, d: 1 | -1) => t(DIR_LABEL[SORT_DIR[k]][d === 1 ? 0 : 1]);
  const ton = (kgv: number) => (Math.round(kgv / 100) / 10).toLocaleString('en-US');
  const range = (lo: number | null, hi: number | null) =>
    `${lo != null ? `${tonText(lo)} t` : ''}〜${hi != null ? `${tonText(hi)} t` : ''}`;
  const when = (at: string | null) => (at ? (multi ? `${md(at)} ${hm(at)}` : hm(at)) : '');
  const statusText = (x: Trip): string => {
    switch (x.status) {
      case 'ok': return t('scaleHistory.st.row.ok');
      case 'wait': return t('scaleHistory.st.row.wait');
      case 'light': return t('scaleHistory.car.lightText', { n: kg(x.lightBy ?? 0), m: kg(x.usualTare ?? 0) });
      case 'diff': {
        const d = x.diff;
        const base = d?.role && d.slip != null && d.scale != null
          ? t('scaleHistory.car.diffText', {
            role: d.role === 'gross' ? t('scale.field.gross') : t('scaleHistory.trip.roleTare'), slip: kg(d.slip), scale: kg(d.scale),
          })
          : t('scaleHistory.st.row.diff');
        return x.operator ? `${base}${t('scaleHistory.car.byStaff', { who: x.operator })}` : base;
      }
    }
  };
  /** カメラが見た車の小札。無いときは何も出さない（席を取らない small の中だけで出す・裁定 111） */
  const camTag = (c: ScaleHistoryCam | null | undefined, diff = false) => {
    const l = camLabel(c);
    if (!l) return null;
    return (
      <span className={`shv-cam ${l.tone} ${diff ? 'df' : ''}`} title={diff ? t('scaleHistory.cam.diffTip') : t('scaleHistory.cam.tip')}>
        {t(l.key, l.params)}
      </span>
    );
  };
  const stCls = (s: CarStatus) => (s === 'ok' ? 'ok' : s === 'wait' ? 'g' : 'wn');

  // ───── 帯：見方・3 つの釦・更多▾（裁定 347〔仮番〕。状態の 5 釦は更多の中・頂上の 2 つの数は topNode） ─────
  const more = moreCount(cond);
  const badge = moreBadge(cond) + (o.extraBadge ?? 0);
  const numText = (n: number) => (ready ? String(n) : '–');
  const statusSec = (
    <div className="sec">
      <b>{t('scaleHistory.pop.status')}</b>
      <div className="shv-st5">
        {CAR_STATUSES.map((s) => {
          const n = counts[s];
          const on = cond.st.includes(s);
          return (
            <button
              key={s} type="button" aria-pressed={on} title={t(ST_TIP[s])}
              className={`shv-cnt5 ${s === 'ok' || s === 'wait' ? 'g' : ''} ${on ? 'on' : ''} ${ready && n === 0 ? 'z' : ''}`}
              onClick={() => toggleSt(s)}
            >
              {t(ST_LABEL[s])} <b>{numText(n)}</b> <span className="u">{t(view === 'time' ? 'scaleHistory.st.unit.reads' : ST_UNIT[s])}</span>{kbd(ST_ACTION[s])}
            </button>
          );
        })}
      </div>
    </div>
  );
  const popNode = popOpen && (
    <div className="shv-cpop" ref={popRef} role="dialog" aria-label={t('scaleHistory.cond.moreBtn')} onClick={(e) => e.stopPropagation()}>
      {searching && <p className="shv-pnote">{t('scaleHistory.cond.searching')}</p>}
      <fieldset className="shv-pfs" disabled={searching}>{statusSec}</fieldset>
      {o.popExtra}
      <fieldset className="shv-pfs" disabled={searching}>
        <div className="sec">
          <b>{t('scaleHistory.pop.cust')} <small>{t('scaleHistory.pop.custSub')}</small></b>
          <input
            type="text" className="shv-cq" value={custQ} placeholder={t('scaleHistory.pop.custQ')}
            onChange={(e) => setCustQ(e.target.value)} aria-label={t('scaleHistory.pop.custQ')}
          />
          <div className="shv-cl2">
            {custOpts.length === 0 && (
              <p className="shv-nt">{custQ ? t('scaleHistory.pop.custNone', { q: custQ }) : t('scaleHistory.pop.custEmpty')}</p>
            )}
            {custOpts.map((c) => {
              const on = cond.cust.includes(c.key);
              return (
                <button key={c.key} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => setCond(toggleCust(cond, c.key), 'cust')}>
                  <span className="bx">{on ? '✓' : ''}</span><span className="nm">{c.name}</span>
                  <span className="cn">{t('scaleHistory.pop.custN', { n: c.trips })}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="sec">
          <b>{t('scaleHistory.pop.weight')}</b>
          <div className="shv-wr">
            <div className="shv-seg sm">
              <button type="button" className={cond.wb === 'gross' ? 'on' : ''} onClick={() => setCond({ ...cond, wb: 'gross' }, 'wb')}>{t('scale.field.gross')}</button>
              <button type="button" className={cond.wb === 'net' ? 'on' : ''} disabled={view === 'time'} onClick={() => setCond({ ...cond, wb: 'net' }, 'wb')}>
                {t('scaleHistory.pop.wNet')}
              </button>
            </div>
            <input
              type="text" inputMode="decimal" className="shv-wi" value={loT} placeholder={t('scaleHistory.pop.lo')} aria-label={t('scaleHistory.pop.lo')}
              onChange={(e) => { setLoT(e.target.value); const v = parseTon(e.target.value); if (!e.target.value.trim() || v != null) setCond({ ...cond, wlo: v }, 'weight'); }}
            />
            <span>〜</span>
            <input
              type="text" inputMode="decimal" className="shv-wi" value={hiT} placeholder={t('scaleHistory.pop.hi')} aria-label={t('scaleHistory.pop.hi')}
              onChange={(e) => { setHiT(e.target.value); const v = parseTon(e.target.value); if (!e.target.value.trim() || v != null) setCond({ ...cond, whi: v }, 'weight'); }}
            />
          </div>
          <div className="shv-wr">
            {WEIGHT_PRESETS.map((p, i) => {
              const on = cond.wlo === p.lo && cond.whi === p.hi;
              return (
                <button key={PRESET_LABEL[i]} type="button" className={`shv-pr ${on ? 'on' : ''}`} aria-pressed={on}
                  onClick={() => (on ? setWeight(null, null) : setWeight(p.lo, p.hi, 'preset'))}>
                  {t(PRESET_LABEL[i])}
                </button>
              );
            })}
          </div>
          <span className={`shv-wh ${(loT.trim() && parseTon(loT) == null) || (hiT.trim() && parseTon(hiT) == null) ? 'bad' : ''}`}>
            {cond.wlo != null || cond.whi != null
              ? t('scaleHistory.pop.eq', { lo: cond.wlo != null ? `${kg(cond.wlo)} kg` : '', hi: cond.whi != null ? `${kg(cond.whi)} kg` : '' })
              : t('scaleHistory.pop.unit')}
          </span>
          {view === 'time' && <span className="shv-off">{t('scaleHistory.pop.timeNote')}</span>}
        </div>
        <div className="sec">
          <b>{t('scaleHistory.pop.dir')}</b>
          <div className="shv-seg sm">
            {(['all', 'in', 'out'] as const).map((d) => (
              <button key={d} type="button" className={cond.rd === d ? 'on' : ''} onClick={() => setCond({ ...cond, rd: d }, `rd:${d}`)}>
                {t(d === 'all' ? 'scaleHistory.pop.all' : d === 'in' ? 'scaleHistory.pop.dirIn' : 'scaleHistory.pop.dirOut')}
              </button>
            ))}
          </div>
        </div>
        <div className="sec">
          <b>{t('scaleHistory.pop.kind')}</b>
          <div className="shv-seg sm">
            {(['all', 'gross', 'tare'] as const).map((k) => (
              <button key={k} type="button" className={cond.kind === k ? 'on' : ''} disabled={view === 'car'} onClick={() => setCond({ ...cond, kind: k }, `kind:${k}`)}>
                {t(k === 'all' ? 'scaleHistory.pop.all' : k === 'gross' ? 'scale.field.gross' : 'scaleHistory.trip.roleTare')}
              </button>
            ))}
          </div>
          {view === 'car' && <span className="shv-off">{t('scaleHistory.pop.kindNote')}</span>}
        </div>
        <div className="sec">
          <b>{t('scaleHistory.pop.cam')} <small>{t('scaleHistory.pop.camSub')}</small></b>
          <div className="shv-seg sm">
            <button type="button" className={cond.cam === 'all' ? 'on' : ''} onClick={() => setCond({ ...cond, cam: 'all' }, 'cam:all')}>
              {t('scaleHistory.pop.all')}
            </button>
            <button type="button" className={cond.cam === 'diff' ? 'on' : ''} onClick={() => setCond({ ...cond, cam: 'diff' }, 'cam:diff')}>
              {t('scaleHistory.pop.camDiff', { n: ready ? String(camDiffN) : '–' })}
            </button>
          </div>
        </div>
      </fieldset>
      <div className="shv-pf">
        <span className="n">{hitText()}</span>
        <span className="sp" />
        <button type="button" className="shv-clr2" disabled={more === 0} onClick={() => { setLoT(''); setHiT(''); setCond(clearMore(cond), 'clearMore'); }}>
          {t('scaleHistory.pop.clear')}
        </button>
        <button type="button" className="shv-bt" onClick={() => setPopOpen(false)}>{t('scaleHistory.close')}</button>
      </div>
    </div>
  );
  function hitText(): ReactNode {
    if (!ready) return null;
    if (mode === 'car') return <>{t('scaleHistory.cond.hit')} <b>{carItems.length}</b> {t('scaleHistory.cond.hitCar')}</>;
    if (mode === 'events') return <>{t('scaleHistory.cond.hit')} <b>{evItems.length}</b> {t('scaleHistory.cond.hitTime')}</>;
    return null;
  }

  const qOn = quickChipOn(cond);
  const allN = o.plainAll != null && allChipIsPlain(view, cond, stt) ? o.plainAll : numText(quick.all);
  const barNode = (
    <div className="shv-cb">
      <div className="shv-seg shv-rel">
        {(['car', 'time'] as const).map((v) => (
          <button key={v} type="button" className={view === v ? 'on' : ''} aria-pressed={view === v} disabled={searching} onClick={() => setView(v)}>
            {t(VIEW_LABEL[v])}
          </button>
        ))}
        {kbd('shViewToggle')}
      </div>
      <div className="shv-qc">
        {QUICK_CHIPS.map((k) => (
          <button
            key={k} type="button" disabled={searching} aria-pressed={qOn === k} title={t(QUICK_TIP[k])}
            className={`shv-qb ${k === 'all' ? '' : 'w'} ${qOn === k ? 'on' : ''}`}
            onClick={() => quickPick(k)}
          >
            {t(QUICK_LABEL[k])} <b>{k === 'all' ? allN : numText(quick[k])}</b>{kbd(QUICK_ACTION[k])}
          </button>
        ))}
      </div>
      <div className="shv-fw">
        <button
          type="button" className={`shv-fb ${popOpen || badge > 0 ? 'on' : ''}`} aria-expanded={popOpen}
          onClick={(e) => { e.stopPropagation(); setPopOpen((v) => !v); }}
        >
          {t('scaleHistory.cond.moreBtn')} <i className={badge ? '' : 'z'}>{badge}</i> ▾{kbd('shFilterMore')}
        </button>
        {!phone && popNode}
      </div>
    </div>
  );

  // ───── 頂上の 2 つの数（对不上 N 张・空车偏轻 N 车）。全部のデータで数える（硬约束 e）・押すとその状態だけ ─────
  const topNode = (
    <div className="shv-top2">
      {TOP_STATUSES.map((s) => {
        const n = s === 'diff' ? day.diff : day.light;
        const on = onlyStatusOn(cond, s);
        const id = TOP_ACTION[s];
        return (
          <button
            key={s} type="button" disabled={searching} aria-pressed={on} title={t(ST_TIP[s])}
            className={`shv-tc ${ready && n > 0 ? 'wn' : ''} ${on ? 'on' : ''}`}
            onClick={() => only(s)}
          >
            {t(ST_LABEL[s])} <b>{numText(n)}</b> <span className="u">{t(ST_UNIT[s])}</span>{id && kbd(id)}
          </button>
        );
      })}
    </div>
  );

  // ───── 条件の行（36px を常に取る・裁定 111） ─────
  const chip = (key: string, label: ReactNode, onX: () => void, idleNote?: string) => (
    <span key={key} className={`shv-ch2 ${idleNote ? 'dim' : ''}`}>
      <span className="lb">{label}</span>{idleNote && <small>{idleNote}</small>}
      <button type="button" className="xx" aria-label={t('scaleHistory.cond.remove')} onClick={onX}>×</button>
    </span>
  );
  const chips: ReactNode[] = [
    ...cond.st.map((s) => chip(`st-${s}`, t(ST_LABEL[s]), () => toggleSt(s))),
    ...cond.cust.map((c) => chip(`c-${c}`, custNames.get(c) ?? t('scaleHistory.cond.custGone'), () => setCond(toggleCust(cond, c), 'cust'))),
  ];
  if (cond.rd !== 'all') chips.push(chip('rd', t(cond.rd === 'in' ? 'scaleHistory.cond.in' : 'scaleHistory.cond.out'), () => setCond({ ...cond, rd: 'all' }, 'rd:all')));
  if (cond.wlo != null || cond.whi != null) {
    chips.push(chip('w', `${t(cond.wb === 'net' ? 'scaleHistory.pop.wNet' : 'scale.field.gross')} ${range(cond.wlo, cond.whi)}`,
      () => setWeight(null, null), weightIdle(cond, view) ? t('scaleHistory.cond.idleTime') : undefined));
  }
  if (cond.cam !== 'all') chips.push(chip('cam', t('scaleHistory.cond.camDiff'), () => setCond({ ...cond, cam: 'all' }, 'cam:all')));
  if (cond.kind !== 'all') {
    chips.push(chip('k', t(cond.kind === 'gross' ? 'scaleHistory.cond.kindGross' : 'scaleHistory.cond.kindTare'),
      () => setCond({ ...cond, kind: 'all' }, 'kind:all'), kindIdle(cond, view) ? t('scaleHistory.cond.idleCar') : undefined));
  }
  const curSort: Sort<CarSortKey | TimeSortKey> = view === 'car' ? sc : stt;
  const sortChanged = view === 'car' ? !isDefaultSort(sc, DEFAULT_CAR_SORT) : !isDefaultSort(stt, DEFAULT_TIME_SORT);
  const condNode = (
    <div className="shv-cond">
      {searching ? (
        <span className="shv-cn">{t('scaleHistory.cond.searching')}</span>
      ) : (
        <>
          {!phone && (
            <span className={`shv-sortc ${sortChanged ? 'chg' : ''}`}>
              {t('scaleHistory.sort.label')} <b>{sortName(curSort.k)} {curSort.d === -1 ? '▼' : '▲'}</b> {dirName(curSort.k, curSort.d)}
              {sortChanged && (
                <button type="button" className="xx" aria-label={t('scaleHistory.sort.reset')} title={t('scaleHistory.sort.reset')}
                  onClick={() => (view === 'car' ? setSc(DEFAULT_CAR_SORT) : setStt(DEFAULT_TIME_SORT))}>×</button>
              )}
            </span>
          )}
          <span className="shv-lb2">{t('scaleHistory.cond.label')}</span>
          {restored && hasCond(cond) && <span className="shv-rest">{t('scaleHistory.cond.restored')}</span>}
          <div className="shv-lst">{chips.length ? chips : <span className="shv-cn">{t('scaleHistory.cond.none')}</span>}</div>
          {hasCond(cond) && (
            <button type="button" className="shv-clr2" onClick={() => clear()}>{t('scaleHistory.cond.clearAll')}{kbd('shFilterClear')}</button>
          )}
          {!phone && <span className="shv-res">{hitText()}</span>}
        </>
      )}
    </div>
  );

  // ───── 一覧 ─────
  const sortBtn = (k: CarSortKey, right = false) => {
    const on = sc.k === k;
    return (
      <button type="button" className={`${on ? 'on' : ''} ${right ? 'r' : ''}`} title={t('scaleHistory.sort.by', { name: sortName(k) })} onClick={() => setSc(nextSort(sc, k))}>
        {sortName(k)}<span className="ar">{on ? (sc.d === -1 ? '▼' : '▲') : '⇅'}</span>
      </button>
    );
  };
  const timeSortBtn = (k: TimeSortKey, label: string, right = false) => {
    // 条件なしの時刻順（plain）は既定の並び（時刻・新しい順）なので、そこから一押しで events へ移る
    const on = stt.k === k;
    return (
      <button type="button" className={`shv-sb ${on ? 'on' : ''} ${right ? 'r' : ''}`} title={t('scaleHistory.sort.by', { name: label })}
        onClick={(e) => { e.stopPropagation(); setStt(nextSort(stt, k)); }}>
        {label}<span className="ar">{on ? (stt.d === -1 ? '▼' : '▲') : '⇅'}</span>
      </button>
    );
  };
  const slipLinks = (nos: readonly number[]) => (nos.length ? (
    nos.map((n) => (
      <a key={n} href={buildHistoryUrl({ slipNo: n })} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{n} ↗</a>
    ))
  ) : '—');
  const io = (leg: Leg) => (leg.kg == null ? (
    <span className="shv-io e"><i>{when(leg.at)}</i><b>—</b></span>
  ) : (
    <span className="shv-io"><i>{when(leg.at)}</i><b>{kg(leg.kg)}</b><small>kg</small></span>
  ));
  const carHead = (
    <div className="shv-cth">
      <span>{sortBtn('plate')}</span>
      {/* 頁が狭いと見出しが「…」で切れることがあるので全文を title に（1512 でメニュー固定の日本語で実測） */}
      <span title={t('scaleHistory.th.camPlate')}>{t('scaleHistory.th.camPlate')}</span>
      <span>{t('scaleHistory.car.th.slip')}</span>
      <span className="pr">{sortBtn('inT')}{sortBtn('gross')}</span>
      <span className="pr">{sortBtn('outT')}{sortBtn('tare')}</span>
      <span className="pr r">{sortBtn('net', true)}</span>
      <span>{sortBtn('use')}</span>
      <span />
    </div>
  );
  const tripRow = (x: Trip, key: string, rk: string) => {
    const copiedHere = o.copied?.k === `trip:${x.key}`;
    return (
      <div key={rk} role="button" tabIndex={-1}
        className={`shv-car ${sel === key ? 'sel' : ''} ${o.curPlate && x.plate === o.curPlate ? 'cur' : ''}`}
        onClick={() => pick(key)}>
        <span className="shv-cpl">
          {x.plate
            ? <button type="button" onClick={(e) => { e.stopPropagation(); pickPlate(x.plate as string); }}>{x.plate}</button>
            : <span className="z" title={t('scaleHistory.car.plate0')}>—</span>}
          {x.tripsOfPlate > 1 && <small><span>{t('scaleHistory.car.tripNo', { n: x.tripNo })}</span></small>}
        </span>
        <span className="shv-cc"><CamPlate cam={shownTripCam(x.plate, x.grossCam, x.tareCam)} diff={x.plateDiff} t={t} /></span>
        <span className={`shv-sn ${x.slipNos.length ? '' : 'e'}`}>{slipLinks(x.slipNos)}</span>
        {io(x.a)}
        {io(x.b)}
        <span className={`shv-net ${x.net == null ? 'e' : ''}`}>
          {x.net == null ? '—' : <>{x.out && <small>{t('scaleHistory.car.loaded')}</small>}{kg(x.net)}</>}
        </span>
        <span className={`shv-cst ${stCls(x.status)}`}>
          {/* 狭くて「…」になっても、指を置けば全文が出る（右欄の「証拠」にも同じ文） */}
          <span title={statusText(x)}>{statusText(x)}</span>{x.out && <span className="shv-kd o">{t('scaleHistory.car.out')}</span>}
        </span>
        <button type="button" className={`shv-cp ${copiedHere ? 'done' : ''}`} title={t('scaleHistory.car.copyLine')} aria-label={t('scaleHistory.car.copyLine')}
          onClick={(e) => { e.stopPropagation(); o.copy(`trip:${x.key}`, tripCopyText(x), t('scaleHistory.copiedShort')); }}>
          {copiedHere ? '✓' : <CopyIcon />}
        </button>
      </div>
    );
  };
  const looseRow = (r: ScaleHistoryRow, key: string, rk: string) => (
    <div key={rk} role="button" tabIndex={-1} className={`shv-car ${sel === key ? 'sel' : ''}`} onClick={() => pick(key)}>
      <span className="shv-cpl">
        {r.plate ? <b>{r.plate}</b> : <span className="z">—</span>}
      </span>
      <span className="shv-cc"><CamPlate cam={r.cam} t={t} /></span>
      <span className="shv-sn e">—</span>
      <span className="shv-io"><i>{when(r.tripStartedAt)}</i><b>{kg(r.value)}</b><small>kg</small></span>
      <span className="shv-io e"><i /><b>—</b></span>
      <span className="shv-net e">—</span>
      <span className="shv-cst wn"><span title={`${t('scaleHistory.st.row.noslip')} · ${t('scaleHistory.car.noslipText')}`}>{t('scaleHistory.st.row.noslip')} · {t('scaleHistory.car.noslipText')}</span></span>
      <span />
    </div>
  );
  const carRow = (it: CarItem, prefix: string) =>
    (it.type === 'trip' ? tripRow(it.trip, it.key, prefix + it.key) : looseRow(it.row, it.key, prefix + it.key));

  const zeroBox = () => {
    const eff = effectiveCond(cond, view);
    if (!eff) {
      return <div className="shv-em"><b>{t('scaleHistory.car.emptyDay')}</b></div>;
    }
    const where = [multi ? `${md(from)}〜${md(to)}` : mdw(from), ...chipTexts()].join(' · ');
    return (
      <div className="shv-em">
        <b>{phone ? t('scaleHistory.zero.titlePh') : t('scaleHistory.zero.title')}</b>
        {!phone && <span>{where}</span>}
        {!phone && <span>{t('scaleHistory.zero.note')}</span>}
        <button type="button" className="shv-bt" onClick={() => clear()}>{t('scaleHistory.zero.clear')}</button>
      </div>
    );
  };
  function chipTexts(): string[] {
    const out: string[] = cond.st.map((s) => t(ST_LABEL[s]));
    for (const c of cond.cust) out.push(custNames.get(c) ?? t('scaleHistory.cond.custGone'));
    if (cond.rd !== 'all') out.push(t(cond.rd === 'in' ? 'scaleHistory.cond.in' : 'scaleHistory.cond.out'));
    if ((cond.wlo != null || cond.whi != null) && !weightIdle(cond, view)) out.push(range(cond.wlo, cond.whi));
    if (cond.cam !== 'all') out.push(t('scaleHistory.cond.camDiff'));
    if (cond.kind !== 'all' && !kindIdle(cond, view)) out.push(t(cond.kind === 'gross' ? 'scaleHistory.cond.kindGross' : 'scaleHistory.cond.kindTare'));
    return out;
  }

  const skeleton = (cls: string) => Array.from({ length: phone ? 6 : SKELETON }, (_, i) => <div key={`sk${i}`} className={`${cls} shv-sk`}><span><i /></span><span><i /></span><span><i /></span></div>);
  const errorBox = (
    <div className="shv-em">
      <b>{t('scaleHistory.err.title')}</b>
      <span>{o.errBody}</span>
      <button type="button" className="shv-bt" onClick={o.onRetry}>{t('scaleHistory.err.retry')}</button>
    </div>
  );

  const carListNode = () => {
    if (failed && !ready) return errorBox;
    if (!ready) return <>{!phone && carHead}{skeleton('shv-car')}</>;
    const body: ReactNode[] = [];
    if (showRecent) {
      body.push(
        <div key="h-rc" className="shv-sec2">
          {t('scaleHistory.car.recent')}
          <small>
            {t('scaleHistory.car.recentSub', { n: recent.length })}
            {o.curPlate ? t('scaleHistory.car.recentCur', { p: o.curPlate }) : ''}
            {hasCond(cond) ? t('scaleHistory.car.recentNoCond') : ''}
          </small>
        </div>,
        ...recent.map((it) => carRow(it, 'rc-')),
      );
      if (!recent.length) body.push(<div key="rc0" className="shv-note2">{t('scaleHistory.car.recentNone')}</div>);
      body.push(
        <div key="h-all" className="shv-sec2 all">
          {t(from === today ? 'scaleHistory.car.allToday' : 'scaleHistory.car.allRange')}
          <small>{t('scaleHistory.car.allSub', { n: carItems.length })}{hasCond(cond) ? t('scaleHistory.car.allCond') : ''}</small>
        </div>,
      );
    }
    if (!carItems.length) body.push(<div key="z">{zeroBox()}</div>);
    else body.push(...carItems.map((it) => carRow(it, '')));
    if (car.loose > 0) {
      body.push(
        <div key="loose" className="shv-note2">
          <span>{t('scaleHistory.car.loose', { n: car.loose })}</span>
          <button type="button" onClick={() => setView('time')}>{t('scaleHistory.car.looseGo')}</button>
        </div>,
      );
    }
    return (
      <>
        {!phone && carHead}
        {truck?.clamped && <div className="shv-note2">{t('scaleHistory.car.clamped')}</div>}
        {body}
      </>
    );
  };

  const smallOut = useMemo(
    () => (multi ? null : o.dayRows.filter((r) => !r.slipId && !(r.kind === 'STABLE' && r.value >= HEAVY_KG)).length),
    [multi, o.dayRows],
  );
  const evHead = (
    <div className="shv-eth">
      {timeSortBtn('tm', t('scaleHistory.sort.tm'))}
      {timeSortBtn('w', t('scaleHistory.sort.w'), true)}
      <span className="cph">{t('scaleHistory.th.camPlate')}</span>
      <span className="pr">{timeSortBtn('slip', t('scaleHistory.sort.slip'))}<i>·</i>{timeSortBtn('plate', t('scaleHistory.th.slipPlate'))}</span>
      {timeSortBtn('use', t('scaleHistory.sort.use'))}
    </div>
  );
  const evHow = (e: ScaleEvent): string => eventHowText(e, t);
  const evCam = (e: ScaleEvent): ScaleHistoryCam | null =>
    (e.row ? e.row.cam ?? null : e.trip ? (e.role === 'gross' ? e.trip.grossCam : e.trip.tareCam) : null);
  const evRow = (e: ScaleEvent) => (
    <div key={e.key} role="button" tabIndex={-1} className={`shv-er ${sel === e.key ? 'sel' : ''}`} onClick={() => pick(e.key)}>
      <span className="tm">{multi ? `${md(e.at)} ` : ''}{hm(e.at)}</span>
      <span className="wt">{kg(e.kg)}<small>kg</small></span>
      <span className="pl"><CamPlate cam={evCam(e)} diff={!!e.trip?.plateDiff} t={t} /></span>
      <span className={`shv-sn ${e.trip?.slipNos.length ? '' : 'e'}`}>
        {slipLinks(e.trip?.slipNos ?? [])}{e.trip?.slipNos.length && e.trip.plate ? <small className="sp2"> · {e.trip.plate}</small> : null}
      </span>
      <span className={`hw ${stCls(e.status)}`}>{evHow(e)}</span>
    </div>
  );
  const eventListNode = () => {
    if (failed && !ready) return errorBox;
    if (!ready) return <>{!phone && evHead}{skeleton('shv-er')}</>;
    return (
      <>
        {!phone && evHead}
        <div className="shv-note2">
          {smallOut != null ? t('scaleHistory.ev2.note', { n: smallOut }) : t('scaleHistory.ev2.noteRange')}
        </div>
        {evItems.length ? evItems.map(evRow) : zeroBox()}
      </>
    );
  };

  const listNode = mode === 'car' ? carListNode() : mode === 'events' ? eventListNode() : null;

  // ───── 右欄 ─────
  const closeX = (
    <button type="button" className="x" aria-label={t('scaleHistory.close')} onClick={() => o.setSel(null)}>×</button>
  );
  /** 秤の上にいた秒数（1 日のときだけ・その脚の読み）。一覧から外し、右欄の「证据」（畳んである）にだけ出す（裁定 347〔仮番〕） */
  const legSec = (x: Trip, leg: Leg): number | null => {
    const r = multi ? undefined : o.dayRows.find((d) => d.slipId != null && x.slipIds.includes(d.slipId) && d.field === leg.role);
    return r ? secondsOnScale(r) : null;
  };
  const legRow = (x: Trip, leg: Leg) => (
    <tr key={leg.role}>
      <td>{leg.at ? (multi ? `${md(leg.at)} ${hms(leg.at)}` : hms(leg.at)) : '—'}</td>
      <td>{roleName(leg, x.out)}</td>
      <td className="r">{leg.kg == null ? '—' : <><b>{kg(leg.kg)}</b> kg</>}</td>
      <td className="cm">{camTag(leg.role === 'gross' ? x.grossCam : x.tareCam) ?? ''}</td>
    </tr>
  );
  const tripDetail = (x: Trip) => {
    const copiedHere = o.copied?.k === `trip:${x.key}`;
    const d = x.diff;
    return (
      <>
        <h4 className="shv-dh">
          {t('scaleHistory.trip.title', { p: x.plate ?? '—' })}
          {x.tripsOfPlate > 1 && <small>{t('scaleHistory.car.tripNo', { n: x.tripNo })}</small>}
          {x.out && <span className="shv-kd o">{t('scaleHistory.car.out')}</span>}
          {closeX}
        </h4>
        <div className="shv-big2">
          <strong>{x.net == null ? '—' : kg(x.net)}<small>kg</small></strong>
          <span>{t(x.net == null ? 'scaleHistory.st.row.wait' : x.out ? 'scaleHistory.trip.bigOut' : 'scaleHistory.trip.bigIn')}</span>
        </div>
        {x.status === 'diff' && (
          <div className="shv-al">
            {d?.role && d.slip != null && d.scale != null
              ? t('scaleHistory.trip.diff', {
                role: d.role === 'gross' ? t('scale.field.gross') : t('scaleHistory.trip.roleTare'),
                slip: kg(d.slip), scale: kg(d.scale), d: `${d.slip - d.scale > 0 ? '+' : ''}${kg(d.slip - d.scale)}`,
              })
              : t('scaleHistory.st.row.diff')}
            {x.operator && <div>{t('scaleHistory.trip.staff', { who: x.operator })}</div>}
          </div>
        )}
        {x.status === 'light' && x.tare != null && x.usualTare != null && (
          <div className="shv-al">
            {t('scaleHistory.trip.light', { t: kg(x.tare), u: kg(x.usualTare), d: kg(x.lightBy ?? 0) })}
            <div>{t('scaleHistory.trip.lightHint')}</div>
          </div>
        )}
        {x.plateDiff && (
          <div className="shv-al">
            {t('scaleHistory.trip.camDiff', { p: x.plate ?? '—', c: camFullText(shownTripCam(x.plate, x.grossCam, x.tareCam)) ?? '—' })}
            <div>{t('scaleHistory.trip.camDiffHint')}</div>
          </div>
        )}
        {camSwapped(x.grossCam, x.tareCam) && (
          <div className="shv-al">{t('scaleHistory.trip.camSwap', { g: camFullText(x.grossCam) ?? '—', w: camFullText(x.tareCam) ?? '—' })}</div>
        )}
        <table className="shv-rd"><tbody>{[x.a, x.b].map((leg) => legRow(x, leg))}</tbody></table>
        <CamPlateBox cam={shownTripCam(x.plate, x.grossCam, x.tareCam)} diff={x.plateDiff} t={t} withDay={multi} />
        <div className="shv-row2">
          {x.slipNos.map((n) => (
            <a key={n} className="shv-bt sub" href={buildHistoryUrl({ slipNo: n })} target="_blank" rel="noopener noreferrer">
              {t('scaleHistory.trip.slip', { n })}
            </a>
          ))}
          {x.plate && <button type="button" className="shv-bt sub" onClick={() => pickPlate(x.plate as string)}>{t('scaleHistory.plateHist.open')}</button>}
          <button type="button" className="shv-bt" onClick={() => o.copy(`trip:${x.key}`, tripCopyText(x), t('scaleHistory.copiedShort'))}>
            {copiedHere ? t('scaleHistory.copiedShort') : t('scaleHistory.trip.copy')}
          </button>
        </div>
        <details className="shv-evd">
          <summary>{t('scaleHistory.detail.evidence')} <small>{t('scaleHistory.evidence.hint')}</small></summary>
          <dl className="shv-ev">
            {[x.a, x.b].map((leg) => {
              const sec = legSec(x, leg);
              return (
                <Fragment key={leg.role}>
                  <dt>{roleName(leg, x.out)} · {t('scaleHistory.ev.duration')}</dt>
                  <dd className={sec != null && sec < 3 ? 'sh' : ''}>
                    {sec == null ? '—' : `${t('scaleHistory.trip.sec', { n: sec })}${sec < 3 ? ` ${t('scaleHistory.trip.short')}` : ''}`}
                  </dd>
                </Fragment>
              );
            })}
          </dl>
          <p className="shv-nt">{t('scaleHistory.trip.secNote')}</p>
        </details>
      </>
    );
  };
  const plateDetail = (p: string) => {
    const cur = ph?.plate === p ? ph : null;
    const v = cur?.data;
    return (
      <>
        <h4 className="shv-dh">
          {t('scaleHistory.plateHist.title', { p })}
          {v && <small>{t('scaleHistory.plateHist.sub', { n: v.visits.length })}</small>}
          {closeX}
        </h4>
        {!cur && <p className="ph0">{t('scaleHistory.plateHist.loading')}</p>}
        {cur?.failed && <p className="ph0">{t('scaleHistory.detail.failed')}</p>}
        {v && !v.visits.length && <p className="ph0">{t('scaleHistory.plateHist.none')}</p>}
        {v && v.visits.length > 0 && (
          <>
            <table className="shv-hi">
              <thead>
                <tr>
                  <th>{t('scaleHistory.plateHist.date')}</th><th>{t('scale.field.gross')}</th><th>{t('scaleHistory.trip.roleTare')}</th>
                  <th>{t('scale.field.net')}</th><th>{t('scaleHistory.car.th.slip')}</th>
                </tr>
              </thead>
              <tbody>
                {v.visits.slice(0, phShow).map((x) => (
                  <tr key={x.key}>
                    <td>{mdw(x.at.slice(0, 10))}</td>
                    <td>{x.gross == null ? '—' : <b>{kg(x.gross)}</b>}</td>
                    <td className={x.light ? 'wn' : ''}>{x.tare == null ? '—' : kg(x.tare)}</td>
                    <td>{x.net == null ? '—' : kg(x.net)}</td>
                    <td>{x.slipNos.map((no, i) => (
                      <span key={no}>{i > 0 && '・'}<a href={buildHistoryUrl({ slipNo: no })} target="_blank" rel="noopener noreferrer">{no} ↗</a></span>
                    ))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="shv-nt">
              {v.usual != null ? t('scaleHistory.plateHist.usual', { v: kg(v.usual), n: v.samples }) : t('scaleHistory.plateHist.few')}
            </p>
            {v.visits.length > phShow && (
              <button type="button" className="shv-bt sub" onClick={() => setPhShow((n) => n + 10)}>{t('scaleHistory.plateHist.more')}</button>
            )}
          </>
        )}
      </>
    );
  };
  const summaryNode = () => {
    if (failed) return <p className="ph0">{t('scaleHistory.sum.failed')}</p>;
    if (!ready) return <p className="ph0">{t('scaleHistory.plateHist.loading')}</p>;
    const s = day;
    const isToday = from === today;
    const g = o.gaps;
    return (
      <>
        <h4 className="shv-dh">
          {isToday ? t('scaleHistory.today.title') : t('scaleHistory.today.titleDay', { d: mdw(from) })}
          {isToday && <small>{t('scaleHistory.today.now', { d: mdw(today), t: nowJst().slice(11, 16) })}</small>}
        </h4>
        <div className="shv-kp">
          <div><em>{t('scaleHistory.today.weighs')}</em><b>{s.weighs}<small>{t('scaleHistory.today.times')}</small> / {s.cars}<small>{t('scaleHistory.today.cars')}</small></b></div>
          <div>
            <em>{t('scaleHistory.today.in')}</em><b>{ton(s.inKg)}<small>t</small></b>
            {s.outKg > 0 && <span>{t('scaleHistory.today.out', { v: ton(s.outKg) })}</span>}
          </div>
          <button type="button" className={s.diff ? 'wn' : ''} onClick={() => only('diff')}>
            <em>{t('scaleHistory.st.diff')}</em><b>{s.diff}<small>{t('scaleHistory.st.unit.diff')}</small></b>
          </button>
          <button type="button" className={s.light ? 'wn' : ''} onClick={() => only('light')}>
            <em>{t('scaleHistory.st.light')}</em><b>{s.light}<small>{t('scaleHistory.st.unit.light')}</small></b>
          </button>
          <div className={`wide ${g.length ? 'z' : ''}`}>
            <em>{t('scaleHistory.today.link')}</em>
            <b>{g.length ? t('scaleHistory.today.linkGap', { n: g.length, r: g.slice(0, 2).map((x) => `${hm(x.from)}–${hm(x.to)}`).join(', ') }) : t('scaleHistory.today.linkOk')}</b>
            {g.length > 0 && <span>{t('scaleHistory.today.linkNote')}</span>}
          </div>
        </div>
        <p className="shv-nt">{t('scaleHistory.today.hint')}</p>
      </>
    );
  };

  let detailNode: ReactNode | null = null;
  // 趟（t:）・車番の履歴（p:）は車ごと／条件つき時刻順の一覧の物。探す一覧・素の表では古い選択を右欄に出さない（PR #1495 の Codex 意見）
  const ownList = mode === 'car' || mode === 'events';
  if (ownList && plateSel) detailNode = plateDetail(plateSel);
  else if (ownList && sel?.startsWith('t:')) {
    const x = tripBySel.get(sel) ?? tripBySel.get(sel.replace(/:(gross|tare)$/, ''));
    if (x) detailNode = tripDetail(x);
  } else if (!sel && mode !== 'search' && !multi && !phone) detailNode = summaryNode();

  return {
    mode,
    barNode,
    topNode,
    condNode,
    phonePop: phone ? popNode : null,
    listNode,
    detailNode,
    ids,
    rows,
    onKey,
    closePop: () => setPopOpen(false),
    timeSortBtn,
    tickLit,
  };
}
