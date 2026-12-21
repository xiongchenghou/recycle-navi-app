import { describe, expect, it } from 'vitest';
import { blockedPressFlashArmed, greetReturningFor, nextGreetReturning, phoneEmptyNoteShown } from './counterFaceGates';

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

describe('nextGreetReturning（以前にも来た客かの控え）', () => {
  const first = { sessionId: 'a', value: false };
  it('確定した後（ended あり）の null では消さない —— 「次回からは…」が出なくなる', () => {
    expect(nextGreetReturning(first, 'a', null, 'AWAITING_PC')).toBe(first);
    expect(nextGreetReturning(first, 'a', undefined, 'COMPLETED')).toBe(first);
  });
  it('受付中の null は客が外れたということなので受ける', () => {
    expect(nextGreetReturning({ sessionId: 'a', value: true }, 'a', null, null)).toEqual({ sessionId: 'a', value: null });
  });
  it('別の受付の答えは引き継がない', () => {
    expect(nextGreetReturning(first, 'b', null, 'AWAITING_PC')).toEqual({ sessionId: 'b', value: null });
  });
  it('答えが来たら替え、同じなら同じ物を返す（描き直さない）', () => {
    expect(nextGreetReturning(first, 'a', true, null)).toEqual({ sessionId: 'a', value: true });
    expect(nextGreetReturning(first, 'a', false, null)).toBe(first);
  });
});
