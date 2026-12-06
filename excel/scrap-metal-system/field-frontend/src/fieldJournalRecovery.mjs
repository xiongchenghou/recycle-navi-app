const failure = code => Object.assign(new Error(code), {code});
const mismatch = () => {throw failure('FIELD_RECOVERY_ORIGINAL_MISMATCH');};
function descriptors(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) mismatch();
  const fields = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(fields).some(key => typeof key !== 'string' || !fields[key].enumerable ||
    !Object.hasOwn(fields[key], 'value'))) mismatch();
  return fields;
}
// Digest framing does not cover every command field. Compare the complete
// captured tuple/command too, without coercion, getters or property-order bias.
function equal(a, b, depth = 0) {
  if (depth > 16) mismatch();
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b);
  const left = descriptors(a), right = descriptors(b), names = Object.keys(left);
  return names.length === Object.keys(right).length && names.every(key => Object.hasOwn(right, key) &&
    equal(left[key].value, right[key].value, depth + 1));
}
export function assertFieldJournalOriginalEqual(original, prepared) {
  if (!equal(original, prepared)) mismatch();
}

// Requires the trusted private qualification/session lane and its live guard.
// The journal stores no credential/clientSessionKey: it cannot restore either,
// authorize a client, or grant send capability. No clearing, resend or new IDs.
export async function queryFieldJournalOriginal({journal, client, identity, canRecover}) {
  if (!journal || typeof journal.read !== 'function' || !client ||
    ['prepare', 'queryOutcome'].some(key => typeof client[key] !== 'function') || typeof canRecover !== 'function')
    throw failure('FIELD_RECOVERY_UNAVAILABLE');
  const fields = descriptors(identity), names = ['workId', 'lineId', 'readingId'];
  if (Object.keys(fields).length !== 3 || names.some(key => !Object.hasOwn(fields, key))) mismatch();
  const capturedIdentity = Object.fromEntries(names.map(key => [key, fields[key].value]));
  function current() {
    let active = false;
    try { active = canRecover() === true; } catch { /* A lost owner is never a current result. */ }
    if (!active) throw failure('FIELD_RECOVERY_UNAVAILABLE');
  }
  current();
  const record = await journal.read(capturedIdentity);
  current();
  if (!record || record.original === null) throw failure('FIELD_RECOVERY_ORIGINAL_UNAVAILABLE');
  if (names.some(key => record[key] !== capturedIdentity[key])) mismatch();
  const original = record.original, originalFields = descriptors(original);
  if (Object.keys(originalFields).length !== 5 ||
    ['requestKind', 'requestId', 'workId', 'digest', 'command'].some(key => !Object.hasOwn(originalFields, key))) mismatch();
  const prepared = await client.prepare(original.requestKind, original.command, {queryOnly: true});
  current();
  assertFieldJournalOriginalEqual(original, prepared);
  const result = await client.queryOutcome(prepared);
  current();
  return {record, result};
}
