import { requiresRevenueStamp, shouldRemindRevenueStamp } from './slipNoteRow';
import { canPrintSlip, isSaleSlipType } from './slipActionOptions';

/**
 * 「実際のお支払額（合計 − 印紙代）」の<b>表示だけ</b>の規則（BOARD #59）。
 *
 * <p>🔴 大王 2026-09-27 01:3x 問答卡: 印紙代・ゴミ処分費を出納帳へ付随の行として記帳する形（#347）は
 * 「先不上线，明天当面再说」で main から撤回した。残すのは開単・印刷確認・記入画面で
 * 客へ渡す額をいちばん大きく見せることだけ —— <b>記帳はしない</b>（出納帳・日結・伝票・紙は変えない）。</p>
 */
export const STAMP_DUTY_AMOUNT = 200;

/** 印紙代を差し引いて見せるか: 印紙代の案内が出る伝票（仕入・作廃でない・5 万円以上）のうち、現金払いのもの */
export function stampDutyDeductible(slip: {
  totalAmount?: number | null;
  slipType?: string | null;
  slipStatus?: string | null;
  paymentMethod?: string | null;
}): boolean {
  // 現金だけの判定は shouldRemindRevenueStamp が持つ（大王 10-31 から案内そのものが現金だけ）
  return shouldRemindRevenueStamp(slip);
}

/** 客へ実際に渡す現金 = 伝票の合計 − 印紙代（表示だけ） */
export function actualPayment(total: number, opts: { stamp: boolean }): number {
  return total - (opts.stamp ? STAMP_DUTY_AMOUNT : 0);
}

export interface CashHandOverFace {
  /** 客へ渡す現金（印紙代を引いた後） */
  pay: number;
  /** 伝票の合計 */
  total: number;
  /** 5 万円以上で印紙代 ¥200 を差し引くか */
  stamp: boolean;
}

/**
 * 印刷結果の確認（「印刷は成功しましたか？」）で出す「お客様へお渡しする現金」（大王 09-27 Q-20260927-09・BOARD #92）。
 *
 * <p>🔴 <b>5 万円未満でも出す</b>（大王「不管超过5万还是不超过5万的，都要在这个页面提示我要自己付多少」）。
 * 以前は印紙代の案内が出る伝票（5 万以上）だけで、それ以外は弹窗の下の合計欄を透かして読むしかなかった。
 * 出すのは現金の仕入で作廃でないものだけ（月結・振込・売りはその場で現金を渡さない）。
 * 合計は情報未提供の差し引き（扣税）を引いた後の額（伝票の合計そのもの）。ゴミ処分費は大王が当面で決めるまで入れない。</p>
 */
export function cashHandOverFace(slip: {
  totalAmount?: number | null;
  slipType?: string | null;
  slipStatus?: string | null;
  paymentMethod?: string | null;
}): CashHandOverFace | null {
  const cash = !slip.paymentMethod || slip.paymentMethod === 'CASH';
  if (!cash || isSaleSlipType(slip.slipType) || !canPrintSlip(slip.slipStatus)) return null;
  const total = slip.totalAmount ?? 0;
  const stamp = requiresRevenueStamp(total);
  return { total, stamp, pay: actualPayment(total, { stamp }) };
}

/**
 * 開単の合計欄の下の小字一行（裁定 152〔仮番〕）: 「印紙税 −¥200・ゴミ −¥6,000 → 現金交付 ¥164,800」。
 * 大きな数字は常に伝票合計（客に告げる額・税の額）で、これは系統が出す<b>参考</b>の額。
 * 数は呼ぶ側が stampDutyDeductible／actualPayment／offSlipHandOver で出したものをそのまま使う（ここで別に計算しない）。
 * どちらも引かないなら null（一行を出さない）。受付 iPad（1.1）も同じ文言・同じ並び。
 */
export interface PayBreakdown {
  /** 続き伝票の束で数えたとき、その束の合計（1 枚なら null） */
  bundleTotal: number | null;
  stamp: number | null;
  gomi: number | null;
  /** 引いた後: 渡す現金、またはゴミが上回って客から頂く額 */
  result: { kind: 'cash' | 'collect'; amount: number };
}

export function payBreakdown(args: {
  slipTotal: number;
  /** 印紙を判定した額（続き伝票は束の合計） */
  basisTotal: number;
  stampDeductible: boolean;
  /** 現金から引くゴミ代（非現金で別に頂くときは 0） */
  gomiDeducted: number;
  /** 引いた後の額（負なら客から頂く） */
  cashPay: number;
}): PayBreakdown | null {
  if (!args.stampDeductible && args.gomiDeducted <= 0) return null;
  return {
    bundleTotal: args.basisTotal !== args.slipTotal ? args.basisTotal : null,
    stamp: args.stampDeductible ? STAMP_DUTY_AMOUNT : null,
    gomi: args.gomiDeducted > 0 ? args.gomiDeducted : null,
    result: args.cashPay < 0 ? { kind: 'collect', amount: -args.cashPay } : { kind: 'cash', amount: args.cashPay },
  };
}

/**
 * 開単の合計欄で「お渡しする現金」の格に何を出すか（裁定 182〔仮番〕・大王 11-02「C＋F」）。
 * 数は呼ぶ側が出した cashPay（印紙・ゴミを引いた後・続き伝票は束で数える）をそのまま使い、ここで別に計算しない。
 * - 現金: give（引くものが無ければ plain＝合計そのまま）／ゴミが上回れば collect
 * - 現金以外: ゴミを現金で頂くなら collect、無ければ none（現金の受け渡しなし）
 */
export type HandOverBox =
  | { kind: 'give'; amount: number; plain: boolean }
  | { kind: 'collect'; amount: number }
  | { kind: 'none' };

export function handOverBox(args: {
  cash: boolean;
  breakdown: PayBreakdown | null;
  cashPay: number;
  /** 現金以外で別に現金で頂くゴミ代（無ければ 0） */
  collectInCash: number;
}): HandOverBox {
  if (!args.cash) return args.collectInCash > 0 ? { kind: 'collect', amount: args.collectInCash } : { kind: 'none' };
  if (args.cashPay < 0) return { kind: 'collect', amount: -args.cashPay };
  return { kind: 'give', amount: args.cashPay, plain: args.breakdown == null };
}
