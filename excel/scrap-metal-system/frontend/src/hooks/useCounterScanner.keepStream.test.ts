// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useCounterScanner, __resetRememberedScannerForTest } from './useCounterScanner';

/**
 * 🔴 BOARD #8（2026-09-25 14:4x・大王の動画「太耽误业务」）:
 * iPad の Chrome（WKWebView）は「ずっと許可」が無く、getUserMedia を呼ぶたびに許可の窓が出得る。
 * 旧実装は客が替わるたびに流を止め、開き直すたびに 2 回（probe → exact）呼んでいた＝客 1 人に 2 回。
 *
 * 釘は「客が替わっても getUserMedia を呼ばない」に打つ。
 */
type FakeTrack = {
  stop: ReturnType<typeof vi.fn>;
  readyState: 'live' | 'ended';
  label: string;
  listeners: Record<string, Array<() => void>>;
  addEventListener: (ev: string, fn: () => void) => void;
  removeEventListener: (ev: string, fn: () => void) => void;
  fire: (ev: string) => void;
};

function fakeTrack(label = 'CZUR Fancy'): FakeTrack {
  const t: FakeTrack = {
    stop: vi.fn(() => { t.readyState = 'ended'; }),
    readyState: 'live',
    label,
    listeners: {},
    addEventListener: (ev, fn) => { (t.listeners[ev] ??= []).push(fn); },
    removeEventListener: (ev, fn) => { t.listeners[ev] = (t.listeners[ev] ?? []).filter((f) => f !== fn); },
    fire: (ev) => { (t.listeners[ev] ?? []).forEach((f) => f()); },
  };
  return t;
}

const tracks: FakeTrack[] = [];
function fakeStream(label?: string): MediaStream {
  const t = fakeTrack(label);
  tracks.push(t);
  return { getTracks: () => [t], getVideoTracks: () => [t] } as unknown as MediaStream;
}

const LABELLED = [
  { kind: 'videoinput', deviceId: 'builtin-back', label: 'Back Camera' },
  { kind: 'videoinput', deviceId: 'czur-1', label: 'CZUR Fancy' },
];
const UNLABELLED = [
  { kind: 'videoinput', deviceId: '', label: '' },
  { kind: 'videoinput', deviceId: '', label: '' },
];

let gum: ReturnType<typeof vi.fn>;
let enumerate: ReturnType<typeof vi.fn>;

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** 客が 1 人来て帰る＝ active が true になって false に戻る */
async function customers(n: number, rerender: (p: { active: boolean }) => void, read: () => string) {
  for (let i = 0; i < n; i++) {
    rerender({ active: true });
    await waitFor(() => expect(read()).toBe('READY'));
    rerender({ active: false });
  }
}

beforeEach(() => {
  tracks.length = 0;
  __resetRememberedScannerForTest();
  gum = vi.fn(async () => fakeStream());
  enumerate = vi.fn(async () => LABELLED);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum, enumerateDevices: enumerate } });
  setVisibility('visible');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('🔴 客が替わっても getUserMedia を呼び直さない', () => {
  it('3 人続けて来ても getUserMedia は 1 回（許可済みの端末＝一覧に名前が在る）', async () => {
    const { result, rerender } = renderHook(({ active }) => useCounterScanner(active), {
      initialProps: { active: false },
    });
    await customers(3, rerender, () => result.current.camera);
    expect(gum).toHaveBeenCalledTimes(1);
    // 内蔵は絶対に開かない —— 開いたのはスキャナの 1 台だけ
    expect(gum.mock.calls[0][0]).toMatchObject({ video: { deviceId: { exact: 'czur-1' } } });
    // 客の間も流は止めていない
    expect(tracks[0].stop).not.toHaveBeenCalled();
  });

  it('初めての端末（一覧が名無し）: 最初の客だけ probe＋本番の 2 回、あとは 0 回', async () => {
    enumerate.mockResolvedValueOnce(UNLABELLED);   // 権限を取る前は名無し
    const { result, rerender } = renderHook(({ active }) => useCounterScanner(active), {
      initialProps: { active: false },
    });
    await customers(3, rerender, () => result.current.camera);
    expect(gum).toHaveBeenCalledTimes(2);
    expect(gum.mock.calls[0][0]).toEqual({ video: true });
    expect(gum.mock.calls[1][0]).toMatchObject({ video: { deviceId: { exact: 'czur-1' } } });
  });

  it('頁を離れたら（unmount）流を本当に止める', async () => {
    const { result, unmount } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    unmount();
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('画面が隠れたら止め、戻ったら覚えた deviceId で 1 回だけ開き直す（probe しない）', async () => {
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    act(() => setVisibility('hidden'));
    expect(tracks[0].stop).toHaveBeenCalled();
    enumerate.mockResolvedValue(UNLABELLED);   // 名無しに戻っても覚えた id で開ける
    act(() => setVisibility('visible'));
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(2));
    expect(gum.mock.calls[1][0]).toMatchObject({ video: { deviceId: { exact: 'czur-1' } } });
    await waitFor(() => expect(result.current.camera).toBe('READY'));
  });

  it('覚えた deviceId で開けなければ（抜き差し）元の道（probe → 一覧）へ戻る', async () => {
    const first = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(first.result.current.camera).toBe('READY'));
    first.unmount();
    gum.mockReset();
    gum.mockImplementation(async (c: MediaStreamConstraints) => {
      const v = c.video as { deviceId?: { exact?: string } } | boolean;
      if (typeof v === 'object' && v.deviceId?.exact === 'czur-1') {
        throw Object.assign(new Error('gone'), { name: 'OverconstrainedError' });
      }
      return fakeStream();
    });
    enumerate.mockResolvedValue([{ kind: 'videoinput', deviceId: 'czur-2', label: 'CZUR Fancy' }]);
    const second = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(second.result.current.camera).toBe('READY'));
    const exacts = gum.mock.calls.map((c) => (c[0] as { video: { deviceId?: { exact?: string } } }).video?.deviceId?.exact);
    expect(exacts).toContain('czur-2');
  });

  it('NotReadableError（他が掴んでいる）は自動で 1 回開き直す', async () => {
    gum.mockRejectedValueOnce(Object.assign(new Error('busy'), { name: 'NotReadableError' }));
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'), { timeout: 3000 });
  });

  /* 🔴 A の #282 審査（2026-09-25）: 上の 1 本だけでは「1 回だけ」が守られていない ——
     `!retried` を消して無限に開き直す形にしても緑のままだった。
     掴めない状態が続くときは 2 回（最初＋開き直し 1 回）で止め、操作員に「使えない」と言う。 */
  it('NotReadableError が続けば、開き直しは 1 回だけ（getUserMedia 2 回）で止めて UNAVAILABLE', async () => {
    gum.mockRejectedValue(Object.assign(new Error('busy'), { name: 'NotReadableError' }));
    const { result, unmount } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'), { timeout: 3000 });
    // 開き直しが間を置いて更に走っていないことも見る（300ms の待ちより長く待つ）
    await new Promise((r) => setTimeout(r, 700));
    expect(gum).toHaveBeenCalledTimes(2);
    expect(result.current.camera).toBe('UNAVAILABLE');
    unmount();
  });

  it('流が途中で切れたら（ended）、客の前なら開き直す', async () => {
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
    act(() => { tracks[0].readyState = 'ended'; tracks[0].fire('ended'); });
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.camera).toBe('READY'));
  });

  it('内蔵しか無い端末では開かない（pickScannerCamera の約束は不変）', async () => {
    enumerate.mockResolvedValue([{ kind: 'videoinput', deviceId: 'builtin-back', label: 'Back Camera' }]);
    const { result } = renderHook(() => useCounterScanner(true));
    await waitFor(() => expect(result.current.camera).toBe('UNAVAILABLE'));
    for (const c of gum.mock.calls) {
      const v = (c[0] as { video: unknown }).video;
      expect(v === true || (v as { deviceId?: { exact?: string } }).deviceId?.exact !== 'builtin-back').toBe(true);
    }
  });

  it('開く途中で客が替わっても、同じ流を待つ現在の客には READY を出す', async () => {
    let release!: (stream: MediaStream) => void;
    gum.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const { result, rerender } = renderHook(({ active }) => useCounterScanner(active), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(1));
    rerender({ active: false });
    rerender({ active: true });
    const stream = fakeStream();
    await act(async () => { release(stream); });
    expect(result.current.camera).toBe('READY');
    expect(gum).toHaveBeenCalledTimes(1);
    expect(tracks[0].readyState).toBe('live');
    expect(tracks[0].stop).not.toHaveBeenCalled();
  });

  it('開く途中で客が替わった後の権限拒否は、現在の客にも DENIED を出す', async () => {
    let reject!: (error: Error) => void;
    gum.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const { result, rerender } = renderHook(({ active }) => useCounterScanner(active), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(1));
    rerender({ active: false });
    rerender({ active: true });
    await act(async () => { reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })); });
    expect(result.current.camera).toBe('DENIED');
    expect(gum).toHaveBeenCalledTimes(1);
  });

  it('一覧待ちの途中で客が替わり、内蔵しか無ければ現在の客にも UNAVAILABLE を出す', async () => {
    let release!: (devices: unknown[]) => void;
    enumerate.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const { result, rerender } = renderHook(({ active }) => useCounterScanner(active), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(enumerate).toHaveBeenCalledTimes(1));
    rerender({ active: false });
    rerender({ active: true });
    await act(async () => { release([{ kind: 'videoinput', deviceId: 'builtin-back', label: 'Back Camera' }]); });
    expect(result.current.camera).toBe('UNAVAILABLE');
    expect(gum).not.toHaveBeenCalled();
  });
});
