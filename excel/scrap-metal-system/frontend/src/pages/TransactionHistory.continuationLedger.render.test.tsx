// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const confirmSlip = vi.hoisted(() => vi.fn());
const clientGet = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { searchPaged, getById, auditLogs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../api/cashManagement', () => ({ cashApi: { confirmSlip } }));
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, default: { ...actual.default, get: clientGet } };
});
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

/** 続き伝票の束: 4 万円＋4 万円（1 回の取引で 8 万円を渡す） */
const base: Slip = {
  id: 991, slipNo: 100050, transactionDate: '2026-09-27T10:00:00+09:00', customerName: '架空 続き太郎', plateNo: '1234',
  region: '', operatorName: '担当', remarks: '', printedAt: '2026-09-27T10:05:00+09:00', ledgerConfirmedAt: null,
  totalNetWeight: 40, totalAmount: 40000, taxAmount: 3636, slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH',
  items: [{ id: 1, lineNo: 1, productName: '銅', grossWeight: 40, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
    weightDeduction: 0, netWeight: 40, unitPrice: 1000, amount: 40000, unit: 'kg' }],
};
const first: Slip = { ...base };
const second: Slip = { ...base, id: 992, slipNo: 100051, continuationOfSlipId: 991 };

function group(status: string) {
  return { data: { rootSlipId: 991, groupTotal: 80000, slips: [
    { id: 991, slipNo: 100050, seq: 1, itemCount: 7, totalAmount: 40000, status },
    { id: 992, slipNo: 100051, seq: 2, itemCount: 1, totalAmount: 40000, status },
  ] } };
}

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
  clientGet.mockImplementation((url: string) =>
    url.endsWith('/continuation-group') ? Promise.resolve(group('PRINTED')) : Promise.resolve({ data: [] }));
  confirmSlip.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

async function openDetailOf(list: Slip[], index: number, slip: Slip) {
  getById.mockResolvedValue({ data: slip });
  const detail = await screen.findAllByTitle('詳細');
  await act(async () => fireEvent.click(detail[index]));
  return screen.findByRole('dialog', { name: `伝票詳細 No.${slip.slipNo}` });
}

describe('取引履歴: 続き伝票は束ごと 1 回で出納帳へ記入する（倍払いを防ぐ）', () => {
  it('🔴 2 枚目を開いて記入 → 束の 2 枚を 1 回で記入し、お渡しする額は ¥79,800 が 1 回だけ。記入後は 1 枚目にも記入が出ない', async () => {
    searchPaged.mockResolvedValue({ data: { list: [first, second], total: 2, totalPages: 1, page: 1, size: 20 } });
    render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);

    const detail = await openDetailOf([first, second], 1, second);
    await act(async () => fireEvent.click(within(detail).getByRole('button', { name: '出納帳へ記入' })));

    const confirm = await screen.findByRole('dialog', { name: '出納帳へ記入' });
    expect(confirm.textContent).toContain('100050');
    expect(confirm.textContent).toContain('100051');
    // 客へ渡す額は束の合計 − 印紙代。1 つの画面に 1 回だけ（別の額と並べない）
    expect(within(confirm).getAllByText(/79,800/)).toHaveLength(1);
    expect(confirm.textContent).not.toMatch(/お渡しする合計 ¥80,000/);

    searchPaged.mockResolvedValue({ data: { list: [
      { ...first, status: 'LEDGER_CONFIRMED' }, { ...second, status: 'LEDGER_CONFIRMED' },
    ], total: 2, totalPages: 1, page: 1, size: 20 } });
    await act(async () => fireEvent.click(within(confirm).getByRole('button', { name: '出納帳へ記入' })));
    expect(confirmSlip.mock.calls.map(c => c[0])).toEqual([991, 992]);

    // 1 枚目を開いても、もう記入は出ない（2 回目の支払いへ進めない）
    const again = await openDetailOf([first, second], 0, { ...first, status: 'LEDGER_CONFIRMED' });
    expect(within(again).queryByRole('button', { name: '出納帳へ記入' })).toBeNull();
  });

  it('🔴 1 枚目が記入済みの束: 残りの 2 枚から印紙代を引かない（3 万＋3 万は ¥60,000・印紙は 1 枚目の行で済み）', async () => {
    const third: Slip = { ...base, id: 993, slipNo: 100052, continuationOfSlipId: 991 };
    clientGet.mockImplementation((url: string) => url.endsWith('/continuation-group')
      ? Promise.resolve({ data: { rootSlipId: 991, groupTotal: 100000, slips: [
        { id: 991, slipNo: 100050, seq: 1, itemCount: 7, totalAmount: 40000, status: 'LEDGER_CONFIRMED' },
        { id: 992, slipNo: 100051, seq: 2, itemCount: 7, totalAmount: 30000, status: 'PRINTED' },
        { id: 993, slipNo: 100052, seq: 3, itemCount: 1, totalAmount: 30000, status: 'PRINTED' },
      ] } })
      : Promise.resolve({ data: [] }));
    searchPaged.mockResolvedValue({ data: { list: [second, third], total: 2, totalPages: 1, page: 1, size: 20 } });
    render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
    const detail = await openDetailOf([second, third], 0, second);
    await act(async () => fireEvent.click(within(detail).getByRole('button', { name: '出納帳へ記入' })));
    const confirm = await screen.findByRole('dialog', { name: '出納帳へ記入' });
    expect(within(confirm).getByTestId('ledger-actual-payment').textContent).toBe('¥60,000');
  });

  it('束でない伝票は従来どおりその 1 枚だけ', async () => {
    clientGet.mockImplementation((url: string) => url.endsWith('/continuation-group')
      ? Promise.resolve({ data: { rootSlipId: 991, groupTotal: 40000,
        slips: [{ id: 991, slipNo: 100050, seq: 1, itemCount: 1, totalAmount: 40000, status: 'PRINTED' }] } })
      : Promise.resolve({ data: [] }));
    searchPaged.mockResolvedValue({ data: { list: [first], total: 1, totalPages: 1, page: 1, size: 20 } });
    render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
    const detail = await openDetailOf([first], 0, first);
    await act(async () => fireEvent.click(within(detail).getByRole('button', { name: '出納帳へ記入' })));
    const confirm = await screen.findByRole('dialog', { name: '出納帳へ記入' });
    await act(async () => fireEvent.click(within(confirm).getByRole('button', { name: '出納帳へ記入' })));
    expect(confirmSlip.mock.calls.map(c => c[0])).toEqual([991]);
  });
});
