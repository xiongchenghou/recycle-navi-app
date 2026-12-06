import test from 'node:test';
import assert from 'node:assert/strict';

import { decodeFieldProducerReply, decodeFieldProducerReplyJson } from './fieldProducerReply.mjs';
const workId = '11111111-1111-1111-1111-111111111111', digest = 'a'.repeat(64);
const expected = { action: 'completeReading', requestId: 'req-1', workId, digest };
const fieldState = () => ({
  fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } },
  sourceStates: [{ lineId: 'line-1', rawLineVersion: 3, latestSourceVersion: 7,
    rawDirty: false, pendingContext: null, coreGate: 'UNADOPTED' },
  { lineId: 'removed-line', rawLineVersion: 2, latestSourceVersion: null,
    rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' }],
});
const reply = () => ({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest,
  result: { action: 'completeReading', requestId: 'req-1', workId, outcome: 'accepted', reasonCode: null,
    changed: true, cursor: { epoch: 2, seq: 7 }, affectedLines: [{ lineId: 'line-1', lineVersion: 3, fence: 2 }],
    recordedSources: [{ readingId: 'reading-1', sourceVersion: 7, grossDecimal: '55.000', deductionDecimal: '2.000', unitCode: 'kg' }],
    tombstones: null, fieldState: fieldState() } });
const query = original => ({ wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer', reply: original } });
const rejected = () => {
  const wire = reply();
  Object.assign(wire.result, { outcome: 'rejected', reasonCode: 'MASTER_CHANGED', changed: false,
    cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null });
  return wire;
};
test('accepted producer preserves precise source strings and complete historical sidecar without alias', () => {
  const wire = reply(), actual = decodeFieldProducerReply(wire, expected);
  assert.equal(actual.recordedSources[0].grossDecimal, '55.000');
  assert.equal(actual.recordedSources[0].deductionDecimal, '2.000');
  assert.equal(actual.fieldState.sourceStates[1].lineId, 'removed-line');
  wire.result.fieldState.sourceStates[0].rawDirty = true;
  assert.equal(actual.fieldState.sourceStates[0].rawDirty, false);
});
test('known query unwraps original complete write envelope, not kernel-style action result', () => {
  assert.equal(decodeFieldProducerReply(query(reply()), expected, true).outcome, 'accepted');
  assert.equal(decodeFieldProducerReply(query(rejected()), expected, true).reasonCode, 'MASTER_CHANGED');
});
test('unknown query remains the exact short outcome, no invented cursor or failed write', () => {
  const wire = query({ requestId: 'req-1', workId, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null });
  assert.deepEqual(decodeFieldProducerReply(wire, expected, true),
    { requestId: 'req-1', workId, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null });
});
test('accepted no-op preserves original cursor, source and fieldPart; no invented increment', () => {
  const wire = reply(); wire.result.changed = false;
  wire.result.recordedSources[0].sourceVersion = 4;
  assert.equal(decodeFieldProducerReply(wire, expected).cursor.seq, 7);
  assert.equal(decodeFieldProducerReply(wire, expected).changed, false);
});
test('new completed source is at ACK sequence, while no-op may replay earlier immutable source', () => {
  const wire = reply(); wire.result.recordedSources[0].sourceVersion = 6;
  assert.throws(() => decodeFieldProducerReply(wire, expected), TypeError);
});
test('correction may affect two distinct line states without dropping either sidecar', () => {
  const wire = reply(); wire.result.action = 'correctReading';
  wire.result.affectedLines.push({ lineId: 'destination', lineVersion: 1, fence: 1 });
  wire.result.fieldState.sourceStates.push({ lineId: 'destination', rawLineVersion: 1, latestSourceVersion: 7,
    rawDirty: false, pendingContext: null, coreGate: 'UNADOPTED' });
  const actual = decodeFieldProducerReply(wire, { ...expected, action: 'correctReading' });
  assert.deepEqual(actual.affectedLines.map(l => l.lineId), ['line-1', 'destination']);
  assert.equal(actual.recordedSources.length, 1);
});
test('rejected outcome preserves original digest but contains no accepted side effects', () => {
  assert.equal(decodeFieldProducerReply(rejected(), expected).outcome, 'rejected');
  const wire = rejected(); wire.result.fieldState = fieldState();
  assert.throws(() => decodeFieldProducerReply(wire, expected), TypeError);
});
test('source decimal comparison is exact beyond binary floating point and preserves zeros', () => {
  const wire = reply(); Object.assign(wire.result.recordedSources[0], { grossDecimal: '0.10000000000000000001', deductionDecimal: '0.10000000000000000000' });
  assert.equal(decodeFieldProducerReply(wire, expected).recordedSources[0].grossDecimal, '0.10000000000000000001');
  wire.result.recordedSources[0].deductionDecimal = '0.10000000000000000002';
  assert.throws(() => decodeFieldProducerReply(wire, expected), TypeError);
});
test('count-unit source accepts zero deduction, never nonzero kg-style deduction', () => {
  const wire = reply(); Object.assign(wire.result.recordedSources[0], { unitCode: '本', deductionDecimal: '0.000' });
  assert.equal(decodeFieldProducerReply(wire, expected).recordedSources[0].unitCode, '本');
  wire.result.recordedSources[0].deductionDecimal = '1';
  assert.throws(() => decodeFieldProducerReply(wire, expected), TypeError);
});
test('pending revision identifiers and CORE_LOCKED state survive readonly decoding', () => {
  const wire = reply(), s = wire.result.fieldState.sourceStates[0];
  s.coreGate = 'CORE_LOCKED'; s.pendingContext = { sourceId: 'line-1', activeAdoptionId: workId,
    pendingRevisionId: '22222222-2222-2222-2222-222222222222', pendingRawVersion: 3,
    baseCoreSlipVersion: 0, bindingId: '33333333-3333-3333-3333-333333333333', bindingVersion: 1 };
  assert.equal(decodeFieldProducerReply(wire, expected).fieldState.sourceStates[0].pendingContext.baseCoreSlipVersion, 0);
  s.pendingContext.pendingRawVersion = 2;
  assert.throws(() => decodeFieldProducerReply(wire, expected), TypeError);
});
test('removeReading and removeLine preserve distinct tombstone identities and zero line count', () => {
  for (const action of ['removeReading', 'removeLine']) {
    const wire = reply(); wire.result.action = action; wire.result.recordedSources = [];
    wire.result.tombstones = action === 'removeLine' ? { lineId: 'line-1', readingId: null, removedReadingsCount: 0 } :
      { lineId: null, readingId: 'reading-1', removedReadingsCount: 1 };
    assert.deepEqual(decodeFieldProducerReply(wire, { ...expected, action }).tombstones, wire.result.tombstones);
    wire.result.tombstones.removedReadingsCount = action === 'removeLine' ? -1 : 2;
    assert.throws(() => decodeFieldProducerReply(wire, { ...expected, action }), TypeError);
  }
});
test('mark no-op and reopen transitions retain fieldPart with distinct producer effects', () => {
  const wire = reply(); wire.result.action = 'markFieldPartCompleted'; wire.result.changed = false;
  wire.result.affectedLines = []; wire.result.recordedSources = []; wire.result.fieldState.fieldPart.status = 'complete';
  assert.equal(decodeFieldProducerReply(wire, { ...expected, action: wire.result.action }).changed, false);
  wire.result.action = 'reopenFieldPartOnNewGoods'; wire.result.changed = true;
  wire.result.affectedLines = [{ lineId: 'line-1', lineVersion: 3, fence: 2 }]; wire.result.fieldState.fieldPart.status = 'weighing';
  assert.equal(decodeFieldProducerReply(wire, { ...expected, action: wire.result.action }).fieldState.fieldPart.status, 'weighing');
  wire.result.fieldState.fieldPart.status = 'complete';
  assert.throws(() => decodeFieldProducerReply(wire, { ...expected, action: wire.result.action }), TypeError);
});
const mutations = [
  ['wrong profile', w => { w.wireVersion = 'sw-wire/1'; }],
  ['wrong original digest', w => { w.digest = 'b'.repeat(64); }],
  ['missing digest', w => { delete w.digest; }],
  ['wrong request', w => { w.result.requestId = 'req-2'; }],
  ['wrong work', w => { w.result.workId = '22222222-2222-2222-2222-222222222222'; }],
  ['wrong action', w => { w.result.action = 'correctReading'; }],
  ['unsafe cursor', w => { w.result.cursor.seq = 9007199254740992; }],
  ['zero version', w => { w.result.affectedLines[0].lineVersion = 0; }],
  ['future source', w => { w.result.recordedSources[0].sourceVersion = 8; }],
  ['decimal number instead of exact string', w => { w.result.recordedSources[0].grossDecimal = 55; }],
  ['decimal exponent string', w => { w.result.recordedSources[0].grossDecimal = '55e0'; }],
  ['missing completed source', w => { w.result.recordedSources = []; }],
  ['duplicate affected line', w => { w.result.affectedLines.push(structuredClone(w.result.affectedLines[0])); }],
  ['duplicate source state', w => { w.result.fieldState.sourceStates.push(structuredClone(w.result.fieldState.sourceStates[0])); }],
  ['missing affected state', w => { w.result.fieldState.sourceStates.shift(); }],
  ['mismatched raw version', w => { w.result.fieldState.sourceStates[0].rawLineVersion = 4; }],
  ['future fieldPart watermark', w => { w.result.fieldState.fieldPart.changedAtCursor.seq = 8; }],
  ['fake terminal role', w => { w.role = 'ADMIN'; }],
  ['unknown success gate', w => { w.result.fieldState.sourceStates[0].coreGate = 'PRINTED'; }],
  ['accessor not executed', w => { Object.defineProperty(w.result, 'requestId', { enumerable: true, get() { throw Error('getter ran'); } }); }],
];
for (const [name, mutate] of mutations) test(`reject ${name} before producer ACK`, () => {
  const wire = reply(); mutate(wire);
  assert.throws(() => decodeFieldProducerReply(wire, expected), TypeError);
});
test('query requires producer wrapper and original nested digest; short unknown cannot fake known', () => {
  const w = query(reply()); w.result.reply.digest = 'b'.repeat(64);
  assert.throws(() => decodeFieldProducerReply(w, expected, true), TypeError);
  const u = query({ requestId: 'req-2', workId, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null });
  assert.throws(() => decodeFieldProducerReply(u, expected, true), TypeError);
  u.result.reply.requestId = 'req-1'; u.result.reply.reasonCode = 'TEMPORARILY_UNAVAILABLE';
  assert.throws(() => decodeFieldProducerReply(u, expected, true), TypeError);
});
test('producer JSON uses strict shared lexical layer, never normalizes duplicate keys or exponent N', () => {
  const text = JSON.stringify(reply());
  assert.equal(decodeFieldProducerReplyJson(text, expected).recordedSources[0].grossDecimal, '55.000');
  for (const bad of [text.replace('"seq":7', '"seq":7e0'), text.replace('"seq":7', '"seq":8,"\\u0073eq":7'), `${text}{}`]) {
    assert.throws(() => decodeFieldProducerReplyJson(bad, expected), TypeError);
  }
});

// "Sent" (field part complete) locks nothing on the server: completing, correcting and removing readings are still
// accepted, and the reply then carries fieldPart.status 'complete'. Only reopenFieldPartOnNewGoods flips it to weighing.
test('accepted complete / correct / remove replies are valid while the field part is already complete', () => {
  for (const action of ['completeReading', 'correctReading', 'removeReading']) {
    const wire = reply(); wire.result.action = action; wire.result.fieldState.fieldPart.status = 'complete';
    if (action === 'removeReading') { wire.result.recordedSources = []; wire.result.tombstones = { lineId: null, readingId: 'reading-1', removedReadingsCount: 1 }; }
    const out = decodeFieldProducerReply(wire, { ...expected, action });
    assert.equal(out.fieldState.fieldPart.status, 'complete', action);
  }
});
test('reopenFieldPartOnNewGoods still has to answer weighing; markFieldPartCompleted still has to answer complete', () => {
  const reopen = reply(); reopen.result.action = 'reopenFieldPartOnNewGoods'; reopen.result.recordedSources = [];
  reopen.result.fieldState.fieldPart.status = 'complete';
  assert.throws(() => decodeFieldProducerReply(reopen, { ...expected, action: 'reopenFieldPartOnNewGoods' }), TypeError);
});

test('five-measurement ACK source accepts only complete version2 extension and rejects hidden over-deduction',()=>{
 const w=reply(),s=w.result.recordedSources[0];Object.assign(s,{measurementVersion:2,grossDecimal:'100.00',tareDecimal:'10.0',dustRateDecimal:'10.00',deductionDecimal:'81.00'});
 assert.deepEqual(decodeFieldProducerReply(w,expected).recordedSources[0],s);
 s.deductionDecimal='81.001';assert.throws(()=>decodeFieldProducerReply(w,expected),TypeError);
 s.deductionDecimal='81';for(const key of ['measurementVersion','tareDecimal','dustRateDecimal']){const bad=structuredClone(w);delete bad.result.recordedSources[0][key];assert.throws(()=>decodeFieldProducerReply(bad,expected),TypeError);}
 s.measurementVersion=3;assert.throws(()=>decodeFieldProducerReply(w,expected),TypeError);
});
