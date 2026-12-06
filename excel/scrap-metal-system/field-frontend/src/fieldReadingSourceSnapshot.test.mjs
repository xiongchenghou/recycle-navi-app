import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeFieldReadingSourceSnapshot, decodeFieldReadingSourceSnapshotJson } from './fieldReadingSourceSnapshot.mjs';
const workId = '11111111-1111-1111-1111-111111111111';
const expected = { workId, minCursor: { epoch: 2, seq: 20 } };
function fixture() {
  const readings = Object.fromEntries(['A', 'B', 'C', 'D'].map(readingId => [readingId, {
    inputs: { itemId: '9007199254740993', unitCode: 'kg', weight: '1000.', deductionWeight: '\u0000錯' },
    recorded: readingId === 'C' ? null : { readingId, value: readingId === 'A' ? 53 : readingId === 'B' ? 10 : 8, unitCode: 'kg', source: 'small' },
    createdByRequestId: null,
  }]));
  const source = (sourceVersion, grossDecimal, deductionDecimal) => ({ sourceVersion, sourceEpoch: 1,
    sourceLineId: 'prior-line', sourceLineVersion: 4, productId: '9007199254740993', source: 'small',
    unitCode: 'kg', masterRevision: 'a'.repeat(64), grossDecimal, deductionDecimal });
  return { wireVersion: 'field-producer/1', kind: 'snapshotV2', result: {
    workId, atCursor: { epoch: 2, seq: 20 }, kernel: { wireVersion: 'sw-wire/1', kind: 'snapshot', result: {
      workId, cursor: { epoch: 2, seq: 20 }, state: { workId, epoch: 2, seq: 20, lifecycle: 'open',
        lines: { line: { lineId: 'line', version: 9, fence: 3, readings } }, deletedLineIds: ['prior-line'], deletedReadingIds: [] },
      summary: { workId, callDate: '2026-10-03', callNumber: 1, plate: { number: '0', region: null, class: null, kana: null },
        vehicleHint: null, lifecycle: 'open', epoch: 2, seq: 20 },
      leases: [{ lineId: 'line', held: false, holderRef: null, expiresAtMs: null }], leaseAsOfMs: 1000,
    } }, fieldState: { fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 1, seq: 1 } }, sourceStates: [
      { lineId: 'line', rawLineVersion: 9, latestSourceVersion: 13, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' },
      { lineId: 'prior-line', rawLineVersion: 4, latestSourceVersion: 13, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' },
    ] }, readingSources: [
      { lineId: 'line', readingId: 'A', currentLineVersion: 9, sourceStatus: 'AUTHORITATIVE', recordedSource: source(11, '55.000', '2.000') },
      { lineId: 'line', readingId: 'B', currentLineVersion: 9, sourceStatus: 'AUTHORITATIVE', recordedSource: source(13, '12.0', '2.0') },
      { lineId: 'line', readingId: 'C', currentLineVersion: 9, sourceStatus: 'UNRECORDED', recordedSource: null },
      { lineId: 'line', readingId: 'D', currentLineVersion: 9, sourceStatus: 'UNAVAILABLE', recordedSource: null },
    ],
  } };
}
test('v2 restores each immutable source, never line max/current raw/net or current line version', () => {
  const w = fixture(), out = decodeFieldReadingSourceSnapshot(w, expected);
  assert.equal(out.readingSources[0].recordedSource.sourceVersion, 11);
  assert.equal(out.readingSources[1].recordedSource.sourceVersion, 13);
  assert.equal(out.readingSources[0].recordedSource.grossDecimal, '55.000');
  assert.equal(out.readingSources[0].recordedSource.deductionDecimal, '2.000');
  assert.equal(out.readingSources[0].recordedSource.productId, '9007199254740993');
  assert.equal(out.readingSources[0].recordedSource.sourceLineId, 'prior-line');
  assert.equal(out.readingSources[0].recordedSource.sourceLineVersion, 4);
  assert.equal(out.readingSources[0].currentLineVersion, 9);
  w.result.readingSources[0].recordedSource.grossDecimal = '0';
  assert.equal(out.readingSources[0].recordedSource.grossDecimal, '55.000');
});
test('UNRECORDED and UNAVAILABLE preserve explicit null and old truck read view without guessing', () => {
  const w = fixture(); w.result.kernel.result.state.lines.line.readings.D.recorded.source = 'truck';
  const out = decodeFieldReadingSourceSnapshot(w, expected);
  assert.equal(out.readingSources[2].sourceStatus, 'UNRECORDED');
  assert.equal(out.readingSources[2].recordedSource, null);
  assert.equal(out.readingSources[3].sourceStatus, 'UNAVAILABLE');
  assert.equal(out.readingSources[3].recordedSource, null);
});
test('exact decimal difference converts once to legacy Double, not separate binary gross/deduction subtraction', () => {
  const w = fixture(), a = w.result.readingSources[0].recordedSource;
  a.grossDecimal = '0.300'; a.deductionDecimal = '0.100'; w.result.kernel.result.state.lines.line.readings.A.recorded.value = 0.2;
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources[0].recordedSource.grossDecimal, '0.300');
  w.result.kernel.result.state.lines.line.readings.A.recorded.value = 0.3 - 0.1;
  assert.throws(() => decodeFieldReadingSourceSnapshot(w, expected), TypeError);
});
test('complete empty reading collection and positive Long maximum survive without invented source', () => {
  const w = fixture(); w.result.readingSources[0].recordedSource.productId = '9223372036854775807';
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources[0].recordedSource.productId, '9223372036854775807');
  w.result.kernel.result.state.lines.line.readings = {}; w.result.readingSources = [];
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources.length, 0);
});
const mutations = [
  ['wrong profile', w => { w.wireVersion = 'sw-wire/1'; }],
  ['silent v1 fallback', w => { w.kind = 'snapshot'; }],
  ['extra private sidecar', w => { w.result.customer = {}; }],
  ['missing reading row', w => { w.result.readingSources.pop(); }],
  ['duplicate reading row', w => { w.result.readingSources[1] = structuredClone(w.result.readingSources[0]); }],
  ['unsorted complete rows', w => { w.result.readingSources.reverse(); }],
  ['orphan reading row', w => { w.result.readingSources[0].readingId = 'unknown'; }],
  ['foreign current parent', w => { w.result.readingSources[0].lineId = 'prior-line'; }],
  ['wrong current version', w => { w.result.readingSources[0].currentLineVersion = 4; }],
  ['UNRECORDED with recorded', w => { w.result.readingSources[3].sourceStatus = 'UNRECORDED'; }],
  ['UNAVAILABLE without recorded', w => { w.result.readingSources[2].sourceStatus = 'UNAVAILABLE'; }],
  ['authoritative missing source', w => { w.result.readingSources[0].recordedSource = null; }],
  ['authoritative unrecorded', w => { w.result.kernel.result.state.lines.line.readings.A.recorded = null; }],
  ['NULL status with fake source', w => { w.result.readingSources[3].recordedSource = w.result.readingSources[0].recordedSource; }],
  ['unknown status', w => { w.result.readingSources[0].sourceStatus = 'GUESS'; }],
  ['future source seq', w => { w.result.readingSources[0].recordedSource.sourceVersion = 21; }],
  ['future source epoch', w => { w.result.readingSources[0].recordedSource.sourceEpoch = 3; }],
  ['zero source version', w => { w.result.readingSources[0].recordedSource.sourceVersion = 0; }],
  ['zero source line version', w => { w.result.readingSources[0].recordedSource.sourceLineVersion = 0; }],
  ['numeric product loses Long', w => { w.result.readingSources[0].recordedSource.productId = 9007199254740992; }],
  ['product Long overflow', w => { w.result.readingSources[0].recordedSource.productId = '9223372036854775808'; }],
  ['product leading zero', w => { w.result.readingSources[0].recordedSource.productId = '01'; }],
  ['private source field', w => { w.result.readingSources[0].recordedSource.price = '20'; }],
  ['invalid master hash', w => { w.result.readingSources[0].recordedSource.masterRevision = 'a'.repeat(63); }],
  ['raw as gross', w => { w.result.readingSources[0].recordedSource.grossDecimal = '1000.'; }],
  ['gross leading zero', w => { w.result.readingSources[0].recordedSource.grossDecimal = '055'; }],
  ['gross exponent', w => { w.result.readingSources[0].recordedSource.grossDecimal = '55e0'; }],
  ['oversize decimal', w => { w.result.readingSources[0].recordedSource.grossDecimal = '0.' + '0'.repeat(127); }],
  ['gross overflow', w => { w.result.readingSources[0].recordedSource.grossDecimal = '100000'; }],
  ['deduction above gross', w => { w.result.readingSources[0].recordedSource.deductionDecimal = '55.001'; }],
  ['changed recorded net', w => { w.result.kernel.result.state.lines.line.readings.A.recorded.value = 54; }],
  ['source/recorded unit mismatch', w => { w.result.readingSources[0].recordedSource.unitCode = '本'; }],
  ['authoritative truck', w => { w.result.readingSources[0].recordedSource.source = 'truck'; }],
  ['mixed kernel cut', w => { w.result.kernel.result.cursor.seq = 21; }],
  ['zero v2 fence', w => { w.result.kernel.result.state.lines.line.fence = 0; }],
  ['sparse source rows', w => { delete w.result.readingSources[0]; }],
  ['source accessor not executed', w => { Object.defineProperty(w.result.readingSources[0].recordedSource, 'grossDecimal', { enumerable: true, get() { throw Error('getter ran'); } }); }],
];
for (const [name, mutate] of mutations) test(`reject v2 ${name}`, () => {
  const w = fixture(); mutate(w);
  assert.throws(() => decodeFieldReadingSourceSnapshot(w, expected), TypeError);
});
test('JSON preserves v2 precise sources but rejects duplicate keys and noncanonical source counters', () => {
  const text = JSON.stringify(fixture());
  assert.equal(decodeFieldReadingSourceSnapshotJson(text, expected).readingSources[0].recordedSource.productId, '9007199254740993');
  assert.throws(() => decodeFieldReadingSourceSnapshotJson(text.replace('"sourceVersion":11', '"sourceVersion":11.0'), expected), TypeError);
  assert.throws(() => decodeFieldReadingSourceSnapshotJson(text.replace('"readingSources":', '"readingSources":[],"readingSources":'), expected), TypeError);
});
for (const name of ['three-states', 'moved-reading']) test(`independent owner e4a5 ${name} fixture preserves exact per-reading source`, () => {
  const text = readFileSync(new URL(`../docs/acceptance/fixtures/field-source-v2-${name}.json`, import.meta.url), 'utf8');
  const out = decodeFieldReadingSourceSnapshotJson(text, { workId: '00000000-0000-4000-8000-000000000001', minCursor: null });
  const a = out.readingSources.find(r => r.readingId === 'reading A');
  assert.equal(a.recordedSource.sourceVersion, 11); assert.equal(a.recordedSource.grossDecimal, '55.00');
  assert.equal(a.recordedSource.deductionDecimal, '2.00'); assert.equal(a.recordedSource.productId, '9007199254740993');
  assert.equal(a.recordedSource.sourceLineId, 'line A'); assert.equal(a.recordedSource.sourceLineVersion, 5);
  assert.equal(out.readingSources.length, 4);
  assert.equal(a.lineId, name === 'moved-reading' ? 'line B' : 'line A');
  assert.equal(a.currentLineVersion, name === 'moved-reading' ? 9 : 8);
});
test('count sources cannot apply nonzero deduction even when recorded net matches', () => {
  const w = fixture(), s = w.result.readingSources[0].recordedSource, r = w.result.kernel.result.state.lines.line.readings.A.recorded;
  s.unitCode = r.unitCode = '本'; s.grossDecimal = '53'; s.deductionDecimal = '0.00';
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources[0].recordedSource.unitCode, '本');
  s.grossDecimal = '55'; s.deductionDecimal = '2';
  assert.throws(() => decodeFieldReadingSourceSnapshot(w, expected), TypeError);
});
test('exact zero net uses the Java positive-zero Double boundary, not negative zero', () => {
  const w = fixture(), s = w.result.readingSources[0].recordedSource, r = w.result.kernel.result.state.lines.line.readings.A.recorded;
  s.grossDecimal = s.deductionDecimal = '0.000'; r.value = 0;
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources[0].recordedSource.grossDecimal, '0.000');
  r.value = -0;
  assert.throws(() => decodeFieldReadingSourceSnapshot(w, expected), TypeError);
});
test('source order matches Java UTF16 comparison rather than codepoint or locale sorting', () => {
  const w = fixture(), readings = w.result.kernel.result.state.lines.line.readings;
  for (const [oldId, newId] of [['A', '\ud800\udc00'], ['B', '\ue000']]) {
    const reading = readings[oldId]; delete readings[oldId]; readings[newId] = reading;
    reading.recorded.readingId = newId;
    w.result.readingSources.find(row => row.readingId === oldId).readingId = newId;
  }
  const [a, b, c, d] = w.result.readingSources; w.result.readingSources = [c, d, a, b];
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources[2].readingId, '\ud800\udc00');
  w.result.readingSources = [c, d, b, a];
  assert.throws(() => decodeFieldReadingSourceSnapshot(w, expected), TypeError);
});

test('five-measurement snapshot source preserves exact v2 original values and validates derived net',()=>{
 const w=fixture(),s=w.result.readingSources[0].recordedSource,r=w.result.kernel.result.state.lines.line.readings.A.recorded;
 Object.assign(s,{measurementVersion:2,grossDecimal:'85.200',tareDecimal:'5.200',dustRateDecimal:'5.00',deductionDecimal:'3.200'});r.value=72.8;
 assert.deepEqual(decodeFieldReadingSourceSnapshot(w,expected).readingSources[0].recordedSource,s);
 r.value=82;assert.throws(()=>decodeFieldReadingSourceSnapshot(w,expected),TypeError);
 r.value=72.8;for(const key of ['measurementVersion','tareDecimal','dustRateDecimal']){const bad=structuredClone(w);delete bad.result.readingSources[0].recordedSource[key];assert.throws(()=>decodeFieldReadingSourceSnapshot(bad,expected),TypeError);}
 s.measurementVersion=1;assert.throws(()=>decodeFieldReadingSourceSnapshot(w,expected),TypeError);
});
test('品名未入力（裁定 141）: productId null は revision 0×64・kg のときだけ通る', () => {
  const zero = '0'.repeat(64);
  const w = fixture(); Object.assign(w.result.readingSources[0].recordedSource, { productId: null, masterRevision: zero });
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources[0].recordedSource.productId, null);
  const realRevision = fixture(); realRevision.result.readingSources[0].recordedSource.productId = null;
  assert.throws(() => decodeFieldReadingSourceSnapshot(realRevision, expected));
  const zeroWithProduct = fixture(); zeroWithProduct.result.readingSources[0].recordedSource.masterRevision = zero;
  assert.throws(() => decodeFieldReadingSourceSnapshot(zeroWithProduct, expected));
  const missing = fixture(); delete missing.result.readingSources[0].recordedSource.productId;
  assert.throws(() => decodeFieldReadingSourceSnapshot(missing, expected));
});
test('外場のゴミ（契約 field-gomi-contract §1）: productId "gomi" は revision 0×63+1・kg のときだけ通る', () => {
  const garbage = '0'.repeat(63) + '1';
  const w = fixture(); Object.assign(w.result.readingSources[0].recordedSource, { productId: 'gomi', masterRevision: garbage });
  assert.equal(decodeFieldReadingSourceSnapshot(w, expected).readingSources[0].recordedSource.productId, 'gomi');
  const realRevision = fixture(); realRevision.result.readingSources[0].recordedSource.productId = 'gomi';
  assert.throws(() => decodeFieldReadingSourceSnapshot(realRevision, expected));
  const garbageWithProduct = fixture(); garbageWithProduct.result.readingSources[0].recordedSource.masterRevision = garbage;
  assert.throws(() => decodeFieldReadingSourceSnapshot(garbageWithProduct, expected));
  const zeroRevision = fixture(); Object.assign(zeroRevision.result.readingSources[0].recordedSource, { productId: 'gomi', masterRevision: '0'.repeat(64) });
  assert.throws(() => decodeFieldReadingSourceSnapshot(zeroRevision, expected));
});
test('外場のゴミは kg だけ（A 審査 #1224 意见 4）: 同じ包みが品目なら通る単位でも、ゴミなら断る', () => {
  const garbage = '0'.repeat(63) + '1';
  const piece = () => {
    const w = fixture(), s = w.result.readingSources[0].recordedSource;
    Object.assign(s, { unitCode: 'piece', grossDecimal: '53', deductionDecimal: '0' });
    w.result.kernel.result.state.lines.line.readings.A.recorded.unitCode = 'piece';
    return w;
  };
  assert.doesNotThrow(() => decodeFieldReadingSourceSnapshot(piece(), expected));
  const w = piece(); Object.assign(w.result.readingSources[0].recordedSource, { productId: 'gomi', masterRevision: garbage });
  assert.throws(() => decodeFieldReadingSourceSnapshot(w, expected), TypeError);
});
