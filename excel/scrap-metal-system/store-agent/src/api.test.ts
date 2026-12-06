import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, StoreApi } from './api';

function recorder(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { calls, f };
}

test('登録は鍵を送らない・心跳と設定は X-Store-Agent-Key だけで名乗る', async () => {
  const r = recorder(200, { ok: true });
  const api = new StoreApi('https://api.test/api', r.f);
  await api.enroll('123456', 'PC');
  await api.heartbeat('term1.k', '0.2.0', {});
  await api.config('term1.k');
  const h = (i: number) => r.calls[i]!.init.headers as Record<string, string>;
  assert.equal(h(0)['X-Store-Agent-Key'], undefined);
  assert.equal(h(1)['X-Store-Agent-Key'], 'term1.k');
  assert.equal(h(2)['X-Store-Agent-Key'], 'term1.k');
  assert.equal(r.calls[0]!.url, 'https://api.test/api/store-agent/enroll');
  assert.equal(r.calls[0]!.init.redirect, 'error');
});

test('401 は「鍵が効かない」・本文の言い分を使う・届かないは 0', async () => {
  const api = new StoreApi('https://api.test/api', recorder(401, { message: '登録されていません' }).f);
  const e = await api.config('term1.k').catch(x => x as ApiError);
  assert.ok(e instanceof ApiError && e.keyRejected && e.message === '登録されていません');
  const down = new StoreApi('https://api.test/api', async () => { throw new Error('ECONNREFUSED term1.k'); });
  const e2 = await down.config('term1.k').catch(x => x as ApiError);
  assert.ok(e2 instanceof ApiError && e2.status === 0 && !e2.message.includes('term1.k'));
});
