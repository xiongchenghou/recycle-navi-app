// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceHistoryPanel from './PriceHistoryPanel';
import type { PriceHistory } from '../../types';
import { useLayoutStore } from '../../stores/useLayoutStore';
import '../ui/selectFieldTesting';

const api = vi.hoisted(() => ({ getRecentProductChanges: vi.fn() }));
vi.mock('../../api/products', () => ({ productApi: api }));
const types = ['MANUAL', 'BATCH', 'IMPORT', 'RENAME', 'CATEGORY', 'FUTURE'] as const;
const rows = types.map((type, index) => ({ id: index + 1, productId: index + 1, productName: `試験商品-${type}`, oldPrice: 100, newPrice: index > 2 ? 100 : 125,
  changeType: type, changeReason: `記録-${type}`, operatorName: '田中', createdAt: '2026-09-06T09:00:00' } as PriceHistory));
const deferred = () => { let resolve!: (value: { data: PriceHistory[] }) => void; let reject!: (error: Error) => void; const promise = new Promise<{ data: PriceHistory[] }>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); api.getRecentProductChanges.mockResolvedValue({ data: rows }); });
afterEach(cleanup);
const body = () => within(screen.getByRole('table').querySelector('tbody')!);

describe('product change history', () => {
  it('uses all-audit reads and retains all five known types plus future events in both layouts', async () => {
    render(<PriceHistoryPanel />);
    await screen.findByRole('table');
    expect(api.getRecentProductChanges).toHaveBeenCalledWith(7);
    expect(body().getAllByRole('row')).toHaveLength(6);
    expect(screen.getAllByText('名称変更')).toHaveLength(3); // filter, table, mobile badge（下拉の一覧は開くまで描かない）
    expect(screen.getAllByText('その他（FUTURE）')).toHaveLength(2);
    expect(screen.getAllByText('単価の変更なし')).toHaveLength(4);
    expect(screen.getByRole('list').querySelectorAll('li')).toHaveLength(6);
  });
  it.each([['MANUAL', '手動改価'], ['BATCH', '一括改価'], ['IMPORT', '取込改価'], ['RENAME', '名称変更'], ['CATEGORY', '分類変更']])('desktop filter %s matches exactly and does not refetch', async (type, label) => {
    render(<PriceHistoryPanel />); await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(body().getAllByRole('row')).toHaveLength(1);
    expect(body().getByText(`試験商品-${type}`)).toBeTruthy();
    expect(api.getRecentProductChanges).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: label }).getAttribute('aria-pressed')).toBe('true');
  });
  it('mobile native selector and desktop buttons share selection and can restore all records', async () => {
    render(<PriceHistoryPanel />); await screen.findByRole('table');
    fireEvent.change(screen.getByRole('combobox', { name: '変更の種類' }), { target: { value: 'CATEGORY' } });
    expect(body().getByText('試験商品-CATEGORY')).toBeTruthy();
    expect(screen.getByRole('button', { name: '分類変更' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'すべて' }));
    expect(body().getAllByRole('row')).toHaveLength(6);
  });
  it('does not mistake a failed request for empty history and retries current period', async () => {
    api.getRecentProductChanges.mockRejectedValueOnce(new Error('network'));
    render(<PriceHistoryPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('この期間の変更履歴はありません。')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    await screen.findByRole('table');
    expect(api.getRecentProductChanges).toHaveBeenLastCalledWith(7);
  });
  it('distinguishes an empty period from an empty type filter and offers recovery', async () => {
    api.getRecentProductChanges.mockResolvedValue({ data: [rows[0]] });
    render(<PriceHistoryPanel />); await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: '名称変更' }));
    expect(screen.getByText('この種類の変更履歴はありません。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'すべての種類を表示' }));
    expect(body().getAllByRole('row')).toHaveLength(1);
    api.getRecentProductChanges.mockResolvedValue({ data: [] });
    fireEvent.click(screen.getByRole('button', { name: '更新' }));
    expect(await screen.findByText('この期間の変更履歴はありません。')).toBeTruthy();
  });
  it.each(['success', 'failure'])('late old-period %s cannot replace current-period rows or status', async outcome => {
    const old = deferred(); const current = deferred();
    api.getRecentProductChanges.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    render(<PriceHistoryPanel />);
    fireEvent.click(screen.getByRole('button', { name: '直近90日' }));
    await act(async () => current.resolve({ data: [rows[4]] }));
    await screen.findByRole('table');
    await act(async () => { if (outcome === 'success') old.resolve({ data: [rows[0]] }); else old.reject(new Error('late failure')); });
    expect(body().getByText('試験商品-CATEGORY')).toBeTruthy();
    expect(body().queryByText('試験商品-MANUAL')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('uses rolling 24-hour naming and refresh preserves selected type', async () => {
    render(<PriceHistoryPanel />); await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: '今日' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '分類変更' }));
    fireEvent.click(screen.getByRole('button', { name: '直近24時間' }));
    await waitFor(() => expect(api.getRecentProductChanges).toHaveBeenLastCalledWith(1));
    await screen.findByRole('table');
    expect(body().getAllByRole('row')).toHaveLength(1);
  });
});
