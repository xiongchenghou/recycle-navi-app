import { describe, expect, it, vi } from 'vitest';
import { createFieldScaleClient, FieldScaleError } from './realFieldScale';

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('外場の秤の口（/field-agent/scale・X-Field-Key）', () => {
  it('鍵はヘッダ・Cookie を送らない・最初は待たずに今の姿', async () => {
    const fetchImpl = vi.fn(async () => ok({ token: 't', small: {}, truck: {} }));
    const c = createFieldScaleClient({ apiBaseUrl: 'https://api.test/api', fetchImpl, receipt: () => ({ credential: 'field1.k' }) });
    await c.first(new AbortController().signal);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/field-agent/scale/wait');
    expect(init.credentials).toBe('omit');
    expect((init.headers as Record<string, string>)['X-Field-Key']).toBe('field1.k');
    expect(JSON.parse(String(init.body))).toEqual({ after: null });
  });

  it('取り入れは source・seq・入れ先を平らに送る', async () => {
    const fetchImpl = vi.fn(async () => ok({ ok: true, code: 'OK', value: 128, seq: 5 }));
    const c = createFieldScaleClient({ apiBaseUrl: 'https://api.test', fetchImpl, receipt: () => ({ credential: 'k' }) });
    await expect(c.take('small', 5, { targetRef: 'w1', targetRow: 0, targetField: 'gross' })).resolves.toMatchObject({ value: 128 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/field-agent/scale/take');
    expect(JSON.parse(String(init.body))).toEqual({ source: 'small', seq: 5, targetRef: 'w1', targetRow: 0, targetField: 'gross' });
  });

  it('捨てたの返しは source・seq だけを同じ鍵で送る', async () => {
    const fetchImpl = vi.fn(async () => ok({ ok: true, released: true }));
    const c = createFieldScaleClient({ apiBaseUrl: 'https://api.test', fetchImpl, receipt: () => ({ credential: 'k' }) });
    await expect(c.discard!('truck', 9)).resolves.toEqual({ ok: true, released: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/field-agent/scale/discard');
    expect((init.headers as Record<string, string>)['X-Field-Key']).toBe('k');
    expect(JSON.parse(String(init.body))).toEqual({ source: 'truck', seq: 9 });
  });

  it('配対前は送らない・200 以外は状態番号つきで落ちる（404 なら待ちの輪が 5 分休む）', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 404 }));
    const unpaired = createFieldScaleClient({ apiBaseUrl: 'https://api.test', fetchImpl, receipt: () => null });
    await expect(unpaired.first(new AbortController().signal)).rejects.toMatchObject({ status: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    const paired = createFieldScaleClient({ apiBaseUrl: 'https://api.test', fetchImpl, receipt: () => ({ credential: 'k' }) });
    const err = await paired.wait('t', new AbortController().signal).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FieldScaleError);
    expect((err as FieldScaleError).status).toBe(404);
  });
});
