import { describe, expect, it } from 'vitest';
import {
  classifyLoginError, emptyLoginField, formatLockClock, loginPathWithNext, safeNextPath, shouldWarnRemaining, showLockdownNotice,
} from './loginOutcome';

const axiosErr = (status?: number, data: unknown = {}) => ({
  isAxiosError: true,
  response: status == null ? undefined : { status, data },
});

describe('classifyLoginError（大王 2026-11-16「全按推荐」②⑤）', () => {
  it('429 は締め出し。端末だけ・ID ごとを後端の lockScope で分ける', () => {
    expect(classifyLoginError(axiosErr(429, { retryAfterSeconds: 61.2, lockScope: 'DEVICE' })))
      .toEqual({ kind: 'locked', scope: 'DEVICE', seconds: 62 });
    expect(classifyLoginError(axiosErr(429, { retryAfterSeconds: 900, lockScope: 'ACCOUNT' })))
      .toEqual({ kind: 'locked', scope: 'ACCOUNT', seconds: 900 });
  });

  it('旧い後端（lockScope・秒が無い）は「どちらか言えない」で 15 分', () => {
    expect(classifyLoginError(axiosErr(429, {}))).toEqual({ kind: 'locked', scope: null, seconds: 900 });
    expect(classifyLoginError(axiosErr(429, { lockScope: 'SOMETHING' }))).toMatchObject({ scope: null });
  });

  it('401 は ID かパスワード違い。残り回数は後端が数えた分だけ（無ければ null）', () => {
    expect(classifyLoginError(axiosErr(401, { remainingAttempts: 2 }))).toEqual({ kind: 'invalid', remaining: 2 });
    expect(classifyLoginError(axiosErr(401, {}))).toEqual({ kind: 'invalid', remaining: null });
  });

  it('サーバー更新中（502/503/504）とつながらないときは失敗にしない（自分でやり直す）', () => {
    for (const s of [502, 503, 504]) expect(classifyLoginError(axiosErr(s))).toEqual({ kind: 'retry', reason: 'updating' });
    expect(classifyLoginError(axiosErr(503, { message: 'メンテナンス中' })))
      .toEqual({ kind: 'retry', reason: 'updating', message: 'メンテナンス中' });
    expect(classifyLoginError(axiosErr(undefined))).toEqual({ kind: 'retry', reason: 'offline' });
  });

  it('403・その他・axios 以外', () => {
    expect(classifyLoginError(axiosErr(403))).toEqual({ kind: 'rejected' });
    expect(classifyLoginError(axiosErr(500, { error: '理由' }))).toEqual({ kind: 'other', message: '理由' });
    expect(classifyLoginError(axiosErr(500))).toEqual({ kind: 'other' });
    expect(classifyLoginError(new Error('x'))).toEqual({ kind: 'other' });
  });
});

describe('あと N 回は 3 回目の失敗（残り 2）から', () => {
  it.each([[4, false], [3, false], [2, true], [1, true], [0, false], [null, false]] as const)('残り %s → %s', (n, want) => {
    expect(shouldWarnRemaining(n)).toBe(want);
  });
});

describe('空のまま押されたとき', () => {
  it('どこが空かを返す（ID の空白だけは空と見なす・パスワードの空白は入力）', () => {
    expect(emptyLoginField('', '')).toBe('both');
    expect(emptyLoginField('  ', 'x')).toBe('loginCode');
    expect(emptyLoginField('tanaka', '')).toBe('password');
    expect(emptyLoginField('tanaka', ' ')).toBeNull();
  });
});

describe('formatLockClock', () => {
  it.each([[900, '15:00'], [61, '1:01'], [9, '0:09'], [0, '0:00'], [-3, '0:00'], [59.9, '0:59']] as const)('%s → %s', (s, want) => {
    expect(formatLockClock(s)).toBe(want);
  });
});

describe('ログイン後に戻る先（同じサイトの中だけ）', () => {
  it('通す', () => {
    expect(safeNextPath('/transactions?q=1')).toBe('/transactions?q=1');
  });
  it.each([null, undefined, '', 'https://evil.example', '//evil.example', '/\\evil', '/login', '/login?next=/x', '/login/x', `/${'a'.repeat(600)}`])('捨てる: %s', v => {
    expect(safeNextPath(v as string | null | undefined)).toBeNull();
  });
  it('今の場所を覚えたログイン頁の道。トップと login 自身は覚えない', () => {
    expect(loginPathWithNext('/new-slip', '?tab=2')).toBe(`/login?next=${encodeURIComponent('/new-slip?tab=2')}`);
    expect(loginPathWithNext('/')).toBe('/login');
    expect(loginPathWithNext('/login')).toBe('/login');
  });
});

describe('緊急ロック中のログイン（裁定 300）', () => {
  it('423 lockdown は lockdown。423 でも印が無ければ他の失敗', () => {
    expect(classifyLoginError(axiosErr(423, { error: 'システムは管理者により一時停止されています。', lockdown: true })))
      .toEqual({ kind: 'lockdown' });
    expect(classifyLoginError(axiosErr(423, { error: 'x' })).kind).toBe('other');
  });
  it('停止の文: 423 の後・締め出されて来て何も起きていない間だけ', () => {
    const idle = { loading: false, failure: null, lockSeconds: 0, retrying: null };
    expect(showLockdownNotice({ ...idle, failure: { kind: 'lockdown' } }, false)).toBe(true);
    expect(showLockdownNotice(idle, true)).toBe(true);
    expect(showLockdownNotice(idle, false)).toBe(false);
    expect(showLockdownNotice({ ...idle, loading: true }, true)).toBe(false);
    expect(showLockdownNotice({ ...idle, failure: { kind: 'invalid' } }, true)).toBe(false);
    expect(showLockdownNotice({ ...idle, lockSeconds: 30 }, true)).toBe(false);
  });
});
