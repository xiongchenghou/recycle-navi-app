// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CounterUxStatsPage from './CounterUxStatsPage';
import { counterUxStatsApi } from '../api/counterUxStats';
import type { UxStats } from '../utils/counterUxStats';

vi.mock('../api/counterUxStats', () => ({
  counterUxStatsApi: { stats: vi.fn(), versions: vi.fn() },
}));

const empty: UxStats = {
  from: '2026-10-05', to: '2026-10-18', includeTest: false, pages: [], controls: [], daily: [], weekly: [],
  total: { sessions: 0, completed: 0, dropped: 0 },
};

const full: UxStats = {
  ...empty,
  pages: [
    { page: 'p09', enters: 40, sessions: 40, medianMs: 13_000, p90Ms: 36_000, dwellSamples: 40, timeouts: 2, cancels: 0 },
    { page: 'p16', enters: 38, sessions: 38, medianMs: 11_000, p90Ms: 29_000, dwellSamples: 38, timeouts: 0, cancels: 1 },
  ],
  controls: [{ page: 'p09', control: 'phone', taps: 0, backs: 0, calls: 0, edits: 12, blocks: 55 }],
  daily: [{ bucket: '2026-10-17', sessions: 40, completed: 37, dropped: 3, medianTotalMs: 49_000 }],
  weekly: [{ bucket: '2026-10-12', sessions: 40, completed: 37, dropped: 3, medianTotalMs: 49_000 }],
  total: { sessions: 40, completed: 37, dropped: 3, medianTotalMs: 49_000 },
};

const renderPage = () => render(<MemoryRouter><CounterUxStatsPage /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(counterUxStatsApi.versions).mockResolvedValue({ data: [] } as never);
});
afterEach(() => cleanup());

describe('OCR 利用統計の看板', () => {
  it('記録が無ければ「まだ記録がありません」・要約は —', async () => {
    vi.mocked(counterUxStatsApi.stats).mockResolvedValue({ data: empty } as never);
    renderPage();
    expect(await screen.findByTestId('ux-stats-empty')).toBeTruthy();
    expect(screen.getByText('まだ記録がありません')).toBeTruthy();
    expect(screen.queryByText('ページ別の滞在時間')).toBeNull();
  });

  it('記録があれば 5 区画・止められた 50 以上は赤・テスト受付を含むで取り直す', async () => {
    vi.mocked(counterUxStatsApi.stats).mockResolvedValue({ data: full } as never);
    renderPage();
    expect(await screen.findByText('ページ別の滞在時間')).toBeTruthy();
    for (const h of ['ページ別の離脱', 'ボタン・入力欄ランキング', '推移', '更新の前後比較']) {
      expect(screen.getByText(h)).toBeTruthy();
    }
    expect(screen.getByText('55').className).toMatch(/text-red-600/);
    expect(screen.getByText('37')).toBeTruthy();   // 完了した受付
    const calls = vi.mocked(counterUxStatsApi.stats).mock.calls.length;
    fireEvent.click(screen.getByLabelText('テスト受付を含む'));
    await waitFor(() => expect(vi.mocked(counterUxStatsApi.stats).mock.calls.length).toBeGreaterThan(calls));
    expect(vi.mocked(counterUxStatsApi.stats).mock.calls.at(-1)?.[2]).toBe(true);
  });

  it('D1: 6「なぜやり直したか」は来源ごとの行と、わかった割合を出す。旧い後端（restarts 無し）は「ありません」', async () => {
    vi.mocked(counterUxStatsApi.stats).mockResolvedValue({ data: { ...full, restarts: [
      { source: 'PC_CANCEL_STRIP', step: 'PROFILE', sessions: 9 },
      { source: 'UNKNOWN', step: 'PROFILE', sessions: 1 },
    ] } } as never);
    renderPage();
    const sec = await screen.findByTestId('ux-restart');
    expect(sec.textContent).toContain('PC 受付帯の「キャンセル」');
    expect(sec.textContent).toContain('10 件中、止めた所がわかったのは 90%');
    cleanup();
    vi.mocked(counterUxStatsApi.stats).mockResolvedValue({ data: full } as never);
    renderPage();
    expect((await screen.findByTestId('ux-restart')).textContent).toContain('この期間にやり直した受付はありません');
  });

  it('読み込みに失敗したら理由を出す（画面は落とさない）', async () => {
    vi.mocked(counterUxStatsApi.stats).mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
