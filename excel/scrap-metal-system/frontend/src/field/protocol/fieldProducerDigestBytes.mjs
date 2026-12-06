import { normalizeFieldProducerEnvelope, producerBusinessArray } from './fieldProducerCommand.mjs';

// Pure sw-digest/2 FIELD framing. An explicit scope shape is not proof of authenticated origin.
// The caller must get principal/device binding from a trusted server qualification boundary.
// Original STAFF sw-digest/1 is deliberately outside this module.
const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = () => { throw new TypeError('field producer digest: invalid input'); };
function checkedScope(value) {
  const names = ['principalKind', 'principalId', 'boundDeviceKey'];
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      return !descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value');
    })) fail();
  if (value.principalKind !== 'FIELD_TERMINAL' || typeof value.principalId !== 'string' ||
    !uuid.test(value.principalId) || typeof value.boundDeviceKey !== 'string') fail();
  return { ...value };
}
export function producerCanonicalInput(envelope, scope) {
  const principal = checkedScope(scope), normalized = normalizeFieldProducerEnvelope(envelope);
  if (principal.boundDeviceKey !== normalized.deviceKey) fail();
  return [normalized.command.type, 'field-producer/1', 'sw-digest/2', principal.principalKind,
    principal.principalId, principal.boundDeviceKey, producerBusinessArray(normalized.command)];
}
function header(tag, count) {
  if (!Number.isSafeInteger(count) || count < 0 || count > 0xffffffff) fail();
  const bytes = new Uint8Array(5); bytes[0] = tag;
  new DataView(bytes.buffer).setUint32(1, count, false);
  return bytes;
}
function frame(value, chunks) {
  if (value === null) chunks.push(Uint8Array.of(0));
  else if (typeof value === 'boolean') chunks.push(Uint8Array.of(value ? 2 : 1));
  else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) fail();
    const bytes = new Uint8Array(9); bytes[0] = 3;
    new DataView(bytes.buffer).setBigUint64(1, BigInt(value), false); chunks.push(bytes);
  } else if (typeof value === 'string') {
    // Strings already passed the reused command/scope scalar validation; no normalization or BOM.
    const bytes = encoder.encode(value); chunks.push(header(4, bytes.length), bytes);
  } else if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) fail();
    chunks.push(header(5, value.length)); for (const item of value) frame(item, chunks);
  } else fail();
}
export function fieldProducerDigestBytes(envelope, scope) {
  const chunks = []; frame(producerCanonicalInput(envelope, scope), chunks);
  const output = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}
