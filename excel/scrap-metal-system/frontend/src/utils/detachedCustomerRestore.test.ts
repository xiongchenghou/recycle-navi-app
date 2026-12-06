import { describe, expect, it } from 'vitest';
import { restoreNameKey, shouldRestoreDetachedCustomer, type DetachedCustomer } from './detachedCustomerRestore';

const D: DetachedCustomer = { customerId: 9, customerName: '垂谷 太一', plateNo: '5608', resetAt: undefined };
const live = (extra: Partial<{ customerId: number; plateNo: string; counterResetAt: number }> = {}) => ({ plateNo: '5608', ...extra });

describe('restoreNameKey — 見た目が同じ名前は同じ鍵', () => {
  it('空白の有無・全角空白・漢数字の一と長音／ダッシュ類', () => {
    const k = restoreNameKey('垂谷 太一');
    for (const v of ['垂谷太一', '垂谷　太一', ' 垂谷 太一 ', '垂谷 太ー', '垂谷 太―', '垂谷 太—', '垂谷 太－', '垂谷 太ｰ']) {
      expect(restoreNameKey(v)).toBe(k);
    }
  });
  it('旧字体は新字体（髙→高）', () => {
    expect(restoreNameKey('髙橋 一郎')).toBe(restoreNameKey('高橋 一郎'));
  });
  it('違う名前は違う鍵（姓だけ・一字違い）', () => {
    expect(restoreNameKey('垂谷')).not.toBe(restoreNameKey('垂谷 太一'));
    expect(restoreNameKey('垂谷 太二')).not.toBe(restoreNameKey('垂谷 太一'));
  });
});

describe('shouldRestoreDetachedCustomer — 直前の客へだけ戻す', () => {
  it('🔴 空白を打って消した（名前が元に戻った）→ 戻す', () => {
    expect(shouldRestoreDetachedCustomer(D, live(), '垂谷 太一')).toBe(true);
    expect(shouldRestoreDetachedCustomer(D, live(), '垂谷太一')).toBe(true);
  });
  it('打ちかけ（姓だけ）・別の名前では戻さない', () => {
    expect(shouldRestoreDetachedCustomer(D, live(), '垂谷 太')).toBe(false);
    expect(shouldRestoreDetachedCustomer(D, live(), '別人 花子')).toBe(false);
    expect(shouldRestoreDetachedCustomer(D, live(), '')).toBe(false);
  });
  it('車号が変わった・クリアした・もう客が付いている・記録が無い → 戻さない', () => {
    expect(shouldRestoreDetachedCustomer(D, live({ plateNo: '5609' }), '垂谷 太一')).toBe(false);
    expect(shouldRestoreDetachedCustomer(D, live({ counterResetAt: 123 }), '垂谷 太一')).toBe(false);
    expect(shouldRestoreDetachedCustomer(D, live({ customerId: 1 }), '垂谷 太一')).toBe(false);
    expect(shouldRestoreDetachedCustomer(null, live(), '垂谷 太一')).toBe(false);
  });
});
