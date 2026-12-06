import { describe, expect, it, vi } from 'vitest';
import { emptySlipFormItem, type ContinuationSlipRef, type CreateSlipRequest, type Slip, type SlipFormItem } from '../types';
import { saveContinuationSlips, type ContinuationSaveDeps } from './continuationSave';
import { continuationSegments } from './slipContinuation';
import { addSplitPart, moveWholeRow, newSplitPlan, setSplitMove, splitLayout, type TabSplit } from './slipSplit';

// 「保存 → 分け方を変える → もう一度保存」を、画面と同じ部品（splitLayout → continuationSegments → saveContinuationSlips）で通す
const row = (o: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', unitPrice: '10', ...o });
const toItem = (it: SlipFormItem, own: ReadonlySet<number>) => ({
  ...(it.itemId && own.has(it.itemId) ? { itemId: it.itemId } : {}),
  productName: it.productName, grossWeight: parseFloat(it.grossWeight) || 0, emptyWeight: 0, dustRate: 0, weightDeduction: 0, unitPrice: 10,
});
let nextId = 50;
const slipRes = (id: number, req: CreateSlipRequest): Slip => ({
  id, slipNo: 100000 + id, status: 'SAVED', version: 1, totalAmount: 0, taxAmount: 0,
  items: req.items.map((it, i) => ({ id: id * 10 + i, productName: it.productName })),
} as unknown as Slip);
function deps() {
  const d = {
    create: vi.fn(async (req: CreateSlipRequest) => slipRes(nextId++, req)),
    update: vi.fn(async (id: number, req: CreateSlipRequest) => slipRes(id, req)),
    voidSlips: vi.fn(async (_ids: number[]) => {}),
    onSaved: vi.fn(),
  };
  return d as typeof d & ContinuationSaveDeps;
}
const save = (split: TabSplit, existing: ContinuationSlipRef[], d: ReturnType<typeof deps>) => {
  const { items, sizes } = splitLayout(split);
  return saveContinuationSlips({
    items, segments: continuationSegments(items, sizes), existing,
    base: { customerName: '架空', plateNo: '8888', slipType: 'PURCHASE' } as Omit<CreateSlipRequest, 'items'>,
    firstSlipId: 7, toRequestItem: toItem, requestKey: s => `k-${s}`,
  }, d);
};

describe('拆単: 保存 → 分け方を変える → もう一度保存', () => {
  it('🔴 2 回目は既存の 2 枚目を更新し、要らなくなった 3 枚目は作廃し、別の伝票の明細 id を送らない', async () => {
    const base = [row({ grossWeight: '1000' }), row({ productName: '銅', grossWeight: '50' })];
    const plan1 = moveWholeRow(setSplitMove(base, addSplitPart(newSplitPlan(base)), 0, 1, 300), 1, 2);
    const d1 = deps();
    const first = await save({ base, plan: plan1 }, [], d1);
    expect(d1.create).toHaveBeenCalledTimes(2);
    expect(first.saved.map(r => r.seq)).toEqual([2, 3]);
    expect(d1.create.mock.calls[0][0].items.map(i => [i.productName, i.grossWeight])).toEqual([['鉄', 300]]);

    // 銅を 1 枚目へ戻し、鉄の移し量を変える → 2 枚になる
    const plan2 = setSplitMove(base, moveWholeRow(plan1, 1, 0), 0, 1, 400);
    const d2 = deps();
    const second = await save({ base, plan: plan2 }, first.saved, d2);
    expect(d2.create).not.toHaveBeenCalled();
    expect(d2.update).toHaveBeenCalledTimes(1);
    const [id, req] = d2.update.mock.calls[0];
    expect(id).toBe(first.saved[0].slipId);
    expect(req.items.map(i => [i.productName, i.grossWeight])).toEqual([['鉄', 400]]);
    // 移した行は新しい行（id なし）—— 前回の 2 枚目の id を別の行へ付け回さない
    expect(req.items.every(i => !('itemId' in i))).toBe(true);
    expect(d2.voidSlips).toHaveBeenCalledWith([first.saved[1].slipId]);
    expect(second.saved.map(r => r.seq)).toEqual([2]);
  });
});
