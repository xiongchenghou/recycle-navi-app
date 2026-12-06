import { describe, expect, it } from 'vitest';
import { splitInvoicePaid } from './invoicePaidSplit';

/**
 * 請求書の内訳の入金・手数料（#1648・裁定 275）の端: 手数料が負で届いても（壊れた行・旧い後端の計算違い）、
 * 「入金」を締まった額より多く見せない。既存の試験は負の手数料を通しておらず、0 への切り上げを外しても通っていた
 * （変異検査 2026-11-18）。
 */
describe('splitInvoicePaid の端', () => {
  it('負の手数料は 0 として扱い、入金は締まった額のまま（締まった額を超えない）', () => {
    expect(splitInvoicePaid(40000, -660)).toEqual({ deposit: 40000, fee: 0 });
  });
  it('数でない手数料も 0 として扱う', () => {
    expect(splitInvoicePaid(40000, Number.NaN)).toEqual({ deposit: 40000, fee: 0 });
  });
});
