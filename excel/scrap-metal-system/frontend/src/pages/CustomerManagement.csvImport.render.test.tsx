// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const api = vi.hoisted(() => ({ getAllPaged: vi.fn(), advancedSearchPaged: vi.fn(), getRegions: vi.fn(), listHidden: vi.fn(), bulkImport: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../components/customer/IdDocumentIntakePanel', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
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

const page = { data: { list: [{ id: 1, name: '山田 太郎', plateNo: '1001' }], total: 1, totalPages: 1, hiddenCount: 0 } };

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
  api.getAllPaged.mockResolvedValue(page);
  api.advancedSearchPaged.mockResolvedValue(page);
  api.getRegions.mockResolvedValue({ data: [] });
  api.listHidden.mockResolvedValue({ data: { list: [], total: 0, totalPages: 1 } });
  api.bulkImport.mockResolvedValue({ data: { imported: 2, skipped: 0 } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.setState({ role: null }); });

async function chooseCsv(text: string) {
  render(<MemoryRouter initialEntries={['/customers']}><CustomerManagement /></MemoryRouter>);
  await screen.findAllByText('山田 太郎');
  const file = { text: async () => text } as unknown as File;
  await act(async () => { fireEvent.change(screen.getByTestId('customer-csv-input'), { target: { files: [file] } }); });
}
const CSV = 'region,plateNo,name,features\n相模,1234,テスト一郎,\n湘南,5678,テスト二郎,白\n';

describe('顧客 CSV の取り込みは確認してから', () => {
  it('件数を言って止まり、やめれば送らない', async () => {
    await chooseCsv(CSV);
    const dialog = await screen.findByRole('dialog', { name: '2 件をインポートします' });
    expect(api.bulkImport).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'やめる' })); });
    expect(api.bulkImport).not.toHaveBeenCalled();
  });

  it('確認すると読んだ行を送る（見出しの行は入れない）', async () => {
    await chooseCsv(CSV);
    const dialog = await screen.findByRole('dialog', { name: '2 件をインポートします' });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '2 件を取り込む' })); });
    expect(api.bulkImport).toHaveBeenCalledTimes(1);
    expect(api.bulkImport).toHaveBeenCalledWith([
      { region: '相模', plateNo: '1234', name: 'テスト一郎', features: '' },
      { region: '湘南', plateNo: '5678', name: 'テスト二郎', features: '白' },
    ]);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it('取り込める行が無ければ確認を出さずに言う', async () => {
    await chooseCsv('region,plateNo,name\n');
    expect(toast.error).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.bulkImport).not.toHaveBeenCalled();
  });

  it('中身が空のファイルでも落ちずに言う', async () => {
    await chooseCsv('');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(api.bulkImport).not.toHaveBeenCalled();
  });
});
