import { describe, expect, it } from 'vitest';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';
import { enUS } from './locales/en-US';

// 品目選択の底の案内は、右クリックでできること（価格・★・履歴・外す）と揃える（総司令 2026-10-06）。
describe('品目選択の右クリック案内', () => {
  it('三語とも「外す」に当たる語を含む', () => {
    expect(jaJP['ui.productSelector.hint.rightClick']).toBe('価格・★・履歴・外す');
    expect(zhCN['ui.productSelector.hint.rightClick']).toBe('价格、★、历史、去掉');
    expect(enUS['ui.productSelector.hint.rightClick']).toBe('Price, star, history, remove');
  });
});
