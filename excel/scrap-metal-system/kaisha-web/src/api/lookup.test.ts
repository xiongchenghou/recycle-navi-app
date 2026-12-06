import { describe, expect, it } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { activateErrorFace, lookupErrorFace } from './lookup';

function httpError(status: number, data: unknown): AxiosError {
  return new AxiosError('x', 'ERR_BAD_REQUEST', undefined, undefined, { status, data } as AxiosResponse);
}

/**
 * 後端が返す 2 種類の封筒を同じ顔に均す:
 *   NtaLookupException → { code, hint }     LookupDeviceException → { error: code, message }
 */
describe('lookupErrorFace', () => {
  it('端末の令牌が無い/切れた → unregistered（401 でも code でも）', () => {
    expect(lookupErrorFace(httpError(401, { error: 'LOOKUP_DEVICE_REQUIRED' })).kind).toBe('unregistered');
    expect(lookupErrorFace(httpError(401, {})).kind).toBe('unregistered');
  });

  it('通路が閉じている → disabled（同じ 503 でも国税庁未設定とは区別する）', () => {
    expect(lookupErrorFace(httpError(503, { error: 'LOOKUP_DISABLED' })).kind).toBe('disabled');
    expect(lookupErrorFace(httpError(503, { code: 'NTA_NOT_CONFIGURED', hint: 'h' })).kind).toBe('unconfigured');
  });

  it('国税庁の顔: tooMany / badQuery / rateLimited（ローカルの関所も含む）/ timeout / upstream', () => {
    expect(lookupErrorFace(httpError(422, { code: 'NTA_TOO_MANY_RESULTS' })).kind).toBe('tooMany');
    expect(lookupErrorFace(httpError(400, { code: 'NTA_BAD_QUERY' })).kind).toBe('badQuery');
    expect(lookupErrorFace(httpError(429, { code: 'NTA_LOCAL_RATE_LIMITED', hint: '1分' })).kind).toBe('rateLimited');
    expect(lookupErrorFace(httpError(429, { code: 'NTA_RATE_LIMITED' })).kind).toBe('rateLimited');
    expect(lookupErrorFace(httpError(504, { code: 'NTA_TIMEOUT' })).kind).toBe('timeout');
    expect(lookupErrorFace(httpError(502, { code: 'NTA_UPSTREAM_ERROR' })).kind).toBe('upstream');
  });

  it('知らないもの・axios でないものは other', () => {
    expect(lookupErrorFace(httpError(500, { message: 'boom' })).kind).toBe('other');
    expect(lookupErrorFace(new Error('nope')).kind).toBe('other');
  });
});

describe('activateErrorFace', () => {
  it('401 → invalid / 429 → throttled / 503 → disabled / その他 → other', () => {
    expect(activateErrorFace(httpError(401, { error: 'LOOKUP_CODE_INVALID' }))).toBe('invalid');
    expect(activateErrorFace(httpError(429, { error: 'LOOKUP_ACTIVATE_THROTTLED' }))).toBe('throttled');
    expect(activateErrorFace(httpError(503, { error: 'LOOKUP_DISABLED' }))).toBe('disabled');
    expect(activateErrorFace(httpError(500, {}))).toBe('other');
    expect(activateErrorFace(new Error('nope'))).toBe('other');
  });
});
