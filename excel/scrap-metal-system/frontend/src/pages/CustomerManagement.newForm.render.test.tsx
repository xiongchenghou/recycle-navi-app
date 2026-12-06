// @vitest-environment jsdom
//
// 顧客管理の 新規顧客／顧客編集 の窓（大王 2026-10-25 客户页改版 ⑧・草稿 D）。
// 欄の部品（登録形式・車番の 4 格）は顧客詳細の編集と共用（components/customer/CustomerProfileFields）。
// 登録形式の書き方は顧客詳細と同じ約束: 新規は値そのまま、編集は変えたときだけ専用の意図フラグ。
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor, within } from '@testing-library/react';

const customerApi = {
  getAllPaged: vi.fn(),
  advancedSearchPaged: vi.fn(),
  getRegions: vi.fn(),
  getPlateRegions: vi.fn(),
  getDetail: vi.fn(),
  getTransactions: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  updatePhoto: vi.fn(),
  delete: vi.fn(),
  idThumbs: vi.fn(),
};

vi.mock('../api/customers', () => ({
  customerApi: new Proxy({}, {
    get: (_t, key: string) => (...a: unknown[]) =>
      (customerApi as Record<string, (...x: unknown[]) => unknown>)[key](...a),
  }),
}));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../components/customer/CustomerMergeWizard', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

import { MemoryRouter } from 'react-router-dom';
import CustomerManagement from './CustomerManagement';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { resetLayerStack } from '../utils/layerStack';
import '../components/ui/selectFieldTesting';

const CUSTOMER = {
  id: 7, region: '架空', plateNo: '1234', plateRegion: '架空', plateClass: '300', plateKana: 'あ',
  name: '架空 太郎', nameKana: '', features: '', address: '', birthDate: '', idDocumentNo: '',
  idDocumentCopied: false,
};

const DETAIL = {
  ...CUSTOMER, createdAt: null, lastTransactionAt: null, tags: null,
  totalTransactions: 0, totalAmount: 0, totalWeight: 0,
  firstTransactionDate: null, lastTransactionDate: null,
  topProducts: [], monthlyTrend: [], productComposition: [],
};

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

beforeEach(() => {
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useCustomerSearchStore.getState().resetAll();
  for (const fn of Object.values(customerApi)) fn.mockReset();
  customerApi.getAllPaged.mockResolvedValue({ data: { list: [CUSTOMER], total: 1, totalPages: 1 } });
  customerApi.advancedSearchPaged.mockResolvedValue({ data: { list: [CUSTOMER], total: 1, totalPages: 1 } });
  customerApi.getRegions.mockResolvedValue({ data: [] });
  customerApi.getPlateRegions.mockResolvedValue({ data: [] });
  customerApi.getDetail.mockResolvedValue({ data: DETAIL });
  customerApi.getTransactions.mockResolvedValue({ data: { list: [], total: 0 } });
  customerApi.update.mockResolvedValue({ data: {} });
  customerApi.idThumbs.mockResolvedValue({ data: [] });
});

afterEach(cleanup);

/** ブラウザの戻る。React Router から見れば `navigate(-1)` と同じもの */

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/customers']}>
      <CustomerManagement />
    </MemoryRouter>,
  );
}

const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
/** v10（裁定 170）: 行の操作はいつも見える「⋯」の中（hover だけの釦は無い） */
async function openRowAction(item: 'detail' | 'edit', index = 0) {
  const menus = await screen.findAllByTestId(/^customer-row-menu-\d+$/);
  await act(async () => { fireEvent.click(menus[index]); });
  await act(async () => { fireEvent.click(screen.getByTestId(`customer-row-${item}`)); });
}

describe('新規顧客／顧客編集の窓（草稿 D・顧客詳細の編集と同じ欄）', () => {
  it('左に車番の面と写真、右に 登録形式・氏名・車番の 4 格。車番の番号へ最初に入る', async () => {
    renderPage();
    await screen.findAllByTestId(/^customer-row-menu-\d+$/);
    await click(screen.getByRole('button', { name: /新規登録/ }));
    const form = screen.getByRole('dialog', { name: '新規顧客登録' });
    expect(within(form).getByTestId('customer-form-aside')).toBeTruthy();
    expect(within(form).getByTestId('plate-edit-grid')).toBeTruthy();
    expect(within(form).getByTestId('customer-kind-select')).toBeTruthy();
    expect(document.activeElement).toBe(within(form).getByPlaceholderText('1234'));
  });

  it('新規: 登録形式は選んだ値をそのまま送る・選ばなければ null（推定に任せる）', async () => {
    customerApi.create.mockResolvedValue({ data: { id: 99 } });
    renderPage();
    await screen.findAllByTestId(/^customer-row-menu-\d+$/);
    await click(screen.getByRole('button', { name: /新規登録/ }));
    const form = screen.getByRole('dialog', { name: '新規顧客登録' });
    fireEvent.change(within(form).getByPlaceholderText('1234'), { target: { value: '5678' } });
    fireEvent.change(within(form).getByLabelText(/顧客名/), { target: { value: '架空 商事' } });
    fireEvent.change(within(form).getByTestId('customer-kind-select'), { target: { value: 'CORPORATE' } });
    await click(within(form).getByRole('button', { name: /保存/ }));
    await waitFor(() => expect(customerApi.create).toHaveBeenCalledTimes(1));
    const payload = customerApi.create.mock.calls[0][0];
    expect(payload).toMatchObject({ plateNo: '5678', name: '架空 商事', customerKind: 'CORPORATE' });
    expect(payload).not.toHaveProperty('customerKindUpdate');
  });

  it('🔴 編集: 登録形式を触らなければ customerKindUpdate を送らない（人の印を黙って消さない）', async () => {
    renderPage();
    await openRowAction('edit');
    const form = await screen.findByRole('dialog', { name: '顧客編集' });
    await click(within(form).getByRole('button', { name: /保存/ }));
    await waitFor(() => expect(customerApi.update).toHaveBeenCalledTimes(1));
    const payload = customerApi.update.mock.calls[0][1];
    expect(payload).not.toHaveProperty('customerKindUpdate');
    expect(payload).not.toHaveProperty('customerKind');
  });

  it('編集: 変えたときだけ専用の意図フラグで送る', async () => {
    renderPage();
    await openRowAction('edit');
    const form = await screen.findByRole('dialog', { name: '顧客編集' });
    fireEvent.change(within(form).getByTestId('customer-kind-select'), { target: { value: 'SOLE_PROPRIETOR' } });
    await click(within(form).getByRole('button', { name: /保存/ }));
    await waitFor(() => expect(customerApi.update).toHaveBeenCalledTimes(1));
    expect(customerApi.update.mock.calls[0][1]).toMatchObject({ customerKindUpdate: true, customerKind: 'SOLE_PROPRIETOR' });
  });
});
