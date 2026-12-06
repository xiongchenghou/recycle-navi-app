// Test-only literal wire examples, hand-checked against the fixed backend codec.
export const WORK = '00000000-0000-4000-8000-000000000001';
export const SHIFT = '00000000-0000-4000-8000-000000000002';
export function snapshotFixture() {
  return {
    wireVersion: 'field-producer/1',
    kind: 'snapshotV2',
    result: {
      workId: WORK,
      atCursor: { epoch: 2, seq: 20 },
      kernel: {
        wireVersion: 'sw-wire/1',
        kind: 'snapshot',
        result: {
          workId: WORK,
          cursor: { epoch: 2, seq: 20 },
          state: {
            workId: WORK,
            epoch: 2,
            seq: 20,
            lifecycle: 'open',
            lines: {
              'line A': {
                lineId: 'line A',
                version: 8,
                fence: 1,
                readings: {
                  'reading A': {
                    inputs: {
                      itemId: '9223372036854775807',
                      unitCode: 'kg',
                      weight: '',
                      deductionWeight: '2',
                    },
                    recorded: { readingId: 'reading A', value: 53, unitCode: 'kg', source: 'small' },
                    createdByRequestId: null,
                  },
                },
              },
            },
            deletedLineIds: [],
            deletedReadingIds: [],
          },
          summary: {
            workId: WORK,
            callDate: '2026-10-03',
            callNumber: 1,
            plate: { number: '0', region: null, class: null, kana: null },
            vehicleHint: null,
            lifecycle: 'open',
            epoch: 2,
            seq: 20,
          },
          leases: [{ lineId: 'line A', held: false, holderRef: null, expiresAtMs: null }],
          leaseAsOfMs: 1,
        },
      },
      fieldState: {
        fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 20 } },
        sourceStates: [
          {
            lineId: 'line A',
            rawLineVersion: 8,
            latestSourceVersion: 11,
            rawDirty: true,
            pendingContext: null,
            coreGate: 'UNADOPTED',
          },
        ],
      },
      readingSources: [
        {
          lineId: 'line A',
          readingId: 'reading A',
          currentLineVersion: 8,
          sourceStatus: 'AUTHORITATIVE',
          recordedSource: {
            sourceVersion: 11,
            sourceEpoch: 2,
            sourceLineId: 'line A',
            sourceLineVersion: 5,
            productId: '9223372036854775807',
            source: 'small',
            unitCode: 'kg',
            masterRevision: 'a'.repeat(64),
            grossDecimal: '55.00',
            deductionDecimal: '2.00',
          },
        },
      ],
    },
  };
}
export function shiftsFixture() {
  return {
    wireVersion: 'field-staff-shifts/1',
    state: 'OPEN',
    items: [
      {
        shiftId: SHIFT,
        mode: 'TEST',
        shiftState: 'OPEN',
        openedAt: '2026-10-04T10:00:00+09:00',
        closedAt: null,
      },
    ],
    nextCursor: null,
  };
}

// v2 authoritative values are independent from the still-editable raw draft.
export function fiveMeasurementSnapshotFixture() {
  const packet = snapshotFixture();
  Object.assign(packet.result.readingSources[0].recordedSource, {
    measurementVersion: 2,
    grossDecimal: '85.20',
    tareDecimal: '5.20',
    dustRateDecimal: '5.00',
    deductionDecimal: '3.20',
  });
  Object.assign(packet.result.kernel.result.state.lines['line A'].readings['reading A'].inputs, {
    tareWeight: '', dustRate: '007.500',
  });
  packet.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 72.8;
  return packet;
}
