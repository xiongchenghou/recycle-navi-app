import type { DailyCashCount } from '../types';
import type { CashFormulaTerms } from './cashFormulaTerms';
import type { CashDayStatus } from './cashDayStatus';

/**
 * 検算行（理論残高／実測合計／差額）に出す数を1か所で決める。
 *
 * <p>設計: SPEC.md §8-D「締め済みの日は保存値を優先する」・§8-E。</p>
 *
 * <p>この画面の売りは「画面の上で式が閉じている」ことなので、
 * 3つの状態を取り違えると売りが崩れる:</p>
 * <ol>
 *   <li><b>締め済み</b> —— <code>saveCashCount</code> は保存時のライブ値から
 *       <code>expectedTotal</code>/<code>difference</code> を凍結するが、
 *       <code>getDailySummary</code> は読むたび再計算する。締めた後に伝票が1枚でも動いていれば
 *       算術的に閉じない。<b>保存値から描く</b>のが唯一の辻褄</li>
 *   <li><b>未締め</b> —— 入力中の実測合計から生きた差額を出す</li>
 *   <li><b>繰越の基準なし</b> —— 差額を<b>出さない</b>（オーナーの裁定 2026-09-02
 *       「不算差额，只老实说『这天没记开始金额』」）。本番の <code>daily_cash_counts</code> は
 *       1行しかないので、過去日の大半がこれに該当する。素朴に引き算すると
 *       9月1日を開いた瞬間に −¥2,640,187 の偽の赤字が出る</li>
 * </ol>
 *
 * <p>判断を JSX に直書きしない。この画面群は描画テストの守備範囲が狭く、
 * 条件を JSX に埋めると誰も守れない（CLAUDE.md「並行窓口の作法」⑦）。</p>
 */
export type DifferenceTone = 'match' | 'short' | 'over' | 'unknown';

/** 保存済みの点鈔記録のうち、検算に要る3つだけ。`summary.cashCount` をそのまま渡せる */
export type SavedCashCount = Pick<
  DailyCashCount,
  'countedTotal' | 'expectedTotal' | 'difference'
>;

export interface DailySettlementVerifyInput {
  /** {@link cashFormulaTerms} の結果 */
  terms: CashFormulaTerms;
  /**
   * {@link deriveDayStatus} の結果。<b>状態の判定はこれが唯一の権威</b>で、
   * ここで新しい状態語彙を作らない。null のときだけ cashCount の有無から自前で決める
   */
  status: CashDayStatus | null;
  /** `summary.cashCount`。締め済みの日の保存値の運び手 */
  cashCount: SavedCashCount | null;
  /** 入力中の実測合計。まだ1枚も数えていないなら null（0 と区別する） */
  liveCounted: number | null;
}

/**
 * 差額を出せない理由。画面はこれで文言を選ぶ（JSX で条件を組み立て直さない）。
 * - `ok` …… 比べてよい
 * - `none` …… 繰越の基準がそもそも無い（初回・退避済みの過去日）
 * - `stale` …… 繰越元はあるが、そこから今日までに締め忘れの日がある
 */
export type BaselineState = 'ok' | 'none' | 'stale';

export interface DailySettlementVerification {
  /** 理論残高。締め済みなら保存値（`cashCount.expectedTotal`） */
  expected: number;
  /** 実測合計。締め済みなら保存値、未締めは入力中の値。未入力は null */
  counted: number | null;
  /** 差額 ＝ 実測 − 理論。<b>基準なし・実測未入力は null</b>（0 とは違う） */
  difference: number | null;
  tone: DifferenceTone;
  /** 差額を出せる状態か・出せないならなぜか */
  baseline: BaselineState;
  /** 締め済みで保存値を使ったか */
  fromSaved: boolean;
  /**
   * 締めた後に伝票が動いて式が閉じなくなっているか。
   * true の日は `status.staleDetail` で「締め時点 ¥A ／ 現在 ¥B」を併記する
   */
  stale: boolean;
  /** 締め時点の理論残高（締め済みのときだけ非 null） */
  savedExpected: number | null;
  /** 今この瞬間に再計算した理論残高（＝`summary.expectedRemaining`） */
  currentExpected: number;
}

function toneOf(difference: number | null): DifferenceTone {
  if (difference === null) return 'unknown';
  if (difference === 0) return 'match';
  return difference < 0 ? 'short' : 'over';
}

export function verifyDay(input: DailySettlementVerifyInput): DailySettlementVerification {
  const { terms, status, cashCount, liveCounted } = input;
  const currentExpected = terms.expected;

  // 状態は deriveDayStatus を信じる。渡されていないときだけ保存値の有無で決める
  const closedByStatus =
    status === null ? cashCount !== null : status.kind === 'closed' || status.kind === 'closed-stale';
  // 保存値の運び手が無ければ「締め済みとして描く」ことは物理的にできないので未締めに倒す
  const closed = closedByStatus && cashCount !== null;

  const stale =
    status !== null
      ? status.kind === 'closed-stale'
      : closed && (cashCount as SavedCashCount).expectedTotal !== currentExpected;

  const savedExpected = cashCount ? cashCount.expectedTotal : null;

  const expected = closed ? (cashCount as SavedCashCount).expectedTotal : currentExpected;
  const counted = closed ? (cashCount as SavedCashCount).countedTotal : liveCounted;

  // 締め忘れがあっても、手で決めた開始残高なら比べられる（comparable）—— そのときに
  // 「締め忘れのため差額は出しません」と言うと、出している差額と文言が食い違う（Q-20260926-16）
  const baseline: BaselineState = !terms.hasBaseline
    ? 'none'
    : terms.carryStale && !terms.comparable ? 'stale' : 'ok';

  let difference: number | null;
  if (!terms.comparable) {
    // 比べる相手が無い（基準ゼロ）／両辺の日付が違う（締め忘れの空白）。
    // どちらも締め済みでも差額は出さない —— 出すと現金が消えたように見える
    difference = null;
  } else if (closed) {
    difference = (cashCount as SavedCashCount).difference;
  } else if (counted === null) {
    difference = null;
  } else {
    difference = counted - expected;
  }

  return {
    expected,
    counted,
    difference,
    tone: toneOf(difference),
    baseline,
    fromSaved: closed,
    stale,
    savedExpected,
    currentExpected,
  };
}
