// @vitest-environment jsdom
//
// 来場カメラの来車の待ち。読み取りが切（本番の既定）の間は 60 秒に 1 回しか聞かず、開単頁を描き直さない。
// 入っている間は長ポーリング。失敗中は並びを捨てる（もう伝票になったかもしれない車を預填しない）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { YardArrival, YardArrivalSnapshot } from '../api/yardArrivals';

const api = vi.hoisted(() => ({ list: vi.fn(), wait: vi.fn(), dismiss: vi.fn(), restore: vi.fn(), plateImage: vi.fn() }));
vi.mock('../api/yardArrivals', () => ({ yardArrivalApi: api }));

import {
  MISSING_PAUSE_MS, OFF_RECHECK_MS, RETRY_MS,
  dismissYardArrival, refreshYardArrivals, restoreYardArrival,
  startYardArrivalLoop, useYardArrivalList, useYardArrivalStatus, useYardArrivalStore,
  type YardArrivalFeed,
} from './useYardArrivals';

const car = (id: number, plateNo: string): YardArrival =>
  ({ id, plateNo, region: '湘南', classNo: '330', kana: 'す', full: true, seenAt: '2026-11-10T10:00:00' });
const snap = (token: string, arrivals: YardArrival[], extra: Partial<YardArrivalSnapshot> = {}): YardArrivalSnapshot =>
  ({ token, enabled: true, cameraOnline: true, now: `2026-11-10T10:00:${token.length}0`, arrivals, ...extra });
const offSnap = (token: string): YardArrivalSnapshot => snap(token, [], { enabled: false, cameraOnline: false });
const never = () => new Promise<YardArrivalSnapshot>(() => {});
const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.values(api).forEach((f) => f.mockReset());
  useYardArrivalStore.setState({ snapshot: null });
});

describe('startYardArrivalLoop：読み取りが切', () => {
  it('開いた時に 1 回聞き、60 秒ごとに 1 回。切のままなら姿を置き換えず、待ちへは行かない', async () => {
    let n = 0;
    const feed: YardArrivalFeed = { first: vi.fn(async () => offSnap(`t${++n}`)), wait: vi.fn(never) };
    const set = vi.fn();
    const stop = startYardArrivalLoop(feed, set);
    await flush();
    expect(feed.first).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS - 1); });
    expect(feed.first).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await flush();
    expect(feed.first).toHaveBeenCalledTimes(2);
    expect(feed.wait).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledTimes(1);
    stop();
  });

  it('切→入：60 秒の聞き直しで出てきて、その番号で待ちへ移る', async () => {
    const first = vi.fn<YardArrivalFeed['first']>()
      .mockResolvedValueOnce(offSnap('a'))
      .mockResolvedValueOnce(snap('b', [car(1, '1234')]));
    const feed: YardArrivalFeed = { first, wait: vi.fn(never) };
    const set = vi.fn();
    const stop = startYardArrivalLoop(feed, set);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS); });
    await flush();
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[1][0].arrivals).toHaveLength(1);
    expect(feed.wait).toHaveBeenCalledWith('b', expect.anything());
    stop();
  });

  it('入→切：待ちの返事ですぐ消え、そこから 60 秒は聞かない', async () => {
    const wait = vi.fn<YardArrivalFeed['wait']>().mockResolvedValueOnce(offSnap('c')).mockImplementation(never);
    const feed: YardArrivalFeed = { first: vi.fn(async () => snap('b', [car(1, '1234')])), wait };
    const set = vi.fn();
    const stop = startYardArrivalLoop(feed, set);
    await flush();
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[1][0].enabled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS - 1); });
    expect(feed.first).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe('startYardArrivalLoop：読み取りが入', () => {
  it('返事の番号を次の待ちへ渡し続ける', async () => {
    const wait = vi.fn<YardArrivalFeed['wait']>()
      .mockResolvedValueOnce(snap('bb', [car(2, '2222'), car(1, '1234')]))
      .mockImplementation(never);
    const feed: YardArrivalFeed = { first: vi.fn(async () => snap('a', [car(1, '1234')])), wait };
    const set = vi.fn();
    const stop = startYardArrivalLoop(feed, set);
    await flush();
    expect(feed.first).toHaveBeenCalledTimes(1);
    expect(wait.mock.calls.map((c) => c[0])).toEqual(['a', 'bb']);
    expect(set).toHaveBeenCalledTimes(2);
    stop();
  });

  it('通信の失敗：並びを捨て、3 秒あけて最初から聞き直す', async () => {
    const first = vi.fn<YardArrivalFeed['first']>()
      .mockResolvedValueOnce(snap('a', [car(1, '1234')]))
      .mockResolvedValueOnce(snap('b', [car(1, '1234')]));
    const wait = vi.fn<YardArrivalFeed['wait']>().mockRejectedValueOnce(new Error('network')).mockImplementation(never);
    const set = vi.fn();
    const stop = startYardArrivalLoop({ first, wait }, set);
    await flush();
    expect(set).toHaveBeenLastCalledWith(null);
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_MS - 1); });
    expect(first).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await flush();
    expect(first).toHaveBeenCalledTimes(2);
    expect(set.mock.calls.at(-1)?.[0].token).toBe('b');
    stop();
  });

  it.each([404, 403])('後端に口が無い・権限が無い（%i）：5 分は聞かない', async (status) => {
    const first = vi.fn<YardArrivalFeed['first']>().mockRejectedValue({ response: { status } });
    const set = vi.fn();
    const stop = startYardArrivalLoop({ first, wait: vi.fn(never) }, set);
    await flush();
    expect(first).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(MISSING_PAUSE_MS - 1); });
    expect(first).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await flush();
    expect(first).toHaveBeenCalledTimes(2);
    stop();
  });

  it('止めたら並びを null にし、その後の返事は捨てる', async () => {
    let answer: (s: YardArrivalSnapshot) => void = () => {};
    const feed: YardArrivalFeed = {
      first: vi.fn(() => new Promise<YardArrivalSnapshot>((resolve) => { answer = resolve; })),
      wait: vi.fn(never),
    };
    const set = vi.fn();
    const stop = startYardArrivalLoop(feed, set);
    await flush();
    stop();
    expect(set).toHaveBeenLastCalledWith(null);
    answer(snap('a', [car(1, '1234')]));
    await flush();
    expect(set).toHaveBeenCalledTimes(1);
    expect(feed.wait).not.toHaveBeenCalled();
  });
});

describe('useYardArrivalList：開単頁から', () => {
  function Probe({ onRender }: { onRender: (list: readonly YardArrival[]) => void }) {
    onRender(useYardArrivalList());
    return null;
  }

  it('読み取りが切なら空・聞くのは開いた時と 60 秒ごとだけ・描き直さない', async () => {
    let n = 0;
    api.list.mockImplementation(async () => offSnap(`t${++n}`));
    api.wait.mockImplementation(never);
    const seen: (readonly YardArrival[])[] = [];
    render(<Probe onRender={(l) => seen.push(l)} />);
    await flush();
    expect(api.list).toHaveBeenCalledTimes(1);
    const afterFirst = seen.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS * 2); });
    await flush();
    expect(api.list).toHaveBeenCalledTimes(3);
    expect(api.wait).not.toHaveBeenCalled();
    expect(seen.length).toBe(afterFirst);
    expect(seen.at(-1)).toEqual([]);
  });

  it('切の返事に車が入っていても見せない（切＝預填しない）', async () => {
    api.list.mockResolvedValue(snap('a', [car(1, '1234')], { enabled: false }));
    api.wait.mockImplementation(never);
    const seen: (readonly YardArrival[])[] = [];
    render(<Probe onRender={(l) => seen.push(l)} />);
    await flush();
    expect(useYardArrivalStore.getState().snapshot?.arrivals).toHaveLength(1);
    expect(seen.at(-1)).toEqual([]);
  });

  it('車が動かない返事（25 秒ごと）では描き直さず、動いた返事で描き直す', async () => {
    api.list.mockResolvedValue(snap('a', [car(1, '1234')]));
    api.wait
      .mockResolvedValueOnce(snap('bb', [car(1, '1234')]))
      .mockResolvedValueOnce(snap('ccc', [car(1, '1234')]))
      .mockResolvedValueOnce(snap('dddd', [car(2, '2222'), car(1, '1234')]))
      .mockImplementation(never);
    const seen: (readonly YardArrival[])[] = [];
    render(<Probe onRender={(l) => seen.push(l)} />);
    await flush();
    await flush();
    expect(api.wait).toHaveBeenCalledTimes(4);
    const lists = seen.filter((l, i) => i === 0 || l !== seen[i - 1]);
    expect(lists.map((l) => l.map((a) => a.plateNo))).toEqual([[], ['1234'], ['2222', '1234']]);
  });

  it('2 枚開いても待ちは 1 本。最後の 1 枚が閉じたら止めて並びを捨てる', async () => {
    api.list.mockResolvedValue(snap('a', [car(1, '1234')]));
    api.wait.mockImplementation(never);
    const one = render(<Probe onRender={() => {}} />);
    const two = render(<Probe onRender={() => {}} />);
    await flush();
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.wait).toHaveBeenCalledTimes(1);
    one.unmount();
    expect(useYardArrivalStore.getState().snapshot).not.toBeNull();
    two.unmount();
    expect(useYardArrivalStore.getState().snapshot).toBeNull();
    expect((api.wait.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
  });
});

describe('useYardArrivalStatus', () => {
  it('読み取りが入っているか・カメラの代理が生きているか', async () => {
    api.list.mockResolvedValue(snap('a', [], { cameraOnline: false }));
    api.wait.mockImplementation(never);
    let last = { enabled: false, cameraOnline: true };
    function Probe() { last = useYardArrivalStatus(); return null; }
    render(<Probe />);
    expect(last).toEqual({ enabled: false, cameraOnline: false });
    await flush();
    expect(last).toEqual({ enabled: true, cameraOnline: false });
  });
});

describe('保存した後の聞き直し・外す・戻す', () => {
  function Probe() { useYardArrivalList(); return null; }

  it('refreshYardArrivals：今の並びを聞き直して置く（保存した車が次の車を待たずに消える）', async () => {
    api.list.mockResolvedValueOnce(snap('a', [car(2, '2222'), car(1, '1234')]));
    api.wait.mockImplementation(never);
    render(<Probe />);
    await flush();
    api.list.mockResolvedValueOnce(snap('a', [car(2, '2222')]));
    await act(async () => { await refreshYardArrivals(); });
    expect(useYardArrivalStore.getState().snapshot?.arrivals.map((a) => a.plateNo)).toEqual(['2222']);
  });

  it('refreshYardArrivals：誰も聞いていない・読み取りが切なら後端を叩かない', async () => {
    await refreshYardArrivals();
    expect(api.list).not.toHaveBeenCalled();

    api.list.mockResolvedValue(offSnap('a'));
    render(<Probe />);
    await flush();
    expect(api.list).toHaveBeenCalledTimes(1);
    await act(async () => { await refreshYardArrivals(); });
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('refreshYardArrivals：失敗しても並びを壊さず、投げない', async () => {
    api.list.mockResolvedValueOnce(snap('a', [car(1, '1234')]));
    api.wait.mockImplementation(never);
    render(<Probe />);
    await flush();
    api.list.mockRejectedValueOnce(new Error('network'));
    await act(async () => { await refreshYardArrivals(); });
    expect(useYardArrivalStore.getState().snapshot?.arrivals).toHaveLength(1);
  });

  it('外す・戻す：返ってきた並びをそのまま置く', async () => {
    api.list.mockResolvedValueOnce(snap('a', [car(1, '1234')]));
    api.wait.mockImplementation(never);
    render(<Probe />);
    await flush();
    api.dismiss.mockResolvedValueOnce(snap('b', []));
    await act(async () => { await dismissYardArrival(1); });
    expect(api.dismiss).toHaveBeenCalledWith(1);
    expect(useYardArrivalStore.getState().snapshot?.arrivals).toEqual([]);
    api.restore.mockResolvedValueOnce(snap('c', [car(1, '1234')]));
    await act(async () => { await restoreYardArrival(1); });
    expect(api.restore).toHaveBeenCalledWith(1);
    expect(useYardArrivalStore.getState().snapshot?.arrivals).toHaveLength(1);
  });
});
