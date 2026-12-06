import { describe, it, expect } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { isSignatureLocked, isCounterManualSourceChanged } from './counterAgent';

/**
 * 印刷後の重签を後端が断ったか（大王 2026-09-26「印刷后禁止重签」）。
 * iPad はこの答えが true なら<b>元の署名のまま</b>明細へ進む —— false のまま黙ると署名の頁で止まる。
 */
function httpError(status: number, data: unknown): AxiosError {
  return new AxiosError('x', 'ERR_BAD_RESPONSE', undefined, undefined,
    { status, data, statusText: '', headers: {}, config: {} } as unknown as AxiosResponse);
}

describe('isSignatureLocked', () => {
  it('409 かつ code=SIGNATURE_LOCKED なら true', () => {
    expect(isSignatureLocked(httpError(409, { code: 'SIGNATURE_LOCKED' }))).toBe(true);
  });

  it('code の無い 409（ふつうの競合）は false —— 別の失敗を「署名済み」と取り違えない', () => {
    expect(isSignatureLocked(httpError(409, { message: 'x' }))).toBe(false);
  });

  it('404（別の iPad・終わった受付）は false', () => {
    expect(isSignatureLocked(httpError(404, { code: 'SIGNATURE_LOCKED' }))).toBe(false);
  });

  it('HTTP でない失敗は false', () => {
    expect(isSignatureLocked(new Error('x'))).toBe(false);
    expect(isSignatureLocked(null)).toBe(false);
  });
});


describe('isCounterManualSourceChanged', () => {
  it('recognizes only the recoverable manual source conflict', () => {
    expect(isCounterManualSourceChanged(httpError(409, {code:'COUNTER_MANUAL_SOURCE_CHANGED'}))).toBe(true);
    expect(isSignatureLocked(httpError(409, {code:'COUNTER_MANUAL_SOURCE_CHANGED'}))).toBe(false);
  });
  it('does not classify a plain conflict, attachment lock, or non-conflict as a source change', () => {
    expect(isCounterManualSourceChanged(httpError(409, {}))).toBe(false);
    expect(isCounterManualSourceChanged(httpError(409, {code:'SIGNATURE_LOCKED'}))).toBe(false);
    expect(isCounterManualSourceChanged(httpError(404, {code:'COUNTER_MANUAL_SOURCE_CHANGED'}))).toBe(false);
    expect(isCounterManualSourceChanged(new Error('offline'))).toBe(false);
  });
});
