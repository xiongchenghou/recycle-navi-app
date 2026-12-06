// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScanFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { FRESH_FRAME_TIMEOUT_MS } from '../../utils/counterLiveFrame';

/* 🔴 本番 10-27 午前（大王「放了证件，点击扫描都扫描失败，让重新扫描才成功」）:
   開場動画の間、取景の <video> を invisible（visibility:hidden）にしていた。iOS は見えない
   自動再生の映像を止める／描き替えない ので、「読み取る」はその隠れた映像から<b>台に何も無い古いコマ</b>を撮り、
   後端は「画像から証明書の内容を読み取れませんでした」。2 回目は取景が見えていて新しいコマなので読めた
   （本番 intake 10-27 08:37〜10:51 の 17 件中 4 件・全部 11〜15 秒後の再読で成功）。
   直し方: ① 取景は隠さない（動画は不透明な黒地で上に重なるだけ）② 動画から「読み取る」へ来たら
   新しい 1 コマが届いてから撮る（rVFC・無ければ時間で） */
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock('../../hooks/usePrefersReducedMotion', () => ({ usePrefersReducedMotion: () => motion.reduced }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 900, height: 500 }] }));

type Rvfc = (cb: () => void) => number;
let frameCallbacks: Array<() => void>;
beforeEach(() => {
  motion.reduced = false;
  useLayoutStore.setState({ locale: 'ja-JP' });
  frameCallbacks = [];
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  (HTMLVideoElement.prototype as unknown as { requestVideoFrameCallback?: Rvfc }).requestVideoFrameCallback =
    (cb) => { frameCallbacks.push(cb); return frameCallbacks.length; };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (HTMLVideoElement.prototype as unknown as { requestVideoFrameCallback?: Rvfc }).requestVideoFrameCallback;
});

const base = { phase: 'IDLE' as const, camera: 'READY' as const, testMode: false, onRead: () => {} };

describe('🔴 開場動画の間も取景は生きている（本番 10-27 首扫失败）', () => {
  it('動画・静止図の間も取景の映像を隠さない（上の黒地の動画が覆うだけ）', () => {
    render(<ScanFace {...base} />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
    expect(screen.getByTestId('counter-stand-video').className).toContain('bg-black');
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
    cleanup();
    motion.reduced = true;
    render(<ScanFace {...base} />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
  });

  it('動画から「読み取る」: 動画を外し、取景に新しいコマが届いてから撮る（古いコマを撮らない）', async () => {
    const onRead = vi.fn();
    render(<ScanFace {...base} onRead={onRead} />);
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(onRead).not.toHaveBeenCalled();
    // 検知（useCardPlacementWatch）もコマを数えていたので、届いたコマをまとめて渡す
    expect(frameCallbacks.length).toBeGreaterThan(0);
    await act(async () => { frameCallbacks.splice(0).forEach(cb => cb()); });
    expect(onRead).toHaveBeenCalledTimes(1);
  });

  it('待つ間に重ねて押しても撮るのは 1 回', async () => {
    const onRead = vi.fn();
    render(<ScanFace {...base} onRead={onRead} />);
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    await act(async () => { frameCallbacks.forEach(cb => cb()); });
    expect(onRead).toHaveBeenCalledTimes(1);
  });

  it('待つ間に頁が外れたら（受付の切替・客が書く）撮らない —— 古い便で新しい受付を読み取り中にしない', async () => {
    const onRead = vi.fn();
    const { unmount } = render(<ScanFace {...base} onRead={onRead} />);
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    unmount();
    await act(async () => { frameCallbacks.forEach(cb => cb()); });
    expect(onRead).not.toHaveBeenCalled();
  });

  it('コマが来ない端末（rVFC 無し・止まったまま）でも時間で撮る —— 読み取りを止めない', async () => {
    vi.useFakeTimers();
    delete (HTMLVideoElement.prototype as unknown as { requestVideoFrameCallback?: Rvfc }).requestVideoFrameCallback;
    const onRead = vi.fn();
    render(<ScanFace {...base} onRead={onRead} />);
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    expect(onRead).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(FRESH_FRAME_TIMEOUT_MS); });
    expect(onRead).toHaveBeenCalledTimes(1);
  });

  it('動画が出ていない時の「読み取る」は今までどおりその場で撮る', () => {
    const onRead = vi.fn();
    // 読み取り中から置き待ちへ戻った頁（入った時の動画は流し直さない）
    const { rerender } = render(<ScanFace {...base} phase="READING" onRead={onRead} />);
    rerender(<ScanFace {...base} phase="IDLE" onRead={onRead} />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    expect(onRead).toHaveBeenCalledTimes(1);
    expect(frameCallbacks).toHaveLength(0);
  });
});
