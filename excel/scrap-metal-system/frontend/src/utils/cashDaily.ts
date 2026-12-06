/**
 * 現金日結（新・横並び版）の計算を 1 か所に集める純粋関数。画面（JSX）に判断を書かない。
 *
 * 大王 2026-10-07 の「日結は 4 つの数字」:
 *   ① 初期資金（手で入れる）／② 途中の補充（今日の累計）／③ 今日の買取で払った現金／④ 最後に数えたお金
 *   本来あるはずの額 ＝ ① ＋ ② － ③ / 差額 ＝ ④ － 本来あるはずの額（0 なら合っている）
 *
 * 🔴 この骨組みは見本データで動く。正本の式は後端（CashManagementService.computeDayCash）で、
 * 保存される値はそちらが決める —— 画面の数は「押す前に見える数」。後端の接口がつながったら、
 * ここの式と後端の結果が食い違うテスト（1.4 の契約）を置く。
 */
import { toHalfWidthNum } from './toHalfWidth';

/** 面額（大きい順）。枚数は面額ごとに整数 1 つだけ（束・本・端数の欄は無い） */
export const CASH_DAILY_DENOMS = [10000, 5000, 1000, 500, 100, 50, 10, 5, 1] as const;

/** 面額ごとの枚数（CASH_DAILY_DENOMS と同じ並び） */
export type CashCounts = number[];

/** 1 面額の枚数の上限（後端の CHECK と揃える予定の値。入力の打ち間違いで桁が飛ぶのを止める） */
export const CASH_COUNT_MAX = 999_999;

export function emptyCounts(): CashCounts {
  return CASH_DAILY_DENOMS.map(() => 0);
}

/** 入力欄の文字 → 枚数。全角数字は半角へ（規則・全数字欄）。空・数字でない・負は 0、上限を超えたら上限。小数は切り捨て */
export function parseCount(text: string): number {
  const digits = toHalfWidthNum(text).replace(/[^\d]/g, '');
  if (!digits) return 0;
  const n = Number(digits);
  return Number.isFinite(n) ? Math.min(n, CASH_COUNT_MAX) : CASH_COUNT_MAX;
}

export function countsTotal(counts: readonly number[]): number {
  return CASH_DAILY_DENOMS.reduce((sum, d, i) => sum + d * (counts[i] ?? 0), 0);
}

/** ② の「＋」: いまの枚数に足す（負の足しはここでは受けない。引くのは後端の「改小」で別途） */
export function addCounts(base: readonly number[], add: readonly number[]): CashCounts {
  return CASH_DAILY_DENOMS.map((_, i) => Math.min((base[i] ?? 0) + Math.max(0, add[i] ?? 0), CASH_COUNT_MAX));
}

export const DENOM_KEYS = ['yen10000', 'yen5000', 'yen1000', 'yen500', 'yen100', 'yen50', 'yen10', 'yen5', 'yen1'] as const;

/** 画面の枚数（面額の並び）→ 契約の金種キーのオブジェクト。0 枚の金種も省かず 0 で送る（「未入力」と「0 枚」を混ぜない） */
export function countsToDenoms(counts: readonly number[]): Record<(typeof DENOM_KEYS)[number], number> {
  const out = {} as Record<(typeof DENOM_KEYS)[number], number>;
  DENOM_KEYS.forEach((key, i) => { out[key] = counts[i] ?? 0; });
  return out;
}

/** 契約の金種キーのオブジェクト → 画面の枚数。無いキーは 0 */
export function denomsToCounts(denoms: Partial<Record<(typeof DENOM_KEYS)[number], number>> | undefined | null): CashCounts {
  return DENOM_KEYS.map(key => Math.max(0, Math.floor(denoms?.[key] ?? 0)));
}

/** 契約の金種キー → 画面の枚数（符号つきのまま。② の 1 行を直すときの初期値） */
export function signedCounts(denoms: Partial<Record<(typeof DENOM_KEYS)[number], number>> | undefined | null): CashCounts {
  return DENOM_KEYS.map(key => Math.trunc(denoms?.[key] ?? 0));
}

export type CashDailyStatus = 'balanced' | 'short' | 'over';

export interface CashDailyFigures {
  initTotal: number;
  topTotal: number;
  spent: number;
  /** 本来あるはずの額 ＝ ① ＋ ② － ③ */
  expected: number;
  countedTotal: number;
  /** ④ － 本来あるはずの額。0 で合っている、負は足りない、正は多い */
  difference: number;
  status: CashDailyStatus;
}

export function computeCashDaily(input: {
  init: readonly number[];
  top: readonly number[];
  spent: number;
  counted: readonly number[];
  /** 面額なしの旧データ（合計だけ）の初期資金。あるあいだは枚数の合計の代わりにこれを使う */
  initAmountOverride?: number | null;
}): CashDailyFigures {
  const initTotal = input.initAmountOverride ?? countsTotal(input.init);
  const topTotal = countsTotal(input.top);
  const countedTotal = countsTotal(input.counted);
  const expected = initTotal + topTotal - input.spent;
  const difference = countedTotal - expected;
  return {
    initTotal, topTotal, spent: input.spent, expected, countedTotal, difference,
    status: difference === 0 ? 'balanced' : difference < 0 ? 'short' : 'over',
  };
}

export type CashClueTarget = 'top' | 'ledger' | 'init';

/**
 * 差額が 0 でないときの「どこを確認する？」。順番は大王の設計どおり（② → ③ → ①）。
 * 0 のときは出さない（空配列）。
 */
export function differenceClues(difference: number): CashClueTarget[] {
  return difference === 0 ? [] : ['top', 'ledger', 'init'];
}

/** ④ の「数え違い」の目安に使う札・硬貨（草稿 v3 の順。2000 円札・50 円以下は数え違いの元になりにくいので外す） */
export const MISCOUNT_DENOMS = [1000, 5000, 10000, 500, 100] as const;

export interface MiscountHint { denom: number; pieces: number }

/**
 * 差額が「どれか 1 種類のお金の 1〜10 枚分」と同じなら、その札・硬貨と枚数（最大 3 つ）。
 * ④ で数え違えたときに出やすい差額なので、④ の下に「数え違いがないか」を出す。0 のときは空。
 */
export function miscountHints(difference: number): MiscountHint[] {
  const abs = Math.abs(difference);
  if (abs === 0) return [];
  return MISCOUNT_DENOMS
    .filter(d => abs % d === 0 && abs / d <= 10)
    .map(d => ({ denom: d, pieces: abs / d }))
    .slice(0, 3);
}

/** 円の表示（符号なし）。例 ¥21,300 */
export function yen(n: number): string {
  return `¥${Math.abs(n).toLocaleString('ja-JP')}`;
}

/** 差額の表示。0 は ¥0、負は「−¥…」、正は「＋¥…」 */
export function signedYen(n: number): string {
  if (n === 0) return '¥0';
  return `${n < 0 ? '−' : '＋'}${yen(n)}`;
}

/**
 * 日結（新）を本物の接口で動かすか。🔴 既定は**本物**（後端の契約 v1.1・formulaVersion 2 が稼働したので・2026-10-12）。
 * 見本データのモックは `?mock=1` のときだけ。試験が api を差し込むときは従来どおり `?live=1` を付けた場合だけ本物扱い
 * （＝決算ゲートの試験）。
 */
export function isCashDailyLive(injectedApi: boolean, params: { get(name: string): string | null }): boolean {
  return injectedApi ? params.get('live') === '1' : params.get('mock') !== '1';
}

export interface ReplenishChip { key: (typeof DENOM_KEYS)[number]; denom: number; count: number }

/** 補充 1 行の面額の増減（0 は出さない・面額の大きい順）。delta が無い（旧い記録）なら null */
export function replenishChips(delta: Partial<Record<(typeof DENOM_KEYS)[number], number>> | null | undefined): ReplenishChip[] | null {
  if (!delta) return null;
  const out: ReplenishChip[] = [];
  DENOM_KEYS.forEach((key, i) => {
    const count = Math.trunc(delta[key] ?? 0);
    if (count !== 0) out.push({ key, denom: CASH_DAILY_DENOMS[i], count });
  });
  return out;
}
