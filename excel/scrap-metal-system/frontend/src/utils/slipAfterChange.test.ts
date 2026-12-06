import { describe, it, expect } from 'vitest';
import type { SlipAfterChangePreview } from '../api/slips';
import { methodChoosable, paymentBlock, paymentEffects, typeBlock, typeEffects } from './slipAfterChange';

const yen = (n: number) => `¥${n}`;
const base: SlipAfterChangePreview = {
  slipId: 1, slipNo: 100, version: 3, slipType: 'PURCHASE', paymentMethod: 'MONTHLY', status: 'PRINTED',
  transactionDate: '2026-11-08', totalAmount: 30000, taxAmount: 2727, split: false, printed: true,
  saleConfirmed: false, ledgerDate: null, dayClosed: true, ledgerDayClosed: false, payableStatus: 'UNPAID',
  paymentBlock: null, receivableBlock: null, otherTypeTotal: 33000, otherTypeTax: 3000,
};
const keyOf = (lines: ReturnType<typeof paymentEffects>, area: string) => lines.find(l => l.area === area)?.key;

describe('paymentEffects（裁定 266）', () => {
  it('月結→現金: 伝票の日に出納帳へ・買掛金を取り消す・日結済みなら結算後の変更', () => {
    const e = paymentEffects(base, 'CASH', yen);
    expect(e.map(l => l.area)).toEqual(['ledger', 'payable', 'close', 'paper']);
    expect(keyOf(e, 'ledger')).toBe('afterChange.effect.ledgerAdd');
    expect(e[0].params).toEqual({ date: '2026-11-08', amount: '¥30000' });
    expect(keyOf(e, 'payable')).toBe('afterChange.effect.payableCancel');
    expect(keyOf(e, 'close')).toBe('afterChange.effect.closeClosed');
    expect(keyOf(e, 'paper')).toBe('afterChange.effect.paperKeep');
  });

  it('現金→月結: 出納帳の行が外れ・買掛金を立てる', () => {
    const e = paymentEffects({ ...base, paymentMethod: 'CASH', ledgerDate: '2026-11-08', ledgerDayClosed: false, dayClosed: false, payableStatus: null }, 'MONTHLY', yen);
    expect(keyOf(e, 'ledger')).toBe('afterChange.effect.ledgerRemove');
    expect(keyOf(e, 'payable')).toBe('afterChange.effect.payableCreate');
    expect(keyOf(e, 'close')).toBe('afterChange.effect.closeOpen');
  });

  it('月結→振込: 現金に関わらない（出納帳・日結は動かない、買掛金はそのまま）', () => {
    const e = paymentEffects(base, 'TRANSFER', yen);
    expect(keyOf(e, 'ledger')).toBe('afterChange.effect.unchanged');
    expect(keyOf(e, 'payable')).toBe('afterChange.effect.payableKeep');
    expect(keyOf(e, 'close')).toBe('afterChange.effect.closeNone');
  });

  it('未印刷なら出納帳は印刷のときに入る', () => {
    const e = paymentEffects({ ...base, printed: false, status: 'DRAFT' }, 'CASH', yen);
    expect(keyOf(e, 'ledger')).toBe('afterChange.effect.ledgerWhenPrinted');
    expect(keyOf(e, 'close')).toBe('afterChange.effect.closeNone');
    expect(keyOf(e, 'paper')).toBe('afterChange.effect.paperNotPrinted');
  });

  it('同じ方法なら何も変わらない', () => {
    const e = paymentEffects(base, 'MONTHLY', yen);
    expect(e.slice(0, 3).map(l => l.key)).toEqual(['afterChange.effect.unchanged', 'afterChange.effect.unchanged', 'afterChange.effect.closeNone']);
  });
});

describe('止める理由', () => {
  it('支払: 作廃・販売・本当の支払（後端の文言をそのまま）', () => {
    expect(paymentBlock({ ...base, status: 'VOID' })).toEqual({ kind: 'key', key: 'afterChange.block.void' });
    expect(paymentBlock({ ...base, slipType: 'SALE' })).toEqual({ kind: 'key', key: 'afterChange.block.saleOnlyCash' });
    expect(paymentBlock({ ...base, paymentBlock: '買掛金に支払の記録があります' })).toEqual({ kind: 'text', text: '買掛金に支払の記録があります' });
    expect(paymentBlock(base)).toBeNull();
  });

  it('区分: 分割・請求書・入金で止め、売掛金への出口を付ける', () => {
    expect(typeBlock({ ...base, split: true })?.kind).toBe('key');
    expect(typeBlock({ ...base, slipType: 'SALE', paymentMethod: 'CASH', receivableBlock: 'INVOICED' }))
      .toEqual({ kind: 'key', key: 'afterChange.block.receivableInvoiced', toReceivables: true });
    expect(typeBlock({ ...base, slipType: 'SALE', paymentMethod: 'CASH', receivableBlock: 'PAID' }))
      .toEqual({ kind: 'key', key: 'afterChange.block.receivablePaid', toReceivables: true });
    // 仕入・月結で本当の支払がある → 現金へ揃えられないので止める
    expect(typeBlock({ ...base, paymentBlock: '支払あり' })).toEqual({ kind: 'text', text: '支払あり' });
    // 現金の仕入なら買掛金の文言は関係ない
    expect(typeBlock({ ...base, paymentMethod: 'CASH', paymentBlock: '支払あり' })).toBeNull();
  });

  it('販売伝票は現金だけ選べる', () => {
    expect(methodChoosable({ slipType: 'SALE' }, 'MONTHLY')).toBe(false);
    expect(methodChoosable({ slipType: 'SALE' }, 'CASH')).toBe(true);
    expect(methodChoosable({ slipType: 'PURCHASE' }, 'TRANSFER')).toBe(true);
  });
});

describe('typeEffects', () => {
  it('仕入（月結）→販売: 現金に揃えて買掛金を取り消し、売鉄記録へ', () => {
    const e = typeEffects(base, yen);
    expect(e.map(l => l.key)).toEqual([
      'afterChange.effect.toSaleRecord', 'afterChange.effect.toSaleCash', 'afterChange.effect.closeClosed', 'afterChange.effect.paperKeep',
    ]);
  });
  it('販売→仕入: 伝票の日の出納帳へ入る', () => {
    const e = typeEffects({ ...base, slipType: 'SALE', paymentMethod: 'CASH', dayClosed: false }, yen);
    expect(e[0]).toEqual({ area: 'ledger', key: 'afterChange.effect.ledgerToPurchase', params: { date: '2026-11-08' } });
    expect(e[2].key).toBe('afterChange.effect.closeOpen');
  });
});
