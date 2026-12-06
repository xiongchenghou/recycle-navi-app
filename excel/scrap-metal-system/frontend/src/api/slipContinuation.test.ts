import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const getById = vi.fn();
vi.mock('./client', () => ({ default: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('./slips', () => ({ slipApi: { getById: (id: number) => getById(id) } }));

import { loadSlipGroupForEdit } from './slipContinuation';

const slip = (id: number) => ({ id, slipNo: 100000 + id });
const group = (rootSlipId: number, ids: number[]) => ({
  data: { rootSlipId, groupTotal: 0, slips: ids.map((id, k) => ({ id, slipNo: 100000 + id, seq: k + 1, itemCount: 1, totalAmount: 0, status: 'SAVED' })) },
});

describe('取引履歴から編集で開く束（BOARD #34 F5）', () => {
  beforeEach(() => { get.mockReset(); getById.mockReset(); getById.mockImplementation(async (id: number) => ({ data: slip(id) })); });

  it('どの 1 枚を押しても 1 枚目から・続きは紙の順に', async () => {
    get.mockResolvedValue(group(87, [87, 89]));
    const r = await loadSlipGroupForEdit(89);
    expect(r.first.id).toBe(87);
    expect(r.continuation.map(s => s.id)).toEqual([89]);
  });

  it('1 枚目が作廃されている束は押した 1 枚だけ', async () => {
    get.mockResolvedValue(group(87, [89, 90]));
    const r = await loadSlipGroupForEdit(90);
    expect(r.first.id).toBe(90);
    expect(r.continuation).toEqual([]);
  });

  it('束が引けなくても押した 1 枚は開ける', async () => {
    get.mockRejectedValue(new Error('404'));
    const r = await loadSlipGroupForEdit(5);
    expect(r.first.id).toBe(5);
    expect(r.continuation).toEqual([]);
  });
});
