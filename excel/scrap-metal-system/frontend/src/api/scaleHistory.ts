import client from './client';
import type { ScaleTakeResult } from './scale';
import { mergeSearchPages, searchPages } from '../utils/scaleHistoryQuery';

/** 大秤履歴（裁定 229〔仮番〕）。時刻は JST の壁時計（秒まで）で届く */

/** 取り入れ方（V209・大秤データ活用 第 1・2 条〔仮番〕）。JUST_LEFT＝車が降りた後／UNSTABLE＝揺れ中（安定前）。安定は届かない */
export type ScaleHistoryTakeMode = 'JUST_LEFT' | 'UNSTABLE';

export type ScaleHistoryStatus = 'USED' | 'EDITED' | 'TAKEN_UNSAVED' | 'GUESS' | 'SAME_TRIP' | 'UNUSED' | 'PEAK';

export interface ScaleHistoryRow {
  id: number;
  kind: 'STABLE' | 'PEAK';
  value: number;
  tripStartedAt: string;
  startedAt: string;
  endedAt?: string | null;
  status: ScaleHistoryStatus;
  slipId?: number | null;
  slipNo?: number | null;
  plate?: string | null;
  slipVoid?: boolean;
  field?: 'gross' | 'tare' | null;
  lineNo?: number | null;
  slipValue?: number | null;
  clockSkewMs?: number | null;
  agentId?: string | null;
  /** この読数を「車が降りた後」に取り入れた（安定・取り入れ無しは届かない） */
  takeMode?: ScaleHistoryTakeMode | null;
  /** その読数の時に秤の上にいたとカメラが見た車（V231〔仮番〕）。まだ聞いていない読数・700kg 未満は届かない */
  cam?: ScaleHistoryCam | null;
  /** 重さの動きが在る（{@link ScaleHistoryCurve}）。無い読数・旧い後端は届かない */
  curve?: boolean | null;
}

/** 一度の乗り降りの重さの動き（大王 2026-12-21）。時間はどれも乗り始めからのミリ秒・次の点までは同じ重さ */
export interface ScaleHistoryCurve {
  startedAt: string;
  endedAt: string;
  points: [number, number][];
  /** 止まっていた間 */
  holds?: { fromMs: number; toMs: number }[];
  /** この読数を記録した位置 */
  atMs: number;
}

/**
 * カメラが見た車（大王 2026-11-24）。SOLID＝2 台一致、または 1 台で 2 枚とも同じ番号（11-27）／WEAK＝読めたが弱い／UNPLATED＝板なし（叉車・台車）／
 * UNREAD＝待読（杂项に数えない）／AMBIGUOUS＝2 台が違う番号／NONE＝進場なし。番号は SOLID・WEAK のときだけ
 */
export type ScaleHistoryCamState = 'SOLID' | 'WEAK' | 'UNPLATED' | 'UNREAD' | 'AMBIGUOUS' | 'NONE';
export interface ScaleHistoryCam {
  state: ScaleHistoryCamState;
  plateNo?: string | null;
  region?: string | null;
  classNo?: string | null;
  kana?: string | null;
  full?: boolean;
  vehicleType?: string | null;
  /** どこで読んだか（V235）。YARD＝来場の自動読み／F8＝店員が F8・看车牌で読んだ／PREFETCH＝看车牌の先読み。旧い後端は届かない */
  source?: 'YARD' | 'F8' | 'PREFETCH' | null;
  /** 看车牌・F8 で撮った時刻（JST 壁時計）。YARD は null */
  lookTakenAt?: string | null;
}

/** 取り入れ 1 つの秤上の車（state が null＝読数に結べない・まだ記録の行が無い） */
export interface ScaleHistoryTakePlate {
  takeId: number;
  eventId?: number | null;
  state?: ScaleHistoryCamState | null;
  plateNo?: string | null;
  region?: string | null;
  classNo?: string | null;
  kana?: string | null;
  full?: boolean;
}

/** ふだんの空車（直近 10 趟の幅と中位数・samples は 3 以上） */
export interface ScaleHistoryUsualTare { plate: string; samples: number; min: number; max: number; median: number }

export interface ScaleHistoryDayCount { day: string; all: number; unused: number; peak: number }

export interface ScaleHistorySearchResult {
  rows: ScaleHistoryRow[];
  total: number;
  nearRows?: ScaleHistoryRow[];
  nearTotal: number;
  all: number;
  unused: number;
  peak: number;
  byDay: ScaleHistoryDayCount[];
}

export type ScaleHistoryCellHow = 'SCALE' | 'EDITED' | 'GUESS' | 'TYPED';

export interface ScaleHistoryCell {
  value: number;
  how: ScaleHistoryCellHow;
  readingId?: number | null;
  readingValue?: number | null;
  readingAt?: string | null;
  takeMode?: ScaleHistoryTakeMode | null;
}

export interface ScaleHistorySlipLine {
  slipId: number;
  slipNo: number;
  at: string;
  plate?: string | null;
  isVoid?: boolean;
  lineNo: number;
  gross: ScaleHistoryCell;
  tare: ScaleHistoryCell;
}

export interface ScaleHistorySlipSearch { lines: ScaleHistorySlipLine[]; total: number; days: string[] }

export interface ScaleHistorySlipDetail {
  found: boolean;
  slipNo?: number | null;
  day?: string | null;
  plate?: string | null;
  isVoid?: boolean;
  lines?: ScaleHistorySlipLine[];
  readings?: ScaleHistoryRow[];
}

export interface ScaleHistoryGap { from: string; to: string; minutes: number }

export interface ScaleHistoryTrustDay {
  day: string;
  agentCount?: number | null;
  serverCount: number;
  agentRows: number;
  gaps?: ScaleHistoryGap[];
  purged?: boolean;
}

/** 消された範囲。from が無いのは「それより前を全部」 */
export interface ScaleHistoryPurgedRange {
  from?: string | null;
  to: string;
}

export interface ScaleHistoryTrust {
  today: string;
  recordStart?: string | null;
  lastSync?: string | null;
  syncStale?: boolean;
  skewMs?: number | null;
  pending: number;
  agentKnown?: boolean;
  connected?: boolean;
  liveValue?: number | null;
  days?: ScaleHistoryTrustDay[];
  purgedRanges?: ScaleHistoryPurgedRange[];
  /** 大秤が空なのに 0 に戻っていない分数（10 分から） */
  emptyMin?: number | null;
}

export interface ScaleHistorySearchParams {
  from: string;
  to: string;
  min?: number;
  max?: number;
  exact?: number;
  hourFrom?: number;
  hourTo?: number;
  filter?: 'unused' | 'peak';
  limit?: number;
  offset?: number;
}

export interface ScaleHistoryPurgeLog {
  id: number;
  kind: 'MANUAL' | 'RETENTION' | 'SETTING';
  fromDay?: string | null;
  toDay?: string | null;
  events: number;
  spans: number;
  actor: string;
  purgedAt: string;
  note?: string | null;
}

export interface ScaleHistoryUseTarget {
  readingId: number;
  targetRef: string;
  targetSlipId: number | null;
  targetRow: number;
  targetField: 'gross' | 'tare';
}

/** 按车看の一趟（裁定 247・248〔仮番〕）。拆単は 1 行に畳まれて届く。車番 0／空は plate が無い */
export interface ScaleHistoryTruckTrip {
  plate?: string | null;
  slipNos?: number[];
  slipIds?: number[];
  direction?: 'IN' | 'OUT';
  tripNo?: number;
  tripsOfPlate?: number;
  inAt?: string | null;
  gross?: number | null;
  grossHow?: ScaleHistoryCellHow | null;
  outAt?: string | null;
  tare?: number | null;
  tareHow?: ScaleHistoryCellHow | null;
  net?: number | null;
  mismatch?: boolean;
  operator?: string | null;
  usualTare?: number | null;
  lightTare?: boolean;
  customerId?: number | null;
  customerName?: string | null;
  grossReading?: number | null;
  tareReading?: number | null;
  grossTakeMode?: ScaleHistoryTakeMode | null;
  tareTakeMode?: ScaleHistoryTakeMode | null;
  /** 進来・出去の読数の時にカメラが見た車（推定の格には付かない） */
  grossCam?: ScaleHistoryCam | null;
  tareCam?: ScaleHistoryCam | null;
  /** 伝票の車番とカメラ（SOLID）の車番が違う —— 記録頁で標すだけ */
  plateDiff?: boolean;
}

export interface ScaleHistoryTruckDay {
  day: string;
  trips?: ScaleHistoryTruckTrip[];
  mismatch?: number;
  lightTare?: number;
  /** 伝票の付かない 700kg 以上の読数 */
  unslipped?: ScaleHistoryRow[];
  /** 車番対不上（カメラ）の趟の数 */
  plateDiff?: number;
}

export interface ScaleHistoryTruckRange {
  from: string;
  to: string;
  /** 範囲が長すぎて終わりの側だけ返した */
  clamped?: boolean;
  days?: ScaleHistoryTruckDay[];
}

export const scaleHistoryApi = {
  trucks: async (day: string, signal?: AbortSignal): Promise<ScaleHistoryTruckDay> =>
    (await client.get('/scale/history/trucks', { params: { day }, signal })).data,
  trucksRange: async (from: string, to: string, signal?: AbortSignal): Promise<ScaleHistoryTruckRange> =>
    (await client.get('/scale/history/trucks-range', { params: { from, to }, signal })).data,
  search: async (params: ScaleHistorySearchParams, signal?: AbortSignal): Promise<ScaleHistorySearchResult> =>
    (await client.get('/scale/history/search', { params, signal })).data,
  /** limit がサーバの 1 回の上限を超えても、その件数まで読む */
  searchUpTo: async (params: Omit<ScaleHistorySearchParams, 'offset' | 'limit'>, limit: number, signal?: AbortSignal): Promise<ScaleHistorySearchResult> =>
    mergeSearchPages(await Promise.all(searchPages(limit).map((p) => scaleHistoryApi.search({ ...params, ...p }, signal)))),
  day: async (day: string, signal?: AbortSignal): Promise<ScaleHistoryRow[]> =>
    (await client.get('/scale/history/day', { params: { day }, signal })).data,
  byPlate: async (plate: number, from: string, to: string, signal?: AbortSignal): Promise<ScaleHistorySlipSearch> =>
    (await client.get('/scale/history/by-plate', { params: { plate: String(plate), from, to }, signal })).data,
  /** カメラが秤の上にこの車番を見た読数（伝票の車番では引けない車も出る） */
  byCamPlate: async (plate: number, from: string, to: string, signal?: AbortSignal): Promise<ScaleHistoryRow[]> =>
    (await client.get('/scale/history/by-cam-plate', { params: { plate: String(plate), from, to }, signal })).data,
  /** 開単頁の総重量・皮重の取り入れ（scale_takes.id）ごとに、称った時に秤の上に居たとカメラが見た車（V231・50 件まで） */
  takePlates: async (ids: readonly number[], signal?: AbortSignal): Promise<ScaleHistoryTakePlate[]> =>
    (await client.get('/scale/history/take-plates', { params: { ids: ids.join(',') }, signal })).data,
  /** この車番のふだんの空車（直近 10 趟）。3 趟未満は 204 で null */
  usualTare: async (plate: string, excludeSlipId: number | null, signal?: AbortSignal): Promise<ScaleHistoryUsualTare | null> => {
    const r = await client.get('/scale/history/usual-tare', { params: { plate, ...(excludeSlipId != null ? { excludeSlipId } : {}) }, signal });
    return r.status === 204 || !r.data ? null : r.data;
  },
  /** この読数の重さの動き。無ければ 204 で null */
  curve: async (id: number, signal?: AbortSignal): Promise<ScaleHistoryCurve | null> => {
    const r = await client.get('/scale/history/curve', { params: { id }, signal });
    return r.status === 204 || !r.data ? null : r.data;
  },
  bySlip: async (no: number, signal?: AbortSignal): Promise<ScaleHistorySlipDetail> =>
    (await client.get('/scale/history/by-slip', { params: { no }, signal })).data,
  trust: async (signal?: AbortSignal): Promise<ScaleHistoryTrust> =>
    (await client.get('/scale/history/trust', { signal })).data,
  gaps: async (from: string, to: string, signal?: AbortSignal): Promise<Record<string, ScaleHistoryGap[]>> =>
    (await client.get('/scale/history/gaps', { params: { from, to }, signal })).data,
  use: async (target: ScaleHistoryUseTarget): Promise<ScaleTakeResult> =>
    (await client.post('/scale/history/use', target)).data,
  undoUse: async (readingId: number): Promise<{ ok: boolean }> =>
    (await client.post('/scale/history/use-undo', { readingId })).data,
  // ── 管理者 ──
  settings: async (): Promise<{ retentionMonths?: number | null }> =>
    (await client.get('/scale/history/settings')).data,
  retentionPreview: async (months: number | null): Promise<number> =>
    (await client.get('/scale/history/retention-preview', { params: months == null ? {} : { months } })).data.count,
  setRetention: async (months: number | null): Promise<{ retentionMonths?: number | null }> =>
    (await client.put('/scale/history/settings', { months })).data,
  purgePreview: async (from: string, to: string): Promise<number> =>
    (await client.get('/scale/history/purge-preview', { params: { from, to } })).data.count,
  /** count＝人が確かめた件数。違っていれば後端は何も消さず 409 */
  purge: async (from: string, to: string, count: number): Promise<{ events: number; spans: number }> =>
    (await client.post('/scale/history/purge', { from, to, count })).data,
  purges: async (): Promise<ScaleHistoryPurgeLog[]> =>
    (await client.get('/scale/history/purges')).data,
};
