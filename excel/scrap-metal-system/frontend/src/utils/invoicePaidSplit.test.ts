import { describe, expect, it } from 'vitest';
import { splitInvoicePaid } from './invoicePaidSplit';

describe('splitInvoicePaid（裁定 275・請求書の内訳の入金と手数料）', () => {
  it('手数料で締めた出荷: 入金 ＝ 締まった額 − 手数料・手数料は別の行', () => {
    expect(splitInvoicePaid(110000, 660)).toEqual({ deposit: 109340, fee: 660 });
  });
  it('手数料なし・旧い後端（feeAmount なし）は今までどおり全額が入金', () => {
    expect(splitInvoicePaid(40000, 0)).toEqual({ deposit: 40000, fee: 0 });
    expect(splitInvoicePaid(40000, undefined)).toEqual({ deposit: 40000, fee: 0 });
  });
  it('未入金は両方 0・壊れた値は締まった額を超えない', () => {
    expect(splitInvoicePaid(0, 0)).toEqual({ deposit: 0, fee: 0 });
    expect(splitInvoicePaid(null, null)).toEqual({ deposit: 0, fee: 0 });
    expect(splitInvoicePaid(500, 900)).toEqual({ deposit: 0, fee: 500 });
  });
});
