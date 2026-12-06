// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const api = vi.hoisted(() => ({ getAllPaged: vi.fn(), advancedSearchPaged: vi.fn(), getRegions: vi.fn(), listHidden: vi.fn(), batchAction: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../components/customer/IdDocumentIntakePanel', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  // 本物と同じく「返った」を 1 回知らせる（知らせないと顧客管理が下の一覧を画かない・裁定 120）
  function IntakePanelStub({ onSettled }: { onSettled?: () => void }) {
    useEffect(() => { onSettled?.(); }, [onSettled]);
    return null;
  }
  return { default: IntakePanelStub };
});
vi.mock('../components/CustomerDetailModal', () => ({ default: () => null }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
import CustomerManagement from './CustomerManagement';

const rows = [
  { id: 1, name: '山田 太郎', plateNo: '1001' },
  { id: 2, name: '佐々木', plateNo: '1002' },
  { id: 3, name: '鈴木', plateNo: '1003' },
];
const hiddenRows = [{ id: 9, name: '隠れた客', plateNo: '9009', dormantAt: '2026-10-14T21:05:00' }];

beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }, clear: () => storage.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' });
  useCustomerSearchStore.getState().resetAll();
  api.getAllPaged.mockResolvedValue({ data: { list: rows, total: 3, totalPages: 1, hiddenCount: 3923 } });
  api.advancedSearchPaged.mockResolvedValue({ data: { list: rows, total: 3, totalPages: 1, hiddenCount: 3923 } });
  api.getRegions.mockResolvedValue({ data: [] });
  api.listHidden.mockResolvedValue({ data: { list: hiddenRows, total: 1, totalPages: 1 } });
  api.batchAction.mockImplementation((action: string, ids: number[], dryRun: boolean) => Promise.resolve({ data: {
    action, dryRun,
    results: ids.map((id) => ({ id, outcome: dryRun ? 'WOULD_DO' : 'DONE' })),
    counts: { [dryRun ? 'WOULD_DO' : 'DONE']: ids.length },
  } }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.setState({ role: null }); });

const mount = () => render(<MemoryRouter initialEntries={['/customers']}><CustomerManagement /></MemoryRouter>);
async function click(element: HTMLElement) { await act(async () => { fireEvent.click(element); }); }

describe('顧客管理の一括 隠す／削除（2026-10-22 PR2）', () => {
  it('管理員は行を選ぶと下に帯が出て、隠すは下見→確定で選んだ人だけ送り、終われば選択を外して取り直す', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    expect(screen.queryByTestId('customer-bulk-bar')).toBeNull();
    await click(screen.getByTestId('customer-select-1'));
    await click(screen.getByTestId('customer-select-3'));
    expect(screen.getByTestId('customer-bulk-bar').textContent).toContain('2');
    await click(screen.getByTestId('customer-bulk-hide'));
    expect(api.batchAction).toHaveBeenCalledWith('HIDE', [1, 3], true);
    const before = api.getAllPaged.mock.calls.length;
    await click(await screen.findByTestId('customer-batch-confirm'));
    await waitFor(() => expect(api.batchAction).toHaveBeenLastCalledWith('HIDE', [1, 3], false));
    await waitFor(() => expect(api.getAllPaged.mock.calls.length).toBeGreaterThan(before));
    expect(toast.success).toHaveBeenCalled();
    expect(screen.queryByTestId('customer-bulk-bar')).toBeNull();
  });

  it('このページを全部選ぶ・もう一度押すと外れる', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    await click(screen.getByTestId('customer-select-page'));
    expect(screen.getByTestId('customer-bulk-bar').textContent).toContain('3');
    await click(screen.getByTestId('customer-select-page'));
    expect(screen.queryByTestId('customer-bulk-bar')).toBeNull();
  });

  it('行の「⋯」の削除は先に断らず、名前つきの削除の確認を開く（下見だけ・まだ消さない）', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    await click(screen.getByTestId('customer-row-menu-2'));
    await click(screen.getByTestId('customer-delete-2'));
    const dialog = await screen.findByTestId('customer-batch-dialog');
    expect(dialog.getAttribute('data-action')).toBe('DELETE');
    expect(api.batchAction).toHaveBeenCalledTimes(1);
    expect(api.batchAction).toHaveBeenCalledWith('DELETE', [2], true);
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toContain('佐々木');
  });

  it('事務員には選択欄も削除・隠すも出さない（灰でも出さない・管理員だけ）', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    mount();
    await screen.findAllByText('山田 太郎');
    expect(screen.queryByTestId('customer-select-1')).toBeNull();
    await click(screen.getByTestId('customer-row-menu-1'));
    // 母数: 小窓は開いていて、事務員にも出す操作はある
    expect(screen.getByTestId('customer-row-detail')).toBeTruthy();
    expect(screen.getByTestId('customer-row-open-slip')).toBeTruthy();
    expect(screen.queryByTestId('customer-delete-1')).toBeNull();
    expect(screen.queryByTestId('customer-hide-1')).toBeNull();
    expect(screen.queryByTestId('customer-select-page')).toBeNull();
  });

  it('状態条の右端に「隠した顧客 N」、押すと隠した一覧へ。選んだ人は「戻す」で、一覧へ戻るで通常へ', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    const entry = screen.getByTestId('data-status-hidden');
    expect(entry.textContent).toContain('3,923');
    await click(entry);
    await screen.findAllByText('隠れた客');
    expect(api.listHidden).toHaveBeenLastCalledWith(1, 20, '');
    expect(screen.queryByTestId('data-status-bar')).toBeNull();
    await click(screen.getByTestId('customer-select-9'));
    await click(screen.getByTestId('customer-bulk-hide'));
    expect(api.batchAction).toHaveBeenCalledWith('UNHIDE', [9], true);
    await click(await screen.findByTestId('customer-batch-cancel'));

    fireEvent.change(screen.getByTestId('customer-hidden-search'), { target: { value: '隠れ' } });
    await act(async () => { fireEvent.submit(screen.getByTestId('customer-hidden-search').closest('form')!); });
    await waitFor(() => expect(api.listHidden).toHaveBeenLastCalledWith(1, 20, '隠れ'));

    await click(screen.getByTestId('customer-hidden-back'));
    await screen.findAllByText('山田 太郎');
    expect(screen.getByTestId('data-status-hidden')).toBeTruthy();
  });

  it('隠した一覧で検索して誰も出ないときは「条件に合う人がいない」と言う（「隠した顧客はいません」と言わない）', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    await click(screen.getByTestId('data-status-hidden'));
    await screen.findAllByText('隠れた客');
    api.listHidden.mockResolvedValue({ data: { list: [], total: 0, totalPages: 0 } });
    fireEvent.change(screen.getByTestId('customer-hidden-search'), { target: { value: 'いない人' } });
    await act(async () => { fireEvent.submit(screen.getByTestId('customer-hidden-search').closest('form')!); });
    expect(await screen.findByText('条件に合う隠した顧客はいません')).toBeTruthy();
    expect(screen.queryByText('隠した顧客はいません')).toBeNull();
  });
});
