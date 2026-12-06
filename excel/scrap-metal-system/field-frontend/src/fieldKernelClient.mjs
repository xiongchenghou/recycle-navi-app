import { decodeFieldJoinReceipt } from './fieldPairingCodec.mjs';
import { kernelCanonicalInput } from './fieldKernelDigestBytes.mjs';
import { fieldKernelDigest, fieldProducerDigest } from './fieldWriteDigest.mjs';
import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';
import { normalizeFieldProducerEnvelope } from './fieldProducerCommand.mjs';

// An immutable, instance-bound write is prepared before dispatch, so a lost
// response still has its original recovery tuple. In-memory only, not a durable
// outbox or a complete sharedWorkTransport adapter; no automatic resend.
const invalid = () => { throw new TypeError('field kernel client: invalid prepared request'); };
function data(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).some(k => typeof k !== 'string' || !Object.getOwnPropertyDescriptor(value, k).enumerable ||
      !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), 'value'))) invalid();
}
function freeze(value) {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
export function createFieldKernelClient({ baseUrl, session, clientSessionKey, fetchImpl = globalThis.fetch,
  subtle = globalThis.crypto?.subtle, persistBeforeDispatch, canDispatch = () => true }) {
  if ((persistBeforeDispatch !== undefined && typeof persistBeforeDispatch !== 'function') ||
    typeof canDispatch !== 'function') invalid();
  function writable() {
    let allowed = false;
    try { allowed = canDispatch() === true; } catch { /* Fail closed without exposing private state. */ }
    if (!allowed) throw Object.assign(new Error('FIELD_WRITE_UNAVAILABLE'), { code: 'FIELD_WRITE_UNAVAILABLE' });
  }
  const bound = structuredClone(decodeFieldJoinReceipt(session));
  const scope = { principalKind: bound.qualification.principalKind, principalId: bound.terminalId, boundDeviceKey: bound.deviceKey };
  const context = { wireVersion: 'sw-wire/1', deviceKey: bound.deviceKey, clientSessionKey };
  const ports = createFieldKernelHttpPorts({ baseUrl, session: bound, clientSessionKey, fetchImpl });
  const owned = new WeakSet(), queryOnly = new WeakSet();
  function checked(prepared) { if (!prepared || !owned.has(prepared)) invalid(); return prepared; }
  return {
    readWorks: command => ports.readWorks(command),
    readCatalog: command => ports.readCatalog(command),
    readSnapshotV2: command => ports.readSnapshotV2(command),
    readDiscardEligibility: command => ports.readDiscardEligibility(command),
    async prepare(requestKind, command, mode) {
      if (mode !== undefined) {
        data(mode);
        if (Object.keys(mode).length !== 1 || !Object.hasOwn(mode, 'queryOnly') || mode.queryOnly !== true) invalid();
      }
      const forQuery = mode !== undefined;
      data(command);
      if (!['createWork', 'line', 'lease', 'producer'].includes(requestKind)) invalid();
      if (requestKind === 'producer') {
        // Captured before await; the original typed principal and command feed
        // the separate producer framing/profile, never the kernel line digest.
        const envelope = normalizeFieldProducerEnvelope({ ...context, wireVersion: 'field-producer/1', command });
        const digest = await fieldProducerDigest(envelope, scope, { subtle });
        const prepared = freeze({ requestKind, requestId: envelope.command.requestId,
          workId: envelope.command.workId, digest, command: envelope.command });
        owned.add(prepared); if (forQuery) queryOnly.add(prepared); return prepared;
      }
      let normalized = command;
      if (requestKind === 'line' && Object.hasOwn(command, 'status')) {
        if (command.status !== 'pending') invalid();
        normalized = { ...command }; delete normalized.status;
      }
      const names = requestKind === 'createWork' ? ['requestId', 'plate', 'vehicleHint'] : requestKind === 'lease'
        ? ['requestId', 'workId', 'epoch', 'lineId', 'expectedVersion', 'fence', 'clientSeq', 'action']
        : ['requestId', 'workId', 'epoch', 'lineId', 'readingId', 'expectedVersion', 'fence', 'clientSeq', 'type', 'payload'];
      if (Object.keys(normalized).length !== names.length || names.some(k => !Object.hasOwn(normalized, k))) invalid();
      const request = requestKind === 'line' ? { ...context, command: normalized } : { ...context, ...normalized };
      // Validate nested descriptors before copying them; never execute a getter.
      kernelCanonicalInput(requestKind, request, scope);
      if ((requestKind === 'lease' && normalized.action === 'takeover') ||
        (requestKind === 'line' && normalized.type === 'appendReading' && normalized.payload.source !== 'small')) invalid();
      const captured = structuredClone(normalized);
      const capturedRequest = requestKind === 'line' ? { ...context, command: captured } : { ...context, ...captured };
      const digest = await fieldKernelDigest(requestKind, capturedRequest, scope, { subtle });
      const prepared = freeze({ requestKind, requestId: captured.requestId,
        workId: requestKind === 'createWork' ? null : captured.workId, digest, command: captured });
      owned.add(prepared); if (forQuery) queryOnly.add(prepared); return prepared;
    },
    async send(value) {
      const prepared = checked(value);
      if (queryOnly.has(prepared)) throw Object.assign(new Error('FIELD_RECOVERY_QUERY_ONLY'), { code: 'FIELD_RECOVERY_QUERY_ONLY' });
      writable();
      if (persistBeforeDispatch) {
        try { await persistBeforeDispatch(prepared); }
        catch { throw Object.assign(new Error('FIELD_PERSISTENCE_UNAVAILABLE'), { code: 'FIELD_PERSISTENCE_UNAVAILABLE' }); }
        // The qualification can change while the storage transaction commits.
        // Its original is retained for lookup; never dispatch using a lost owner.
        writable();
      }
      if (prepared.requestKind === 'producer') return ports.businessWrite(prepared.command, prepared.digest);
      if (prepared.requestKind === 'createWork') return ports.createWork(prepared.command, prepared.digest);
      if (prepared.requestKind === 'lease') return ports.lease(prepared.command, prepared.digest);
      return ports.send(prepared.command, prepared.digest);
    },
    // Replay: the same requestId with the same bytes, after a query still answered "cannot tell". The server treats it
    // as the original (stored reply, or processed once if it never arrived). Same credential and scope by construction:
    // the prepared request belongs to this bound client. A lease is replayed too (a terminal that went offline at its lease would
    // otherwise have no way back): this client never reads the reply's expiry, it renews on a fixed timer, and a lease the server
    // no longer honours is refused on the next write and shown as the office working on the line.
    async replay(value) {
      const prepared = checked(value);
      writable();
      if (prepared.requestKind === 'producer') return ports.businessWrite(prepared.command, prepared.digest);
      if (prepared.requestKind === 'createWork') return ports.createWork(prepared.command, prepared.digest);
      if (prepared.requestKind === 'lease') return ports.lease(prepared.command, prepared.digest);
      return ports.send(prepared.command, prepared.digest);
    },
    async queryOutcome(value) {
      const prepared = checked(value), { requestKind, requestId, workId, digest } = prepared;
      if (requestKind === 'producer') return ports.queryProducerOutcome({ action: prepared.command.type, requestId, workId, digest });
      return ports.queryOutcome({ requestKind, requestId, workId, digest });
    },
  };
}
