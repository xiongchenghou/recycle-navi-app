import type { ScaleHistoryCam, ScaleHistoryCellHow, ScaleHistoryRow, ScaleHistorySlipLine, ScaleHistoryTakeMode, ScaleHistoryTruckDay } from '../api/scaleHistory';
import type { TranslationKey } from '../i18n';
import { takeModeSuffix } from './scaleHistoryQuery';

/**
 * 大秤記録頁の「車ごと／時刻順」の並べ替えと絞り込み（裁定 247・248〔仮番〕）。
 * 判定は全部ここ（JSX に条件を埋めない）。客の名前は画面にだけ出し、保存・記録には id の鍵だけ使う。
 */

export type CarStatus = 'diff' | 'noslip' | 'light' | 'wait' | 'ok';
export const CAR_STATUSES: readonly CarStatus[] = ['diff', 'noslip', 'light', 'wait', 'ok'];
/** 「状態」で並べるときの順（手当ての要る物が上） */
export const USE_ORDER: Record<CarStatus, number> = { diff: 0, light: 1, noslip: 2, wait: 3, ok: 4 };

export type LegRole = 'gross' | 'tare';
/** 秤に乗った 1 回。a = 先に乗った方、b = 後 */
export interface Leg { at: string | null; kg: number | null; role: LegRole; how: ScaleHistoryCellHow | null; reading: number | null;
  /** 取り入れ方（車が降りた後／揺れ中）。安定・手打ちは無し */ mode?: ScaleHistoryTakeMode | null }

export interface TripDiff { role: LegRole | null; slip: number | null; scale: number | null }

export interface Trip {
  key: string;
  day: string;
  plate: string | null;
  tripNo: number;
  tripsOfPlate: number;
  slipNos: number[];
  slipIds: number[];
  /** 出荷（積んで出る）。入荷は総重量→空車、出荷は空車→総重量の順に乗る */
  out: boolean;
  a: Leg;
  b: Leg;
  /** 並べ替え・時刻帯に使う「来た時刻」 */
  at: string | null;
  gross: number | null;
  tare: number | null;
  net: number | null;
  status: Exclude<CarStatus, 'noslip'>;
  diff: TripDiff | null;
  /** いつもの空車より何 kg 軽いか（light のときだけ） */
  lightBy: number | null;
  usualTare: number | null;
  operator: string | null;
  customerKey: string | null;
  customerName: string | null;
  /** 進来・出去の読数の時にカメラが見た車（大王 2026-11-24）。推定の格には付かない */
  grossCam: ScaleHistoryCam | null;
  tareCam: ScaleHistoryCam | null;
  /** 伝票の車番とカメラ（SOLID）の車番が違う —— 記録頁で標すだけ・状態は変えない */
  plateDiff: boolean;
}

const num = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 後端の日ごとの束を、画面で使う形へ。日は新しい順のまま */
export function normalizeTrucks(days: readonly ScaleHistoryTruckDay[] | undefined): { trips: Trip[]; rows: ScaleHistoryRow[] } {
  const trips: Trip[] = [];
  const rows: ScaleHistoryRow[] = [];
  for (const d of days ?? []) {
    (d.trips ?? []).forEach((t, i) => {
      const out = t.direction === 'OUT';
      const gross = num(t.gross);
      const tare = num(t.tare);
      const g: Leg = { at: t.inAt ?? null, kg: gross, role: 'gross', how: t.grossHow ?? null, reading: num(t.grossReading), mode: t.grossTakeMode ?? null };
      const w: Leg = { at: t.outAt ?? null, kg: tare, role: 'tare', how: t.tareHow ?? null, reading: num(t.tareReading), mode: t.tareTakeMode ?? null };
      const a = out ? w : g;
      const b = out ? g : w;
      const usual = num(t.usualTare);
      const diff: TripDiff | null = !t.mismatch ? null
        : t.grossHow === 'EDITED' ? { role: 'gross', slip: gross, scale: g.reading }
        : t.tareHow === 'EDITED' ? { role: 'tare', slip: tare, scale: w.reading }
        : { role: null, slip: null, scale: null };
      const light = !!t.lightTare && usual != null && tare != null;
      const status: Trip['status'] = diff ? 'diff' : light ? 'light' : a.kg != null && b.kg == null ? 'wait' : 'ok';
      const slipIds = t.slipIds ?? [];
      trips.push({
        key: `${d.day}:${slipIds[0] ?? `i${i}`}`,
        day: d.day,
        plate: t.plate ? String(t.plate) : null,
        tripNo: t.tripNo ?? 1,
        tripsOfPlate: t.tripsOfPlate ?? 1,
        slipNos: t.slipNos ?? [],
        slipIds,
        out,
        a,
        b,
        at: a.at ?? b.at,
        gross,
        tare,
        net: num(t.net),
        status,
        diff,
        lightBy: light ? (usual as number) - (tare as number) : null,
        usualTare: usual,
        operator: t.operator ?? null,
        customerKey: t.customerId != null ? `c${t.customerId}` : null,
        customerName: t.customerName ?? null,
        grossCam: t.grossCam ?? null,
        tareCam: t.tareCam ?? null,
        plateDiff: !!t.plateDiff,
      });
    });
    rows.push(...(d.unslipped ?? []));
  }
  return { trips, rows };
}

// ───────── 条件 ─────────

export type ViewKind = 'car' | 'time';
export interface Cond {
  st: CarStatus[];
  cust: string[];
  /** 重さの物差し。net は車ごとだけで効く */
  wb: 'gross' | 'net';
  /** kg */
  wlo: number | null;
  whi: number | null;
  rd: 'all' | 'in' | 'out';
  /** どの読み。時刻順だけで効く */
  kind: 'all' | LegRole;
  /** カメラの車番が伝票の車番と違う趟だけ（大王 2026-11-24・記録頁で標すだけ） */
  cam: 'all' | 'diff';
}
export const emptyCond = (): Cond => ({ st: [], cust: [], wb: 'gross', wlo: null, whi: null, rd: 'all', kind: 'all', cam: 'all' });

const hasWeight = (c: Cond): boolean => c.wlo != null || c.whi != null;
/** 状態以外（「絞り込み N」の N） */
export const moreCount = (c: Cond): number =>
  c.cust.length + (hasWeight(c) ? 1 : 0) + (c.rd !== 'all' ? 1 : 0) + (c.kind !== 'all' ? 1 : 0) + (c.cam !== 'all' ? 1 : 0);
export const hasCond = (c: Cond): boolean => c.st.length > 0 || moreCount(c) > 0;

/** いまの見方では効かない条件（帯に「効きません」と書く。黙って無視しない） */
export const weightIdle = (c: Cond, view: ViewKind): boolean => hasWeight(c) && view === 'time' && c.wb === 'net';
export const kindIdle = (c: Cond, view: ViewKind): boolean => c.kind !== 'all' && view === 'car';
/** いま実際に効いている条件があるか（0 件の箱・「小読みを外しています」の判定） */
export const effectiveCond = (c: Cond, view: ViewKind): boolean =>
  c.st.length > 0 || c.cust.length > 0 || c.rd !== 'all' || c.cam !== 'all' || (hasWeight(c) && !weightIdle(c, view)) || (c.kind !== 'all' && !kindIdle(c, view));

export const toggleStatus = (c: Cond, s: CarStatus): Cond =>
  ({ ...c, st: c.st.includes(s) ? c.st.filter((x) => x !== s) : CAR_STATUSES.filter((x) => x === s || c.st.includes(x)) });
export const toggleCust = (c: Cond, key: string): Cond =>
  ({ ...c, cust: c.cust.includes(key) ? c.cust.filter((x) => x !== key) : [...c.cust, key] });
/** 「この中を解除」: 状態は残す */
export const clearMore = (c: Cond): Cond => ({ ...emptyCond(), st: c.st });

// ───────── 筛选条の 3 つの釦・頂上の 2 つの数（裁定 347〔仮番〕・D 稿 HAU5・大王 12-05「按车看叠草稿」「留在顶部」） ─────────

/** 筛选条に出す 3 つ。状態の 5 つ・客・重さ・收出・读数・吨位・时间轴は「更多▾」の中（功能は消さない） */
export type QuickChip = 'all' | 'noslip' | 'camdiff';
export const QUICK_CHIPS: readonly QuickChip[] = ['all', 'noslip', 'camdiff'];

/**
 * いま点いている釦。状態・カメラの組み合わせが釦 1 つで言えない（更多で 2 つ選んだ等）なら null ——
 * どれも点けない（「全部称重」が点いたまま絞られている、という嘘を出さない）。客・重さ・收出・读数は釦と独立
 */
export function quickChipOn(c: Cond): QuickChip | null {
  if (c.cam === 'all' && c.st.length === 0) return 'all';
  if (c.cam === 'all' && c.st.length === 1 && c.st[0] === 'noslip') return 'noslip';
  if (c.cam === 'diff' && c.st.length === 0) return 'camdiff';
  return null;
}

/** 釦を押した。点いている釦をもう一度押すと全部へ戻る。更多の他の条件（客・重さ・收出・读数）は残す */
export function applyQuickChip(c: Cond, k: QuickChip): Cond {
  if (k === 'all' || quickChipOn(c) === k) return { ...c, st: [], cam: 'all' };
  if (k === 'noslip') return { ...c, st: ['noslip'], cam: 'all' };
  return { ...c, st: [], cam: 'diff' };
}

/** 頂上の数（对不上・空车偏轻）が点いている＝その状態だけを見ている */
export const onlyStatusOn = (c: Cond, s: CarStatus): boolean => c.cam === 'all' && c.st.length === 1 && c.st[0] === s;

/** 頂上の数を押した: その状態だけ。もう一度押すと全部へ。更多の他の条件は残す */
export const onlyStatus = (c: Cond, s: CarStatus): Cond => ({ ...c, st: onlyStatusOn(c, s) ? [] : [s], cam: 'all' });

/** 頂上の 2 つの数（对不上・空车偏轻）が持つ状態 */
export const TOP_STATUSES: readonly CarStatus[] = ['diff', 'light'];

/** 「更多▾」の数: 中で効いている条件のうち、点いている釦・頂上の数では言い表せていない物 */
export function moreBadge(c: Cond): number {
  const rest = c.cust.length + (hasWeight(c) ? 1 : 0) + (c.rd !== 'all' ? 1 : 0) + (c.kind !== 'all' ? 1 : 0);
  if (quickChipOn(c) !== null || TOP_STATUSES.some((s) => onlyStatusOn(c, s))) return rest;
  return rest + c.st.length + (c.cam !== 'all' ? 1 : 0);
}

/** t の入力（「5」「5.5」「５」）→ kg。空・読めない・負は null */
export function parseTon(text: string): number | null {
  const s = text.normalize('NFKC').trim().replace(/t$/i, '').trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 1000);
}
export const tonText = (kg: number | null): string => (kg == null ? '' : String(Math.round(kg / 100) / 10));
export const WEIGHT_PRESETS: readonly { lo: number | null; hi: number | null }[] = [
  { lo: null, hi: 5000 }, { lo: 5000, hi: 10000 }, { lo: 10000, hi: null },
];

interface Facts { status: CarStatus; cust: string | null; out: boolean | null; kg: number | null; role: LegRole | null; plateDiff: boolean }

function passes(f: Facts, c: Cond, view: ViewKind, skipStatus: boolean): boolean {
  if (!skipStatus && c.st.length && !c.st.includes(f.status)) return false;
  if (c.cust.length && (!f.cust || !c.cust.includes(f.cust))) return false;
  if (hasWeight(c) && !weightIdle(c, view)) {
    if (f.kg == null) return false;
    if (c.wlo != null && f.kg < c.wlo) return false;
    if (c.whi != null && f.kg > c.whi) return false;
  }
  if (c.rd !== 'all' && (f.out == null || f.out !== (c.rd === 'out'))) return false;
  if (view === 'time' && c.kind !== 'all' && f.role !== c.kind) return false;
  if (c.cam === 'diff' && !f.plateDiff) return false;
  return true;
}

// ───────── 車ごと ─────────

export type CarItem = { type: 'trip'; key: string; trip: Trip } | { type: 'row'; key: string; row: ScaleHistoryRow };

const tripFacts = (t: Trip, c: Cond): Facts =>
  ({ status: t.status, cust: t.customerKey, out: t.out, kg: c.wb === 'net' ? t.net : t.gross, role: null, plateDiff: t.plateDiff });
/** 伝票の無い読みは客も向きも正味も無い。その条件が掛かっていれば外れる */
const rowFacts = (r: ScaleHistoryRow, c: Cond): Facts =>
  ({ status: 'noslip', cust: null, out: null, kg: c.wb === 'net' ? null : r.value, role: null, plateDiff: false });

export interface CarList { items: CarItem[]; /** 状態を選んでいないときの「車にまとまらない読み」の件数 */ loose: number }

export function carList(trips: readonly Trip[], rows: readonly ScaleHistoryRow[], c: Cond): CarList {
  const items: CarItem[] = trips.filter((t) => passes(tripFacts(t, c), c, 'car', false)).map((t) => ({ type: 'trip', key: `t:${t.key}`, trip: t }));
  const okRows = rows.filter((r) => passes(rowFacts(r, c), c, 'car', true));
  if (c.st.includes('noslip')) items.push(...okRows.map((r): CarItem => ({ type: 'row', key: `r:${r.id}`, row: r })));
  return { items, loose: c.st.length ? 0 : okRows.length };
}

// ───────── 時刻順（条件つき） ─────────

export interface ScaleEvent {
  key: string;
  at: string;
  kg: number;
  role: LegRole | null;
  status: CarStatus;
  trip: Trip | null;
  row: ScaleHistoryRow | null;
  /** 取り入れ方（車が降りた後／揺れ中）。安定・手打ち・伝票なしは null */
  mode?: ScaleHistoryTakeMode | null;
}

/** 時刻順の 1 行の札（状態・どの格・取り入れ方） */
export const EVENT_STATUS_KEY: Record<CarStatus, TranslationKey> = {
  diff: 'scaleHistory.st.row.diff', noslip: 'scaleHistory.st.row.noslip', light: 'scaleHistory.st.row.light', wait: 'scaleHistory.st.row.wait', ok: 'scaleHistory.st.row.ok',
};
export function eventHowText(e: Pick<ScaleEvent, 'role' | 'status' | 'mode'>, t: (key: TranslationKey) => string): string {
  const how = (e.role == null ? t('scaleHistory.car.noslipText') : e.role === 'gross' ? t('scaleHistory.ev2.gross') : t('scaleHistory.ev2.tare'))
    + takeModeSuffix(e.mode, t);
  if (e.status === 'diff' || e.status === 'noslip' || e.status === 'light') return `${t(EVENT_STATUS_KEY[e.status])} · ${how}`;
  return how;
}

export function eventsOf(trips: readonly Trip[], rows: readonly ScaleHistoryRow[]): ScaleEvent[] {
  const out: ScaleEvent[] = [];
  for (const t of trips) {
    for (const leg of [t.a, t.b]) {
      if (leg.at == null || leg.kg == null) continue;
      out.push({ key: `t:${t.key}:${leg.role}`, at: leg.at, kg: leg.kg, role: leg.role, status: t.status, trip: t, row: null, mode: leg.mode ?? null });
    }
  }
  for (const r of rows) out.push({ key: `r:${r.id}`, at: r.tripStartedAt, kg: r.value, role: null, status: 'noslip', trip: null, row: r, mode: r.takeMode ?? null });
  return out;
}

const eventFacts = (e: ScaleEvent): Facts =>
  ({ status: e.status, cust: e.trip?.customerKey ?? null, out: e.trip ? e.trip.out : null, kg: e.kg, role: e.role, plateDiff: e.trip?.plateDiff ?? false });

export const eventList = (events: readonly ScaleEvent[], c: Cond): ScaleEvent[] =>
  events.filter((e) => passes(eventFacts(e), c, 'time', false));

/** 5 つの釦の数。状態以外の条件を掛けた後で数える（押したら何件になるかが分かる） */
export function statusCounts(trips: readonly Trip[], rows: readonly ScaleHistoryRow[], c: Cond, view: ViewKind): Record<CarStatus, number> {
  const n: Record<CarStatus, number> = { diff: 0, noslip: 0, light: 0, wait: 0, ok: 0 };
  if (view === 'car') {
    for (const t of trips) if (passes(tripFacts(t, c), c, 'car', true)) n[t.status] += 1;
    for (const r of rows) if (passes(rowFacts(r, c), c, 'car', true)) n.noslip += 1;
  } else {
    for (const e of eventsOf(trips, rows)) if (passes(eventFacts(e), c, 'time', true)) n[e.status] += 1;
  }
  return n;
}

/** 「カメラの車番が違う」の数。それ以外の条件を掛けた後で数える（押したら何件になるかが分かる） */
export function camDiffCount(trips: readonly Trip[], c: Cond, view: ViewKind): number {
  const base: Cond = { ...c, cam: 'all' };
  let n = 0;
  if (view === 'car') {
    for (const t of trips) if (t.plateDiff && passes(tripFacts(t, base), base, 'car', false)) n += 1;
  } else {
    for (const e of eventsOf(trips, [])) if (e.trip?.plateDiff && passes(eventFacts(e), base, 'time', false)) n += 1;
  }
  return n;
}

/**
 * 3 つの釦の数＝押したら一覧に何行出るか（いまの見方・更多の他の条件を掛けた後。状態・カメラは外して数える）。
 * ⚠️ 時刻順で他に条件が無いと「全部称重」の一覧は読数そのまま（plain）になる —— そのときの数は画面が持つ
 * （{@link allChipIsPlain}・畳んだ後の行数）。ここは車・読みの数だけ
 */
export function quickChipCounts(trips: readonly Trip[], rows: readonly ScaleHistoryRow[], c: Cond, view: ViewKind): Record<QuickChip, number> {
  const base = statusCounts(trips, rows, { ...c, cam: 'all' }, view);
  // 車ごとの「全部」の一覧は車（趟）だけ。車にまとまらない読みは行に出さず下の一言（carList の loose）なので数えない
  const loose = view === 'car' ? carList(trips, rows, { ...c, st: [], cam: 'all' }).loose : 0;
  return {
    all: CAR_STATUSES.reduce((a, s) => a + base[s], 0) - loose,
    noslip: base.noslip,
    camdiff: camDiffCount(trips, { ...c, st: [] }, view),
  };
}

// ───────── 並べ替え ─────────

export type CarSortKey = 'plate' | 'inT' | 'outT' | 'gross' | 'tare' | 'net' | 'use';
export type TimeSortKey = 'tm' | 'w' | 'plate' | 'slip' | 'use';
export interface Sort<K extends string> { k: K; d: 1 | -1 }
export const DEFAULT_CAR_SORT: Sort<CarSortKey> = { k: 'inT', d: -1 };
export const DEFAULT_TIME_SORT: Sort<TimeSortKey> = { k: 'tm', d: -1 };
/** 最初の一押しで大きい方・新しい方が上に来る列 */
const DESC_FIRST: ReadonlySet<string> = new Set(['inT', 'outT', 'gross', 'tare', 'net', 'tm', 'w']);

export const isDefaultSort = <K extends string>(s: Sort<K>, def: Sort<K>): boolean => s.k === def.k && s.d === def.d;
export function nextSort<K extends string>(cur: Sort<K>, k: K): Sort<K> {
  if (cur.k === k) return { k, d: cur.d === 1 ? -1 : 1 };
  return { k, d: DESC_FIRST.has(k) ? -1 : 1 };
}
export const reverseSort = <K extends string>(s: Sort<K>): Sort<K> => ({ k: s.k, d: s.d === 1 ? -1 : 1 });
/** 快捷键「重さで並べる」: 車ごとは 降ろした → 総重量 → 空車 と回る */
export function cycleWeightSort(cur: Sort<CarSortKey>): Sort<CarSortKey> {
  const order: CarSortKey[] = ['net', 'gross', 'tare'];
  const i = order.indexOf(cur.k);
  return { k: order[(i + 1) % order.length], d: -1 };
}

type Val = string | number | null;
/** 空は向きに関わらず末尾。同じなら新しい順 */
function compare(a: Val, b: Val, d: 1 | -1): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1;
  if (typeof a === 'number' && typeof b === 'number') return (a - b) * d;
  return String(a).localeCompare(String(b), 'ja', { numeric: true }) * d;
}
const tie = (a: string | null, b: string | null): number => compare(a, b, -1);

const carVal = (it: CarItem, k: CarSortKey): Val => {
  if (it.type === 'row') {
    const r = it.row;
    return k === 'inT' ? r.tripStartedAt : k === 'gross' ? r.value : k === 'use' ? USE_ORDER.noslip : null;
  }
  const t = it.trip;
  switch (k) {
    case 'plate': return t.plate == null ? null : Number(t.plate);
    case 'inT': return t.a.at;
    case 'outT': return t.b.at;
    case 'gross': return t.gross;
    case 'tare': return t.tare;
    case 'net': return t.net;
    case 'use': return USE_ORDER[t.status];
  }
};
const carAt = (it: CarItem): string | null => (it.type === 'row' ? it.row.tripStartedAt : it.trip.at);

export function sortCars(items: readonly CarItem[], s: Sort<CarSortKey>): CarItem[] {
  return [...items].sort((x, y) => compare(carVal(x, s.k), carVal(y, s.k), s.d) || tie(carAt(x), carAt(y)));
}

const eventVal = (e: ScaleEvent, k: TimeSortKey): Val => {
  switch (k) {
    case 'tm': return e.at;
    case 'w': return e.kg;
    case 'plate': return e.trip?.plate == null ? null : Number(e.trip.plate);
    case 'slip': return e.trip?.slipNos[0] ?? null;
    case 'use': return USE_ORDER[e.status];
  }
};
export function sortEvents(events: readonly ScaleEvent[], s: Sort<TimeSortKey>): ScaleEvent[] {
  return [...events].sort((x, y) => compare(eventVal(x, s.k), eventVal(y, s.k), s.d) || tie(x.at, y.at));
}

// ───────── どの一覧を出すか ─────────

export type ListMode = 'search' | 'car' | 'events' | 'plain';
/** search = 検索語・重さ梯子・時刻帯が掛かっている（今までの検索の一覧）。plain = 条件なしの時刻順（今までの一覧） */
export function listMode(o: { searching: boolean; view: ViewKind; cond: Cond; sort: Sort<TimeSortKey> }): ListMode {
  if (o.searching) return 'search';
  if (o.view === 'car') return 'car';
  return hasCond(o.cond) || !isDefaultSort(o.sort, DEFAULT_TIME_SORT) ? 'events' : 'plain';
}

/** 時刻順で「全部称重」を押すと読数そのままの一覧（plain）になるか —— なるなら釦の数は畳んだ後の行数（画面が数える） */
export const allChipIsPlain = (view: ViewKind, c: Cond, sort: Sort<TimeSortKey>): boolean =>
  view === 'time' && moreCount({ ...c, cam: 'all' }) === 0 && isDefaultSort(sort, DEFAULT_TIME_SORT);

// ───────── 客の候補 ─────────

export interface CustOption { key: string; name: string; trips: number }
export function customerOptions(trips: readonly Trip[], q: string): CustOption[] {
  const by = new Map<string, CustOption>();
  for (const t of trips) {
    if (!t.customerKey) continue;
    const o = by.get(t.customerKey);
    if (o) o.trips += 1;
    else by.set(t.customerKey, { key: t.customerKey, name: t.customerName ?? '', trips: 1 });
  }
  const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const needle = fold(q);
  return [...by.values()]
    .filter((o) => !needle || fold(o.name).includes(needle))
    .sort((a, b) => b.trips - a.trips || a.name.localeCompare(b.name, 'ja'));
}

// ───────── 小結・最近 ─────────

export interface DaySummary { weighs: number; cars: number; inKg: number; outKg: number; diff: number; light: number; wait: number; noslip: number }
export function summarize(trips: readonly Trip[], rows: readonly ScaleHistoryRow[]): DaySummary {
  const plates = new Set<string>();
  const s: DaySummary = { weighs: rows.length, cars: 0, inKg: 0, outKg: 0, diff: 0, light: 0, wait: 0, noslip: rows.length };
  for (const t of trips) {
    s.weighs += (t.a.kg != null ? 1 : 0) + (t.b.kg != null ? 1 : 0);
    if (t.plate) plates.add(`${t.day}:${t.plate}`); else s.cars += 1;
    if (t.net != null) { if (t.out) s.outKg += t.net; else s.inKg += t.net; }
    if (t.status === 'diff') s.diff += 1;
    if (t.status === 'light') s.light += 1;
    if (t.status === 'wait') s.wait += 1;
  }
  s.cars += plates.size;
  return s;
}

/** 開単頁から来たとき先頭に置く「最近 N 分」。now は JST の壁時計 ISO */
export function recentItems(trips: readonly Trip[], rows: readonly ScaleHistoryRow[], now: string, minutes = 30): CarItem[] {
  const t0 = Date.parse(`${now.slice(0, 19)}Z`) - minutes * 60_000;
  const within = (at: string | null) => at != null && Date.parse(`${at.slice(0, 19)}Z`) >= t0;
  const items: CarItem[] = [
    ...trips.filter((t) => within(t.b.at) || within(t.a.at)).map((t): CarItem => ({ type: 'trip', key: `t:${t.key}`, trip: t })),
    ...rows.filter((r) => within(r.tripStartedAt)).map((r): CarItem => ({ type: 'row', key: `r:${r.id}`, row: r })),
  ];
  return sortCars(items, DEFAULT_CAR_SORT);
}

// ───────── 車番の履歴（車番を押した右欄・重さだけ） ─────────

/** 空車が「いつも」より軽いと見る差（後端 LIGHT_TARE_KG と同じ） */
export const LIGHT_TARE_KG = 100;
export interface PlateVisit { key: string; at: string; slipNo: number; slipNos: number[]; gross: number | null; tare: number | null; net: number | null; light: boolean }
export interface PlateVisits { visits: PlateVisit[]; usual: number | null; samples: number }

/**
 * 1 回 = 1 趟（後端 pastTrips と同じ畳み方）。明細の行ごとに数えると、3 明細の 1 回で「3 回以上」を満たし、
 * 荷下ろし途中の皮重が空車に混ざる（PR #1495 の Codex 意見）。
 * ① 伝票ごと: 総重量 = 行番号の最初の総重量、空車 = 行番号の最後の空車
 * ② 拆単: 同じ日・同じ最初の総重量の伝票は 1 趟、空車はその趟の最後の伝票の空車（途中の伝票の空車は荷下ろし中の値のことがある）
 * 作廃と重さの無い伝票は外す。いつもの空車 = 新しい方から 10 趟の空車の中央値（3 趟以上あるときだけ）
 */
export function plateVisits(lines: readonly ScaleHistorySlipLine[]): PlateVisits {
  const pos = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const slips = new Map<number, { slipId: number; slipNo: number; at: string; lines: ScaleHistorySlipLine[] }>();
  for (const l of lines) {
    if (l.isVoid) continue;
    const s = slips.get(l.slipId) ?? { slipId: l.slipId, slipNo: l.slipNo, at: l.at, lines: [] };
    s.lines.push(l);
    slips.set(l.slipId, s);
  }
  const perSlip = [...slips.values()]
    .map((s) => {
      const asc = [...s.lines].sort((a, b) => a.lineNo - b.lineNo);
      const gross = asc.map((l) => pos(l.gross?.value)).find((v) => v != null) ?? null;
      const tare = [...asc].reverse().map((l) => pos(l.tare?.value)).find((v) => v != null) ?? null;
      return { ...s, gross, tare };
    })
    .filter((s) => s.gross != null || s.tare != null)
    .sort((a, b) => a.at.localeCompare(b.at) || a.slipId - b.slipId);
  const trips = new Map<string, typeof perSlip>();
  for (const s of perSlip) {
    const k = `${s.at.slice(0, 10)}|${s.gross == null ? `s${s.slipId}` : s.gross}`;
    trips.set(k, [...(trips.get(k) ?? []), s]);
  }
  const base = [...trips.values()]
    .map((g) => {
      const first = g[0];
      const gross = first.gross;
      const tare = g[g.length - 1].tare;
      return {
        key: `${first.slipId}`, at: first.at, slipNo: first.slipNo, slipNos: g.map((s) => s.slipNo),
        gross, tare, net: gross != null && tare != null ? gross - tare : null,
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  const tares = base.map((v) => v.tare).filter((v): v is number => v != null).slice(0, 10);
  let usual: number | null = null;
  if (tares.length >= 3) {
    const s = [...tares].sort((a, b) => a - b);
    const m = s.length >> 1;
    usual = s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }
  const visits = base.map((v) => ({ ...v, light: usual != null && v.tare != null && usual - v.tare >= LIGHT_TARE_KG }));
  return { visits, usual, samples: tares.length };
}

// ───────── 写し（LINE へ貼る日本語の一段・客の名前は入れない） ─────────

const WD = ['日', '月', '火', '水', '木', '金', '土'];
const kgJa = (n: number | null): string => (n == null ? '—' : `${n.toLocaleString('ja-JP')} kg`);
const hmOf = (iso: string | null): string => (iso ? iso.slice(11, 16) : '--:--');

export function tripCopyText(t: Trip): string {
  const [y, m, d] = t.day.split('-').map(Number);
  const wd = WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const head = [`車番 ${t.plate ?? '—'}${t.tripsOfPlate > 1 ? `（第${t.tripNo}回）` : ''}`];
  if (t.slipNos.length) head.push(`伝票 ${t.slipNos.join('・')}`);
  const name = (leg: Leg) => (leg.role === 'gross' ? (t.out ? '積んだ後' : '総重量') : '空車');
  const lines = [
    `${m}/${d}(${wd}) 大秤の記録`,
    head.join(' '),
    `入 ${hmOf(t.a.at)} ${name(t.a)} ${kgJa(t.a.kg)}`,
    `出 ${hmOf(t.b.at)} ${name(t.b)} ${kgJa(t.b.kg)}`,
  ];
  if (t.net != null) lines.push(`${t.out ? '積んだ' : '降ろした'} ${kgJa(t.net)}`);
  lines.push('※秤の自動読み取り');
  return lines.join('\n');
}

// ───────── 保存（同じ PC に残す・客は id の鍵だけ） ─────────

export const COND_STORAGE_KEY = 'scaleHistory.cond.v1';
export interface SavedView { view: ViewKind; cond: Cond; sc: Sort<CarSortKey>; stt: Sort<TimeSortKey> }
export const defaultSaved = (): SavedView => ({ view: 'car', cond: emptyCond(), sc: DEFAULT_CAR_SORT, stt: DEFAULT_TIME_SORT });

const CAR_KEYS: readonly CarSortKey[] = ['plate', 'inT', 'outT', 'gross', 'tare', 'net', 'use'];
const TIME_KEYS: readonly TimeSortKey[] = ['tm', 'w', 'plate', 'slip', 'use'];
const kgOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
function sortOf<K extends string>(v: unknown, keys: readonly K[], def: Sort<K>): Sort<K> {
  const o = v as { k?: unknown; d?: unknown } | null;
  return o && keys.includes(o.k as K) && (o.d === 1 || o.d === -1) ? { k: o.k as K, d: o.d } : def;
}

/** restored = 条件か並び順が前回から持ち越された（帯に「前回の続き」と出す） */
export function parseSaved(raw: string | null | undefined): { saved: SavedView; restored: boolean } {
  const def = defaultSaved();
  if (!raw) return { saved: def, restored: false };
  try {
    const o = JSON.parse(raw) as Partial<SavedView> | null;
    if (!o || typeof o !== 'object') return { saved: def, restored: false };
    const c = (o.cond ?? {}) as Partial<Cond>;
    const cond: Cond = {
      st: CAR_STATUSES.filter((s) => Array.isArray(c.st) && c.st.includes(s)),
      cust: Array.isArray(c.cust) ? c.cust.filter((k): k is string => typeof k === 'string' && /^c\d+$/.test(k)) : [],
      wb: c.wb === 'net' ? 'net' : 'gross',
      wlo: kgOrNull(c.wlo),
      whi: kgOrNull(c.whi),
      rd: c.rd === 'in' || c.rd === 'out' ? c.rd : 'all',
      kind: c.kind === 'gross' || c.kind === 'tare' ? c.kind : 'all',
      cam: c.cam === 'diff' ? 'diff' : 'all',
    };
    const saved: SavedView = {
      view: o.view === 'time' ? 'time' : 'car',
      cond,
      sc: sortOf(o.sc, CAR_KEYS, DEFAULT_CAR_SORT),
      stt: sortOf(o.stt, TIME_KEYS, DEFAULT_TIME_SORT),
    };
    const restored = hasCond(cond) || !isDefaultSort(saved.sc, DEFAULT_CAR_SORT) || !isDefaultSort(saved.stt, DEFAULT_TIME_SORT);
    return { saved, restored };
  } catch {
    return { saved: def, restored: false };
  }
}
export const serializeSaved = (s: SavedView): string => JSON.stringify(s);
