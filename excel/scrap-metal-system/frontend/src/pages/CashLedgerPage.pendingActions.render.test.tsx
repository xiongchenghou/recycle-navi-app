// @vitest-environment jsdom
/**
 * 出納帳 /ledger「日をまたいで未記入」の行操作（大王 2026-10-09 D 草稿）。
 * 開いて直す／出納帳へ記入／作廃…／見る。まとめて押せるのは作廃だけ。
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cashApi } from '../api/cashManagement';
import { payLaterApi } from '../api/payLater';
import { slipApi } from '../api/slips';
import * as slipContinuation from '../api/slipContinuation';
import type { CashLedgerEntry, DailyCashSummary } from '../types';
import CashLedgerPage from './CashLedgerPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getLedgerEntries: vi.fn(), getDailySummary: vi.fn(), getDeposits: vi.fn(), getLedgerDailyTotals: vi.fn(),
    getLedgerProductSummary: vi.fn(),
    getLedgerQuantitySummary: vi.fn(() => Promise.resolve({ data: { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 }, unitAverages: [], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } } })),
    getLedgerMisfiled: vi.fn(), getLedgerPending: vi.fn(), getUnconfirmedSalesPartnerPurchases: vi.fn(),
    confirmSlip: vi.fn(),
  },
}));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn() } }));
// 記入の弹窗は伝票の別収費用を読んでから開く（裁定 138〔仮番〕）
vi.mock('../api/offSlipCharges', () => ({ offSlipChargeApi: { forSlip: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { searchPaged: vi.fn(), delete: vi.fn() } }));
vi.mock('../api/slipContinuation', async (orig) => ({ ...(await orig<typeof slipContinuation>()), loadSlipGroupForEdit: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

const entry: CashLedgerEntry = {
  id: 7, entryDate: '2026-10-09', slipId: 91, slipNo: 41001, customerName: '田中商店', plateNo: '品川 1234',
  amount: 12_000, operatorName: '熊田', confirmedAt: '2026-10-09T10:15:00+09:00', paymentMethod: 'CASH',
};
const summary = {
  date: '2026-10-09', totalDeposits: 0, totalSlipPayments: 12_000, totalCashSlipPayments: 12_000,
  totalCashPayablePayments: 0, totalExpenses: 0, ledgerCount: 1, expectedRemaining: -12_000, cashCount: null,
} as DailyCashSummary;
const pending = (o: Record<string, unknown>) => ({
  status: 'PRINTED', slipType: 'PURCHASE', plateNo: '0001', printedAt: '2026-10-07T16:42:00+09:00',
  version: 3, ...o,
});
const P1 = pending({ id: 501, slipNo: 50231, customerName: '山田商会', totalAmount: 38_200, paymentMethod: 'CASH', fromExcel: true, transactionDate: '2026-10-07 00:00:00' });
const P2 = pending({ id: 502, slipNo: 100288, customerName: '鈴木商店', totalAmount: 27_400, paymentMethod: 'MONTHLY', fromExcel: false, transactionDate: '2026-10-08 00:00:00' });

function Probe() {
  const l = useLocation();
  return <output data-testid="loc">{`${l.pathname}${l.search}`}</output>;
}
async function renderPage() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/ledger?date=2026-10-09']}>
        <Probe />
        <Routes>
          <Route path="/ledger" element={<CashLedgerPage />} />
          <Route path="/new-slip" element={<div>開単ページ</div>} />
          <Route path="/history" element={<div>取引履歴ページ</div>} />
        </Routes>
      </MemoryRouter>
    );
  });
  // 展開状態は本機に記憶される（2 回目の描画では既に開いている）
  const chip = screen.getByTestId('ledger-strip-pending');
  if (chip.getAttribute('aria-expanded') !== 'true') fireEvent.click(chip);
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '熊田', role: 'ADMIN' } as never);
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k), clear: () => storage.clear() });
  vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({ data: [entry] } as never);
  vi.mocked(cashApi.getDailySummary).mockResolvedValue({ data: summary } as never);
  vi.mocked(cashApi.getDeposits).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerDailyTotals).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerProductSummary).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerMisfiled).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerPending).mockResolvedValue({ data: [P1, P2] } as never);
  vi.mocked(cashApi.confirmSlip).mockResolvedValue({ data: {} } as never);
  vi.mocked(payLaterApi.summary).mockResolvedValue({ data: { dueToday: 0, overdue: 0 } } as never);
  vi.mocked(slipApi.delete).mockResolvedValue({} as never);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('未記入の行', () => {
  it('支払方法・Excel/Web・取引日が各行に出る（以前は支払方法が捨てられていた）', async () => {
    await renderPage();
    const rows = screen.getAllByTestId('pending-row');
    expect(rows).toHaveLength(2);
    const first = rows.find((r) => r.textContent!.includes('50231'))!;
    expect(first.textContent).toContain('Excel');
    expect(first.textContent).toContain('現金');
    expect(first.textContent).toContain('2026-10-07');
    const second = rows.find((r) => r.textContent!.includes('100288'))!;
    expect(second.textContent).toContain('Web');
    expect(second.textContent).toContain('月結');
  });

  it('🔴 作廃…: 理由を選んで 2 段階で確認 → slipApi.delete が 1 回 → 一覧と出納帳を取り直す', async () => {
    await renderPage();
    const loads = vi.mocked(cashApi.getLedgerPending).mock.calls.length;
    const entriesLoads = vi.mocked(cashApi.getLedgerEntries).mock.calls.length;
    fireEvent.click(screen.getAllByTestId('pending-void')[0]);
    expect(slipApi.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'テストで作った' }));
    fireEvent.click(screen.getByRole('button', { name: '作廃へ進む…' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作廃する（1 枚）' })); });
    expect(slipApi.delete).toHaveBeenCalledTimes(1);
    expect(vi.mocked(slipApi.delete).mock.calls[0][1]).toBe('テストで作った');
    expect(vi.mocked(cashApi.getLedgerPending).mock.calls.length).toBeGreaterThan(loads);
    expect(vi.mocked(cashApi.getLedgerEntries).mock.calls.length).toBeGreaterThan(entriesLoads);
  });

  it('🔴 出納帳へ記入: 先に「取引日の分として入る（今日ではない）」と言い、記入後に取り直す', async () => {
    await renderPage();
    const loads = vi.mocked(cashApi.getLedgerPending).mock.calls.length;
    fireEvent.click(screen.getAllByTestId('pending-record')[0]);
    expect(await screen.findByTestId('ledger-date-note')).toBeTruthy(); // 別収費用を読んでから開く
    expect(screen.getByTestId('ledger-date-note').textContent).toContain('2026-10-07');
    expect(screen.getByTestId('ledger-date-note').textContent).toContain('今日ではありません');
    expect(cashApi.confirmSlip).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '出納帳へ記入' })); });
    expect(cashApi.confirmSlip).toHaveBeenCalledWith(501);
    expect(vi.mocked(cashApi.getLedgerPending).mock.calls.length).toBeGreaterThan(loads);
  });

  it('月結・振込の記入では買掛金も立つことを先に言う', async () => {
    await renderPage();
    fireEvent.click(screen.getAllByTestId('pending-record')[1]); // 100288 = 月結
    expect((await screen.findByTestId('ledger-date-note')).textContent).toContain('買掛金');
  });

  it('🔴 まとめて押せるのは作廃だけ。記入のまとめ押しは無い', async () => {
    await renderPage();
    fireEvent.click(screen.getByLabelText('すべて選ぶ'));
    const bar = screen.getByTestId('pending-bulkbar');
    expect(bar.textContent).toContain('まとめて作廃…（2 枚）');
    expect(within(bar).queryAllByRole('button', { name: /記入/ })).toHaveLength(0); // 説明文は「しません」と言うだけ
    fireEvent.click(screen.getByTestId('pending-void-selected'));
    expect(screen.getByRole('button', { name: '作廃へ進む…' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'テストで作った' }));
    fireEvent.click(screen.getByRole('button', { name: '作廃へ進む…' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作廃する（2 枚）' })); });
    expect(slipApi.delete).toHaveBeenCalledTimes(2);
  });

  it('見る → 取引履歴（読み取り専用）／開いて直す → 開単タブで開いて /new-slip（元の画面へ戻る returnTo つき）', async () => {
    vi.mocked(slipContinuation.loadSlipGroupForEdit).mockResolvedValue({ first: { id: 501, slipNo: 50231, customerName: '山田商会', plateNo: '0001', items: [], plateRegion: 'a', plateClass: 'b', plateKana: 'c', customerId: 5 }, continuation: [] } as never);
    const addTab = vi.spyOn(useSlipTabStore.getState(), 'addTabFromSlip').mockReturnValue('opened' as never);
    useSlipTabStore.setState({ addTabFromSlip: addTab } as never);
    await renderPage();
    await act(async () => { fireEvent.click(screen.getAllByTestId('pending-edit')[0]); });
    expect(slipContinuation.loadSlipGroupForEdit).toHaveBeenCalledWith(501);
    expect(addTab.mock.calls[0][1]).toMatchObject({ returnTo: '/ledger?date=2026-10-09' });
    expect(screen.getByText('開単ページ')).toBeTruthy();
    cleanup();
    await renderPage();
    fireEvent.click(screen.getAllByTestId('pending-view')[0]);
    expect(screen.getByTestId('loc').textContent).toBe('/history?q=50231');
  });
});

describe('出納帳の行「伝票ごと作廃」は確認を通す', () => {
  it('🔴 ボタンで即作廃しない（以前は点一下で固定理由のまま作廃）。理由→確認を通って初めて 1 回呼ぶ', async () => {
    await renderPage();
    fireEvent.click(screen.getByText('41001')); // 行を展開
    fireEvent.click(screen.getByRole('button', { name: '伝票ごと作廃' }));
    expect(slipApi.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '取引が取り消された' }));
    fireEvent.click(screen.getByRole('button', { name: '作廃へ進む…' }));
    expect(slipApi.delete).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作廃する（1 枚）' })); });
    expect(slipApi.delete).toHaveBeenCalledWith(91, '取引が取り消された', '熊田');
  });
});
