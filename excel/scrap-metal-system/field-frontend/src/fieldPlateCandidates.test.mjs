import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePlateCandidatesReply, fetchPlateCandidates } from './fieldPlateCandidates.mjs';

const reply = (items) => ({ wireVersion: 'field-plate-candidates/1', items });
const it = (region, cls, kana, number = '1234') => ({ number, region, class: cls, kana });

test('decodes plate parts only, keeps order, blank parts become null', () => {
  const got = decodePlateCandidatesReply(reply([it('高崎', '500', 'さ'), it('群馬', '300', '')]), '1234');
  assert.deepEqual(got, [
    { number: '1234', region: '高崎', class: '500', kana: 'さ' },
    { number: '1234', region: '群馬', class: '300', kana: null },
  ]);
  assert.equal(Object.isFrozen(got[0]), true);
  assert.deepEqual(decodePlateCandidatesReply(reply([]), '1234'), []);
});

test('a customer field (or any extra key) fails the whole reply', () => {
  for (const extra of ['name', 'customerName', 'address', 'phone', 'customerId', 'lastSeenDate']) {
    assert.throws(() => decodePlateCandidatesReply(reply([{ ...it('高崎', '500', 'さ'), [extra]: 'x' }]), '1234'), TypeError, extra);
  }
  assert.throws(() => decodePlateCandidatesReply({ ...reply([]), customers: [] }, '1234'), TypeError);
});

test('wrong version, wrong number, blank, duplicate or more than 8 items fail', () => {
  assert.throws(() => decodePlateCandidatesReply({ wireVersion: 'field-plate-candidates/2', items: [] }, '1234'));
  assert.throws(() => decodePlateCandidatesReply(reply([it('高崎', '500', 'さ', '9999')]), '1234'));
  assert.throws(() => decodePlateCandidatesReply(reply([it('', '', '')]), '1234'));
  assert.throws(() => decodePlateCandidatesReply(reply([it('高崎', '500', 'さ'), it('高崎', '500', 'さ')]), '1234'));
  assert.throws(() => decodePlateCandidatesReply(reply(Array.from({ length: 9 }, (_, i) => it(`地${i}`, '500', 'さ'))), '1234'));
  assert.throws(() => decodePlateCandidatesReply(reply([{ ...it('高崎', '500', 'さ'), class: 500 }]), '1234'));
});

function fakeFetch(status, body, calls) {
  return async (url, init) => {
    calls?.push({ url, init });
    return { status, text: async () => JSON.stringify(body), body: { cancel: async () => {} } };
  };
}
const deps = (fetchImpl, credential = 'field1.key') => ({ apiBaseUrl: 'https://api.example.test/api', fetchImpl, credential: () => credential });

test('asks once with the device key and no cookies, and carries the number back', async () => {
  const calls = [];
  const got = await fetchPlateCandidates(deps(fakeFetch(200, reply([it('高崎', '500', 'さ')]), calls)), '1234');
  assert.deepEqual(got, { ok: true, number: '1234', items: [{ number: '1234', region: '高崎', class: '500', kana: 'さ' }] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/api/field-agent/plate-candidates?number=1234');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.headers['X-Field-Key'], 'field1.key');
});

test('blank, 0 and non-digits never ask', async () => {
  for (const n of ['', '0', '12345', 'abc']) {
    const calls = [];
    const got = await fetchPlateCandidates(deps(fakeFetch(200, reply([]), calls)), n);
    assert.deepEqual(got, { ok: true, items: [], number: n });
    assert.equal(calls.length, 0, n);
  }
});

test('failures resolve to ok:false with a status, never reject', async () => {
  assert.deepEqual(await fetchPlateCandidates(deps(fakeFetch(401, {})), '1234'), { ok: false, status: 401 });
  assert.deepEqual(await fetchPlateCandidates(deps(fakeFetch(200, { wireVersion: 'x', items: [] })), '1234'), { ok: false, status: 0 });
  assert.deepEqual(await fetchPlateCandidates(deps(async () => { throw new Error('net'); }), '1234'), { ok: false, status: 0 });
  assert.deepEqual(await fetchPlateCandidates(deps(fakeFetch(200, reply([])), null), '1234'), { ok: false, status: 0 });
});

test('an aborted request says aborted (the caller drops it silently)', async () => {
  const ac = new AbortController();
  ac.abort();
  assert.deepEqual(await fetchPlateCandidates(deps(fakeFetch(200, reply([]))), '1234', { signal: ac.signal }), { aborted: true });
  const late = new AbortController();
  const slow = async () => { late.abort(); throw new DOMException('aborted', 'AbortError'); };
  assert.deepEqual(await fetchPlateCandidates(deps(slow), '1234', { signal: late.signal }), { aborted: true });
});
