// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * 🔴 生中継の起点は「最後の束の時刻＋その後の無音」（#894 liveBaseline）。純関数は counterScreenLive.test が守るが、
 * 頁が実際にそれを使っているかは誰も見ていなかった（A #894 P3）。呼び出しを `lastTs - LIVE_BUFFER_MS` へ戻すと、
 * 観始めた時に 20 秒黙っていた端末は 20 秒遅れたまま映る（2026-10-17 明細が 15〜20 秒遅れた件）。
 */
const rr = vi.hoisted(() => ({ startLive: vi.fn() }));
vi.mock('rrweb', () => ({
  Replayer: class {
    on() {}
    startLive(base: number) { rr.startLive(base); }
    addEvent() {}
    destroy() {}
  },
}));
vi.mock('rrweb/dist/style.css', () => ({}));
const NOW = Date.parse('2026-10-17T10:00:20+09:00');
const LAST_TS = Date.parse('2026-10-17T09:59:59+09:00');
vi.mock('../api/counterScreen', () => ({
  fetchScreenStatus: async () => ({ state: 'RECORDING', percent: 1 }),
  fetchScreenDevices: async () => [{ deviceId: 'dev-1', deviceName: '合成', pageId: 'p1', lastReceivedAt: '2026-10-17T10:00:00.000' }],
  // 最後の束は 20 秒前に届いた（端末はその後ずっと黙っている＝待機画面）
  fetchScreenLive: async () => ({ lastReceivedAt: '2026-10-17T10:00:00.000', chunks: [
    { id: 1, pageId: 'p1', hasFullSnapshot: true, firstTs: LAST_TS - 1000, lastTs: LAST_TS, encoding: 'identity', payload: '[]' },
  ] }),
  // 2 回目以降は長ポーリング。1 回目は 404（後端がまだ旧い版）で従来の聞き方へ戻ることを見る
  fetchScreenLiveNext: vi.fn(),
  fetchScreenRecording: vi.fn(), fetchScreenRecordings: vi.fn(),
}));
vi.mock('../utils/counterScreenCodec', () => ({ decodeScreenEvents: async () => [] }));
import CounterScreenPage from './CounterScreenPage';
import * as api from '../api/counterScreen';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('CounterScreenPage 生中継の起点', () => {
  it('🔴 起点は最後の束の時刻に「届いてからの無音」を足し、緩衝 0.6 秒だけ引く（2026-10-18 提速で 1.5→0.6）（無音を遅れとして抱え込まない）', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    render(<MemoryRouter><CounterScreenPage /></MemoryRouter>);
    await waitFor(() => expect(rr.startLive).toHaveBeenCalledTimes(1));
    expect(rr.startLive).toHaveBeenCalledWith(LAST_TS + 20_000 - 600);
  });

  it('提速: 最初の絵の後は長ポーリングで続きを待つ（afterId は最後の束）', async () => {
    const next = vi.mocked(api.fetchScreenLiveNext);
    next.mockReset();
    next.mockImplementation(() => new Promise(() => {})); // 端末が黙っている間は返らない
    render(<MemoryRouter><CounterScreenPage /></MemoryRouter>);
    await waitFor(() => expect(next).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(next).toHaveBeenCalledWith('dev-1', 1);
  });
});
