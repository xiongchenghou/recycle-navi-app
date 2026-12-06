import type { Locale } from '../i18n/types';

/**
 * お客様に見せる「相場のうごき」頁（/trend・ログインなし・大王 2026-11-19 問答卡）の判断。
 *
 * <p>頁は並べるだけ。ここが持つのは「応答の消毒」「期間の切り出し」「値上がり/値下がりの一言」「図の形」「書式」。
 * 客の前で出る頁なので、<b>壊れた材料は黙って捨て、言えないことは言わない</b>
 * （記録が 3 週間しか無いのに「1年前」と書かない・0.5% 未満の動きを値上がりと言わない）。</p>
 */

export type TrendDir = 'up' | 'down' | 'flat';
export type TrendMetal = 'COPPER' | 'ALUMINUM' | 'NICKEL';
export type TrendGroupId = 'copper' | 'brass' | 'aluminum' | 'stainless' | 'wire';
/** price＝単価 / highest＝上限の値（官网は「最高 ¥X」）/ range＝幅 / ask＝値段を出さない */
export type TrendItemMode = 'price' | 'highest' | 'range' | 'ask';
export type TrendPeriodId = 'w1' | 'm1' | 'm3' | 'y1';

/** 1 日 1 点。day は 1970-01-01 からの日数（横の位置と日数の差に使う） */
export interface TrendPoint {
  d: string;
  v: number;
  day: number;
}

export interface TrendItem {
  name: string;
  nameEn?: string;
  nameZh?: string;
  unit?: string;
  mode: TrendItemMode;
  price?: number;
  priceLow?: number;
  priceHigh?: number;
  /** 前回の改定からの差額（円）。無ければ「最近の変更なし」 */
  changeDiff?: number;
  changeDate?: string;
}

export interface TrendGroup {
  id: TrendGroupId;
  metal: TrendMetal;
  products: TrendItem[];
}

export interface TrendData {
  asOf: string | null;
  metals: Record<TrendMetal, TrendPoint[]>;
  groups: TrendGroup[];
}

/** 客が売る物の組と、その値段が連動する相場（大王 2026-11-19: 真鍮・電線は銅、ステンレスはニッケル） */
export const TREND_GROUPS: readonly { id: TrendGroupId; metal: TrendMetal }[] = [
  { id: 'copper', metal: 'COPPER' },
  { id: 'brass', metal: 'COPPER' },
  { id: 'aluminum', metal: 'ALUMINUM' },
  { id: 'stainless', metal: 'NICKEL' },
  { id: 'wire', metal: 'COPPER' },
];

/** 相場がその種類の名で呼べる相場（銅→銅・アルミ→アルミ）。ニッケルには自分の種類が無い */
const HOME_GROUP: Record<TrendMetal, TrendGroupId | null> = { COPPER: 'copper', ALUMINUM: 'aluminum', NICKEL: null };

/**
 * 自分の相場を持たず、別の地金の相場に連動する種類か（真鍮・電線→銅、ステンレス→ニッケル）。
 * 🔴 こういう種類は頭に当店の買取価格を出す（大王 2026-11-22 問答卡「本店价放最上面」）——
 * 押したのに銅の数字しか見えず「按黄铜还是铜」になったため。
 */
export function followsOtherMarket(id: TrendGroupId): boolean {
  const def = TREND_GROUPS.find(g => g.id === id);
  return def !== undefined && HOME_GROUP[def.metal] !== id;
}

export const TREND_PERIODS: readonly { id: TrendPeriodId; days: number }[] = [
  { id: 'w1', days: 7 },
  { id: 'm1', days: 30 },
  { id: 'm3', days: 91 },
  { id: 'y1', days: 365 },
];

const METALS: readonly TrendMetal[] = ['COPPER', 'ALUMINUM', 'NICKEL'];
const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** yyyy-MM-dd → 1970-01-01 からの日数。暦に無い日（02-31）・形が違う物は null */
export function dayNumber(iso: unknown): number | null {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms / DAY_MS;
}

function isoOfDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function num(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function text(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim();
  return t === '' ? undefined : t;
}

function record(raw: unknown): Record<string, unknown> | null {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

function parsePoints(raw: unknown): TrendPoint[] {
  if (!Array.isArray(raw)) return [];
  const byDay = new Map<number, TrendPoint>();
  for (const one of raw) {
    const r = record(one);
    if (!r) continue;
    const day = dayNumber(r.d);
    const v = num(r.v);
    if (day === null || v === null || v <= 0) continue;
    byDay.set(day, { d: r.d as string, v, day });
  }
  return [...byDay.values()].sort((a, b) => a.day - b.day);
}

function parseItem(raw: unknown): TrendItem | null {
  const r = record(raw);
  if (!r) return null;
  const name = text(r.name);
  if (!name) return null;
  const base: TrendItem = { name, mode: 'ask' };
  const nameEn = text(r.nameEn);
  const nameZh = text(r.nameZh);
  const unit = text(r.unit);
  if (nameEn) base.nameEn = nameEn;
  if (nameZh) base.nameZh = nameZh;
  if (unit) base.unit = unit;

  if (r.mode === 'range') {
    const low = num(r.priceLow);
    const high = num(r.priceHigh);
    if (low !== null && high !== null && low > 0 && high > 0) {
      return { ...base, mode: 'range', priceLow: low, priceHigh: high };
    }
    return base;
  }
  if (r.mode === 'price' || r.mode === 'highest') {
    const price = num(r.price);
    if (price === null || price <= 0) return base;
    const item: TrendItem = { ...base, mode: r.mode, price };
    const diff = num(r.changeDiff);
    const date = dayNumber(r.changeDate) !== null ? (r.changeDate as string) : null;
    if (diff !== null && diff !== 0 && date !== null) {
      item.changeDiff = diff;
      item.changeDate = date;
    }
    return item;
  }
  // 'ask' と、知らない出し方は「店頭で」（値段を出さない側へ倒す）
  return base;
}

/** 値が 1 つの品目（単価・最高）。前回からの差額を言えるのはこの 2 つだけ */
export function hasSinglePrice(item: TrendItem): item is TrendItem & { price: number } {
  return (item.mode === 'price' || item.mode === 'highest') && item.price !== undefined;
}

/** 応答の消毒。何が来ても 5 つの組・3 つの相場を持つ形にして返す（投げない） */
export function parseTrend(raw: unknown): TrendData {
  const root = record(raw) ?? {};
  const rawMetals = record(root.metals) ?? {};
  const metals = {} as Record<TrendMetal, TrendPoint[]>;
  for (const m of METALS) metals[m] = parsePoints(rawMetals[m]);

  const rawGroups = Array.isArray(root.groups) ? root.groups : [];
  const groups: TrendGroup[] = TREND_GROUPS.map(def => {
    const found = rawGroups.map(record).find(g => g?.id === def.id);
    const products = Array.isArray(found?.products)
      ? (found.products as unknown[]).map(parseItem).filter((p): p is TrendItem => p !== null)
      : [];
    return { id: def.id, metal: def.metal, products };
  });

  return { asOf: dayNumber(root.asOf) !== null ? (root.asOf as string) : null, metals, groups };
}

/** N 日前ちょうどに点が無いとき、何日前までの値なら「N 日前の値」として使ってよいか（土日・連休ぶん） */
const MAX_START_GAP_DAYS = 10;

export interface TrendSlice {
  points: TrendPoint[];
  /** 記録が期間より短い（「1年前」とは書けない） */
  short: boolean;
}

/**
 * 最後の点から N 日前までを切り出す。
 * N 日前ちょうどに点が無ければ、直前の値を N 日前の値として置く（その時点で分かっていた最新の値）。
 */
export function slicePeriod(points: TrendPoint[], days: number): TrendSlice {
  if (points.length === 0) return { points: [], short: false };
  const cutoff = points[points.length - 1].day - days;
  let start = -1;
  for (let i = 0; i < points.length; i += 1) {
    if (points[i].day <= cutoff) start = i;
    else break;
  }
  if (start < 0) return { points, short: true };
  const at = points[start];
  if (at.day === cutoff) return { points: points.slice(start), short: false };
  if (cutoff - at.day > MAX_START_GAP_DAYS) return { points: points.slice(start + 1), short: true };
  return { points: [{ d: isoOfDay(cutoff), v: at.v, day: cutoff }, ...points.slice(start + 1)], short: false };
}

/** これ未満（%）の動きは「ほぼ横ばい」 */
const FLAT_PERCENT = 0.5;

export interface TrendSummary {
  from: number;
  to: number;
  diff: number;
  pct: number;
  dir: TrendDir;
  fromDate: string;
  toDate: string;
}

/** 期間の最初と最後を比べた一言。差額は「画面に出す 2 つの数字」の差にする（丸めてから引く） */
export function summarize(points: TrendPoint[]): TrendSummary | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const from = Math.round(first.v);
  const to = Math.round(last.v);
  if (from <= 0) return null;
  const diff = to - from;
  const pct = (diff / from) * 100;
  const dir: TrendDir = Math.abs(pct) < FLAT_PERCENT ? 'flat' : diff > 0 ? 'up' : 'down';
  return { from, to, diff, pct, dir, fromDate: first.d, toDate: last.d };
}

export interface ChartBox {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ChartGeometry {
  xs: number[];
  ys: number[];
  line: string;
  area: string;
  ticks: { v: number; y: number }[];
  /** 図の底（面の塗りの下端） */
  baseY: number;
}

/** 切りのよい目盛り */
export function niceTicks(lo: number, hi: number, n: number): number[] {
  const raw = (hi - lo) / n;
  if (!(raw > 0) || !Number.isFinite(raw)) return [];
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  const out: number[] = [];
  for (let k = Math.ceil(lo / step); k * step <= hi; k += 1) out.push(k * step);
  return out;
}

/** 線の座標。横は日付に比例（点の無い日は詰めない） */
export function chartGeometry(points: TrendPoint[], box: ChartBox): ChartGeometry | null {
  if (points.length < 2) return null;
  const firstDay = points[0].day;
  const span = points[points.length - 1].day - firstDay;
  if (span <= 0) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    if (p.v < lo) lo = p.v;
    if (p.v > hi) hi = p.v;
  }
  const pad = Math.max((hi - lo) * 0.24, hi * 0.006);
  lo -= pad;
  hi += pad;
  const innerW = box.width - box.left - box.right;
  const innerH = box.height - box.top - box.bottom;
  const baseY = box.height - box.bottom;
  const x = (day: number) => box.left + (innerW * (day - firstDay)) / span;
  const y = (v: number) => box.top + innerH * (1 - (v - lo) / (hi - lo));
  const xs = points.map(p => x(p.day));
  const ys = points.map(p => y(p.v));
  const line = `M${xs.map((px, i) => `${px.toFixed(1)},${ys[i].toFixed(1)}`).join('L')}`;
  const area = `${line}L${xs[xs.length - 1].toFixed(1)},${baseY}L${xs[0].toFixed(1)},${baseY}Z`;
  const ticks = niceTicks(lo, hi, 4).map(v => ({ v, y: y(v) }));
  return { xs, ys, line, area, ticks, baseY };
}

/** 横の位置にいちばん近い点の番号（点が無ければ -1） */
export function nearestIndex(xs: number[], px: number): number {
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < xs.length; i += 1) {
    const dist = Math.abs(xs[i] - px);
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * 横軸の真ん中に出す日付の点（出さないなら -1）。
 * 「時間の真ん中」にいちばん近い点を取る —— 点の数の真ん中ではない（建値は改定日にしか点が無く、間隔が不揃い）。
 * 真ん中から幅の 1/4 より離れた点しか無ければ出さない（端の日付の隣に並んで読めなくなる）。
 */
export function midTickIndex(xs: number[]): number {
  if (xs.length < 3) return -1;
  const first = xs[0];
  const last = xs[xs.length - 1];
  const center = (first + last) / 2;
  const i = nearestIndex(xs, center);
  if (i <= 0 || i >= xs.length - 1) return -1;
  return Math.abs(xs[i] - center) <= (last - first) / 4 ? i : -1;
}

/** 札の幅の見積り（px・12px の字。全角 12・半角 7）。SVG の字幅は描く前に測れないので見積りで足りる精度に留める */
export function labelWidth(text: string, wide = 12, narrow = 7): number {
  let w = 0;
  for (const ch of text) w += ch.charCodeAt(0) > 0x2e7f ? wide : narrow;
  return w;
}


/** 期首の値の札の置き場所（図の中の px）。図の側もこの数字で描く —— 判定と描画がずれないよう 1 か所に置く */
export const REF_LABEL = {
  /** 右へ置くとき: 終わりの点から左へ離す幅 */
  endGap: 10,
  /** 左へ置くとき: 線の始まりから右へ離す幅 */
  startGap: 6,
  /** 期首の線の上へ置くときの字の基線（線からの距離） */
  above: -8,
  /** 期首の線の下へ置くときの字の基線 */
  below: 16,
  /** 字の上端・下端（基線から） */
  ascent: 11,
  descent: 3,
} as const;

/** 折れ線が箱（x0〜x1 × y0〜y1）を通るか。頂点が箱の外でも、またぐ線分が通れば true */
function lineCrossesBox(xs: number[], ys: number[], x0: number, x1: number, y0: number, y1: number): boolean {
  for (let i = 0; i + 1 < xs.length; i++) {
    const xa = xs[i];
    const xb = xs[i + 1];
    if (xb < x0 || xa > x1) continue;
    const at = (x: number) => (xb === xa ? ys[i] : ys[i] + ((ys[i + 1] - ys[i]) * (x - xa)) / (xb - xa));
    const ya = xb === xa ? ys[i] : at(Math.max(xa, x0));
    const yb = xb === xa ? ys[i + 1] : at(Math.min(xb, x1));
    if (Math.max(ya, yb) >= y0 && Math.min(ya, yb) <= y1) return true;
  }
  return false;
}

/** 空きを探すとき、札を 1 段ぶん離す幅（px） */
const LABEL_STEP = 8;

/** 札の置き場所 */
export interface RefLabelSpot {
  side: 'left' | 'right';
  /** 字の基線の y */
  base: number;
}

/**
 * 期首の値の札（「1か月前 ¥2,380」）の置き場所。縦は期首の線の外側（終わりの点と逆の側）に決まっている。
 * まず右（終わりの点の手前）—— 左は線がそこから始まるので、最初の動きで札を横切りやすい。
 * 右の箱を線が通るなら左、左も通るなら線から 8px ずつ離して 3 段まで探す。図の外（minBase〜maxBase の外）へは出さない。
 * どこも空いていなければ元の場所（右・線のすぐ外）—— 白い縁取りがあるので読めはする。
 */
export function refLabelSpot(xs: number[], ys: number[], width: number, minBase: number, maxBase: number): RefLabelSpot {
  const refY = ys.length > 0 ? ys[0] : 0;
  const above = ys.length > 0 && ys[ys.length - 1] > refY;
  const first: RefLabelSpot = { side: 'right', base: refY + (above ? REF_LABEL.above : REF_LABEL.below) };
  if (xs.length < 2) return first;
  const right = xs[xs.length - 1] - REF_LABEL.endGap;
  const left = xs[0] + REF_LABEL.startGap;
  for (let k = 0; k < 3; k++) {
    const base = first.base + (above ? -1 : 1) * LABEL_STEP * k;
    if (base < minBase || base > maxBase) continue;
    const y0 = base - REF_LABEL.ascent;
    const y1 = base + REF_LABEL.descent;
    if (!lineCrossesBox(xs, ys, right - width, right, y0, y1)) return { side: 'right', base };
    if (!lineCrossesBox(xs, ys, left, left + width, y0, y1)) return { side: 'left', base };
  }
  return first;
}

/** 終わりの値の札（「11/8 ¥2,280」）の置き場所（図の中の px・13px の太字）。図の側もこの数字で描く */
export const END_LABEL = {
  /** 終わりの点から左へ離す幅 */
  gap: 10,
  /** 点の上へ置くときの字の基線（点からの距離） */
  above: -11,
  /** 点の下へ置くときの字の基線 */
  below: 20,
  ascent: 12,
  descent: 3,
  /** 期首の点線から空けておく幅 */
  refGap: 3,
} as const;

/**
 * 終わりの値の札の基線の y。ふだんは期首の線と逆の側（下がって終わったなら点の下）のすぐ傍。
 * その箱を線が横切るなら反対側、そこも塞がっていれば点から 8px ずつ離して 4 段まで探す ——
 * 図でいちばん読ませたい数字なので、線に貫かれたままにしない（本番の写し・アルミ 9/1 からで実際に貫かれた）。
 * 期首の点線を越える側・図の外（横軸の日付に重なる）へは置かない。どこも空いていなければ、置ける場所のうち元の場所にいちばん近い所。
 */
export function endLabelBase(xs: number[], ys: number[], width: number, minBase: number, maxBase: number): number {
  const n = xs.length;
  if (n === 0) return 0;
  const refY = ys[0];
  const endY = ys[n - 1];
  const down = endY > refY;
  const outer0 = endY + (down ? END_LABEL.below : END_LABEL.above);
  if (n < 2) return outer0;
  const inner0 = endY + (down ? END_LABEL.above : END_LABEL.below);
  const sign = down ? 1 : -1;
  const x1 = xs[n - 1] - END_LABEL.gap;
  const usable: number[] = [];
  for (let k = 0; k < 4; k++) {
    const outer = outer0 + sign * LABEL_STEP * k;
    if (outer >= minBase && outer <= maxBase) usable.push(outer);
    const inner = inner0 - sign * LABEL_STEP * k;
    // 内側（期首の線の側）は、札が点線に掛からない所まで
    const clear = down ? inner - END_LABEL.ascent - END_LABEL.refGap > refY : inner + END_LABEL.descent + END_LABEL.refGap < refY;
    if (clear && inner >= minBase && inner <= maxBase) usable.push(inner);
  }
  const free = usable.find(base => !lineCrossesBox(xs, ys, x1 - width, x1, base - END_LABEL.ascent, base + END_LABEL.descent));
  return free ?? usable[0] ?? outer0;
}

/** 「数字で見る」の表。新しい日が上・多くても 8 行・最初の日を必ず含む */
export function tablePoints(points: TrendPoint[]): TrendPoint[] {
  if (points.length === 0) return [];
  const step = Math.max(1, Math.ceil((points.length - 1) / 7));
  const out: TrendPoint[] = [];
  let i = points.length - 1;
  for (; i >= 0; i -= step) out.push(points[i]);
  if (out[out.length - 1] !== points[0]) out.push(points[0]);
  return out;
}

function group3(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 円（四捨五入・3 桁区切り） */
export function yen(v: number): string {
  return `¥${group3(Math.round(Math.abs(v)))}`;
}

/** 差額（+¥60 / −¥60 / ±¥0）。負号は全角寄りの「−」（細いハイフンは小さい画面で読み落とす） */
export function signedYen(v: number): string {
  const r = Math.round(v);
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${yen(r)}`;
}

export function signedPercent(pct: number): string {
  const abs = Math.abs(pct).toFixed(1);
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${abs}%`;
}

/** 11/9 */
export function formatMd(iso: string): string {
  if (dayNumber(iso) === null) return '';
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

/** 2026/11/9 */
export function formatYmd(iso: string): string {
  if (dayNumber(iso) === null) return '';
  return `${Number(iso.slice(0, 4))}/${formatMd(iso)}`;
}

/** 日本時間の今日（端末の時区に頼らない —— 海外設定の端末でも店の「今日」で決める） */
export function todayJst(nowMs: number = Date.now()): string {
  return new Date(nowMs + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 線の終わりが今日か（今日でなければ「今日」と書かず日付を書く） */
export function endsToday(lastDate: string, nowMs: number = Date.now()): boolean {
  return lastDate === todayJst(nowMs);
}

export function itemChangeDir(diff: number | undefined): TrendDir {
  if (diff === undefined || diff === 0) return 'flat';
  return diff > 0 ? 'up' : 'down';
}

const TREND_LOCALES: readonly Locale[] = ['ja-JP', 'zh-CN', 'en-US'];

/**
 * この頁の最初の言語。操作員の画面の言語（既定は中文）とは<b>別に持つ</b> ——
 * 客の端末で開く頁なので、客の端末の言語に合わせる。中国語・英語以外は日本語。
 */
export function initialTrendLocale(saved: unknown, deviceLanguage: unknown): Locale {
  if (typeof saved === 'string' && (TREND_LOCALES as readonly string[]).includes(saved)) return saved as Locale;
  const lang = typeof deviceLanguage === 'string' ? deviceLanguage.toLowerCase() : '';
  if (lang.startsWith('zh')) return 'zh-CN';
  if (lang.startsWith('en')) return 'en-US';
  return 'ja-JP';
}

/** 品名（その言語の名前が登録されていればそれ・無ければ日本語の名前） */
export function itemName(item: TrendItem, locale: Locale): string {
  if (locale === 'zh-CN') return item.nameZh ?? item.name;
  if (locale === 'en-US') return item.nameEn ?? item.name;
  return item.name;
}

/* ─── 全画面（柜台の横長の画面を客へ向ける・大王 2026-11-21 問答卡 4 問＋草稿 AabsNtnNQvUcrXRCgszWQj「照这版做」）─── */

/** 全画面の舞台の大きさ（論理 px）。実際の画面へは縦横比を保って拡大縮小する —— 27 寸でも iPad でも同じ配置で、字は画面なりに大きい */
export const TREND_STAGE = { width: 1600, height: 900 } as const;

/**
 * この画面は全画面版で見せる（横長・幅 1024 以上＝柜台の PC・横の iPad）。縦の手機は従来の一列のまま。
 * matchMedia の無い所（jsdom 等）では一列 —— 既存の描画試験はそのまま一列を見る
 */
export const WIDE_TREND_QUERY = '(min-width: 1024px) and (orientation: landscape)';

/** 舞台を画面へ収める倍率と、余った分を左右（上下）へ均等に空ける位置 */
export function stageFit(width: number, height: number): { scale: number; x: number; y: number } {
  if (!(width > 0) || !(height > 0)) return { scale: 1, x: 0, y: 0 };
  const scale = Math.min(width / TREND_STAGE.width, height / TREND_STAGE.height);
  return { scale, x: (width - TREND_STAGE.width * scale) / 2, y: (height - TREND_STAGE.height * scale) / 2 };
}

/** 一覧の札に出す買取価格の品目数。残りは「ほか N 品目」と書き、押せば全部見える */
export const OVERVIEW_ITEM_LIMIT = 2;

export function overviewItems<I>(items: readonly I[]): { shown: I[]; rest: number } {
  return { shown: items.slice(0, OVERVIEW_ITEM_LIMIT), rest: Math.max(0, items.length - OVERVIEW_ITEM_LIMIT) };
}

export type StageKeyAction = { kind: 'back' } | { kind: 'open'; index: number } | null;

/**
 * 全画面のキー: Esc＝一覧へ戻る・1〜5＝その品目を開く。修飾キーつき（Ctrl+1 のタブ切替など）は奪わない。
 * 自動では切り替えない（大王 11-21「不轮播，店员点什么就显示什么」）——動くのは店員が押したときだけ。
 */
export function stageKeyAction(key: string, mods: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }, groupCount: number): StageKeyAction {
  if (mods.altKey || mods.ctrlKey || mods.metaKey) return null;
  if (key === 'Escape') return { kind: 'back' };
  if (/^[1-9]$/.test(key)) {
    const index = Number(key) - 1;
    return index < groupCount ? { kind: 'open', index } : null;
  }
  return null;
}

/* ─── 戻る（大王 2026-11-24 問答卡「所有人都看得到」「关掉这个标签，回到原来的画面」）─── */

/** {@link leaveTrendPage} が触る窓の部分だけ（試験で偽物を渡せるように） */
export interface TrendLeaveWindow {
  close(): void;
  readonly closed: boolean;
  location: { assign(url: string): void };
  setTimeout(fn: () => void, ms: number): unknown;
}

/** 閉じられたかを見るまでの待ち。閉じられない窓は close() を黙って無視するので、少し待ってから首页へ送る */
export const TREND_LEAVE_FALLBACK_MS = 200;

/**
 * 「戻る」: メニューから新しいタブで開いたならそのタブを閉じ、元の画面（開単中の伝票など）へ戻す。
 * 閉じられない窓（網址を直接打った・LINE から来た等＝ブラウザが script の close を断る）は、
 * 同じタブで首页 `/` へ送る（未ログインならログイン画面になる）。押して何も起きない釦にしない。
 */
export function leaveTrendPage(win: TrendLeaveWindow): void {
  win.close();
  win.setTimeout(() => {
    if (!win.closed) win.location.assign('/');
  }, TREND_LEAVE_FALLBACK_MS);
}
