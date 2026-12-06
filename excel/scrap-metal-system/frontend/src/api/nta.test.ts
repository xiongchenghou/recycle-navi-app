import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';

const getMock = vi.fn();

/**
 * `client.ts` の `get` だけ差し替え、`isEndpointUnavailable` / `getApiErrorMessage` は
 * 実物をそのまま使う（`ntaErrorFace` はこの2つに委譲する設計なので、ここを再実装すると
 * 「実物と結果が一致するか」を検査できなくなる）。
 */
vi.mock('./client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./client')>();
  return {
    ...actual,
    default: {
      ...actual.default,
      get: (...args: unknown[]) => getMock(...args),
    },
  };
});

import { ntaApi, ntaErrorFace } from './nta';

beforeEach(() => {
  getMock.mockReset();
  getMock.mockResolvedValue({ data: {} });
});

/** client.test.ts と同じ作り方（axios 実物の AxiosError を使う） */
function ntaAxiosError(status: number, data?: Record<string, unknown>): AxiosError {
  const err = new AxiosError('boom');
  err.response = {
    status,
    statusText: '',
    data: data ?? {},
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  };
  return err;
}

function networkError(): AxiosError {
  const err = new AxiosError('Network Error');
  err.code = 'ERR_NETWORK';
  return err;
}

describe('ntaApi.searchCorporations', () => {
  it('name のみ指定: prefecture は undefined・mode は既定 partial', async () => {
    await ntaApi.searchCorporations({ name: 'サンプル商事' });
    expect(getMock).toHaveBeenCalledWith('/nta/corporations', {
      params: { name: 'サンプル商事', prefecture: undefined, mode: 'partial' },
    });
  });

  it('prefecture・mode を明示指定するとそのまま渡る', async () => {
    await ntaApi.searchCorporations({ name: 'サンプル商事', prefecture: '13', mode: 'prefix' });
    expect(getMock).toHaveBeenCalledWith('/nta/corporations', {
      params: { name: 'サンプル商事', prefecture: '13', mode: 'prefix' },
    });
  });

  it('prefecture が空文字なら undefined として渡す', async () => {
    await ntaApi.searchCorporations({ name: 'サンプル商事', prefecture: '' });
    expect(getMock).toHaveBeenCalledWith('/nta/corporations', {
      params: { name: 'サンプル商事', prefecture: undefined, mode: 'partial' },
    });
  });
});

describe('ntaApi.getRegistrations', () => {
  it('番号配列をカンマ連結して渡す', async () => {
    await ntaApi.getRegistrations(['T1234567890123', 'T9876543210123']);
    expect(getMock).toHaveBeenCalledWith('/nta/registrations', {
      params: { numbers: 'T1234567890123,T9876543210123' },
    });
  });

  it('1件でもカンマ連結の形式（末尾にカンマを付けない）', async () => {
    await ntaApi.getRegistrations(['T1234567890123']);
    expect(getMock).toHaveBeenCalledWith('/nta/registrations', {
      params: { numbers: 'T1234567890123' },
    });
  });
});

describe('ntaApi.getStatus', () => {
  it('/nta/status を叩く', async () => {
    await ntaApi.getStatus();
    expect(getMock).toHaveBeenCalledWith('/nta/status');
  });
});

describe('ntaErrorFace — code を最優先に見る', () => {
  it('NTA_NOT_CONFIGURED → unconfigured（hint は本文のhint）', () => {
    const err = ntaAxiosError(503, { code: 'NTA_NOT_CONFIGURED', hint: 'しばらくお待ちください' });
    expect(ntaErrorFace(err)).toEqual({ kind: 'unconfigured', hint: 'しばらくお待ちください' });
  });

  it('NTA_APP_ID_REJECTED → unconfigured', () => {
    const err = ntaAxiosError(503, { code: 'NTA_APP_ID_REJECTED', hint: '設定を確認してください' });
    expect(ntaErrorFace(err)).toEqual({ kind: 'unconfigured', hint: '設定を確認してください' });
  });

  it('NTA_TOO_MANY_RESULTS → tooMany', () => {
    const err = ntaAxiosError(422, { code: 'NTA_TOO_MANY_RESULTS' });
    expect(ntaErrorFace(err).kind).toBe('tooMany');
  });

  it('NTA_BAD_QUERY → badQuery', () => {
    const err = ntaAxiosError(400, { code: 'NTA_BAD_QUERY' });
    expect(ntaErrorFace(err).kind).toBe('badQuery');
  });

  // 以下4件は status を意図的にどれとも一致しない 500 にして、
  // 結果が status ではなく code で決まっていることを証明する
  // （査読1巡目: rateLimited/timeout/upstream だけ status 専用判定だった不整合の修正）
  it('NTA_RATE_LIMITED → rateLimited（status が一致しなくても code で決まる）', () => {
    const err = ntaAxiosError(500, { code: 'NTA_RATE_LIMITED' });
    expect(ntaErrorFace(err).kind).toBe('rateLimited');
  });

  it('NTA_TIMEOUT → timeout（status が一致しなくても code で決まる）', () => {
    const err = ntaAxiosError(500, { code: 'NTA_TIMEOUT' });
    expect(ntaErrorFace(err).kind).toBe('timeout');
  });

  it('NTA_UPSTREAM_ERROR → upstream（status が一致しなくても code で決まる）', () => {
    const err = ntaAxiosError(500, { code: 'NTA_UPSTREAM_ERROR' });
    expect(ntaErrorFace(err).kind).toBe('upstream');
  });

  it('NTA_BAD_RESPONSE → upstream（同じ502に落ちるもう一方のcode）', () => {
    const err = ntaAxiosError(500, { code: 'NTA_BAD_RESPONSE' });
    expect(ntaErrorFace(err).kind).toBe('upstream');
  });
});

describe('ntaErrorFace — code が無ければ status で判断', () => {
  it('503 → unconfigured', () => {
    expect(ntaErrorFace(ntaAxiosError(503, {})).kind).toBe('unconfigured');
  });
  it('422 → tooMany', () => {
    expect(ntaErrorFace(ntaAxiosError(422, {})).kind).toBe('tooMany');
  });
  it('400 → badQuery', () => {
    expect(ntaErrorFace(ntaAxiosError(400, {})).kind).toBe('badQuery');
  });
  it('429 → rateLimited', () => {
    expect(ntaErrorFace(ntaAxiosError(429, {})).kind).toBe('rateLimited');
  });
  it('504 → timeout', () => {
    expect(ntaErrorFace(ntaAxiosError(504, {})).kind).toBe('timeout');
  });
  it('502 → upstream', () => {
    expect(ntaErrorFace(ntaAxiosError(502, {})).kind).toBe('upstream');
  });
});

describe('ntaErrorFace — 未配備・ネットワーク不通は unconfigured（hint 無し）', () => {
  it('404 → unconfigured、hint は付けない', () => {
    expect(ntaErrorFace(ntaAxiosError(404, {}))).toEqual({ kind: 'unconfigured' });
  });

  it('ERR_NETWORK → unconfigured、hint は付けない', () => {
    expect(ntaErrorFace(networkError())).toEqual({ kind: 'unconfigured' });
  });
});

describe('ntaErrorFace — それ以外', () => {
  it('axios 以外の素の Error は other（message は getApiErrorMessage 経由）', () => {
    const f = ntaErrorFace(new Error('unexpected'));
    expect(f.kind).toBe('other');
    expect(typeof f.message).toBe('string');
    expect(f.message!.length).toBeGreaterThan(0);
  });

  it('本文の error をメッセージとして拾う（message フィールドが無い場合）', () => {
    const err = ntaAxiosError(500, { error: '想定外のエラーです' });
    const f = ntaErrorFace(err);
    expect(f.kind).toBe('other');
    expect(f.message).toBe('想定外のエラーです');
  });
});
