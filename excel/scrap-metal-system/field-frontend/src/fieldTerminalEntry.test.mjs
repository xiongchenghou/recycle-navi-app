import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
import {
  FIELD_ENTER_WIRE, FIELD_TERMINAL_KEY_STORAGE, FieldEnterError, createFieldEnterClient, createFieldEntry, decodeFieldEnterReply,
  localFieldTerminalKeyStore, memoryFieldTerminalKeyStore, observedJoinPorts,
} from './fieldTerminalEntry.mjs';

// 外場の固定端末の入場（D 草稿 v1・大王 2026-10-20）: 主前端 realFieldEntry.ts（#982）と同じ口・同じ読み方
const u = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const receipt = (n = 1) => ({ wireVersion: 'field-join/1', terminalId: u(n), deviceKey: 'fd_' + u(n + 1), terminalLabel: '', credential: 'field1.' + 'A'.repeat(43),
  qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: u(n), deviceKey: 'fd_' + u(n + 1), qualificationId: u(n + 2), shiftId: u(9), purpose: 'FIELD', mode: 'LIVE', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const KEY = 'term1.' + 'k'.repeat(40), KEY2 = 'term1.' + 'z'.repeat(40);
const reply = over => ({ wireVersion: FIELD_ENTER_WIRE, state: 'OPEN', codeKind: null, join: receipt(), terminalKey: null, terminalName: null, todayOnly: null, ...over });
const rejected = status => Object.assign(new Error('FIELD_HTTP_REJECTED'), { code: 'FIELD_HTTP_REJECTED', status });

function harness({ qualification, key = null } = {}) {
  const calls = { join: 0, qualification: 0, leave: 0, enter: [], code: [], enroll: [] };
  const raw = {
    async join() { calls.join++; return receipt(20); },
    async qualification(s) { calls.qualification++; if (qualification) return qualification(s); return structuredClone(s.qualification); },
    async leave() { calls.leave++; },
  };
  const observed = observedJoinPorts(raw);
  const session = createFieldPairingSession({ ports: observed.ports });
  const answers = { enter: null, code: null, enroll: null };
  const answer = route => { const a = answers[route]; if (a instanceof Error) throw a; return decodeFieldEnterReply(a); };
  const client = {
    async enter(k) { calls.enter.push(k); return answer('enter'); },
    async code(c) { calls.code.push(c); return answer('code'); },
    async enroll(c, choice, name) { calls.enroll.push([c, choice, name]); return answer('enroll'); },
  };
  const keys = memoryFieldTerminalKeyStore(key);
  const entry = createFieldEntry({ client, observed, session, keys });
  return { calls, raw, observed, session, client, keys, entry, answers };
}

test('the reply is read strictly: unknown keys, wire, states and malformed keys/names are refused', () => {
  assert.equal(decodeFieldEnterReply(reply()).state, 'OPEN');
  assert.equal(decodeFieldEnterReply(reply({ state: 'WAITING', join: null, terminalName: '外場 DT3' })).terminalName, '外場 DT3');
  assert.equal(decodeFieldEnterReply(reply({ state: 'CHOOSE', join: null, codeKind: 'REGISTER' })).codeKind, 'REGISTER');
  for (const bad of [null, [], { ...reply(), extra: 1 }, reply({ wireVersion: 'field-enter/2' }), reply({ state: 'DONE' }),
    reply({ state: 'CHOOSE', join: null }), reply({ codeKind: 'TODAY' }), reply({ join: null }), reply({ state: 'WAITING' }),
    reply({ terminalKey: 'field1.abc' }), reply({ terminalName: '' }), reply({ terminalName: 'x'.repeat(65) }), reply({ todayOnly: 'yes' })]) {
    assert.throws(() => decodeFieldEnterReply(bad), e => e instanceof FieldEnterError && e.code === 'FIELD_ENTER_INVALID', JSON.stringify(bad));
  }
  const missing = reply(); delete missing.todayOnly;
  assert.throws(() => decodeFieldEnterReply(missing));
});

test('the client posts to the API origin only, without cookies or redirects, and carries the server error code and status', async () => {
  const seen = [];
  let next = { status: 200, body: JSON.stringify(reply({ terminalKey: KEY })) };
  const client = createFieldEnterClient({ apiBaseUrl: 'https://api.example.test/some/path?x=1', fetchImpl: async (url, init) => { seen.push([url, init]); return { status: next.status, text: async () => next.body }; } });
  assert.equal((await client.enter(KEY)).terminalKey, KEY);
  await client.enroll('123456', 'REGISTER', '外場 DT3');
  assert.deepEqual(seen.map(([url]) => url), ['https://api.example.test/api/field-agent/enter', 'https://api.example.test/api/field-agent/enroll']);
  const init = seen[1][1];
  assert.equal(init.method, 'POST'); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store'); assert.equal(init.referrerPolicy, 'no-referrer');
  assert.deepEqual(JSON.parse(init.body), { code: '123456', choice: 'REGISTER', name: '外場 DT3' });
  next = { status: 409, body: JSON.stringify({ error: { code: 'DUPLICATE_NAME' } }) };
  await assert.rejects(client.enroll('123456', 'REGISTER', 'x'), e => e.code === 'DUPLICATE_NAME' && e.status === 409);
  next = { status: 502, body: '<html>' };
  await assert.rejects(client.code('123456'), e => e.code === 'FIELD_HTTP_REJECTED' && e.status === 502);
  const down = createFieldEnterClient({ apiBaseUrl: 'https://api.example.test', fetchImpl: async () => { throw new TypeError('offline'); } });
  await assert.rejects(down.code('123456'), e => e.code === 'FIELD_REQUEST_UNKNOWN' && e.status === 0);
});

test('the key lives in storage under one name; an unreadable or malformed key counts as no key and storage failures never throw', () => {
  const map = new Map(); let persisted = 0;
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
  const keys = localFieldTerminalKeyStore(storage, () => { persisted++; });
  assert.equal(keys.get(), null);
  keys.set(KEY); assert.equal(map.get(FIELD_TERMINAL_KEY_STORAGE), KEY); assert.equal(keys.get(), KEY); assert.equal(persisted, 1);
  map.set(FIELD_TERMINAL_KEY_STORAGE, 'not-a-key'); assert.equal(keys.get(), null);
  keys.clear(); assert.equal(map.has(FIELD_TERMINAL_KEY_STORAGE), false);
  const broken = localFieldTerminalKeyStore({ getItem() { throw Error('denied'); }, setItem() { throw Error('full'); }, removeItem() { throw Error('denied'); } }, () => { throw Error('no'); });
  assert.equal(broken.get(), null); broken.set(KEY); broken.clear();
  assert.equal(localFieldTerminalKeyStore(null).get(), null);
});

test('a registered device enters with its key: the reply receipt goes to the same session without a second join on the wire', async () => {
  const h = harness({ key: KEY });
  h.answers.enter = reply({ terminalName: '外場 DT3' });
  assert.deepEqual(await h.entry.enterWithKey(), { kind: 'joined', registered: null });
  assert.deepEqual(h.calls.enter, [KEY]);
  assert.equal(h.calls.join, 0, 'the staged receipt answers the join; nothing else is sent');
  assert.equal(h.calls.qualification, 1, 'the qualification is still checked as before');
  assert.equal(h.session.getSnapshot().status, 'paired');
  // the next pairing goes to the backend again (the staged receipt is used once)
  h.session.invalidate();
  await h.session.pair('123456');
  assert.equal(h.calls.join, 1);
});

test('before 営業開始 the key entry waits; without a key it is not registered; a 401 forgets the key; anything else retries', async () => {
  const h = harness({ key: KEY });
  h.answers.enter = reply({ state: 'WAITING', join: null, terminalName: '外場 DT3' });
  assert.deepEqual(await h.entry.enterWithKey(), { kind: 'waiting', name: '外場 DT3', registered: null });
  assert.equal(h.session.getSnapshot().status, 'idle');
  h.answers.enter = new FieldEnterError('FIELD_HTTP_REJECTED', 503);
  assert.deepEqual(await h.entry.enterWithKey(), { kind: 'retry' });
  assert.equal(h.keys.get(), KEY);
  h.answers.enter = new FieldEnterError('NOT_REGISTERED', 401);
  assert.deepEqual(await h.entry.enterWithKey(), { kind: 'notRegistered' });
  assert.equal(h.keys.get(), null); assert.equal(h.entry.hasKey(), false);
  assert.deepEqual(await h.entry.enterWithKey(), { kind: 'notRegistered' });
  assert.equal(h.calls.enter.length, 3, 'no key, no request');
});

test('a 6-digit code: a registration code asks how to use the device; a shift code enters as before and keeps no key', async () => {
  const h = harness();
  h.answers.code = reply({ state: 'CHOOSE', join: null, codeKind: 'REGISTER' });
  assert.deepEqual(await h.entry.code('123456'), { kind: 'choose', codeKind: 'REGISTER' });
  h.answers.code = reply({ state: 'CHOOSE', join: null, codeKind: 'TODAY' });
  assert.deepEqual(await h.entry.code('123456'), { kind: 'choose', codeKind: 'TODAY' });
  assert.equal(h.session.getSnapshot().status, 'idle');
  h.answers.code = reply();
  assert.deepEqual(await h.entry.code('654321'), { kind: 'joined', registered: null });
  assert.equal(h.keys.get(), null);
  assert.equal(h.session.getSnapshot().status, 'paired');
});

test('registering keeps the key before anything else and reports the registered name; a later qualification failure keeps the key', async () => {
  const h = harness();
  h.answers.enroll = reply({ terminalKey: KEY, terminalName: '外場 DT3' });
  assert.deepEqual(await h.entry.enroll('123456', 'REGISTER', '外場 DT3'), { kind: 'joined', registered: '外場 DT3' });
  assert.deepEqual(h.calls.enroll, [['123456', 'REGISTER', '外場 DT3']]);
  assert.equal(h.keys.get(), KEY);
  const g = harness({ qualification: async () => { throw rejected(503); } });
  g.answers.enroll = reply({ terminalKey: KEY2, terminalName: '外場 予備' });
  assert.deepEqual(await g.entry.enroll('123456', 'REGISTER', '外場 予備'), { kind: 'unknown' }, 'the code was used: the result is unknown, never retried with it');
  assert.equal(g.keys.get(), KEY2, 'the registration itself is done');
  const k = harness({ key: KEY, qualification: async () => { throw rejected(503); } });
  k.answers.enter = reply();
  assert.deepEqual(await k.entry.enterWithKey(), { kind: 'retry' }, 'the key may be used again on the next try');
  const w = harness();
  w.answers.enroll = reply({ state: 'WAITING', join: null, terminalKey: KEY, terminalName: '外場 DT3' });
  assert.deepEqual(await w.entry.enroll('123456', 'REGISTER', '外場 DT3'), { kind: 'waiting', name: '外場 DT3', registered: '外場 DT3' });
});

test('code and registration failures map to what the page can say', async () => {
  const h = harness();
  const cases = [
    [new FieldEnterError('DUPLICATE_NAME', 409), 'nameTaken'], [new FieldEnterError('INVALID_NAME', 400), 'nameInvalid'],
    [new FieldEnterError('TODAY_ONLY_CODE', 403), 'todayOnlyCode'], [new FieldEnterError('FIELD_HTTP_REJECTED', 429), 'locked'],
    [new FieldEnterError('FIELD_HTTP_REJECTED', 404), 'bad'], [new FieldEnterError('FIELD_HTTP_REJECTED', 400), 'bad'],
    [new FieldEnterError('FIELD_HTTP_REJECTED', 408), 'unknown'], [new FieldEnterError('FIELD_HTTP_REJECTED', 500), 'unknown'],
    [new FieldEnterError('FIELD_REQUEST_UNKNOWN', 0), 'unknown'], [new FieldEnterError('FIELD_ENTER_INVALID', 200), 'unknown'], [new Error('boom'), 'unknown'],
  ];
  for (const [error, kind] of cases) {
    h.answers.enroll = error; h.answers.code = error;
    assert.equal((await h.entry.enroll('123456', 'REGISTER', 'x')).kind, kind, `${error.code}/${error.status}`);
    assert.equal((await h.entry.code('123456')).kind, kind, `${error.code}/${error.status}`);
  }
  assert.equal(h.keys.get(), null);
});

test('⑩ registering while connected today-only keeps the current connection and its work (no new join, no invalidation)', async () => {
  const h = harness();
  h.answers.code = reply();
  await h.entry.code('111111');
  const before = h.session.getSnapshot();
  h.answers.enroll = reply({ terminalKey: KEY, terminalName: '外場 DT3', join: receipt(40) });
  assert.deepEqual(await h.entry.enroll('222222', 'REGISTER', '外場 DT3'), { kind: 'joined', registered: '外場 DT3' });
  assert.equal(h.session.getSnapshot(), before, 'same snapshot: not invalidated, not re-paired');
  assert.equal(h.calls.qualification, 1);
  assert.equal(h.keys.get(), KEY);
});

test('a closed shift / removed device (qualification 401) is left and forgotten; a network failure is never mistaken for it', async () => {
  let status = 200;
  const h = harness({ qualification: async s => { if (status !== 200) throw rejected(status); return structuredClone(s.qualification); } });
  h.answers.code = reply();
  await h.entry.code('111111');
  assert.equal(h.session.getSnapshot().status, 'paired');
  status = 503;
  assert.equal(await h.entry.recoverEnded(), false);
  assert.equal(h.calls.leave, 0); assert.equal(h.session.getSnapshot().status, 'paired');
  status = 401;
  assert.equal(await h.entry.recoverEnded(), true);
  assert.equal(h.calls.leave, 1, 'the backend leave also accepts a closed shift');
  assert.equal(h.session.getSnapshot().status, 'idle');
  assert.equal(await h.entry.recoverEnded(), false, 'nothing left to check');
});

test('when opening the page the failed qualification answer itself says whether the shift closed (no second check)', async () => {
  let status = 401;
  const h = harness({ qualification: async () => { throw rejected(status); } });
  h.answers.code = reply();
  assert.deepEqual(await h.entry.code('111111'), { kind: 'unknown' });
  assert.equal(h.session.getSnapshot().error, 'FIELD_QUALIFICATION_FAILED');
  const asked = h.calls.qualification;
  assert.equal(await h.entry.recoverEnded({ fromRestore: true }), true);
  assert.equal(h.calls.qualification, asked);
  assert.equal(h.session.getSnapshot().status, 'idle');
  status = 500;
  const g = harness({ qualification: async () => { throw rejected(status); } });
  g.answers.code = reply();
  await g.entry.code('111111');
  assert.equal(await g.entry.recoverEnded({ fromRestore: true }), false);
  assert.equal(g.calls.leave, 0);
  assert.equal(g.session.getSnapshot().error, 'FIELD_QUALIFICATION_FAILED', 'the existing recovery panel stays in charge');
});
