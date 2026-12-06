import type { PriceHistory } from '../types';

/**
 * 調価履歴の数え方（大王 2026-11-20 問答卡①「照草稿做」・D 稿 DdU9utkGeoVAS3aqJKKsxz「怎么数」）。
 * 画面（単品の調価履歴・調価履歴ページの 3 つの見方）はここだけを読む。判断を JSX に書かない。
 *
 * - 数えるのは<b>値が本当に変わった行</b>だけ（old と new が違う）。
 * - 改名・分類・選択肢から外す/戻す・統合などの監査行は回数に入れない（明細に出すかは画面の勾選）。
 * - 関連価格の追従（RELATION）は自分の履歴として数え、「联动」と出す。
 * - 8 秒の取り消しで戻した一対は回数に入れず、明細に「已撤销」と出す。
 * - 期初＝期間の始まりより前の最後の新値（無ければ期間内の最初の旧値）。
 * - 売値は SALE_PRICE 行の old/newSalePrice（V218〔仮番〕）。両方空の旧い行は読めないので数えない。
 */

export type PriceSide = 'buy' | 'sale';

/** どこで直したか（明細の「方式」） */
export type PriceChangeVia = 'board' | 'selector' | 'grid' | 'undo' | 'competitor' | 'batch' | 'relation'
  | 'import' | 'center' | 'manual';

/** 期間。from/to は JST の 'YYYY-MM-DD'（両端を含む）。省けば端なし */
export interface HistoryPeriod { from?: string; to?: string }

export interface PriceHistoryEntry {
  row: PriceHistory;
  /** 監査行（値動きでない） */
  metadata: boolean;
  /** この見方（買値/売値）の旧値・新値。null＝未設定（売値）／この見方の行でない */
  old: number | null;
  next: number | null;
  diff: number | null;
  /** 旧値が 0 以下・未設定なら null（0 からの % は誤解を招く） */
  pct: number | null;
  via: PriceChangeVia;
  /** 8 秒の取り消しの一対（元の行・戻した行の両方） */
  undone: boolean;
  /** 回数に入る行 */
  counted: boolean;
}

export interface PriceHistorySummary {
  /** 期間内の明細（新しい順）。監査行も含む（画面が勾選で絞る） */
  entries: PriceHistoryEntry[];
  count: number;
  /** 調価した日の数（JST の日付） */
  adjustDays: number;
  start: number | null;
  end: number | null;
  diff: number | null;
  pct: number | null;
  high: number | null;
  low: number | null;
  /** 階段の走勢（古い順）。最初の点は期初（期間の始まり・無ければ最初の変更の時刻） */
  series: { at: string; value: number | null }[];
}

const METADATA_TYPES = new Set(['RENAME', 'CATEGORY', 'DEACTIVATE', 'ACTIVATE', 'MERGE', 'UNMERGE']);
const BUY_TYPES = new Set(['MANUAL', 'BATCH', 'IMPORT', 'RELATION']);
/** 取り消しを後端が source で知らなかった頃（11-20 より前）の行は、3 言語の理由の文で見分ける */
const LEGACY_UNDO_REASONS = new Set(['直前の変更を元に戻す', 'Undo the previous change', '撤销刚才的修改']);
/** 取り消しの一対とみなす間隔（8 秒の窓＋保存の往復） */
const UNDO_PAIR_MS = 30_000;

const toNumber = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 'YYYY-MM-DD'（createdAt は JST の壁時計で返る・V69 以降） */
export const historyDay = (row: Pick<PriceHistory, 'createdAt'>) => String(row.createdAt ?? '').slice(0, 10);

const time = (row: Pick<PriceHistory, 'createdAt'>) => {
  const ms = Date.parse(String(row.createdAt ?? ''));
  return Number.isFinite(ms) ? ms : 0;
};

/** 古い順（同時刻は id 順） */
const ascending = (a: PriceHistory, b: PriceHistory) => time(a) - time(b) || a.id - b.id;

export function isMetadataChange(row: Pick<PriceHistory, 'changeType'>) {
  return METADATA_TYPES.has(row.changeType);
}

/** この見方の行なら旧値・新値。違えば null */
export function sideValues(row: PriceHistory, side: PriceSide): { old: number | null; next: number | null } | null {
  if (side === 'buy') {
    if (!BUY_TYPES.has(row.changeType)) return null;
    return { old: toNumber(row.oldPrice), next: toNumber(row.newPrice) };
  }
  if (row.changeType !== 'SALE_PRICE') return null;
  const old = toNumber(row.oldSalePrice);
  const next = toNumber(row.newSalePrice);
  if (old === null && next === null) return null; // 読めなかった旧い行
  return { old, next };
}

export function changeVia(row: PriceHistory): PriceChangeVia {
  switch ((row.changeSource ?? '').toUpperCase()) {
    case 'BOARD': return 'board';
    case 'SELECTOR': return 'selector';
    case 'GRID': return 'grid';
    case 'UNDO': return 'undo';
    case 'COMPETITOR': return 'competitor';
    default: break;
  }
  if (row.changeType === 'RELATION') return 'relation';
  if (row.changeType === 'BATCH') return 'batch';
  if (row.changeType === 'IMPORT') return 'import';
  const reason = row.changeReason?.trim() ?? '';
  if (reason === '価格表でまとめて保存') return 'grid';
  if (reason === '官网価格中心') return 'center';
  if (LEGACY_UNDO_REASONS.has(reason)) return 'undo';
  return 'manual';
}

/**
 * 1 商品の行（順不同・期間外も含めて全部渡す）を、見方と期間で数える。
 * 期初を出すために期間より前の行も要る。
 */
export function summarizePriceHistory(rows: readonly PriceHistory[], side: PriceSide, period: HistoryPeriod = {},
  /** 履歴が 1 行も無いときの値（商品の今の買値・売値）。期間に動きが無いとき「ずっと ¥X」と言うため */
  current: number | null = null): PriceHistorySummary {
  const sorted = [...rows].sort(ascending);
  const entries: PriceHistoryEntry[] = sorted.map(row => {
    const values = sideValues(row, side);
    const metadata = isMetadataChange(row);
    const old = values?.old ?? null;
    const next = values?.next ?? null;
    const changed = values !== null && old !== next;
    const diff = changed && old !== null && next !== null ? next - old : null;
    return {
      row, metadata, old, next, diff,
      pct: diff !== null && old !== null && old > 0 ? diff / old * 100 : null,
      via: changeVia(row),
      undone: false,
      counted: changed,
    };
  });

  // 取り消しの一対：戻した行の旧→新が、直前に数えた同じ見方の行の新→旧と同じで、間が短い。
  // 基の商品を取り消すと連動先には source の無い RELATION が 2 行付くだけなので、連動どうしが値を戻した一対も同じに扱う
  let previous: PriceHistoryEntry | null = null;
  for (const entry of entries) {
    if (!entry.counted) continue;
    const reverts = entry.via === 'undo' || (entry.via === 'relation' && previous?.via === 'relation');
    if (reverts && previous && !previous.undone
        && previous.next === entry.old && previous.old === entry.next
        && time(entry.row) - time(previous.row) <= UNDO_PAIR_MS) {
      previous.undone = true;
      previous.counted = false;
      entry.undone = true;
      entry.counted = false;
      previous = null;
      continue;
    }
    previous = entry;
  }

  const from = period.from ?? '';
  const to = period.to ?? '';
  const inPeriod = (entry: PriceHistoryEntry) => {
    const day = historyDay(entry.row);
    return (!from || day >= from) && (!to || day <= to);
  };
  const valueRows = entries.filter(e => e.counted);
  const before = from ? valueRows.filter(e => historyDay(e.row) < from) : [];
  const within = valueRows.filter(inPeriod);

  // 期初：期間より前の最後の新値 → 無ければ期間内の最初の旧値 → それも無ければ、期間より後の最初の旧値・今の値
  const after = valueRows.filter(e => to && historyDay(e.row) > to);
  const start: number | null = before.length ? before[before.length - 1].next
    : within.length ? within[0].old
      : after.length ? after[0].old : current;
  const end = within.length ? within[within.length - 1].next : start;
  // 動きが無い期間は差 0（値が分からなければ null）。未設定を挟む売値は差を出さない
  const diff = within.length
    ? (start !== null && end !== null ? end - start : null)
    : (start !== null ? 0 : null);
  const values = [start, ...within.map(e => e.next)].filter((v): v is number => v !== null);
  const seriesStart = from ? `${from}T00:00:00` : within[0]?.row.createdAt ?? '';
  const series = [
    ...(seriesStart ? [{ at: seriesStart, value: start }] : []),
    ...within.map(e => ({ at: e.row.createdAt, value: e.next })),
  ];

  return {
    entries: entries.filter(inPeriod).reverse(),
    count: within.length,
    adjustDays: new Set(within.map(e => historyDay(e.row))).size,
    start,
    end,
    diff,
    pct: within.length && diff !== null && start !== null && start > 0 ? diff / start * 100 : null,
    high: values.length ? Math.max(...values) : null,
    low: values.length ? Math.min(...values) : null,
    series,
  };
}

/** 期間の札（30 天・90 天・半年・1 年・全部）→ JST の from（to は今日） */
export type PeriodPreset = '30' | '90' | '180' | '365' | 'all';
export const PERIOD_PRESETS: readonly PeriodPreset[] = ['30', '90', '180', '365', 'all'];

/** today は JST の 'YYYY-MM-DD'。n 日＝今日を含めて n 日（30 天＝今日と前 29 日） */
export function presetPeriod(preset: PeriodPreset, today: string): HistoryPeriod {
  if (preset === 'all') return { to: today };
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - (Number(preset) - 1));
  return { from: date.toISOString().slice(0, 10), to: today };
}

/** JST の今日（端末の時区に依らない） */
export function jstToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 調価履歴ページ「按商品」の 1 行 */
export interface ProductHistoryRow {
  productId: number;
  productName: string;
  summary: PriceHistorySummary;
  /** 期間内の最後の変更（数えた行）の時刻 */
  lastAt: string | null;
}

/** 全商品の行を商品ごとに数える（期間内に 1 回以上動いた商品だけ） */
export function summarizeByProduct(rows: readonly PriceHistory[], side: PriceSide, period: HistoryPeriod): ProductHistoryRow[] {
  const groups = new Map<number, PriceHistory[]>();
  for (const row of rows) {
    const list = groups.get(row.productId);
    if (list) list.push(row); else groups.set(row.productId, [row]);
  }
  const out: ProductHistoryRow[] = [];
  for (const [productId, list] of groups) {
    const summary = summarizePriceHistory(list, side, period);
    if (summary.count === 0) continue;
    const last = summary.entries.find(e => e.counted);
    const newest = [...list].sort(ascending).at(-1);
    out.push({ productId, productName: newest?.productName ?? '', summary, lastAt: last?.row.createdAt ?? null });
  }
  return out;
}

/** 調価履歴ページ「按调价日」の 1 日 */
export interface AdjustDayRow {
  day: string;
  firstAt: string;
  lastAt: string;
  products: number;
  ups: number;
  downs: number;
  operators: string[];
  entries: (PriceHistoryEntry & { productId: number })[];
}

/** 数えた行を JST の日ごとに束ねる（新しい日から） */
export function summarizeByDay(rows: readonly PriceHistory[], side: PriceSide, period: HistoryPeriod): AdjustDayRow[] {
  const byProduct = new Map<number, PriceHistory[]>();
  for (const row of rows) {
    const list = byProduct.get(row.productId);
    if (list) list.push(row); else byProduct.set(row.productId, [row]);
  }
  const days = new Map<string, AdjustDayRow>();
  for (const [productId, list] of byProduct) {
    for (const entry of summarizePriceHistory(list, side, period).entries) {
      if (!entry.counted) continue;
      const day = historyDay(entry.row);
      let bucket = days.get(day);
      if (!bucket) {
        bucket = { day, firstAt: entry.row.createdAt, lastAt: entry.row.createdAt, products: 0, ups: 0, downs: 0, operators: [], entries: [] };
        days.set(day, bucket);
      }
      bucket.entries.push({ ...entry, productId });
      if (entry.row.createdAt < bucket.firstAt) bucket.firstAt = entry.row.createdAt;
      if (entry.row.createdAt > bucket.lastAt) bucket.lastAt = entry.row.createdAt;
      if ((entry.diff ?? 0) > 0) bucket.ups += 1;
      if ((entry.diff ?? 0) < 0) bucket.downs += 1;
      const who = entry.row.operatorName?.trim();
      if (who && !bucket.operators.includes(who)) bucket.operators.push(who);
    }
  }
  return [...days.values()]
    .map(b => ({
      ...b,
      products: new Set(b.entries.map(e => e.productId)).size,
      entries: b.entries.sort((a, c) => time(c.row) - time(a.row) || c.row.id - a.row.id),
    }))
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}
