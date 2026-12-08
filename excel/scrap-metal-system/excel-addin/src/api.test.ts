import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApi } from './api';

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

describe('後端との通信', () => {
  it('保存は clientId と JWT を付けて /excel/slips へ', async () => {
    const f = fakeFetch(201, { slip: { id: 1 }, duplicate: false });
    const api = createApi('http://h/api', () => 'TKN', f as unknown as typeof fetch);
    await api.createSlip('cid-1', { slipNo: 9 });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('http://h/api/excel/slips');
    expect(init!.method).toBe('POST');
    expect(new Headers(init!.headers).get('Authorization')).toBe('Bearer TKN');
    expect(JSON.parse(init!.body as string)).toEqual({ clientId: 'cid-1', slip: { slipNo: 9 } });
  });

  it('有網の開単は待ち時間を切れる（signal を fetch へ渡す・自分で止めたのは離線と言わない）', async () => {
    const f = fakeFetch(200, { slip: {} });
    const reach: boolean[] = [];
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch, (ok) => reach.push(ok));
    const c = new AbortController();
    await api.createSlip('c', { slipNo: null }, undefined, undefined, undefined, c.signal);
    expect(f.mock.calls[0][1]!.signal).toBe(c.signal);
  });

  it('エラーはサーバーの message を持った ApiError になる', async () => {
    const f = fakeFetch(409, { error: 'SLIP_NO_USED', message: '既に使われています' });
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch);
    await expect(api.createSlip('c', {})).rejects.toMatchObject({ status: 409, message: '既に使われています' });
    await expect(api.createSlip('c', {})).rejects.toBeInstanceOf(ApiError);
  });

  it('トークンが無いときは Authorization を付けない（ログイン）', async () => {
    const f = fakeFetch(200, { token: 't', operatorId: 4, operatorName: '見本 太郎', role: 'OPERATOR', mustChangePassword: false });
    const api = createApi('http://h/api', () => undefined, f as unknown as typeof fetch);
    const s = await api.login('xlop', 'pw');
    expect(s.operatorName).toBe('見本 太郎');
    expect(JSON.parse(f.mock.calls[0][1]!.body as string)).toEqual({ loginCode: 'xlop', password: 'pw' });
    expect(new Headers(f.mock.calls[0][1]!.headers).has('Authorization')).toBe(false);
  });

  it('続き伝票でも slipNos は体に付けない（① 53aa2faea: 番号はサーバーだけ・送ると 400）', async () => {
    const f = fakeFetch(200, { slip: { id: 1 }, duplicate: false });
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch);
    await api.createSlip('c', { slipNo: null, items: [] });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string)).toEqual({ clientId: 'c', slip: { slipNo: null, items: [] } });
  });

  it('束の PDF は GET /slips/{id}/print-pdf-group（Web の printPdfGroup と同じ口）', async () => {
    const f = fakeFetch(200, {});
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch);
    await api.slipPdfGroup(5).catch(() => undefined);
    expect(f.mock.calls[0][0]).toBe('http://h/api/slips/5/print-pdf-group');
  });

  it('印刷成功: 結果報告は POST /slips/{id}/print-result、印刷済は PATCH /slips/{id}/mark-printed（Web と同じ 2 本）', async () => {
    const f = fakeFetch(200, { id: 5, status: 'PRINTED' });
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch);
    await api.printResult(5, 'SUCCESS');
    await api.markPrinted(5);
    expect(f.mock.calls[0][0]).toBe('http://h/api/slips/5/print-result');
    expect(f.mock.calls[0][1]!.method).toBe('POST');
    expect(JSON.parse(f.mock.calls[0][1]!.body as string)).toEqual({ result: 'SUCCESS', printType: 'FIRST' });
    expect(f.mock.calls[1][0]).toBe('http://h/api/slips/5/mark-printed');
    expect(f.mock.calls[1][1]!.method).toBe('PATCH');
  });
});
