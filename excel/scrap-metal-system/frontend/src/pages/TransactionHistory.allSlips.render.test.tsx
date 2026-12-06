// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Customer, CustomerHistoryResponse, Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

/**
 * 取引履歴の詳細 →「すべての取引を見る」→ 全取引の一覧 → 1 枚開く。
 * 大王 2026-10-10「显示最近5次的，但是需要有个按钮或链接点击后，显示这个人的全部订单历史列表，
 * 然后通过列表每一单都可查详细」。
 */

const slipApi = vi.hoisted(() => ({ searchPaged: vi.fn(), getById: vi.fn(), auditLogs: vi.fn(), photoThumbs: vi.fn() }));
const customerApi = vi.hoisted(() => ({
  getById: vi.fn(), searchByPlateExact: vi.fn(), getDetail: vi.fn(), getTransactions: vi.fn(), update: vi.fn(), getHistory: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('../api/slips', () => ({ slipApi }));
vi.mock('../api/customers', () => ({ customerApi }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
// ブラウザの「戻る」は jsdom に無いので外すが、<b>層の帳簿には載せる</b>（Escape の順序を本物で見るため）
vi.mock('../hooks/useBackClosesLayer', async () => {
  const { useLayer } = await import('../hooks/useLayer');
  return { useBackClosesLayer: ({ isOpen, token }: { isOpen: boolean; token: string }) => useLayer(token, isOpen) };
});
import TransactionHistory from './TransactionHistory';

const C: Customer = { id: 2, name: '北斗', plateNo: '1234', region: '相模', plateRegion: '相模', plateClass: '500', plateKana: 'い', features: '' };
const base: Slip = { id: 92, slipNo: 10992, customerId: 2, customerName: C.name, plateNo: '1234', region: '相模',
  transactionDate: '2026-09-06T10:00:00', operatorName: '担当', remarks: '', printedAt: null, ledgerConfirmedAt: null,
  totalNetWeight: 10, totalAmount: 10000, taxAmount: 909, status: 'PRINTED', slipType: 'PURCHASE', items: [{
    id: 501, lineNo: 1, productId: 8, productName: '銅', grossWeight: 12, emptyWeight: 2,
    dustRate: 0, dustDeduction: 0, weightDeduction: 0, netWeight: 10, unitPrice: 1000, amount: 10000, unit: 'kg',
  }] };
const older: Slip = { ...base, id: 90, slipNo: 10990, transactionDate: '2026-09-01T09:00:00', totalAmount: 5000 };

function history(): CustomerHistoryResponse {
  return {
    customer: { id: 2, name: '北斗', plateNo: '1234' },
    summary: { settledCount: 3, archivedCount: 1, amount: 16000, netWeight: 30 },
    slips: [
      { key: 'P:92', source: 'PUBLIC', id: 92, slipNo: 10992, transactionDate: '2026-09-06', slipType: 'PURCHASE',
        status: 'PRINTED', totalAmount: 10000, items: [{ lineNo: 1, productName: '銅', netWeight: 10, unit: 'kg', unitPrice: 1000, amount: 10000 }] },
      { key: 'P:90', source: 'PUBLIC', id: 90, slipNo: 10990, transactionDate: '2026-09-01', slipType: 'PURCHASE',
        status: 'PRINTED', totalAmount: 5000, items: [{ lineNo: 1, productName: '銅', netWeight: 5, unit: 'kg', unitPrice: 1000, amount: 5000 }] },
      { key: 'P:89', source: 'PUBLIC', id: 89, slipNo: 10989, transactionDate: '2026-08-31', slipType: 'PURCHASE',
        status: 'VOID', totalAmount: 7777, items: [{ lineNo: 1, productName: '真鍮', netWeight: 7, unit: 'kg', unitPrice: 1111, amount: 7777 }] },
      // 移行前。id 92 は現行の伝票と<b>番号が重なっている</b>（再採番のため）——開けてはいけない
      { key: 'A:92', source: 'ARCHIVE', id: 92, slipNo: 49001, transactionDate: '2025-04-01', slipType: 'PURCHASE',
        status: 'LEDGER_CONFIRMED', totalAmount: 1000, items: [{ lineNo: 1, productName: '鉄くず', netWeight: 100, unit: 'kg', unitPrice: 10, amount: 1000 }] },
    ],
    truncated: false,
  };
}

function show() {
  slipApi.searchPaged.mockResolvedValue({ data: { list: [base], total: 1, totalPages: 1, page: 1, size: 20 } });
  return render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
}

async function openDetail() {
  show();
  fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
  return screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
}

beforeEach(() => {
  vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 7, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll(); useSlipTabStore.getState().closeAllTabs();
  slipApi.getById.mockImplementation((id: number) => Promise.resolve({ data: id === 90 ? older : base }));
  slipApi.auditLogs.mockResolvedValue({ data: [] }); slipApi.photoThumbs.mockResolvedValue({ data: [] });
  customerApi.getById.mockResolvedValue({ data: C }); customerApi.getDetail.mockResolvedValue({ data: C });
  customerApi.getTransactions.mockResolvedValue({ data: { list: [
    { id: 92, slipNo: 10992, transactionDate: '2026-09-06T10:00:00', totalAmount: 10000, remarks: '' },
    { id: 90, slipNo: 10990, transactionDate: '2026-09-01T09:00:00', totalAmount: 5000, remarks: '' },
  ] } });
  customerApi.getHistory.mockResolvedValue({ data: history() });
  window.open = vi.fn();
});
afterEach(() => { cleanup(); });

describe('取引履歴の詳細 →「すべての取引を見る」', () => {
  it('最近 5 件の見出しから開き、全取引（移行前・作廃も）を 1 回だけ取る', async () => {
    const detail = await openDetail();
    expect(customerApi.getHistory).not.toHaveBeenCalled();   // 詳細を開いただけでは取らない（退避表の全走査が重い）
    fireEvent.click(await within(detail).findByTestId('history-detail-all-slips'));
    const list = await screen.findByTestId('customer-all-slips');
    expect(customerApi.getHistory).toHaveBeenCalledTimes(1);
    expect(customerApi.getHistory).toHaveBeenCalledWith(2, { includeVoid: true, cap: 2000 });
    // 最高指示 111 ④: 返るまで骨架、揃ってから一度で画く
    expect(await within(list).findByTestId('history-row-P:90')).toBeTruthy();
    expect(within(list).getByTestId('history-row-P:89')).toBeTruthy();   // 作廃も見せる
    expect(within(list).getByTestId('history-row-A:92')).toBeTruthy();   // 移行前も見せる
  });

  it('🔴 現行の伝票だけ「開く」がある。移行前（id が現行と重なる）と今見ている伝票には無い', async () => {
    const detail = await openDetail();
    fireEvent.click(await within(detail).findByTestId('history-detail-all-slips'));
    const list = await screen.findByTestId('customer-all-slips');
    await within(list).findByTestId('history-row-P:90');
    expect(within(list).queryByTestId('history-open-P:90')).toBeTruthy();
    expect(within(list).queryByTestId('history-open-A:92')).toBeNull();
    expect(within(list).queryByTestId('history-open-P:92')).toBeNull();
    expect(within(list).getByTestId('history-current-P:92')).toBeTruthy();
  });

  it('「開く」で下の詳細がその伝票に入れ替わり、一覧は閉じる（新しいタブは開かない）', async () => {
    const detail = await openDetail();
    fireEvent.click(await within(detail).findByTestId('history-detail-all-slips'));
    const list = await screen.findByTestId('customer-all-slips');
    fireEvent.click(await within(list).findByTestId('history-open-P:90'));
    expect(await screen.findByRole('dialog', { name: '伝票詳細 No.10990' })).toBeTruthy();
    expect(slipApi.getById).toHaveBeenLastCalledWith(90);
    await waitFor(() => expect(screen.queryByTestId('customer-all-slips')).toBeNull());
    expect(window.open).not.toHaveBeenCalled();
  });

  it('開けなかったら詳細は元のまま、一覧も開いたまま（エラーを名乗る）', async () => {
    const detail = await openDetail();
    slipApi.getById.mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(await within(detail).findByTestId('history-detail-all-slips'));
    const list = await screen.findByTestId('customer-all-slips');
    fireEvent.click(await within(list).findByTestId('history-open-P:90'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByTestId('customer-all-slips')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10992' })).toBeTruthy();
  });

  it('Escape は一覧だけを閉じ、もう一度で詳細を閉じる', async () => {
    const detail = await openDetail();
    fireEvent.click(await within(detail).findByTestId('history-detail-all-slips'));
    await screen.findByTestId('customer-all-slips');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('customer-all-slips')).toBeNull());
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10992' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '伝票詳細 No.10992' })).toBeNull());
  });

  it('最近 5 件の行も押せる（今の伝票の行は押せない）', async () => {
    const detail = await openDetail();
    const current = await within(detail).findByTestId('history-recent-92');
    expect(current.getAttribute('role')).toBeNull();
    fireEvent.click(within(detail).getByTestId('history-recent-90'));
    expect(await screen.findByRole('dialog', { name: '伝票詳細 No.10990' })).toBeTruthy();
    expect(slipApi.getById).toHaveBeenLastCalledWith(90);
  });
});
