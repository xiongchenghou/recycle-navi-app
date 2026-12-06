import { describe, expect, it } from 'vitest';
import { isSecretInput, isSecretName, SECRET_FIELD_WORDS } from './pcTraceSecret';

describe('pcTraceSecret', () => {
  it('名簿は後端と同じ 4 語', () => {
    expect([...SECRET_FIELD_WORDS]).toEqual(['password', 'passcode', 'one-time-code', 'pin']);
  });
  it.each(['password', 'newPassword', 'passcode', 'one-time-code', 'pin', 'pinCode', 'operator_pin', 'input[name=pin]', 'PIN'])(
    '秘密: %s', (n) => expect(isSecretName(n)).toBe(true));
  it.each(['shipping', 'mapping', 'pinyin', 'spinner', 'typing', 'unitPrice', '', undefined])(
    '秘密でない: %s', (n) => expect(isSecretName(n as string | undefined)).toBe(false));
  it('type=password と autocomplete は名前に関わらず秘密', () => {
    expect(isSecretInput('memo', { type: 'password' })).toBe(true);
    expect(isSecretInput('memo', { autocomplete: 'current-password' })).toBe(true);
    expect(isSecretInput('memo', { autocomplete: 'one-time-code' })).toBe(true);
    expect(isSecretInput('memo', { type: 'text', autocomplete: 'off' })).toBe(false);
    expect(isSecretInput('pin')).toBe(true);
  });
});
