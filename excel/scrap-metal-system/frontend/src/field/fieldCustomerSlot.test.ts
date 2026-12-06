import { describe, expect, it } from 'vitest';
import { customerNameOf } from './fieldCustomerSlot';

// 外場に見せる客の名（任務 3・#1567 の続き）: 名が無ければ null（格は残して「—」）／v2 では差し戻しの間も名を出す
describe('customerNameOf', () => {
  it('名があれば名を出す', () => {
    expect(customerNameOf({ customerLabel: '山田 太郎' })).toBe('山田 太郎');
    expect(customerNameOf({ customerLabel: '株式会社サンプル' })).toBe('株式会社サンプル');
  });

  it('🔴 名が無い（null・無い・空白だけ）なら null', () => {
    expect(customerNameOf({ customerLabel: null })).toBeNull();
    expect(customerNameOf({})).toBeNull();
    expect(customerNameOf({ customerLabel: '   ' })).toBeNull();
  });

  it('来場が無い（空の新規札・車番を打っている間）も null', () => {
    expect(customerNameOf(null)).toBeNull();
    expect(customerNameOf(undefined)).toBeNull();
  });
});
