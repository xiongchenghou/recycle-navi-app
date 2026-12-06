import { describe, expect, it } from 'vitest';
import { AxiosHeaders } from 'axios';
import { isRequestId, newRequestId, readHeader, REQUEST_ID_HEADER, SERVER_MS_HEADER, serverMsOf } from './requestId';

describe('requestId（無感監視 第 4 歩）', () => {
  it('番号は 12 桁の 16 進で、毎回違う', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newRequestId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(isRequestId(id)).toBe(true);
  });

  it('isRequestId は形の違う文字列を通さない（外から来た値をそのまま記録へ書かない）', () => {
    for (const bad of ['', 'ABCDEF012345', '0123456789a', '0123456789abc', '山田太郎さんの番号', 123456789012, null, undefined]) {
      expect(isRequestId(bad)).toBe(false);
    }
  });

  it('readHeader は AxiosHeaders でも素の物でも大文字小文字を問わず読む・壊れた物で投げない', () => {
    const ax = new AxiosHeaders();
    ax.set('x-server-ms', '42');
    expect(readHeader(ax, SERVER_MS_HEADER)).toBe('42');
    expect(readHeader({ 'X-Request-Id': 'abc' }, REQUEST_ID_HEADER)).toBe('abc');
    expect(readHeader({ 'x-request-id': 'abc' }, REQUEST_ID_HEADER)).toBe('abc');
    expect(readHeader(undefined, REQUEST_ID_HEADER)).toBeUndefined();
    expect(readHeader({ get: () => { throw new Error('x'); } }, REQUEST_ID_HEADER)).toBeUndefined();
  });

  it('serverMsOf は数字だけを数として返し、無い・壊れた・長すぎる値は undefined', () => {
    expect(serverMsOf({ 'x-server-ms': '0' })).toBe(0);
    expect(serverMsOf({ 'x-server-ms': ' 1234 ' })).toBe(1234);
    expect(serverMsOf({ 'x-server-ms': 87 })).toBe(87);
    expect(serverMsOf({ 'x-server-ms': '600000' })).toBe(600000);
    for (const bad of ['600001', '-1', '1.5', 'abc', '', '9999999']) expect(serverMsOf({ 'x-server-ms': bad })).toBeUndefined();
    expect(serverMsOf({})).toBeUndefined();
    expect(serverMsOf(undefined)).toBeUndefined();
  });
});
