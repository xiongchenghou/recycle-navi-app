import { STAMP_DUTY_AMOUNT, actualPayment, stampDutyDeductible } from './slipCashAdjustments';
import { stampBasisTotal } from './slipContinuation';
import { counterDisplayTotal } from './counterTablet';
import { offSlipDetail, type OffSlipHandOver } from './offSlipCharges';
import type { OffSlipChargeLine } from '../types';

/**
 * iPad「明細のご確認」の合計の下に出す印紙代の一行（大王 2026-09-27 朝の指示・最優先）。
 * 例「印紙代 ¥200 を差し引き、実際のお支払額は ¥126,000 です」。
 *
 * <p>🔴 <b>判断は PC と同じ関数だけ</b>（{@link stampBasisTotal}・{@link stampDutyDeductible}）。閾値を書き写さない ——
 * PC の「実際のお支払額」と客の画面がずれると、客の前で額が 2 通りになる。PC が明細と一緒に送り、iPad は出すだけ。</p>
 *
 * @returns 出さないときは undefined（明細の金額・合計はそのまま）
 */
export function counterStampLine(slip: {
  totalAmount?: number | null;
  /** 続き伝票の各枚の額（束の合計で見る）。1 枚なら null / 1 件 */
  segmentAmounts?: readonly number[] | null;
  slipType?: string | null;
  slipStatus?: string | null;
  paymentMethod?: string | null;
}): { stampDuty: string; actualPayment: string } | undefined {
  const basis = stampBasisTotal(slip.totalAmount, slip.segmentAmounts);
  if (basis == null) return undefined;
  const deductible = stampDutyDeductible({
    totalAmount: basis, slipType: slip.slipType, slipStatus: slip.slipStatus, paymentMethod: slip.paymentMethod,
  });
  if (!deductible) return undefined;
  const pay = counterDisplayTotal(actualPayment(basis, { stamp: true }));
  const stamp = counterDisplayTotal(STAMP_DUTY_AMOUNT);
  return pay && stamp ? { stampDuty: stamp, actualPayment: pay } : undefined;
}

/** iPad の明細に出す別収費用（裁定 138〔仮番〕・D 草稿 ③）。表示用の文字列だけ・計算は PC */
export interface CounterOffSlipLine {
  /** 別収費用の合計（例 ¥950） */
  offSlipTotal: string;
  /** 内訳（例 ゴミ 12.5kg・タイヤ 2本） */
  offSlipDetail?: string;
  /** 現金: 印紙代と別収費用を引いた実際のお支払額 */
  offSlipPay?: string;
  /** 現金で引いて負になった: 客から頂く額（負号なし） */
  offSlipCollectNet?: string;
  /** 現金以外の伝票: 別収費用は現金で頂く（お支払額の行は出さない） */
  offSlipInCash?: true;
}

/** 判断は PC の offSlipHandOver・counterStampLine と同じ物から（客の前で額を 2 通りにしない） */
export function counterOffSlipLine(off: OffSlipHandOver | null, lines: readonly OffSlipChargeLine[] | null | undefined,
  basisTotal: number | null | undefined, stamp: boolean): CounterOffSlipLine | undefined {
  if (!off || basisTotal == null) return undefined;
  const offSlipTotal = counterDisplayTotal(off.total);
  if (!offSlipTotal) return undefined;
  const detail = offSlipDetail(lines);
  const base = { offSlipTotal, ...(detail ? { offSlipDetail: detail } : {}) };
  if (off.collectInCash) return { ...base, offSlipInCash: true };
  const pay = actualPayment(basisTotal, { stamp }) - off.total;
  return pay >= 0 ? { ...base, offSlipPay: counterDisplayTotal(pay) } : { ...base, offSlipCollectNet: counterDisplayTotal(-pay) };
}

/**
 * 明細のご確認の金額区の小字一行（裁定 152〔仮番〕・大王 2026-10-29「和 PC 同一套」）。
 * 大きい字は常に伝票合計（客に告げる額・税の額）。差し引き後の額は系統が出す参考なので、この一行の中に小さく置く。
 * 例「印紙代 −¥200・ゴミ代など −¥6,000 → 実際のお支払額 ¥164,800」。無い項目は出さない。
 *
 * <p>額は PC が送った字をそのまま使う（iPad で引き直さない）。現金以外の別収費用（黄色の一行）はここに入れない。</p>
 *
 * @returns 差し引く物が無ければ undefined（合計だけ）
 */
export function counterAmountBreakdown(
  stampLine: { stampDuty: string; actualPayment: string } | undefined,
  offSlip: CounterOffSlipLine | undefined,
): { deductions: { key: 'stampDuty' | 'offSlip'; amount: string }[]; result: { key: 'actualPayment' | 'collect'; amount: string } } | undefined {
  const offSlipDeducts = !!offSlip && !offSlip.offSlipInCash && !!(offSlip.offSlipPay ?? offSlip.offSlipCollectNet);
  if (!stampLine && !offSlipDeducts) return undefined;
  const deductions: { key: 'stampDuty' | 'offSlip'; amount: string }[] = [];
  if (stampLine) deductions.push({ key: 'stampDuty', amount: stampLine.stampDuty });
  if (offSlipDeducts) deductions.push({ key: 'offSlip', amount: offSlip!.offSlipTotal });
  const result = offSlipDeducts
    ? offSlip!.offSlipCollectNet
      ? { key: 'collect' as const, amount: offSlip!.offSlipCollectNet }
      : { key: 'actualPayment' as const, amount: offSlip!.offSlipPay! }
    : { key: 'actualPayment' as const, amount: stampLine!.actualPayment };
  return { deductions, result };
}
