import { describe, expect, it } from 'vitest';
import { PEN_RETURN_HINT_MS, penReturnHintApplies, penWasUsed } from './counterPenGuide';

describe('署名の「ペン」案内（D 草稿 一-1・二-1・大王 10-25）', () => {
  it('放笔の札は約 8 秒', () => {
    expect(PEN_RETURN_HINT_MS).toBe(8000);
  });

  it('🔴 この署名で一度でもペンが落ちたか（指だけの客には放笔の札を出さない）', () => {
    expect(penWasUsed([])).toBe(false);
    expect(penWasUsed(['touch', 'touch'])).toBe(false);
    expect(penWasUsed(['mouse', null, undefined])).toBe(false);
    expect(penWasUsed(['touch', 'pen'])).toBe(true);
    // 書き直して最後は指で書いても、ペンは一度取られている —— 戻してもらう
    expect(penWasUsed(['pen', 'touch'])).toBe(true);
  });

  it('放笔の札は「お取引の内容」の頁で、ペンを使った同じ受付だけ', () => {
    const mark = { sessionId: 's1', at: 1 };
    expect(penReturnHintApplies({ step: 'DETAILS', sessionId: 's1', mark })).toBe(true);
    expect(penReturnHintApplies({ step: 'DETAILS', sessionId: 's2', mark })).toBe(false);
    expect(penReturnHintApplies({ step: 'SIGNATURE', sessionId: 's1', mark })).toBe(false);
    expect(penReturnHintApplies({ step: 'PROFILE', sessionId: 's1', mark })).toBe(false);
    expect(penReturnHintApplies({ step: 'DETAILS', sessionId: 's1', mark: null })).toBe(false);
    expect(penReturnHintApplies({ step: 'DETAILS', sessionId: null, mark })).toBe(false);
  });
});
