// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * 生中継の聞き直しの輪（2026-10-18 提速 #927・A の変異で守り手が居なかった 3 つ）:
 *  ① 長ポーリングが 404（後端が旧い版・前端だけ先に出た）なら従来の 1 秒ごとへ戻る —— 戻らないと最初の絵で止まる
 *  ② 失敗したら置いてから聞き直す —— 置かないと熱い繰り返しになる
 *  ③ 長ポーリングがすぐ空で返ったら置いてから聞く —— 同上
 * 熱い繰り返しは await だけで回り続けて時計を飢えさせるので、呼ばれた回数が上限を超えたら返さない約束へ切り替え、
 * 輪を止めてから数える（そうしないと変異の側では試験ごと固まって「赤」の理由が読めない）。
 */
vi.mock('rrweb', () => ({
  Replayer: class { on() {} startLive() {} addEvent() {} destroy() {} },
}));
vi.mock('rrweb/dist/style.css', () => ({}));
vi.mock('../api/counterScreen', () => ({
  fetchScreenStatus: async () => ({ state: 'RECORDING', percent: 1 }),
  fetchScreenDevices: async () => [{ deviceId: 'dev-1', deviceName: '合成', pageId: 'p1', lastReceivedAt: '2026-10-17T10:00:00.000' }],
  fetchScreenLive: vi.fn(),
  fetchScreenLiveNext: vi.fn(),
  fetchScreenRecording: vi.fn(), fetchScreenRecordings: vi.fn(),
}));
vi.mock('../utils/counterScreenCodec', () => ({ decodeScreenEvents: async () => [] }));
vi.mock('../utils/pcTrace/usageTrace', () => ({ traceUsage: vi.fn(), flushUsageNow: vi.fn() }));
import CounterScreenPage from './CounterScreenPage';
import * as api from '../api/counterScreen';
import { flushUsageNow, traceUsage } from '../utils/pcTrace/usageTrace';

const FIRST = { lastReceivedAt: '2026-10-17T10:00:00.000', chunks: [
  { id: 1, pageId: 'p1', hasFullSnapshot: true, firstTs: 1, lastTs: 2, encoding: 'identity', payload: '[]' },
] };
const EMPTY = { lastReceivedAt: null, chunks: [] };
const CAP = 20;
const never = () => new Promise<never>(() => {});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => { cleanup(); vi.mocked(api.fetchScreenLive).mockReset(); vi.mocked(api.fetchScreenLiveNext).mockReset(); vi.mocked(traceUsage).mockReset(); vi.mocked(flushUsageNow).mockReset(); });

/** 上限までは impl を返し、超えたら返さない（熱い繰り返しを止めて数えられるようにする） */
function capped<T>(impl: () => Promise<T>) {
  let n = 0;
  return () => (++n > CAP ? never() : impl());
}

describe('CounterScreenPage 生中継の聞き直し', () => {
  it('長ポーリングが 404 なら従来の聞き方（/live）へ戻り、二度と長ポーリングを叩かない', async () => {
    const live = vi.mocked(api.fetchScreenLive);
    const next = vi.mocked(api.fetchScreenLiveNext);
    live.mockResolvedValueOnce(FIRST as never).mockResolvedValue(EMPTY as never);
    next.mockRejectedValue({ response: { status: 404 } });
    render(<MemoryRouter><CounterScreenPage /></MemoryRouter>);
    await waitFor(() => expect(live.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 4000 });
    expect(live.mock.calls[1]).toEqual(['dev-1', 1]); // 続きから
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('長ポーリングが失敗したら置いてから聞き直す（熱い繰り返しにしない）', async () => {
    vi.mocked(api.fetchScreenLive).mockResolvedValue(FIRST as never);
    const next = vi.mocked(api.fetchScreenLiveNext);
    next.mockImplementation(capped(() => Promise.reject({ response: { status: 500 } })));
    render(<MemoryRouter><CounterScreenPage /></MemoryRouter>);
    await waitFor(() => expect(next).toHaveBeenCalled(), { timeout: 3000 });
    await wait(400);
    expect(next.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('長ポーリングがすぐ空で返ったら置いてから聞く（熱い繰り返しにしない）', async () => {
    vi.mocked(api.fetchScreenLive).mockResolvedValue(FIRST as never);
    const next = vi.mocked(api.fetchScreenLiveNext);
    next.mockImplementation(capped(() => Promise.resolve(EMPTY as never)));
    render(<MemoryRouter><CounterScreenPage /></MemoryRouter>);
    await waitFor(() => expect(next).toHaveBeenCalled(), { timeout: 3000 });
    await wait(400);
    expect(next.mock.calls.length).toBeLessThanOrEqual(2);
  });

  /*
   * PC に映るまでの遅れの記録（大王 2026-11-20「先在PC端记延迟」）: 続きから届いた束だけを数え、
   * 最初の一括（古い追い付き）は数えない。頁を離れるときに残りの 1 分ぶんを送る。
   */
  it('続きから届いた束の遅れを数え、最初の一括は数えない（離れるときに送る）', async () => {
    vi.mocked(api.fetchScreenLive).mockResolvedValue(FIRST as never);
    const next = vi.mocked(api.fetchScreenLiveNext);
    let sent = false;
    next.mockImplementation(() => {
      if (sent) return never();
      sent = true;
      return Promise.resolve({ lastReceivedAt: null, chunks: [
        { id: 2, pageId: 'p1', hasFullSnapshot: false, firstTs: Date.now() - 300, lastTs: Date.now() - 150, encoding: 'identity', payload: '[]' },
      ] } as never);
    });
    const { unmount } = render(<MemoryRouter><CounterScreenPage /></MemoryRouter>);
    await waitFor(() => expect(next).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(traceUsage).not.toHaveBeenCalled(); // 1 分経つまでは送らない
    unmount();
    expect(traceUsage).toHaveBeenCalledTimes(1);
    const [name, meta, where, key] = vi.mocked(traceUsage).mock.calls[0];
    expect([name, where, key]).toEqual(['SCREEN_LIVE_LAG', false, 'page:counter-screen']);
    expect(meta).toMatchObject({ n: 1, errors: 0, resets: 0, legacy: false, bufferMs: 600 });
    expect((meta as { min: number }).min).toBeGreaterThanOrEqual(150);
    expect((meta as { min: number }).min).toBeLessThan(2000);
  });

  it('窓を閉じる・再読込（pagehide）でも残りを畳んで keepalive で送る（後始末が走らない場合・Codex P2 #1788）', async () => {
    vi.mocked(api.fetchScreenLive).mockResolvedValue(FIRST as never);
    const next = vi.mocked(api.fetchScreenLiveNext);
    let sent = false;
    next.mockImplementation(() => {
      if (sent) return never();
      sent = true;
      return Promise.resolve({ lastReceivedAt: null, chunks: [
        { id: 2, pageId: 'p1', hasFullSnapshot: false, firstTs: Date.now() - 300, lastTs: Date.now() - 150, encoding: 'identity', payload: '[]' },
      ] } as never);
    });
    render(<MemoryRouter><CounterScreenPage /></MemoryRouter>);
    await waitFor(() => expect(next).toHaveBeenCalledTimes(2), { timeout: 3000 });
    window.dispatchEvent(new Event('pagehide'));
    expect(traceUsage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(traceUsage).mock.calls[0][0]).toBe('SCREEN_LIVE_LAG');
    expect(flushUsageNow).toHaveBeenCalledTimes(1);
    expect(vi.mocked(traceUsage).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(flushUsageNow).mock.invocationCallOrder[0]);
  });
});
