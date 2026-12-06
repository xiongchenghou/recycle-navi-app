import { describe, it, expect } from 'vitest';
import { shouldOfferVerifiedOtherExit } from './counterVerifiedOtherExit';
import { verifiedSwitchNoticeFor } from './counterVerifiedOtherExit';

describe('shouldOfferVerifiedOtherExit — 証明書と別人で止めた赤帯に出口を出すか', () => {
  it('赤帯が出ていて、タブの客が証明書の方でなければ出す', () => {
    expect(shouldOfferVerifiedOtherExit({ hasError: true, customerId: 12 }, { customerId: 34 })).toBe(true);
  });
  it('赤帯が消えた（別の入力・保存し直し）なら出さない', () => {
    expect(shouldOfferVerifiedOtherExit({ hasError: false, customerId: 12 }, { customerId: 34 })).toBe(false);
  });
  it('既に証明書の方へ切り替わっていたら出さない', () => {
    expect(shouldOfferVerifiedOtherExit({ hasError: true, customerId: 34 }, { customerId: 34 })).toBe(false);
  });
  it('この理由で止めていない（出口の記録が無い）なら出さない', () => {
    expect(shouldOfferVerifiedOtherExit({ hasError: true, customerId: 12 }, null)).toBe(false);
    expect(shouldOfferVerifiedOtherExit(undefined, { customerId: 34 })).toBe(false);
  });
});

describe('verifiedSwitchNoticeFor —— ② 証明書の方へ替えた知らせ（大王 2026-09-27）', () => {
  const notice = { customerId: 9, from: '架空 次郎', to: '架空 太郎' };
  it('替えた先がタブの客のあいだだけ出す', () => {
    expect(verifiedSwitchNoticeFor(notice, 9)).toBe(notice);
  });
  it('操作員がさらに選び直した・顧客なし・知らせなしは出さない', () => {
    expect(verifiedSwitchNoticeFor(notice, 10)).toBeNull();
    expect(verifiedSwitchNoticeFor(notice, null)).toBeNull();
    expect(verifiedSwitchNoticeFor(null, 9)).toBeNull();
  });
});
