import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canReauthInPlace, isReauthOpen, reauthDecision, registerReauthHost, requestReauth, resetReauthForTest,
  settleReauth, subscribeReauth,
} from './reauth';

afterEach(() => resetReauthForTest());

const base = {
  url: '/slips', alreadyRetried: false, sentAuthorization: 'Bearer old', currentToken: 'old', hostAvailable: true,
  sentOperatorId: 1, currentOperatorId: 1,
};

describe('401 をどう受けるか（大王 2026-11-16「全按推荐」①）', () => {
  it('小窓が居れば聞く', () => {
    expect(reauthDecision(base)).toBe('ask');
  });
  it('小窓が居ない所は従来どおりログイン頁へ', () => {
    expect(reauthDecision({ ...base, hostAvailable: false })).toBe('leave');
  });
  it('ログインの端点自身の 401 は小窓にしない（パスワード違いはその画面が言う）', () => {
    expect(reauthDecision({ ...base, url: '/auth/login' })).toBe('leave');
  });
  it('一度出し直してまた断られたら、もう聞かない（無限に小窓を出さない）', () => {
    expect(reauthDecision({ ...base, alreadyRetried: true })).toBe('leave');
  });
  it('送った後に別の所で入り直していたら、聞かずに今の鍵で出し直す', () => {
    expect(reauthDecision({ ...base, currentToken: 'new' })).toBe('retry-now');
  });
  it('送った後に入ったのが別の人なら、出し直さずに断るだけ（A の要求を B の名前で出さない・Codex 査読 P1）', () => {
    expect(reauthDecision({ ...base, currentToken: 'new', currentOperatorId: 2 })).toBe('drop');
    // 誰が送ったか分からなければ別人扱い
    expect(reauthDecision({ ...base, currentToken: 'new', sentOperatorId: null })).toBe('drop');
    // 送った人も今の人も分からない（null 同士）も同じ人とは見なさない（変異検査 #1688：null === null で出し直していた穴を塞ぐ）
    expect(reauthDecision({ ...base, currentToken: 'new', sentOperatorId: null, currentOperatorId: null })).toBe('drop');
    expect(reauthDecision({ ...base, currentToken: 'new', sentOperatorId: undefined, currentOperatorId: undefined })).toBe('drop');
  });
  it('鍵が消えていれば（ログアウト済み）小窓へ', () => {
    expect(reauthDecision({ ...base, currentToken: null })).toBe('ask');
  });
});

describe('小窓の受け付け', () => {
  it('同時に何本 401 が来ても小窓は 1 つ・答えも 1 つ', async () => {
    const listener = vi.fn();
    subscribeReauth(listener);
    const a = requestReauth();
    const b = requestReauth();
    expect(a).toBe(b);
    expect(isReauthOpen()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    settleReauth('renewed');
    await expect(a).resolves.toBe('renewed');
    expect(isReauthOpen()).toBe(false);
    // 閉じた後の 401 はまた新しく聞く
    const c = requestReauth();
    expect(c).not.toBe(a);
    settleReauth('abandoned');
    await expect(c).resolves.toBe('abandoned');
  });

  it('宿主の出入りを数える', () => {
    expect(canReauthInPlace()).toBe(false);
    const off1 = registerReauthHost();
    const off2 = registerReauthHost();
    off1();
    expect(canReauthInPlace()).toBe(true);
    off2();
    off2();
    expect(canReauthInPlace()).toBe(false);
  });
});
