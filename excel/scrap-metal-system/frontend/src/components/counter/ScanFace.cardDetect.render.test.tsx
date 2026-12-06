// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScanFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { CARD_DETECT_H, CARD_DETECT_INTERVAL_MS, CARD_DETECT_W } from '../../utils/counterCardDetect';

/* P03 開場動画の出口 ③（大王 10-26 06:48・草稿 ⑤）: 台に証明書が置かれたら「✓ 証明書を検知しました」→ 淡く消えて取景へ */
vi.mock('../../hooks/usePrefersReducedMotion', () => ({ usePrefersReducedMotion: () => false }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 900, height: 500 }] }));

/** 灰色の台（明るさ 120）。card なら 22,18 から 18×11 の白い札 */
function rgba(card: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(CARD_DETECT_W * CARD_DETECT_H * 4);
  for (let y = 0; y < CARD_DETECT_H; y++) {
    for (let x = 0; x < CARD_DETECT_W; x++) {
      const v = card && x >= 22 && x < 40 && y >= 18 && y < 29 ? 225 : 120;
      const o = (y * CARD_DETECT_W + x) * 4;
      out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255;
    }
  }
  return out;
}

let frames: Uint8ClampedArray[];
let getImageData: ReturnType<typeof vi.fn>;
let getContext: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  // 取景の video は流が来ている（寸法あり）
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(960);
  frames = [];
  getImageData = vi.fn(() => ({ data: frames.length > 1 ? frames.shift()! : frames[0] }));
  getContext = vi.fn(() => ({ drawImage: vi.fn(), getImageData }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(getContext as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const base = { phase: 'IDLE' as const, camera: 'READY' as const, testMode: false, onRead: () => {} };
const tick = (n: number) => act(() => { vi.advanceTimersByTime(n * CARD_DETECT_INTERVAL_MS); });

describe('出口 ③ 台に証明書が置かれた', () => {
  it('空の台→札が静止して約 0.5 秒で「✓ 証明書を検知しました」→ 0.5 秒後に淡く → 0.25 秒で取景へ（撮らない）', () => {
    const onRead = vi.fn();
    frames = [rgba(false), rgba(true)];
    render(<ScanFace {...base} onRead={onRead} />);
    // 取景は隠さない（本番 10-27・隠すと iOS が映像を止め、検知も撮影も古いコマを読む）
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
    tick(1); // 基準＝空の台
    tick(4); // 札が現れた 1 枚目は「動いた」で数えず、そこから 0〜0.4 秒: まだ
    expect(screen.queryByTestId('counter-stand-video-detected')).toBeNull();
    tick(1); // 0.6 秒続いた
    expect(screen.getByTestId('counter-stand-video-detected').textContent).toBe('✓ 証明書を検知しました');
    const video = screen.getByTestId('counter-stand-video');
    expect(video.dataset.detected).toBe('true');
    expect(video.className).not.toContain('is-fading');
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByTestId('counter-stand-video').className).toContain('is-fading');
    act(() => { vi.advanceTimersByTime(250); });
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
    expect(screen.getByTestId('counter-card-guide').className).not.toContain('invisible');
    expect(onRead).not.toHaveBeenCalled();
  });

  it('空の台のままなら何も起きない（動画は流れ続ける）', () => {
    frames = [rgba(false)];
    render(<ScanFace {...base} />);
    tick(20);
    expect(screen.queryByTestId('counter-stand-video-detected')).toBeNull();
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
  });

  it('入った時もう台に札が在った（基準に札）なら検知しないが、スキップ・読み取るは今までどおり', () => {
    frames = [rgba(true)];
    render(<ScanFace {...base} />);
    tick(20);
    expect(screen.queryByTestId('counter-stand-video-detected')).toBeNull();
    expect(screen.getByTestId('counter-stand-video-skip')).toBeTruthy();
    expect((screen.getByTestId('counter-scan-read') as HTMLButtonElement).disabled).toBe(false);
  });

  it('🔴 読めなかった回: 札が台に載ったままでも、頁に入った時の空の台と比べて検知し取景へ（大王 10-28）', () => {
    frames = [rgba(false)];
    const { rerender } = render(<ScanFace {...base} />);
    tick(2); // 基準＝空の台（この頁の間ずっと使う）
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    rerender(<ScanFace {...base} phase="READING" />);
    frames = [rgba(true)]; // 読めなかった。札は台に載ったまま
    rerender(<ScanFace {...base} phase="RETRY" />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
    tick(6);
    expect(screen.getByTestId('counter-stand-video-detected')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(750); });
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
  });

  it('🔴 取景の映像が止まっている（iOS が覆われた映像を止める）間は読まずに再生を促し、新しいコマが来たら読む（大王 10-28）', () => {
    const pending: Array<() => void> = [];
    const proto = HTMLVideoElement.prototype as unknown as { requestVideoFrameCallback?: (cb: () => void) => number };
    proto.requestVideoFrameCallback = (cb: () => void) => { pending.push(cb); return pending.length; };
    const present = () => act(() => { pending.splice(0).forEach(cb => cb()); });
    try {
      const play = vi.mocked(HTMLMediaElement.prototype.play);
      frames = [rgba(false), rgba(true)];
      render(<ScanFace {...base} />);
      const before = play.mock.calls.length;
      tick(10); // コマが 1 枚も来ない＝止まった絵
      expect(getImageData).not.toHaveBeenCalled();
      expect(play.mock.calls.length).toBeGreaterThan(before);
      for (let i = 0; i < 8; i++) { present(); tick(1); } // 映像が動き出した
      expect(screen.getByTestId('counter-stand-video-detected')).toBeTruthy();
    } finally {
      delete proto.requestVideoFrameCallback;
    }
  });

  it('canvas が使えない端末は黙って今までどおり（投げない・動画は残る）', () => {
    getContext.mockReturnValue(null);
    frames = [rgba(false), rgba(true)];
    render(<ScanFace {...base} />);
    tick(20);
    expect(getImageData).not.toHaveBeenCalled();
    expect(screen.queryByTestId('counter-stand-video-detected')).toBeNull();
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
  });

  it('読み出しが投げたら（汚染・メモリ）その場で読むのをやめる。動画は残る', () => {
    getImageData.mockImplementation(() => { throw new Error('SecurityError'); });
    render(<ScanFace {...base} />);
    tick(20);
    expect(getImageData).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
  });

  it('流がまだ来ていない（寸法 0）回は読まない', () => {
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(0);
    frames = [rgba(false), rgba(true)];
    render(<ScanFace {...base} />);
    tick(20);
    expect(getImageData).not.toHaveBeenCalled();
  });

  it('動画が出ていない（読み取り後・カメラなし）間は読まない', () => {
    frames = [rgba(false), rgba(true)];
    render(<ScanFace {...base} camera="DENIED" />);
    tick(20);
    expect(getImageData).not.toHaveBeenCalled();
  });
});
