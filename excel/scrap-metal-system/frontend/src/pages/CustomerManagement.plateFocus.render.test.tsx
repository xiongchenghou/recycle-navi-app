// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 一覧の車牌の窓（裁定 233〔仮番〕）を閉じたら、焦点は押した行の車牌へ戻る。
 * 保存後は一覧の再取得中 tbody が inert で焦点を受けないので、読み終わってから戻す（#1447 の A 意見 2）。
 */
const api = vi.hoisted(() => ({ getAllPaged: vi.fn(), advancedSearchPaged: vi.fn(), getRegions: vi.fn(), listHidden: vi.fn(), batchAction: vi.fn(), update: vi.fn() }));
vi.mock('../hooks/usePlateSuggestions', () => ({ usePlateSuggestions: () => ({ regions: ['品川', '湘南'], classes: ['300'], kanas: [], loading: false }) }));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../components/customer/IdDocumentIntakePanel', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  function IntakePanelStub({ onSettled }: { onSettled?: () => void }) {
    useEffect(() => { onSettled?.(); }, [onSettled]);
    return null;
  }
  return { default: IntakePanelStub };
});
vi.mock('../components/CustomerDetailModal', () => ({
  default: ({ customerId }: { customerId: number }) => <div data-testid="detail-stub" data-id={customerId} />,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import CustomerManagement from './CustomerManagement';

const rows = [
  { id: 1, name: '山田 太郎', plateNo: '1001', plateRegion: '品川', plateClass: '300', plateKana: 'あ' },
  { id: 2, name: '佐々木', plateNo: '1002' },
  { id: 3, name: '鈴木', plateNo: '1003' },
];
const page = (list: typeof rows) => ({ data: { list, total: list.length, totalPages: 1, hiddenCount: 0 } });

beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }, clear: () => storage.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', loginCode: 'clerk1' });
  useCustomerSearchStore.getState().resetAll();
  api.getAllPaged.mockResolvedValue(page(rows));
  api.advancedSearchPaged.mockResolvedValue(page(rows));
  api.getRegions.mockResolvedValue({ data: [] });
  api.listHidden.mockResolvedValue({ data: { list: [], total: 0, totalPages: 0 } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.setState({ role: null, loginCode: null }); });

const mount = () => render(
  <MemoryRouter initialEntries={['/customers']}>
    <Routes><Route path="/customers" element={<CustomerManagement />} /></Routes>
  </MemoryRouter>,
);
const trigger = () => document.querySelector<HTMLElement>('[data-plate-edit="1"]')!;

describe('一覧の車牌の窓: 閉じたら焦点は押した車牌へ', () => {
  beforeEach(() => {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
    api.update.mockResolvedValue({ data: {} });
  });

  it('🔴 保存した後（一覧を読み直した後）も BODY へ落ちない', async () => {
    mount();
    await screen.findByTestId('customer-row-1');
    await act(async () => { fireEvent.click(trigger()); });
    await act(async () => { fireEvent.click(within(screen.getByTestId('plate-detail-modal')).getByRole('button', { name: '湘南' })); });
    await act(async () => { fireEvent.click(screen.getByTestId('plate-detail-modal-save')); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'この内容で保存' })); });
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('plate-detail-modal')).toBeNull());
    await waitFor(() => expect(api.getAllPaged.mock.calls.length + api.advancedSearchPaged.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  const saveShonan = async () => {
    await act(async () => { fireEvent.click(trigger()); });
    await act(async () => { fireEvent.click(within(screen.getByTestId('plate-detail-modal')).getByRole('button', { name: '湘南' })); });
    await act(async () => { fireEvent.click(screen.getByTestId('plate-detail-modal-save')); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'この内容で保存' })); });
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
  };

  it('🔴 戻した後に別の欄へ移ってから一覧が読み直されても、焦点は車牌へ引き戻されない（#1451 A 意見・N7）', async () => {
    mount();
    await screen.findByTestId('customer-row-1');
    await saveShonan();
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    const query = screen.getByTestId('customer-query') as HTMLInputElement;
    act(() => { query.focus(); });
    // 読み直しは実際の通信のように少し遅れて・新しい配列で返す（同じ配列・即時だと React が状態の変化をまとめて消す）
    const later = () => new Promise(r => setTimeout(() => r(page(rows.map(x => ({ ...x })))), 10));
    api.getAllPaged.mockImplementation(later);
    api.advancedSearchPaged.mockImplementation(later);
    const before = api.getAllPaged.mock.calls.length + api.advancedSearchPaged.mock.calls.length;
    await act(async () => { fireEvent.change(query, { target: { value: '佐' } }); });
    await waitFor(() => expect(api.getAllPaged.mock.calls.length + api.advancedSearchPaged.mock.calls.length).toBeGreaterThan(before));
    await act(async () => { await new Promise(r => setTimeout(r, 600)); });
    expect(document.activeElement).toBe(query);
  });

  it('🔴 一覧の読み直し中は焦点を当てず、読み終わってから車牌へ戻す（#1451 A 意見・N5）', async () => {
    mount();
    await screen.findByTestId('customer-row-1');
    let finish!: () => void;
    const slow = () => new Promise(r => { finish = () => r(page(rows)); });
    api.getAllPaged.mockImplementation(slow);
    api.advancedSearchPaged.mockImplementation(slow);
    await saveShonan();
    await waitFor(() => expect(screen.queryByTestId('plate-detail-modal')).toBeNull());
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(document.activeElement).not.toBe(trigger());
    await act(async () => { finish(); });
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  it('取消でも押した車牌へ戻る', async () => {
    mount();
    await screen.findByTestId('customer-row-1');
    await act(async () => { fireEvent.click(trigger()); });
    await act(async () => { fireEvent.click(screen.getByTestId('plate-detail-modal-cancel')); });
    expect(screen.queryByTestId('plate-detail-modal')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(api.update).not.toHaveBeenCalled();
  });
});
