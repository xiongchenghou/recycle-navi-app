// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetRememberedScannerForTest, useCounterScanner } from './useCounterScanner';
import { SCAN_MAX_AUTO_REOPEN, SCAN_NO_PICTURE_GRACE_MS, SCAN_OPENING_TIMEOUT_MS } from '../utils/counterScanPicture';
import { onScreenTrace } from '../utils/counterScreenTrace';
import { trackCounterUx } from './useCounterUx';

vi.mock('./useCounterUx', () => ({ trackCounterUx: vi.fn() }));

/**
 * 🔴 扫描枠の白屏（本番録画 2026-11-04〜06・3 起 8 回）。
 *
 * <p>客が替わっても流を止めない（BOARD #8）ので、次の客の {@code <video>} は手元の流を受け取るだけ。
 * その流が「ended ではないのに絵を出さない」と、状態は READY のまま枠は白く、{@code capture()} は null を返し、
 * 客は「置き直し」と言われ続けて、頁を開き直すまで直らなかった。</p>
 *
 * <p>釘は 2 本の向きに打つ: 絵が無ければ開き直す／絵が在れば<b>絶対に</b>開き直さない（iPad の Chrome は
 * getUserMedia のたびに許可の窓を出し得る）。</p>
 */
type Track = { readyState: 'live' | 'ended'; muted: boolean; stop: ReturnType<typeof vi.fn>;
  addEventListener: () => void; removeEventListener: () => void };
function stream() {
  const track: Track = { readyState: 'live', muted: false, stop: vi.fn(() => { track.readyState = 'ended'; }),
    addEventListener: () => {}, removeEventListener: () => {} };
  return { media: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream, track };
}

/** 絵の有無を外から決められる video（jsdom の video は寸法を持たない） */
function video(picture: { on: boolean }): HTMLVideoElement {
  const el = document.createElement('video');
  Object.defineProperty(el, 'videoWidth', { get: () => (picture.on ? 3840 : 0) });
  Object.defineProperty(el, 'videoHeight', { get: () => (picture.on ? 2160 : 0) });
  Object.defineProperty(el, 'readyState', { get: () => (picture.on ? 4 : 0) });
  return el;
}

const gum = vi.fn();
const enumerate = vi.fn();
/** 🔴 細かく刻む。1 回の act で進めると state の反映が act の最後まで溜まり、実機に無い「effect が張り直されない」世界になる */
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 250) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(250, left)); });
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
let visibility: 'visible' | 'hidden' = 'visible';

beforeEach(() => {
  vi.useFakeTimers();
  __resetRememberedScannerForTest();
  gum.mockReset();
  enumerate.mockReset().mockResolvedValue([{ kind: 'videoinput', deviceId: 'czur-1', label: 'CZUR Fancy' }]);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum, enumerateDevices: enumerate } });
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function mountReady(picture: { on: boolean }) {
  const hook = renderHook(({ active }) => useCounterScanner(active), { initialProps: { active: true } });
  await advance(0);
  expect(hook.result.current.camera).toBe('READY');
  act(() => { hook.result.current.videoRef(video(picture)); });
  return hook;
}

describe('🔴 絵が来ない流は頁を開き直さずに開き直す', () => {
  it('READY なのに絵が来ないまま猶予が過ぎたら、古い流を止めて 1 回だけ開き直す', async () => {
    const dead = stream();
    const fresh = stream();
    gum.mockResolvedValueOnce(dead.media).mockResolvedValueOnce(fresh.media);
    const picture = { on: false };
    const hook = await mountReady(picture);
    await advance(SCAN_NO_PICTURE_GRACE_MS - 600);
    expect(gum).toHaveBeenCalledTimes(1);
    picture.on = false;
    await advance(1200);
    expect(gum).toHaveBeenCalledTimes(2);
    expect(dead.track.stop).toHaveBeenCalledTimes(1);
    expect(hook.result.current.camera).toBe('READY');
    expect(gum.mock.calls[1][0]).toMatchObject({ video: { deviceId: { exact: 'czur-1' } } });
  });

  it('🔴 客が替わっても絵が在る限り getUserMedia を呼ばない（BOARD #8）', async () => {
    gum.mockResolvedValue(stream().media);
    const hook = renderHook(({ active }) => useCounterScanner(active), { initialProps: { active: true } });
    await advance(0);
    act(() => { hook.result.current.videoRef(video({ on: true })); });
    for (let i = 0; i < 5; i++) {
      await advance(SCAN_NO_PICTURE_GRACE_MS * 3);
      hook.rerender({ active: false });
      await advance(SCAN_NO_PICTURE_GRACE_MS * 3);
      hook.rerender({ active: true });
    }
    expect(gum).toHaveBeenCalledTimes(1);
  });

  it('絵が猶予の内に来れば開き直さない（流を開いた直後の最初のコマ待ち）', async () => {
    gum.mockResolvedValue(stream().media);
    const picture = { on: false };
    await mountReady(picture);
    await advance(SCAN_NO_PICTURE_GRACE_MS - 1000);
    picture.on = true;
    await advance(SCAN_NO_PICTURE_GRACE_MS * 3);
    expect(gum).toHaveBeenCalledTimes(1);
  });

  it('客の前でないとき・画面が隠れているときは判断しない', async () => {
    gum.mockResolvedValue(stream().media);
    const hook = await mountReady({ on: false });
    hook.rerender({ active: false });
    await advance(SCAN_NO_PICTURE_GRACE_MS * 3);
    expect(gum).toHaveBeenCalledTimes(1);
    hook.rerender({ active: true });
    visibility = 'hidden';
    await advance(SCAN_NO_PICTURE_GRACE_MS * 3);
    expect(gum).toHaveBeenCalledTimes(1);
  });

  it('video がまだ描かれていない間は「絵が無い」と数えない', async () => {
    gum.mockResolvedValue(stream().media);
    renderHook(() => useCounterScanner(true));
    await advance(SCAN_NO_PICTURE_GRACE_MS * 3);
    expect(gum).toHaveBeenCalledTimes(1);
  });
});

describe('🔴 開き直しても駄目なら止めて、出口のある状態へ', () => {
  it(`自動の開き直しは ${SCAN_MAX_AUTO_REOPEN} 回まで。尽きたら UNAVAILABLE（係員の札）で流を放し、これ以上は呼ばない`, async () => {
    const streams = [stream(), stream(), stream()];
    gum.mockResolvedValueOnce(streams[0].media).mockResolvedValueOnce(streams[1].media).mockResolvedValueOnce(streams[2].media);
    const hook = await mountReady({ on: false });
    await advance((SCAN_NO_PICTURE_GRACE_MS + 1000) * (SCAN_MAX_AUTO_REOPEN + 1));
    expect(gum).toHaveBeenCalledTimes(1 + SCAN_MAX_AUTO_REOPEN);
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    expect(streams[2].track.stop).toHaveBeenCalledTimes(1);
    await advance(SCAN_NO_PICTURE_GRACE_MS * 5);
    expect(gum).toHaveBeenCalledTimes(1 + SCAN_MAX_AUTO_REOPEN);
  });

  it('尽きた後、枠に触れれば開き直せて、数えも最初から', async () => {
    gum.mockImplementation(() => Promise.resolve(stream().media));
    const hook = await mountReady({ on: false });
    await advance((SCAN_NO_PICTURE_GRACE_MS + 1000) * (SCAN_MAX_AUTO_REOPEN + 1));
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    gum.mockClear();
    await act(async () => { await hook.result.current.open(); });
    expect(hook.result.current.camera).toBe('READY');
    await advance((SCAN_NO_PICTURE_GRACE_MS + 1000) * SCAN_MAX_AUTO_REOPEN);
    expect(gum).toHaveBeenCalledTimes(1 + SCAN_MAX_AUTO_REOPEN);
  });

  it('サーバーが新しい受付を告げた（restartKey）ときも数えは最初から', async () => {
    gum.mockImplementation(async () => stream().media);
    const picture = { on: false };
    const hook = renderHook(({ restartKey }) => useCounterScanner(true, restartKey), { initialProps: { restartKey: 'a' } });
    await advance(0);
    act(() => { hook.result.current.videoRef(video(picture)); });
    for (let n = 0; n < SCAN_MAX_AUTO_REOPEN; n++) await advance(SCAN_NO_PICTURE_GRACE_MS + 600);
    const before = gum.mock.calls.length;
    hook.rerender({ restartKey: 'b' });
    await advance(0);
    expect(gum).toHaveBeenCalledTimes(before + 1);   // 新しい受付の強制復旧そのもの
    await advance(SCAN_NO_PICTURE_GRACE_MS + 600);
    expect(hook.result.current.camera).toBe('READY');
    expect(gum).toHaveBeenCalledTimes(before + 2);   // 持ち越していれば札へ倒れて呼ばれない
  });

  it('次の客が来たら数えは最初から（1 人目の失敗を 2 人目へ持ち越さない）', async () => {
    gum.mockImplementation(() => Promise.resolve(stream().media));
    const hook = await mountReady({ on: false });
    await advance((SCAN_NO_PICTURE_GRACE_MS + 1000) * (SCAN_MAX_AUTO_REOPEN + 1));
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    hook.rerender({ active: false });
    await advance(0);
    gum.mockClear();
    hook.rerender({ active: true });
    await advance((SCAN_NO_PICTURE_GRACE_MS + 1000) * SCAN_MAX_AUTO_REOPEN);
    expect(gum).toHaveBeenCalledTimes(1 + SCAN_MAX_AUTO_REOPEN);
  });

  it('開き直しが断られたら（DENIED）UNAVAILABLE と混ぜない', async () => {
    gum.mockResolvedValueOnce(stream().media)
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const hook = await mountReady({ on: false });
    await advance(SCAN_NO_PICTURE_GRACE_MS + 1000);
    expect(hook.result.current.camera).toBe('DENIED');
  });
});

describe('🔴 撮れなかった（capture が null）ときは待たずに開き直す', () => {
  it('recover() はその場で開き直す', async () => {
    const dead = stream();
    gum.mockResolvedValueOnce(dead.media).mockResolvedValueOnce(stream().media);
    const hook = await mountReady({ on: false });
    expect(await hook.result.current.capture()).toBeNull();
    await act(async () => { hook.result.current.recover(); });
    expect(gum).toHaveBeenCalledTimes(2);
    expect(dead.track.stop).toHaveBeenCalledTimes(1);
    expect(hook.result.current.camera).toBe('READY');
  });

  it('recover() も同じ数えに乗る（押し続けても開き直し続けない）', async () => {
    gum.mockImplementation(() => Promise.resolve(stream().media));
    const hook = await mountReady({ on: false });
    for (let i = 0; i < SCAN_MAX_AUTO_REOPEN; i++) {
      await act(async () => { hook.result.current.recover(); });
      expect(hook.result.current.camera).toBe('READY');
    }
    await act(async () => { hook.result.current.recover(); });
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    expect(gum).toHaveBeenCalledTimes(1 + SCAN_MAX_AUTO_REOPEN);
  });

  it('🔴 絵が在るのに撮れなかったときは開き直さず false（頁は段 5-a へ。許可の窓を出さない・数えも使わない）', async () => {
    const healthy = stream();
    gum.mockResolvedValueOnce(healthy.media);
    const hook = await mountReady({ on: true });
    let answer: boolean | undefined;
    await act(async () => { answer = hook.result.current.recover(); });
    expect(answer).toBe(false);
    expect(gum).toHaveBeenCalledTimes(1);
    expect(healthy.track.stop).not.toHaveBeenCalled();
    expect(hook.result.current.camera).toBe('READY');
  });

  it('🔴 開き直せたかを返す。尽きたら false（頁が段 5-a へ倒して「証明書がない」の出口を出す）', async () => {
    gum.mockImplementation(() => Promise.resolve(stream().media));
    const hook = await mountReady({ on: false });
    for (let i = 0; i < SCAN_MAX_AUTO_REOPEN; i++) {
      let answer: boolean | undefined;
      await act(async () => { answer = hook.result.current.recover(); });
      expect(answer).toBe(true);
    }
    let last: boolean | undefined;
    await act(async () => { last = hook.result.current.recover(); });
    expect(last).toBe(false);
  });

  it('🔴 流を持っていない（断られた・機械が無い）ときは false で、呼び直さず数えも使わない', async () => {
    gum.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    const hook = renderHook(() => useCounterScanner(true));
    await advance(0);
    expect(hook.result.current.camera).toBe('DENIED');
    const before = gum.mock.calls.length;
    let answer: boolean | undefined;
    await act(async () => { answer = hook.result.current.recover(); });
    expect(answer).toBe(false);
    expect(gum).toHaveBeenCalledTimes(before);
    expect(hook.result.current.camera).toBe('DENIED');
  });

  it('🔴 開いている最中に押されたら true（置き直しと言わない）。呼び直さず数えも使わない', async () => {
    gum.mockImplementationOnce(() => new Promise(() => {}));
    const hook = renderHook(() => useCounterScanner(true));
    await advance(0);
    expect(hook.result.current.camera).toBe('OPENING');
    const before = gum.mock.calls.length;
    let answer: boolean | undefined;
    await act(async () => { answer = hook.result.current.recover(); });
    expect(answer).toBe(true);
    expect(gum).toHaveBeenCalledTimes(before);
    expect(hook.result.current.camera).toBe('OPENING');
  });

  it('🔴 時間切れで札へ倒れた後は開いている最中と扱わない（固まった要求を待たせない）', async () => {
    gum.mockImplementationOnce(() => new Promise(() => {}));
    const hook = renderHook(() => useCounterScanner(true));
    await advance(SCAN_OPENING_TIMEOUT_MS + 250);
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    let answer: boolean | undefined;
    await act(async () => { answer = hook.result.current.recover(); });
    expect(answer).toBe(false);
  });
});

describe('🔴 getUserMedia が返ってこない', () => {
  it('OPENING のまま時間切れなら UNAVAILABLE（呼び直さない・許可の窓を重ねない）。遅れて開けば READY', async () => {
    let release!: (s: MediaStream) => void;
    gum.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const late = stream();
    const hook = renderHook(() => useCounterScanner(true));
    await advance(SCAN_OPENING_TIMEOUT_MS - 1000);
    expect(hook.result.current.camera).toBe('OPENING');
    await advance(1000);
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    expect(gum).toHaveBeenCalledTimes(1);
    await act(async () => { release(late.media); });
    expect(hook.result.current.camera).toBe('READY');
    expect(late.track.stop).not.toHaveBeenCalled();
  });

  it('時間切れの後に枠へ触れたら、固まった古い要求を待たずに開き直す。遅れた古い流は捨てる', async () => {
    let release!: (s: MediaStream) => void;
    const old = stream();
    const fresh = stream();
    gum.mockImplementationOnce(() => new Promise((r) => { release = r; })).mockResolvedValueOnce(fresh.media);
    const hook = renderHook(() => useCounterScanner(true));
    await advance(SCAN_OPENING_TIMEOUT_MS);
    await act(async () => { await hook.result.current.open(); });
    expect(gum).toHaveBeenCalledTimes(2);
    expect(hook.result.current.camera).toBe('READY');
    await act(async () => { release(old.media); });
    expect(old.track.stop).toHaveBeenCalledTimes(1);
    expect(fresh.track.stop).not.toHaveBeenCalled();
  });

  it('画面が隠れている間は時間切れにしない', async () => {
    gum.mockImplementation(() => new Promise(() => {}));
    visibility = 'hidden';
    const hook = renderHook(() => useCounterScanner(true));
    await advance(SCAN_OPENING_TIMEOUT_MS * 2);
    expect(hook.result.current.camera).toBe('OPENING');
  });
});

describe('🔴 録画へ印を残す（次に調べられるように・機械の語だけ）', () => {
  it('絵が無くて開き直した・絵が戻った・諦めた、失敗の名前', async () => {
    const seen: Array<[string, Record<string, unknown>]> = [];
    const off = onScreenTrace((tag, payload) => seen.push([tag, payload]));
    gum.mockResolvedValueOnce(stream().media).mockResolvedValueOnce(stream().media)
      .mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    const picture = { on: false };
    const hook = await mountReady(picture);
    await advance(SCAN_NO_PICTURE_GRACE_MS + 1000);
    const first = seen.find(([tag]) => tag === 'camera:no-picture');
    expect(first?.[1]).toMatchObject({ action: 'REOPEN', attempt: 1, videoWidth: 0, readyState: 0, trackState: 'live', trackMuted: false });
    act(() => { hook.result.current.videoRef(video({ on: true })); });
    await advance(1000);
    expect(seen.some(([tag, p]) => tag === 'camera:picture-back' && p.attempts === 1)).toBe(true);
    act(() => { hook.result.current.videoRef(video({ on: false })); });
    await act(async () => { hook.result.current.recover(); });
    expect(seen.some(([tag, p]) => tag === 'camera:open-failed' && p.name === 'NotAllowedError')).toBe(true);
    off();
  });
});

describe('🔴 諦めた後の絵は「戻った」と記録しない', () => {
  it('尽きて札へ倒れた次の客で絵が出ても camera:picture-back を残さない', async () => {
    const seen: string[] = [];
    const off = onScreenTrace((tag) => seen.push(tag));
    gum.mockImplementation(() => Promise.resolve(stream().media));
    const hook = renderHook(({ active }) => useCounterScanner(active), { initialProps: { active: true } });
    await advance(0);
    act(() => { hook.result.current.videoRef(video({ on: false })); });
    await advance((SCAN_NO_PICTURE_GRACE_MS + 1000) * (SCAN_MAX_AUTO_REOPEN + 1));
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    hook.rerender({ active: false });
    hook.rerender({ active: true });
    await advance(0);
    expect(hook.result.current.camera).toBe('READY');
    act(() => { hook.result.current.videoRef(video({ on: true })); });
    await advance(1000);
    expect(seen).not.toContain('camera:picture-back');
    off();
  });
});

describe('札へ倒れた原因を使用統計へ残す（録画は 48 時間で消える・統計は残る）', () => {
  const reasons = () => vi.mocked(trackCounterUx).mock.calls.map(([, control]) => control);
  beforeEach(() => { vi.mocked(trackCounterUx).mockClear(); });

  it('開き直しの途中は数えず、尽きて札へ倒れたときに 1 回だけ camera-no-picture', async () => {
    gum.mockImplementation(() => Promise.resolve(stream().media));
    const hook = await mountReady({ on: false });
    for (let n = 0; n < SCAN_MAX_AUTO_REOPEN; n++) await advance(SCAN_NO_PICTURE_GRACE_MS + 600);
    expect(hook.result.current.camera).toBe('READY');
    expect(reasons()).toEqual([]);
    await advance(SCAN_NO_PICTURE_GRACE_MS + 600);
    expect(hook.result.current.camera).toBe('UNAVAILABLE');
    expect(reasons()).toEqual(['camera-no-picture']);
  });

  it('getUserMedia が返らず札へ倒れたら camera-open-timeout', async () => {
    gum.mockImplementationOnce(() => new Promise(() => {}));
    renderHook(() => useCounterScanner(true));
    await advance(SCAN_OPENING_TIMEOUT_MS + 250);
    expect(reasons()).toEqual(['camera-open-timeout']);
  });
});
