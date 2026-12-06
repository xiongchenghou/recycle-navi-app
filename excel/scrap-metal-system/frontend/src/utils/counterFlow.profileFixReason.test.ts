import { describe, expect, it } from 'vitest';
import { counterProfileFixReasonKey } from './counterFlow';

/** 個人の確認頁 版4（D 草稿 2026-10-18）: 直す欄が電話だけなら主釦の上は「お電話番号を入れると進めます」 */
describe('counterProfileFixReasonKey', () => {
  it('電話だけ → 電話の一言', () => {
    expect(counterProfileFixReasonKey(['phone'])).toBe('counterTablet.profile.phoneToGo');
  });
  it('電話以外・複数 → 赤い枠 N か所（従来）', () => {
    expect(counterProfileFixReasonKey(['address'])).toBe('counterTablet.profile.fixCount');
    expect(counterProfileFixReasonKey(['name', 'phone'])).toBe('counterTablet.profile.fixCount');
    expect(counterProfileFixReasonKey(['phone', 'address'])).toBe('counterTablet.profile.fixCount');
    expect(counterProfileFixReasonKey([])).toBe('counterTablet.profile.fixCount');
  });
});
