import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeUsualProductsReply, fetchUsualProducts } from './fieldUsualProducts.mjs';

const reply = (vehicle, shop = []) => ({ wireVersion: 'field-usual-products/1', vehicle, shop });
const reply2 = (vehicle, shop = []) => ({ ...reply(vehicle, shop), wireVersion: 'field-usual-products/2' });
const it = (productId, count) => ({ productId, count });
const many = n => Array.from({ length: n }, (_, i) => it(String(i + 1), 1));

test('decodes productId and count only, keeps the server order', () => {
  const got = decodeUsualProductsReply(reply([it('12', 5), it('3', 2)], [it('7', 40)]));
  assert.deepEqual(got, { vehicle: [{ productId: '12', count: 5 }, { productId: '3', count: 2 }], shop: [{ productId: '7', count: 40 }] });
  assert.equal(Object.isFrozen(got.vehicle[0]), true);
  assert.deepEqual(decodeUsualProductsReply(reply([], [])), { vehicle: [], shop: [] });
});

test('a name, amount or customer key (or any extra key) fails the whole reply', () => {
  for (const extra of ['name', 'productName', 'amount', 'customerName', 'customerId']) {
    assert.throws(() => decodeUsualProductsReply(reply([{ ...it('12', 5), [extra]: 'x' }])), TypeError, extra);
  }
  assert.throws(() => decodeUsualProductsReply({ ...reply([]), customer: 'x' }), TypeError);
});

test('wrong version, more than 6, duplicates, numeric id or bad count fail', () => {
  for (const wireVersion of ['field-usual-products/3', 'field-usual-products/', 'constructor', '__proto__', 2, undefined]) {
    assert.throws(() => decodeUsualProductsReply({ wireVersion, vehicle: [], shop: [] }), TypeError, String(wireVersion));
  }
  assert.throws(() => decodeUsualProductsReply(reply(Array.from({ length: 7 }, (_, i) => it(String(i + 1), 1)))));
  assert.throws(() => decodeUsualProductsReply(reply([], Array.from({ length: 7 }, (_, i) => it(String(i + 1), 1)))));
  assert.throws(() => decodeUsualProductsReply(reply([it('12', 5), it('12', 2)])));
  assert.throws(() => decodeUsualProductsReply(reply([{ productId: 12, count: 5 }])));
  assert.throws(() => decodeUsualProductsReply(reply([it('12', 0)])));
  assert.throws(() => decodeUsualProductsReply(reply([it('12', 1.5)])));
  assert.throws(() => decodeUsualProductsReply(reply([it('', 1)])));
});

test('/2 (asked with v=2): the shop list may carry 24, the vehicle list still 6', () => {
  const got = decodeUsualProductsReply(reply2(many(6), many(24)));
  assert.equal(got.vehicle.length, 6);
  assert.equal(got.shop.length, 24);
  assert.deepEqual(got.shop[23], { productId: '24', count: 1 });
  assert.deepEqual(decodeUsualProductsReply(reply2([], [])), { vehicle: [], shop: [] });
  assert.throws(() => decodeUsualProductsReply(reply2([], many(25))), TypeError);
  assert.throws(() => decodeUsualProductsReply(reply2(many(7), [])), TypeError);
  // /1 keeps its own limit: a /1 reply with 7 in the shop list is still a bad reply
  assert.throws(() => decodeUsualProductsReply(reply([], many(7))), TypeError);
  assert.throws(() => decodeUsualProductsReply(reply2([{ ...it('12', 5), name: 'x' }])), TypeError);
});

function fakeFetch(status, body, calls) {
  return async (url, init) => {
    calls?.push({ url, init });
    return { status, text: async () => JSON.stringify(body), body: { cancel: async () => {} } };
  };
}
const deps = (fetchImpl, credential = 'field1.key') => ({ apiBaseUrl: 'https://api.example.test/api', fetchImpl, credential: () => credential });

test('asks once with the device key and no cookies', async () => {
  const calls = [];
  const got = await fetchUsualProducts(deps(fakeFetch(200, reply([it('12', 5)], [it('7', 40)]), calls)), '0887');
  assert.deepEqual(got, { ok: true, number: '0887', vehicle: [{ productId: '12', count: 5 }], shop: [{ productId: '7', count: 40 }] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/api/field-agent/usual-products?number=0887');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.headers['X-Field-Key'], 'field1.key');
});

test('version 2 adds v=2 to the question; without it the question is unchanged', async () => {
  const calls = [];
  const got = await fetchUsualProducts(deps(fakeFetch(200, reply2([it('12', 5)], many(24)), calls)), '0887', { version: 2 });
  assert.equal(got.ok, true);
  assert.equal(got.shop.length, 24);
  assert.equal(calls[0].url, 'https://api.example.test/api/field-agent/usual-products?number=0887&v=2');
  // 版を上げる前の後端は v を読まずに /1 を返す —— それも読める（上位 6 のまま）
  const old = await fetchUsualProducts(deps(fakeFetch(200, reply([], many(6)))), '', { version: 2 });
  assert.equal(old.ok, true);
  assert.equal(old.shop.length, 6);
  for (const version of [undefined, 1, '2', 3]) {
    const plain = [];
    await fetchUsualProducts(deps(fakeFetch(200, reply([]), plain)), '0887', { version });
    assert.equal(plain[0].url, 'https://api.example.test/api/field-agent/usual-products?number=0887', String(version));
  }
});

test('blank, 0 and non-digits still ask, with no number (the shop list)', async () => {
  for (const n of ['', '0', '0000', '12345', 'abc', undefined]) {
    const calls = [];
    const got = await fetchUsualProducts(deps(fakeFetch(200, reply([], [it('7', 40)]), calls)), n);
    assert.equal(got.ok, true, String(n));
    assert.equal(got.number, '');
    assert.equal(calls[0].url, 'https://api.example.test/api/field-agent/usual-products?number=', String(n));
  }
});

test('no key, error status, network failure and a bad reply resolve with a status', async () => {
  assert.deepEqual(await fetchUsualProducts(deps(fakeFetch(200, reply([])), null), '12'), { ok: false, status: 0 });
  assert.deepEqual(await fetchUsualProducts(deps(fakeFetch(401, {})), '12'), { ok: false, status: 401 });
  assert.deepEqual(await fetchUsualProducts(deps(async () => { throw new Error('offline'); }), '12'), { ok: false, status: 0 });
  assert.deepEqual(await fetchUsualProducts(deps(fakeFetch(200, { wireVersion: 'x' })), '12'), { ok: false, status: 0 });
});

test('an aborted signal resolves as aborted', async () => {
  const ac = new AbortController();
  ac.abort();
  assert.deepEqual(await fetchUsualProducts(deps(fakeFetch(200, reply([]))), '12', { signal: ac.signal }), { aborted: true });
  const late = new AbortController();
  const slow = async () => { late.abort(); return { status: 200, text: async () => JSON.stringify(reply([])) }; };
  assert.deepEqual(await fetchUsualProducts(deps(slow), '12', { signal: late.signal }), { aborted: true });
});
