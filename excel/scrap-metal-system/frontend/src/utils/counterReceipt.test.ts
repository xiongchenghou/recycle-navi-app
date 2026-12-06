import { describe, expect, it } from 'vitest';
import { counterReceipt } from './counterReceipt';

const STAMP = { stampDuty: '¥200', actualPayment: '¥116,980' };
const GOMI_CASH = { offSlipTotal: '¥1,575', offSlipDetail: 'ゴミ 10.5kg', offSlipPay: '¥115,405' };
const GOMI_IN_CASH = { offSlipTotal: '¥1,575', offSlipDetail: 'ゴミ 10.5kg', offSlipInCash: true as const };

/** iPad 明細の合計区「収据式」（D 草稿 Kcd9tBU3NRDpPAVZWJpvXU 方案 A・大王 10-29） */
describe('counterReceipt — 合計区の行（表示だけ・額は PC が送った字のまま）', () => {
  it('🔴 現金・印紙＋ゴミ: 印紙税 → ゴミ代 → 現金でお渡しする額（PC の額）＋裁定 72 の一文', () => {
    expect(counterReceipt({ total: '¥117,180', slipType: 'PURCHASE', stampLine: STAMP, offSlip: GOMI_CASH, paymentMethod: 'CASH' })).toEqual({
      slots: [{ key: 'stamp', amount: '¥200' }, { key: 'gomi', amount: '¥1,575', minus: true, detail: 'ゴミ 10.5kg' }],
      pay: { key: 'cash', amount: '¥115,405' },
      note: { key: 'both', stamp: '¥200', gomi: '¥1,575', pay: '¥115,405' },
    });
  });

  it('現金・印紙だけ: ゴミの枠は空のまま（行を詰めない・裁定 111）', () => {
    expect(counterReceipt({ total: '¥117,180', slipType: 'PURCHASE', stampLine: STAMP, paymentMethod: 'CASH' })).toEqual({
      slots: [{ key: 'stamp', amount: '¥200' }, null],
      pay: { key: 'cash', amount: '¥116,980' },
      note: { key: 'stamp', stamp: '¥200', pay: '¥116,980' },
    });
  });

  it('現金・ゴミだけ: 印紙の枠は空・一文はゴミ', () => {
    const r = counterReceipt({ total: '¥30,000', slipType: 'PURCHASE', offSlip: { offSlipTotal: '¥950', offSlipPay: '¥29,050' }, paymentMethod: 'CASH' });
    expect(r.slots).toEqual([null, { key: 'gomi', amount: '¥950', minus: true }]);
    expect(r.note).toEqual({ key: 'gomi', gomi: '¥950', pay: '¥29,050' });
  });

  it('🔴 現金・差し引きなし: 渡す額は合計と同じ＝二度書かない（same）・左下の一文も出さない（D 草稿 4shEoneN・大王 10-30）', () => {
    expect(counterReceipt({ total: '¥23,436', slipType: 'PURCHASE', paymentMethod: 'CASH' })).toEqual({
      slots: [null, null], pay: { key: 'cash', amount: '¥23,436', same: true }, note: null,
    });
  });

  it('🔴 振込・ゴミ: 振込額は引かない（合計のまま）・ゴミは「本日 現金でいただきます」で負号なし（10-26 非現金当場收現金）', () => {
    expect(counterReceipt({ total: '¥117,180', slipType: 'PURCHASE', offSlip: GOMI_IN_CASH, paymentMethod: 'TRANSFER' })).toEqual({
      slots: [null, { key: 'gomi', amount: '¥1,575', minus: false, inCash: true }],
      pay: { key: 'transfer', amount: '¥117,180', same: true },
      note: null,
    });
  });

  it('🔴 ゴミが合計より大きい現金: 最後の行は「お客様からいただく額」（PC の額・負号なし）', () => {
    const r = counterReceipt({ total: '¥930', slipType: 'PURCHASE',
      offSlip: { offSlipTotal: '¥1,575', offSlipDetail: 'ゴミ 10.5kg', offSlipCollectNet: '¥645' }, paymentMethod: 'CASH' });
    expect(r.slots).toEqual([null, { key: 'gomi', amount: '¥1,575', minus: true, detail: 'ゴミ 10.5kg' }]);
    expect(r.pay).toEqual({ key: 'collect', amount: '¥645' });
    expect(r.note).toEqual({ key: 'collect', gomi: '¥1,575', pay: '¥645' });
  });

  it.each(['MONTHLY', 'PAY_LATER'] as const)('%s: 渡す額の行を出さない（今日は金が動かない）', (paymentMethod) => {
    expect(counterReceipt({ total: '¥117,180', slipType: 'PURCHASE', paymentMethod })).toEqual({ slots: [null, null], pay: null, note: null });
    const r = counterReceipt({ total: '¥117,180', slipType: 'PURCHASE', offSlip: GOMI_IN_CASH, paymentMethod });
    expect(r.pay).toBeNull();
    expect(r.slots[1]).toEqual({ key: 'gomi', amount: '¥1,575', minus: false, inCash: true });
  });

  it('販売: 合計だけ（差し引き・渡す額の行なし）', () => {
    expect(counterReceipt({ total: '¥126,200', slipType: 'SALE', paymentMethod: 'CASH' })).toEqual({ slots: [null, null], pay: null, note: null });
  });

  it('支払方法が届かない古い便: 差し引きが無ければ合計だけ（現金と決めつけない）', () => {
    expect(counterReceipt({ total: '¥49,999' })).toEqual({ slots: [null, null], pay: null, note: null });
    // 印紙は現金の便にしか付かない —— PC が送っていれば現金
    expect(counterReceipt({ total: '¥126,200', stampLine: { stampDuty: '¥200', actualPayment: '¥126,000' } }).pay)
      .toEqual({ key: 'cash', amount: '¥126,000' });
  });

  it('合計が無い（明細待ち）: 行を作らない', () => {
    expect(counterReceipt({ slipType: 'PURCHASE', stampLine: STAMP, paymentMethod: 'CASH' })).toEqual({ slots: [null, null], pay: null, note: null });
  });
});
