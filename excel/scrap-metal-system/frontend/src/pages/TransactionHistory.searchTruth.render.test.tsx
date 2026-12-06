// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const customerKnown = vi.hoisted(() => vi.fn());
const snapshotGet = vi.hoisted(() => vi.fn());
vi.mock('../api/client', async original => ({ ...await original<typeof import('../api/client')>(), default: { get: snapshotGet } }));
vi.mock('../api/slips', () => ({
  slipApi: { searchPaged, getById, customerKnown, auditLogs: vi.fn().mockResolvedValue({ data: [] }),
             photoThumbs: vi.fn().mockResolvedValue({ data: [] }) },
}));
vi.mock('../api/customers', () => ({
  customerApi: { photoThumbs: vi.fn().mockResolvedValue({ data: [] }), updatePhoto: vi.fn(),
                 getDetail: vi.fn().mockRejectedValue(new Error('n/a')),
                 getTransactions: vi.fn().mockResolvedValue({ data: { list: [], total: 0 } }) },
}));
vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('n/a')) },
}));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const slip: Slip = {
  id: 1, slipNo: 90037, transactionDate: '2026-09-16T09:00:00+09:00',
  customerName: '田中商店', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 100, totalAmount: 30000,
  taxAmount: 2727, slipType: 'PURCHASE', status: 'SAVED', paymentMethod: 'CASH',
  customerId: 7, customerHasPhoto: false, items: [],
};

const rows = (list: unknown[], total = list.length) => ({ data: { list, total, totalPages: total ? 1 : 0, page: 1, size: 20 } });
const box = () => screen.getByPlaceholderText('車号・名前・伝票 No.・電話') as HTMLInputElement;
const today = () => useSlipSearchStore.getState().dateTo;
// 0 件の案内は「一覧の待ち 400ms ＋ 案内の待ち 300ms」の後に出る。既定の 1 秒だと余裕が 0.3 秒しかなく、CI の遅い便で落ちた
const ZERO_HINT_WAIT = { timeout: 3000 };

beforeEach(() => {
  vi.clearAllMocks();
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
  useSlipTabStore.setState({ tabs: [], activeTabId: undefined });
  searchPaged.mockResolvedValue(rows([slip]));
  customerKnown.mockResolvedValue({ data: { known: false } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mount = async () => {
  render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
  await screen.findAllByText('田中商店');
};

describe('取引履歴の検索が嘘を言わない', () => {
  it('読み込みに失敗したら「一致なし」と言わず、前の行を残して再試行できる', async () => {
    await mount();
    searchPaged.mockRejectedValue(new Error('network'));
    fireEvent.change(box(), { target: { value: '山田' } });
    await screen.findByText(/読み込めませんでした/);
    expect(screen.getAllByText('田中商店').length).toBeGreaterThan(0);
    expect(screen.queryByText('検索条件に一致する伝票がありません')).toBeNull();
    searchPaged.mockResolvedValue(rows([{ ...slip, customerName: '山田商店' }]));
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    await screen.findAllByText('山田商店');
    expect(screen.queryByText(/読み込めませんでした/)).toBeNull();
  });

  it('最初の読み込みが失敗しても「伝票データがありません」と言わない', async () => {
    searchPaged.mockRejectedValue(new Error('network'));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText(/読み込めませんでした/);
    expect(screen.queryByText('伝票データがありません')).toBeNull();
  });

  it('日本語の変換中は検索せず、履歴にも欠片を残さない', async () => {
    await mount();
    const calls = searchPaged.mock.calls.length;
    fireEvent.compositionStart(box());
    fireEvent.change(box(), { target: { value: 'やま' } });
    fireEvent.change(box(), { target: { value: 'やまだ' } });
    await new Promise(r => setTimeout(r, 500));
    expect(searchPaged.mock.calls.length).toBe(calls);
    fireEvent.change(box(), { target: { value: '山田' } });
    fireEvent.compositionEnd(box());
    await waitFor(() => expect(searchPaged.mock.lastCall![0].customerName).toBe('山田'));
    expect(searchPaged.mock.calls.length).toBe(calls + 1);
    // 最近の検索は人ごと。離れただけでは残さず、Enter で探し終えた語だけ残す
    expect(JSON.parse(localStorage.getItem('search_history_slips:17') ?? '[]')).toEqual([]);
    fireEvent.blur(box());
    expect(JSON.parse(localStorage.getItem('search_history_slips:17') ?? '[]')).toEqual([]);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(JSON.parse(localStorage.getItem('search_history_slips:17') ?? '[]')).toEqual(['山田']);
  });

  it('変換を確定する Enter では検索しない', async () => {
    await mount();
    const calls = searchPaged.mock.calls.length;
    fireEvent.compositionStart(box());
    fireEvent.change(box(), { target: { value: 'やまだ' } });
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    await new Promise(r => setTimeout(r, 50));
    expect(searchPaged.mock.calls.length).toBe(calls);
  });

  it('電話・金額・全角の車号を打っただけで正しい条件になる', async () => {
    await mount();
    fireEvent.change(box(), { target: { value: '090-1234-5678' } });
    await waitFor(() => expect(searchPaged.mock.lastCall![0].phone).toBe('09012345678'));
    expect(searchPaged.mock.lastCall![0]).not.toHaveProperty('slipNoFrom');
    fireEvent.change(box(), { target: { value: '¥12,000' } });
    await waitFor(() => expect(searchPaged.mock.lastCall![0]).toMatchObject({ amountMin: 12000, amountMax: 12000 }));
    fireEvent.change(box(), { target: { value: '８５７０' } });
    await waitFor(() => expect(searchPaged.mock.lastCall![0].plateNo).toBe('8570'));
  });

  it('選んだ期間のまま探し、0 件なら勝手に広げず「全期間なら N 件」を出す', async () => {
    await mount();
    searchPaged.mockImplementation(async (params) => rows([], params.dateFrom === '2020-01-01' ? 12 : 0));
    fireEvent.change(box(), { target: { value: '山田' } });
    const exit = await screen.findByRole('button', { name: /全期間なら 12 件/ }, ZERO_HINT_WAIT);
    const listCalls = searchPaged.mock.calls.filter(([p]) => p.size !== 1);
    expect(listCalls.every(([p]) => p.dateFrom === today())).toBe(true);
    expect(useSlipSearchStore.getState().timeRange).toBe('today');
    expect(screen.getByText(/「山田」は.*見つかりませんでした/)).toBeTruthy();
    searchPaged.mockResolvedValue(rows([{ ...slip, customerName: '山田商店' }]));
    fireEvent.click(exit);
    await screen.findAllByText('山田商店');
    expect(useSlipSearchStore.getState().timeRange).toBe('all');
    expect(searchPaged.mock.lastCall![0]).toMatchObject({ dateFrom: '2020-01-01', customerName: '山田', page: 1 });
  });

  it('全期間でも 0 件でお客様の登録があれば、そう言う（Excel の話はしない）', async () => {
    await mount();
    searchPaged.mockResolvedValue(rows([]));
    customerKnown.mockResolvedValue({ data: { known: true } });
    fireEvent.change(box(), { target: { value: '山田' } });
    await screen.findByText('お客様の登録はありますが、伝票はありません', undefined, ZERO_HINT_WAIT);
    expect(document.body.textContent).not.toMatch(/Excel|エクセル/);
    expect(customerKnown).toHaveBeenCalledWith('山田');
  });

  it('全期間でも 0 件で登録も無ければ、そう言う', async () => {
    await mount();
    searchPaged.mockResolvedValue(rows([]));
    fireEvent.change(box(), { target: { value: '山田' } });
    await screen.findByText('全期間でも見つかりませんでした', undefined, ZERO_HINT_WAIT);
  });

  it('開始日と終了日が逆なら入れ替えて探し、一覧を空にしない', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('history-period-custom'));
    fireEvent.change(screen.getByTestId('history-date-from'), { target: { value: '2026-09-30' } });
    fireEvent.change(screen.getByTestId('history-date-to'), { target: { value: '2026-09-01' } });
    fireEvent.click(screen.getByTestId('history-date-apply'));
    await waitFor(() => expect(searchPaged.mock.lastCall![0]).toMatchObject({ dateFrom: '2026-09-01', dateTo: '2026-09-30' }));
  });

  it('期間を「指定」にしても日付を消さない（400 にしない）', async () => {
    await mount();
    const before = useSlipSearchStore.getState().dateFrom;
    useSlipSearchStore.getState().setTimeRange('custom');
    expect(useSlipSearchStore.getState().dateFrom).toBe(before);
    expect(useSlipSearchStore.getState().dateTo).toBe(before);
  });

  it('日付を読めないときは適用せず言う（一覧の日付は変えない）', async () => {
    await mount();
    const before = searchPaged.mock.calls.length;
    fireEvent.click(screen.getByTestId('history-period-custom'));
    fireEvent.change(screen.getByTestId('history-date-from'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('history-date-apply'));
    expect(screen.getByRole('alert').textContent).toContain('日付を読み取れません');
    expect(searchPaged.mock.calls.length).toBe(before);
  });

  it('日付が空のままでも 400 にせず、開始日なし＝全部の始まり・終了日なし＝今日で探す', async () => {
    await mount();
    act(() => useSlipSearchStore.getState().setDateFrom(''));
    await waitFor(() => expect(searchPaged.mock.lastCall![0].dateFrom).toBe('2020-01-01'));
    expect(searchPaged.mock.lastCall![0].dateTo).toBe(today());
  });
});
