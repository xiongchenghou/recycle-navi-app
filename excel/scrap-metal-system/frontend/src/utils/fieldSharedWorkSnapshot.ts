import { verifyFieldFiveMeasurementSource } from './fieldFiveMeasurement';
/** 品名未入力の読取の masterRevision（後端 FieldCatalogService.UNASSIGNED_REVISION・外場 fieldReadingSourceSnapshot.mjs と同じ） */
export const UNASSIGNED_REVISION = '0'.repeat(64);
/** ゴミの読取（外場ゴミ 案 1）: productId 'gomi'・masterRevision は後端 FieldCatalogService.GARBAGE_REVISION・外場 fieldReadingSourceSnapshot.mjs と同じ */
export const GARBAGE_PRODUCT_ID = 'gomi';
export const GARBAGE_REVISION = '0'.repeat(63) + '1';

export type Cursor = { epoch: number; seq: number };
export type ViewerStatus =
  'idle' | 'loading' | 'contextRequired' | 'contextUnknown' | 'fresh' | 'stale' | 'denied' | 'unavailable' | 'disabled';
export function fieldViewerDisplayFlags(
  status: ViewerStatus,
  selected: boolean,
  paused: boolean,
  hasSnapshot: boolean
) {
  const shownStatus = paused && hasSnapshot ? 'stale' : status;
  return {
    showWorkbench: selected && !['contextRequired', 'contextUnknown', 'denied'].includes(status),
    canShowEmptyShifts: !selected && status === 'idle',
    canShowEmptyWorks: selected && status === 'fresh',
    stale: shownStatus === 'stale',
    status: shownStatus,
  };
}
export type FieldMode = 'LIVE' | 'TEST';
export type FieldShift = {
  shiftId: string;
  mode: FieldMode;
  shiftState: 'OPEN' | 'CLOSED';
  openedAt: string;
  closedAt: string | null;
};
export type ShiftCursor = { beforeOpenedAt: string; beforeShiftId: string };
export type FieldShifts = {
  wireVersion: 'field-staff-shifts/1';
  state: 'OPEN' | 'CLOSED';
  items: FieldShift[];
  nextCursor: ShiftCursor | null;
};
export type StaffContext = {
  wireVersion: 'staff-work-context/1';
  principalKind: 'STAFF';
  principalId: string;
  deviceKey: string;
  shiftId: string;
  mode: FieldMode;
};
export type WorkSummary = {
  workId: string;
  callDate: string;
  callNumber: number;
  plate: { number: string; region: string | null; class: string | null; kana: string | null };
  vehicleHint: string | null;
  lifecycle: 'open' | 'reviewing' | 'final';
  epoch: number;
  seq: number;
};
export type WorkList = { items: WorkSummary[]; nextToken: string | null };
export type FieldReading = {
  inputs: Partial<
    Record<
      'itemId' | 'unitCode' | 'weight' | 'grossWeight' | 'tareWeight' | 'dustRate' | 'deductionWeight' | 'garbageWeight',
      string
    >
  >;
  recorded: { readingId: string; value: number; unitCode: string; source: 'small' | 'truck' } | null;
  createdByRequestId: string | null;
};
export type FieldLine = {
  lineId: string;
  version: number;
  fence: number;
  readings: Record<string, FieldReading>;
};
export type PendingContext = {
  sourceId: string;
  activeAdoptionId: string;
  pendingRevisionId: string;
  pendingRawVersion: number;
  baseCoreSlipVersion: number;
  bindingId: string;
  bindingVersion: number;
};
export type FieldSourceState = {
  lineId: string;
  rawLineVersion: number;
  latestSourceVersion: number | null;
  rawDirty: boolean;
  pendingContext: PendingContext | null;
  coreGate: 'UNADOPTED' | 'EDITABLE_PENDING' | 'CORE_LOCKED' | 'RECONCILIATION_REQUIRED';
};
export type RecordedSource = {
  sourceVersion: number;
  sourceEpoch: number;
  sourceLineId: string;
  sourceLineVersion: number;
  productId: string | null; // null＝品名未入力（10-26 晚 裁定 141・masterRevision は 0×64・kg だけ）
  source: 'small';
  unitCode: string;
  masterRevision: string;
  grossDecimal: string;
  deductionDecimal: string;
  measurementVersion?: 2;
  tareDecimal?: string;
  dustRateDecimal?: string;
};
export type ReadingSource = {
  lineId: string;
  readingId: string;
  currentLineVersion: number;
  sourceStatus: 'UNRECORDED' | 'UNAVAILABLE' | 'AUTHORITATIVE';
  recordedSource: RecordedSource | null;
};
export type FieldSnapshot = {
  workId: string;
  atCursor: Cursor;
  kernel: {
    wireVersion: 'sw-wire/1';
    kind: 'snapshot';
    result: {
      workId: string;
      cursor: Cursor;
      state: {
        workId: string;
        epoch: number;
        seq: number;
        lifecycle: WorkSummary['lifecycle'];
        lines: Record<string, FieldLine>;
        deletedLineIds: string[];
        deletedReadingIds: string[];
      };
      summary: WorkSummary;
      leases: { lineId: string; held: boolean; holderRef: string | null; expiresAtMs: number | null }[];
      leaseAsOfMs: number;
    };
  };
  fieldState: {
    fieldPart: { status: 'weighing' | 'complete'; version: number; changedAtCursor: Cursor };
    sourceStates: FieldSourceState[];
  };
  readingSources: ReadingSource[];
};

export class FieldProtocolError extends Error {
  constructor() {
    super('Invalid FIELD response');
  }
}
function requireSchema(ok: unknown): asserts ok {
  if (!ok) throw new FieldProtocolError();
}
type Obj = Record<string, unknown>;
function object(value: unknown): Obj {
  requireSchema(value !== null && typeof value === 'object' && !Array.isArray(value));
  requireSchema(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
  return value as Obj;
}
function keys(value: unknown, names: string[]): Obj {
  const o = object(value);
  const actual = Object.keys(o);
  requireSchema(actual.length === names.length && actual.every((k) => names.includes(k)));
  return o;
}
function utf8Length(value: string) {
  let size = 0;
  for (const char of value) {
    const cp = char.codePointAt(0)!;
    requireSchema(cp < 0xd800 || cp > 0xdfff);
    size += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
  }
  return size;
}
function text(value: unknown, max = 4096): string {
  requireSchema(typeof value === 'string' && utf8Length(value) <= max);
  return value;
}
function opaque(value: unknown, max = 128): string {
  const s = text(value, max);
  requireSchema(
    s.trim() !== '' &&
      ![...s].some((c) => c.codePointAt(0)! < 32 || (c.codePointAt(0)! >= 127 && c.codePointAt(0)! <= 159)) &&
      !['__proto__', 'constructor', 'prototype'].includes(s)
  );
  return s;
}
function uuid(value: unknown): string {
  const s = text(value, 36);
  requireSchema(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s));
  return s;
}
function integer(value: unknown, minimum = 1): number {
  requireSchema(typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum);
  return value;
}
function bool(value: unknown): boolean {
  requireSchema(typeof value === 'boolean');
  return value;
}
function option<T extends string>(value: unknown, values: readonly T[]): T {
  requireSchema(typeof value === 'string' && values.includes(value as T));
  return value as T;
}
function array(value: unknown): unknown[] {
  requireSchema(Array.isArray(value));
  return value;
}
function cursor(value: unknown): Cursor {
  const c = keys(value, ['epoch', 'seq']);
  return { epoch: integer(c.epoch), seq: integer(c.seq) };
}
function sameCursor(a: Cursor, b: Cursor) {
  return a.epoch === b.epoch && a.seq === b.seq;
}
function notAfter(a: Cursor, b: Cursor) {
  return a.epoch <= b.epoch && a.seq <= b.seq;
}
function timestamp(value: unknown) {
  const s = text(value, 64);
  requireSchema(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?\+09:00$/.test(s) && Number.isFinite(Date.parse(s))
  );
  return s;
}

/** Validate JSON tokens before parsing: duplicate keys must not disappear in axios/JSON.parse. */
function packet(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  requireSchema(utf8Length(value) <= 1048576);
  let i = 0;
  const space = () => {
    while (/\s/.test(value[i] ?? '') && i < value.length) i++;
  };
  const stringToken = (): string => {
    const start = i++;
    while (i < value.length) {
      if (value[i] === '\\') {
        i += 2;
        continue;
      }
      if (value[i++] === '"') return JSON.parse(value.slice(start, i)) as string;
    }
    throw new FieldProtocolError();
  };
  const scan = (depth: number): void => {
    requireSchema(depth < 64);
    space();
    if (value[i] === '{') {
      i++;
      space();
      const seen = new Set<string>();
      if (value[i] === '}') {
        i++;
        return;
      }
      while (i < value.length) {
        requireSchema(value[i] === '"');
        const key = stringToken();
        requireSchema(!seen.has(key));
        seen.add(key);
        space();
        requireSchema(value[i++] === ':');
        scan(depth + 1);
        space();
        if (value[i] === '}') {
          i++;
          return;
        }
        requireSchema(value[i++] === ',');
        space();
      }
      throw new FieldProtocolError();
    }
    if (value[i] === '[') {
      i++;
      space();
      if (value[i] === ']') {
        i++;
        return;
      }
      while (i < value.length) {
        scan(depth + 1);
        space();
        if (value[i] === ']') {
          i++;
          return;
        }
        requireSchema(value[i++] === ',');
      }
      throw new FieldProtocolError();
    }
    if (value[i] === '"') {
      stringToken();
      return;
    }
    const start = i;
    while (i < value.length && !/[\s,\]}]/.test(value[i])) i++;
    requireSchema(i > start);
  };
  try {
    scan(0);
    space();
    requireSchema(i === value.length);
    return JSON.parse(value) as unknown;
  } catch {
    throw new FieldProtocolError();
  }
}
function summary(value: unknown): WorkSummary {
  const s = keys(value, [
    'workId',
    'callDate',
    'callNumber',
    'plate',
    'vehicleHint',
    'lifecycle',
    'epoch',
    'seq',
  ]);
  uuid(s.workId);
  const date = text(s.callDate, 10);
  requireSchema(
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date
  );
  integer(s.callNumber);
  integer(s.epoch);
  integer(s.seq);
  option(s.lifecycle, ['open', 'reviewing', 'final']);
  const p = keys(s.plate, ['number', 'region', 'class', 'kana']);
  text(p.number, 32);
  for (const k of ['region', 'class', 'kana']) if (p[k] !== null) text(p[k], 64);
  if (s.vehicleHint !== null) text(s.vehicleHint, 256);
  return s as WorkSummary;
}
export function decodeFieldShifts(value: unknown): FieldShifts {
  const p = keys(packet(value), ['wireVersion', 'state', 'items', 'nextCursor']);
  requireSchema(p.wireVersion === 'field-staff-shifts/1');
  option(p.state, ['OPEN', 'CLOSED']);
  const seen = new Set<string>();
  const items = array(p.items);
  requireSchema(items.length <= 50);
  for (const item of items) {
    const s = keys(item, ['shiftId', 'mode', 'shiftState', 'openedAt', 'closedAt']);
    const id = uuid(s.shiftId);
    requireSchema(!seen.has(id));
    seen.add(id);
    option(s.mode, ['LIVE', 'TEST']);
    requireSchema(s.shiftState === p.state);
    timestamp(s.openedAt);
    if (s.closedAt !== null) timestamp(s.closedAt);
    requireSchema(s.shiftState === 'OPEN' ? s.closedAt === null : s.closedAt !== null);
  }
  if (p.nextCursor !== null) {
    const c = keys(p.nextCursor, ['beforeOpenedAt', 'beforeShiftId']);
    timestamp(c.beforeOpenedAt);
    uuid(c.beforeShiftId);
  }
  return p as FieldShifts;
}
export function decodeStaffContext(
  value: unknown,
  actor: string,
  shift: string,
  mode: FieldMode
): StaffContext {
  const c = keys(packet(value), [
    'wireVersion',
    'principalKind',
    'principalId',
    'deviceKey',
    'shiftId',
    'mode',
  ]);
  requireSchema(
    c.wireVersion === 'staff-work-context/1' &&
      c.principalKind === 'STAFF' &&
      c.principalId === actor &&
      c.shiftId === shift &&
      c.mode === mode
  );
  opaque(c.principalId);
  opaque(c.deviceKey);
  uuid(c.shiftId);
  return c as StaffContext;
}
export interface PcTabRegistration {
  wireVersion: 'field-pc-tab/1';
  workId: string;
  registered: true;
}
export function decodePcTabRegistration(value: unknown, workId: string): PcTabRegistration {
  const p = keys(packet(value), ['wireVersion', 'workId', 'registered']);
  requireSchema(p.wireVersion === 'field-pc-tab/1' && p.workId === workId && p.registered === true);
  uuid(p.workId);
  return p as unknown as PcTabRegistration;
}
export function decodeWorkList(value: unknown): WorkList {
  const p = keys(packet(value), ['wireVersion', 'kind', 'result']);
  requireSchema(p.wireVersion === 'sw-wire/1' && p.kind === 'list');
  const r = keys(p.result, ['items', 'nextToken']);
  const seen = new Set<string>();
  const items = array(r.items);
  requireSchema(items.length <= 100);
  for (const item of items) {
    const s = summary(item);
    requireSchema(!seen.has(s.workId));
    seen.add(s.workId);
  }
  if (r.nextToken !== null) opaque(r.nextToken, 1024);
  return r as WorkList;
}
function decimal(value: unknown): { digits: bigint; scale: number } {
  const s = text(value, 128);
  requireSchema(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(s));
  const [whole, fraction = ''] = s.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length };
}
function measuredNet(gross: unknown, deduction: unknown, unit: string): number {
  const g = decimal(gross),
    d = decimal(deduction);
  const scale = Math.max(g.scale, d.scale);
  const gv = g.digits * 10n ** BigInt(scale - g.scale),
    dv = d.digits * 10n ** BigInt(scale - d.scale);
  requireSchema(gv * 10n <= 999999n * 10n ** BigInt(scale) && dv <= gv && (unit === 'kg' || dv === 0n));
  // Only wire consistency, never a UI calculation or replacement for the server-recorded value.
  const digits = (gv - dv).toString().padStart(scale + 1, '0');
  return Number(scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits);
}
export function decodeFieldSnapshot(value: unknown): FieldSnapshot {
  const p = keys(packet(value), ['wireVersion', 'kind', 'result']);
  requireSchema(p.wireVersion === 'field-producer/1' && p.kind === 'snapshotV2');
  const r = keys(p.result, ['workId', 'atCursor', 'kernel', 'fieldState', 'readingSources']);
  uuid(r.workId);
  const cut = cursor(r.atCursor);
  const k = keys(r.kernel, ['wireVersion', 'kind', 'result']);
  requireSchema(k.wireVersion === 'sw-wire/1' && k.kind === 'snapshot');
  const kr = keys(k.result, ['workId', 'cursor', 'state', 'summary', 'leases', 'leaseAsOfMs']);
  requireSchema(kr.workId === r.workId && sameCursor(cursor(kr.cursor), cut));
  integer(kr.leaseAsOfMs, 0);
  const state = keys(kr.state, [
    'workId',
    'epoch',
    'seq',
    'lifecycle',
    'lines',
    'deletedLineIds',
    'deletedReadingIds',
  ]);
  requireSchema(
    state.workId === r.workId && sameCursor({ epoch: integer(state.epoch), seq: integer(state.seq) }, cut)
  );
  option(state.lifecycle, ['open', 'reviewing', 'final']);
  const s = summary(kr.summary);
  requireSchema(s.workId === r.workId && sameCursor(s, cut) && s.lifecycle === state.lifecycle);
  const lines = object(state.lines);
  const readings = new Map<string, { line: string; value: Obj }>();
  for (const [lineId, v] of Object.entries(lines)) {
    opaque(lineId);
    const l = keys(v, ['lineId', 'version', 'fence', 'readings']);
    requireSchema(l.lineId === lineId);
    integer(l.version);
    integer(l.fence);
    for (const [readingId, raw] of Object.entries(object(l.readings))) {
      opaque(readingId);
      requireSchema(!readings.has(readingId));
      const rd = keys(raw, ['inputs', 'recorded', 'createdByRequestId']);
      for (const [field, val] of Object.entries(object(rd.inputs))) {
        option(field, [
          'itemId',
          'unitCode',
          'weight',
          'grossWeight',
          'tareWeight',
          'dustRate',
          'deductionWeight',
          // garbageWeight は保留・不用（旧端の包みを断らないため残す）。ゴミは itemId 'gomi' の読取で来る（契約 field-gomi-contract §1）
          'garbageWeight',
        ]);
        text(val);
      }
      if (rd.createdByRequestId !== null) opaque(rd.createdByRequestId);
      if (rd.recorded !== null) {
        const rec = keys(rd.recorded, ['readingId', 'value', 'unitCode', 'source']);
        requireSchema(
          rec.readingId === readingId &&
            typeof rec.value === 'number' &&
            Number.isFinite(rec.value) &&
            rec.value >= 0
        );
        opaque(rec.unitCode);
        option(rec.source, ['small', 'truck']);
      }
      readings.set(readingId, { line: lineId, value: rd });
    }
  }
  const tombstones = (value: unknown, live: Set<string>) => {
    const seen = new Set<string>();
    for (const v of array(value)) {
      const id = opaque(v);
      requireSchema(!seen.has(id) && !live.has(id));
      seen.add(id);
    }
    return seen;
  };
  const deletedLines = tombstones(state.deletedLineIds, new Set(Object.keys(lines)));
  tombstones(state.deletedReadingIds, new Set(readings.keys()));
  const leased = new Set<string>();
  for (const v of array(kr.leases)) {
    const lease = keys(v, ['lineId', 'held', 'holderRef', 'expiresAtMs']);
    const id = opaque(lease.lineId);
    requireSchema(Object.prototype.hasOwnProperty.call(lines, id) && !leased.has(id));
    leased.add(id);
    bool(lease.held);
    if (lease.held) {
      opaque(lease.holderRef);
      requireSchema(integer(lease.expiresAtMs) > integer(kr.leaseAsOfMs, 0));
    } else requireSchema(lease.holderRef === null && lease.expiresAtMs === null);
  }
  requireSchema(leased.size === Object.keys(lines).length);
  const fs = keys(r.fieldState, ['fieldPart', 'sourceStates']);
  const part = keys(fs.fieldPart, ['status', 'version', 'changedAtCursor']);
  option(part.status, ['weighing', 'complete']);
  integer(part.version);
  requireSchema(notAfter(cursor(part.changedAtCursor), cut));
  const sourceLines = new Set<string>();
  for (const v of array(fs.sourceStates)) {
    const st = keys(v, [
      'lineId',
      'rawLineVersion',
      'latestSourceVersion',
      'rawDirty',
      'pendingContext',
      'coreGate',
    ]);
    const id = opaque(st.lineId);
    requireSchema(
      !sourceLines.has(id) && (Object.prototype.hasOwnProperty.call(lines, id) || deletedLines.has(id))
    );
    sourceLines.add(id);
    integer(st.rawLineVersion);
    if (Object.prototype.hasOwnProperty.call(lines, id))
      requireSchema(st.rawLineVersion === object(lines[id]).version);
    bool(st.rawDirty);
    if (st.latestSourceVersion !== null) requireSchema(integer(st.latestSourceVersion) <= cut.seq);
    option(st.coreGate, ['UNADOPTED', 'EDITABLE_PENDING', 'CORE_LOCKED', 'RECONCILIATION_REQUIRED']);
    if (st.pendingContext !== null) {
      const pc = keys(st.pendingContext, [
        'sourceId',
        'activeAdoptionId',
        'pendingRevisionId',
        'pendingRawVersion',
        'baseCoreSlipVersion',
        'bindingId',
        'bindingVersion',
      ]);
      requireSchema(pc.sourceId === id);
      uuid(pc.activeAdoptionId);
      uuid(pc.pendingRevisionId);
      uuid(pc.bindingId);
      integer(pc.pendingRawVersion);
      integer(pc.baseCoreSlipVersion, 0);
      integer(pc.bindingVersion);
      requireSchema(st.coreGate !== 'UNADOPTED');
    } else requireSchema(st.coreGate === 'UNADOPTED');
  }
  requireSchema(Object.keys(lines).every((id) => sourceLines.has(id)));
  const seen = new Set<string>();
  let previous: { line: string; reading: string } | null = null;
  for (const v of array(r.readingSources)) {
    const row = keys(v, ['lineId', 'readingId', 'currentLineVersion', 'sourceStatus', 'recordedSource']);
    const line = opaque(row.lineId),
      id = opaque(row.readingId);
    const live = readings.get(id);
    requireSchema(
      live && live.line === line && !seen.has(id) && row.currentLineVersion === object(lines[line]).version
    );
    seen.add(id);
    requireSchema(!previous || previous.line < line || (previous.line === line && previous.reading < id));
    previous = { line, reading: id };
    option(row.sourceStatus, ['UNRECORDED', 'UNAVAILABLE', 'AUTHORITATIVE']);
    if (row.sourceStatus === 'UNRECORDED') {
      requireSchema(live.value.recorded === null && row.recordedSource === null);
      continue;
    }
    requireSchema(live.value.recorded !== null);
    if (row.sourceStatus === 'UNAVAILABLE') {
      requireSchema(row.recordedSource === null);
      continue;
    }
    const source = object(row.recordedSource);
    const fiveMeasurement = ['measurementVersion', 'tareDecimal', 'dustRateDecimal'].some((key) =>
      Object.prototype.hasOwnProperty.call(source, key)
    );
    const sourceKeys = [
      'sourceVersion',
      'sourceEpoch',
      'sourceLineId',
      'sourceLineVersion',
      'productId',
      'source',
      'unitCode',
      'masterRevision',
      'grossDecimal',
      'deductionDecimal',
      ...(fiveMeasurement ? ['measurementVersion', 'tareDecimal', 'dustRateDecimal'] : []),
    ];
    const src = keys(source, sourceKeys);
    if (fiveMeasurement) {
      requireSchema(Reflect.ownKeys(src).length === sourceKeys.length);
      for (const key of sourceKeys) {
        const descriptor = Object.getOwnPropertyDescriptor(src, key);
        requireSchema(descriptor?.enumerable && Object.prototype.hasOwnProperty.call(descriptor, 'value'));
      }
    }
    requireSchema(integer(src.sourceVersion) <= cut.seq && integer(src.sourceEpoch) <= cut.epoch);
    opaque(src.sourceLineId);
    integer(src.sourceLineVersion);
    const revision = text(src.masterRevision, 64);
    const unassigned = src.productId === null;
    requireSchema(unassigned === (revision === UNASSIGNED_REVISION));
    const garbage = src.productId === GARBAGE_PRODUCT_ID;
    requireSchema(garbage === (revision === GARBAGE_REVISION));
    if (!unassigned && !garbage) {
      const product = text(src.productId, 19);
      requireSchema(/^[1-9][0-9]{0,18}$/.test(product) && BigInt(product) <= 9223372036854775807n);
    }
    requireSchema(src.source === 'small' && /^[0-9a-f]{64}$/.test(revision));
    const unit = opaque(src.unitCode);
    requireSchema((!unassigned && !garbage) || unit === 'kg');
    const rec = object(live.value.recorded);
    requireSchema(rec.unitCode === unit && rec.source === src.source);
    if (fiveMeasurement) {
      try {
        verifyFieldFiveMeasurementSource(src, rec.value);
      } catch {
        throw new FieldProtocolError();
      }
    } else requireSchema(rec.value === measuredNet(src.grossDecimal, src.deductionDecimal, unit));
  }
  requireSchema(seen.size === readings.size);
  return r as FieldSnapshot;
}
export function acceptFieldSnapshot(current: FieldSnapshot | null, next: FieldSnapshot, work: string) {
  return (
    next.workId === work &&
    (!current ||
      (current.workId === work &&
        next.atCursor.epoch >= current.atCursor.epoch &&
        next.atCursor.seq >= current.atCursor.seq &&
        next.kernel.result.leaseAsOfMs >= current.kernel.result.leaseAsOfMs))
  );
}
