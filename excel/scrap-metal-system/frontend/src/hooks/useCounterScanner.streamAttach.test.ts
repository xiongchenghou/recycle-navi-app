// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useCounterScanner } from './useCounterScanner';

/**
 * 🔴 2026-09-17 実機で踏んだ形を釘で留める。
 *
 * カメラは開けている（状態は READY ＝ 画面は何の文言も出さない）のに、
 * <b>枠が空のまま</b>だった。原因は順番: `<video>` は `camera === 'READY'` の
 * ときだけ描かれるのに、流を当てていたのは `setCamera('READY')` の手前で、
 * その時点で要素がまだ無く代入が素通りしていた。当て直す者は居ない。
 *
 * だから釘は「開けたかどうか」ではなく<b>「要素が現れた後に流が乗っているか」</b>に打つ。
 */
describe('カメラの流は <video> が現れた後に必ず乗る', () => {
  // 本物の MediaStreamTrack と同じく ended を購読できる（流が切れたら開き直すため・BOARD #8）
  const track = { stop: vi.fn(), readyState: 'live', label: 'CZUR Fancy', addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;

  beforeEach(() => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'videoinput', deviceId: 'czur-1', label: 'CZUR Fancy' },
        ]),
      },
    });
  });

  it('🔴 要素が「あとから」現れても流が乗る（実機で落ちていたのはここ）', async () => {
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));

    // 画面は READY になって初めて <video> を描く。その順番を再現する
    const el = document.createElement('video');
    (result.current.videoRef as (e: HTMLVideoElement | null) => void)(el);

    expect((el as unknown as { srcObject: unknown }).srcObject).toBe(stream);
  });

  it('陽性対照: 流を持っていなければ何も乗らない', () => {
    const { result } = renderHook(() => useCounterScanner(false));
    const el = document.createElement('video');
    (result.current.videoRef as (e: HTMLVideoElement | null) => void)(el);
    expect((el as unknown as { srcObject: unknown }).srcObject).toBeFalsy();
  });
});
