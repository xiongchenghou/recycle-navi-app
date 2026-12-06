import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeFieldBusinessSnapshot, decodeFieldBusinessSnapshotJson } from './fieldBusinessSnapshot.mjs';
const workId = '11111111-1111-1111-1111-111111111111';
const expected = { workId, minCursor: { epoch: 2, seq: 7 } };
function reply() {
  return { wireVersion: 'field-producer/1', kind: 'snapshot', result: {
    workId, atCursor: { epoch: 2, seq: 7 }, kernel: {
      wireVersion: 'sw-wire/1', kind: 'snapshot', result: {
        workId, cursor: { epoch: 2, seq: 7 }, state: {
          workId, epoch: 2, seq: 7, lifecycle: 'open', lines: {
            'line-1': { lineId: 'line-1', version: 3, fence: 2, readings: {
              'reading-1': { inputs: { itemId: '9007199254740993', unitCode: 'kg', weight: '1000.', deductionWeight: '\u0000\ufeff錯' },
                recorded: { readingId: 'reading-1', value: 53.5, unitCode: 'kg', source: 'small' }, createdByRequestId: 'request-1' },
              'reading-2': { inputs: {}, recorded: null, createdByRequestId: null },
            } },
          }, deletedLineIds: ['removed-line'], deletedReadingIds: ['removed-reading'],
        }, summary: { workId, callDate: '2026-10-03', callNumber: 1,
          plate: { number: '0', region: null, class: null, kana: null }, vehicleHint: null,
          lifecycle: 'open', epoch: 2, seq: 7 },
        leases: [{ lineId: 'line-1', held: true, holderRef: 'holder-1', expiresAtMs: 1001 }], leaseAsOfMs: 1000,
      },
    }, fieldState: { fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } },
      sourceStates: [
        { lineId: 'line-1', rawLineVersion: 3, latestSourceVersion: 6, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' },
        { lineId: 'removed-line', rawLineVersion: 2, latestSourceVersion: null, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' },
      ] },
  } };
}
test('complete v1 view retains raw, finite recorded Double, historical field state and leases without alias', () => {
  const wire = reply(), actual = decodeFieldBusinessSnapshot(wire, expected);
  assert.deepEqual(actual, wire.result);
  wire.result.kernel.result.state.lines['line-1'].readings['reading-1'].inputs.weight = '';
  assert.equal(actual.kernel.result.state.lines['line-1'].readings['reading-1'].inputs.weight, '1000.');
  // A line historical max must not become an invented per-reading source version.
  assert.equal(Object.hasOwn(actual.kernel.result.state.lines['line-1'].readings['reading-1'], 'sourceVersion'), false);
});
test('empty live work retains complete empty collections and null minimum; no forced lease or reading', () => {
  const w = reply(), k = w.result.kernel.result;
  k.state.lines = {}; k.state.deletedLineIds = []; k.state.deletedReadingIds = []; k.leases = [];
  w.result.fieldState.sourceStates = [];
  assert.deepEqual(decodeFieldBusinessSnapshot(w, { workId, minCursor: null }), w.result);
});
test('snapshot lexical path accepts recorded Double only, while raw strings remain exact', () => {
  const w = reply(); w.result.kernel.result.state.lines['line-1'].readings['reading-1'].recorded.value = 1e20;
  assert.equal(decodeFieldBusinessSnapshotJson(JSON.stringify(w), expected).kernel.result.state.lines['line-1'].readings['reading-1'].recorded.value, 1e20);
  const text = JSON.stringify(reply()).replace('"seq":7', '"seq":7.0');
  assert.throws(() => decodeFieldBusinessSnapshotJson(text, expected), TypeError);
});
const bad = [
  ['profile downgrade', w => { w.wireVersion = 'sw-wire/1'; }],
  ['unfrozen v2', w => { w.kind = 'snapshotV2'; }],
  ['extra private result', w => { w.result.customer = {}; }],
  ['wrong work', w => { w.result.workId = '22222222-2222-2222-2222-222222222222'; }],
  ['kernel kind', w => { w.result.kernel.kind = 'events'; }],
  ['kernel cut', w => { w.result.kernel.result.cursor.seq = 6; }],
  ['state cut', w => { w.result.kernel.result.state.epoch = 1; }],
  ['summary cut', w => { w.result.kernel.result.summary.seq = 6; }],
  ['summary lifecycle', w => { w.result.kernel.result.summary.lifecycle = 'reviewing'; }],
  ['impossible date', w => { w.result.kernel.result.summary.callDate = '2026-02-30'; }],
  ['unsafe call number', w => { w.result.kernel.result.summary.callNumber = 9007199254740992; }],
  ['missing lease', w => { w.result.kernel.result.leases = []; }],
  ['duplicate lease', w => { w.result.kernel.result.leases.push(structuredClone(w.result.kernel.result.leases[0])); }],
  ['expired held lease', w => { w.result.kernel.result.leases[0].expiresAtMs = 1000; }],
  ['unheld identity', w => { w.result.kernel.result.leases[0].held = false; }],
  ['line ID mismatch', w => { w.result.kernel.result.state.lines['line-1'].lineId = 'line-2'; }],
  ['duplicate reading across lines', w => { const k = w.result.kernel.result; k.state.lines['line-2'] = structuredClone(k.state.lines['line-1']); k.state.lines['line-2'].lineId = 'line-2'; }],
  ['live deleted line overlap', w => { w.result.kernel.result.state.deletedLineIds.push('line-1'); }],
  ['live deleted reading overlap', w => { w.result.kernel.result.state.deletedReadingIds.push('reading-1'); }],
  ['duplicate tombstone', w => { w.result.kernel.result.state.deletedReadingIds.push('removed-reading'); }],
  ['reading recorded identity', w => { w.result.kernel.result.state.lines['line-1'].readings['reading-1'].recorded.readingId = 'reading-2'; }],
  ['infinite recorded value', w => { w.result.kernel.result.state.lines['line-1'].readings['reading-1'].recorded.value = Infinity; }],
  ['unexpected raw field', w => { w.result.kernel.result.state.lines['line-1'].readings['reading-1'].inputs.price = '10'; }],
  ['raw numeric coercion', w => { w.result.kernel.result.state.lines['line-1'].readings['reading-1'].inputs.weight = 55; }],
  ['missing live source state', w => { w.result.fieldState.sourceStates.shift(); }],
  ['orphan source state', w => { w.result.fieldState.sourceStates[1].lineId = 'orphan'; }],
  ['missing deleted source state', w => { w.result.fieldState.sourceStates.pop(); }],
  ['raw version mismatch', w => { w.result.fieldState.sourceStates[0].rawLineVersion = 4; }],
  ['future field watermark', w => { w.result.fieldState.fieldPart.changedAtCursor.seq = 8; }],
  ['sparse array', w => { delete w.result.kernel.result.leases[0]; }],
  // 他の検査に先に掛からず、その 1 か所だけで断られる形（変異検査で漏れていた所）
  ['kernel wire version', w => { w.result.kernel.wireVersion = 'sw-wire/2'; }],
  ['kernel work only', w => { w.result.kernel.result.workId = '22222222-2222-2222-2222-222222222222'; }],
  ['unknown lifecycle', w => { const k = w.result.kernel.result; k.state.lifecycle = 'closed'; k.summary.lifecycle = 'closed'; }],
  ['month 13', w => { w.result.kernel.result.summary.callDate = '2026-13-01'; }],
  ['plate number over 32 bytes', w => { w.result.kernel.result.summary.plate.number = '1'.repeat(33); }],
  ['vehicle hint over 256 bytes', w => { w.result.kernel.result.summary.vehicleHint = 'a'.repeat(257); }],
  ['lone low surrogate', w => { w.result.kernel.result.summary.vehicleHint = '\udc00'; }],
  ['duplicate reading in a complete second line', w => {
    const k = w.result.kernel.result;
    k.state.lines['line-2'] = { ...structuredClone(k.state.lines['line-1']), lineId: 'line-2', version: 1 };
    k.leases.push({ lineId: 'line-2', held: false, holderRef: null, expiresAtMs: null });
    w.result.fieldState.sourceStates.push({ lineId: 'line-2', rawLineVersion: 1, latestSourceVersion: null, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' });
  }],
  ['negative recorded value', w => { w.result.kernel.result.state.lines['line-1'].readings['reading-1'].recorded.value = -1; }],
  ['unknown recorded source', w => { w.result.kernel.result.state.lines['line-1'].readings['reading-1'].recorded.source = 'manual'; }],
  ['lease for an unknown line only', w => { w.result.kernel.result.leases = [{ lineId: 'ghost', held: false, holderRef: null, expiresAtMs: null }]; }],
  ['extra source state', w => { w.result.fieldState.sourceStates.push({ lineId: 'extra-line', rawLineVersion: 1, latestSourceVersion: null, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' }); }],
  ['reserved tombstone id', w => { w.result.kernel.result.state.deletedReadingIds = ['constructor']; }],
  ['negative zero', w => { w.result.kernel.result.leaseAsOfMs = -0; }],
  ['getter not executed', w => { Object.defineProperty(w.result, 'atCursor', { enumerable: true, get() { throw Error('getter executed'); } }); }],
];
for (const [name, mutate] of bad) test(`reject snapshot ${name}`, () => {
  const w = reply(); mutate(w);
  assert.throws(() => decodeFieldBusinessSnapshot(w, expected), TypeError);
});
test('a snapshot of another work than the one asked for is refused', () => {
  assert.throws(() => decodeFieldBusinessSnapshot(reply(), { workId: '22222222-2222-2222-2222-222222222222', minCursor: null }), TypeError);
});
test('minimum cut requires both components, not lexicographic ordering', () => {
  assert.throws(() => decodeFieldBusinessSnapshot(reply(), { workId, minCursor: { epoch: 1, seq: 8 } }), TypeError);
  assert.throws(() => decodeFieldBusinessSnapshot(reply(), { workId, minCursor: { epoch: 3, seq: 1 } }), TypeError);
});
test('JSON duplicate decoded keys and body budget reject instead of partial snapshot', () => {
  const text = JSON.stringify(reply());
  assert.throws(() => decodeFieldBusinessSnapshotJson(text.replace('"kind":"snapshot"', '"kind":"snapshot","kind":"snapshot"'), expected), TypeError);
  assert.throws(() => decodeFieldBusinessSnapshotJson(`${' '.repeat(1048576)}${text}`, expected), TypeError);
});
test('read view keeps historical truck source, unheld lease, leap date and nullable plate distinctions', () => {
  const w = reply(), k = w.result.kernel.result;
  k.state.lines['line-1'].readings['reading-1'].recorded.source = 'truck';
  k.summary.callDate = '2024-02-29'; k.summary.plate.region = '相模';
  k.leases[0] = { lineId: 'line-1', held: false, holderRef: null, expiresAtMs: null };
  assert.deepEqual(decodeFieldBusinessSnapshot(w, expected), w.result);
});
test('plate nonempty and real calendar boundaries match the fixed Java snapshot codec', () => {
  { const w = reply(); w.result.kernel.result.summary.plate.number = ''; assert.doesNotThrow(() => decodeFieldBusinessSnapshot(w, expected)); } // 空＝車番未入力（10-26 裁定 140）
  for (const patch of [k => { k.summary.plate.kana = ''; },
    k => { k.summary.callDate = '1900-02-29'; }, k => { k.summary.plate.region = '界'.repeat(22); }]) {
    const w = reply(); patch(w.result.kernel.result);
    assert.throws(() => decodeFieldBusinessSnapshot(w, expected), TypeError);
  }
});
test('raw UTF8 bound and typed containers fail before coercion or getter execution', () => {
  for (const patch of [r => { r.inputs.weight = '界'.repeat(1366); }, r => { r.inputs.weight = '\ud800'; },
    r => { r.inputs = Object.create({ weight: '55' }); }, r => {
      Object.defineProperty(r.inputs, 'weight', { enumerable: true, get() { throw Error('getter ran'); } });
    }]) {
    const w = reply(); patch(w.result.kernel.result.state.lines['line-1'].readings['reading-1']);
    assert.throws(() => decodeFieldBusinessSnapshot(w, expected), TypeError);
  }
});

test('five-measurement business snapshot retains new raw fields without deriving or defaulting them',()=>{
 const w=reply(),inputs=w.result.kernel.result.state.lines['line-1'].readings['reading-1'].inputs;
 Object.assign(inputs,{tareWeight:'5.200',dustRate:'5.'});
 assert.deepEqual(decodeFieldBusinessSnapshot(w,expected).kernel.result.state.lines['line-1'].readings['reading-1'].inputs,inputs);
 assert.deepEqual(decodeFieldBusinessSnapshot(w,expected).kernel.result.state.lines['line-1'].readings['reading-2'].inputs,{});
});
