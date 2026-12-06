import { describe, expect, it } from 'vitest';
import {
  decodeFieldSnapshot,
  decodeFieldShifts,
  decodeStaffContext,
  acceptFieldSnapshot,
  fieldViewerDisplayFlags,
} from './fieldSharedWorkSnapshot';

import { WORK, SHIFT, snapshotFixture, shiftsFixture, fiveMeasurementSnapshotFixture } from './fieldSharedWorkSnapshot.fixtures';
describe('whole-v2 atomic decoder', () => {
  it('preserves raw empty / long product IDs / decimal scale independently of recorded net', () => {
    const cut = decodeFieldSnapshot(snapshotFixture());
    expect(cut.kernel.result.state.lines['line A'].readings['reading A'].inputs.weight).toBe('');
    expect(cut.readingSources[0].recordedSource?.productId).toBe('9223372036854775807');
    expect(cut.readingSources[0].recordedSource?.grossDecimal).toBe('55.00');
    expect(cut.kernel.result.state.lines['line A'].readings['reading A'].recorded?.value).toBe(53);
  });
  it('品名未入力（裁定 141）: productId null は revision 0×64・kg のときだけ', () => {
    const zero = '0'.repeat(64);
    const ok = snapshotFixture();
    Object.assign(ok.result.readingSources[0].recordedSource as object, { productId: null, masterRevision: zero });
    expect(decodeFieldSnapshot(ok).readingSources[0].recordedSource?.productId).toBeNull();
    const realRevision = snapshotFixture();
    Object.assign(realRevision.result.readingSources[0].recordedSource as object, { productId: null });
    expect(() => decodeFieldSnapshot(realRevision)).toThrow();
    const zeroWithProduct = snapshotFixture();
    Object.assign(zeroWithProduct.result.readingSources[0].recordedSource as object, { masterRevision: zero });
    expect(() => decodeFieldSnapshot(zeroWithProduct)).toThrow();
    // kg 以外の単位では品名なしを認めない（同じ包みが実品目なら通る＝単位そのものは正しい陽性対照）
    const piece = fiveMeasurementSnapshotFixture();
    const pieceSrc = piece.result.readingSources[0].recordedSource;
    Object.assign(pieceSrc, { unitCode: 'piece', grossDecimal: '3', tareDecimal: '0', dustRateDecimal: '0', deductionDecimal: '0' });
    Object.assign(piece.result.kernel.result.state.lines['line A'].readings['reading A'].recorded, { unitCode: 'piece', value: 3 });
    expect(() => decodeFieldSnapshot(piece)).not.toThrow();
    Object.assign(pieceSrc, { productId: null, masterRevision: zero });
    expect(() => decodeFieldSnapshot(piece)).toThrow();
  });
  it('外場のゴミ（契約 field-gomi-contract §1）: productId "gomi" は revision 0×63+1・kg のときだけ', () => {
    const garbage = '0'.repeat(63) + '1';
    const ok = snapshotFixture();
    Object.assign(ok.result.readingSources[0].recordedSource as object, { productId: 'gomi', masterRevision: garbage });
    expect(decodeFieldSnapshot(ok).readingSources[0].recordedSource?.productId).toBe('gomi');
    const realRevision = snapshotFixture();
    Object.assign(realRevision.result.readingSources[0].recordedSource as object, { productId: 'gomi' });
    expect(() => decodeFieldSnapshot(realRevision)).toThrow();
    const garbageWithProduct = snapshotFixture();
    Object.assign(garbageWithProduct.result.readingSources[0].recordedSource as object, { masterRevision: garbage });
    expect(() => decodeFieldSnapshot(garbageWithProduct)).toThrow();
    const unassignedRevision = snapshotFixture();
    Object.assign(unassignedRevision.result.readingSources[0].recordedSource as object, { productId: 'gomi', masterRevision: '0'.repeat(64) });
    expect(() => decodeFieldSnapshot(unassignedRevision)).toThrow();
    const piece = fiveMeasurementSnapshotFixture();
    const pieceSrc = piece.result.readingSources[0].recordedSource;
    Object.assign(pieceSrc, { unitCode: 'piece', grossDecimal: '3', tareDecimal: '0', dustRateDecimal: '0', deductionDecimal: '0' });
    Object.assign(piece.result.kernel.result.state.lines['line A'].readings['reading A'].recorded, { unitCode: 'piece', value: 3 });
    Object.assign(pieceSrc, { productId: 'gomi', masterRevision: garbage });
    expect(() => decodeFieldSnapshot(piece)).toThrow();
  });
  it.each([
    'wire',
    'mixedCut',
    'missingSource',
    'duplicateSource',
    'wrongLine',
    'wrongVersion',
    'numericId',
    'net',
    'unknownRaw',
    'missingLease',
    'unknownGate',
    'wrongDirtyType',
    'missingNull',
    'tombstone',
    'overflow',
    'decimalExponent',
    'extraField',
  ])('rejects %s rather than exposing a partial cut', (defect) => {
    const packet = snapshotFixture();
    const r = packet.result;
    switch (defect) {
      case 'wire':
        packet.wireVersion = 'field-business-snapshot/2';
        break;
      case 'mixedCut':
        r.kernel.result.cursor.seq = 19;
        break;
      case 'missingSource':
        r.readingSources = [];
        break;
      case 'duplicateSource':
        r.readingSources.push(r.readingSources[0]);
        break;
      case 'wrongLine':
        r.readingSources[0].lineId = 'other';
        break;
      case 'wrongVersion':
        r.readingSources[0].currentLineVersion = 7;
        break;
      case 'numericId':
        Object.assign(r.readingSources[0].recordedSource, { productId: Number('9223372036854775807') });
        break;
      case 'net':
        r.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 55;
        break;
      case 'unknownRaw':
        Object.assign(r.kernel.result.state.lines['line A'].readings['reading A'].inputs, { unitPrice: '9' });
        break;
      case 'missingLease':
        r.kernel.result.leases = [];
        break;
      case 'unknownGate':
        r.fieldState.sourceStates[0].coreGate = 'READY_TO_SAVE';
        break;
      case 'wrongDirtyType':
        Object.assign(r.fieldState.sourceStates[0], { rawDirty: 'false' });
        break;
      case 'missingNull':
        Reflect.deleteProperty(r.readingSources[0], 'recordedSource');
        break;
      case 'tombstone':
        Object.assign(r.kernel.result.state, { deletedReadingIds: ['reading A'] });
        break;
      case 'overflow':
        r.atCursor.seq = Number.MAX_SAFE_INTEGER + 1;
        break;
      case 'decimalExponent':
        r.readingSources[0].recordedSource.grossDecimal = '55e0';
        break;
      case 'extraField':
        Object.assign(r, { credential: 'must-not-render' });
        break;
    }
    expect(() => decodeFieldSnapshot(packet)).toThrow();
  });
  it('rejects duplicate JSON keys before JSON.parse can lose evidence', () => {
    const json = JSON.stringify(snapshotFixture()).replace('"seq":20', '"seq":19,"seq":20');
    expect(() => decodeFieldSnapshot(json)).toThrow();
  });
  it('never accepts cursor regression or another work into the current selection', () => {
    const current = decodeFieldSnapshot(snapshotFixture());
    const old = structuredClone(current);
    old.atCursor.seq = 19;
    expect(acceptFieldSnapshot(current, old, WORK)).toBe(false);
    const other = structuredClone(current);
    other.workId = SHIFT;
    expect(acceptFieldSnapshot(current, other, WORK)).toBe(false);
    expect(acceptFieldSnapshot(current, current, WORK)).toBe(true);
  });
});
describe('trusted STAFF scope', () => {
  it.each(['2026-10-04T01:00:00Z', '2026-10-04T10:00:00.1234567+09:00'])(
    'rejects non-contract timestamp %s',
    (time) => {
      const page = shiftsFixture();
      page.items[0].openedAt = time;
      expect(() => decodeFieldShifts(page)).toThrow();
    }
  );
  it('does not display error/loading as successful empty or paused data as current', () => {
    expect(fieldViewerDisplayFlags('fresh', true, false, true)).toMatchObject({
      showWorkbench: true,
      canShowEmptyWorks: true,
      stale: false,
      status: 'fresh',
    });
    expect(fieldViewerDisplayFlags('unavailable', false, false, false)).toMatchObject({
      canShowEmptyShifts: false,
      canShowEmptyWorks: false,
    });
    expect(fieldViewerDisplayFlags('fresh', true, true, true)).toMatchObject({
      stale: true,
      status: 'stale',
    });
    expect(fieldViewerDisplayFlags('denied', true, false, false).showWorkbench).toBe(false);
  });
  it('requires explicit server OPEN/TEST and nullable closedAt', () => {
    expect(decodeFieldShifts(shiftsFixture()).items[0].mode).toBe('TEST');
    const invalid = shiftsFixture();
    invalid.items[0].shiftState = 'CLOSED';
    expect(() => decodeFieldShifts(invalid)).toThrow();
  });
  it('rejects context belonging to another actor / shift / mode', () => {
    const context = {
      wireVersion: 'staff-work-context/1',
      principalKind: 'STAFF',
      principalId: '7',
      deviceKey: 'pc_key',
      shiftId: SHIFT,
      mode: 'TEST',
    };
    expect(decodeStaffContext(context, '7', SHIFT, 'TEST').deviceKey).toBe('pc_key');
    expect(() => decodeStaffContext(context, '8', SHIFT, 'TEST')).toThrow();
    expect(() => decodeStaffContext(context, '7', WORK, 'TEST')).toThrow();
    expect(() => decodeStaffContext(context, '7', SHIFT, 'LIVE')).toThrow();
  });
  it.each(['UNRECORDED', 'UNAVAILABLE'] as const)(
    'accepts explicit %s without inventing measured source metadata',
    (status) => {
      const packet = snapshotFixture();
      Object.assign(packet.result.readingSources[0], { sourceStatus: status, recordedSource: null });
      if (status === 'UNRECORDED')
        Object.assign(packet.result.kernel.result.state.lines['line A'].readings['reading A'], {
          recorded: null,
        });
      expect(decodeFieldSnapshot(packet).readingSources[0].recordedSource).toBeNull();
    }
  );
  it('validates measured decimal bounds without stripping trailing zeros', () => {
    const packet = snapshotFixture();
    const src = packet.result.readingSources[0].recordedSource;
    src.grossDecimal = '99999.90';
    src.deductionDecimal = '0.00';
    packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 99999.9;
    expect(decodeFieldSnapshot(packet).readingSources[0].recordedSource?.grossDecimal).toBe('99999.90');
    src.grossDecimal = '100000';
    expect(() => decodeFieldSnapshot(packet)).toThrow();
  });
});

describe('five-measurement authoritative source', () => {
  it('accepts the exact new source while retaining raw draft text and decimal scales', () => {
    const packet = fiveMeasurementSnapshotFixture();
    const original = JSON.stringify(packet);
    const cut = decodeFieldSnapshot(packet);
    expect(cut.readingSources[0].recordedSource).toMatchObject({
      measurementVersion: 2, tareDecimal: '5.20', dustRateDecimal: '5.00',
    });
    expect(cut.kernel.result.state.lines['line A'].readings['reading A'].inputs).toMatchObject({
      weight: '', tareWeight: '', dustRate: '007.500',
    });
    expect(JSON.stringify(packet)).toBe(original);
    expect(decodeFieldSnapshot(original)).toEqual(cut);
  });
  it.each([
    ['1.41', '0', '50', '0', 0.7],
    ['100', '10', '10', '81', 0],
    ['0.005', '0', '0', '0', 0.01],
    ['99999.90', '0', '100', '0', 0],
  ])('checks exact HALF_UP for %s/%s/%s/%s', (gross, tare, rate, deduction, net) => {
    const packet = fiveMeasurementSnapshotFixture();
    Object.assign(packet.result.readingSources[0].recordedSource, {
      grossDecimal: gross, tareDecimal: tare, dustRateDecimal: rate, deductionDecimal: deduction,
    });
    packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = Number(net);
    expect(() => decodeFieldSnapshot(packet)).not.toThrow();
  });
  it.each([
    { measurementVersion: 1 }, { measurementVersion: '2' }, { tareDecimal: undefined },
    { dustRateDecimal: null }, { dustRateDecimal: '100.000000000000000001' },
    { dustRateDecimal: '-1' }, { tareDecimal: '05.2' }, { grossDecimal: '1e2' },
    { tareDecimal: '85.21' }, { grossDecimal: '100', tareDecimal: '10', dustRateDecimal: '10', deductionDecimal: '81.01' },
    { grossDecimal: '100', tareDecimal: '10', dustRateDecimal: '10', deductionDecimal: '81.00000000000000000001' },
    { dustDecimal: '4' },
  ])('rejects malformed or impossible new source %j atomically', (patch) => {
    const packet = fiveMeasurementSnapshotFixture();
    Object.assign(packet.result.readingSources[0].recordedSource, patch);
    packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 0;
    expect(() => decodeFieldSnapshot(packet)).toThrow();
  });
  it('rejects incomplete new shapes, a forged legacy net, and hidden fields', () => {
    const packet = fiveMeasurementSnapshotFixture();
    const src = packet.result.readingSources[0].recordedSource;
    Reflect.deleteProperty(src, 'measurementVersion');
    expect(() => decodeFieldSnapshot(packet)).toThrow();
    Object.assign(src, { measurementVersion: 2 });
    packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 82;
    expect(() => decodeFieldSnapshot(packet)).toThrow();
    packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 72.8;
    Object.defineProperty(src, 'hidden', { value: 'extra' });
    expect(() => decodeFieldSnapshot(packet)).toThrow();
  });
  it('rejects source accessors without invoking them', () => {
    const packet = fiveMeasurementSnapshotFixture();
    let invoked = false;
    Object.defineProperty(packet.result.readingSources[0].recordedSource, 'tareDecimal', {
      enumerable: true, get() { invoked = true; return '5.20'; },
    });
    expect(() => decodeFieldSnapshot(packet)).toThrow();
    expect(invoked).toBe(false);
  });
  it('requires zero adjustments for non-kg and rejects negative-zero recorded values', () => {
    const packet = fiveMeasurementSnapshotFixture();
    const src = packet.result.readingSources[0].recordedSource;
    const rec = packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded;
    Object.assign(src, { unitCode: 'piece', grossDecimal: '3', tareDecimal: '0', dustRateDecimal: '0', deductionDecimal: '0' });
    Object.assign(rec, { unitCode: 'piece', value: 3 });
    expect(() => decodeFieldSnapshot(packet)).not.toThrow();
    Object.assign(src, { dustRateDecimal: '1' });
    expect(() => decodeFieldSnapshot(packet)).toThrow();
    Object.assign(src, { grossDecimal: '0', dustRateDecimal: '0' });
    rec.value = -0;
    expect(() => decodeFieldSnapshot(packet)).toThrow();
  });
  it('retains old ten-key source, unrounded legacy net, and original raw keys', () => {
    const packet = snapshotFixture();
    const src = packet.result.readingSources[0].recordedSource;
    src.grossDecimal = '1.414'; src.deductionDecimal = '0';
    packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 1.414;
    const original = JSON.stringify(packet);
    const cut = decodeFieldSnapshot(packet);
    expect(Object.keys(cut.readingSources[0].recordedSource!)).toHaveLength(10);
    expect(JSON.stringify(packet)).toBe(original);
    expect(cut.kernel.result.state.lines['line A'].readings['reading A'].inputs).not.toHaveProperty('dustRate');
  });
});
