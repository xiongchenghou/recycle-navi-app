import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureWindowMs, retryUntilCard } from './counterCaptureRetry';
import { SCAN_MIN_SWEEP_MS } from './counterScanFace';

/**
 * 🔴 「読み取る」を押した瞬間の 1 コマだけで諦めない（本番 10-27 以降の取り直し・11-05 統計）。
 * 読めなかった便も光は 1 往復見せる（SCAN_MIN_SWEEP_MS）ので、その間に探し直しても客の待ちは増えない。
 */
const CROPPED = { cropped: true, tag: 'card' };
const UNCROPPED = { cropped: false, tag: 'whole' };

function setup(over: Partial<Parameters<typeof retryUntilCard<typeof CROPPED>>[0]> = {}) {
  const grab = vi.fn<() => typeof CROPPED | null>(() => UNCROPPED);
  const cardInView = vi.fn(() => false);
  const nextFrame = vi.fn(async () => {});
  const onRescued = vi.fn();
  const opts = { grab, cardInView, nextFrame, keepGoing: () => true, windowMs: 3_000, gapMs: 250, onRescued, ...over };
  return { grab, cardInView, nextFrame, onRescued, opts };
}

describe('retryUntilCard', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('最初のコマで切り抜けたら探し直さない（今までと同じ・1 回だけ撮る）', async () => {
    const s = setup();
    s.grab.mockReturnValue(CROPPED);
    await expect(retryUntilCard(s.opts)).resolves.toBe(CROPPED);
    expect(s.grab).toHaveBeenCalledTimes(1);
    expect(s.cardInView).not.toHaveBeenCalled();
    expect(s.onRescued).not.toHaveBeenCalled();
  });

  it('🔴 最初は札が見えなくても、光の間に見えたらその時のコマで読む', async () => {
    const s = setup();
    s.grab.mockReturnValueOnce(UNCROPPED).mockReturnValue(CROPPED);
    s.cardInView.mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true);
    const p = retryUntilCard(s.opts);
    await vi.advanceTimersByTimeAsync(800);
    await expect(p).resolves.toBe(CROPPED);
    expect(s.onRescued).toHaveBeenCalledTimes(1);
  });

  it('🔴 絵が無ければ（NO_IMAGE）探し直さず、その場で null を返す —— 頁がすぐカメラを開き直す', async () => {
    const s = setup();
    s.grab.mockReturnValue(null);
    s.cardInView.mockReturnValue(true);
    // タイマーを 1 つも進めない: 待ちが 1 回でも入れば、ここで解決せず時間切れで赤になる
    await expect(retryUntilCard(s.opts)).resolves.toBeNull();
    expect(s.grab).toHaveBeenCalledTimes(1);
    expect(s.cardInView).not.toHaveBeenCalled();
    expect(s.nextFrame).not.toHaveBeenCalled();
  });


  it('🔴 探している間は重い撮影（4K）をしない —— 札が見えた時だけ撮る', async () => {
    const s = setup();
    const p = retryUntilCard(s.opts);
    await vi.advanceTimersByTimeAsync(3_100);
    await expect(p).resolves.toBe(UNCROPPED);
    expect(s.cardInView.mock.calls.length).toBeGreaterThan(5);
    expect(s.grab).toHaveBeenCalledTimes(1);
  });

  it('🔴 最後まで見えなければ、窓の中で今までと同じ答えを返す（置き直しへ）', async () => {
    const s = setup();
    const p = retryUntilCard(s.opts);
    let settled = false;
    void p.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(2_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    expect(settled).toBe(true);
    await expect(p).resolves.toBe(UNCROPPED);
  });

  it('🔴 途中で受付が替わったら、そこで止める（もう撮らない）', async () => {
    let current = true;
    const s = setup({ keepGoing: () => current });
    s.cardInView.mockReturnValue(true);
    const p = retryUntilCard(s.opts);
    current = false;
    await vi.advanceTimersByTimeAsync(600);
    await expect(p).resolves.toBe(UNCROPPED);
    expect(s.grab).toHaveBeenCalledTimes(1);
  });

  it('🔴 探し直しの中の失敗で読み取りを落とさない（投げても最初の答えへ戻る）', async () => {
    const s = setup();
    s.grab.mockReturnValueOnce(UNCROPPED).mockImplementation(() => { throw new Error('canvas'); });
    s.cardInView.mockImplementationOnce(() => { throw new Error('draw'); }).mockReturnValue(true);
    const p = retryUntilCard(s.opts);
    await vi.advanceTimersByTimeAsync(3_300);
    await expect(p).resolves.toBe(UNCROPPED);
  });
});

describe('captureWindowMs', () => {
  it('🔴 探す窓は光の 1 往復より短い —— 札が無い客の「置き直し」を遅らせない', () => {
    expect(captureWindowMs()).toBeGreaterThan(0);
    expect(captureWindowMs()).toBeLessThan(SCAN_MIN_SWEEP_MS);
  });
});
