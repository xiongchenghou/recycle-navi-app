// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
const api = vi.hoisted(() => ({ detail: vi.fn(), transactions: vi.fn(), slip: vi.fn(), update: vi.fn(), copy: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: { getDetail: (...args: unknown[]) => api.detail(...args), getTransactions: (...args: unknown[]) => api.transactions(...args), update: (...args: unknown[]) => api.update(...args) } }));
vi.mock('../api/slips', () => ({ slipApi: { getById: (...args: unknown[]) => api.slip(...args) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn(), apply: vi.fn() }) }));
vi.mock('../stores/useSlipTabStore', () => ({ useSlipTabStore: () => api.copy }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import CustomerDetailModal from './CustomerDetailModal';
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason?: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const breakdown = { quantities: [{ unit: '本', quantity: 3 }], unknownUnitRows: 0, missingDetailSlips: 0 };
const detail = (id: number) => ({ data: { id, name: `顧客${id}`, photo: null, features: '', plateNo: String(id), totalAmount: id * 1000, totalTransactions: 1, quantityBreakdown: breakdown, monthlyTrend: [], topProducts: [], productComposition: [] } });
const row = (id: number) => ({ id, slipNo: id + 1000, transactionDate: '2026-09-06T12:00:00', totalNetWeight: 999, totalAmount: 1000, quantityBreakdown: breakdown, operatorName: '検証担当', remarks: `取引${id}` });
const page = (ids: number[], total = ids.length) => ({ data: { list: ids.map(row), total } });
const slip = (id: number) => ({ data: { ...row(id), taxAmount: 91, remarks: `選択済み伝票${id}`, items: [{ productName: 'タイヤ', unit: '本', netWeight: 3, amount: 1000 }] } });
const element = (id: number) => <CustomerDetailModal customerId={id} layerToken="test:customer-reads" onClose={() => {}} />;
beforeAll(() => { window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }); });
beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); api.detail.mockImplementation((id: number) => Promise.resolve(detail(id))); api.transactions.mockImplementation((id: number) => Promise.resolve(page([id]))); api.slip.mockImplementation((id: number) => Promise.resolve(slip(id))); });
afterEach(cleanup);

describe('customer-scoped reads, retries and paging', () => {
  it('switches customer-detail chrome without refetching or translating stored customer data', async () => {
    render(element(1));
    await screen.findByText('顧客1');
    expect(screen.getByRole('dialog', { name: '顧客詳細' })).toBeTruthy();
    const detailReads = api.detail.mock.calls.length;
    const transactionReads = api.transactions.mock.calls.length;

    act(() => useLayoutStore.setState({ locale: 'zh-CN' }));
    expect(screen.getByRole('dialog', { name: '客户详情' })).toBeTruthy();
    expect(screen.getByText('顧客1')).toBeTruthy();
    expect(screen.getByText('特征备注')).toBeTruthy();

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(screen.getByRole('dialog', { name: 'Customer details' })).toBeTruthy();
    expect(screen.getByText('顧客1')).toBeTruthy();
    expect(screen.getByText('Customer notes')).toBeTruthy();
    expect(api.detail).toHaveBeenCalledTimes(detailReads);
    expect(api.transactions).toHaveBeenCalledTimes(transactionReads);
  });

  it('最高指示 111 ④: 取引の 1 頁目が返るまで顧客情報も画かず骨架のまま、返ったら一度で画く', async () => {
    const firstPage = deferred<ReturnType<typeof page>>(); api.transactions.mockReturnValueOnce(firstPage.promise);
    render(element(1));
    await waitFor(() => expect(api.detail).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText('顧客1')).toBeNull();
    await act(async () => { firstPage.resolve(page([1])); });
    expect(screen.getByText('顧客1')).toBeTruthy(); expect(screen.getByRole('button', { name: 'No.1001' })).toBeTruthy();
  });
  it('ignores old customer detail and page responses after switching customers', async () => {
    const firstDetail = deferred<ReturnType<typeof detail>>(); const firstPage = deferred<ReturnType<typeof page>>();
    api.detail.mockImplementation((id: number) => id === 1 ? firstDetail.promise : Promise.resolve(detail(id)));
    api.transactions.mockImplementation((id: number) => id === 1 ? firstPage.promise : Promise.resolve(page([id])));
    const mounted = render(element(1)); mounted.rerender(element(2));
    await screen.findByRole('button', { name: 'No.1002' });
    await act(async () => { firstDetail.resolve(detail(1)); firstPage.resolve(page([1])); });
    expect(screen.queryByRole('button', { name: 'No.1001' })).toBeNull();
    expect(screen.getByRole('button', { name: 'No.1002' })).toBeTruthy();
    expect(screen.getByText('顧客2')).toBeTruthy(); expect(screen.queryByText('顧客1')).toBeNull();
  });
  it('clears a selected slip on customer switch and rejects a late slip response', async () => {
    const pending = deferred<ReturnType<typeof slip>>(); api.slip.mockReturnValueOnce(pending.promise);
    const mounted = render(element(1)); fireEvent.click(await screen.findByRole('button', { name: 'No.1001' }));
    mounted.rerender(element(2)); await screen.findByRole('button', { name: 'No.1002' });
    await act(async () => { pending.resolve(slip(1)); });
    expect(screen.queryByTestId('customer-selected-slip-detail')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'No.1002' }));
    expect((await screen.findByTestId('customer-selected-slip-detail')).textContent).toContain('選択済み伝票2');
    mounted.rerender(element(3)); await screen.findByRole('button', { name: 'No.1003' });
    expect(screen.queryByTestId('customer-selected-slip-detail')).toBeNull();
  });
  it('uses the latest selected slip within the same customer', async () => {
    const pending = deferred<ReturnType<typeof slip>>(); api.transactions.mockResolvedValue(page([1, 2])); api.slip.mockImplementation((id: number) => id === 1 ? pending.promise : Promise.resolve(slip(id)));
    render(element(1)); fireEvent.click(await screen.findByRole('button', { name: 'No.1001' })); fireEvent.click(screen.getByRole('button', { name: 'No.1002' }));
    expect((await screen.findByTestId('customer-selected-slip-detail')).textContent).toContain('選択済み伝票2');
    await act(async () => { pending.resolve(slip(1)); });
    expect(screen.getByTestId('customer-selected-slip-detail').textContent).toContain('選択済み伝票2');
    expect(screen.getByTestId('customer-selected-slip-detail').textContent).not.toContain('選択済み伝票1');
  });
  it('retries a failed detail read without creating customers or duplicating transaction reads', async () => {
    api.detail.mockRejectedValueOnce(new Error('offline'));
    render(element(1)); await screen.findByText('顧客詳細を読み込めませんでした。再試行してください。');
    fireEvent.click(screen.getByRole('button', { name: '再試行' })); await screen.findByRole('button', { name: 'No.1001' });
    expect(api.detail).toHaveBeenCalledTimes(2); expect(api.transactions).toHaveBeenCalledTimes(1); expect(api.update).not.toHaveBeenCalled();
  });
  it('retries a failed first page independently and keeps the successful customer detail', async () => {
    api.transactions.mockRejectedValueOnce(new Error('offline'));
    render(element(1)); const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('取引履歴を読み込めませんでした');
    fireEvent.click(within(alert).getByRole('button', { name: '再試行' })); await screen.findByRole('button', { name: 'No.1001' });
    expect(api.detail).toHaveBeenCalledTimes(1); expect(api.transactions).toHaveBeenCalledTimes(2);
  });
  it('retains existing rows after load-more failure and retries the same page without duplicates', async () => {
    const pending = deferred<ReturnType<typeof page>>();
    api.transactions.mockImplementation((_id: number, n: number) => n === 0 ? Promise.resolve(page([1], 2)) : pending.promise);
    render(element(1)); const more = await screen.findByRole('button', { name: 'もっと読み込む（残り 1 件）' });
    fireEvent.click(more); fireEvent.click(more); expect(api.transactions).toHaveBeenCalledTimes(2);
    await act(async () => { pending.reject(new Error('offline')); });
    expect(screen.getByRole('button', { name: 'No.1001' })).toBeTruthy();
    api.transactions.mockResolvedValueOnce(page([2], 2));
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '再試行' })); await screen.findByRole('button', { name: 'No.1002' });
    expect(api.transactions).toHaveBeenLastCalledWith(1, 1, 50);
    expect(screen.getAllByRole('button', { name: 'No.1001' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /もっと読み込む/ })).toBeNull();
  });
  it('does not append a previous customer pagination result to a new customer', async () => {
    const pending = deferred<ReturnType<typeof page>>();
    api.transactions.mockImplementation((id: number, n: number) => n === 1 ? pending.promise : Promise.resolve(page([id], id === 1 ? 2 : 1)));
    const mounted = render(element(1)); fireEvent.click(await screen.findByRole('button', { name: /もっと読み込む/ }));
    mounted.rerender(element(2)); await screen.findByRole('button', { name: 'No.1002' });
    await act(async () => { pending.resolve(page([99], 2)); });
    expect(screen.queryByRole('button', { name: 'No.1099' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^No\./ })).toHaveLength(1);
  });
  it('shows an exact slip retry and releases loading after failure', async () => {
    api.slip.mockRejectedValueOnce(new Error('offline'));
    render(element(1)); fireEvent.click(await screen.findByRole('button', { name: 'No.1001' }));
    const alert = await screen.findByRole('alert'); expect(alert.textContent).toContain('No.1001');
    expect(screen.queryByRole('status')).toBeNull(); fireEvent.click(within(alert).getByRole('button', { name: '再試行' }));
    expect((await screen.findByTestId('customer-selected-slip-detail')).textContent).toContain('選択済み伝票1');
    expect(api.slip).toHaveBeenLastCalledWith(1); expect(api.copy).not.toHaveBeenCalled();
  });
  it('ignores failed old reads after returning to the same customer ID with a new request lifetime', async () => {
    const pending = deferred<ReturnType<typeof detail>>(); api.detail.mockReturnValueOnce(pending.promise);
    const mounted = render(element(1)); mounted.rerender(element(2)); await screen.findByRole('button', { name: 'No.1002' });
    mounted.rerender(element(1)); await screen.findByRole('button', { name: 'No.1001' });
    await act(async () => { pending.reject(new Error('late offline')); });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull()); expect(screen.getByRole('button', { name: 'No.1001' })).toBeTruthy();
  });
});
