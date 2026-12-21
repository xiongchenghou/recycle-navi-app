// ========== 大秤履歴: 検索語の読み取りと画面の判定（裁定 229〔仮番〕） ==========
// 打った語をどう読むか・どの範囲の件数か・行をどう言うか。画面に判定を埋めない。
import type { TranslationKey } from '../i18n';
import { camHasPlate } from './scaleCamPlate';
import type {
  ScaleHistoryTakeMode,
  ScaleHistoryCell, ScaleHistoryGap, ScaleHistoryPurgedRange, ScaleHistoryRow, ScaleHistorySearchResult, ScaleHistoryTrust, ScaleHistoryDayCount,
} from '../api/scaleHistory';

export type ReadMode = 'both' | 'plate' | 'weight';

/** 取り入れ方の一言（大秤データ活用 第 1・2 条〔仮番〕）。安定・無しは null＝何も足さない */
export const takeModeKey = (mode: ScaleHistoryTakeMode | null | undefined): TranslationKey | null =>
  mode === 'JUST_LEFT' ? 'scaleHistory.take.justLeft' : mode === 'UNSTABLE' ? 'scaleHistory.take.unstable' : null;
/** 後ろに足す「 · 安定前に取り入れ」。安定・無しは空文字 */
export const takeModeSuffix = (mode: ScaleHistoryTakeMode | null | undefined, t: (key: TranslationKey) => string): string => {
  const k = takeModeKey(mode);
  return k ? ` · ${t(k)}` : '';
};
export type RangeKey = 'today' | 'yest' | '7' | '30' | 'all' | 'pick';
export type ListFilter = 'all' | 'unused' | 'peak';

export type QueryChip =
  | { kind: 'slip'; no: number }
  | { kind: 'plate'; no: number }
  | { kind: 'under1t' }
  | { kind: 'tons'; label: string; min: number; max: number }
  | { kind: 'tonsFrom'; tons: number }
  | { kind: 'weightRange'; min: number; max: number }
  | { kind: 'hour'; hour: number }
  | { kind: 'exact'; value: number };

export interface ParsedQuery {
  raw: string;
  tokens: string[];
  slip: number | null;
  plate: number | null;
  /** 1〜4 桁の数字。車番にも重量にも読める */
  amb: number | null;
  exact: number | null;
  min: number | null;
  max: number | null;
  hour: number | null;
  bad: string[];
  chips: QueryChip[];
}

export function parseScaleQuery(input: string): ParsedQuery {
  const q = input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248))
    .replace(/，/g, ',').replace(/ｔ/g, 't').replace(/ｋｇ/gi, 'kg').replace(/[~～]/g, '〜').trim();
  const o: ParsedQuery = {
    raw: q, tokens: [], slip: null, plate: null, amb: null, exact: null, min: null, max: null, hour: null, bad: [], chips: [],
  };
  if (!q) return o;
  for (const t of q.split(/[\s\u3000]+/)) {
    o.tokens.push(t);
    let m: RegExpMatchArray | null;
    if (/^\d{6}$/.test(t)) {
      o.slip = Number(t);
      o.chips.push({ kind: 'slip', no: o.slip });
    } else if ((m = t.match(/^(?:車番?|车号?|車号|No\.?車)(\d{1,4})$/i))) {
      o.plate = Number(m[1]);
      o.chips.push({ kind: 'plate', no: o.plate });
    } else if (t === '〜1t') {
      o.min = 0; o.max = 999;
      o.chips.push({ kind: 'under1t' });
    } else if ((m = t.match(/^(\d{1,2})t台?$/i))) {
      o.min = Number(m[1]) * 1000; o.max = o.min + 999;
      o.chips.push({ kind: 'tons', label: `${m[1]}t`, min: o.min, max: o.max });
    } else if ((m = t.match(/^(\d{1,2})〜(\d{1,2})t$/i))) {
      o.min = Number(m[1]) * 1000; o.max = Number(m[2]) * 1000 + 999;
      o.chips.push({ kind: 'tons', label: `${m[1]}〜${m[2]}t`, min: o.min, max: o.max });
    } else if ((m = t.match(/^(\d{1,2})t〜$/i))) {
      o.min = Number(m[1]) * 1000; o.max = null;
      o.chips.push({ kind: 'tonsFrom', tons: Number(m[1]) });
    } else if ((m = t.match(/^(\d{1,5})[-〜](\d{1,5})$/))) {
      o.min = Number(m[1]); o.max = Number(m[2]);
      o.chips.push({ kind: 'weightRange', min: o.min, max: o.max });
    } else if ((m = t.match(/^(\d{1,2})(?:時|时|じ)台?$/))) {
      if (Number(m[1]) <= 23) { o.hour = Number(m[1]); o.chips.push({ kind: 'hour', hour: o.hour }); } else o.bad.push(t);
    } else if ((m = t.match(/^(\d{1,2}),(\d{3})(?:kg)?$/i))) {
      o.exact = Number(m[1] + m[2]);
      o.chips.push({ kind: 'exact', value: o.exact });
    } else if ((m = t.match(/^(\d{1,5})kg$/i))) {
      o.exact = Number(m[1]);
      o.chips.push({ kind: 'exact', value: o.exact });
    } else if (/^\d{5}$/.test(t)) {
      o.exact = Number(t);
      o.chips.push({ kind: 'exact', value: o.exact });
    } else if (/^\d{1,4}$/.test(t)) {
      o.amb = Number(t);
    } else {
      o.bad.push(t);
    }
  }
  return o;
}

export interface WeightPlan { exact?: number; min?: number; max?: number; hourFrom?: number; hourTo?: number }
export interface SearchPlan {
  slipNo: number | null;
  /** 番号だけ打った（その日へ移る。番号は一意なので 189「日付を替えない」に当たらない） */
  slipOnly: boolean;
  plate: number | null;
  weight: WeightPlan | null;
}

/** 語をどの問い合わせにするか。曖昧な数字は黙って片方に決めない */
export function searchPlan(p: ParsedQuery, read: ReadMode, filter: ListFilter, hours: [number, number] | null): SearchPlan {
  if (p.slip !== null) return { slipNo: p.slip, slipOnly: p.tokens.length === 1, plate: null, weight: null };
  const wantPlate = p.plate !== null || (p.amb !== null && read !== 'weight');
  const wantWeight = (p.amb !== null && read !== 'plate') || (p.plate === null && p.amb === null);
  // 読めない語だけなら一覧を出さない（読めなかったと言う。全件を見せて通ったように見せない）
  const onlyBad = p.bad.length > 0 && p.plate === null && p.amb === null && p.exact === null && p.min === null && p.max === null && p.hour === null;
  if (onlyBad) return { slipNo: null, slipOnly: false, plate: null, weight: null };
  const weight: WeightPlan = {};
  // 「1234 5t」: 重量は 5t と言っている。曖昧な数は車番として読む（押して「重量」にした時だけ重量）
  const rangeSaid = p.min !== null || p.max !== null;
  const ambAsWeight = p.amb !== null && wantWeight && (!rangeSaid || read === 'weight');
  const exact = ambAsWeight ? p.amb : p.exact;
  if (exact !== null) weight.exact = exact;
  if (p.min !== null) weight.min = p.min;
  if (p.max !== null) weight.max = p.max;
  const h = hours ?? (p.hour !== null ? [p.hour, p.hour] as [number, number] : null);
  if (h) { weight.hourFrom = h[0]; weight.hourTo = h[1]; }
  return {
    slipNo: null,
    slipOnly: false,
    plate: wantPlate && filter === 'all' ? (p.plate ?? p.amb) : null,
    weight: wantWeight ? weight : null,
  };
}

// ── 日付 ──

const pad2 = (n: number) => String(n).padStart(2, '0');
export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

export const RANGE_KEYS: readonly Exclude<RangeKey, 'pick'>[] = ['today', 'yest', '7', '30', 'all'];
/** 頭の行に出す日付（裁定 347〔仮番〕・D 稿 HAU5）。7 天・30 天・全部は「日期 ▾」の中（件数つき・削らない） */
export const HEAD_RANGE_KEYS: readonly Exclude<RangeKey, 'pick'>[] = ['today', 'yest'];
export const MORE_RANGE_KEYS: readonly Exclude<RangeKey, 'pick'>[] = ['7', '30', 'all'];

export type DateButton =
  | { kind: 'idle' }
  | { kind: 'range'; key: Exclude<RangeKey, 'pick'> }
  | { kind: 'pick'; from: string; to: string }
  | { kind: 'jump'; day: string };
/**
 * 「日期 ▾」の釦に何を書くか。今天・昨天を見ている間は「日期」のまま消灯（idle）。
 * ▾ の中の 7 天・30 天・全部・日を選んだときは、その名前を釦に出して灯す（今どこを見ているか頭で分かる）。
 * 伝票番号で日へ飛んだときはその日
 */
export function dateButton(key: RangeKey, pick: { from: string; to: string } | null, jumpDay: string | null): DateButton {
  if (jumpDay) return { kind: 'jump', day: jumpDay };
  if (key === 'pick') return pick ? { kind: 'pick', from: pick.from, to: pick.to } : { kind: 'idle' };
  return MORE_RANGE_KEYS.includes(key) ? { kind: 'range', key } : { kind: 'idle' };
}
const ALL_FROM = '2000-01-01';

export function rangeDays(key: RangeKey, today: string, pick: { from: string; to: string } | null): [string, string] {
  switch (key) {
    case 'today': return [today, today];
    case 'yest': { const y = addDays(today, -1); return [y, y]; }
    case '7': return [addDays(today, -6), today];
    case '30': return [addDays(today, -29), today];
    case 'all': return [ALL_FROM, today];
    default: return pick ? [pick.from, pick.to] : [today, today];
  }
}

export type DayCounts = Record<string, number>;

export function dayCountsOf(byDay: readonly ScaleHistoryDayCount[] | undefined, plateDays: readonly string[] | undefined, plateCount: DayCounts = {}): DayCounts {
  const out: DayCounts = {};
  for (const d of byDay ?? []) out[d.day] = (out[d.day] ?? 0) + d.all;
  for (const d of plateDays ?? []) out[d] = (out[d] ?? 0) + (plateCount[d] ?? 1);
  return out;
}

export function rangeCount(counts: DayCounts, from: string, to: string): number {
  let n = 0;
  for (const d of Object.keys(counts)) if (d >= from && d <= to) n += counts[d];
  return n;
}

/** 0 件のときの出口。今の範囲より広くて見つかる一番狭い範囲（押すまで移らない） */
/** a〜b が消された範囲にどれだけ掛かるか。「記録が無い」と「消した」を言い分けるため */
export function purgeCover(ranges: ScaleHistoryPurgedRange[] | undefined, a: string, b: string): 'none' | 'some' | 'all' {
  const hit = (ranges ?? [])
    .filter((r) => r.to >= a && (!r.from || r.from <= b))
    .sort((x, y) => (x.from ?? '').localeCompare(y.from ?? ''));
  if (!hit.length) return 'none';
  let next = a; // まだ覆われていない最初の日
  for (const r of hit) {
    if ((r.from ?? '') > next) return 'some';
    if (r.to >= next) next = addDays(r.to, 1);
    if (next > b) return 'all';
  }
  return 'some';
}

export function widerRange(counts: DayCounts, current: RangeKey, today: string): { key: RangeKey; count: number } | null {
  for (const key of RANGE_KEYS) {
    if (key === current) continue;
    const [a, b] = rangeDays(key, today, null);
    const n = rangeCount(counts, a, b);
    if (n > 0) return { key, count: n };
  }
  return null;
}

/** 重さの梯子 */
export const WEIGHT_LADDER: readonly { token: string; label: string }[] = [
  { token: '〜1t', label: '〜1t' },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((t) => ({ token: `${t}t`, label: `${t}t` })),
  { token: '10〜11t', label: '10〜11t' },
  { token: '12t〜', label: '12t〜' },
];

/** 梯子を押した: 重さの語を差し替え、同じ語をもう一度押すと外す */
export function toggleLadder(q: string, token: string): string {
  const parts = q.trim().split(/[\s\u3000]+/).filter(Boolean);
  const isWeight = (t: string) => /t(台)?$|t〜$/i.test(t);
  const has = parts.includes(token);
  const rest = parts.filter((t) => !isWeight(t));
  if (!has) rest.push(token);
  return rest.join(' ');
}

// ── 行の言い方 ──

export type RowDot = '' | 'un' | 'gs' | 'pk' | 'ed' | 'sv' | 'vd';
export interface RowLook { dot: RowDot; key: string; muted: boolean; warn: boolean }

export function rowLook(r: Pick<ScaleHistoryRow, 'status' | 'slipVoid'>): RowLook {
  if (r.slipVoid) return { dot: 'vd', key: 'void', muted: true, warn: false };
  switch (r.status) {
    case 'USED': return { dot: '', key: 'used', muted: false, warn: false };
    case 'EDITED': return { dot: 'ed', key: 'edited', muted: false, warn: false };
    case 'TAKEN_UNSAVED': return { dot: '', key: 'unsaved', muted: false, warn: false };
    case 'GUESS': return { dot: 'gs', key: 'guess', muted: false, warn: false };
    case 'SAME_TRIP': return { dot: 'sv', key: 'sameTrip', muted: true, warn: false };
    case 'PEAK': return { dot: 'pk', key: 'peak', muted: true, warn: false };
    default: return { dot: 'un', key: 'unused', muted: false, warn: true };
  }
}

export const cellDot = (c: Pick<ScaleHistoryCell, 'how'>): RowDot =>
  c.how === 'SCALE' ? '' : c.how === 'EDITED' ? 'ed' : c.how === 'GUESS' ? 'gs' : 'pk';

/** 「ここに入れる」を押せない理由。押せるなら null */
export function writeBlockedBy(r: Pick<ScaleHistoryRow, 'kind' | 'status' | 'value'>): 'peak' | 'used' | 'zero' | null {
  if (r.kind === 'PEAK') return 'peak';
  if (r.status === 'USED' || r.status === 'EDITED' || r.status === 'TAKEN_UNSAVED') return 'used';
  if (r.value <= 0) return 'zero';
  return null;
}

/** 車の計量と見る重さ（後端 ScalePlateSnapshotService.HEAVY_KG と同じ。人が秤を歩くと 50〜80kg） */
export const HEAVY_KG = 700;

/**
 * 「按时间」の一覧で畳まずに出す読数（12-05 裁定 347〔仮番〕・大王 D 稿 HAU5「A 只显示停稳真称重」）。
 * 停稳の 700kg 以上（同じ回の別の値＝SAME_TRIP は除く）に加え、硬约束 b・d の行は重さに関わらず出す:
 * 伝票が採った読数（揺れ中・降りた後の取り入れを含む）／取り入れた・推定した読数／車牌が挂かった読数。
 * 畳むのは画面だけ —— 件数・对不上・空车偏轻・按车の集計はこれを通さない（硬约束 c・e）
 */
export function weighShown(r: Pick<ScaleHistoryRow, 'kind' | 'value' | 'status' | 'slipId' | 'slipNo' | 'takeMode' | 'cam'>): boolean {
  if (r.slipId != null || r.slipNo != null || r.takeMode) return true;
  if (r.status === 'USED' || r.status === 'EDITED' || r.status === 'TAKEN_UNSAVED' || r.status === 'GUESS') return true;
  if (camHasPlate(r.cam)) return true;
  return r.kind === 'STABLE' && r.value >= HEAVY_KG && r.status !== 'SAME_TRIP';
}

/** 壁時計の差（秒）。開いたままの行は null */
export function secondsOnScale(r: Pick<ScaleHistoryRow, 'tripStartedAt' | 'endedAt'>): number | null {
  if (!r.endedAt) return null;
  return Math.max(0, Math.round((Date.parse(r.endedAt) - Date.parse(r.tripStartedAt)) / 1000));
}

export const hms = (iso: string | null | undefined): string => (iso ? iso.slice(11, 19) : '');
export const hm = (iso: string | null | undefined): string => (iso ? iso.slice(11, 16) : '');
export const hourOf = (iso: string): number => Number(iso.slice(11, 13));
export const dayOf = (iso: string): string => iso.slice(0, 10);
export const secOfDay = (iso: string): number =>
  Number(iso.slice(11, 13)) * 3600 + Number(iso.slice(14, 16)) * 60 + Number(iso.slice(17, 19) || 0);

/** 新しい順の読数の間へ、切れていた時間を差し込む（単日の一覧） */
export type ListItem = { type: 'row'; row: ScaleHistoryRow } | { type: 'gap'; gap: ScaleHistoryGap };
export function withGaps(rows: readonly ScaleHistoryRow[], gaps: readonly ScaleHistoryGap[]): ListItem[] {
  const sorted = [...gaps].sort((a, b) => (a.from < b.from ? 1 : -1));
  const out: ListItem[] = [];
  let g = 0;
  for (const row of rows) {
    while (g < sorted.length && sorted[g].from > row.tripStartedAt) out.push({ type: 'gap', gap: sorted[g++] });
    out.push({ type: 'row', row });
  }
  while (g < sorted.length) out.push({ type: 'gap', gap: sorted[g++] });
  return out;
}

/**
 * 按时间の素の一覧（条件なし）を畳む（裁定 347〔仮番〕・A「只显示停稳真称重」）。畳むのは<b>表示だけ</b> ——
 * 数・对不上・空车偏轻・按车看は全件で数える。切れていた時間の行は畳まない。
 * showAll=false: {@link weighShown} の行だけ／true: 全部（畳まれる行は dim に入れて薄く描く）。
 * shown・hidden は読み込んだ行の中の数（「另有 N 笔…藏着」）
 */
export function foldPlain(items: readonly ListItem[], showAll: boolean): { items: ListItem[]; dim: ReadonlySet<number>; shown: number; hidden: number } {
  const out: ListItem[] = [];
  const dim = new Set<number>();
  let shown = 0;
  let hidden = 0;
  for (const it of items) {
    if (it.type === 'gap') { out.push(it); continue; }
    if (weighShown(it.row)) { shown += 1; out.push(it); continue; }
    hidden += 1;
    if (showAll) { dim.add(it.row.id); out.push(it); }
  }
  return { items: out, dim, shown, hidden };
}

/** 時間軸の幅。普段の 6〜20 時より外に記録があれば広げる */
export function timelineHours(rows: readonly Pick<ScaleHistoryRow, 'tripStartedAt'>[]): [number, number] {
  let lo = 6;
  let hi = 20;
  for (const r of rows) {
    const h = hourOf(r.tripStartedAt);
    if (h < lo) lo = h;
    if (h + 1 > hi) hi = h + 1;
  }
  return [lo, hi];
}

// ── 確かさ ──

export type TrustState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'stale'; lastSync: string | null }
  | { kind: 'unsent'; today: number; pending: number }
  | { kind: 'clock'; today: number; skewSeconds: number }
  | { kind: 'diff'; agent: number; server: number }
  | { kind: 'notZero'; today: number; value: number; minutes: number }
  | { kind: 'serverOnly'; today: number; gapCount: number; gapMinutes: number; linkedNow: boolean }
  | { kind: 'ok'; today: number; gapCount: number; gapMinutes: number; linkedNow: boolean };

/**
 * 記録機の時計のずれを頭の行で言い出す閾（12-05 裁定 347〔仮番〕・D 稿 HAU5「时钟偏差只在超 10 秒时出」）。
 * 後端は 2 秒以内を null にして届けるが、2〜10 秒は記録の読み方を変えないので黙る（詳細欄の「時計」は 5 秒から従来どおり）
 */
export const CLOCK_SKEW_SHOWN_MS = 10_000;

/**
 * 頁の頭の 1 行。分かっていることだけ言う: 記録機の報告が無ければ「一致」と言わない・
 * 同期が止まっていれば件数を出さず「以降は未確認」と言う（車が来なかったとは言わない）。
 */
export function trustState(t: ScaleHistoryTrust | null, failed: boolean): TrustState {
  if (failed) return { kind: 'error' };
  if (!t) return { kind: 'loading' };
  const day = t.days?.find((d) => d.day === t.today);
  const today = day?.serverCount ?? 0;
  const gaps = day?.gaps ?? [];
  const gapMinutes = gaps.reduce((n, g) => n + g.minutes, 0);
  // 空なのに 0 に戻っていない。記録そのものの警告（同期・件数・時計）が在ればそちらが先
  const notZero: TrustState | null = t.emptyMin != null && t.liveValue != null
    ? { kind: 'notZero', today, value: t.liveValue, minutes: t.emptyMin } : null;
  if (!t.agentKnown) return notZero ?? { kind: 'serverOnly', today, gapCount: gaps.length, gapMinutes, linkedNow: t.connected === true };
  if (t.syncStale) return { kind: 'stale', lastSync: t.lastSync ?? null };
  if (t.pending > 0) return { kind: 'unsent', today, pending: t.pending };
  if (day?.agentCount != null && !day.purged && day.agentCount !== day.agentRows) return { kind: 'diff', agent: day.agentCount, server: day.agentRows };
  if (t.skewMs != null && Math.abs(t.skewMs) > CLOCK_SKEW_SHOWN_MS) return { kind: 'clock', today, skewSeconds: Math.round(Math.abs(t.skewMs) / 1000) };
  return notZero ?? { kind: 'ok', today, gapCount: gaps.length, gapMinutes, linkedNow: t.connected === true };
}

export const isTrustWarn = (s: TrustState): boolean =>
  s.kind === 'error' || s.kind === 'stale' || s.kind === 'unsent' || s.kind === 'clock' || s.kind === 'diff' || s.kind === 'notZero';

/** 記録機が同期してくる日の突き合わせの結果 */
export type DayCheck = 'ok' | 'diff' | 'unknown' | 'purged';
export function dayCheck(d: { agentCount?: number | null; agentRows: number; purged?: boolean }): DayCheck {
  if (d.purged) return 'purged';
  if (d.agentCount == null) return 'unknown';
  // 比べるのは記録機から届いた行だけ（切替の日はサーバーが記録した行も同じ日にある）
  return d.agentCount === d.agentRows ? 'ok' : 'diff';
}

/** 保存期限の入力（数＋か月／年）を月へ。範囲外は null */
export function retentionMonths(n: string, unit: 'month' | 'year'): number | null {
  if (!/^\d{1,4}$/.test(n.trim())) return null;
  const m = Number(n) * (unit === 'year' ? 12 : 1);
  return m >= 1 && m <= 1200 ? m : null;
}

/** 削除の確認の言葉が打てたか。空白・桁区切り・全角数字・大文字小文字の違いは許す */
export function confirmWordTyped(typed: string, word: string): boolean {
  const norm = (s: string) => s.normalize('NFKC').replace(/[\s,]/g, '').toLowerCase();
  return norm(word) !== '' && norm(typed) === norm(word);
}

/** サーバの 1 回の上限。超えた分は offset で続きを読む（limit を増やすだけでは 500 で止まる） */
export const SEARCH_MAX_LIMIT = 500;

export function searchPages(limit: number): { offset: number; limit: number }[] {
  const pages: { offset: number; limit: number }[] = [];
  for (let offset = 0; offset < limit; offset += SEARCH_MAX_LIMIT) {
    pages.push({ offset, limit: Math.min(SEARCH_MAX_LIMIT, limit - offset) });
  }
  return pages;
}

/** 行は順に繋ぐ。件数と日ごとの数はどの頁も同じなので最初の頁のまま */
export function mergeSearchPages(pages: ScaleHistorySearchResult[]): ScaleHistorySearchResult {
  if (pages.length === 1) return pages[0];
  return {
    ...pages[0],
    rows: pages.flatMap((p) => p.rows),
    nearRows: pages.flatMap((p) => p.nearRows ?? []),
  };
}
