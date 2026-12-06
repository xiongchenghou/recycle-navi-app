// Object-shape codec for producer-freeze-v1.json c91d333d…811a2c8a.
// Not server authentication: callers must obtain the receipt from the verified FIELD channel.
// Does not parse JSON tokens (duplicate keys/lexical integer spelling need a wire parser).
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const credentialPattern = /^field1\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const encoder = new TextEncoder();
const fail = () => { throw new TypeError('field pairing: invalid receipt shape'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      return !descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value');
    })) fail();
}
function canonicalUuid(value) { if (typeof value !== 'string' || !uuid.test(value)) fail(); }
function device(value) {
  if (typeof value !== 'string' || !value.startsWith('fd_')) fail();
  canonicalUuid(value.slice(3));
}
function label(value) {
  if (typeof value !== 'string') fail();
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = value.charCodeAt(++i);
      if (!(low >= 0xdc00 && low <= 0xdfff)) fail();
    } else if (code >= 0xdc00 && code <= 0xdfff) fail();
  }
  if (encoder.encode(value).length > 64) fail();
}
export function decodeFieldQualification(value) {
  exact(value, ['wireVersion', 'principalKind', 'principalId', 'deviceKey', 'qualificationId', 'shiftId',
    'purpose', 'mode', 'credentialRevision', 'terminalState', 'shiftState', 'expiresAtMs']);
  if (value.wireVersion !== 'field-qualification/1' || value.principalKind !== 'FIELD_TERMINAL' ||
    value.purpose !== 'FIELD' || !['LIVE', 'TEST'].includes(value.mode) || value.terminalState !== 'ACTIVE' ||
    value.shiftState !== 'OPEN' || value.expiresAtMs !== null ||
    !Number.isSafeInteger(value.credentialRevision) || value.credentialRevision < 1) fail();
  canonicalUuid(value.principalId); canonicalUuid(value.qualificationId); canonicalUuid(value.shiftId); device(value.deviceKey);
  return { ...value };
}
export function decodeFieldJoinReceipt(value) {
  exact(value, ['wireVersion', 'terminalId', 'deviceKey', 'terminalLabel', 'credential', 'qualification']);
  if (value.wireVersion !== 'field-join/1') fail();
  canonicalUuid(value.terminalId); device(value.deviceKey); label(value.terminalLabel);
  if (typeof value.credential !== 'string' || !credentialPattern.test(value.credential)) fail();
  const qualification = decodeFieldQualification(value.qualification);
  if (qualification.principalId !== value.terminalId || qualification.deviceKey !== value.deviceKey) fail();
  // Independence/randomness of server-minted identifiers is a server invariant, not inferred from shape.
  return { ...value, qualification };
}
