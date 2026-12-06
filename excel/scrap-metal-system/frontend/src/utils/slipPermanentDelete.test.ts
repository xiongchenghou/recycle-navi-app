import { describe, expect, it } from 'vitest';
import { canPermanentDelete, printedSlipNosAmong } from './slipPermanentDelete';

describe('canPermanentDelete', () => {
  it('作廃済みで印刷していない伝票だけ消せる', () => {
    expect(canPermanentDelete({ status: 'VOID', everPrinted: false })).toBe(true);
    expect(canPermanentDelete({ status: 'VOID' })).toBe(true);
  });
  it('印刷した作廃伝票は消せない', () => {
    expect(canPermanentDelete({ status: 'VOID', everPrinted: true })).toBe(false);
  });
  it('作廃していない伝票は消せない', () => {
    expect(canPermanentDelete({ status: 'SAVED', everPrinted: false })).toBe(false);
  });
});

describe('printedSlipNosAmong', () => {
  it('印刷した伝票の番号だけを昇順で返す', () => {
    expect(printedSlipNosAmong([
      { slipNo: 30, everPrinted: true },
      { slipNo: 20, everPrinted: false },
      { slipNo: 10, everPrinted: true },
      { slipNo: 40 },
    ])).toEqual([10, 30]);
  });
  it('全部印刷していなければ空', () => {
    expect(printedSlipNosAmong([{ slipNo: 1, everPrinted: false }])).toEqual([]);
  });
});
