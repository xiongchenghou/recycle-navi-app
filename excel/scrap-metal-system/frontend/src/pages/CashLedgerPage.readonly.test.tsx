// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cashApi } from '../api/cashManagement';
import { slipApi } from '../api/slips';
import type { CashLedgerEntry, DailyCashSummary } from '../types';
import CashLedgerPage from './CashLedgerPage';
import { useLayoutStore } from '../stores/useLayoutStore';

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

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const ledgerEntry: CashLedgerEntry = {
  id: 7,
  entryDate: '2026-08-18',
  slipId: 91,
  slipNo: 41001,
  customerName: '田中商店',
  plateNo: '品川 1234',
  amount: 12_000,
  operatorName: '熊田',
  confirmedAt: '2026-08-18T10:15:00+09:00',
  paymentMethod: 'CASH',
};

const summary: DailyCashSummary = {
  date: '2026-08-18',
  totalDeposits: 0,
  totalSlipPayments: 12_000,
  totalCashSlipPayments: 12_000,
  totalCashPayablePayments: 0,
  totalExpenses: 0,
  ledgerCount: 1,
  expectedRemaining: -12_000,
  cashCount: null,
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

async function renderPage() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/ledger?date=2026-08-18']}>
        <LocationProbe />
        <Routes>
          <Route path="/ledger" element={<CashLedgerPage />} />
          <Route path="/history" element={<div>取引履歴</div>} />
        </Routes>
      </MemoryRouter>
    );
  });
}

beforeEach(() => {
  // 文言は i18n 経由になった。断言は日本語のまま守る（既定は zh-CN なので固定する — 既定作法）
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({ data: [ledgerEntry] } as never);
  vi.mocked(cashApi.getDailySummary).mockResolvedValue({ data: summary } as never);
  vi.mocked(cashApi.getDeposits).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerDailyTotals).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerProductSummary).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerMisfiled).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases).mockResolvedValue({ data: [] } as never);
  vi.mocked(slipApi.searchPaged).mockResolvedValue({
    data: { total: 0, page: 0, size: 200, totalPages: 0, list: [] },
  } as never);
});

afterEach(() => cleanup());

describe('/ledger is a read-only accounting surface', () => {
  it('keeps the balance formula and ledger row but exposes no legacy cash-operation CTA', async () => {
    await renderPage();

    // 式の帯は摘要条の算式チップの奥（既定で畳む）。数字が消えていないことを、開いて確かめる
    fireEvent.click(screen.getByTestId('ledger-strip-formula'));
    expect(screen.getByText('繰 越')).toBeTruthy();
    // 2026-11-02 裁定 178: 芯片は答え（あるはず／現金の動き）だけ、式の項目は開いた浮層の中だけに出る
    expect(screen.getAllByText('現金伝票')).toHaveLength(1);
    expect(screen.getByText('41001')).toBeTruthy();
    expect(screen.getByPlaceholderText('伝票No・お名前・車番・品目')).toBeTruthy();
    // CSV は「書き出し ▾」の中（明細 CSV）
    fireEvent.click(screen.getByTestId('ledger-export-button'));
    expect(screen.getByTestId('ledger-export-detail')).toBeTruthy();

    expect(screen.queryByTitle('＋補充')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /補充/ })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: /点鈔/ })).toHaveLength(0);
  });

  it('row click expands the action bar (ruling 9); 伝票を見る opens read-only transaction history', async () => {
    // 三言語化（2026-09-01）で「伝票を見る」は i18n から来る。既定ロケールは中文
    // （DEFAULT_LOCALE='zh-CN'）なので、明示しないと日本語の断言が落ちる
    // （手本: components/ConfirmDialog.render.test.tsx）。
    useLayoutStore.setState({ locale: 'ja-JP' });
    await renderPage();

    // Task 4（設計 §5-A・裁定9）以降、行クリックはもう直接 /history へ飛ばない —
    // その場で操作バー（外す/伝票ごと作廃/伝票を見る）を展開するだけ。
    fireEvent.click(screen.getByText('41001'));
    expect(screen.getByTestId('location').textContent).toBe('/ledger?date=2026-08-18');

    // バー内の「伝票を見る」を押して初めて、読取専用の取引履歴へ下钻する。
    fireEvent.click(screen.getByRole('button', { name: '伝票を見る' }));
    expect(screen.getByTestId('location').textContent).toBe('/history?q=41001');
  });
});
