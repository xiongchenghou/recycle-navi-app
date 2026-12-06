import type { DailyCashSummary } from '../types';

/**
 * 理論残高の式の帯（BalanceFormulaStrip）の判定。
 *
 * 設計: docs/DESIGN-cash-page-redesign.md §2-1
 *
 * 不変条件はひとつだけ:
 * 「expectedRemaining は常に画面に出す。繰越の鎖が繋がっていない日は、
 *   その数字を『残高』と呼ばず『本日の現金の動き（増減）』と呼ぶ」
 *
 * 判定を誤る方向も選んである: 迷ったら no-baseline 側（数字は出すが
 * 残高と名乗らない）。逆向きの誤り（基準が無いのに「手元にあるはず」と
 * 名乗る）だけは起こさない。
 */

/** 繰越の鎖の状態 */
export type CarryStatus =
  /** 繰越元が前日 — 鎖は繋がっている */
  | 'ok'
  /** 繰越元はあるが間に未締めの日がある（prevCloseWarning あり） */
  | 'gapped'
  /** openingBalance に金額はあるが繰越元の日付が読めない（旧後端など） */
  | 'unknown-date';

export type BalanceStrip =
  /** 期間表示: 繰越を含まない「期間純増減」。基準判定は絶対にしない */
  | { kind: 'range'; net: number }
  /** 繰越の鎖が繋がっている: 「手元にあるはず」 */
  | {
      kind: 'tracked';
      carry: CarryStatus;
      carryDate: string | null;
      opening: number;
      expected: number;
    }
  /** 繰越の基準が無い: 「本日の現金の動き（増減）」 */
  | {
      kind: 'no-baseline';
      opening: 0;
      net: number;
      /** 本日すでに点鈔していればその実測額（初回点鈔当日の表示用） */
      countedToday: number | null;
      closedAt: string | null;
    };

/**
 * 繰越の基準（＝前日までの実測）が無い日か。
 *
 * この日の「理論残高」は繰越0からの出入りの差でしかないので、
 * 実測との引き算＝差額は**比べる相手が無い**。本番の daily_cash_counts は0行なので、
 * 最初の点鈔日は必ずこれに該当する（そこで数百万の偽差額が出ると初回で心が折れる）。
 *
 * 帯・ヘッダーバッジ・差額警告が別々に判定すると同じ画面で矛盾するため、
 * 判定はこの1関数に寄せる。
 */
export function hasNoCarryBaseline(
  summary: Pick<DailyCashSummary, 'openingBalance' | 'openingBalanceDate' | 'openingSource'> | null
): boolean {
  if (!summary) return true;
  // 手で決めた開始残高は、それ自体が基準（0 円と決めた日も含む）—— Q-20260926-16
  if (summary.openingSource === 'MANUAL') return false;
  const hasCarryDate =
    typeof summary.openingBalanceDate === 'string' && summary.openingBalanceDate !== '';
  return !hasCarryDate && (summary.openingBalance ?? 0) === 0;
}

export function deriveBalanceStrip(
  summary: DailyCashSummary | null,
  isRangeMode: boolean
): BalanceStrip | null {
  // 1. summary が無ければ描画しない
  if (summary == null) return null;

  // 2. 期間モード — getRangeSummary は openingBalance / openingBalanceDate /
  //    cashCount を返さない。期間モードで基準判定を絶対にしないこと。
  if (isRangeMode) {
    return { kind: 'range', net: summary.expectedRemaining ?? 0 };
  }

  // 3. 「文字列が入っているか」だけを見る — Jackson non_null によりキーごと
  //    消えるため、null / undefined の区別に依存させない（設計 §0 訂正2）
  const hasCarryDate =
    typeof summary.openingBalanceDate === 'string' && summary.openingBalanceDate !== '';
  const opening = summary.openingBalance ?? 0;

  // 4. 日付も金額も無い → 基準なし。
  //    opening === 0 を併用するのは、万一フィールドだけ欠落しても金額が
  //    乗っていれば tracked に倒し、画面上の足し算（繰越セル ¥0 なのに右端に
  //    繰越込みの額）が壊れることを構造的に防ぐため。
  if (!hasCarryDate && opening === 0 && summary.openingSource !== 'MANUAL') {
    return {
      kind: 'no-baseline',
      opening: 0,
      net: summary.expectedRemaining ?? 0,
      countedToday: summary.cashCount ? (summary.cashCount.countedTotal ?? null) : null,
      closedAt: summary.cashCount ? (summary.cashCount.closedAt ?? null) : null,
    };
  }

  // 5. それ以外は tracked
  return {
    kind: 'tracked',
    carry: !hasCarryDate ? 'unknown-date' : summary.prevCloseWarning ? 'gapped' : 'ok',
    carryDate: hasCarryDate ? (summary.openingBalanceDate as string) : null,
    opening,
    expected: summary.expectedRemaining ?? 0,
  };
}
