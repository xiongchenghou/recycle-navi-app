import { describe, expect, it } from 'vitest';
import { countUnpricedItems, isSubmittableItem, isUnpricedItem } from './slipTabState';
import { emptySlipFormItem } from '../types';
import type { SlipFormItem } from '../types';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import { codeOnly } from './testing/sourceGuards';

const row = (o: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), ...o });

/**
 * 🔴 伝票に入る行は「品名・重量・金額がある」行（大王 2026-09-27「有品名、有重量、有金额」）。
 * 単価の無い行（金額 0）は入れない —— ただし黙って落とさない（灰色・合計の横・保存時に言う）。
 * 調整行（運賃・ダスト費の控除＝金額だけの行）は従来どおり入る。
 */
describe('単価未入力の行', () => {
  it('品名・重量あり・単価なし → 伝票に入らない行', () => {
    const it0 = row({ productName: '鉄くず', grossWeight: '100' });
    expect(isUnpricedItem(it0)).toBe(true);
    expect(isSubmittableItem(it0)).toBe(false);
  });

  it('単価 0 と打っても同じ（金額 0）', () => {
    expect(isUnpricedItem(row({ productName: '鉄くず', grossWeight: '100', unitPrice: '0', amount: '0' }))).toBe(true);
  });

  it('単価があれば入る（値引きの負の単価も）', () => {
    expect(isSubmittableItem(row({ productName: '鉄くず', grossWeight: '100', unitPrice: '50' }))).toBe(true);
    expect(isSubmittableItem(row({ productName: '値引', grossWeight: '10', unitPrice: '-5', amount: '-50' }))).toBe(true);
  });

  it('調整行（重量 0・金額だけ）は従来どおり入る', () => {
    const adj = row({ productName: '運賃', amount: '-3000' });
    expect(isUnpricedItem(adj)).toBe(false);
    expect(isSubmittableItem(adj)).toBe(true);
  });

  it('品名だけ・重量だけの行は「単価未入力」と数えない（入力途中）', () => {
    expect(isUnpricedItem(row({ productName: '鉄くず' }))).toBe(false);
    expect(isUnpricedItem(row({ grossWeight: '100' }))).toBe(false);
  });

  it('件数', () => {
    expect(countUnpricedItems([
      row({ productName: '鉄くず', grossWeight: '100' }),
      row({ productName: '銅', grossWeight: '5', unitPrice: '1200' }),
      row({ productName: 'アルミ', grossWeight: '20' }),
      row({}),
    ])).toBe(2);
  });
});

describe('画面への接続（黙って落とさない）', () => {
  const form = codeOnly(slipFormSrc);
  it('開単頁: 合計の横の注記へ件数を渡す・行を灰色にする・保存時に一度言う', () => {
    expect(form).toContain('unpricedCount: countUnpricedItems(tab.items)');
    expect(form).toMatch(/const unpriced = active && isUnpricedItem\(item\);/);
    expect(form).toMatch(/const unpricedOnSave = countUnpricedItems\(currentTab\.items\);\s*if \(unpricedOnSave > 0\) \{\s*toast\.warning\(t\('slip\.note\.unpricedRows'/);
  });

  it('保存して閉じる: 単価未入力の行があるタブは閉じない', () => {
    expect(codeOnly(newSlipSrc)).toMatch(/const unpriced = countUnpricedItems\(tab\.items\);\s*if \(unpriced > 0\) \{[\s\S]{0,200}?allOk = false;\s*continue;/);
  });
});
