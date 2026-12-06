import { describe, expect, it } from 'vitest';
import { blockedPressFlashArmed, greetReturningFor, phoneEmptyNoteShown } from './counterFaceGates';

describe('#1611 A 審査の宿題（F1・F7・F9）', () => {
  it('F1: 電話の一句は必須の受付だけ', () => {
    expect(phoneEmptyNoteShown(true)).toBe(true);
    expect(phoneEmptyNoteShown(false)).toBe(false);
  });

  it('F7: 処理中は押せない釦を濃くしない', () => {
    expect(blockedPressFlashArmed(true, false)).toBe(true);
    expect(blockedPressFlashArmed(true, true)).toBe(false);
    expect(blockedPressFlashArmed(false, false)).toBe(false);
  });

  it('🔴 F9: 受付が替わった直後は前の客の「おかえり」を使わない', () => {
    const prev = { sessionId: 'a', value: true };
    expect(greetReturningFor(prev, 'a')).toBe(true);
    expect(greetReturningFor(prev, 'b')).toBeNull();
    expect(greetReturningFor(prev, null)).toBeNull();
    expect(greetReturningFor({ sessionId: null, value: true }, null)).toBeNull();
  });
});
