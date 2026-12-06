import { describe, expect, it, vi, afterEach } from 'vitest';
import axios, { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import {
  counterAgentClient, setCounterAgentTimingSink, withCounterAgentTiming, type CounterAgentTiming,
} from './counterAgent';

/** 無感監視 第 4 歩（裁定 302）: 平板の接口の待ちを adapter で測る。🔴 応答も失敗も中身に触らない */
const cfg = (url: string): InternalAxiosRequestConfig =>
  ({ url, baseURL: 'https://api.example.test/api', headers: new AxiosHeaders() }) as InternalAxiosRequestConfig;

function ok(config: InternalAxiosRequestConfig, headers: Record<string, string> = {}): AxiosResponse {
  return { data: { ok: 1 }, status: 200, statusText: 'OK', headers: new AxiosHeaders(headers), config };
}

const got: CounterAgentTiming[] = [];
afterEach(() => { setCounterAgentTimingSink(null); got.length = 0; });

describe('withCounterAgentTiming（平板の接口の計時）', () => {
  it('成功: 応答はそのまま返し、待った ms・後端の ms・状態を渡す', async () => {
    setCounterAgentTimingSink(t => { got.push(t); });
    let res: AxiosResponse | null = null;
    const base: AxiosAdapter = async (c) => { res = ok(c, { 'x-server-ms': '42' }); return res; };
    const out = await withCounterAgentTiming(base)(cfg('/counter-agent/confirm'));
    expect(out).toBe(res);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ url: '/counter-agent/confirm', baseURL: 'https://api.example.test/api', serverMs: 42, status: 200 });
    expect(got[0].ms).toBeGreaterThanOrEqual(0);
  });

  it('頭が無い・壊れている便は serverMs を持たない（古い後端）', async () => {
    setCounterAgentTimingSink(t => { got.push(t); });
    await withCounterAgentTiming(async c => ok(c))(cfg('/counter-agent/step'));
    await withCounterAgentTiming(async c => ok(c, { 'x-server-ms': 'abc' }))(cfg('/counter-agent/step'));
    expect(got.map(t => t.serverMs)).toEqual([undefined, undefined]);
  });

  it('失敗: 同じ誤りを投げ直す。応答があればその状態、無ければ 0', async () => {
    setCounterAgentTimingSink(t => { got.push(t); });
    const c = cfg('/counter-agent/signature');
    const e500 = new AxiosError('boom', 'ERR_BAD_RESPONSE', c, null,
      { data: null, status: 500, statusText: 'x', headers: new AxiosHeaders({ 'x-server-ms': '7' }), config: c });
    await expect(withCounterAgentTiming(async () => { throw e500; })(c)).rejects.toBe(e500);
    const eNet = new AxiosError('Network Error', 'ERR_NETWORK', c);
    await expect(withCounterAgentTiming(async () => { throw eNet; })(c)).rejects.toBe(eNet);
    expect(got.map(t => [t.status, t.serverMs ?? null])).toEqual([[500, 7], [0, null]]);
  });

  it('取り消した便は数えない', async () => {
    setCounterAgentTimingSink(t => { got.push(t); });
    const cancel = new axios.CanceledError('canceled');
    await expect(withCounterAgentTiming(async () => { throw cancel; })(cfg('/counter-agent/enter'))).rejects.toBe(cancel);
    expect(got).toEqual([]);
  });

  it('🔴 受け手が投げても要求は止まらない（成功も失敗も）', async () => {
    setCounterAgentTimingSink(() => { throw new Error('sink broke'); });
    const out = await withCounterAgentTiming(async c => ok(c))(cfg('/counter-agent/confirm'));
    expect(out.status).toBe(200);
    const c = cfg('/counter-agent/confirm');
    const e = new AxiosError('x', 'ERR_NETWORK', c);
    await expect(withCounterAgentTiming(async () => { throw e; })(c)).rejects.toBe(e);
  });

  it('受け手が居なければ何もしない', async () => {
    const spy = vi.fn();
    const out = await withCounterAgentTiming(async c => ok(c))(cfg('/counter-agent/confirm'));
    expect(out.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });

  it('平板の実例そのものが包まれている（既定の配列のままではない）', () => {
    expect(typeof counterAgentClient.defaults.adapter).toBe('function');
  });
});
