// @vitest-environment jsdom
/**
 * 出納帳の期間切替（大王 2026-10-29「点月后月总额没反应，也很费时间」・10-30 問答卡「外观不变＋等齐再画」）:
 *  ① 「月」を押して読込み中の間、前の日の行・合計を月の見出しの下に残さない（骨架・日付ナビは残す）
 *  ② 1 回の取引の束（/cash/ledger-bundles）は期間 1 つにつき 1 回だけ取る（以前は替えた瞬間＋帳簿が届いた瞬間の 2 回）
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cashApi } from '../api/cashManagement';
import type { CashLedgerEntry, DailyCashSummary } from '../types';
import CashLedgerPage from './CashLedgerPage';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getLedgerEntries: vi.fn(),
    getDailySummary: vi.fn(),
    getLedgerBundles: vi.fn(),
    getLedgerMisfiled: vi.fn(() => Promise.resolve({ data: [] })),
    getLedgerPending: vi.fn(() => Promise.resolve({ data: [] })),
    getUnconfirmedSalesPartnerPurchases: vi.fn(() => Promise.resolve({ data: [] })),
  },
}));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn(() => Promise.resolve({ data: null })) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const dayEntry: CashLedgerEntry = {
  id: 7, entryDate: '2026-10-09', slipId: 91, slipNo: 41001, customerName: '田中商店', plateNo: '1234',
  amount: 12_000, operatorName: '熊田', confirmedAt: '2026-10-09T10:15:00+09:00', paymentMethod: 'CASH',
};
const monthEntry: CashLedgerEntry = { ...dayEntry, id: 8, slipId: 92, slipNo: 41002, customerName: '山田金属' };
const summary = (date: string): DailyCashSummary => ({
  date, totalDeposits: 0, totalSlipPayments: 12_000, totalCashSlipPayments: 12_000,
  totalCashPayablePayments: 0, totalExpenses: 0, ledgerCount: 1, expectedRemaining: -12_000, cashCount: null,
} as DailyCashSummary);

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({ data: [dayEntry] } as never);
  vi.mocked(cashApi.getDailySummary).mockResolvedValue({ data: summary('2026-10-09') } as never);
  vi.mocked(cashApi.getLedgerBundles).mockResolvedValue({ data: [] } as never);
});
afterEach(() => cleanup());

async function openDay() {
  await act(async () => {
    render(<MemoryRouter initialEntries={['/ledger?date=2026-10-09']}><CashLedgerPage /></MemoryRouter>);
  });
}

describe('期間切替: 等齐再画・束は 1 回', () => {
  it('開いたときの束は 1 回', async () => {
    await openDay();
    expect(screen.getByText('田中商店')).toBeTruthy();
    expect(cashApi.getLedgerBundles).toHaveBeenCalledTimes(1);
  });

  it('「月」を押して届くまでは前の日の行を出さず、日付ナビは残す。届いたら 1 回で描き、束は月の分を 1 回だけ取る', async () => {
    await openDay();
    vi.mocked(cashApi.getLedgerBundles).mockClear();
    let resolveLedger: (v: unknown) => void = () => undefined;
    vi.mocked(cashApi.getLedgerEntries).mockReturnValue(new Promise((r) => { resolveLedger = r; }) as never);
    vi.mocked(cashApi.getDailySummary).mockResolvedValue({ data: summary('2026-10-01') } as never);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '月' }));
    });
    expect(screen.queryByText('田中商店')).toBeNull();
    expect(screen.getByRole('button', { name: '日' })).toBeTruthy();

    await act(async () => {
      resolveLedger({ data: [monthEntry] });
    });
    expect(screen.getByText('山田金属')).toBeTruthy();
    expect(cashApi.getLedgerBundles).toHaveBeenCalledTimes(1);
    expect(cashApi.getLedgerBundles).toHaveBeenCalledWith('2026-10-01', '2026-10-31');
  });
});
