// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Customer, CustomerHistoryResponse, Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

/**
 * 🔴 詳細を別の伝票へ<b>入れ替えても、ブラウザの履歴は動かない</b>こと（本物の useBackClosesLayer で）。
 *
 * <p>入れ替えの途中で詳細を null にすると、詳細の層が一度閉じたことになり
 * `navigate(-1)` で履歴を 1 つ消費する → 次の「戻る」で /history から離脱する／段がずれる。
 * `switchSlipDetail` が null を挟まないのはこのため（A の指摘 2026-10-10）。</p>
 *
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

/** いまの履歴エントリ（key）と積まれた層の印を覗く */
const seen: { key: string; layers: string[] }[] = [];
function Probe() {
  const location = useLocation();
  const layers = ((location.state as { __layers?: string[] } | null)?.__layers) ?? [];
  seen.push({ key: location.key, layers });
  return null;
}
const now = () => seen[seen.length - 1];

function show() {
  slipApi.searchPaged.mockResolvedValue({ data: { list: [base], total: 1, totalPages: 1, page: 1, size: 20 } });
  return render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /><Probe /></MemoryRouter>);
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
afterEach(() => { cleanup(); seen.length = 0; });

describe('🔴 詳細の入れ替えはブラウザの履歴を動かさない', () => {
  it('最近 5 件から別の伝票へ: 履歴エントリも層の印もそのまま', async () => {
    const detail = await openDetail();
    await waitFor(() => expect(now().layers).toEqual(['history:slip']));
    const before = now().key;
    fireEvent.click(await within(detail).findByTestId('history-recent-90'));
    expect(await screen.findByRole('dialog', { name: '伝票詳細 No.10990' })).toBeTruthy();
    // 層の帳簿と履歴が落ち着くのを待ってから見る
    await new Promise((r) => setTimeout(r, 50));
    expect(now().key).toBe(before);
    expect(now().layers).toEqual(['history:slip']);
    // 途中で一度も「詳細の印が消えた」エントリへ行っていない
    const afterOpen = seen.slice(seen.findIndex((s) => s.key === before));
    expect(afterOpen.every((s) => s.layers.includes('history:slip'))).toBe(true);
  });

  it('全取引から「開く」: 一覧の印だけが回収され、詳細のエントリは元のまま', async () => {
    const detail = await openDetail();
    await waitFor(() => expect(now().layers).toEqual(['history:slip']));
    const detailKey = now().key;
    fireEvent.click(await within(detail).findByTestId('history-detail-all-slips'));
    await screen.findByTestId('customer-all-slips');
    await waitFor(() => expect(now().layers).toEqual(['history:slip', 'history:customerSlips']));
    fireEvent.click(await screen.findByTestId('history-open-P:90'));
    expect(await screen.findByRole('dialog', { name: '伝票詳細 No.10990' })).toBeTruthy();
    await waitFor(() => expect(now().layers).toEqual(['history:slip']));
    await new Promise((r) => setTimeout(r, 50));
    expect(now().key).toBe(detailKey);
    expect(now().layers).toEqual(['history:slip']);
  });
});
