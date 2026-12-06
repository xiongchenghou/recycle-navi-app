import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  classifyLockPasswordError, classifyRecoverError, currentLockIp, emergencyAccountRedirect, formatLockDate, formatLockTime,
  hasRecoveryCode, isLockdownError, isLockdownResponse, lockEventLabelKey, lockEventTone, loginPathAfterLockdown,
  lockdownClientAction, operatorRowLocks, normalizeRecoveryCodeInput, recoverRetryMinutes, recentLockEvents, recoverFormProblem, recoveryCodePrintHtml, wasKickedByLockdown,
} from './emergencyLock';
import {
  isDeviceLockedDown, lockdownObservingFetch, noteDeviceResponse, probeDeviceLockdown, resetDeviceLockdownForTest,
  subscribeDeviceLockdown,
} from './deviceLockdown';

const LOCKED_BODY = { error: 'システムは管理者により一時停止されています。', lockdown: true };
const err = (status: number, data?: unknown) => ({ response: { status, data } });

describe('緊急ロックの 423 の見分け', () => {
  it('423 + lockdown:true だけが緊急ロック', () => {
    expect(isLockdownResponse(423, LOCKED_BODY)).toBe(true);
    expect(isLockdownError(err(423, LOCKED_BODY))).toBe(true);
  });
  it('423 でも lockdown 印が無いもの・他の状態は数えない', () => {
    expect(isLockdownResponse(423, { error: 'locked' })).toBe(false);
    expect(isLockdownResponse(423, { lockdown: 'true' })).toBe(false);
    expect(isLockdownResponse(401, LOCKED_BODY)).toBe(false);
    expect(isLockdownResponse(423, null)).toBe(false);
    expect(isLockdownError(new Error('network'))).toBe(false);
    expect(isLockdownError(null)).toBe(false);
  });
});

describe('記録の一覧', () => {
  it('動作ごとの色と名前（知らない動作は灰色・名前なし）', () => {
    expect(lockEventTone('LOCK')).toBe('lock');
    expect(lockEventTone('UNLOCK')).toBe('unlock');
    expect(lockEventTone('RECOVERY_ISSUE')).toBe('code');
    expect(lockEventTone('RECOVER')).toBe('code');
    expect(lockEventTone('SOMETHING')).toBe('other');
    expect(lockEventLabelKey('RECOVERY_ISSUE')).toBe('emergencyLock.event.codeIssue');
    expect(lockEventLabelKey('RECOVER')).toBe('emergencyLock.event.recover');
    expect(lockEventLabelKey(undefined)).toBeNull();
  });
  it('新しい順・10 件まで・null は空', () => {
    const events = Array.from({ length: 12 }, (_, i) => ({ action: 'LOCK', occurredAt: `2026-11-20T0${i % 10}:${String(i).padStart(2, '0')}:00Z` }));
    const out = recentLockEvents(events);
    expect(out).toHaveLength(10);
    expect(Date.parse(out[0].occurredAt as string)).toBeGreaterThanOrEqual(Date.parse(out[1].occurredAt as string));
    expect(recentLockEvents(null)).toEqual([]);
  });
  it('時刻は日本時間の MM/dd HH:mm・読めなければ —', () => {
    expect(formatLockTime('2026-11-20T05:05:00Z')).toBe('11/20 14:05');
    expect(formatLockTime('2026-11-20T15:30:00Z')).toBe('11/21 00:30');
    expect(formatLockDate('2026-11-20T15:30:00Z')).toBe('11/21');
    expect(formatLockTime(null)).toBe('—');
    expect(formatLockTime('xx')).toBe('—');
  });
  it('帯の IP は最新の LOCK の記録から', () => {
    expect(currentLockIp({ events: [
      { action: 'LOCK', occurredAt: '2026-11-19T00:00:00Z', clientIp: '10.0.0.1' },
      { action: 'UNLOCK', occurredAt: '2026-11-19T01:00:00Z', clientIp: '10.0.0.2' },
      { action: 'LOCK', occurredAt: '2026-11-20T00:00:00Z', clientIp: '10.0.0.3' },
    ] })).toBe('10.0.0.3');
    expect(currentLockIp({ events: [{ action: 'UNLOCK', clientIp: '1.1.1.1' }] })).toBeNull();
    expect(currentLockIp(null)).toBeNull();
  });
  it('回復コードの札', () => {
    expect(hasRecoveryCode({ recoveryCodeIssuedAt: '2026-11-20T00:00:00Z' })).toBe(true);
    expect(hasRecoveryCode({})).toBe(false);
  });
});

describe('パスワードを入れ直す窓の失敗', () => {
  it('400 は「違います」・429 は後端の文・403 は権限', () => {
    expect(classifyLockPasswordError(err(400, { error: 'パスワードが正しくありません' }))).toEqual({ kind: 'wrong' });
    expect(classifyLockPasswordError(err(429, { error: 'パスワードの入力回数を超えました。15分後に再試行してください。' })))
      .toEqual({ kind: 'tooMany', message: 'パスワードの入力回数を超えました。15分後に再試行してください。' });
    expect(classifyLockPasswordError(err(403, { error: '緊急ロックは特別アカウントだけが操作できます' })).kind).toBe('forbidden');
    expect(classifyLockPasswordError(new Error('x'))).toEqual({ kind: 'other', message: null });
  });
});

describe('回復（パスワードを忘れたとき）', () => {
  it('入力の正規化: 全角・小文字・空白・長音', () => {
    expect(normalizeRecoveryCodeInput('ａｂｃ２３ ー xyz')).toBe('ABC23-XYZ');
    expect(normalizeRecoveryCodeInput('abcde-fghjk')).toBe('ABCDE-FGHJK');
  });
  it('送る前の確かめ（最初の 1 つだけ）', () => {
    const ok = { loginCode: 'emg', recoveryCode: 'AAAAA', newPassword: 'abcdef', confirm: 'abcdef' };
    expect(recoverFormProblem(ok)).toBeNull();
    expect(recoverFormProblem({ ...ok, loginCode: ' ' })).toBe('loginCode');
    expect(recoverFormProblem({ ...ok, recoveryCode: '' })).toBe('recoveryCode');
    expect(recoverFormProblem({ ...ok, newPassword: '', confirm: '' })).toBe('newPassword');
    expect(recoverFormProblem({ ...ok, newPassword: 'abc', confirm: 'abc' })).toBe('tooShort');
    expect(recoverFormProblem({ ...ok, confirm: 'abcdeg' })).toBe('mismatch');
  });
  it('失敗の分け方: どちらが違うかは言わない', () => {
    expect(classifyRecoverError(err(400, { error: 'ログインIDか回復コードが正しくありません' }))).toBe('invalid');
    expect(classifyRecoverError(err(400, { error: 'パスワードは6文字以上必要です' }))).toBe('tooShort');
    expect(classifyRecoverError(err(429, { error: '入力回数を超えました。15分後に再試行してください。' }))).toBe('tooMany');
    expect(classifyRecoverError(err(500))).toBe('other');
    expect(recoverRetryMinutes(err(429, { message: '入力回数を超えました。7分後に再試行してください。' }))).toBe(7);
    expect(recoverRetryMinutes(err(429, {}))).toBe(15);
  });
});

describe('ログイン画面への戻り方と特別アカウントの行き先', () => {
  it('締め出された印', () => {
    expect(loginPathAfterLockdown()).toBe('/login?lockdown=kicked');
    expect(wasKickedByLockdown('?lockdown=kicked')).toBe(true);
    expect(wasKickedByLockdown('?next=/x')).toBe(false);
  });
  it('特別アカウントは緊急ロックの頁だけ', () => {
    expect(emergencyAccountRedirect(true, '/new-slip')).toBe('/emergency-lock');
    expect(emergencyAccountRedirect(true, '/emergency-lock')).toBeNull();
    expect(emergencyAccountRedirect(true, '/change-password')).toBeNull();
    expect(emergencyAccountRedirect(true, '/')).toBe('/emergency-lock');
    expect(emergencyAccountRedirect(false, '/new-slip')).toBeNull();
  });
  it('印刷の HTML はコードを escape する', () => {
    const html = recoveryCodePrintHtml({ code: '<AB>&', issuedAt: '11/20 14:05' });
    expect(html).toContain('&lt;AB&gt;&amp;');
    expect(html).not.toContain('<AB>');
    expect(html).toContain('発行 11/20 14:05');
    expect(html).toContain('写真に撮らないでください');
  });
});

describe('端末の一時停止の状態', () => {
  beforeEach(() => resetDeviceLockdownForTest());

  it('423 lockdown で止まり、別の HTTP 応答で戻る・通信失敗では動かない', () => {
    const seen: boolean[] = [];
    subscribeDeviceLockdown(v => seen.push(v));
    noteDeviceResponse(423, LOCKED_BODY);
    expect(isDeviceLockedDown()).toBe(true);
    noteDeviceResponse(undefined, null);
    noteDeviceResponse(0, null);
    expect(isDeviceLockedDown()).toBe(true);
    noteDeviceResponse(403, null);
    expect(isDeviceLockedDown()).toBe(false);
    expect(seen).toEqual([true, false]);
  });

  it('5xx（後端が錠の状態を読めない 503・関門の 502/504）では解かない・その後の 200 で戻る', () => {
    noteDeviceResponse(423, LOCKED_BODY);
    for (const s of [500, 502, 503, 504]) {
      noteDeviceResponse(s, { error: 'x' });
      expect(isDeviceLockedDown()).toBe(true);
    }
    noteDeviceResponse(200, {});
    expect(isDeviceLockedDown()).toBe(false);
    noteDeviceResponse(503, null);
    expect(isDeviceLockedDown()).toBe(false);
  });

  it('fetch を包むと 423 の本文を写しで読み、本体はそのまま返す', async () => {
    const inner = vi.fn(async () => new Response(JSON.stringify(LOCKED_BODY), { status: 423 }));
    const wrapped = lockdownObservingFetch(inner as unknown as typeof fetch);
    const res = await wrapped('/api/field-agent/catalog');
    expect(isDeviceLockedDown()).toBe(true);
    expect(await res.json()).toEqual(LOCKED_BODY);
    const ok = lockdownObservingFetch((async () => new Response('{}', { status: 200 })) as unknown as typeof fetch);
    await ok('/api/field-agent/catalog');
    expect(isDeviceLockedDown()).toBe(false);
  });

  it('確かめ: 423 なら止めたまま・403 で戻る・通信失敗は止めたまま', async () => {
    noteDeviceResponse(423, LOCKED_BODY);
    await probeDeviceLockdown('/x', {}, (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch);
    expect(isDeviceLockedDown()).toBe(true);
    await probeDeviceLockdown('/x', {}, (async () => new Response(JSON.stringify(LOCKED_BODY), { status: 423 })) as unknown as typeof fetch);
    expect(isDeviceLockedDown()).toBe(true);
    await probeDeviceLockdown('/x', {}, (async () => new Response('', { status: 403 })) as unknown as typeof fetch);
    expect(isDeviceLockedDown()).toBe(false);
  });
});

describe('主前端が 423 を受けたとき', () => {
  const base = { status: 423, data: LOCKED_BODY };
  it('操作員の画面はログアウト・ログイン送信は画面に任せる・端末の画面は停止画面', () => {
    expect(lockdownClientAction({ ...base, url: '/slips', pathname: '/new-slip' })).toBe('logout');
    expect(lockdownClientAction({ ...base, url: '/auth/login', pathname: '/login' })).toBe('none');
    expect(lockdownClientAction({ ...base, url: '/api/auth/login', pathname: '/login' })).toBe('none');
    expect(lockdownClientAction({ ...base, url: '/counter-agent/poll', pathname: '/counter' })).toBe('device');
    expect(lockdownClientAction({ ...base, url: '/field-agent/catalog', pathname: '/field' })).toBe('device');
    expect(lockdownClientAction({ ...base, url: '/auth/me', pathname: '/counter-screen' })).toBe('logout');
  });
  it('緊急ロックでない応答は何もしない', () => {
    expect(lockdownClientAction({ status: 401, data: null, url: '/slips', pathname: '/new-slip' })).toBeNull();
    expect(lockdownClientAction({ status: 423, data: { error: 'x' }, url: '/slips', pathname: '/new-slip' })).toBeNull();
  });
});

describe('担当者管理の特別アカウントの行', () => {
  it('特別アカウントはパスワード・停止・権限を押させない', () => {
    expect(operatorRowLocks({ id: 9, emergencyLock: true }, 1)).toEqual({ special: true, role: true, active: true, password: true, remove: true });
  });
  it('ふつうの行は自分の行だけ権限・停止を止める（パスワードは変えられる）', () => {
    expect(operatorRowLocks({ id: 1 }, 1)).toEqual({ special: false, role: true, active: true, password: false, remove: false });
    expect(operatorRowLocks({ id: 2, emergencyLock: false }, 1)).toEqual({ special: false, role: false, active: false, password: false, remove: false });
  });
});
