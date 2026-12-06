import { describe, expect, it } from 'vitest';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';
import { enUS } from './locales/en-US';
import { displayEntryPaymentMethod } from '../utils/entryPayment';

// 開単頁の販売は支払方法を「振込」と出す（displayEntryPaymentMethod）。DB の CASH は固定の占位で画面に出さない。
// 説明だけ「現金扱いのみ」のまま残り、選ばれている「振込」と矛盾していた（大王 2026-11-25 問答卡「改成按转账」）。
describe('販売の支払方法の説明は、画面に出す「振込」と同じことを言う', () => {
  it('画面は振込を選んだ形で出す', () => {
    expect(displayEntryPaymentMethod('SALE', 'CASH')).toBe('TRANSFER');
  });
  it.each([
    ['ja', jaJP, /振込/, /現金/],
    ['zh', zhCN, /转账/, /现金/],
    ['en', enUS, /transfer/i, /cash/i],
  ] as const)('%s: 2 つの説明とも振込と言い、現金と言わない', (_lang, m, transfer, cash) => {
    for (const text of [m['slip.footer.salePaymentTooltip'], m['slip.footer.salePaymentLocked']]) {
      expect(text).toMatch(transfer);
      expect(text).not.toMatch(cash);
    }
  });
});
