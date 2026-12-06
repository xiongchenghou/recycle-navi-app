import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({ default: { get } }));
vi.mock('./slips', () => ({ slipApi: {} }));
import { ledgerGroupOf } from './slipContinuation';

const slip = (id: number, status: string, totalAmount = 40000) =>
  ({ id, slipNo: 100049 + id, seq: id, itemCount: 7, totalAmount, status });

describe('ledgerGroupOf（取引履歴から束ごと記入する対象）', () => {
  beforeEach(() => get.mockReset());

  it('🔴 1 枚が記入済みの束は、残りの枚だけ・残りの合計（2 回記入しない・渡す額に記入済みを足さない）', async () => {
    get.mockResolvedValue({ data: { rootSlipId: 1, groupTotal: 100000,
      slips: [slip(1, 'LEDGER_CONFIRMED'), slip(2, 'PRINTED', 30000), slip(3, 'PRINTED', 30000)] } });
    expect(await ledgerGroupOf(2)).toEqual({
      group: [{ id: 2, no: 100051 }, { id: 3, no: 100052 }], groupTotal: 60000, stampBasis: 0,
    });
  });

  it('作廃の枚も除く', async () => {
    get.mockResolvedValue({ data: { rootSlipId: 1, groupTotal: 80000,
      slips: [slip(1, 'PRINTED'), slip(2, 'VOID')] } });
    expect(await ledgerGroupOf(1)).toEqual({ group: [{ id: 1, no: 100050 }], groupTotal: 40000, stampBasis: 80000 });
  });

  it('🔴 印紙の判定は束全体の合計・1 枚目がこの記入に入るときだけ（後端 CashSpentService.stampDeduction と同じ）', async () => {
    get.mockResolvedValueOnce({ data: { rootSlipId: 1, groupTotal: 60000,
      slips: [slip(1, 'PRINTED', 20000), slip(2, 'LEDGER_CONFIRMED', 40000)] } });
    expect(await ledgerGroupOf(1)).toEqual({ group: [{ id: 1, no: 100050 }], groupTotal: 20000, stampBasis: 60000 });
    // 1 枚目が作廃（束に居ない）: 残りが何枚でも引かない
    get.mockResolvedValueOnce({ data: { rootSlipId: 1, groupTotal: 60000, slips: [slip(2, 'PRINTED', 60000)] } });
    expect(await ledgerGroupOf(2)).toEqual({ group: [{ id: 2, no: 100051 }], groupTotal: 60000, stampBasis: 0 });
  });

  it('束でない・全部記入済み・引けないときは null（その 1 枚だけ記入）', async () => {
    get.mockResolvedValueOnce({ data: { rootSlipId: 1, groupTotal: 40000, slips: [slip(1, 'PRINTED')] } });
    expect(await ledgerGroupOf(1)).toBeNull();
    get.mockResolvedValueOnce({ data: { rootSlipId: 1, groupTotal: 80000,
      slips: [slip(1, 'LEDGER_CONFIRMED'), slip(2, 'LEDGER_CONFIRMED')] } });
    expect(await ledgerGroupOf(1)).toBeNull();
    get.mockImplementationOnce(() => Promise.reject(new Error('offline')).catch(e => { throw e; }));
    expect(await ledgerGroupOf(1)).toBeNull();
  });
});
