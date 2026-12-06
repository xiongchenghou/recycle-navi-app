// @vitest-environment jsdom
//
// 開関 OFF の間は秤を聞かない（A 査読 #1076・2.5 10-24）：開いた時に 1 回、あとは 60 秒に 1 回だけ。
// OFF のままなら姿を置き換えない＝開単頁を描き直さない。OFF→ON は 60 秒以内、ON→OFF は長ポーリングですぐ。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ScaleBoth, ScaleOne } from '../api/scale';

const api = vi.hoisted(() => ({ status: vi.fn(), wait: vi.fn() }));
vi.mock('../api/scale', () => ({ scaleApi: api }));

import { OFF_RECHECK_MS, startScaleLoop, useScaleLive, useScaleStore, type ScaleFeed } from './useScaleLive';

const off: ScaleOne = { enabled: false, connected: true, value: 12.3, stable: true, seq: 1, taken: false, ageMs: 10, step: null };
const on: ScaleOne = { ...off, enabled: true, step: 0.5 };
const both = (token: string, small: ScaleOne): ScaleBoth => ({ token, small, truck: off });
const never = () => new Promise<ScaleBoth>(() => {});
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  api.status.mockReset();
  api.wait.mockReset();
  useScaleStore.setState({ both: null });
});

describe('startScaleLoop：開関 OFF', () => {
  it('開いた時に 1 回聞き、60 秒は聞かず、60 秒で 1 回。OFF のまま（読数・token が動いても）なら姿を置き換えない', async () => {
    let n = 0;
    const feed: ScaleFeed = { first: vi.fn(async () => both(`t${++n}`, { ...off, value: 10 + n })), wait: vi.fn(never) };
    const set = vi.fn();
    const stop = startScaleLoop(feed, set);
    await flush();
    expect(feed.first).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS - 1); });
    expect(feed.first).toHaveBeenCalledTimes(1);
    expect(feed.wait).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await flush();
    expect(feed.first).toHaveBeenCalledTimes(2);
    expect(feed.wait).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS * 3); });
    await flush();
    expect(feed.first).toHaveBeenCalledTimes(5);
    expect(set).toHaveBeenCalledTimes(1);
    stop();
  });

  it('OFF→ON：60 秒の聞き直しで出てきて、長ポーリングへ移る', async () => {
    const first = vi.fn<ScaleFeed['first']>()
      .mockResolvedValueOnce(both('a', off))
      .mockResolvedValueOnce(both('b', on));
    const feed: ScaleFeed = { first, wait: vi.fn(never) };
    const set = vi.fn();
    const stop = startScaleLoop(feed, set);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS); });
    await flush();
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[1][0].small.enabled).toBe(true);
    expect(feed.wait).toHaveBeenCalledWith('b', expect.anything());
    stop();
  });

  it('ON→OFF：長ポーリングの返事ですぐ消え、そこから 60 秒は聞かない', async () => {
    const wait = vi.fn<ScaleFeed['wait']>().mockResolvedValueOnce(both('c', off)).mockImplementation(never);
    const feed: ScaleFeed = { first: vi.fn(async () => both('b', on)), wait };
    const set = vi.fn();
    const stop = startScaleLoop(feed, set);
    await flush();
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[1][0].small.enabled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS - 1); });
    expect(feed.first).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe('useScaleLive：開関 OFF の開単頁', () => {
  it('請求は開いた時の 1 回と 60 秒ごとの 1 回だけ・描き直しは最初の姿が届いた 1 回だけ', async () => {
    let n = 0;
    api.status.mockImplementation(async () => both(`t${++n}`, { ...off, value: 10 + n }));
    api.wait.mockImplementation(never);
    let renders = 0;
    function Probe() {
      useScaleLive();
      renders += 1;
      return null;
    }
    render(<Probe />);
    await flush();
    expect(api.status).toHaveBeenCalledTimes(1);
    const afterFirst = renders;

    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS - 1); });
    expect(api.status).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(OFF_RECHECK_MS + 1); });
    await flush();
    expect(api.status).toHaveBeenCalledTimes(3);
    expect(api.wait).not.toHaveBeenCalled();
    expect(renders).toBe(afterFirst);
  });
});
