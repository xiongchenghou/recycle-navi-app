import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeCommonRemarksReply, fetchCommonRemarks } from './fieldCommonRemarks.mjs';

const reply = (remarks) => ({ wireVersion: 'field-common-remarks/1', remarks });

test('decodes texts only, keeps the server order', () => {
  const got = decodeCommonRemarksReply(reply(['雨濡れあり', '後日精算', '袋込み']));
  assert.deepEqual(got, ['雨濡れあり', '後日精算', '袋込み']);
  assert.equal(Object.isFrozen(got), true);
  assert.deepEqual(decodeCommonRemarksReply(reply([])), []);
  assert.equal(decodeCommonRemarksReply(reply(['あ'.repeat(255)]))[0].length, 255);
});

test('any extra key, wrong version, non-string, duplicate, blank, padded, too long or more than 12 fail', () => {
  assert.throws(() => decodeCommonRemarksReply({ ...reply([]), extra: 1 }), TypeError);
  assert.throws(() => decodeCommonRemarksReply({ remarks: [] }), TypeError);
  assert.throws(() => decodeCommonRemarksReply({ wireVersion: 'field-common-remarks/2', remarks: [] }));
  assert.throws(() => decodeCommonRemarksReply(reply([{ text: '雨濡れあり' }])));
  assert.throws(() => decodeCommonRemarksReply(reply(['袋込み', '袋込み'])));
  assert.throws(() => decodeCommonRemarksReply(reply([''])));
  assert.throws(() => decodeCommonRemarksReply(reply([' 袋込み'])));
  assert.throws(() => decodeCommonRemarksReply(reply(['あ'.repeat(256)])));
  assert.throws(() => decodeCommonRemarksReply(reply(Array.from({ length: 13 }, (_, i) => `備考${i}`))));
  assert.equal(decodeCommonRemarksReply(reply(Array.from({ length: 12 }, (_, i) => `備考${i}`))).length, 12);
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
  const got = await fetchCommonRemarks(deps(fakeFetch(200, reply(['雨濡れあり']), calls)));
  assert.deepEqual(got, { ok: true, remarks: ['雨濡れあり'] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/api/field-agent/remarks');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.headers['X-Field-Key'], 'field1.key');
});

test('no key, error status, network failure and a bad reply resolve with a status', async () => {
  assert.deepEqual(await fetchCommonRemarks(deps(fakeFetch(200, reply([])), null)), { ok: false, status: 0 });
  assert.deepEqual(await fetchCommonRemarks(deps(fakeFetch(404, {}))), { ok: false, status: 404 });
  assert.deepEqual(await fetchCommonRemarks(deps(async () => { throw new Error('offline'); })), { ok: false, status: 0 });
  assert.deepEqual(await fetchCommonRemarks(deps(fakeFetch(200, { wireVersion: 'x' }))), { ok: false, status: 0 });
});

test('an aborted signal resolves as aborted', async () => {
  const ac = new AbortController();
  ac.abort();
  assert.deepEqual(await fetchCommonRemarks(deps(fakeFetch(200, reply([]))), { signal: ac.signal }), { aborted: true });
  const late = new AbortController();
  const slow = async () => { late.abort(); return { status: 200, text: async () => JSON.stringify(reply([])) }; };
  assert.deepEqual(await fetchCommonRemarks(deps(slow), { signal: late.signal }), { aborted: true });
});
