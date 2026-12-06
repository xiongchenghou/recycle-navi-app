import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// A separate, trusted read. PC tab registration need not advance the work cursor;
// callers therefore read this on every refresh and again before deleting.
const reasons = new Set(['WORK_NOT_EDITABLE', 'WORK_ALREADY_SUBMITTED', 'PC_TAB_CREATED', 'WORK_HAS_ASSOCIATIONS', 'LEGACY_HISTORY_UNPROVEN']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const invalid = () => { throw new TypeError('field discard eligibility: invalid reply'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== names.length || names.some(name => {
        const d = Object.getOwnPropertyDescriptor(value, name);
        return !d || !d.enumerable || !Object.hasOwn(d, 'value');
      })) invalid();
}
function cursor(value) {
  exact(value, ['epoch', 'seq']);
  for (const key of ['epoch', 'seq']) if (!Number.isSafeInteger(value[key]) || value[key] < 1 || Object.is(value[key], -0)) invalid();
}
export function decodeFieldWorkDiscardEligibility(value, expected) {
  exact(value, ['wireVersion', 'workId', 'atCursor', 'eligible', 'reasonCode']);
  if (value.wireVersion !== 'field-discard-eligibility/1' || typeof value.workId !== 'string' || !uuid.test(value.workId) ||
      expected?.workId !== value.workId || typeof value.eligible !== 'boolean' ||
      (value.eligible ? value.reasonCode !== null : !reasons.has(value.reasonCode))) invalid();
  cursor(value.atCursor);
  if (expected.minCursor !== undefined && expected.minCursor !== null) {
    cursor(expected.minCursor);
    if (value.atCursor.epoch !== expected.minCursor.epoch || value.atCursor.seq < expected.minCursor.seq) invalid();
  }
  return Object.freeze({ ...value, atCursor: Object.freeze({ ...value.atCursor }) });
}
export function decodeFieldWorkDiscardEligibilityJson(text, expected) {
  return decodeFieldWorkDiscardEligibility(parseFieldReplyJson(text), expected);
}
