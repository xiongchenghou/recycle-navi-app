import type { CustomerHistoryItem, CustomerHistorySlip } from '../types';
import { snapshotUnit } from './slipItemSummary';

/**
 * 顧客履歴パネルの<b>見せ方の計算</b>。React も i18n も持たない純関数だけを置く。
 *
 * <p>ここへ寄せる理由は 1 つ —— 判断を JSX に埋めると誰にも守れないから。
 * この画面群には描画テストが全部には無く、条件を JSX へ書いた過去の機能は
 * 実際に黙って壊れている（`CLAUDE.md` の「判断を直接 JSX に書かない」）。</p>
 *
 * <h2>口径（勝手に変えない）</h2>
 * <ul>
 *   <li><b>作廃（VOID）は数に入れない。</b> 見せる／見せないは「作廃を表示」が決めるが、
 *       合計・ランキング・「いつもの品目」からは<b>常に</b>外す。</li>
 *   <li><b>単位は推測しない。</b> 記録の無い明細（V40 以前の 6,018 行）は
 *       kg へ寄せず、単位なしの束として別に数える。</li>
 *   <li><b>金額は税込。</b> 仕入は内税・販売は外税だが `totalAmount` は常に税込で届く。</li>
 * </ul>
 */

/* ══════════════════ 型 ══════════════════ */

export type HistoryView = 'slips' | 'products';
export type HistorySortKey = 'date' | 'amount' | 'weight' | 'product';
export type SortDir = 'asc' | 'desc';
export type HistoryPeriod = '3m' | '1y' | 'all' | 'custom';

export interface HistorySort {
  key: HistorySortKey;
  dir: SortDir;
}

export interface HistoryFilters {
  period: HistoryPeriod;
  /** period='custom' のときだけ効く。YYYY-MM-DD */
  from?: string;
  to?: string;
  /** 空 = 絞らない。1 つでも入っていれば「どれかを含む伝票」 */
  products: string[];
  amountMin?: number;
  amountMax?: number;
  keyword: string;
  showVoid: boolean;
}

export interface ViewState {
  view: HistoryView;
  sort: HistorySort;
  filters: HistoryFilters;
  /** 展開している伝票の鍵。**id ではなく key**（'A:123'）—— 移行前と現行で id が重なる */
  expanded: string[];
}

export interface PanelLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ProductRankWeight {
  /** 空文字 = 単位が記録されていない明細の束（kg と決めつけない） */
  unit: string;
  weight: number;
}

export interface ProductRankRow {
  productName: string;
  /** 回数 = この品目が載っていた伝票の枚数（明細行数ではない） */
  slipCount: number;
  lineCount: number;
  weights: ProductRankWeight[];
  totalAmount: number;
  /**
   * 平均単価 = 総額 ÷ 総重量。<b>単位が 2 つ以上ある品目では出さない</b>
   * （kg と本を足した重量で割ると意味の無い数字になる）。
   */
  avgUnitPrice: number | null;
  unitMixed: boolean;
  lastUnitPrice: number | null;
  lastDate: string | null;
}

export type ProductRankSortKey =
  | 'product' | 'slipCount' | 'lineCount' | 'weight'
  | 'amount' | 'avgUnitPrice' | 'lastUnitPrice' | 'lastDate';

export interface ProductRankSort {
  key: ProductRankSortKey;
  dir: SortDir;
}

export interface HistorySummary {
  /** 成立 = 作廃でない伝票 */
  settledCount: number;
  voidCount: number;
  /** 成立のうち移行前（2026-09-01 のアーカイブより前）の枚数 */
  archivedCount: number;
  totalAmount: number;
  firstDate: string | null;
  lastDate: string | null;
  /** 成立伝票の<b>半分より多く</b>出た品目。無ければ null（「たまたま 1 回」を常連扱いしない） */
  usualProduct: string | null;
}

/* ══════════════════ 定数 ══════════════════ */

/**
 * 記憶の世代。<b>ViewState の形を変えたら +1 する</b>。
 * 古い形が残ったまま読み込まれると、消毒を擦り抜けた欄が画面の前提を壊す。
 */
export const HISTORY_VIEW_EPOCH = 1;

/** 展開したまま憶えておく伝票の上限。localStorage を太らせないため */
export const MAX_EXPANDED = 50;

/** 視図状態を憶えておく顧客の上限（LRU） */
export const MAX_REMEMBERED_CUSTOMERS = 50;

export const VIEW_KEY_PREFIX = 'customer-history-view:v1:';
export const VIEW_INDEX_KEY = 'customer-history-view:index';
export const PANEL_LAYOUT_KEY = 'customer-history-panel:v1';

/** 画面の縁からこれだけは空ける（`utils/viewportFit` と同じ値） */
export const PANEL_MARGIN = 8;
export const PANEL_MIN_W = 320;
export const PANEL_MIN_H = 240;
export const PANEL_DEFAULT_W = 560;
export const PANEL_DEFAULT_H = 640;

export function defaultViewState(): ViewState {
  return {
    view: 'slips',
    // 既定は「全部・新しい順」。この面板は<b>移行前も含めて全部見る</b>ための物なので、
    // 既定で期間を切ると「常連なのに初回に見える」を別の形で再発させる。
    sort: { key: 'date', dir: 'desc' },
    filters: { period: 'all', products: [], keyword: '', showVoid: false },
    expanded: [],
  };
}

/* ══════════════════ 1 枚の伝票から読む ══════════════════ */

/** 作廃か。**この判定はここだけ**（画面が status を直接比べない） */
export function isVoidSlip(slip: CustomerHistorySlip): boolean {
  return slip.status === 'VOID';
}

/**
 * 取引履歴の詳細で開ける伝票か。**判定はここだけ**（JSX に書かない）。
 *
 * <p>移行前（ARCHIVE）の伝票は退避表に居て、`id` は 2026-09-01 の再採番で
 * 現行の `slips.id` と<b>番号が重なる</b>。そのまま詳細（getById）へ渡すと
 * <b>別の伝票が開く</b>か 404 になるので、開けるのは現行（PUBLIC）だけ。</p>
 */
export function canOpenWebDetail(slip: CustomerHistorySlip): boolean {
  return slip.source === 'PUBLIC';
}

/** 下書き（保存しただけで印刷も記帳もしていない） */
export function isDraftSlip(slip: CustomerHistorySlip): boolean {
  return slip.status === 'SAVED';
}

/** 取引日の日付部分。時刻付きで届いても日付だけで比べる */
export function slipDate(slip: CustomerHistorySlip): string {
  return (slip.transactionDate ?? '').slice(0, 10);
}

/**
 * 伝票の重量。後端が合計を持っていればそれ、無ければ明細の正味の和。
 * ⚠️ `gross_weight` は使わない —— 正味だけ直接入力する経路があり、その行は gross=0。
 */
export function slipWeight(slip: CustomerHistorySlip): number {
  if (typeof slip.totalNetWeight === 'number') return slip.totalNetWeight;
  return slip.items.reduce((sum, i) => sum + (i.netWeight ?? 0), 0);
}

/** 単位ごとの重量。単位が無い明細は空文字の束へ（kg へ混ぜない） */
export function slipWeightsByUnit(slip: CustomerHistorySlip): ProductRankWeight[] {
  return sumWeightsByUnit(slip.items);
}

function sumWeightsByUnit(items: CustomerHistoryItem[]): ProductRankWeight[] {
  const byUnit = new Map<string, number>();
  for (const it of items) {
    if (typeof it.netWeight !== 'number' || it.netWeight === 0) continue;
    // 解決後の単位で足す —— 生の NULL のままだと「19・38.5kg」のように割れる。
    // ⚠️ kg と本は**絶対に混ぜない**（足した数字が意味を持たなくなる）
    const unit = snapshotUnit(it);
    byUnit.set(unit, (byUnit.get(unit) ?? 0) + it.netWeight);
  }
  return [...byUnit.entries()].map(([unit, weight]) => ({ unit, weight: round2(weight) }));
}

/** 明細の品名（空行は数えない）。摘要と並び替えの共通の材料 */
function productNames(slip: CustomerHistorySlip): string[] {
  return slip.items.map(i => i.productName).filter(n => !!n && n.trim() !== '');
}

/** 摘要の材料。文にするのは画面（言語ごとに語順が違う） */
/**
 * 一覧の 2 行目に出す「品目 ＋ 単価」の札（大王裁定 2026-09-18・改法 2）。
 *
 * <h2>なぜ単価を一覧へ上げるのか</h2>
 *
 * <p>この面板を開くのは<b>客が目の前に立っている</b>瞬間で、決めたいのは
 * 「今日いくらで買うか」。そのとき見たいのは「前回この品目にいくら付けたか」だが、
 * 単価は明細の中にあり、<b>1 枚ずつ展開しないと見えなかった</b>。
 * 同じ品目の単価が日付順に縦へ並べば、上がり下がりがそのまま読める。</p>
 *
 * <h2>調整行を単価の札にしない</h2>
 *
 * <p>運賃・ダスト費の控除は「重量群・ダスト率・単価が全て 0 で金額が 0 でない」行
 * （`utils/slipItemManual` の署名）。これを単価として出すと <b>¥0</b> と表示され、
 * 「この品目は単価 0 で買った」に見える —— 実際は金額だけの控除行なので嘘になる。
 * 種別を分けて、JSX 側が別の姿で描けるようにする。</p>
 *
 * <p>⚠️ <b>丸めない・並べ替えない</b>。明細の順序はその伝票に書かれたままで、
 * 並べ替えると紙と突き合わせる人が行を見失う。</p>
 */
export type SlipPriceChip =
  | { kind: 'unitPrice'; lineNo: number; productName: string; unitPrice: number; unit?: string }
  | { kind: 'adjustment'; lineNo: number; productName: string; amount: number };

export function slipPriceChips(slip: CustomerHistorySlip): SlipPriceChip[] {
  const chips: SlipPriceChip[] = [];
  for (const item of slip.items) {
    const name = (item.productName ?? '').trim();
    if (name === '') continue;
    const unitPrice = typeof item.unitPrice === 'number' ? item.unitPrice : 0;
    const weight = typeof item.netWeight === 'number' ? item.netWeight : 0;
    // 単価も重量も無く金額だけ在る＝控除行。単価の札にすると ¥0 に見えて嘘になる
    if (unitPrice === 0 && weight === 0 && item.amount !== 0) {
      chips.push({ kind: 'adjustment', lineNo: item.lineNo, productName: name, amount: item.amount });
      continue;
    }
    // 単価が無い行（旧データ・単価を持たない記録）は札にしない —— 明細では見える
    if (unitPrice === 0) continue;
    chips.push({ kind: 'unitPrice', lineNo: item.lineNo, productName: name, unitPrice, unit: snapshotUnit(item) });
  }
  return chips;
}

export function slipDigestParts(slip: CustomerHistorySlip): { names: string[]; more: number } {
  const names = productNames(slip);
  return { names: names.slice(0, 2), more: Math.max(0, names.length - 2) };
}

/** 摘要（日本語の既定形）。画面は `slipDigestParts` + 文言表を使うほうを優先する */
export function slipDigest(slip: CustomerHistorySlip): string {
  const { names, more } = slipDigestParts(slip);
  if (names.length === 0) return '';
  return more > 0 ? `${names.join('・')} 他${more}` : names.join('・');
}

/* ══════════════════ 絞り込み ══════════════════ */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD を月単位でずらす。存在しない日（6/31）は月末へ丸める */
export function shiftMonths(date: string, months: number): string {
  if (!DATE_RE.test(date)) return date;
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, last);
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

/** 期間の下限。'all' と、from を書いていない 'custom' は下限なし */
export function periodStart(filters: HistoryFilters, today: string): string | null {
  switch (filters.period) {
    case '3m': return shiftMonths(today, -3);
    case '1y': return shiftMonths(today, -12);
    case 'custom': return filters.from && DATE_RE.test(filters.from) ? filters.from : null;
    default: return null;
  }
}

function haystack(slip: CustomerHistorySlip): string {
  const parts = [
    String(slip.slipNo),
    slipDate(slip),
    slip.customerNameSnapshot ?? '',
    slip.plateNoSnapshot ?? '',
    slip.remarks ?? '',
    slip.operatorName ?? '',
    slip.paymentMethod ?? '',
    slip.status ?? '',
  ];
  for (const it of slip.items) {
    parts.push(it.productName ?? '');
    parts.push(it.category ?? '');
  }
  return parts.join(' | ').toLowerCase();
}

/**
 * 絞り込み。**元の配列は触らない**（同じ材料から別の集計も出すため）。
 * @param today YYYY-MM-DD。相対期間（3M・1Y）の起点を呼び出し側が渡す＝テストできる
 */
export function applyFilters(
  slips: readonly CustomerHistorySlip[],
  filters: HistoryFilters,
  today: string,
): CustomerHistorySlip[] {
  const from = periodStart(filters, today);
  const to = filters.period === 'custom' && filters.to && DATE_RE.test(filters.to) ? filters.to : null;
  const products = new Set(filters.products);
  const keyword = filters.keyword.trim().toLowerCase();

  return slips.filter((slip) => {
    if (!filters.showVoid && isVoidSlip(slip)) return false;

    const date = slipDate(slip);
    if (from && date < from) return false;
    if (to && date > to) return false;

    if (products.size > 0 && !slip.items.some(i => products.has(i.productName))) return false;

    if (filters.amountMin != null && slip.totalAmount < filters.amountMin) return false;
    if (filters.amountMax != null && slip.totalAmount > filters.amountMax) return false;

    if (keyword && !haystack(slip).includes(keyword)) return false;
    return true;
  });
}

/* ══════════════════ 並び替え ══════════════════ */

/** 符号位置の単純比較。localeCompare は ICU の有無で結果が変わるので使わない */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cmpNullableNum(a: number | null, b: number | null): number {
  // 値の無い行は常に下（どちらの向きでも「無い」が上に来ると読めない）
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

export function sortSlips(
  slips: readonly CustomerHistorySlip[],
  sort: HistorySort,
): CustomerHistorySlip[] {
  const dir = sort.dir === 'asc' ? 1 : -1;
  return [...slips].sort((a, b) => {
    switch (sort.key) {
      case 'amount': return (a.totalAmount - b.totalAmount) * dir;
      case 'weight': return (slipWeight(a) - slipWeight(b)) * dir;
      case 'product': return cmpStr(productNames(a)[0] ?? '', productNames(b)[0] ?? '') * dir;
      default: return (cmpStr(slipDate(a), slipDate(b)) || (a.slipNo - b.slipNo)) * dir;
    }
  });
}

/* ══════════════════ 品目別ランキング ══════════════════ */

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * 品目ごとに束ねる。<b>作廃は 1 行も数えない</b>。
 * 既定の並びは金額の多い順（同額なら品名順）。
 */
export function rankProducts(slips: readonly CustomerHistorySlip[]): ProductRankRow[] {
  const acc = new Map<string, {
    items: CustomerHistoryItem[];
    slipKeys: Set<string>;
    totalAmount: number;
    lastDate: string | null;
    lastSlipNo: number;
    lastUnitPrice: number | null;
  }>();

  for (const slip of slips) {
    if (isVoidSlip(slip)) continue;
    const date = slipDate(slip);
    for (const it of slip.items) {
      const name = it.productName;
      if (!name || name.trim() === '') continue;
      let row = acc.get(name);
      if (!row) {
        row = { items: [], slipKeys: new Set(), totalAmount: 0, lastDate: null, lastSlipNo: -Infinity, lastUnitPrice: null };
        acc.set(name, row);
      }
      row.items.push(it);
      row.slipKeys.add(slip.key);
      row.totalAmount += it.amount ?? 0;
      const newer = row.lastDate == null
        || date > row.lastDate
        || (date === row.lastDate && slip.slipNo >= row.lastSlipNo);
      if (newer) {
        row.lastDate = date;
        row.lastSlipNo = slip.slipNo;
        row.lastUnitPrice = typeof it.unitPrice === 'number' ? it.unitPrice : null;
      }
    }
  }

  const rows: ProductRankRow[] = [...acc.entries()].map(([productName, r]) => {
    const weights = sumWeightsByUnit(r.items);
    const unitMixed = weights.length > 1;
    const only = weights.length === 1 ? weights[0] : null;
    return {
      productName,
      slipCount: r.slipKeys.size,
      lineCount: r.items.length,
      weights,
      totalAmount: r.totalAmount,
      avgUnitPrice: only && only.weight !== 0 ? round2(r.totalAmount / only.weight) : null,
      unitMixed,
      lastUnitPrice: r.lastUnitPrice,
      lastDate: r.lastDate,
    };
  });

  return rows.sort((a, b) => (b.totalAmount - a.totalAmount) || cmpStr(a.productName, b.productName));
}

/** ランキング表の見出しクリック。**元の配列は触らない** */
export function sortProductRows(
  rows: readonly ProductRankRow[],
  sort: ProductRankSort,
): ProductRankRow[] {
  const dir = sort.dir === 'asc' ? 1 : -1;
  const totalWeight = (r: ProductRankRow) => r.weights.reduce((s, w) => s + w.weight, 0);
  return [...rows].sort((a, b) => {
    switch (sort.key) {
      case 'product': return cmpStr(a.productName, b.productName) * dir;
      case 'slipCount': return (a.slipCount - b.slipCount) * dir;
      case 'lineCount': return (a.lineCount - b.lineCount) * dir;
      case 'weight': return (totalWeight(a) - totalWeight(b)) * dir;
      case 'avgUnitPrice': return cmpNullableNum(a.avgUnitPrice, b.avgUnitPrice) * dir;
      case 'lastUnitPrice': return cmpNullableNum(a.lastUnitPrice, b.lastUnitPrice) * dir;
      case 'lastDate': return cmpStr(a.lastDate ?? '', b.lastDate ?? '') * dir;
      default: return (a.totalAmount - b.totalAmount) * dir;
    }
  });
}

/* ══════════════════ 摘要 ══════════════════ */

export function summarize(slips: readonly CustomerHistorySlip[]): HistorySummary {
  const settled = slips.filter(s => !isVoidSlip(s));
  const dates = settled.map(slipDate).filter(d => !!d).sort();

  const appearances = new Map<string, number>();
  const amountByProduct = new Map<string, number>();
  for (const slip of settled) {
    const seen = new Set<string>();
    for (const it of slip.items) {
      const name = it.productName;
      if (!name || name.trim() === '') continue;
      amountByProduct.set(name, (amountByProduct.get(name) ?? 0) + (it.amount ?? 0));
      if (seen.has(name)) continue;
      seen.add(name);
      appearances.set(name, (appearances.get(name) ?? 0) + 1);
    }
  }

  // 「いつもの品目」= 成立伝票の**過半**に出たもの。ちょうど半分は常連ではない。
  // 過半を満たす品目は複数あり得る（1 枚に複数品目が載るため）ので、
  // 回数 → 金額 → 品名 の順で 1 つに決める（毎回同じ答えになるように）。
  let usualProduct: string | null = null;
  let best = { count: 0, amount: 0, name: '' };
  for (const [name, count] of appearances) {
    if (count * 2 <= settled.length) continue;
    const amount = amountByProduct.get(name) ?? 0;
    const better = count > best.count
      || (count === best.count && amount > best.amount)
      || (count === best.count && amount === best.amount && cmpStr(name, best.name) < 0);
    if (better) best = { count, amount, name };
  }
  if (best.count > 0) usualProduct = best.name;

  return {
    settledCount: settled.length,
    voidCount: slips.length - settled.length,
    archivedCount: settled.filter(s => s.source === 'ARCHIVE').length,
    totalAmount: settled.reduce((sum, s) => sum + (s.totalAmount ?? 0), 0),
    firstDate: dates[0] ?? null,
    lastDate: dates.length > 0 ? dates[dates.length - 1] : null,
    usualProduct,
  };
}

/* ══════════════════ 展開 ══════════════════ */

/** 展開／折り畳み。上限を超えたら**古いほうから**落とす */
export function toggleExpanded(expanded: readonly string[], key: string): string[] {
  if (expanded.includes(key)) return expanded.filter(k => k !== key);
  const next = [...expanded, key];
  return next.slice(Math.max(0, next.length - MAX_EXPANDED));
}

/* ══════════════════ 記憶（localStorage） ══════════════════ */

/**
 * localStorage は<b>無いことがある</b>（プライベート窓・サイトデータ拒否）。
 * 記憶は便利機能なので、読めない・書けないときは<b>黙って諦める</b> ——
 * ここで例外を投げると面板そのものが出なくなる。
 */
function readRaw(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 容量超過・書き込み拒否。記憶を諦めるだけ */
  }
}

function removeRaw(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* 同上 */
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function dateStr(v: unknown): string | undefined {
  return typeof v === 'string' && DATE_RE.test(v) ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

const VIEWS: readonly HistoryView[] = ['slips', 'products'];
const SORT_KEYS: readonly HistorySortKey[] = ['date', 'amount', 'weight', 'product'];
const DIRS: readonly SortDir[] = ['asc', 'desc'];
const PERIODS: readonly HistoryPeriod[] = ['3m', '1y', 'all', 'custom'];

/**
 * 保存された値を<b>1 欄ずつ</b>確かめて組み直す。
 * 丸ごと信じると、古い版・人が書き換えた値・型違いがそのまま画面の前提になる。
 */
function sanitizeViewState(raw: unknown): ViewState | null {
  if (!isRecord(raw)) return null;
  if (raw.epoch !== HISTORY_VIEW_EPOCH) return null;

  const base = defaultViewState();
  const sortRaw = isRecord(raw.sort) ? raw.sort : {};
  const filtersRaw = isRecord(raw.filters) ? raw.filters : {};

  return {
    view: oneOf(raw.view, VIEWS, base.view),
    sort: {
      key: oneOf(sortRaw.key, SORT_KEYS, base.sort.key),
      dir: oneOf(sortRaw.dir, DIRS, base.sort.dir),
    },
    filters: {
      period: oneOf(filtersRaw.period, PERIODS, base.filters.period),
      from: dateStr(filtersRaw.from),
      to: dateStr(filtersRaw.to),
      products: Array.isArray(filtersRaw.products)
        ? filtersRaw.products.filter((p): p is string => typeof p === 'string')
        : [],
      amountMin: num(filtersRaw.amountMin),
      amountMax: num(filtersRaw.amountMax),
      keyword: str(filtersRaw.keyword) ?? '',
      showVoid: filtersRaw.showVoid === true,
    },
    expanded: Array.isArray(raw.expanded)
      ? raw.expanded.filter((k): k is string => typeof k === 'string').slice(0, MAX_EXPANDED)
      : [],
  };
}

/** この顧客の記憶。無い・壊れている・世代違いは既定（＝画面は必ず出る） */
export function loadViewState(customerId: number): ViewState {
  return sanitizeViewState(readRaw(`${VIEW_KEY_PREFIX}${customerId}`)) ?? defaultViewState();
}

function readIndex(): number[] {
  const raw = readRaw(VIEW_INDEX_KEY);
  return Array.isArray(raw) ? raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)) : [];
}

/**
 * この顧客の記憶を書く。同時に LRU 索引を更新し、**溢れた顧客の鍵は消す** ——
 * 索引から外すだけだと、消えない鍵が localStorage に積もり続ける。
 */
export function saveViewState(customerId: number, state: ViewState): void {
  writeRaw(`${VIEW_KEY_PREFIX}${customerId}`, {
    epoch: HISTORY_VIEW_EPOCH,
    view: state.view,
    sort: state.sort,
    filters: state.filters,
    expanded: state.expanded.slice(0, MAX_EXPANDED),
  });

  const next = [customerId, ...readIndex().filter(id => id !== customerId)];
  const kept = next.slice(0, MAX_REMEMBERED_CUSTOMERS);
  for (const evicted of next.slice(MAX_REMEMBERED_CUSTOMERS)) {
    removeRaw(`${VIEW_KEY_PREFIX}${evicted}`);
  }
  writeRaw(VIEW_INDEX_KEY, kept);
}

/** 面板の置き場所は<b>顧客を跨いで 1 つ</b>（人は「いつもの場所」を憶えている） */
export function loadPanelLayout(): PanelLayout | null {
  const raw = readRaw(PANEL_LAYOUT_KEY);
  if (!isRecord(raw)) return null;
  const x = num(raw.x);
  const y = num(raw.y);
  const w = num(raw.w);
  const h = num(raw.h);
  if (x == null || y == null || w == null || h == null) return null;
  if (w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

export function savePanelLayout(layout: PanelLayout): void {
  writeRaw(PANEL_LAYOUT_KEY, layout);
}

/* ══════════════════ 画面へ収める ══════════════════ */

/**
 * 画面の外へ出た面板を引き戻す。
 *
 * <p>`position: fixed` は<b>スクロールバーすら出ない</b>ので、外へ出ると
 * 指でもマウスでも取り返せない（2026-08-16 に手機で 3 件実際に起きている）。
 * 画面が小さいときは希望の大きさより<b>画面のほうを優先</b>する。</p>
 */
export function clampToViewport(layout: PanelLayout, vw: number, vh: number): PanelLayout {
  const maxW = Math.max(0, vw - PANEL_MARGIN * 2);
  const maxH = Math.max(0, vh - PANEL_MARGIN * 2);
  const w = Math.min(Math.max(layout.w, Math.min(PANEL_MIN_W, maxW)), maxW);
  const h = Math.min(Math.max(layout.h, Math.min(PANEL_MIN_H, maxH)), maxH);
  return {
    w,
    h,
    x: Math.min(Math.max(layout.x, PANEL_MARGIN), Math.max(PANEL_MARGIN, vw - w - PANEL_MARGIN)),
    y: Math.min(Math.max(layout.y, PANEL_MARGIN), Math.max(PANEL_MARGIN, vh - h - PANEL_MARGIN)),
  };
}

/** 既定の置き場所＝右下。入力欄（左・上）を塞がない */
export function defaultPanelLayout(vw: number, vh: number): PanelLayout {
  const w = Math.min(PANEL_DEFAULT_W, Math.max(0, vw - PANEL_MARGIN * 2));
  const h = Math.min(PANEL_DEFAULT_H, Math.max(0, vh - PANEL_MARGIN * 2));
  return clampToViewport({ x: vw - w - PANEL_MARGIN, y: vh - h - PANEL_MARGIN, w, h }, vw, vh);
}
