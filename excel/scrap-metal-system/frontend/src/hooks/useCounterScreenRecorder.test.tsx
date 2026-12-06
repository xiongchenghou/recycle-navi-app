// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * 🔴 大王「签名绝对不能卡…任何时候都不能卡」/「关掉开关就不录」を hook ごと守る（A 復審 2026-10-16 必修 1）。
 * rrweb と通信は偽物に替え、時計を進めて「いつ・何をしたか」だけを数える。
 */
const rr = vi.hoisted(() => ({
  loaded: 0,
  emit: null as null | ((e: unknown) => void),
  record: vi.fn(),
  stop: vi.fn(),
  takeFullSnapshot: vi.fn(),
}));
vi.mock('rrweb', () => {
  rr.loaded += 1;
  const record = Object.assign(
    (opts: { emit: (e: unknown) => void }) => { rr.record(opts); rr.emit = opts.emit; return rr.stop; },
    { takeFullSnapshot: (...a: unknown[]) => rr.takeFullSnapshot(...a), addCustomEvent: vi.fn() },
  );
  return { record };
});
const api = vi.hoisted(() => ({ fetchScreenConfig: vi.fn(), sendScreenChunk: vi.fn() }));
vi.mock('../api/counterScreen', () => api);
/** 送った束の中身（事象）を数えるための控え */
const encoded = vi.hoisted(() => [] as unknown[]);
vi.mock('../utils/counterScreenCodec', () => ({
  encodeScreenEvents: async (events: unknown[]) => { encoded.push(...events); return { encoding: 'json', payload: 'x' }; },
}));

import { useCounterScreenRecorder } from './useCounterScreenRecorder';
import { acquireScreenPause } from '../utils/counterScreenPause';
import { traceScreen } from '../utils/counterScreenTrace';

const RECORD = { record: true, state: 'RECORDING' };
function pointer(type: string, id = 1) {
  const e = new Event(type);
  Object.defineProperty(e, 'pointerId', { value: id });
  window.dispatchEvent(e);
}
/** rrweb が何か吐いた（送る物がある）状態にする */
const emitSomething = () => act(() => { rr.emit?.({ type: 3, timestamp: Date.now(), data: {} }); });

beforeEach(() => {
  vi.useFakeTimers();
  rr.record.mockClear(); rr.stop.mockClear(); rr.takeFullSnapshot.mockClear(); rr.emit = null;
  encoded.length = 0;
  api.fetchScreenConfig.mockReset().mockResolvedValue(RECORD);
  api.sendScreenChunk.mockReset().mockResolvedValue(RECORD);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('useCounterScreenRecorder', () => {
  it('🔴 (b) rrweb には recordCanvas:false を渡す（署名欄を画像にしない）', async () => {
    renderHook(() => useCounterScreenRecorder('cred'));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(rr.record).toHaveBeenCalledTimes(1);
    expect(rr.record.mock.calls[0][0]).toMatchObject({ recordCanvas: false });
  });

  it('🔴 (a) 指が触れている間・離して 300ms 以内は送信もしない・全体スナップショットは 800ms まで取らない', async () => {
    renderHook(() => useCounterScreenRecorder('cred'));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(rr.record).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(105_000)); // 2 分の取り直しの少し手前まで進める
    api.sendScreenChunk.mockClear(); rr.takeFullSnapshot.mockClear();

    pointer('pointerdown');
    emitSomething();
    // 2 分の取り直し時刻をまたいで 50 秒押し続ける（60 秒で固まり防止の解除が入るのでその手前）
    await act(() => vi.advanceTimersByTimeAsync(50_000));
    expect(api.sendScreenChunk).not.toHaveBeenCalled();
    expect(rr.takeFullSnapshot).not.toHaveBeenCalled();

    pointer('pointerup');
    // 離して 300ms 未満は何も送らない（2026-10-18 提速: 小さな差分の束は 300ms の静けさで送ってよい）
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(api.sendScreenChunk).not.toHaveBeenCalled();
    expect(rr.takeFullSnapshot).not.toHaveBeenCalled();
    // 重い全体スナップショットは従来どおり 800ms 静かになるまで取らない
    await act(() => vi.advanceTimersByTimeAsync(450));
    expect(rr.takeFullSnapshot).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(api.sendScreenChunk).toHaveBeenCalled();
    expect(rr.takeFullSnapshot).toHaveBeenCalled();
  });

  it('🔴 (c) 後端が record=false なら rrweb を読み込みもせず、60 秒後にもう一度だけ聞く', async () => {
    api.fetchScreenConfig.mockResolvedValue({ record: false, state: 'DISABLED' });
    const before = rr.loaded;
    renderHook(() => useCounterScreenRecorder('cred'));
    await act(() => vi.advanceTimersByTimeAsync(59_000));
    expect(api.fetchScreenConfig).toHaveBeenCalledTimes(1);
    expect(rr.record).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.fetchScreenConfig).toHaveBeenCalledTimes(2);
    expect(rr.record).not.toHaveBeenCalled();
    expect(rr.loaded).toBe(before);
  });

  it('🔴 送信の答えが record=false なら rrweb を止める（頁を読み直さずに効く）', async () => {
    renderHook(() => useCounterScreenRecorder('cred'));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(rr.record).toHaveBeenCalledTimes(1);
    api.sendScreenChunk.mockResolvedValue({ record: false, state: 'DISABLED' });
    emitSomething();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(rr.stop).toHaveBeenCalled();
  });

  it('🔴 平板の他の部品が残した追跡の印（読めなかった理由）を、同じ録画へ Custom 事象として積む。外したら積まない', async () => {
    const { unmount } = renderHook(() => useCounterScreenRecorder('cred'));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    act(() => traceScreen('id-read:no-frame:not-cropped', { sessionTest: false }));
    await act(() => vi.advanceTimersByTimeAsync(1500));
    const marks = () => encoded.filter((e) => (e as { type: number }).type === 5)
      .map((e) => (e as { data: unknown }).data);
    expect(marks()).toContainEqual({ tag: 'id-read:no-frame:not-cropped', payload: { sessionTest: false } });

    unmount();
    const before = encoded.length;
    act(() => traceScreen('id-read:no-frame:no-image'));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(encoded.length).toBe(before);
  });

  it('🔴 署名・手書きの頁の間は rrweb を止め、出たら指が離れてから起こし直す', async () => {
    renderHook(() => useCounterScreenRecorder('cred'));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(rr.record).toHaveBeenCalledTimes(1);

    let release = () => {};
    act(() => { release = acquireScreenPause(); });
    expect(rr.stop).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(rr.record).toHaveBeenCalledTimes(1); // 署名中は起こさない
    expect(rr.takeFullSnapshot).not.toHaveBeenCalled();

    pointer('pointerdown');
    act(() => release());
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(rr.record).toHaveBeenCalledTimes(1); // 指が触れたままなら起こさない
    pointer('pointerup');
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(rr.record).toHaveBeenCalledTimes(2);
  });

  /**
   * 🔴 同じ端末の資格で受付頁が 2 枚開いていると（Mac のブラウザの別タブ・別窓。2026-10-17 本番で
   * 1 台から 2 頁が同時に届いていた）、観る側は<b>最後に全体スナップショットを送った頁</b>へ乗り換える。
   * 隠れたタブが 2 分ごとに取り直しを送ると、客が触っている頁の変化は一切映らなくなり、
   * 徽章だけ「直播中・1 秒前」のまま（2026-10-17 08:46 署名後に骨格のまま止まった件・本地で再現）。
   * 隠れている頁は客の見ている画面ではないので、何も送らない。表に戻ったら取り直して観る側を取り戻す。
   */
  it('🔴 隠れている間は rrweb を止め、取り直しも生存印も送らない。表に戻ったらすぐ取り直す', async () => {
    let state: DocumentVisibilityState = 'visible';
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
    const setVisibility = (s: DocumentVisibilityState) => act(() => { state = s; document.dispatchEvent(new Event('visibilitychange')); });
    try {
      renderHook(() => useCounterScreenRecorder('cred'));
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(rr.record).toHaveBeenCalledTimes(1);

      setVisibility('hidden');
      expect(rr.stop).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      api.sendScreenChunk.mockClear();
      // 2 分の取り直しも 30 秒の生存印も跨いで隠れたまま
      await act(() => vi.advanceTimersByTimeAsync(150_000));
      expect(rr.record).toHaveBeenCalledTimes(1);
      expect(rr.takeFullSnapshot).not.toHaveBeenCalled();
      expect(api.sendScreenChunk).not.toHaveBeenCalled();

      setVisibility('visible');
      await act(() => vi.advanceTimersByTimeAsync(2500));
      expect(rr.record).toHaveBeenCalledTimes(2); // record() を呼ぶ＝全体スナップショットを取る
    } finally {
      vis.mockRestore();
    }
  });

  it('🔴 暇待ちに入った後で隠れたら、その暇の仕事は隠れた頁で rrweb を起こさない（取り直しで観る側を奪わない）', async () => {
    let state: DocumentVisibilityState = 'visible';
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
    const idle: Array<() => void> = [];
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => { idle.push(cb); return idle.length; });
    try {
      renderHook(() => useCounterScreenRecorder('cred'));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      while (idle.length) act(() => idle.shift()!());
      expect(rr.record).toHaveBeenCalledTimes(1);

      // tick が暇待ちを積んだ直後、暇の仕事が走る前に隠れる
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(idle.length).toBe(1);
      act(() => { state = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
      expect(rr.stop).toHaveBeenCalledTimes(1);
      // 隠れたタブの暇は timeout（2 秒）で遅れて来る。隠れた瞬間の「指が離れた直後」扱い（800ms）を過ぎてから走る
      vi.setSystemTime(Date.now() + 1500);
      while (idle.length) act(() => idle.shift()!());
      expect(rr.record).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vis.mockRestore();
    }
  });
});
