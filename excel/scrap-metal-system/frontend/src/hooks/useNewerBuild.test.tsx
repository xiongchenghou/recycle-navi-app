// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILD_LOOK_MS, useNewerBuildAsset } from './useNewerBuild';

/**
 * 入口の名前の見張り（`useNewerBuildAsset`）。「今回の更新内容」はこの名前が変わるたびに取り直し、
 * 中身がどの入口の物かを照らし合わせる（`AppNewBuildNotice`・Codex P2）。
 * 2026-11-19 A の変異 K5（新しい名前ではなく今の名前を返す）がどの試験にも捕まらなかったので足した。
 * 配られた index.html は作り物。真の時間は使わない（偽の時計で刻みを進める）。
 */
const page = (asset: string) => `<!doctype html><html><head><script type="module" crossorigin src="/assets/${asset}"></script></head></html>`;
let served = 'index-RUN.js';
const fetchMock = vi.fn(async () => ({ text: async () => page(served) }));

beforeEach(() => {
  vi.useFakeTimers();
  served = 'index-RUN.js';
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  document.head.innerHTML = '<script type="module" src="/assets/index-RUN.js"></script>';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.head.innerHTML = '';
});

/** 次の刻みまで進め、取りに行った分を片づける */
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(BUILD_LOOK_MS); });

describe('useNewerBuildAsset', () => {
  it('開いた時点では見に行かない・同じ入口のままなら null', async () => {
    const { result } = renderHook(() => useNewerBuildAsset());
    expect(fetchMock).not.toHaveBeenCalled();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current).toBeNull();
  });

  it('🔴 配られた入口の名前をそのまま返す・知らせが出たまま次の便が来たら次の名前へ変わる', async () => {
    const { result } = renderHook(() => useNewerBuildAsset());
    served = 'index-NEW.js';
    await tick();
    expect(result.current).toBe('index-NEW.js');
    served = 'index-NEWER.js';
    await tick();
    // ここが変わらないと、Provider は前の便の中身のまま札を出し続ける
    expect(result.current).toBe('index-NEWER.js');
  });

  it('一度「新しい版が在る」と言ったら、取れない回・元の名前に見えた回でも引っ込めない', async () => {
    const { result } = renderHook(() => useNewerBuildAsset());
    served = 'index-NEW.js';
    await tick();
    fetchMock.mockImplementationOnce(async () => { throw new Error('offline'); });
    await tick();
    expect(result.current).toBe('index-NEW.js');
    served = 'index-RUN.js';
    await tick();
    expect(result.current).toBe('index-NEW.js');
  });

  it('今の入口が判らない画面（開発サーバ等）では見に行かない', async () => {
    document.head.innerHTML = '';
    const { result } = renderHook(() => useNewerBuildAsset());
    served = 'index-NEW.js';
    await tick();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });
});
