import { describe, expect, it } from 'vitest';
import { SCREEN_OFFLINE_AFTER_MS, fitScale, liveBaseline, liveFace, pickDevice, replayWindow } from './counterScreenLive';

describe('OCR 画面中継の観る側の判断', () => {
  it('まだ何も受けていなければ待ち', () => {
    expect(liveFace(null, 1000)).toEqual({ kind: 'WAITING' });
  });
  it('画面が止まっているだけ（客が立っている）の無音は中継中のまま', () => {
    expect(liveFace(0, 60_000)).toEqual({ kind: 'LIVE', sec: 60 });
  });
  it('全体スナップショットの周期を過ぎても来なければ途切れ', () => {
    expect(liveFace(0, SCREEN_OFFLINE_AFTER_MS + 1)).toEqual({ kind: 'OFFLINE' });
  });
  it('端末の画面を窓へ縮めて収める・拡大はしない', () => {
    expect(fitScale(1024, 768, 512, 768)).toBe(0.5);
    expect(fitScale(1024, 768, 2048, 2048)).toBe(1);
    expect(fitScale(0, 0, 100, 100)).toBe(1);
  });
  it('回放の範囲は JST の壁時計で組む', () => {
    const w = replayWindow('2026-10-16', '09:00', 30);
    expect(new Date(w.fromTs).toISOString()).toBe('2026-10-16T00:00:00.000Z');
    expect(w.toTs - w.fromTs).toBe(30 * 60_000);
  });
  it('端末は指名 → 今見ている → 最後に動いた の順で選ぶ', () => {
    const ds = [{ deviceId: 'a', lastReceivedAt: '2026-10-16T10:00:00' }, { deviceId: 'b', lastReceivedAt: '2026-10-16T10:05:00' }];
    expect(pickDevice(ds, 'a', 'b')).toBe('a');
    expect(pickDevice(ds, null, 'a')).toBe('a');
    expect(pickDevice(ds, null, null)).toBe('b');
    expect(pickDevice([], null, 'x')).toBe('x');
  });
  it('🔴 再生の基準は「最後の束」ではなく「いま」。画面が止まっていた分だけ進める（2026-10-17 総司令実測: 明細が 15〜20 秒遅れ）', () => {
    // 端末の時計で 1000 に最後の束。それを後端が受けたのは観る側の時計で 50_000、観始めたのは 70_000（20 秒の無音）
    // 旧: 1000 - 1500 → 以後の変化は全部「20 秒 + 1.5 秒」遅れて映る
    expect(liveBaseline(1000, 50_000, 70_000, 1500)).toBe(1000 + 20_000 - 1500);
    // 束が今届いたばかりなら従来どおり 1.5 秒だけ遅らせる
    expect(liveBaseline(1000, 70_000, 70_000, 1500)).toBe(-500);
  });
  it('観る側の時計が遅れていて「未来に受けた」ことになっても、基準を戻さない（遅れは従来より悪くならない）', () => {
    expect(liveBaseline(1000, 80_000, 70_000, 1500)).toBe(-500);
    expect(liveBaseline(1000, null, 70_000, 1500)).toBe(-500);
  });
});
