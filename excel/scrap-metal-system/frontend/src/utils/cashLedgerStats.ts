/**
 * 出納帳の統計区 — 集計の核心。
 *
 * <p>口径は既存の理論残高（{@link isSettledInCash}）と揃える。ここで
 * 独自の現金/非現金判定を作ると、式の帯（BalanceFormulaStrip）と数字が
 * 食い違う第二の口径が生まれる — それを防ぐため判定は全部 `payables.ts` から
 * 借りる。</p>
 */

import type { CashLedgerEntry, CashDeposit, LedgerDailyTotalRow, LedgerProductSummaryRow } from '../types';
import { isSettledInCash, normalizeLedgerPaymentMethod, PAYMENT_METHOD_LABELS } from './payables';
import { splitItemSummary } from './cashLedgerFacet';
import { isCustomerFirstVisit } from './customerFirstVisit';

/* ========================================================================
 *  日次系列（毎日の推移・曜日別統計の元データ）
 * ===================================================================== */

export interface LedgerDailyPoint {
  date: string;
  count: number;
  cashOut: number;
  nonCashOut: number;
  /** 現金の補充（OPENING・ADDITIONAL のみ）。EXPENSE_FUND は小口現金専用の財布なので含めない */
  refill: number;
}

/** `YYYY-MM-DD` の配列を dateFrom〜dateTo で作る（両端含む） */
function dateRangeList(dateFrom: string, dateTo: string): string[] {
  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);
  const start = new Date(fy, fm - 1, fd);
  const end = new Date(ty, tm - 1, td);
  const out: string[] = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  return out;
}

/**
 * 出納帳の行と補充記録から、日ごとの系列を作る。
 *
 * <p>⚠️ <b>空いた日も 0 で埋める。</b> 埋めないと折れ線グラフで「休みの日」と
 * 「データが取れていない日」が区別できなくなる（線がただ飛ぶ）。</p>
 */
export function buildLedgerDailySeries(
  entries: readonly Pick<CashLedgerEntry, 'entryDate' | 'amount' | 'paymentMethod'>[],
  deposits: readonly Pick<CashDeposit, 'depositDate' | 'amount' | 'depositType'>[],
  range: { dateFrom: string; dateTo: string }
): LedgerDailyPoint[] {
  const byDate = new Map<string, LedgerDailyPoint>();
  for (const date of dateRangeList(range.dateFrom, range.dateTo)) {
    byDate.set(date, { date, count: 0, cashOut: 0, nonCashOut: 0, refill: 0 });
  }
  for (const e of entries) {
    const date = e.entryDate || '';
    const point = byDate.get(date);
    if (!point) continue; // range 外（呼び出し側の取得範囲がズレていない限り起きない）
    point.count += 1;
    if (isSettledInCash(e.paymentMethod)) point.cashOut += e.amount ?? 0;
    else point.nonCashOut += e.amount ?? 0;
  }
  for (const d of deposits) {
    if (d.depositType === 'EXPENSE_FUND') continue; // 小口現金の財布。仕入用の現金補充ではない
    const point = byDate.get(d.depositDate);
    if (!point) continue;
    point.refill += d.amount ?? 0;
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 後端が既に日別集計した結果（{@link LedgerDailyTotalRow}）と補充記録から系列を作る。
 * {@link buildLedgerDailySeries} と同じ形を返すが、こちらは伝票明細を1件ずつ
 * 積み上げ直さない — 90日窓のような重い範囲では後端の軽量エンドポイント
 * （`enrichLedgerSequences` を経由しない）と組み合わせて使う。
 */
export function buildLedgerDailySeriesFromTotals(
  dailyTotals: readonly LedgerDailyTotalRow[],
  deposits: readonly Pick<CashDeposit, 'depositDate' | 'amount' | 'depositType'>[],
  range: { dateFrom: string; dateTo: string }
): LedgerDailyPoint[] {
  const byDate = new Map<string, LedgerDailyPoint>();
  for (const date of dateRangeList(range.dateFrom, range.dateTo)) {
    byDate.set(date, { date, count: 0, cashOut: 0, nonCashOut: 0, refill: 0 });
  }
  for (const row of dailyTotals) {
    const point = byDate.get(row.date);
    if (!point) continue;
    point.count = row.count;
    point.cashOut = row.cashOut;
    point.nonCashOut = row.nonCashOut;
  }
  for (const d of deposits) {
    if (d.depositType === 'EXPENSE_FUND') continue;
    const point = byDate.get(d.depositDate);
    if (!point) continue;
    point.refill += d.amount ?? 0;
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/* ========================================================================
 *  曜日別統計
 * ===================================================================== */

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export interface LedgerWeekdayBucket {
  weekday: number;
  label: (typeof WEEKDAY_LABELS)[number];
  /** この曜日が窓の中に何日あったか（暦日基準。0件の日も1日と数える） */
  dayCount: number;
  count: number;
  /** 現金支出の合計（星期几要多备现金、の「多少」はこれ） */
  total: number;
  avgCount: number;
  avgTotal: number;
}

function weekdayOfDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/** 曜日ごとにまとめる。母数は暦日 — 0件の土曜も1日として数える（営業日で割ると「土曜は暇」が消える） */
export function buildLedgerWeekday(points: readonly LedgerDailyPoint[]): LedgerWeekdayBucket[] {
  const buckets = WEEKDAY_LABELS.map((label, weekday) => ({
    weekday,
    label,
    dayCount: 0,
    count: 0,
    total: 0,
    avgCount: 0,
    avgTotal: 0,
  }));
  for (const p of points) {
    const w = weekdayOfDateStr(p.date);
    buckets[w].dayCount += 1;
    buckets[w].count += p.count;
    buckets[w].total += p.cashOut;
  }
  for (const b of buckets) {
    b.avgCount = b.dayCount > 0 ? b.count / b.dayCount : 0;
    b.avgTotal = b.dayCount > 0 ? b.total / b.dayCount : 0;
  }
  return buckets;
}

/* ========================================================================
 *  構成比（支払方法・顧客）
 * ===================================================================== */

export interface LedgerShareRow {
  key: string;
  /**
   * <b>CSV へ出る日本語</b>。統計 CSV（`cashLedgerStatsCsv.ts`）がこの値をそのまま書く
   * ので、画面の言語で変えてはいけない（`businessOutputIsolation.guard`）。
   * 顧客名・品目名のように「そもそも業務データ」の行もここへ入る。
   */
  label: string;
  /**
   * <b>画面に出す文言の翻訳キー</b>。列挙値（支払方法など）のように<b>訳せる</b>行だけが持つ。
   *
   * <p>🔴 なぜ 2 本あるか: 2026-09-20 に本番の中文画面で「現金 / 月結 / 振込」が
   * 日本語のまま出ていた。`buildPaymentMix` が CSV 専用の `PAYMENT_METHOD_LABELS`
   * （`utils/payables.ts`・訳してはいけない側）を画面ラベルにも使っていたため。
   * 1 本の `label` で両方を賄おうとすると、画面を直せば CSV が壊れ、CSV を守れば画面が
   * 日本語のままになる —— <b>どちらかが必ず間違う形</b>だったので列を分けた。</p>
   *
   * <p>⚠️ 型は `string`。このモジュールは `i18n` を import できない
   * （`businessOutputIsolation.guard` の `MUST_NOT_TRANSLATE`）ので、
   * `TranslationKey` を型として引くことすらしない。実在するキーであることは
   * `cashLedgerStatsPaymentMix.guard.test.ts` が i18n の表と突き合わせる。</p>
   */
  labelKey?: string;
  count: number;
  total: number;
  sharePercent: number;
}

/**
 * 支払方法の画面用翻訳キー。<b>値そのものは訳さない</b>（CSV は `label` を読む）。
 * 対応する文言は i18n の `slip.payment.*`（伝票入力の支払方法セレクタと同じ言葉）。
 */
const PAYMENT_METHOD_LABEL_KEYS: Record<'CASH' | 'MONTHLY' | 'TRANSFER', string> = {
  CASH: 'slip.payment.cash',
  MONTHLY: 'slip.payment.monthly',
  TRANSFER: 'slip.payment.transfer',
};

/** 支払方法の構成。⚠️ 常に3行返す（0件の方式があっても隠さない — 「現金しかない月」も1つの事実） */
export function buildPaymentMix(entries: readonly Pick<CashLedgerEntry, 'amount' | 'paymentMethod'>[]): LedgerShareRow[] {
  const buckets: Record<'CASH' | 'MONTHLY' | 'TRANSFER', { count: number; total: number }> = {
    CASH: { count: 0, total: 0 },
    MONTHLY: { count: 0, total: 0 },
    TRANSFER: { count: 0, total: 0 },
  };
  let grandTotal = 0;
  for (const e of entries) {
    const m = normalizeLedgerPaymentMethod(e.paymentMethod);
    buckets[m].count += 1;
    buckets[m].total += e.amount ?? 0;
    grandTotal += e.amount ?? 0;
  }
  return (['CASH', 'MONTHLY', 'TRANSFER'] as const).map((key) => ({
    key,
    label: PAYMENT_METHOD_LABELS[key],
    labelKey: PAYMENT_METHOD_LABEL_KEYS[key],
    count: buckets[key].count,
    total: buckets[key].total,
    sharePercent: grandTotal > 0 ? (buckets[key].total / grandTotal) * 100 : 0,
  }));
}

export interface LedgerCustomerShare {
  rows: LedgerShareRow[];
  /** 上位に入らなかった残り。1人もいなければ null */
  others: LedgerShareRow | null;
  totalCustomers: number;
  /** 上位 topN が占める割合（%）。集中度の一言サマリに使う */
  topShare: number;
}

/** 顧客別の集中度。同名は同一顧客として合算する（customerId が無い制約 — cashLedgerRow.ts と同じ前提） */
export function buildCustomerShare(
  entries: readonly Pick<CashLedgerEntry, 'customerName' | 'amount'>[],
  topN: number
): LedgerCustomerShare {
  const byCustomer = new Map<string, { count: number; total: number }>();
  let grandTotal = 0;
  for (const e of entries) {
    const name = e.customerName || '顧客名なし';
    const cur = byCustomer.get(name) ?? { count: 0, total: 0 };
    cur.count += 1;
    cur.total += e.amount ?? 0;
    byCustomer.set(name, cur);
  }
  entries.forEach((e) => (grandTotal += e.amount ?? 0));

  const sorted = [...byCustomer.entries()].sort((a, b) => b[1].total - a[1].total);
  const top = sorted.slice(0, topN);
  const rest = sorted.slice(topN);

  const toRow = ([label, v]: [string, { count: number; total: number }]): LedgerShareRow => ({
    key: label,
    label,
    count: v.count,
    total: v.total,
    sharePercent: grandTotal > 0 ? (v.total / grandTotal) * 100 : 0,
  });

  const rows = top.map(toRow);
  const restTotal = rest.reduce((s, [, v]) => s + v.total, 0);
  const restCount = rest.reduce((s, [, v]) => s + v.count, 0);
  const others: LedgerShareRow | null =
    rest.length > 0
      ? {
          key: '__others__',
          label: `他 ${rest.length}社`,
          count: restCount,
          total: restTotal,
          sharePercent: grandTotal > 0 ? (restTotal / grandTotal) * 100 : 0,
        }
      : null;
  const topShare = grandTotal > 0 ? (top.reduce((s, [, v]) => s + v.total, 0) / grandTotal) * 100 : 0;

  return { rows, others, totalCustomers: byCustomer.size, topShare };
}

/* ========================================================================
 *  品目別（件数のみ — 金額・重量は品目 API 到着まで出さない）
 * ===================================================================== */

export interface LedgerItemCountRow {
  key: string;
  label: string;
  count: number;
}

/**
 * 品目別の**件数だけ**。金額・重量は絶対に出さない —
 * `itemSummary` は1伝票の全品目を「、」で結合した文字列で、行ごとの内訳・
 * 単価・重量を持たない。ここで `amount / items.length` のような按分をやると
 * 「品目別合計」が生まれるが、それは実際の金額とは一切対応しない捏造値になる
 * （計画書の罠③）。本物の品目別金額は後端の product-summary API が来てから。
 */
export function buildItemCountsByCount(
  entries: readonly Pick<CashLedgerEntry, 'itemSummary'>[]
): LedgerItemCountRow[] {
  const map = new Map<string, number>();
  for (const e of entries) {
    for (const name of splitItemSummary(e.itemSummary)) {
      map.set(name, (map.get(name) ?? 0) + 1);
    }
  }
  return [...map.entries()]
    .map(([label, count]) => ({ key: label, label, count }))
    .sort((a, b) => b.count - a.count);
}

/* ========================================================================
 *  新規・リピート
 * ===================================================================== */

export interface LedgerCustomerMix {
  /** 通算はじめて（isCustomerFirstVisit）。表の緑「初回」バッジと同一根拠 */
  firstEverCount: number;
  firstEverTotal: number;
  /** この期間内で最初に現れた（通算では古参かもしれない）。customerSeq とは独立の集計 */
  firstInRangeCount: number;
  firstInRangeTotal: number;
  /** 通算はじめてではない（＝リピート） */
  repeatCount: number;
  repeatTotal: number;
  /** customerSeq が取れない（顧客未登録など）。初回にもリピートにも数えない */
  unknownCount: number;
}

export function buildCustomerMix(
  entries: readonly Pick<CashLedgerEntry, 'customerName' | 'customerSeq' | 'customerFirstVisit' | 'amount'>[]
): LedgerCustomerMix {
  const mix: LedgerCustomerMix = {
    firstEverCount: 0, firstEverTotal: 0,
    firstInRangeCount: 0, firstInRangeTotal: 0,
    repeatCount: 0, repeatTotal: 0,
    unknownCount: 0,
  };
  const seenInRange = new Set<string>();
  for (const e of entries) {
    const amount = e.amount ?? 0;
    if (e.customerSeq == null) {
      mix.unknownCount += 1;
    } else if (isCustomerFirstVisit(e)) {
      mix.firstEverCount += 1;
      mix.firstEverTotal += amount;
    } else {
      mix.repeatCount += 1;
      mix.repeatTotal += amount;
    }

    const name = e.customerName || '';
    if (name && !seenInRange.has(name)) {
      seenInRange.add(name);
      mix.firstInRangeCount += 1;
      mix.firstInRangeTotal += amount;
    }
  }
  return mix;
}

/* ========================================================================
 *  期間合計（KPI・環比の分子）
 * ===================================================================== */

export interface LedgerTotals {
  count: number;
  cashOut: number;
  nonCashOut: number;
  grossOut: number;
  refill: number;
  /** 品目 API が無い間は null（画面は「—」を出す） */
  weightKg: number | null;
  avgUnitPrice: number | null;
}

export function buildLedgerTotals(
  entries: readonly Pick<CashLedgerEntry, 'amount' | 'paymentMethod'>[],
  deposits: readonly Pick<CashDeposit, 'amount' | 'depositType'>[],
  items?: { totalWeightKg: number; avgUnitPrice: number | null } | null
): LedgerTotals {
  let cashOut = 0;
  let nonCashOut = 0;
  for (const e of entries) {
    if (isSettledInCash(e.paymentMethod)) cashOut += e.amount ?? 0;
    else nonCashOut += e.amount ?? 0;
  }
  const refill = deposits
    .filter((d) => d.depositType !== 'EXPENSE_FUND')
    .reduce((s, d) => s + (d.amount ?? 0), 0);

  return {
    count: entries.length,
    cashOut,
    nonCashOut,
    grossOut: cashOut + nonCashOut,
    refill,
    weightKg: items?.totalWeightKg ?? null,
    avgUnitPrice: items?.avgUnitPrice ?? null,
  };
}

/**
 * {@link buildLedgerTotals} の後端集計版 — 明細を積み上げ直さず、既に日別集計された
 * {@link LedgerDailyTotalRow} を合算する。環比の相手（前期間）はグラフの元データ以外
 * 使わないので、明細まで持ってくる必要が無い。
 */
export function buildLedgerTotalsFromDailyTotals(
  dailyTotals: readonly LedgerDailyTotalRow[],
  deposits: readonly Pick<CashDeposit, 'amount' | 'depositType'>[]
): LedgerTotals {
  let count = 0;
  let cashOut = 0;
  let nonCashOut = 0;
  for (const row of dailyTotals) {
    count += row.count;
    cashOut += row.cashOut;
    nonCashOut += row.nonCashOut;
  }
  const refill = deposits
    .filter((d) => d.depositType !== 'EXPENSE_FUND')
    .reduce((s, d) => s + (d.amount ?? 0), 0);

  return { count, cashOut, nonCashOut, grossOut: cashOut + nonCashOut, refill, weightKg: null, avgUnitPrice: null };
}

/**
 * 品目別集計（後端API）から、KPI帯が読む「正味重量・加重平均単価」の1組を作る。
 *
 * <p>⚠️ <b>unit が 'kg' の行だけを合算する。</b> タイヤ（本）の重量・金額を混ぜて
 * 「円/kg」を出すと、本数を重量として扱った捏造値になる（計画書の関鍵陷阱⑤）。</p>
 */
export function summarizeProductWeightAndPrice(
  rows: readonly Pick<LedgerProductSummaryRow, 'unit' | 'totalWeight' | 'totalAmount'>[]
): { totalWeightKg: number; avgUnitPrice: number | null } {
  let weight = 0;
  let amount = 0;
  for (const r of rows) {
    if (r.unit !== 'kg') continue;
    weight += r.totalWeight;
    amount += r.totalAmount;
  }
  return { totalWeightKg: weight, avgUnitPrice: weight > 0 ? amount / weight : null };
}

/* ========================================================================
 *  曜日分布・「比平时」の窓
 * ===================================================================== */

/** 曜日別統計・「比平时多少」の元にする窓の日数。useLedgerStats と本体で1つに揃える */
export const LEDGER_STATS_ROLLING_WINDOW_DAYS = 90;

/* ========================================================================
 *  展開状態の記憶（2段、各々独立）
 * ===================================================================== */

export const LEDGER_STATS_PREFS_KEY = 'cash-ledger-stats-v1';

export interface LedgerStatsPrefs {
  /** 上段「現金は足りているか」の展開状態 */
  cashOpen: boolean;
  /** 下段「商売はどうか」の展開状態 */
  businessOpen: boolean;
}

export const LEDGER_STATS_DEFAULT_PREFS: LedgerStatsPrefs = { cashOpen: false, businessOpen: false };

/** 壊れた値（null・空・壊れJSON・型違い）は黙って既定へ落とす */
export function parseLedgerStatsPrefs(raw: string | null | undefined): LedgerStatsPrefs {
  if (!raw) return LEDGER_STATS_DEFAULT_PREFS;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return LEDGER_STATS_DEFAULT_PREFS;
    const rec = v as Record<string, unknown>;
    const cashOpen = typeof rec.cashOpen === 'boolean' ? rec.cashOpen : LEDGER_STATS_DEFAULT_PREFS.cashOpen;
    const businessOpen =
      typeof rec.businessOpen === 'boolean' ? rec.businessOpen : LEDGER_STATS_DEFAULT_PREFS.businessOpen;
    return { cashOpen, businessOpen };
  } catch {
    return LEDGER_STATS_DEFAULT_PREFS;
  }
}

export function serializeLedgerStatsPrefs(p: LedgerStatsPrefs): string {
  return JSON.stringify(p);
}
