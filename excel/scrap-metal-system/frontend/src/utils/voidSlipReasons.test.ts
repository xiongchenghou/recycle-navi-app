import { describe, expect, it } from 'vitest';
import { buildVoidReason, isVoidReasonComplete } from './voidSlipReasons';

describe('作廃理由', () => {
  it('何も選んでいなければ不可・理由は作れない', () => {
    expect(isVoidReasonComplete(null, 'xx')).toBe(false);
    expect(buildVoidReason(null, 'xx')).toBeNull();
  });
  it('「その他」は詳しい文言が必須（空白だけも不可）。文言がそのまま記録される', () => {
    expect(isVoidReasonComplete('other', '  ')).toBe(false);
    expect(buildVoidReason('other', '  ')).toBeNull();
    expect(buildVoidReason('other', ' 客の都合 ')).toBe('客の都合');
  });
  it('定型の理由は日本語固定で記録し、補足があれば「：」で足す', () => {
    expect(buildVoidReason('duplicate', '')).toBe('重複して入力した');
    expect(buildVoidReason('test', '塚田さんの練習')).toBe('テストで作った：塚田さんの練習');
  });
});
