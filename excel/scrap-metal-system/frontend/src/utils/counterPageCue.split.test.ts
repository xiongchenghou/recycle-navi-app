import { describe, expect, it } from 'vitest';
import { counterSplitCue } from './counterPageCue';

const none = { next: false, handback: false, mine: false };

describe('分けた伝票の頁の声（裁定 194〔仮番〕⑩）', () => {
  it('分けた頁に居ないときは何も言わない（普通の頁の判断へ任せる）', () => {
    expect(counterSplitCue(none)).toBeNull();
    expect(counterSplitCue({ ...none, resign: 'same' })).toBeNull();
    expect(counterSplitCue({ ...none, resign: 'return' })).toBeNull();
  });
  it('🔴 次の方・渡し直しは、その頁の句', () => {
    expect(counterSplitCue({ ...none, next: true })).toBe('split_next');
    expect(counterSplitCue({ ...none, handback: true })).toBe('split_first');
  });
  it('🔴 自分の分: 同じ方でしたは split_same・それ以外は split_mine', () => {
    expect(counterSplitCue({ ...none, mine: true })).toBe('split_mine');
    expect(counterSplitCue({ ...none, mine: true, resign: null })).toBe('split_mine');
    expect(counterSplitCue({ ...none, mine: true, resign: 'return' })).toBe('split_mine');
    expect(counterSplitCue({ ...none, mine: true, resign: 'same' })).toBe('split_same');
  });
  it('次の方は他の頁より先（前の人の頁が残っていても渡す相手を言う）', () => {
    expect(counterSplitCue({ next: true, handback: true, mine: true, resign: 'same' })).toBe('split_next');
    expect(counterSplitCue({ next: false, handback: true, mine: true })).toBe('split_first');
  });
  it('🔴 段が届く前は「次の方」を言わない（読み込み直した最後の人に鳴らさない）・受付が無い間は言う', () => {
    expect(counterSplitCue({ next: true, stepPending: true, handback: false, mine: false })).toBeNull();
    expect(counterSplitCue({ next: true, stepPending: false, handback: false, mine: false })).toBe('split_next');
    // 🔴 もう次の方の頁に居るなら、次の人が届いた未同期の 1 描画でも声を切らない（Codex #1330）
    expect(counterSplitCue({ next: true, stepPending: true, nextEntered: true, handback: false, mine: false })).toBe('split_next');
  });
});
