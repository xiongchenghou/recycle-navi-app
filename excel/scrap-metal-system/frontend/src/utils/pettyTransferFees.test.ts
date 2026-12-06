import { describe, expect, it } from 'vitest';
import { placeTransferFees, transferFeeLabelParams, type PettyTransferFee } from './pettyTransferFees';

const fee = (date: string, amount: number, slipNo: number | null = 100201): PettyTransferFee =>
  ({ date, amount, paymentId: 7, slipNo, buyerName: '大和金属' });

describe('placeTransferFees（裁定 275・現金外の注記行の位置）', () => {
  const entries = [{ date: '2026-11-03' }, { date: '2026-11-05' }, { date: '2026-11-05' }, { date: '2026-11-12' }];

  it('同じ日の帳簿行が在れば、その日の最後の行の後ろ', () => {
    const placed = placeTransferFees(entries, [fee('2026-11-05', 660)]);
    expect([...placed.keys()]).toEqual([2]);
  });

  it('間の日はその前の行の後ろ・帳簿より前の日は前月繰越の直後（-1）・帳簿より後は最後の行の後ろ', () => {
    const placed = placeTransferFees(entries, [fee('2026-11-01', 110), fee('2026-11-08', 220), fee('2026-11-30', 330)]);
    expect(placed.get(-1)?.map((f) => f.amount)).toEqual([110]);
    expect(placed.get(2)?.map((f) => f.amount)).toEqual([220]);
    expect(placed.get(3)?.map((f) => f.amount)).toEqual([330]);
  });

  it('帳簿が空でも全部出す（-1）・順は後端のまま', () => {
    const placed = placeTransferFees([], [fee('2026-11-08', 220), fee('2026-11-02', 110)]);
    expect(placed.get(-1)?.map((f) => f.amount)).toEqual([220, 110]);
  });

  it('手数料が無い／旧い後端（項目なし）は何も足さない', () => {
    expect(placeTransferFees(entries, []).size).toBe(0);
    expect(placeTransferFees(entries, undefined).size).toBe(0);
  });
});

describe('transferFeeLabelParams', () => {
  it('買主・伝票番号が無ければ「—」', () => {
    expect(transferFeeLabelParams({ ...fee('2026-11-05', 1, null), buyerName: ' ' })).toEqual({ buyer: '—', slipNo: '—' });
    expect(transferFeeLabelParams(fee('2026-11-05', 1))).toEqual({ buyer: '大和金属', slipNo: '100201' });
  });
});
