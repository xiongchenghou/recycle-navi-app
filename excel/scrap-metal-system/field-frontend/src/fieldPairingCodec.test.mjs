import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeFieldQualification, decodeFieldJoinReceipt } from './fieldPairingCodec.mjs';
const uuid = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const qualification = () => ({ wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL',
  principalId: uuid(1), deviceKey: `fd_${uuid(2)}`, qualificationId: uuid(3), shiftId: uuid(4),
  purpose: 'FIELD', mode: 'LIVE', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null });
// Explicit synthetic 32-byte all-zero token for format tests only; never a real credential.
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: uuid(1), deviceKey: `fd_${uuid(2)}`,
  terminalLabel: '', credential: `field1.${'A'.repeat(43)}`, qualification: qualification() });
test('accept exact qualification/receipt, both modes, empty label, UUID without version restriction', () => {
  for (const mode of ['LIVE', 'TEST']) {
    const q = qualification(); q.mode = mode;
    assert.deepEqual(decodeFieldQualification(q), q);
    const r = receipt(); r.qualification = q;
    assert.deepEqual(decodeFieldJoinReceipt(r), r);
  }
});
test('reject OCR/STAFF domains, wrong versions and enums', () => {
  for (const [key, value] of [['principalKind','STAFF'],['principalKind','OCR'],['purpose','OCR'],
    ['wireVersion','sw-wire/1'],['mode','live'],['mode','OTHER'],['terminalState','REVOKED'],['shiftState','CLOSED']]) {
    const q = qualification(); q[key] = value; assert.throws(() => decodeFieldQualification(q));
  }
  const r = receipt(); r.wireVersion = 'counter-join/1'; assert.throws(() => decodeFieldJoinReceipt(r));
});
test('every qualification and join property is required, unknown/symbol/accessor keys reject', () => {
  for (const key of Object.keys(qualification())) { const q = qualification(); delete q[key]; assert.throws(() => decodeFieldQualification(q)); }
  for (const key of Object.keys(receipt())) { const r = receipt(); delete r[key]; assert.throws(() => decodeFieldJoinReceipt(r)); }
  for (const decode of [decodeFieldQualification, decodeFieldJoinReceipt]) {
    const v = decode === decodeFieldQualification ? qualification() : receipt();
    assert.throws(() => decode({ ...v, actorId: 'fake' }));
    assert.throws(() => decode({ ...v, [Symbol('extra')]: true }));
    const getter = { ...v }; Object.defineProperty(getter, 'wireVersion', { get() { throw Error('getter must not run'); }, enumerable: true });
    assert.throws(() => decode(getter), /field pairing/);
  }
});
test('explicit null expiry required; no client TTL or date coercion', () => {
  for (const expiresAtMs of [undefined, 0, 1, 'null', '2026-10-03', false]) {
    assert.throws(() => decodeFieldQualification({ ...qualification(), expiresAtMs }));
  }
});
test('credentialRevision safe positive integer boundaries, no conversion', () => {
  for (const credentialRevision of [1, Number.MAX_SAFE_INTEGER]) {
    assert.equal(decodeFieldQualification({ ...qualification(), credentialRevision }).credentialRevision, credentialRevision);
  }
  for (const credentialRevision of [0, -0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '1', 1n, null]) {
    assert.throws(() => decodeFieldQualification({ ...qualification(), credentialRevision }));
  }
});
test('UUID canonical shape and fd prefix; no trim, uppercase, coercion or invented version check', () => {
  for (const key of ['principalId','qualificationId','shiftId']) {
    for (const value of [' '+uuid(1), uuid(1)+' ', 'ABCDEFAB-0000-0000-0000-000000000000', '1', null, 1]) {
      assert.throws(() => decodeFieldQualification({ ...qualification(), [key]: value }));
    }
  }
  for (const deviceKey of [uuid(2), `pc_${uuid(2)}`, `fd_${uuid(2)} `, 'fd_bad']) {
    assert.throws(() => decodeFieldQualification({ ...qualification(), deviceKey }));
  }
});
test('join nested terminal/device binding must match', () => {
  const terminalMismatch = receipt(); terminalMismatch.qualification.principalId = uuid(9);
  assert.throws(() => decodeFieldJoinReceipt(terminalMismatch));
  const deviceMismatch = receipt(); deviceMismatch.qualification.deviceKey = `fd_${uuid(9)}`;
  assert.throws(() => decodeFieldJoinReceipt(deviceMismatch));
});
test('canonical 32-byte base64url credential; wrong prefix/length/padding/low bits rejected', () => {
  for (const credential of [`field1.${'A'.repeat(42)}8`, `field1.${'A'.repeat(42)}_`]) {
    const r = receipt(); r.credential = credential;
    if (credential.endsWith('_')) assert.throws(() => decodeFieldJoinReceipt(r));
    else assert.equal(decodeFieldJoinReceipt(r).credential, credential);
  }
  for (const credential of ['counter-key', `field2.${'A'.repeat(43)}`, `field1.${'A'.repeat(42)}`,
    `field1.${'A'.repeat(44)}`, `field1.${'A'.repeat(43)}=`, `field1.${'A'.repeat(42)}B`, `field1.${'+'.repeat(43)}`, null]) {
    assert.throws(() => decodeFieldJoinReceipt({ ...receipt(), credential }));
  }
});
test('label exact UTF8 bytes includes empty/space; multibyte boundary rejects overflow', () => {
  for (const terminalLabel of ['', ' ', 'a'.repeat(64), '界'.repeat(21)+'a', '😀'.repeat(16)]) {
    assert.equal(decodeFieldJoinReceipt({ ...receipt(), terminalLabel }).terminalLabel, terminalLabel);
  }
  for (const terminalLabel of ['a'.repeat(65), '界'.repeat(22), '😀'.repeat(16)+'a', '\ud800', '\udc00', 1, null]) {
    assert.throws(() => decodeFieldJoinReceipt({ ...receipt(), terminalLabel }));
  }
});
test('decoder does not mutate inputs and returned nested value does not alias input', () => {
  const r = receipt(), before = structuredClone(r), decoded = decodeFieldJoinReceipt(r);
  assert.deepEqual(r, before); decoded.qualification.mode = 'TEST'; assert.deepEqual(r, before);
  const q = qualification(), qBefore = structuredClone(q), qDecoded = decodeFieldQualification(q);
  qDecoded.mode = 'TEST'; assert.deepEqual(q, qBefore);
});
test('null/array/class instances reject without copying hidden caller fields', () => {
  for (const decode of [decodeFieldJoinReceipt, decodeFieldQualification]) {
    for (const value of [null, [], new Date(), 'value', 1]) assert.throws(() => decode(value));
  }
});
