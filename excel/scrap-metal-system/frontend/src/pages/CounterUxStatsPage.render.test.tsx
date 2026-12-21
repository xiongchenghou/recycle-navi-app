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

  it('🔴 大王 12-21: 明細の時間を分け、係員の送り直しを離脱に入れず、数え方を変えた日を書く。旧い後端では出さない', async () => {
    const ph = { sessions: 34, toOkMedianMs: 31_000, toOkP90Ms: 60_000, readMedianMs: 3_000, readP90Ms: 9_000, waitMedianMs: 34_000, waitP90Ms: 90_000, waitSamples: 34 };
    vi.mocked(counterUxStatsApi.stats).mockResolvedValue({ data: { ...full,
      pages: [
        { ...full.pages[0], timeouts: 1, cancels: 9, resends: 7, notMe: 1 },
        { page: 'p17', enters: 36, sessions: 36, medianMs: 38_000, p90Ms: 95_000, dwellSamples: 36, timeouts: 0, cancels: 0, resends: 0, notMe: 0 },
        { page: 'p15_company', enters: 25, sessions: 25, medianMs: 6_000, p90Ms: 9_000, dwellSamples: 25, timeouts: 0, cancels: 0, resends: 0, notMe: 0 },
      ],
      total: { ...full.total!, customerDropped: 1, resent: 2 },
      phases: [{ visit: 'ALL', ...ph }, { visit: 'FIRST', ...ph, sessions: 6, toOkMedianMs: 95_000 }, { visit: 'RETURN', ...ph, sessions: 28 }],
    } } as never);
    const { container } = renderPage();
    const phases = await screen.findByTestId('ux-phases');
    expect(phases.textContent).toContain('初めて 6 件サンプル少');
    expect(phases.textContent).toContain('来たことがある 28 件');
    expect(phases.textContent).toContain('受付開始から確認まで95 / 60 秒31 / 60 秒');
    expect(screen.getByTitle('P17 明細の確認 34 件').textContent).toContain('3 / 9 秒');
    expect(screen.getByTitle('P17 確認後の待ち 34 件').textContent).toContain('34 / 90 秒');
    expect(screen.getByTitle('P15 会社名の確認 25 件')).toBeTruthy();
    expect(container.textContent).not.toContain('p15_company');
    const drop = container.querySelector('[aria-labelledby="ux-h2"]')!;
    expect(drop.textContent).toContain('P09内容の確認5.0%');   // (1+1)/40。係員の 8 件は入れない
    expect(drop.textContent).toContain('係員の送り直し7 件');
    expect(drop.textContent).toContain('係員の取消1 件');
    expect(screen.getByText('別に 係員の送り直し 2・取消 0')).toBeTruthy();
    expect(screen.getByTestId('ux-method-note').textContent).toContain('2026/12/22 に数え方を変えました');
    cleanup();
    vi.mocked(counterUxStatsApi.stats).mockResolvedValue({ data: full } as never);
    renderPage();
    await screen.findByText('ページ別の滞在時間');
    expect(screen.queryByTestId('ux-phases')).toBeNull();
    expect(screen.queryByTestId('ux-method-note')).toBeNull();
    expect(screen.getAllByText('係員が取消').length).toBeGreaterThan(0);
  });

  it('読み込みに失敗したら理由を出す（画面は落とさない）', async () => {
    vi.mocked(counterUxStatsApi.stats).mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
