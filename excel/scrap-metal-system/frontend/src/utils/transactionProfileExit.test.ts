import { describe, expect, it } from 'vitest';
import { profileChoiceExitFor } from './transactionProfileExit';

describe('「資料を選び直せない」の赤帯に出口を出す判断', () => {
  it.each(['SESSION_CLOSED', 'ORDER_CONTEXT_CHANGED', 'SAVED_ORDER_CONTEXT_REQUIRED', 'OWNER_CONTEXT_REQUIRED', 'SOURCE_CHANGED'])(
    '待っても直らない理由 %s は出口を出す', (reason) => {
      expect(profileChoiceExitFor('s1', { ready: false, canReselect: false, reason })).toEqual({ sessionId: 's1', reason });
    });

  it('署名待ち・収下待ち（理由なしで未準備を含む）は出口にしない（待てば直る）', () => {
    for (const reason of ['WAITING_SIGNATURE', 'WAITING_COLLECTION', null, undefined])
      expect(profileChoiceExitFor('s1', { ready: false, canReselect: false, reason })).toBeNull();
  });

  it('選び直せる状態（ready かつ canReselect）は出口を出さない', () => {
    expect(profileChoiceExitFor('s1', { ready: true, canReselect: true, reason: null })).toBeNull();
    // 理由の文字が残っていても、準備済みで選び直せるなら出口は要らない
    expect(profileChoiceExitFor('s1', { ready: true, canReselect: true, reason: 'LEFTOVER' })).toBeNull();
  });

  it('文脈が読めない・保存した控えが古いときは STALE の出口', () => {
    expect(profileChoiceExitFor('s1', null)).toEqual({ sessionId: 's1', reason: 'STALE' });
    expect(profileChoiceExitFor('s1', undefined)).toEqual({ sessionId: 's1', reason: 'STALE' });
  });

  it('受付 id が無ければ放す相手が無いので出さない', () => {
    expect(profileChoiceExitFor(null, { ready: false, canReselect: false, reason: 'SESSION_CLOSED' })).toBeNull();
    expect(profileChoiceExitFor(undefined, null)).toBeNull();
    expect(profileChoiceExitFor('', null)).toBeNull();
  });
});
