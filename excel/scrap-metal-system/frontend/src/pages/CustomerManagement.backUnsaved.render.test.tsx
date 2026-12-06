// @vitest-environment jsdom
//
// 🔴 **打ちかけの入力を、閉じ方によって黙って捨てない。**
//
// この画面には未保存の入力を抱える層が 2 つある:
//
// | 層 | 中身 | 直す前の姿 |
// |---|---|---|
// | `customers:detail` | 顧客ページ（`CustomerDetailModal`）の車番・住所・特徴メモ | 子が `requestLeave` で守っているのに、**戻るだけ**が宿主の `setDetailCustomerId(null)` で確認を追い越していた |
// | `customers:edit` | 顧客の追加/編集フォーム | Escape・×・背景クリック・戻るの **4 本とも**守りが無く、無言で消えていた |
//
// Escape 側の同じ穴は #225 で取引履歴だけ塞いだ。こちらは戻る側と編集フォーム。
//
// ## 陽性対照（この断言が本当に壊れを捕まえることの確認・2026-09-20 実測）
//
// 変異を入れて**赤くなること**を確かめてある:
//   A) 宿主の `onClose` を `() => setDetailCustomerId(null)` に戻す → 顧客ページの本が赤
//   B) `requestCloseEdit()` を `setShowModal(false)` に戻す → 編集フォームの本が赤（4 本）
//   C) `closeRequestRef={...}` を渡し忘れる → 顧客ページの本が赤
//      （宿主には「受話口が空なら素直に閉じる」兜底が在る。C はその兜底が
//        <b>穴を黙って再開しない</b>ことの確認 —— 渡し忘れたら気付ける）
// どれでも「未保存が無ければ素直に閉じる」母数の本は緑のまま通る。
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

import { MemoryRouter, useNavigate } from 'react-router-dom';
import CustomerManagement from './CustomerManagement';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { resetLayerStack } from '../utils/layerStack';

// ⚠️ 1 本あたり 1〜2 秒、ページ全体を描き直すので CPU を食う（顧客ページを開くまで約 350ms・戻る 1 回で約 250ms・
//    2026-11-01 実測）。待ち切れずに止まっているのではなく、混んだ機械では既定の 5 秒を越える
//    （32 並走 × 2 輪で TransactionHistory の「断った戻る」が 32 回中 16 回 5 秒で赤）。本当に止まれば 20 秒で落ちる
vi.setConfig({ testTimeout: 20000 });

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
function BackButton() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>ブラウザの戻る</button>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/customers']}>
      <BackButton />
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
const goBack = () => fireEvent.click(screen.getByRole('button', { name: 'ブラウザの戻る' }));
const confirmDialog = () => screen.queryByRole('dialog', { name: '未保存の入力があります' });

describe('顧客管理: 閉じ方で打ちかけを捨てない', () => {
  // ===== 顧客ページ（customers:detail）=====

  /** 一覧 → 顧客ページを開く */
  async function openDetail() {
    renderPage();
    await openRowAction('detail');
    return screen.findByRole('dialog', { name: '顧客詳細' });
  }

  it('母数: 未保存が無ければ、戻るは顧客ページを閉じる', async () => {
    await openDetail();
    goBack();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客詳細' })).toBeNull();
    });
  });

  it('🔴 未保存の車番があるときの戻るは、確認を出して顧客ページを残す', async () => {
    const dialog = await openDetail();
    // 2026-10-25 から只読が既定。「編集」を押して整块で直す（車番は編集中だけ入力欄）
    // ⚠️ `PlateEditRow` はマウント時にも同期効果が走って打った値を差し戻す。
    //    落ち着くまで打ち直す（詳しくは TransactionHistory.backUnsaved.test.tsx の注釈）
    //    釦も車番の欄も顧客詳細が届いてから出るので find で待つ（getBy だと混んだ機械でだけ落ちる）
    await click(await within(dialog).findByTestId('customer-edit'));
    const input = await within(dialog).findByPlaceholderText('1234') as HTMLInputElement;
    await waitFor(() => {
      fireEvent.change(input, { target: { value: '8888' } });
      expect(input.value).toBe('8888');
    });

    goBack();

    await waitFor(() => { expect(confirmDialog()).not.toBeNull(); });
    expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();
    expect((within(screen.getByRole('dialog', { name: '顧客詳細' })).getByPlaceholderText('1234') as HTMLInputElement).value).toBe('8888');
    expect(customerApi.update).not.toHaveBeenCalled();
  });

  // ===== 編集フォーム（customers:edit）=====

  /** 一覧 → 編集フォームを開いて、名前を打ちかけにする */
  async function openEditAndType() {
    renderPage();
    await openRowAction('edit');
    const form = await screen.findByRole('dialog', { name: '顧客編集' });
    fireEvent.change(within(form).getByDisplayValue('架空 太郎'), { target: { value: '架空 太郎（打ちかけ）' } });
    return form;
  }

  it('母数: 何も打っていなければ、キャンセルは確認を出さずに閉じる', async () => {
    renderPage();
    await openRowAction('edit');
    const form = await screen.findByRole('dialog', { name: '顧客編集' });

    await click(within(form).getByRole('button', { name: 'キャンセル' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客編集' })).toBeNull();
    });
    expect(confirmDialog()).toBeNull();
  });

  it('🔴 打ちかけのままキャンセルを押すと、確認を出してフォームを残す', async () => {
    const form = await openEditAndType();
    await click(within(form).getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => { expect(confirmDialog()).not.toBeNull(); });
    expect(screen.queryByRole('dialog', { name: '顧客編集' })).not.toBeNull();
  });

  it('🔴 打ちかけのまま Escape を押しても、確認を出してフォームを残す', async () => {
    const form = await openEditAndType();
    // ⚠️ 編集モーダルの Escape は覆いの `onKeyDown`（React の合成イベント）で受ける。
    //    document へ撃っても届かないので、モーダルの中から撃つ
    fireEvent.keyDown(form, { key: 'Escape' });
    await waitFor(() => { expect(confirmDialog()).not.toBeNull(); });
    expect(screen.queryByRole('dialog', { name: '顧客編集' })).not.toBeNull();
  });

  it('🔴 打ちかけのまま戻るを押しても、確認を出してフォームを残す', async () => {
    await openEditAndType();
    goBack();
    await waitFor(() => { expect(confirmDialog()).not.toBeNull(); });
    expect(screen.queryByRole('dialog', { name: '顧客編集' })).not.toBeNull();
  });

  it('確認で「破棄して移動」を選べば閉じる（＝閉じ込められない）', async () => {
    const form = await openEditAndType();
    await click(within(form).getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => { expect(confirmDialog()).not.toBeNull(); });

    await click(screen.getByRole('button', { name: '破棄して移動' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客編集' })).toBeNull();
    });
    expect(confirmDialog()).toBeNull();
  });
});
