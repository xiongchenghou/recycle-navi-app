// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import client from './client';
import { decodeOpenedShift, fieldShiftApi, FieldShiftHttpError } from './fieldShifts';

const ID = '11111111-1111-4111-8111-111111111111';
const original = client.defaults.adapter;
afterEach(() => { client.defaults.adapter = original; });

function adapter(status: number, data: unknown, seen?: { url?: string; method?: string; body?: unknown }) {
  client.defaults.adapter = async (config) => {
    if (seen) { seen.url = config.url; seen.method = config.method; seen.body = config.data; }
    const response = { data, status, statusText: '', headers: {}, config };
    if (status >= 400) {
      const err = Object.assign(new Error('x'), { isAxiosError: true, response, config });
      throw err;
    }
    return response;
  };
}

describe('外場シフト API', () => {
  it('open: POST /field-shifts に mode だけを送り、id・mode・6 桁コードを返す', async () => {
    const seen: { url?: string; method?: string; body?: unknown } = {};
    adapter(200, { id: ID, mode: 'LIVE', code: '004213', operatorId: 7 }, seen);
    expect(await fieldShiftApi.open('LIVE')).toEqual({ shiftId: ID, mode: 'LIVE', code: '004213' });
    expect(seen.url).toBe('/field-shifts');
    expect(seen.method).toBe('post');
    expect(JSON.parse(String(seen.body))).toEqual({ mode: 'LIVE' });
  });

  it('close: POST /field-shifts/{id}/close（本文なし）', async () => {
    const seen: { url?: string; method?: string } = {};
    adapter(200, '', seen);
    await fieldShiftApi.close(ID);
    expect(seen.url).toBe(`/field-shifts/${ID}/close`);
    expect(seen.method).toBe('post');
  });

  it('close: UUID でない id は送らずに拒否する（前後に余計な文字がついたものも）', async () => {
    adapter(200, '');
    await expect(fieldShiftApi.close('../x')).rejects.toBeInstanceOf(FieldShiftHttpError);
    await expect(fieldShiftApi.close(`x${ID}`)).rejects.toBeInstanceOf(FieldShiftHttpError);
    await expect(fieldShiftApi.close(`${ID}/../x`)).rejects.toBeInstanceOf(FieldShiftHttpError);
  });

  it.each([403, 404, 503])('HTTP %i は状態つきの FieldShiftHttpError にする', async (status) => {
    adapter(status, { error: 'x' });
    await expect(fieldShiftApi.open('TEST')).rejects.toMatchObject({ status });
  });

  it.each([
    [null], [{}], [{ id: 'x', mode: 'LIVE', code: '123456' }], [{ id: ID, mode: 'OTHER', code: '123456' }],
    [{ id: ID, mode: 'LIVE', code: '12345' }], [{ id: ID, mode: 'LIVE', code: '12345a' }], [{ id: ID, mode: 'LIVE', code: 123456 }],
    // 末尾の改行・前後の空白も通さない（アンカーが効いていること）
    [{ id: ID, mode: 'LIVE', code: '123456\n' }], [{ id: ID, mode: 'LIVE', code: ' 123456' }], [{ id: `${ID}\n`, mode: 'LIVE', code: '123456' }], [{ id: `x${ID}`, mode: 'LIVE', code: '123456' }], [{ id: `${ID}x`, mode: 'LIVE', code: '123456' }], [{ id: ` ${ID}`, mode: 'LIVE', code: '123456' }],
    // 6 桁を出さないのは営業の班だけ（テストの班は必ず 6 桁）
    [{ id: ID, mode: 'TEST' }], [{ id: ID, mode: 'TEST', code: null }], [{ id: ID, mode: 'LIVE', code: '' }],
  ])('形の違う応答は受け取らない（%j）', (body) => {
    expect(() => decodeOpenedShift(body)).toThrow(FieldShiftHttpError);
  });

  it('🔴「未登録の端末を通さない」がオンの営業の班は 6 桁なし（後端は code を落とす）', () => {
    expect(decodeOpenedShift({ id: ID, mode: 'LIVE' })).toEqual({ shiftId: ID, mode: 'LIVE', code: null });
    expect(decodeOpenedShift({ id: ID, mode: 'LIVE', code: null })).toEqual({ shiftId: ID, mode: 'LIVE', code: null });
  });
});
