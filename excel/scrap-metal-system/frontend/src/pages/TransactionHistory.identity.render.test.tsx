// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Customer, Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

const slipApi = vi.hoisted(() => ({ searchPaged: vi.fn(), getById: vi.fn(), auditLogs: vi.fn(), photoThumbs: vi.fn() }));
const customerApi = vi.hoisted(() => ({ getById: vi.fn(), searchByPlateExact: vi.fn(), getDetail: vi.fn(), getTransactions: vi.fn(), update: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('../api/slips', () => ({ slipApi }));
vi.mock('../api/customers', () => ({ customerApi }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const A: Customer = { id: 1, name: '青葉', plateNo: '1234', region: '相模', plateRegion: '相模', plateClass: '400', plateKana: 'あ', features: '', invoiceRegistration: 'T1111111111111' };
const B: Customer = { ...A, id: 2, name: '北斗', plateClass: '500', plateKana: 'い', invoiceRegistration: 'T2222222222222' };
const original: Slip = { id: 92, slipNo: 10992, customerId: 2, customerName: B.name, plateNo: '1234', region: '相模',
  transactionDate: '2026-09-06T10:00:00', operatorName: '担当', remarks: '', printedAt: null, ledgerConfirmedAt: null,
  totalNetWeight: 10, totalAmount: 10000, taxAmount: 909, status: 'SAVED', slipType: 'PURCHASE', items: [{
    id: 501, lineNo: 1, productId: 8, productName: '銅', grossWeight: 12, emptyWeight: 2,
    dustRate: 0, dustDeduction: 0, weightDeduction: 0, netWeight: 10, unitPrice: 1000,
    amount: 10000, unit: 'kg',
  }] };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function show(slips: Slip[] = [original]) {
  slipApi.searchPaged.mockResolvedValue({ data: { list: slips, total: slips.length, totalPages: 1, page: 1, size: 20 } });
  return render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 7, operatorName: '担当' });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  useSlipSearchStore.getState().resetAll(); useSlipTabStore.getState().closeAllTabs();
  slipApi.getById.mockResolvedValue({ data: original }); slipApi.auditLogs.mockResolvedValue({ data: [] });
  slipApi.photoThumbs.mockResolvedValue({ data: [] }); customerApi.getById.mockResolvedValue({ data: B });
  customerApi.searchByPlateExact.mockResolvedValue({ data: [A, B] });
  customerApi.getDetail.mockResolvedValue({ data: B }); customerApi.getTransactions.mockResolvedValue({ data: { list: [] } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('history copy and asynchronous customer identity', () => {
  it('editing A then B within the debounce interval saves both customers independently', async () => {
    const slipA = { ...original, id: 91, slipNo: 10991, customerId: 1, customerName: A.name };
    customerApi.getDetail.mockImplementation((id: number) => Promise.resolve({ data: id === 1 ? A : B }));
    slipApi.getById.mockImplementation((id: number) => Promise.resolve({ data: id === 91 ? slipA : original }));
    show([slipA, original]); const details = await screen.findAllByTitle('詳細');
    fireEvent.click(details[0]);
    const first = await screen.findByRole('dialog', { name: '伝票詳細 No.10991' });
    fireEvent.change(await within(first).findByLabelText('顧客名'), { target: { value: '青葉工場' } });
    // 車の特徴・写真は 1 行に畳んである（裁定 260）—— 開いてから打つ
    fireEvent.click(within(first).getByTestId('history-detail-extras-toggle'));
    fireEvent.change(within(first).getByPlaceholderText('点選に無い特徴はここへ（例：荷台に赤いロープ）'), { target: { value: '赤い荷台' } });
    fireEvent.keyDown(document, { key: 'Escape' }); fireEvent.click(details[1]);
    const second = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    fireEvent.change(await within(second).findByLabelText('顧客名'), { target: { value: '北斗工場' } });
    // 車の特徴・写真は 1 行に畳んである（裁定 260）—— 開いてから打つ
    fireEvent.click(within(second).getByTestId('history-detail-extras-toggle'));
    fireEvent.change(within(second).getByPlaceholderText('点選に無い特徴はここへ（例：荷台に赤いロープ）'), { target: { value: '白い荷台' } });
    await waitFor(() => expect(customerApi.update).toHaveBeenCalledTimes(4), { timeout: 1800 });
    expect(customerApi.update).toHaveBeenCalledWith(1, { name: '青葉工場' });
    expect(customerApi.update).toHaveBeenCalledWith(1, { features: '赤い荷台' });
    expect(customerApi.update).toHaveBeenCalledWith(2, { name: '北斗工場' });
    expect(customerApi.update).toHaveBeenCalledWith(2, { features: '白い荷台' });
    expect((within(second).getByLabelText('顧客名') as HTMLInputElement).value).toBe('北斗工場');
  });
  it('serializes successive changes for one customer so a slow earlier write cannot win last', async () => {
    const firstWrite = deferred<unknown>(); customerApi.update.mockReturnValueOnce(firstWrite.promise).mockResolvedValue({ data: B });
    show(); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    const name = await within(dialog).findByLabelText('顧客名');
    vi.useFakeTimers();
    fireEvent.change(name, { target: { value: '北斗旧名' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(customerApi.update).toHaveBeenCalledTimes(1);
    fireEvent.change(name, { target: { value: '北斗新名' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(customerApi.update).toHaveBeenCalledTimes(1);
    await act(async () => { firstWrite.resolve({ data: B }); });
    expect(customerApi.update).toHaveBeenNthCalledWith(2, 2, { name: '北斗新名' });
    expect((name as HTMLInputElement).value).toBe('北斗新名');
  });

  it.each([3, 5, 7] as const)('the actual list copy keeps customer B and the full slip with %s default rows', async defaultRows => {
    useSlipTabStore.getState().setDefaultItemRows(defaultRows);
    show(); fireEvent.click((await screen.findAllByTitle('コピー'))[0]);
    await waitFor(() => expect(useSlipTabStore.getState().tabs).toHaveLength(2));
    const state = useSlipTabStore.getState(); const tab = state.tabs.find(value => value.id === state.activeTabId)!;
    expect(tab).toMatchObject({ customerId: 2, customerName: '北斗', pendingPlateClass: '500', pendingPlateKana: 'い', isDirty: true });
    expect(slipApi.getById).toHaveBeenCalledWith(92);
    expect(tab.items).toHaveLength(defaultRows);
    expect(tab.items[0]).toMatchObject({
      productId: 8, productName: '銅', grossWeight: '12', emptyWeight: '2', netWeight: '10',
      unitPrice: '1000', amount: '10000', unit: 'kg',
    });
    expect(tab.items.slice(1).every(item => item.productName === '' && item.amount === '')).toBe(true);
    expect(customerApi.searchByPlateExact).not.toHaveBeenCalled();
  });
  it('the actual list copy preserves all ten items and customer B even with a three-row default', async () => {
    const names = ['銅1', '銅2', '銅3', '銅4', '銅5', '銅6', '銅7', '銅8', '銅9', '銅10'];
    const full = { ...original, items: names.map((name, index) => ({ ...original.items[0], id: 501 + index,
      lineNo: index + 1, productName: name })) };
    slipApi.getById.mockResolvedValue({ data: full });
    show([full]); fireEvent.click((await screen.findAllByTitle('コピー'))[0]);
    await waitFor(() => expect(useSlipTabStore.getState().tabs).toHaveLength(2));
    const state = useSlipTabStore.getState(); const tab = state.getTab(state.activeTabId)!;
    expect(tab).toMatchObject({ customerId: 2, customerName: '北斗', pendingPlateClass: '500', pendingPlateKana: 'い', isDirty: true });
    expect(tab.items).toHaveLength(11);
    expect(tab.items.slice(0, 10).map(item => item.productName)).toEqual(names);
    expect(tab.items.slice(0, 10).every(item => item.grossWeight === '12' && item.emptyWeight === '2'
      && item.netWeight === '10' && item.unitPrice === '1000' && item.amount === '10000'
      && item.unit === 'kg' && item.itemId === undefined)).toBe(true);
    expect(tab.items[10]).toMatchObject({ productName: '', amount: '' });
    expect(customerApi.searchByPlateExact).not.toHaveBeenCalled();
  });
  it('an ambiguous unidentified history row cannot silently create a wrongly linked copy', async () => {
    customerApi.searchByPlateExact.mockResolvedValue({ data: [B, { ...B, id: 3, plateKana: 'う' }] });
    const unidentified = { ...original, customerId: undefined };
    slipApi.getById.mockResolvedValue({ data: unidentified });
    show([unidentified]); fireEvent.click((await screen.findAllByTitle('コピー'))[0]);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('一意に確認できません')));
    expect(useSlipTabStore.getState().tabs).toHaveLength(1);
  });
  it('double-clicking while the identity read is pending creates only one copy', async () => {
    const pending = deferred<{ data: Customer }>(); customerApi.getById.mockReturnValue(pending.promise);
    show(); const copy = (await screen.findAllByTitle('コピー'))[0]; fireEvent.click(copy); fireEvent.click(copy);
    await waitFor(() => expect(customerApi.getById).toHaveBeenCalledTimes(1));
    await act(async () => pending.resolve({ data: B }));
    expect(useSlipTabStore.getState().tabs).toHaveLength(2);
  });
  it('a late customer A response cannot replace the opened customer B details', async () => {
    const slipA = { ...original, id: 91, slipNo: 10991, customerId: 1, customerName: A.name };
    const pending = deferred<{ data: Customer }>();
    customerApi.getDetail.mockImplementation((id: number) => id === 1 ? pending.promise : Promise.resolve({ data: B }));
    slipApi.getById.mockImplementation((id: number) => Promise.resolve({ data: id === 91 ? slipA : original }));
    show([slipA, original]); const details = await screen.findAllByTitle('詳細'); fireEvent.click(details[0]);
    await screen.findByRole('dialog', { name: '伝票詳細 No.10991' });
    fireEvent.keyDown(document, { key: 'Escape' }); fireEvent.click(details[1]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    await within(dialog).findByLabelText('登録番号（インボイス）');
    await act(async () => pending.resolve({ data: A }));
    expect((within(dialog).getByLabelText('登録番号（インボイス）') as HTMLInputElement).value).toBe('T2222222222222');
    expect(customerApi.getTransactions.mock.calls.every(([id]) => id === 2)).toBe(true);
  });
});
