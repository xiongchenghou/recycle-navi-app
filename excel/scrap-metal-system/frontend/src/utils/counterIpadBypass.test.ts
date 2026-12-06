import { describe, expect, it } from 'vitest';
import { IPAD_BYPASS_NOTE_MAX, IPAD_BYPASS_REASONS, ipadBypassProblem } from './counterIpadBypass';

describe('iPad が使えないとき署名なしで進める記録の検査（後端と同じ）', () => {
  it('理由は 2 つだけ（客が帰ったは別の出口の理由）', () => {
    expect([...IPAD_BYPASS_REASONS]).toEqual(['IPAD_UNAVAILABLE', 'OTHER']);
  });
  it('理由が無い→reasonRequired／「その他」は備考必須／備考は 200 字まで', () => {
    expect(ipadBypassProblem(null, '')).toBe('reasonRequired');
    expect(ipadBypassProblem('OTHER', '   ')).toBe('noteRequired');
    expect(ipadBypassProblem('OTHER', 'x')).toBeNull();
    expect(ipadBypassProblem('IPAD_UNAVAILABLE', '')).toBeNull();
    expect(ipadBypassProblem('IPAD_UNAVAILABLE', 'あ'.repeat(IPAD_BYPASS_NOTE_MAX))).toBeNull();
    expect(ipadBypassProblem('IPAD_UNAVAILABLE', 'あ'.repeat(IPAD_BYPASS_NOTE_MAX + 1))).toBe('noteTooLong');
    expect(ipadBypassProblem('IPAD_UNAVAILABLE', `  ${'あ'.repeat(IPAD_BYPASS_NOTE_MAX)}  `)).toBeNull(); // 前後の空白は数えない
  });
});
