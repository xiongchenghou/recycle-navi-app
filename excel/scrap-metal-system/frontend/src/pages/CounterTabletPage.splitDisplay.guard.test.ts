import { describe, expect, it } from 'vitest';
import src from './CounterTabletPage.tsx?raw';

/** 拆単 B2 の iPad の接線（Codex #1320）。頁は描画テストで届かないので文字列で守る */
describe('CounterTabletPage の拆単', () => {
  it('母数: 頁を読めている', () => {
    expect(src.length).toBeGreaterThan(100_000);
  });
  it('🔴 明細の預かりは段ではなく counterDisplayHeld で決める（ポーリングと払い出しの両方）', () => {
    expect(src).toContain('if (!displayHeldRef.current || newChoice) {');
    expect(src).toContain('displayHeldRef.current = counterDisplayHeld(step, splitPage, splitTurn != null || splitResign != null)');
    expect(src).toContain('if (counterDisplayHeld(step, splitPage, splitTurn != null || splitResign != null)) return;');
  });
  it('🔴 自動の確定が終わったら印をつけ、明細の面へ渡す', () => {
    expect(src).toContain('finishAfterDetails().finally(() => setSplitAutoDoneFor(id))');
    expect(src).toContain('awaitingPc={splitDetailsAwaitsPc({ awaitingPc, turn: splitTurn, resign: splitResign != null, autoDone: splitAutoDoneFor === session?.id })}');
  });
});
