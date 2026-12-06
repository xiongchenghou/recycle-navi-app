import { beforeEach, describe, expect, it } from 'vitest';
import { fieldPrevOf, forgetPcAccepted, notePcAccepted, pcAcceptedReading, resetPcAccepted } from './fieldPcEdit';

const inputs = { itemId: '7', weight: '150.0', deductionWeight: '0', tareWeight: '0', dustRate: '5.00' };
const mark = { productId: '7', productName: '鉄くず', gross: '100', deduction: '0', tare: '0', dustRate: '5' };
const nameOf = (id: string) => (id === '7' ? '鉄くず' : null);

describe('外場が受け付けた PC の直し（notePcAccepted / fieldPrevOf）', () => {
  beforeEach(() => resetPcAccepted());

  it('記録は行の形（末尾の 0 を落とす）で持ち、忘れたら消える', () => {
    notePcAccepted('w1', 'r1', 1, 4, inputs);
    expect(pcAcceptedReading('w1', 'r1')).toEqual({ epoch: 1, lineVersion: 4, value: { productId: '7', gross: '150', deduction: '0', tare: '0', dustRate: '5' } });
    forgetPcAccepted('w1', 'r1');
    expect(pcAcceptedReading('w1', 'r1')).toBeUndefined();
  });

  it('🔴 送った品目が PC の行と違えば品目は記録しない・品名は受け付けた品目から引き直す・皮重は既読で埋める（変異 E10/E16/E18）', () => {
    notePcAccepted('w1', 'r1', 1, 4, { ...inputs, itemId: '8' }, inputs);
    expect(pcAcceptedReading('w1', 'r1')!.value.productId).toBeUndefined();
    resetPcAccepted();
    const names = (id: string) => ({ '7': '鉄くず', '9': '銅' } as Record<string, string>)[id] ?? null;
    const acc = { epoch: 1, lineVersion: 4, value: { productId: '9', gross: '150', deduction: '0' } };
    const got = fieldPrevOf({ ...mark, tare: '12' }, acc, { epoch: 1, lineVersion: 4 }, names);
    expect(got.acc).toBe('used');
    expect(got.prev).toMatchObject({ productId: '9', productName: '銅', tare: '12', dustRate: '5' });
  });

  it('記録が無ければ既読の値（今まで通り）', () => {
    expect(fieldPrevOf(mark, undefined, { epoch: 1, lineVersion: 9 }, nameOf)).toEqual({ prev: mark, acc: 'none' });
  });

  it('snapshot の行が受け付けた版以降なら、受け付けた値を前回値にする（品名は引き直す）', () => {
    notePcAccepted('w1', 'r1', 1, 4, inputs);
    for (const v of [4, 6]) {
      expect(fieldPrevOf(mark, pcAcceptedReading('w1', 'r1'), { epoch: 1, lineVersion: v }, nameOf))
        .toEqual({ prev: { productId: '7', productName: '鉄くず', gross: '150', deduction: '0', tare: '0', dustRate: '5' }, acc: 'used' });
    }
  });

  it('🔴 snapshot が PC の直しより古い版なら、この周は取り込まない（古い外場の値で PC の直しを戻さない）', () => {
    notePcAccepted('w1', 'r1', 1, 4, inputs);
    expect(fieldPrevOf(mark, pcAcceptedReading('w1', 'r1'), { epoch: 1, lineVersion: 3 }, nameOf).acc).toBe('wait');
  });

  it('作業の世代が違う・行が無いなら記録を捨てて既読の値', () => {
    notePcAccepted('w1', 'r1', 1, 4, inputs);
    expect(fieldPrevOf(mark, pcAcceptedReading('w1', 'r1'), { epoch: 2, lineVersion: 9 }, nameOf)).toEqual({ prev: mark, acc: 'drop' });
    expect(fieldPrevOf(mark, pcAcceptedReading('w1', 'r1'), { epoch: 1, lineVersion: undefined }, nameOf)).toEqual({ prev: mark, acc: 'drop' });
  });
  it('🔴 送り直しで外場の格を重ねた（PC の行と違う格）は記録せず、前回値はその格だけ既読のまま（Codex #1569 P1）', () => {
    resetPcAccepted();
    // PC の行: 総重量 140・重量引 0／送った値: 140・5（外場の重量引 5 を重ねた）
    notePcAccepted('W', 'r1', 1, 9, { itemId: '7', weight: '140', deductionWeight: '5', tareWeight: '0', dustRate: '0' },
      { itemId: '7', weight: '140', deductionWeight: '0', tareWeight: '0', dustRate: '0' });
    const acc = pcAcceptedReading('W', 'r1');
    expect(acc?.value).toEqual({ productId: '7', gross: '140', tare: '0', dustRate: '0' });
    const markPrev = { productId: '7', productName: '鉄', gross: '100', deduction: '0', tare: '0', dustRate: '0' };
    const r = fieldPrevOf(markPrev, acc, { epoch: 1, lineVersion: 9 }, () => '鉄');
    expect(r.acc).toBe('used');
    expect(r.prev).toMatchObject({ gross: '140', deduction: '0' });   // 重量引は既読の 0 → 外場の 5 が「外場の直し」として入る
  });

  it('🔴 総重量・皮重・ダスト率も同じ: PC の行と違う格（送り直しで外場の値を重ねた格）は記録しない・同じ値の別の書き方は記録する', () => {
    resetPcAccepted();
    // 送った値: 総重量 150・皮重 8・率 4（外場の値を重ねた）／PC の行: 140・5・3
    notePcAccepted('W', 'r1', 1, 9, { itemId: '7', weight: '150', deductionWeight: '0', tareWeight: '8', dustRate: '4' },
      { itemId: '7', weight: '140', deductionWeight: '0.0', tareWeight: '5', dustRate: '3' });
    expect(pcAcceptedReading('W', 'r1')?.value).toEqual({ productId: '7', deduction: '0' });
    // 陽性対照: 行と同じ値（書き方だけ違う）なら記録する
    notePcAccepted('W', 'r2', 1, 9, { itemId: '7', weight: '140', deductionWeight: '0', tareWeight: '5', dustRate: '3' },
      { itemId: '7', weight: '140.0', deductionWeight: '0', tareWeight: '5.0', dustRate: '3.00' });
    expect(pcAcceptedReading('W', 'r2')?.value).toEqual({ productId: '7', gross: '140', deduction: '0', tare: '5', dustRate: '3' });
  });

  it('記録に無い格を埋める既読も無いなら記録を捨てて今まで通り', () => {
    resetPcAccepted();
    notePcAccepted('W', 'r1', 1, 9, { itemId: '7', weight: '140', deductionWeight: '5', tareWeight: '0', dustRate: '0' },
      { itemId: '7', weight: '140', deductionWeight: '0', tareWeight: '0', dustRate: '0' });
    expect(fieldPrevOf(undefined, pcAcceptedReading('W', 'r1'), { epoch: 1, lineVersion: 9 }, () => '鉄')).toEqual({ prev: undefined, acc: 'drop' });
  });
});
