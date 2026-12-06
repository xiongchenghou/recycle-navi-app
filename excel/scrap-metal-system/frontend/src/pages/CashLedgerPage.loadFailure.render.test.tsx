// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CashLedgerPage from './CashLedgerPage';
import { cashApi } from '../api/cashManagement';
import { payLaterApi } from '../api/payLater';
import { slipApi } from '../api/slips';
import type { CashLedgerEntry, DailyCashSummary } from '../types';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 読込み失敗のとき、前の期間の行を残さない（2026-10-25 大王の実報）。
 *
 * <p>日（10/25）を見ている状態で「月」を押し、月の読込みが落ちた（後端の OOM）。
 * 見出しは「出納帳 10/1〜10/31」に変わったのに、表には 10/25 の行が残り、
 * 月の帳簿に見えた。失敗したら空にして通知で言う。</p>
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
vi.mock('../api/slips', () => ({
  slipApi: { searchPaged: vi.fn() },
}));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const getLedgerEntries = vi.mocked(cashApi.getLedgerEntries);
const getDailySummary = vi.mocked(cashApi.getDailySummary);
const getDeposits = vi.mocked(cashApi.getDeposits);
const getLedgerDailyTotals = vi.mocked(cashApi.getLedgerDailyTotals);
const getLedgerProductSummary = vi.mocked(cashApi.getLedgerProductSummary);
const getLedgerMisfiled = vi.mocked(cashApi.getLedgerMisfiled);
const getUnconfirmedSalesPartnerPurchases = vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases);
const searchPaged = vi.mocked(slipApi.searchPaged);

const DAY_ROW = {
  id: 1, entryDate: '2026-10-25', slipId: 901, slipNo: 101973, customerName: '鈴木',
  plateNo: '111', amount: 18600, operatorName: '四本松', confirmedAt: '2026-10-25T13:09:00',
} as CashLedgerEntry;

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
  getLedgerEntries.mockResolvedValue({ data: [DAY_ROW] } as never);
  vi.mocked(payLaterApi.summary).mockResolvedValue({ data: { dueToday: 0, overdue: 0 } } as never);
  getDailySummary.mockResolvedValue({ data: null } as never);
  getDeposits.mockResolvedValue({ data: [] } as never);
  getLedgerDailyTotals.mockResolvedValue({ data: [] } as never);
  getLedgerProductSummary.mockResolvedValue({ data: [] } as never);
  getLedgerMisfiled.mockResolvedValue({ data: [] } as never);
  getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [] } as never);
  searchPaged.mockResolvedValue({ data: { total: 0, page: 0, size: 200, totalPages: 0, list: [] } } as never);
});

afterEach(() => cleanup());

describe('★読込み失敗: 前の期間の行を残さない', () => {
  it('日で行が見えている → 「月」の読込みが失敗 → 日の行は消え、表の位置に赤＋再読み込み（裁定 120）', async () => {
    await act(async () => {
      render(
        <MemoryRouter initialEntries={['/ledger?date=2026-10-25']}>
          <CashLedgerPage />
        </MemoryRouter>
      );
    });
    expect(screen.getByText('101973')).toBeTruthy();

    getLedgerEntries.mockRejectedValue(new Error('500'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '月' }));
    });

    expect(screen.queryByText('101973')).toBeNull();
    expect(screen.getByTestId('ledger-book-error').textContent).toContain('帳簿を読み込めませんでした');

    // 再読み込みで取り直せる（同じ月のまま）
    getLedgerEntries.mockResolvedValue({ data: [{ ...DAY_ROW, id: 3, slipId: 903, slipNo: 100002, entryDate: '2026-10-02' }] } as never);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    });
    expect(screen.queryByTestId('ledger-book-error')).toBeNull();
    expect(screen.getByText('100002')).toBeTruthy();
  });

  it('月（遅い）→ 日（成功）→ 月が後から失敗: 今の日の行を空にしない', async () => {
    // 帳簿が一度出た後は、読込み中でも切替が押せる（骨架は summary が無いときだけ）
    getDailySummary.mockResolvedValue({ data: {
      date: '2026-10-25', totalDeposits: 0, totalSlipPayments: 18_600, totalCashSlipPayments: 18_600,
      totalCashPayablePayments: 0, totalExpenses: 0, ledgerCount: 1, expectedRemaining: -18_600, cashCount: null,
    } as DailyCashSummary } as never);
    await act(async () => {
      render(
        <MemoryRouter initialEntries={['/ledger?date=2026-10-25']}>
          <CashLedgerPage />
        </MemoryRouter>
      );
    });
    let rejectMonth: (e: unknown) => void = () => undefined;
    getLedgerEntries.mockImplementationOnce(() => new Promise((_, rej) => { rejectMonth = rej; }) as never);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '月' }));
    });
    getLedgerEntries.mockResolvedValue({ data: [DAY_ROW] } as never);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '日' }));
    });
    expect(screen.getByText('101973')).toBeTruthy();
    await act(async () => {
      rejectMonth(new Error('500'));
    });
    expect(screen.getByText('101973')).toBeTruthy();
    expect(screen.queryByTestId('ledger-book-error')).toBeNull();
  });
});

const DAY_SUMMARY = {
  date: '2026-10-25', totalDeposits: 0, totalSlipPayments: 18_600, totalCashSlipPayments: 18_600,
  totalCashPayablePayments: 0, totalExpenses: 0, ledgerCount: 1, expectedRemaining: -18_600, cashCount: null,
} as DailyCashSummary;

async function renderDay() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/ledger?date=2026-10-25']}>
        <CashLedgerPage />
      </MemoryRouter>
    );
  });
}

describe('★読込みの順序: 最後に出した要求だけを反映する（A 変異の穴埋め）', () => {
  it('SEQ-OK: 月（遅い）→ 日（成功）→ 月が後から成功しても、月の行で日を上書きしない', async () => {
    getDailySummary.mockResolvedValue({ data: DAY_SUMMARY } as never);
    await renderDay();
    let resolveMonth: (v: unknown) => void = () => undefined;
    getLedgerEntries.mockImplementationOnce(() => new Promise((r) => { resolveMonth = r; }) as never);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '月' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '日' }));
    });
    expect(screen.getByText('101973')).toBeTruthy();
    await act(async () => {
      resolveMonth({ data: [{ ...DAY_ROW, id: 2, slipId: 902, slipNo: 100001, entryDate: '2026-10-01' }] });
    });
    expect(screen.getByText('101973')).toBeTruthy();
    expect(screen.queryByText('100001')).toBeNull();
  });

  it('FE-NOSUMMARY: 失敗したら前の期間の合計も消す', async () => {
    getDailySummary.mockResolvedValue({ data: DAY_SUMMARY } as never);
    await renderDay();
    expect(screen.queryAllByText(/18,600/).length).toBeGreaterThan(0);
    getLedgerEntries.mockRejectedValue(new Error('500'));
    getDailySummary.mockRejectedValue(new Error('500'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '月' }));
    });
    expect(screen.queryAllByText(/18,600/)).toHaveLength(0);
  });
});
