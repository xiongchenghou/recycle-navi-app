import { kernelCanonicalInput } from './fieldKernelDigestBytes.mjs';

// Capture only; caller owns identifiers, sequence and current version/fence.
// These private validation-only literals satisfy the existing validator's scope
// parameter. They are not a trusted actor/device, are never returned, and must
// never be used to authenticate, hash or send a real request.
const validationScope = Object.freeze({
  principalKind: 'FIELD_TERMINAL',
  principalId: '00000000-0000-0000-0000-000000000000',
  boundDeviceKey: 'raw-capture-validation-only',
});
const contextKeys = ['requestId', 'workId', 'epoch', 'lineId', 'readingId', 'expectedVersion', 'fence', 'clientSeq'];
const fail = () => { throw new TypeError('field raw command: invalid input'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}
export function captureFieldRawCommand(context, intent) {
  exact(context, contextKeys);
  if (!intent || ![Object.prototype, null].includes(Object.getPrototypeOf(intent))) fail();
  const descriptor = Object.getOwnPropertyDescriptor(intent, 'type');
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail();
  let payload;
  if (descriptor.value === 'appendReading') {
    exact(intent, ['type', 'inputs', 'createLine']);
    payload = { inputs: intent.inputs, source: 'small', createLine: intent.createLine };
  } else if (descriptor.value === 'inputChanged') {
    exact(intent, ['type', 'field', 'value']);
    payload = { field: intent.field, value: intent.value };
  } else fail();
  const command = { ...context, type: descriptor.value, payload };
  kernelCanonicalInput('line', {
    wireVersion: 'sw-wire/1', deviceKey: validationScope.boundDeviceKey,
    clientSessionKey: 'raw-capture-validation-only', command,
  }, validationScope);
  const captured = structuredClone(command);
  if (captured.type === 'appendReading') Object.freeze(captured.payload.inputs);
  Object.freeze(captured.payload);
  return Object.freeze(captured);
}
