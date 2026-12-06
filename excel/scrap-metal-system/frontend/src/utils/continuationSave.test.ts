import { describe, expect, it, vi } from 'vitest';
import { emptySlipFormItem, type ContinuationSlipRef, type CreateSlipRequest, type Slip, type SlipFormItem } from '../types';
import { ContinuationContextChangedError, ContinuationPrintedError, saveContinuationSlips, type ContinuationSaveDeps } from './continuationSave';

const row = (n: string, itemId?: number): SlipFormItem => ({ ...emptySlipFormItem(), productName: n, grossWeight: '1', itemId });
const toItem = (it: SlipFormItem, own: ReadonlySet<number>) => ({
  ...(it.itemId && own.has(it.itemId) ? { itemId: it.itemId } : {}),
  productName: it.productName, grossWeight: 1, emptyWeight: 0, dustRate: 0, weightDeduction: 0, unitPrice: 0,
});
const slipRes = (id: number, req: CreateSlipRequest): Slip => ({
  id, slipNo: 100000 + id, status: 'SAVED', version: 0, totalAmount: 1000, taxAmount: 90,
  items: req.items.map((it, i) => ({ id: id * 10 + i, productName: it.productName })),
} as unknown as Slip);
const ref = (seq: number, slipId: number, status = 'SAVED', itemIds: number[] = []): ContinuationSlipRef => ({
  seq, slipId, slipNo: 100000 + slipId, status, itemIds, version: 3, totalAmount: 1, taxAmount: 0, deductionAmount: 0,
});
function deps() {
  const d = {
    create: vi.fn(async (req: CreateSlipRequest) => slipRes(50, req)),
    update: vi.fn(async (id: number, req: CreateSlipRequest) => slipRes(id, req)),
    voidSlips: vi.fn(async () => {}),
    onSaved: vi.fn(),
  };
  return d as typeof d & ContinuationSaveDeps;
}
const items = [row('a'), row('b'), row('c'), row('d')];
const seg = (seq: number, rowIndexes: number[]) => ({ seq, count: rowIndexes.length, rowIndexes });
const input = (over: Partial<Parameters<typeof saveContinuationSlips>[0]> = {}) => ({
  items, segments: [seg(1, [0, 1]), seg(2, [2, 3])], existing: [] as ContinuationSlipRef[],
  base: { customerName: '架空', plateNo: '8888', slipType: 'PURCHASE' } as Omit<CreateSlipRequest, 'items'>,
  firstSlipId: 7, toRequestItem: toItem, requestKey: (s: number) => `k-${s}`, ...over,
});

describe('続き伝票の 2 枚目以降を保存する', () => {
  it('2枚目の応答中に接客が変わったら回写・3枚目・不要枚作廃を止める', async () => {
    const d = deps(); let current = true;
    let resolve!: (value: Slip) => void;
    const delayed = new Promise<Slip>(r => { resolve = r; });
    d.create.mockReturnValueOnce(delayed); d.isCurrent = () => current;
    const request = input({ segments: [seg(1, [0]), seg(2, [1]), seg(3, [2, 3])], existing: [ref(4, 80)] });
    const run = saveContinuationSlips(request, d);
    const rejected = expect(run).rejects.toBeInstanceOf(ContinuationContextChangedError);
    expect(d.create).toHaveBeenCalledTimes(1); current = false;
    resolve(slipRes(50, d.create.mock.calls[0][0]));
    await rejected;
    expect(d.onSaved).not.toHaveBeenCalled(); expect(d.create).toHaveBeenCalledTimes(1);
    expect(d.voidSlips).not.toHaveBeenCalled();
  });
  it('作廃要求の後の接客切替も成功扱いで返さない', async () => {
    const d = deps(); let current = true;
    d.isCurrent = () => current;
    d.voidSlips.mockImplementationOnce(async () => { current = false; });
    await expect(saveContinuationSlips(input({ segments: [seg(1, [0, 1, 2, 3])], existing: [ref(2, 60)] }), d))
      .rejects.toBeInstanceOf(ContinuationContextChangedError);
    expect(d.voidSlips).toHaveBeenCalledExactlyOnceWith([60]);
  });
  it('無ければ 1 枚目を指して作る（冪等キー付き）・その 1 枚の行だけを送る', async () => {
    const d = deps();
    const { saved } = await saveContinuationSlips(input(), d);
    expect(d.create).toHaveBeenCalledTimes(1);
    const req = d.create.mock.calls[0][0];
    expect(req.continuationOfSlipId).toBe(7);
    expect(req.clientRequestKey).toBe('k-2');
    expect(req.items.map(i => i.productName)).toEqual(['c', 'd']);
    expect(saved[0]).toMatchObject({ seq: 2, slipId: 50, itemIds: [500, 501], totalAmount: 1000 });
    expect(d.onSaved.mock.calls[0][1].rowIndexes).toEqual([2, 3]);
  });

  it('在れば更新（版数付き・続きの印は送らない）', async () => {
    const d = deps();
    await saveContinuationSlips(input({ existing: [ref(2, 60)] }), d);
    expect(d.create).not.toHaveBeenCalled();
    expect(d.update.mock.calls[0][0]).toBe(60);
    expect(d.update.mock.calls[0][1].version).toBe(3);
    expect(d.update.mock.calls[0][1].continuationOfSlipId).toBeUndefined();
  });

  it('🔴 前の 1 枚から移ってきた行の明細 id は送らない（その 1 枚の id だけ）', async () => {
    const d = deps();
    const moved = [row('a'), row('b'), row('c', 11), row('d', 61)];
    await saveContinuationSlips(input({ items: moved, existing: [ref(2, 60, 'SAVED', [61])] }), d);
    const sent = d.update.mock.calls[0][1].items;
    expect(sent[0].itemId).toBeUndefined();   // 1 枚目の明細 11
    expect(sent[1].itemId).toBe(61);
  });

  it('行が減って要らなくなった枚は作廃する', async () => {
    const d = deps();
    const r = await saveContinuationSlips(input({ segments: [seg(1, [0, 1, 2, 3])], existing: [ref(2, 60)] }), d);
    expect(d.voidSlips).toHaveBeenCalledWith([60]);
    expect(r.saved).toEqual([]);
  });

  it('🔴 印刷済みの枚は作廃しない —— 何も保存する前に止める', async () => {
    const d = deps();
    const run = saveContinuationSlips(input({
      segments: [seg(1, [0, 1]), seg(2, [2, 3])], existing: [ref(2, 60), ref(3, 70, 'PRINTED')],
    }), d);
    await expect(run).rejects.toBeInstanceOf(ContinuationPrintedError);
    expect(d.update).not.toHaveBeenCalled();
    expect(d.voidSlips).not.toHaveBeenCalled();
  });
});
