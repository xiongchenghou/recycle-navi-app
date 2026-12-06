import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 印刷済みの記録（PATCH /slips/{id}/mark-printed）に載せる外場の付帯（T 実測 10-19 A・V164）。
 * 戻したまま強制印刷したとき、PC が取り込んでいた外場の位置を添える —— 外場はこれより後の直しだけを「伝票に入っていない」と数える。
 */

const patch = vi.fn();
vi.mock('./client', () => ({ default: { patch: (...a: unknown[]) => patch(...a) } }));

const { slipApi } = await import('./slips');

describe('slipApi.markPrinted —— 外場の来場と取り込んだ位置', () => {
  beforeEach(() => { patch.mockReset(); patch.mockResolvedValue({ data: {} }); });

  it('来場と位置があれば両方を送る', async () => {
    await slipApi.markPrinted(5, undefined, 'w-1', { epoch: 2, seq: 17 });
    expect(patch).toHaveBeenCalledWith('/slips/5/mark-printed', null, { params: { fieldWorkId: 'w-1', fieldSeenEpoch: 2, fieldSeenSeq: 17 } });
  });

  it('位置が無い（まだ取り込んでいない）なら来場だけ —— 外場は全部数える', async () => {
    await slipApi.markPrinted(5, undefined, 'w-1', null);
    expect(patch).toHaveBeenCalledWith('/slips/5/mark-printed', null, { params: { fieldWorkId: 'w-1' } });
  });

  it('来場の無い印刷には位置を付けない（ふだんの印刷済みは変えない）', async () => {
    await slipApi.markPrinted(5, 'CASH', undefined, { epoch: 2, seq: 17 });
    expect(patch).toHaveBeenCalledWith('/slips/5/mark-printed', null, { params: { paymentType: 'CASH' } });
  });
});
