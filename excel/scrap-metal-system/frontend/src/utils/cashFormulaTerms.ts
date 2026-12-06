import type { DailyCashSummary } from '../types';
import { hasNoCarryBaseline, type BalanceStrip } from './cashBalanceStrip';

/**
 * 検算の式（繰越 ＋ 入金 − 現金支払 − 買掛金現金 ＝ 理論残高）の<b>項</b>を作る。
 *
 * <p>設計: SPEC.md §8-C「口径は絶対に自力で書き直さない」。</p>
 *
 * <p>この口径は <code>components/cash/BalanceFormulaStrip.tsx</code> の冒頭4行に
 * 凍結されていたもので、現金日結の画面が自前で書き直すと
 * <b>同じ会社の同じ日に2つの理論残高</b>が生まれる。だからここに1本化し、
 * 両方の画面がこの関数だけを通す。</p>
 *
 * <p>口径そのものは1文字も変えていない:</p>
 * <ul>
 *   <li>経費は式に入れない —— 経費は小口現金（専用の財布）から出るので、
 *       手元現金の式に居ること自体が間違いだった（オーナーの運用定義 2026-08-07）</li>
 *   <li>買掛金の現金支払はゼロが常態なので、<b>発生した日にだけ</b>項として現れる</li>
 *   <li>現金伝票は旧後端で <code>totalCashSlipPayments</code> が欠落し得るので
 *       <code>totalSlipPayments</code> へフォールバックする</li>
 * </ul>
 */
export interface CashFormulaTerms {
  /** 繰越。繰越の鎖が繋がっている日だけ非0（`strip.kind === 'tracked'`） */
  opening: number;
  /** 入金（補充） */
  deposits: number;
  /** 現金(CASH)伝票の支払合計。理論残高の算出基礎 */
  cashSlipPayments: number;
  /** 現金以外（月結・振込）の伝票支払。<b>残高には影響しない</b>ので式には入らず、注記だけに使う */
  nonCashSlipPayments: number;
  /** 買掛金を現金で支払った分 */
  cashPayablePayments: number;
  /** 理論残高（＝後端の expectedRemaining）。式の左辺の和と一致する */
  expected: number;
  /** 入金の項を式に出すか（0 の日は行ごと出さない） */
  showDepositTerm: boolean;
  /** 買掛金現金の項を式に出すか（0 の日は行ごと出さない） */
  showPayableTerm: boolean;
  /**
   * 繰越の基準（＝前日までの実測）があるか。
   * false の日は差額を出してはいけない —— 比べる相手が無いのに
   * 数百万の偽差額が出る（オーナーの裁定 2026-09-02「不算差额」）。
   */
  hasBaseline: boolean;
  /**
   * 繰越の基準は<b>あるが古い</b>（＝繰越元の締めと今日の間に、
   * 現金が動いたのに締めていない日がある）。
   *
   * <p>後端の <code>prevCloseWarning</code> がこの空白を検出している。
   * 開始残高は「最後に締めた日の実測」から繰り越されるのに、
   * 空白期間の払い出しは理論残高から引かれない —— <b>引き算の両辺の日付が違う</b>。
   * 土曜を締め忘れて月曜に開くだけで、現金が1円も消えていないのに
   * 数百万の赤い差額が出る（本番の1日の現金支払は 2026-09-01 実測で ¥2,640,187）。</p>
   *
   * <p>だから <code>hasBaseline === false</code> と<b>同じ扱い</b>にする ——
   * オーナーの裁定 2026-09-02「不算差额，只老实说」は、基準がゼロの日だけの話ではない。</p>
   */
  carryStale: boolean;
  /**
   * 実測と引き算してよいか（＝差額を出してよいか）。
   * <code>hasBaseline && !carryStale</code>。判定の合成をここで1回だけ行い、
   * 呼び出し側が2つの条件を片方だけ見る事故を防ぐ。
   */
  comparable: boolean;
}

export function cashFormulaTerms(
  summary: DailyCashSummary,
  strip: BalanceStrip
): CashFormulaTerms {
  // ↓ この4行は BalanceFormulaStrip.tsx から動かしてきたもの。式を変えないこと
  const cashSlipPayments = summary.totalCashSlipPayments ?? summary.totalSlipPayments;
  // 新式の日は totalCashSlipPayments が実付額（印紙控除後）。非現金は<b>出納帳の現金合計</b>との差で出す
  // （実付額との差にすると、印紙代がそのまま非現金に化ける）
  const cashLedgerAmount = summary.cashSlipLedgerAmount ?? cashSlipPayments;
  const nonCashSlipPayments = Math.max(0, summary.totalSlipPayments - cashLedgerAmount);
  const cashPayablePayments = summary.totalCashPayablePayments ?? 0;
  const deposits = summary.totalDeposits ?? 0;

  const hasBaseline = !hasNoCarryBaseline(summary);
  // 繰越元はあるが、そこから今日までの間に「現金が動いたのに締めていない日」がある。
  // 判定は後端が持っている（休業日の空白は誤報にならないよう現金の動きだけを見ている）
  const carryStale = hasBaseline && strip.kind === 'tracked' && strip.carry === 'gapped';

  return {
    opening: strip.kind === 'tracked' ? strip.opening : 0,
    deposits,
    cashSlipPayments,
    nonCashSlipPayments,
    cashPayablePayments,
    expected: summary.expectedRemaining ?? 0,
    showDepositTerm: deposits !== 0,
    // 新式の日は買掛の現金支払を式に入れない（大王 2026-10-08: 買掛に現金支払は存在しない）。項として出さない
    showPayableTerm: cashPayablePayments !== 0 && (summary.formulaVersion ?? 1) < 2,
    hasBaseline,
    carryStale,
    // 手で決めた開始残高なら、締め忘れの日があっても差額は出す（大王 09-26: 開始残高は自由入力が主）。
    // 締め忘れの警告そのものは画面に残る（carryStale は立ったまま）
    comparable: hasBaseline && (!carryStale || summary.openingSource === 'MANUAL'),
  };
}
