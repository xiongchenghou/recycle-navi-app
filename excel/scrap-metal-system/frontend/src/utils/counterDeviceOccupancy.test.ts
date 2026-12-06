import { describe, expect, it } from 'vitest';
import { resolveOccupancyFace } from './counterDeviceOccupancy';

const NOW = new Date('2026-09-26T10:10:00+09:00');

describe('resolveOccupancyFace —— 受付端末を何が押さえているか', () => {
  it('何も無ければ FREE（強制解放の釦を出さない）', () => {
    expect(resolveOccupancyFace({ suspendedCount: 0 }, NOW)).toEqual({ kind: 'FREE' });
    expect(resolveOccupancyFace(null, NOW)).toEqual({ kind: 'FREE' });
  });

  it('接客中なら車号・段・何分前から（時刻は JST として読む）', () => {
    const face = resolveOccupancyFace({
      live: { plateNo: '1234', operatorName: '真', step: 'SIGNATURE', since: '2026-09-26T10:05:00' },
      suspendedCount: 0,
    }, NOW);
    expect(face).toMatchObject({ kind: 'HELD', live: { plateNo: '1234', operatorName: '真', sinceMinutes: 5 } });
    expect(face.kind === 'HELD' && face.live?.stepKey).toBeTruthy();
  });

  it('一時中断だけ残っていても HELD（強制解放で片付く物がある）', () => {
    expect(resolveOccupancyFace({ live: null, suspendedCount: 2 }, NOW))
      .toEqual({ kind: 'HELD', live: null, suspendedCount: 2, resident: null });
  });

  it('確認済みの画面が出たままの iPad は押さえている扱い（強制解放の釦を出す）', () => {
    const face = resolveOccupancyFace({ resident: { sessionId: 's', plateNo: '3', confirmedAt: '2026-11-07T15:32:20' } },
      new Date('2026-11-07T15:40:20+09:00'));
    expect(face).toMatchObject({ kind: 'HELD', live: null, resident: { plateNo: '3', minutes: 8 } });
  });
});
