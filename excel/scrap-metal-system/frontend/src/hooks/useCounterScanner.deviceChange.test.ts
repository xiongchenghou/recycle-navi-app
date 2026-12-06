// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useCounterScanner, __resetRememberedScannerForTest } from './useCounterScanner';

/**
 * 🔴 Q-20260925-01・大王 09-26 の実機動画:
 * 「不小心把这个线拔了，他就会启动这个 iPad 自己的摄像头……把这个线按上去，依然还是 iPad 的摄像头。
 *  现在只能把页面重启一下……不管怎么样，你都不要切到这个 iPad 它自己的摄像头」
 *
 * 釘は 2 本: ①抜いても内蔵を<b>一瞬も</b>開かない（probe も撃たない）
 *            ②挿し直したら頁を読み直さずにスキャナへ戻る（devicechange）
 */
type FakeTrack = {
  stop: ReturnType<typeof vi.fn>;
  readyState: 'live' | 'ended';
  listeners: Record<string, Array<() => void>>;
  addEventListener: (ev: string, fn: () => void) => void;
  removeEventListener: (ev: string, fn: () => void) => void;
  fire: (ev: string) => void;
};

function fakeTrack(): FakeTrack {
  const t: FakeTrack = {
    stop: vi.fn(() => { t.readyState = 'ended'; }),
    readyState: 'live',
    listeners: {},
    addEventListener: (ev, fn) => { (t.listeners[ev] ??= []).push(fn); },
    removeEventListener: (ev, fn) => { t.listeners[ev] = (t.listeners[ev] ?? []).filter((f) => f !== fn); },
    fire: (ev) => { (t.listeners[ev] ?? []).forEach((f) => f()); },
  };
  return t;
}

const tracks: FakeTrack[] = [];
function fakeStream(): MediaStream {
  const t = fakeTrack();
  tracks.push(t);
  return { getTracks: () => [t], getVideoTracks: () => [t] } as unknown as MediaStream;
}

const BUILTIN = { kind: 'videoinput', deviceId: 'builtin-front', label: '前置相机' };
const WITH_CZUR = [BUILTIN, { kind: 'videoinput', deviceId: 'czur-1', label: 'CZUR Fancy' }];
const REPLUGGED = [BUILTIN, { kind: 'videoinput', deviceId: 'czur-2', label: 'CZUR Fancy' }];
const ONLY_BUILTIN = [BUILTIN];

let gum: ReturnType<typeof vi.fn>;
let enumerate: ReturnType<typeof vi.fn>;
let deviceChange: Array<() => void>;

/** 開けるのは今一覧に居るスキャナだけ（抜いた id・消えた id は OverconstrainedError） */
let present: Array<{ deviceId: string }>;

beforeEach(() => {
  tracks.length = 0;
  deviceChange = [];
  __resetRememberedScannerForTest();
  present = WITH_CZUR;
  gum = vi.fn(async (c: { video: true | { deviceId?: { exact: string } } }) => {
    const id = c.video === true ? null : c.video.deviceId?.exact;
    if (id && !present.some((d) => d.deviceId === id)) {
      throw Object.assign(new Error('gone'), { name: 'OverconstrainedError' });
    }
    return fakeStream();
  });
  enumerate = vi.fn(async () => present);
  vi.stubGlobal('navigator', { mediaDevices: {
    getUserMedia: gum,
    enumerateDevices: enumerate,
    addEventListener: (ev: string, fn: () => void) => { if (ev === 'devicechange') deviceChange.push(fn); },
    removeEventListener: (ev: string, fn: () => void) => {
      if (ev === 'devicechange') deviceChange = deviceChange.filter((f) => f !== fn);
    },
  } });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});
afterEach(() => { vi.unstubAllGlobals(); });

/** 内蔵を開こうとした呼び出し（素の probe か、内蔵の id を名指し） */
const builtinOpens = () => gum.mock.calls.filter(([c]) =>
  c.video === true || c.video?.deviceId?.exact === BUILTIN.deviceId);

async function unplug() {
  present = ONLY_BUILTIN;
  await act(async () => {
    tracks[tracks.length - 1].readyState = 'ended';
    tracks[tracks.length - 1].fire('ended');
    deviceChange.forEach((f) => f());
  });
}

describe('🔴 抜き差ししても iPad の内蔵カメラを開かない', () => {
  it('客の前で抜かれたら「使えない」と言い、内蔵は一瞬も開かない（probe も撃たない）', async () => {
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));

    await unplug();

    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    expect(builtinOpens()).toEqual([]);
  });

  it('挿し直したら頁を読み直さずにスキャナへ戻る（新しい deviceId でも）', async () => {
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    await unplug();
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    const before = gum.mock.calls.length;

    present = REPLUGGED;
    await act(async () => { deviceChange.forEach((f) => f()); });

    await waitFor(() => expect(result.current.camera).toBe('READY'));
    const after = gum.mock.calls.slice(before);
    expect(after).toHaveLength(1);   // 抜き差し 1 回で開き直すのは 1 回だけ
    expect(after[0][0]).toMatchObject({ video: { deviceId: { exact: 'czur-2' } } });
    expect(builtinOpens()).toEqual([]);
  });

  it('スキャナが居たまま別の機械が増えただけなら、何もしない（開き直さない）', async () => {
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    const calls = gum.mock.calls.length;

    present = [...WITH_CZUR, { kind: 'videoinput', deviceId: 'other', label: 'USB Microphone Cam' }];
    await act(async () => { deviceChange.forEach((f) => f()); });

    expect(gum.mock.calls.length).toBe(calls);
    expect(tracks[0].stop).not.toHaveBeenCalled();
    expect(result.current.camera).toBe('READY');
  });

  it('客の居ない間に抜かれても流を放し、次の客で内蔵を開かない', async () => {
    const { result, rerender } = renderHook(({ active }) => useCounterScanner(active), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    rerender({ active: false });

    present = ONLY_BUILTIN;
    await act(async () => { deviceChange.forEach((f) => f()); });
    expect(tracks[0].stop).toHaveBeenCalled();

    rerender({ active: true });
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    expect(builtinOpens()).toEqual([]);
  });

  it('線を素早く挿し替えた（ended と devicechange が同時）でも開くのは 1 回だけ', async () => {
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    const before = gum.mock.calls.length;

    present = REPLUGGED;
    await act(async () => {
      tracks[0].readyState = 'ended';
      tracks[0].fire('ended');
      deviceChange.forEach((f) => f());
    });

    await waitFor(() => expect(result.current.camera).toBe('READY'));
    const opened = gum.mock.calls.slice(before)
      .filter(([c]) => c.video !== true && c.video?.deviceId?.exact === 'czur-2');
    expect(opened).toHaveLength(1);
    expect(builtinOpens()).toEqual([]);
  });

  it('頁を離れたら devicechange の聴き手を外す', async () => {
    const { unmount } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(deviceChange.length).toBe(1));
    unmount();
    expect(deviceChange).toEqual([]);
  });
});
