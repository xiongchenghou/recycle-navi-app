import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
import { openFieldQualificationStore } from './fieldQualificationStore.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const original = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`, terminalLabel: '',
  credential: `field1.${'A'.repeat(43)}`, qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL',
    principalId: id(1), deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4), purpose: 'FIELD', mode: 'TEST',
    credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const rejection = (code, status) => Object.assign(new Error(code), { code, ...(status === undefined ? {} : { status }) });
async function harness(t, idb = makeIdbDouble(), join) {
  const store = await openFieldQualificationStore({ apiBaseUrl: 'https://example.test/api', indexedDB: idb });
  t.after(() => store.close()); const calls = { join: 0 };
  const ports = { join: async code => { calls.join++; return join ? join(code, calls.join) : original(); },
    qualification: async r => r.qualification, leave: async () => {} };
  const session = createFieldPairingSession({ ports, qualificationStore: store, allocateClientSessionKey: () => 'private-key',
    createWorkClient: () => ({ prepare() {}, send() {}, queryOutcome() {}, readSnapshotV2() {} }) });
  return { store, idb, calls, session };
}

// The server answered that it did not issue anything (wrong or expired code): nothing was created, so the terminal must
// be able to pair again instead of being locked behind a quarantine row that only clearing site data removes.
test('an explicit join rejection returns to a pairable state; the next correct code pairs', async t => {
  const h = await harness(t, makeIdbDouble(), (_, n) => { if (n === 1) throw rejection('FIELD_HTTP_REJECTED', 403); return original(); });
  await assert.rejects(h.session.pair('111111'), { code: 'FIELD_PAIRING_FAILED' });
  assert.equal((await h.store.read()).phase, 'revoked');
  await h.session.pair('222222');
  assert.equal(h.session.getSnapshot().status, 'paired');
  assert.equal(h.calls.join, 2);
});

test('after an explicit rejection a reloaded page restores to idle and can pair', async t => {
  const first = await harness(t, makeIdbDouble(), () => { throw rejection('FIELD_HTTP_REJECTED', 404); });
  await assert.rejects(first.session.pair('111111'));
  const next = await harness(t, first.idb);
  await next.session.restore();
  assert.equal(next.session.getSnapshot().status, 'idle');
  await next.session.pair('222222');
  assert.equal(next.session.getSnapshot().status, 'paired');
});

for (const [name, error] of [['lost response', rejection('FIELD_REQUEST_UNKNOWN')], ['server error', rejection('FIELD_HTTP_REJECTED', 503)],
  ['request timeout', rejection('FIELD_HTTP_REJECTED', 408)], ['unreadable 200 body', rejection('FIELD_RECEIPT_INVALID')]]) {
  test(`${name} may have issued a terminal, so it stays quarantined and never pairs another`, async t => {
    const h = await harness(t, makeIdbDouble(), () => { throw error; });
    await assert.rejects(h.session.pair('111111'));
    assert.equal((await h.store.read()).phase, 'pairing-unknown');
    await assert.rejects(h.session.pair('222222'));
    assert.equal(h.calls.join, 1);
  });
}

test('abandonPairing only releases an unknown pairing that issued nothing, at the expected revision', async t => {
  const h = await harness(t), who = { reason: 'JOIN_REFUSED', at: 1 };
  const pending = await h.store.beginPairing({ clientSessionKey: 'k' });
  await assert.rejects(h.store.abandonPairing({ expectedRevision: pending.revision + 1, ...who }), { code: 'FIELD_QUALIFICATION_STORE_CONFLICT' });
  const released = await h.store.abandonPairing({ expectedRevision: pending.revision, ...who });
  assert.equal(released.phase, 'revoked'); assert.equal(released.clientSessionKey, null);
  const again = await h.store.beginPairing({ clientSessionKey: 'k2' });
  const issued = await h.store.rememberIssued({ expectedRevision: again.revision, receipt: original() });
  await assert.rejects(h.store.abandonPairing({ expectedRevision: issued.revision, ...who }), { code: 'FIELD_QUALIFICATION_STORE_CONFLICT' });
  assert.equal((await h.store.read()).phase, 'issued-unverified');
});

// A join whose outcome is unknown may have issued a terminal. The page quarantines it; a person at the device can, after an
// explicit confirmation naming themselves, abandon the pairing. The abandonment is recorded and never deletes anything.
test('an unknown join is shown as its own state, not as a plain failure', async t => {
  const h = await harness(t, makeIdbDouble(), () => { throw rejection('FIELD_REQUEST_UNKNOWN'); });
  await assert.rejects(h.session.pair('111111'), { code: 'FIELD_PAIRING_UNKNOWN' });
  assert.equal(h.session.getSnapshot().error, 'FIELD_PAIRING_UNKNOWN');
  const reloaded = await harness(t, h.idb);
  await assert.rejects(reloaded.session.restore(), { code: 'FIELD_PAIRING_UNKNOWN' });
});

test('a confirmed abandon returns an unknown pairing to idle and the page can pair again', async t => {
  let n = 0;
  const h = await harness(t, makeIdbDouble(), () => { if (++n === 1) throw rejection('FIELD_REQUEST_UNKNOWN'); return original(); });
  await assert.rejects(h.session.pair('111111'));
  await h.session.abandonPairing();
  assert.equal(h.session.getSnapshot().status, 'idle');
  assert.equal((await h.store.read()).phase, 'revoked');
  await h.session.pair('222222');
  assert.equal(h.session.getSnapshot().status, 'paired');
});

test('abandoning leaves a durable audit record: why, when and the previous state; the quarantine row itself is not deleted', async t => {
  const h = await harness(t, makeIdbDouble(), () => { throw rejection('FIELD_REQUEST_UNKNOWN'); });
  await assert.rejects(h.session.pair('111111'));
  const before = await h.store.read();
  await h.session.abandonPairing();
  const audit = await h.store.readAudit();
  assert.equal(audit.length, 1);
  assert.equal(audit[0].event, 'PAIRING_ABANDONED'); assert.equal(audit[0].origin, 'https://example.test');
  assert.equal(audit[0].reason, 'PAIRING_UNKNOWN_ABANDONED'); assert.ok(Number.isSafeInteger(audit[0].at));
  assert.equal(audit[0].previousRevision, before.revision);
});

test('abandonPairing refuses anything that is not an unknown pairing', async t => {
  const idle = await harness(t);
  await assert.rejects(idle.session.abandonPairing(), { code: 'FIELD_ABANDON_REFUSED' });
  const paired = await harness(t); await paired.session.pair('123456');
  await assert.rejects(paired.session.abandonPairing(), { code: 'FIELD_ABANDON_REFUSED' });
  assert.equal(paired.session.getSnapshot().status, 'paired');
});
