import { describe, expect, it } from 'vitest';
import entryCompactCss from './entry-compact.css?raw';

/**
 * 2026-10-07: 左下の知らせ（sonner・幅 356 + 余白 16）が開単頁の「合計金額」を覆った（大王の画面）。
 * 金額帯（checkout の 2 列目）は知らせの右から始める。左の列（顧客名）の下限＝372px がその守り。
 * 知らせの置き場所を動かす便（toastPlacement.ts）は、この数と一緒に見直すこと。
 */
describe('開単頁の金額帯は左下の知らせの右から始まる', () => {
  it('🔴 広い幅の checkout は左の列に 372px の下限を持つ（狭い幅へは溢れさせない）', () => {
    const block = entryCompactCss.match(
      /@container entry-settlement \(min-width: (\d+)px\) \{\s*\.entry-form--compact \.entry-form__checkout \{\s*grid-template-columns: minmax\((\d+)px,/,
    );
    expect(block, '広い幅の checkout 列定義が無い').not.toBeNull();
    expect(Number(block![2])).toBe(372);
    // 左 372 + 中 300 + 右 600（釦群が 1 行で入る最小幅・実測）+ 列間 24 + 余白 24 が入る幅でだけ適用する。
    // 右の列を 600 未満にすると釦群が 2 行に折れて底栏が 81px → 126px に伸びる（1440 幅で実測）
    expect(Number(block![1])).toBeGreaterThanOrEqual(372 + 300 + 600 + 24 + 24);
    expect(entryCompactCss).toMatch(/minmax\(372px, \.7fr\) minmax\(300px, 1\.7fr\) minmax\(600px, 2fr\)/);
  });
});
