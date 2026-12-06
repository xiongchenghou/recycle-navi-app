import { describe, expect, it } from 'vitest';
import type { SlipFormItem } from '../types';
import { isRowActive } from './slipRowActive';

const blank = (): SlipFormItem => ({ productName: '', grossWeight: '', emptyWeight: '', dustRate: '', weightDeduction: '', unitPrice: '' } as unknown as SlipFormItem);
const filled = (name: string): SlipFormItem => ({ ...blank(), productName: name, grossWeight: '3', unitPrice: '270' } as SlipFormItem);
const actives = (items: SlipFormItem[]) => items.map((_, i) => isRowActive(i, items));

describe('isRowActive（中身のある最後の行 + 1 まで入力できる）', () => {
  it('空の伝票は 1 行目だけ', () => {
    expect(actives([blank(), blank(), blank()])).toEqual([true, false, false]);
  });

  it('2 行入れたら 3 行目まで', () => {
    expect(actives([filled('A'), filled('B'), blank(), blank()])).toEqual([true, true, true, false]);
  });

  it('大王 11-08: 1 行目を消しても中身の残る 2 行目は入力できる', () => {
    expect(actives([blank(), filled('アルミガラA'), blank(), blank()])).toEqual([true, true, true, false]);
  });

  it('途中を 2 行消しても、間の空き行と下の行はどれも入力できる', () => {
    expect(actives([filled('A'), blank(), blank(), filled('D'), blank(), blank()]))
      .toEqual([true, true, true, true, true, false]);
  });

  it('重量引だけの行も中身として数える', () => {
    expect(actives([{ ...blank(), weightDeduction: '10' } as SlipFormItem, blank(), blank()])).toEqual([true, true, false]);
  });

  // #1457 A 意見（W4/W5）: rowHasEntry の 6 欄を 1 欄ずつ単独で数える
  it.each([
    ['ダスト率', { dustRate: '5' }],
    ['単価', { unitPrice: '270' }],
    ['皮重', { emptyWeight: '1200' }],
    ['総重量', { grossWeight: '3' }],
    ['品名', { productName: 'A' }],
  ] as const)('%sだけの行も中身として数える（下の行が灰にならない）', (_label, part) => {
    expect(actives([{ ...blank(), ...part } as SlipFormItem, blank(), blank()])).toEqual([true, true, false]);
    // 途中の行に 1 欄だけ残っていても、その上の空き行と次の行は入力できる
    expect(actives([blank(), blank(), { ...blank(), ...part } as SlipFormItem, blank(), blank()]))
      .toEqual([true, true, true, true, false]);
  });
});
