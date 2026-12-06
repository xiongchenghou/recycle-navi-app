// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useCounterScanner } from './useCounterScanner';

const api = vi.hoisted(() => ({ grab: vi.fn(), corners: vi.fn() }));
vi.mock('../utils/counterIdDocumentCapture', async (original) => ({
  ...await original<object>(),
  grabFrame: api.grab,
}));
vi.mock('../utils/counterIdDocumentCrop', async (original) => ({
  ...await original<object>(),
  findCardCorners: api.corners,
}));

/** 🔴 頁が使う撮影の口が、光の間の探し直しを通っていること（1 コマだけの撮影へ戻すと赤） */
describe('useCounterScanner.capture', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.grab.mockReset();
    api.corners.mockReset();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(() => new Promise(() => {})), enumerateDevices: vi.fn(async () => []), addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('🔴 最初のコマで札が見えなくても、次に見えたコマを返す', async () => {
    const { result } = renderHook(() => useCounterScanner(false));
    const video = Object.assign(document.createElement('video'), { play: vi.fn(async () => {}) });
    Object.defineProperty(video, 'videoWidth', { value: 3840 });
    Object.defineProperty(video, 'videoHeight', { value: 2160 });
    const cropped = { cropped: true, imageBase64: 'AAAA', mime: 'image/jpeg', width: 1, height: 1 };
    api.grab.mockReturnValueOnce({ ...cropped, cropped: false }).mockReturnValue(cropped);
    api.corners.mockReturnValue({});
    act(() => { result.current.videoRef(video); });
    const shot = result.current.capture();
    await vi.advanceTimersByTimeAsync(700);
    await expect(shot).resolves.toBe(cropped);
    expect(api.grab).toHaveBeenCalledTimes(2);
  });

  it('🔴 探している途中で video が外れても（カメラの開き直し）、窓の終わりに最初の答えで抜ける', async () => {
    const { result } = renderHook(() => useCounterScanner(false));
    const video = Object.assign(document.createElement('video'), { play: vi.fn(async () => {}) });
    Object.defineProperty(video, 'videoWidth', { value: 3840 });
    Object.defineProperty(video, 'videoHeight', { value: 2160 });
    const uncropped = { cropped: false, imageBase64: 'AAAA', mime: 'image/jpeg', width: 1, height: 1 };
    api.grab.mockReturnValue(uncropped);
    api.corners.mockReturnValue(null);
    act(() => { result.current.videoRef(video); });
    const shot = result.current.capture();
    await vi.advanceTimersByTimeAsync(300);
    act(() => { result.current.videoRef(null); });
    await vi.advanceTimersByTimeAsync(3_100);
    await expect(shot).resolves.toBe(uncropped);
    expect(api.grab).toHaveBeenCalledTimes(1);
  });
});
