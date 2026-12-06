// @vitest-environment jsdom
// 商品管理の盤面の快捷键（裁定 234・既定のキーは無い）: 停止／再開・統合…・削除。どれも右欄で開いている商品に効く。
// 削除は確認の浮き層を開くだけ（裁定 113 の毎回確認は変えない）。商品を開いていなければ何もせず一行で言う。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProductBoardPanel from './ProductBoardPanel';
import { useProductStore } from '../../stores/useProductStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { uiPrefsApi } from '../../api/uiPrefs';
import { translate } from '../../i18n';
import type { Product, ProductCategory } from '../../types';

const productApi = vi.hoisted(() => ({
  getAllIncludeInactive: vi.fn(), usageCounts: vi.fn(), update: vi.fn(), delete: vi.fn(), activate: vi.fn(), deactivate: vi.fn(),
  getPriceHistory: vi.fn(), importI18n: vi.fn(), create: vi.fn(), batchUpdatePrices: vi.fn(), batchMoveCategory: vi.fn(), savePriceGrid: vi.fn(),
  mergePreview: vi.fn(), mergeInto: vi.fn(), getPriceHistoryBetween: vi.fn(), getById: vi.fn(), getProductChangesBetween: vi.fn(),
}));
vi.mock('../../api/products', () => ({ productApi }));
vi.mock('../../api/priceCenter', () => ({ priceCenterApi: { getProductPriceRelations: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../../api/slips', () => ({ slipApi: { salePriceReferences: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../../api/categories', () => ({ categoryApi: { create: vi.fn(), update: vi.fn(), deactivate: vi.fn(), reorder: vi.fn() } }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: vi.fn(), put: vi.fn() } }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const ja = (key: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ja-JP', key, p);
const cat: ProductCategory = { id: 1, name: '鉄類', displayOrder: 1, color: '#475569', icon: '', isActive: true, productCount: 2 };
const iron = { id: 1, name: '鉄くず', category: '鉄類', unitPrice: 44, dustRate: 5, unit: 'kg', priceDirection: 'flat', isActive: true } as Product;
const tank = { id: 2, name: 'タンク', category: '鉄類', unitPrice: 25, dustRate: 0, unit: 'kg', priceDirection: 'flat', isActive: true } as Product;

const saved = { version: 1, bindings: { toggleActive: 'F6', merge: 'F7', delete: 'F8', openHistory: 'F9', nextPrice: 'F10' } };

beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorName: '大王' });
  useProductStore.setState({ products: [iron, tank], categories: [cat], fetchProducts: vi.fn(), fetchCategories: vi.fn() });
  productApi.getAllIncludeInactive.mockResolvedValue({ data: [iron, tank] });
  productApi.usageCounts.mockResolvedValue({ data: { 1: 312 } });
  productApi.deactivate.mockResolvedValue({ data: {} });
  productApi.getPriceHistory.mockResolvedValue({ data: [] });
  productApi.getPriceHistoryBetween.mockResolvedValue({ data: [] });
  productApi.getProductChangesBetween.mockResolvedValue({ data: [] });
  vi.mocked(uiPrefsApi.get).mockResolvedValue(saved as never);
  vi.mocked(uiPrefsApi.put).mockResolvedValue({ data: { updatedAt: '' } } as never);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const press = (key: string) => fireEvent.keyDown(window, { key, code: key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false });
const mount = async () => {
  render(<MemoryRouter><ProductBoardPanel /></MemoryRouter>);
  fireEvent.click(screen.getByTestId('view-board'));
  await waitFor(() => expect(uiPrefsApi.get).toHaveBeenCalledWith('productBoard.shortcuts'));
};
const pick = async (name: string) => fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }));

describe('盤面の快捷键', () => {
  it('商品を開いていなければ何もせず一行で言う', async () => {
    await mount();
    await screen.findByText('タンク');
    press('F6');
    expect(productApi.deactivate).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(ja('productBoard.shortcuts.pick'), expect.anything());
  });

  it('削除は確認を開くだけ（使った商品なら開かない）・統合は窓を開く・停止は開いている商品に効く', async () => {
    await mount();
    await pick('タンク');
    await screen.findByText(ja('productBoard.del'));
    press('F8');
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(productApi.delete).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: ja('productBoard.cancel') }));

    await pick('鉄くず');
    press('F8');
    expect(screen.queryByRole('alertdialog')).toBeNull();

    press('F7');
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(ja('mergeDlg.title', { n: '鉄くず' }))).toBeTruthy();
    // 窓（aria-modal）が出ている間は停止のキーも効かない
    press('F6');
    expect(productApi.deactivate).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: ja('productBoard.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    press('F6');
    await waitFor(() => expect(productApi.deactivate).toHaveBeenCalledWith(1));
  });

  it('価格の欄へ跳ぶ・打っている格の調価履歴を開く（裁定 299）', async () => {
    await mount();
    await screen.findByText('タンク');
    const price = (n: string) => screen.getByLabelText(ja('productBoard.cardPrice', { n }));
    press('F10');
    expect(document.activeElement).toBe(price('タンク')); // 盤面の順はタンク→鉄くず
    press('F10');
    expect(document.activeElement).toBe(price('鉄くず'));
    press('F9');
    expect(await screen.findByRole('heading', { level: 3, name: '鉄くず' })).toBeTruthy();
    expect(screen.getByTestId('pb-pane-tab-history').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(price('鉄くず')); // 右欄が焦点を奪わない
  });

  it('操作員は統合のキーを押しても窓を開かない', async () => {
    useAuthStore.setState({ role: 'OPERATOR', operatorName: '店員' });
    await mount();
    await pick('タンク');
    press('F7');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('「⌨ ショートカット」で本人が録る窓が開く（既定のキーは無い）', async () => {
    vi.mocked(uiPrefsApi.get).mockResolvedValue(null as never);
    await mount();
    fireEvent.click(screen.getByText(ja('productBoard.shortcuts.open')));
    const dialog = await screen.findByTestId('page-shortcut-settings');
    expect(within(dialog).getByTestId('page-shortcut-rec-merge').textContent).toBe('未設定');
    expect(within(dialog).getByText(ja('productBoard.shortcuts.scope'))).toBeTruthy();
  });
});
