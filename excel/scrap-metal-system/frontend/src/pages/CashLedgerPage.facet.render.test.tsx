// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CashLedgerPage from './CashLedgerPage';
import { cashApi } from '../api/cashManagement';
import { slipApi } from '../api/slips';
import type { CashLedgerEntry } from '../types';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 統計区 → 表への連動絞込みの、ページ全体を通した配線試験。
 *
 * <p>{@code LedgerStatsPanel.render.test.tsx} は「facet コールバックが正しい引数で
 * 呼ばれるか」だけを固定している。ここで固定したいのはその1段先 —
 * <b>実際に表の行数が減るか</b>。facet の state はこのページ（{@link CashLedgerPage}）が
 * 持ち、統計区（発火元）と表（{@link LedgerTab}、適用先）の両方へ配る形なので、
 * 配線を間違えると「押しても表は減らない」が起こり得る。純関数のテストでは
 * この配線ミスは検出できない。</p>
 */

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getLedgerEntries: vi.fn(),
    getDailySummary: vi.fn(),
    getDeposits: vi.fn(),
    getLedgerDailyTotals: vi.fn(),
    getLedgerProductSummary: vi.fn(),
    getLedgerQuantitySummary: vi.fn(() => Promise.resolve({ data: { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 }, unitAverages: [], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } } })),
    getLedgerMisfiled: vi.fn(),
    // pending は 2026-09-01 から専用端点（マウント時に常時取得するので resolve する既定が要る）
    getLedgerPending: vi.fn(() => Promise.resolve({ data: [] })),
    getUnconfirmedSalesPartnerPurchases: vi.fn(),
  },
}));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn(() => Promise.resolve({ data: { dueToday: 0, overdue: 0 } })) } }));
vi.mock('../api/slips', () => ({
  slipApi: { searchPaged: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const getLedgerEntries = vi.mocked(cashApi.getLedgerEntries);
const getDailySummary = vi.mocked(cashApi.getDailySummary);
const getDeposits = vi.mocked(cashApi.getDeposits);
const getLedgerDailyTotals = vi.mocked(cashApi.getLedgerDailyTotals);
const getLedgerProductSummary = vi.mocked(cashApi.getLedgerProductSummary);
const getLedgerMisfiled = vi.mocked(cashApi.getLedgerMisfiled);
const getUnconfirmedSalesPartnerPurchases = vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases);
const searchPaged = vi.mocked(slipApi.searchPaged);

function entry(overrides: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 1,
    entryDate: '2026-03-10',
    slipId: 900,
    slipNo: 90000,
    customerName: '田中',
    plateNo: '1234',
    amount: 10000,
    operatorName: '塚田',
    confirmedAt: '2026-03-10T09:00:00',
    ...overrides,
  } as CashLedgerEntry;
}

const THREE_ROWS = [
  entry({ id: 1, slipId: 901, slipNo: 40001, customerName: '田中', amount: 10000 }),
  entry({ id: 2, slipId: 902, slipNo: 40002, customerName: '田中', amount: 8000 }),
  entry({ id: 3, slipId: 903, slipNo: 40003, customerName: '鈴木', amount: 5000 }),
];

beforeEach(() => {
  // このテストが見ているのは<b>配線</b>（データの流れ）であって文言ではないので、
  // 表示言語を日本語に固定して断言をそのまま残す。既定は中文（大王の指示 2026-09-01）なので、
  // 明示しないと日本語の断言が全部落ちる。
  // ついでにこれは<b>「日本語を選べば三言語化の前とまったく同じ画面が出る」ことの実測</b>にもなっている。
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  // ⚠️ LedgerStatsPanel は「現金は足りているか / 商売はどうか」の開閉を localStorage に
  // 覚える（savePrefs）。消さないと**前のテストで開いた状態が次のテストへ漏れる** —
  // 「商売はどうか」を押すと開くつもりが閉じてしまい、統計区のボタンが消えて
  // getAllByText('田中') が表のセルしか拾わず undefined をクリックして落ちる。
  // 兄弟の LedgerStatsPanel.render.test.tsx は最初からこれをやっている。
  // localStorage 自体を持たない環境があるので本体と同じく try/catch で守る。
  try {
    window.localStorage.clear();
  } catch {
    /* no-op */
  }
  getLedgerEntries.mockResolvedValue({ data: THREE_ROWS } as never);
  getDailySummary.mockResolvedValue({ data: null } as never);
  getDeposits.mockResolvedValue({ data: [] } as never);
  getLedgerDailyTotals.mockResolvedValue({ data: [] } as never);
  getLedgerProductSummary.mockResolvedValue({ data: [] } as never);
  getLedgerMisfiled.mockResolvedValue({ data: [] } as never);
  getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [] } as never);
  searchPaged.mockResolvedValue({ data: { total: 0, page: 0, size: 200, totalPages: 0, list: [] } } as never);
});

afterEach(() => cleanup());

async function renderPage() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/ledger?ym=2026-03']}>
        <CashLedgerPage />
      </MemoryRouter>
    );
  });
}

describe('★配線: 統計区の顧客クリックで表の行数が実際に減る', () => {
  it('初期表示は3行とも見える', async () => {
    await renderPage();
    expect(screen.getByText('40001')).toBeTruthy();
    expect(screen.getByText('40002')).toBeTruthy();
    expect(screen.getByText('40003')).toBeTruthy();
  });

  it('統計区で「田中」を押すと、鈴木の行が消え田中の行だけ残る', async () => {
    await renderPage();
    await act(async () => {
      // 2026-10-09: 統計は摘要条の「統計 ▾」の奥（既定で畳む）。先に開いてから区を開く
      fireEvent.click(screen.getByTestId('ledger-strip-stats'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('商売はどうか'));
    });
    await act(async () => {
      // LedgerShareList の行ラベルは <span>田中</span> — テーブル本体にも同じ文字列が出るが、
      // customerName は摘要セル内の <span className="font-medium"> にあり、統計区のボタン内の
      // 方は button 要素の子。getAllByText で取り、button 側（絞込みトリガー）をクリックする。
      const candidates = screen.getAllByText('田中');
      const button = candidates.map((el) => el.closest('button')).find((b) => b !== null);
      expect(button).toBeTruthy();
      fireEvent.click(button!);
    });

    expect(screen.getByText('40001')).toBeTruthy();
    expect(screen.getByText('40002')).toBeTruthy();
    expect(screen.queryByText('40003')).toBeNull();
    // 絞込みチップが表側に出る
    expect(screen.getByText('顧客: 田中')).toBeTruthy();
  });

  it('絞込みチップの×を押すと元の3行に戻る', async () => {
    await renderPage();
    await act(async () => {
      // 2026-10-09: 統計は摘要条の「統計 ▾」の奥（既定で畳む）。先に開いてから区を開く
      fireEvent.click(screen.getByTestId('ledger-strip-stats'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('商売はどうか'));
    });
    await act(async () => {
      const candidates = screen.getAllByText('田中');
      const button = candidates.map((el) => el.closest('button')).find((b) => b !== null);
      fireEvent.click(button!);
    });
    expect(screen.queryByText('40003')).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByLabelText('絞込みを解除'));
    });
    expect(screen.getByText('40003')).toBeTruthy();
  });
});

describe('登録番号（大王 09-27「法人客户一定要带上登録番号」）', () => {
  it('番号のある行だけ顧客名の後ろに（T+13 桁）が出る・無い行は何も出さない', async () => {
    getLedgerEntries.mockResolvedValue({ data: [
      entry({ id: 1, slipId: 901, slipNo: 40001, customerName: '株式会社クールズ', amount: 10000, invoiceRegistration: 'T1234567890123' }),
      entry({ id: 3, slipId: 903, slipNo: 40003, customerName: '鈴木', amount: 5000 }),
    ] } as never);
    await renderPage();
    const marks = screen.getAllByTestId('ledger-registration');
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe('（T1234567890123）');
    expect(marks[0].closest('tr')?.textContent).toContain('株式会社クールズ');
  });
});

