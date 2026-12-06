import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureCardWithinSweep, captureWindowMs } from './counterCaptureRetry';
import { grabFrame } from './counterIdDocumentCapture';
import { findCardCorners } from './counterIdDocumentCrop';
import { waitForFreshFrame } from './counterLiveFrame';
import { traceScreen } from './counterScreenTrace';

/**
 * 映像の配線を見る（#1390 の査読 A 意見②）。判断そのものは counterCaptureRetry.test.ts。
 *
 * <p>🔴 {@code id-read:rescued} は上線後に効き目を数える唯一の印で、録画に載る。
 * 消えると「効いたか」が永久に判らず、余計な物が載ると客の資料が録画へ出る。</p>
 */
vi.mock('./counterIdDocumentCapture', () => ({ grabFrame: vi.fn() }));
vi.mock('./counterIdDocumentCrop', () => ({ findCardCorners: vi.fn() }));
vi.mock('./counterLiveFrame', () => ({ waitForFreshFrame: vi.fn(async () => {}) }));
vi.mock('./counterScreenTrace', () => ({ traceScreen: vi.fn() }));

const grab = vi.mocked(grabFrame);
const corners = vi.mocked(findCardCorners);
const fresh = vi.mocked(waitForFreshFrame);
const trace = vi.mocked(traceScreen);

const video = { videoWidth: 3840, videoHeight: 2160 } as HTMLVideoElement;
const WHOLE = { cropped: false, tag: 'whole' } as unknown as ReturnType<typeof grabFrame>;
const CARD = { cropped: true, tag: 'card' } as unknown as ReturnType<typeof grabFrame>;
const SEEN = [] as unknown as ReturnType<typeof findCardCorners>;

describe('captureCardWithinSweep', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    fresh.mockResolvedValue(undefined as never);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('🔴 探し直しで救えたら id-read:rescued を 1 回だけ印す（数字は経過 ms だけ）', async () => {
    grab.mockReturnValueOnce(WHOLE).mockReturnValue(CARD);
    corners.mockReturnValue(SEEN);
    const p = captureCardWithinSweep(() => video, () => true);
    await vi.advanceTimersByTimeAsync(300);
    await expect(p).resolves.toBe(CARD);
    expect(trace).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledWith('id-read:rescued', { ms: expect.any(Number) });
    const [, detail] = trace.mock.calls[0];
    expect(Object.keys(detail as object)).toEqual(['ms']);
  });

  it('🔴 最初のコマで読めた便は「救えた」と数えない（効き目を水増ししない）', async () => {
    grab.mockReturnValue(CARD);
    await expect(captureCardWithinSweep(() => video, () => true)).resolves.toBe(CARD);
    expect(trace).not.toHaveBeenCalled();
    expect(fresh).not.toHaveBeenCalled();
  });

  it('🔴 最後まで見えない便も「救えた」と数えず、最初の答えを返す', async () => {
    grab.mockReturnValue(WHOLE);
    corners.mockReturnValue(null);
    const p = captureCardWithinSweep(() => video, () => true);
    await vi.advanceTimersByTimeAsync(captureWindowMs() + 1_000);
    await expect(p).resolves.toBe(WHOLE);
    expect(trace).not.toHaveBeenCalled();
    expect(grab).toHaveBeenCalledTimes(1);
  });

  it('🔴 次のコマは今の映像で待つ・止まった映像でも 300ms で先へ進む', async () => {
    grab.mockReturnValue(WHOLE);
    corners.mockReturnValue(null);
    const p = captureCardWithinSweep(() => video, () => true);
    await vi.advanceTimersByTimeAsync(captureWindowMs() + 1_000);
    await p;
    expect(fresh).toHaveBeenCalled();
    for (const call of fresh.mock.calls) expect(call).toEqual([video, 300]);
  });

  it('映像が無ければ撮らずに null を返す（頁がカメラを開き直す）', async () => {
    await expect(captureCardWithinSweep(() => null, () => true)).resolves.toBeNull();
    expect(grab).not.toHaveBeenCalled();
    expect(trace).not.toHaveBeenCalled();
  });
});
