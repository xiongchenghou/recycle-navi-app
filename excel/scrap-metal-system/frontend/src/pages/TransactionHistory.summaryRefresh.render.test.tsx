// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import type { SlipSearchSummary } from '../utils/historySearchBar';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const searchPaged = vi.hoisted(() => vi.fn());
const restore = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const searchSummary = vi.hoisted(() => vi.fn());
const getCustomerDetail = vi.hoisted(() => vi.fn());
const getCustomerTransactions = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { searchPaged, searchSummary, restore, getById, auditLogs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/customers', () => ({ customerApi: { getDetail: getCustomerDetail, getTransactions: getCustomerTransactions } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) }, statsApi: {} }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const slip: Slip = {
  id: 3, slipNo: 10003, transactionDate: '2026-09-06T10:00:00+09:00', customerId: 9, customerName: '集計更新の確認先', plateNo: '3300',
  region: '', operatorName: '担当', remarks: '', printedAt: null, ledgerConfirmedAt: null,
  totalNetWeight: 20, totalAmount: 1800, taxAmount: 164, slipType: 'PURCHASE', status: 'SAVED', paymentMethod: 'CASH', items: [],
};

function summary(amount: number): { data: SlipSearchSummary } {
  return { data: {
    total: 1, voidCount: 0, testCount: 0,
    purchase: { count: 1, amount, savedCount: 1, savedAmount: amount, netKg: 20, netHon: 0 },
    sale: { count: 0, amount: 0, unconfirmedCount: 0, netKg: 0, netHon: 0 },
    status: { SAVED: 1 }, payment: { CASH: { count: 1, amount } }, idEvidence: {},
    noReception: 0, copperUnpresented: 0, firstVisitCount: 0, missingDetailSlips: 0, otherUnitRows: 0,
    operators: [{ name: '担当', count: 1 }], candidatesTruncated: false,
  } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function renderPage() {
  return render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  searchPaged.mockReset();
  searchSummary.mockReset();
  restore.mockReset();
  getById.mockReset();
  getCustomerDetail.mockReset();
  getCustomerTransactions.mockReset();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
  useSlipSearchStore.setState({ timeRange: 'custom', dateFrom: '2026-09-06', dateTo: '2026-09-06' });
  searchPaged.mockResolvedValue({ data: { list: [slip], total: 1, totalPages: 1 } });
  searchSummary.mockResolvedValue(summary(10500));
  restore.mockResolvedValue({ data: { ...slip, status: 'SAVED' } });
  getById.mockResolvedValue({ data: {
    ...slip,
    items: [{ productName: 'アルミ長尺テスト品', netWeight: 20, unit: 'kg', unitPrice: 90, amount: 1800 }],
  } });
  getCustomerDetail.mockResolvedValue({ data: {
    id: 9,
    name: slip.customerName,
    plateNo: slip.plateNo,
    photos: '',
    features: '',
    invoiceRegistration: '',
  } });
  getCustomerTransactions.mockResolvedValue({ data: { list: [] } });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('取引履歴の期間集計と一覧の再取得', () => {
  it('中文からEnglishへ切り替えても伝票の業務データを変えず、一覧と集計を再取得しない', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    renderPage();

    expect(await screen.findByRole('heading', { name: '交易履历' })).toBeTruthy();
    expect(await screen.findByPlaceholderText('车号、姓名、单号、电话')).toBeTruthy();
    expect((await screen.findAllByText('集計更新の確認先')).length).toBeGreaterThan(0);
    expect(searchPaged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(searchSummary).toHaveBeenCalledTimes(1));

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(await screen.findByRole('heading', { name: 'Transaction history' })).toBeTruthy();
    expect(await screen.findByPlaceholderText('Plate, name, slip no., phone')).toBeTruthy();
    expect((await screen.findAllByText('集計更新の確認先')).length).toBeGreaterThan(0);
    expect(searchPaged).toHaveBeenCalledTimes(1);
    expect(searchSummary).toHaveBeenCalledTimes(1);
  });

  it('詳細を開いたまま中文からEnglishへ切り替えても、顧客・品名を保ち再取得しない', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    renderPage();
    await screen.findAllByText('集計更新の確認先');
    await waitFor(() => expect(searchSummary).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getAllByRole('button', { name: '详情' })[0]);
    expect(await screen.findByRole('dialog', { name: '订单详情 No.10003' })).toBeTruthy();
    expect(await screen.findByText('在这里改会更新这位客户')).toBeTruthy();
    expect((await screen.findAllByText('アルミ長尺テスト品')).length).toBeGreaterThan(0);

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(await screen.findByRole('dialog', { name: 'Order details No.10003' })).toBeTruthy();
    expect(await screen.findByText('Edits here update this customer')).toBeTruthy();
    expect((await screen.findAllByText('アルミ長尺テスト品')).length).toBeGreaterThan(0);
    expect(getById).toHaveBeenCalledTimes(1);
    expect(getCustomerDetail).toHaveBeenCalledTimes(1);
    expect(getCustomerTransactions).toHaveBeenCalledTimes(1);
    expect(searchPaged).toHaveBeenCalledTimes(1);
    expect(searchSummary).toHaveBeenCalledTimes(1);
  });

  it('同じ日付の更新ボタンで一覧と集計を取り直し、古い金額を残さない', async () => {
    renderPage();
    await screen.findByText('¥10,500');
    searchSummary.mockResolvedValueOnce(summary(30500));

    fireEvent.click(screen.getByRole('button', { name: '更新' }));

    await screen.findByText('¥30,500');
    expect(screen.queryByText('¥10,500')).toBeNull();
    expect(searchPaged).toHaveBeenCalledTimes(2);
    const asked = { dateFrom: '2026-09-06', dateTo: '2026-09-06', excludeTest: true };
    expect(searchSummary.mock.calls).toEqual([[asked], [asked]]);
  });

  it('作廃伝票の復元が成功した後、操作ボタンから一覧と期間集計の両方へ反映する', async () => {
    searchPaged.mockResolvedValueOnce({ data: { list: [{ ...slip, status: 'VOID' }], total: 1, totalPages: 1 } });
    renderPage();
    await screen.findByText('¥10,500');
    searchSummary.mockResolvedValueOnce(summary(30500));

    fireEvent.click(screen.getByTitle('復元'));
    fireEvent.click(await screen.findByRole('button', { name: '復元する' }));

    await screen.findByText('¥30,500');
    expect(restore).toHaveBeenCalledWith(3);
    expect(searchPaged).toHaveBeenCalledTimes(2);
    expect(searchSummary).toHaveBeenCalledTimes(2);
    expect(screen.queryByTitle('復元')).toBeNull();
  });

  it('前の期間の遅い応答が現在の期間の結果を上書きしない', async () => {
    const old = deferred<ReturnType<typeof summary>>();
    searchSummary.mockReturnValueOnce(old.promise);
    renderPage();
    await waitFor(() => expect(searchSummary).toHaveBeenCalledTimes(1));
    searchSummary.mockResolvedValueOnce(summary(30500));

    act(() => useSlipSearchStore.setState({ dateFrom: '2026-09-05', dateTo: '2026-09-05' }));
    await screen.findByText('¥30,500');
    await act(async () => old.resolve(summary(10500)));

    expect(screen.queryByText('¥10,500')).toBeNull();
    expect(screen.getByText('¥30,500')).toBeTruthy();
    expect(searchSummary).toHaveBeenLastCalledWith({ dateFrom: '2026-09-05', dateTo: '2026-09-05', excludeTest: true });
  });

  it('同じ期間で再更新した後に返る古いリクエストも現在の結果を上書きしない', async () => {
    const old = deferred<ReturnType<typeof summary>>();
    searchSummary.mockReturnValueOnce(old.promise);
    renderPage();
    await waitFor(() => expect(searchSummary).toHaveBeenCalledTimes(1));
    searchSummary.mockResolvedValueOnce(summary(30500));

    fireEvent.click(screen.getByRole('button', { name: '更新' }));
    await screen.findByText('¥30,500');
    await act(async () => old.resolve(summary(10500)));

    expect(screen.queryByText('¥10,500')).toBeNull();
    expect(screen.getByText('¥30,500')).toBeTruthy();
  });

  it('読み直しの間は前の数字を薄く残し、失敗したら古い数字を消して一覧を保ち集計だけ再試行できる', async () => {
    renderPage();
    await screen.findByText('¥10,500');
    const failed = deferred<ReturnType<typeof summary>>();
    searchSummary.mockReturnValueOnce(failed.promise);

    fireEvent.click(screen.getByRole('button', { name: '更新' }));
    await waitFor(() => expect(searchSummary).toHaveBeenCalledTimes(2));
    expect(screen.getByText('¥10,500')).toBeTruthy();
    expect(screen.getByTestId('history-stats').getAttribute('aria-busy')).toBe('true');
    await act(async () => failed.reject(new Error('temporary outage')));

    expect(screen.getByText('期間集計を取得できませんでした')).toBeTruthy();
    expect(screen.queryByText('¥10,500')).toBeNull();
    expect(screen.getAllByText(slip.customerName).length).toBeGreaterThan(0);
    searchSummary.mockResolvedValueOnce(summary(30500));
    fireEvent.click(screen.getByRole('button', { name: '集計を再取得' }));

    await screen.findByText('¥30,500');
    expect(screen.queryByText('期間集計を取得できませんでした')).toBeNull();
    expect(searchPaged).toHaveBeenCalledTimes(2);
    expect(searchSummary).toHaveBeenCalledTimes(3);
  });

  it('ページ送りでは数え直さず、語を変えたら同じ条件で数え直す', async () => {
    searchPaged.mockResolvedValue({ data: { list: [slip], total: 21, totalPages: 2 } });
    renderPage();
    await screen.findByText('¥10,500');

    fireEvent.click(screen.getAllByTitle('次のページ')[0]);
    await waitFor(() => expect(searchPaged).toHaveBeenCalledTimes(2));
    expect(searchPaged.mock.lastCall?.[0].page).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(searchSummary).toHaveBeenCalledTimes(1);

    const search = screen.getByPlaceholderText('車号・名前・伝票 No.・電話');
    fireEvent.change(search, { target: { value: '集計更新' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(searchPaged.mock.lastCall?.[0].customerName).toBe('集計更新'));
    await waitFor(() => expect(searchSummary.mock.lastCall?.[0].customerName).toBe('集計更新'));
    expect(searchSummary).toHaveBeenCalledTimes(2);
  });

  it('日付が空になっても一覧と同じ 2 日付で数え、遅れた古い応答は出さない', async () => {
    const old = deferred<ReturnType<typeof summary>>();
    searchSummary.mockReturnValueOnce(old.promise);
    renderPage();
    await waitFor(() => expect(searchSummary).toHaveBeenCalledTimes(1));
    searchSummary.mockResolvedValueOnce(summary(30500));

    act(() => useSlipSearchStore.setState({ dateFrom: '', dateTo: '' }));
    await screen.findByText('¥30,500');
    await act(async () => old.resolve(summary(10500)));

    expect(screen.queryByText('¥10,500')).toBeNull();
    expect(searchSummary.mock.lastCall?.[0].dateFrom).toBe('2020-01-01');
  });
});
