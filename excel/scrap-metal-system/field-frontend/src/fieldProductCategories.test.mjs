import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeProductCategoriesReply, fetchProductCategories } from './fieldProductCategories.mjs';

const reply = (categories) => ({ wireVersion: 'field-product-categories/1', categories });
const c = (name, color = '') => ({ name, color });

test('decodes name and color only, keeps the server order', () => {
  const got = decodeProductCategoriesReply(reply([c('★お気に入り', '#b45309'), c('真鍮・砲金'), c('未分類', '#64748b')]));
  assert.deepEqual(got, [{ name: '★お気に入り', color: '#b45309' }, { name: '真鍮・砲金', color: '' }, { name: '未分類', color: '#64748b' }]);
  assert.equal(Object.isFrozen(got[0]), true);
  assert.deepEqual(decodeProductCategoriesReply(reply([])), []);
});

test('any extra key, wrong version, duplicate or blank name, bad color or more than 64 fail', () => {
  assert.throws(() => decodeProductCategoriesReply(reply([{ ...c('鉄類'), id: 1 }])), TypeError);
  assert.throws(() => decodeProductCategoriesReply({ ...reply([]), products: [] }), TypeError);
  assert.throws(() => decodeProductCategoriesReply({ wireVersion: 'field-product-categories/2', categories: [] }));
  assert.throws(() => decodeProductCategoriesReply(reply([c('鉄類'), c('鉄類')])));
  assert.throws(() => decodeProductCategoriesReply(reply([c('')])));
  assert.throws(() => decodeProductCategoriesReply(reply([c(' 鉄類')])));
  assert.throws(() => decodeProductCategoriesReply(reply([c('鉄類', 'red')])));
  assert.throws(() => decodeProductCategoriesReply(reply([c('鉄類', '#ABCDEF')])));
  assert.throws(() => decodeProductCategoriesReply(reply([{ name: '鉄類' }])));
  assert.throws(() => decodeProductCategoriesReply(reply(Array.from({ length: 65 }, (_, i) => c(`分類${i}`)))));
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
  const got = await fetchProductCategories(deps(fakeFetch(200, reply([c('鉄類', '#475569')]), calls)));
  assert.deepEqual(got, { ok: true, categories: [{ name: '鉄類', color: '#475569' }] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/api/field-agent/product-categories');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.headers['X-Field-Key'], 'field1.key');
});

test('no key, error status, network failure and a bad reply resolve with a status', async () => {
  assert.deepEqual(await fetchProductCategories(deps(fakeFetch(200, reply([])), null)), { ok: false, status: 0 });
  assert.deepEqual(await fetchProductCategories(deps(fakeFetch(404, {}))), { ok: false, status: 404 });
  assert.deepEqual(await fetchProductCategories(deps(async () => { throw new Error('offline'); })), { ok: false, status: 0 });
  assert.deepEqual(await fetchProductCategories(deps(fakeFetch(200, { wireVersion: 'x' }))), { ok: false, status: 0 });
});

test('an aborted signal resolves as aborted', async () => {
  const ac = new AbortController();
  ac.abort();
  assert.deepEqual(await fetchProductCategories(deps(fakeFetch(200, reply([]))), { signal: ac.signal }), { aborted: true });
  const late = new AbortController();
  const slow = async () => { late.abort(); return { status: 200, text: async () => JSON.stringify(reply([])) }; };
  assert.deepEqual(await fetchProductCategories(deps(slow), { signal: late.signal }), { aborted: true });
});
