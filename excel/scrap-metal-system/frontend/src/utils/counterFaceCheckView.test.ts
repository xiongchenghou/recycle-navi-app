import { describe, expect, it } from 'vitest';
import { faceOptOutLine } from './counterFaceCheckView';
describe('faceOptOutLine', () => {
  it('読み込み中・失敗は釦を出さない', () => {
    expect(faceOptOutLine(null, false).action).toBeNull();
    expect(faceOptOutLine(null, true)).toMatchObject({ textKey: 'faceCheck.optOut.failed', action: null });
  });
  it('停止中は再開・顔ありと顔なしは停止', () => {
    expect(faceOptOutLine({ hasFace: false, optedOut: true, optedOutAt: '2026-11-13T10:00:00' }, false)).toEqual({ textKey: 'faceCheck.optOut.stopped', at: '2026/11/13', action: 'resume' });
    expect(faceOptOutLine({ hasFace: true, capturedAt: '2026-11-01T09:00:00', optedOut: false }, false)).toEqual({ textKey: 'faceCheck.optOut.hasFace', at: '2026/11/01', action: 'stop' });
    expect(faceOptOutLine({ hasFace: false, optedOut: false }, false).action).toBe('stop');
  });
});
