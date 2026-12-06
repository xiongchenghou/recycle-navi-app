import { describe, expect, it } from 'vitest';
import { actualPayment, stampDutyDeductible, STAMP_DUTY_AMOUNT, cashHandOverFace, payBreakdown, handOverBox } from './slipCashAdjustments';

describe('slipCashAdjustments — 実際のお支払額（表示だけ）', () => {
  const base = { totalAmount: 54090, slipType: 'PURCHASE', slipStatus: 'PRINTED' };
  it('現金・5 万円以上の仕入だけ印紙代を差し引いて見せる（未指定の支払方法は現金扱い）', () => {
    expect(stampDutyDeductible({ ...base, paymentMethod: 'CASH' })).toBe(true);
    expect(stampDutyDeductible(base)).toBe(true);
    expect(stampDutyDeductible({ ...base, paymentMethod: 'MONTHLY' })).toBe(false);
    expect(stampDutyDeductible({ ...base, totalAmount: 49999 })).toBe(false);
    expect(stampDutyDeductible({ ...base, slipType: 'SALE' })).toBe(false);
    expect(stampDutyDeductible({ ...base, slipStatus: 'VOID' })).toBe(false);
  });
  it('合計 − ¥200', () => {
    expect(STAMP_DUTY_AMOUNT).toBe(200);
    expect(actualPayment(54090, { stamp: true })).toBe(53890);
    expect(actualPayment(54090, { stamp: false })).toBe(54090);
  });
});

describe('cashHandOverFace — 印刷結果の確認の「お客様へお渡しする現金」（Q-20260927-09・BOARD #92）', () => {
  it('🔴 5 万円未満の現金仕入でも出す（合計そのまま・印紙代なし）', () => {
    expect(cashHandOverFace({ totalAmount: 48600, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: 'CASH' }))
      .toEqual({ total: 48600, stamp: false, pay: 48600 });
  });
  it('5 万円以上は印紙代 ¥200 を引く・境目は 5 万ちょうどから', () => {
    expect(cashHandOverFace({ totalAmount: 152000, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: 'CASH' }))
      .toEqual({ total: 152000, stamp: true, pay: 151800 });
    expect(cashHandOverFace({ totalAmount: 50000, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: null })?.pay).toBe(49800);
    expect(cashHandOverFace({ totalAmount: 49999, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: null })?.stamp).toBe(false);
  });
  it('月結・振込・売り・作廃では出さない（その場で現金を渡さない）', () => {
    expect(cashHandOverFace({ totalAmount: 48600, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: 'MONTHLY' })).toBeNull();
    expect(cashHandOverFace({ totalAmount: 48600, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: 'TRANSFER' })).toBeNull();
    expect(cashHandOverFace({ totalAmount: 48600, slipType: 'SALE', slipStatus: 'SAVED', paymentMethod: 'CASH' })).toBeNull();
    expect(cashHandOverFace({ totalAmount: 48600, slipType: 'PURCHASE', slipStatus: 'VOID', paymentMethod: 'CASH' })).toBeNull();
  });
});

describe('payBreakdown — 合計欄の下の小字一行（裁定 152〔仮番〕）', () => {
  const base = { slipTotal: 171000, basisTotal: 171000 };
  it('印紙もゴミも引かないなら null（一行を出さない）', () => {
    expect(payBreakdown({ ...base, stampDeductible: false, gomiDeducted: 0, cashPay: 171000 })).toBeNull();
  });
  it('大王の例: ¥171,000・印紙・ゴミ ¥6,000 → 現金交付 ¥164,800', () => {
    expect(payBreakdown({ ...base, stampDeductible: true, gomiDeducted: 6000, cashPay: 164800 }))
      .toEqual({ bundleTotal: null, stamp: STAMP_DUTY_AMOUNT, gomi: 6000, result: { kind: 'cash', amount: 164800 } });
  });
  it('ゴミが上回れば客から頂く額（正の数）', () => {
    expect(payBreakdown({ slipTotal: 30000, basisTotal: 30000, stampDeductible: false, gomiDeducted: 45000, cashPay: -15000 })!.result)
      .toEqual({ kind: 'collect', amount: 15000 });
  });
  it('続き伝票は束の合計を持つ', () => {
    expect(payBreakdown({ slipTotal: 40000, basisTotal: 80000, stampDeductible: true, gomiDeducted: 0, cashPay: 79800 })!.bundleTotal).toBe(80000);
  });
});

describe('handOverBox — お渡しする現金の格（裁定 182〔仮番〕）', () => {
  const bd = payBreakdown({ slipTotal: 103230, basisTotal: 103230, stampDeductible: true, gomiDeducted: 1800, cashPay: 101230 });
  it('現金・差し引きあり: give ¥101,230（plain でない）', () => {
    expect(handOverBox({ cash: true, breakdown: bd, cashPay: 101230, collectInCash: 0 })).toEqual({ kind: 'give', amount: 101230, plain: false });
  });
  it('現金・差し引きなし: give 合計そのまま（plain）', () => {
    expect(handOverBox({ cash: true, breakdown: null, cashPay: 38400, collectInCash: 0 })).toEqual({ kind: 'give', amount: 38400, plain: true });
  });
  it('現金・ゴミが上回る: collect ¥1,800', () => {
    expect(handOverBox({ cash: true, breakdown: bd, cashPay: -1800, collectInCash: 0 })).toEqual({ kind: 'collect', amount: 1800 });
  });
  it('月結: none／月結でもゴミを現金で頂くなら collect', () => {
    expect(handOverBox({ cash: false, breakdown: null, cashPay: 86500, collectInCash: 0 })).toEqual({ kind: 'none' });
    expect(handOverBox({ cash: false, breakdown: null, cashPay: 86500, collectInCash: 3000 })).toEqual({ kind: 'collect', amount: 3000 });
  });
});
