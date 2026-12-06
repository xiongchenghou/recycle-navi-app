import { describe, expect, it } from 'vitest';
import { counterCancelMarked, counterCancelReleasesPointer, counterCancelStopsSave, counterSaveStillOwnsReceipt } from './counterCancelGuard';

describe('取り消した受付の保存（2026-11-25 本番 104037）', () => {
  const start = counterCancelMarked(new Set(), 'a', 'start');
  it('押した時点から止め、通っても止めたまま。送れなければ元へ戻す（営業を止めない）', () => {
    expect(counterCancelStopsSave(start, 'a')).toBe(true);
    expect(counterCancelStopsSave(counterCancelMarked(start, 'a', 'done'), 'a')).toBe(true);
    expect(counterCancelStopsSave(counterCancelMarked(start, 'a', 'failed'), 'a')).toBe(false);
  });
  it('別の受付・受付なしの保存は止めない', () => {
    expect(counterCancelStopsSave(start, 'b')).toBe(false);
    expect(counterCancelStopsSave(start, null)).toBe(false);
  });
  it('覚えを放すのは、取消が通った受付そのものだけ', () => {
    expect(counterCancelReleasesPointer('a', 'done', 'a')).toBe(true);
    expect(counterCancelReleasesPointer('a', 'start', 'a')).toBe(false);
    expect(counterCancelReleasesPointer('a', 'failed', 'a')).toBe(false);
    expect(counterCancelReleasesPointer('a', 'done', 'b')).toBe(false);
    expect(counterCancelReleasesPointer('a', 'done', null)).toBe(false);
  });
  it('送った後に取り消した保存の応答は標签のもの。別の受付に替わった・取り消していない切替には当てない', () => {
    expect(counterSaveStillOwnsReceipt(new Set(), 'a', 'a')).toBe(true);
    expect(counterSaveStillOwnsReceipt(new Set(), null, undefined)).toBe(true);
    expect(counterSaveStillOwnsReceipt(start, 'a', null)).toBe(true);
    expect(counterSaveStillOwnsReceipt(new Set(), 'a', null)).toBe(false);
    expect(counterSaveStillOwnsReceipt(start, 'a', 'b')).toBe(false);
    expect(counterSaveStillOwnsReceipt(start, null, 'a')).toBe(false);
  });
});
