import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { isSubmittableItem, isUnpricedItem } from './slipTabState';
import { findUnreasonableItems } from './slipItemManual';
import { continuationSegments } from './slipContinuation';
import { itemRowHasInput, padEntryItemRows } from './slipItemRows';

// 明細行の有効判定・調整行の門・予備行の変異検査で生き残った箇所を固める（本番コードは変えない）
const item = (patch: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), ...patch });

describe('isSubmittableItem / isUnpricedItem（伝票に入る行）', () => {
  it('品名つきの金額だけの調整行（重量なし）は伝票に入る', () => {
    expect(isSubmittableItem(item({ productName: '運賃', amount: '-500' }))).toBe(true);
  });

  it('品名の無い行は「単価未入力で落ちる行」に数えない（そもそも行ではない）', () => {
    expect(isUnpricedItem(item({ productName: '', grossWeight: '10', unitPrice: '0', amount: '0' }))).toBe(false);
  });

  it('総重量の無い行は「単価未入力で落ちる行」に数えない', () => {
    expect(isUnpricedItem(item({ productName: '鉄くず', grossWeight: '', unitPrice: '0', amount: '0' }))).toBe(false);
    expect(isUnpricedItem(item({ productName: '鉄くず', grossWeight: '10', unitPrice: '0', amount: '0' }))).toBe(true);
  });
});

describe('findUnreasonableItems（調整行の門）', () => {
  it('空白だけの品名の調整行は「品名を入れて」で止める', () => {
    const out = findUnreasonableItems([item({ productName: '   ', amount: '-500' })], 'PURCHASE');
    expect(out).toHaveLength(1);
    expect(out[0].reason).toContain('品名欄');
  });

  it('品名の無い販売の調整行は品名の指摘 1 件だけ（販売の指摘を重ねない）', () => {
    const out = findUnreasonableItems([item({ productName: '', amount: '-500' })], 'SALE');
    expect(out).toHaveLength(1);
    expect(out[0].reason).toContain('品名欄');
  });
});

describe('continuationSegments', () => {
  it('空の割り方（[]）は使わず 1 枚として返す', () => {
    expect(continuationSegments([], [])).toEqual([{ seq: 1, count: 0, rowIndexes: [] }]);
  });
});

describe('padEntryItemRows / itemRowHasInput（予備の空行）', () => {
  it('最後の行に入力があれば最低行数に達していても空行を 1 つ足す', () => {
    const items = [item({ productName: 'A' }), item({ productName: 'B' }), item({ productName: 'C' })];
    expect(padEntryItemRows(items, 3)).toHaveLength(4);
  });

  it('最後の行が空なら予備を足さない', () => {
    const items = [item({ productName: 'A' }), item({ productName: 'B' }), item({})];
    expect(padEntryItemRows(items, 2)).toHaveLength(3);
  });

  it('空白だけの欄は入力とみなさない', () => {
    expect(itemRowHasInput(item({ productName: '   ' }))).toBe(false);
    expect(itemRowHasInput(item({ productName: 'A' }))).toBe(true);
  });
});
