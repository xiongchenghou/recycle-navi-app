import { describe, it, expect } from 'vitest';
import { counterAttachTarget, counterIdentityMismatchVerifiedId, isCounterIdentityMismatch } from './counterAttach';

describe('counterAttachTarget —— 収下と保存はどちらが先でもよい', () => {
  it('🔴 保存が先・収下が後でも結び付けられる（本番で写しが消えた形）', () => {
    // 保存した時点では収下していない → まだ結べない
    expect(counterAttachTarget(null, 60897)).toBeNull();
    // 後から収下した瞬間、同じ伝票で結べるようになる
    expect(counterAttachTarget('s-1', 60897)).toEqual({ sessionId: 's-1', slipId: 60897 });
  });

  it('収下が先・保存が後（従来の順）も同じように結べる', () => {
    expect(counterAttachTarget('s-1', null)).toBeNull();
    expect(counterAttachTarget('s-1', 60897)).toEqual({ sessionId: 's-1', slipId: 60897 });
  });

  it('どちらも無ければ結ばない（証明書を読ませない普通の受付）', () => {
    expect(counterAttachTarget(null, null)).toBeNull();
    expect(counterAttachTarget(undefined, undefined)).toBeNull();
  });

  it('空文字の受付 id は「収下していない」と同じ', () => {
    expect(counterAttachTarget('', 60897)).toBeNull();
  });

  it('伝票 id が壊れていたら結ばない（0・負数・NaN）', () => {
    expect(counterAttachTarget('s-1', 0)).toBeNull();
    expect(counterAttachTarget('s-1', -3)).toBeNull();
    expect(counterAttachTarget('s-1', Number.NaN)).toBeNull();
  });

  it('陽性対照: 正常な組み合わせは必ず通る', () => {
    expect(counterAttachTarget('abc-123', 1)).toEqual({ sessionId: 'abc-123', slipId: 1 });
  });
});

/* 🔴 1.3 独審 HOLD（0feb）: 証件で確かめた人と伝票の顧客が違うと、後端は結び付けを断る。
   断られたときに既定の「預かりから手で登録できます」を出すと、操作員は A の写しを
   B へ手で付けに行く —— 後端が止めた事故を画面が手でやらせることになる。 */
describe('isCounterIdentityMismatch —— 結び付けを断った理由が「別人」か', () => {
  it('reads the coded refusal from the backend', () => {
    expect(isCounterIdentityMismatch({ response: { status: 409, data: {
      code: 'COUNTER_IDENTITY_MISMATCH', message: '証明書の方と伝票の顧客が違います',
      verifiedCustomerId: 42, slipCustomerId: 77 } } })).toBe(true);
  });

  it.each([
    ['another coded 409', { response: { status: 409, data: { code: 'CUSTOMER_IDENTITY_CONFLICT' } } }],
    ['a 409 without a code', { response: { status: 409, data: { message: '受付の状態が変わりました' } } }],
    ['the same code on another status', { response: { status: 404, data: { code: 'COUNTER_IDENTITY_MISMATCH' } } }],
    ['a network failure', new Error('Network Error')],
    ['nothing', null],
  ])('ignores %s', (_, err) => {
    expect(isCounterIdentityMismatch(err)).toBe(false);
  });
});

/* 2026-09-25 E2E ①: 申告の書き戻しが同じ理由で断られたら、保存の HOLD と同じ文面で「その方」を名乗る。
   🔴 車牌の書き戻しは「他人と車牌が重なる」でも 409 を返すので、code を見ずに 409 だけで拾うと
   車牌の重なりまで「証件の人と違う」と言ってしまう。 */
describe('counterIdentityMismatchVerifiedId —— 断りから「証明書で確かめた人」を読む', () => {
  it('reads the verified customer from the coded refusal', () => {
    expect(counterIdentityMismatchVerifiedId({ response: { status: 409, data: {
      code: 'COUNTER_IDENTITY_MISMATCH', verifiedCustomerId: 42, slipCustomerId: 77 } } })).toBe(42);
  });

  it.each([
    ['the plate clash (another 409 of the same endpoint)', { response: { status: 409, data: {
      message: 'ナンバーが他の顧客と重なります', verifiedCustomerId: 42 } } }],
    ['another coded 409', { response: { status: 409, data: { code: 'CUSTOMER_IDENTITY_CONFLICT', verifiedCustomerId: 42 } } }],
    ['the code without a readable id', { response: { status: 409, data: { code: 'COUNTER_IDENTITY_MISMATCH' } } }],
    ['the code with a broken id', { response: { status: 409, data: { code: 'COUNTER_IDENTITY_MISMATCH', verifiedCustomerId: '42' } } }],
    ['a network failure', new Error('Network Error')],
    ['nothing', null],
  ])('returns null for %s', (_, err) => {
    expect(counterIdentityMismatchVerifiedId(err)).toBeNull();
  });
});
