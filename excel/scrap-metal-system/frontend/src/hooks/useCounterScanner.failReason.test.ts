// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useCounterScanner, __resetRememberedScannerForTest } from './useCounterScanner';
import { trackCounterUx } from './useCounterUx';
import { createCounterUxTracker, type UxEventOut } from '../utils/counterUxTracker';
import { uxControlName } from '../utils/counterUxVocabulary';

/**
 * 🔴 カメラの札（p07）は原因が何でも同じ文面で、記録にも原因が無かった ——
 * 2026-11-06 に新しい OCR で 34 回出たのに、許可なのか機械なのかを後から切り分けられなかった。
 * 釘は「札へ倒れた便ごとに、原因の語が 1 つ統計へ残る」に打つ（客の資料は持たない・語彙の語だけ）。
 */
vi.mock('./useCounterUx', () => ({ trackCounterUx: vi.fn() }));

const SCANNER = { kind: 'videoinput', deviceId: 'czur-1', label: 'CZUR Fancy' };
const BUILTIN = { kind: 'videoinput', deviceId: 'builtin-back', label: 'Back Camera' };
const NAMELESS = { kind: 'videoinput', deviceId: '', label: '' };

function denied(name: string): Error {
  const e = new Error('x');
  e.name = name;
  return e;
}

function fakeStream(): MediaStream {
  const t = {
    stop: vi.fn(), readyState: 'live', label: 'CZUR Fancy',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  };
  return { getTracks: () => [t], getVideoTracks: () => [t] } as unknown as MediaStream;
}

let gum: ReturnType<typeof vi.fn>;
let enumerate: ReturnType<typeof vi.fn>;
const listeners: Array<() => void> = [];

function stubDevices(): void {
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: gum,
      enumerateDevices: enumerate,
      addEventListener: (_: string, fn: () => void) => { listeners.push(fn); },
      removeEventListener: vi.fn(),
    },
  });
}

const reasons = () => vi.mocked(trackCounterUx).mock.calls.map(([type, control]) => `${type}:${control}`);

beforeEach(() => {
  __resetRememberedScannerForTest();
  vi.mocked(trackCounterUx).mockClear();
  listeners.length = 0;
  gum = vi.fn();
  enumerate = vi.fn(async () => [BUILTIN, SCANNER]);
  stubDevices();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('カメラの札へ倒れた原因を統計へ残す', () => {
  it('許可を断られた＝camera-denied', async () => {
    enumerate.mockResolvedValue([NAMELESS]);
    gum.mockRejectedValue(denied('NotAllowedError'));
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('DENIED'));
    expect(reasons()).toEqual(['TAP:camera-denied']);
  });

  it('安全でない文脈の拒否（SecurityError）も camera-denied', async () => {
    enumerate.mockResolvedValue([NAMELESS]);
    gum.mockRejectedValue(denied('SecurityError'));
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('DENIED'));
    expect(reasons()).toEqual(['TAP:camera-denied']);
  });

  it('一覧に名前が読めるのにスキャナが居ない＝camera-no-scanner（内蔵は開かない）', async () => {
    enumerate.mockResolvedValue([BUILTIN]);
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    expect(gum).not.toHaveBeenCalled();
    expect(reasons()).toEqual(['TAP:camera-no-scanner']);
  });

  it('カメラが 1 台も無い（NotFoundError）も camera-no-scanner', async () => {
    enumerate.mockResolvedValue([NAMELESS]);
    gum.mockRejectedValue(denied('NotFoundError'));
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    expect(reasons()).toEqual(['TAP:camera-no-scanner']);
  });

  it('他に掴まれたまま（NotReadableError を開き直しても駄目）＝camera-busy を 1 回だけ', async () => {
    gum.mockRejectedValue(denied('NotReadableError'));
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'), { timeout: 2000 });
    expect(gum).toHaveBeenCalledTimes(2);   // 1 回目の失敗では記録しない（開き直しで直るかもしれない）
    expect(reasons()).toEqual(['TAP:camera-busy']);
  });

  it('それ以外の失敗＝camera-open-failed', async () => {
    gum.mockRejectedValue(denied('OverconstrainedError'));
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    expect(reasons()).toEqual(['TAP:camera-open-failed']);
  });

  it('getUserMedia そのものが無い＝camera-no-api', async () => {
    vi.stubGlobal('navigator', { mediaDevices: undefined });
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    expect(reasons()).toEqual(['TAP:camera-no-api']);
  });

  it('使っている最中に抜かれた＝camera-unplugged', async () => {
    gum.mockResolvedValue(fakeStream());
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    expect(reasons()).toEqual([]);
    enumerate.mockResolvedValue([BUILTIN]);
    await act(async () => { listeners.forEach((fn) => fn()); });
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    expect(reasons()).toEqual(['TAP:camera-unplugged']);
  });

  it('開けていないのに機器が変わっても camera-unplugged を足さない（使用中の抜去だけを数える）', async () => {
    enumerate.mockResolvedValue([BUILTIN]);
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    await act(async () => { listeners.forEach((fn) => fn()); });
    await act(async () => { listeners.forEach((fn) => fn()); });
    expect(reasons()).toEqual(['TAP:camera-no-scanner']);
  });

  it('抜かれた後にまた機器が変わっても camera-unplugged は 1 回だけ', async () => {
    gum.mockResolvedValue(fakeStream());
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    enumerate.mockResolvedValue([BUILTIN]);
    await act(async () => { listeners.forEach((fn) => fn()); });
    await act(async () => { listeners.forEach((fn) => fn()); });
    expect(reasons()).toEqual(['TAP:camera-unplugged']);
  });

  it('流が縦向き＝camera-portrait を 1 回（判定が変わらない間は重ねない）', async () => {
    gum.mockResolvedValue(fakeStream());
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    const el = document.createElement('video');
    Object.defineProperty(el, 'videoWidth', { configurable: true, value: 1080 });
    Object.defineProperty(el, 'videoHeight', { configurable: true, value: 1920 });
    act(() => { result.current.videoRef(el); });
    await waitFor(() => expect(result.current.streamVerdict).toBe('PORTRAIT'));
    act(() => { el.dispatchEvent(new Event('loadedmetadata')); });
    expect(reasons()).toEqual(['TAP:camera-portrait']);
  });

  it('開けた便は何も残さない', async () => {
    gum.mockResolvedValue(fakeStream());
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    expect(reasons()).toEqual([]);
  });

  it('本物の追跡器を通っても落ちず、いま居る頁と受付に付く', () => {
    const sent: UxEventOut[] = [];
    const spy = createCounterUxTracker({
      version: 'test', uid: () => 'u', now: () => 1,
      send: async (b) => { sent.push(...b.events); },
    });
    spy.setPage('outer', 'p03', 'session-1');
    spy.event('TAP', 'camera-denied');
    return spy.flush().then(() => {
      expect(sent.filter((e) => e.type === 'TAP')).toEqual([
        expect.objectContaining({ page: 'p03', sessionId: 'session-1', control: 'camera-denied' }),
      ]);
    });
  });

  it('記録する語は全部語彙に在る（無いと追跡器が黙って捨て、統計に穴が開く）', () => {
    for (const name of [
      'camera-no-api', 'camera-denied', 'camera-busy', 'camera-no-scanner', 'camera-unplugged',
      'camera-portrait', 'camera-open-failed', 'camera-no-picture', 'camera-open-timeout',
    ]) {
      expect(uxControlName(name)).toBe(name);
    }
  });
});
