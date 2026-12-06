// @vitest-environment jsdom
// 商品管理の盤面（大王 2026-10-22・草稿 v3）。裁定② 削除は使ったことの無い商品だけ・裁定③ Enter で保存＋8 秒の元に戻す＋打ち間違いの黄色。
// 旧 ProductListPanel の 4 本（削除の文言・固定控除と関連価格・多言語品名・翻訳 CSV）が守っていたことも、ここで盤面に対して守る。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProductBoardPanel from './ProductBoardPanel';
import PageHeader from '../PageHeader';
import { useProductStore } from '../../stores/useProductStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { translate } from '../../i18n';
import type { Product, ProductCategory } from '../../types';
import boardSource from './ProductBoardPanel.tsx?raw';
import priceManagementSource from '../../pages/PriceManagement.tsx?raw';
import backButtonSource from '../BackButton.tsx?raw';
import layoutSource from '../Layout.tsx?raw';
import mobileNavSource from '../MobileBottomNav.tsx?raw';
import mainSource from '../../main.tsx?raw';
import recoveryDialogSource from '../counter/CounterRecoveryDialog.tsx?raw';
import modalSource from '../ui/Modal.tsx?raw';

const productApi = vi.hoisted(() => ({
  getAllIncludeInactive: vi.fn(), usageCounts: vi.fn(), update: vi.fn(), delete: vi.fn(), activate: vi.fn(), deactivate: vi.fn(),
  getPriceHistory: vi.fn(), getPriceHistoryBetween: vi.fn(), importI18n: vi.fn(), create: vi.fn(), batchUpdatePrices: vi.fn(), batchMoveCategory: vi.fn(), savePriceGrid: vi.fn(),
  mergePreview: vi.fn(), mergeInto: vi.fn(), getById: vi.fn(), getProductChangesBetween: vi.fn(),
}));
const priceCenterApi = vi.hoisted(() => ({
  getProductPriceRelations: vi.fn(), saveProductPriceRelation: vi.fn(), deleteProductPriceRelation: vi.fn(),
}));
const slipApi = vi.hoisted(() => ({ salePriceReferences: vi.fn() }));
vi.mock('../../api/products', () => ({ productApi }));
vi.mock('../../api/priceCenter', () => ({ priceCenterApi }));
vi.mock('../../api/slips', () => ({ slipApi }));
vi.mock('../../api/categories', () => ({ categoryApi: { create: vi.fn(), update: vi.fn(), deactivate: vi.fn(), reorder: vi.fn() } }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const ja = (key: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ja-JP', key, p);
const cat: ProductCategory = { id: 1, name: '鉄類', displayOrder: 1, color: '#475569', icon: '', isActive: true, productCount: 2 };
const cat2: ProductCategory = { id: 2, name: '銅類', displayOrder: 2, color: '#b45309', icon: '', isActive: true, productCount: 0 };
const iron = { id: 1, name: '鉄くず', category: '鉄類', unitPrice: 44, dustRate: 5, unit: 'kg', priceDirection: 'flat', isActive: true, nameEn: 'Scrap iron', nameVi: null, nameZh: '废铁' } as unknown as Product;
const tank = { id: 2, name: 'タンク', category: '鉄類', unitPrice: 25, dustRate: 0, defaultWeightDeduction: 10, unit: 'kg', priceDirection: 'flat', isActive: true } as Product;

let products: Product[];
beforeEach(() => {
  vi.clearAllMocks();
  products = [iron, tank];
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorName: '大王' });
  useProductStore.setState({ products, categories: [cat, cat2], fetchProducts: vi.fn(), fetchCategories: vi.fn() });
  productApi.getAllIncludeInactive.mockImplementation(async () => ({ data: products }));
  productApi.usageCounts.mockResolvedValue({ data: { 1: 312 } });
  productApi.update.mockResolvedValue({ data: {} });
  productApi.getPriceHistory.mockResolvedValue({ data: [] });
  productApi.getPriceHistoryBetween.mockResolvedValue({ data: [] });
  // カードの保存の前に今の値を読む（別の人が先に直していないか・裁定 299）。既定は盤面と同じ値
  productApi.getById.mockImplementation(async (id: number) => ({ data: products.find(p => p.id === id) }));
  productApi.getProductChangesBetween.mockResolvedValue({ data: [] });
  priceCenterApi.getProductPriceRelations.mockResolvedValue({ data: [] });
  priceCenterApi.saveProductPriceRelation.mockResolvedValue({ data: {} });
  slipApi.salePriceReferences.mockResolvedValue({ data: [] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** 既定は分類盤面（裁定 299〔仮番〕＝155 の「既定は価格表」を覆す）。価格表の試験は「価格表」へ切り替えてから */
const mount = () => render(<MemoryRouter><ProductBoardPanel /></MemoryRouter>);
const toGrid = () => fireEvent.click(screen.getByTestId('view-grid'));
const mountGrid = () => {
  const r = mount();
  toGrid();
  return r;
};
/** 品名を押す（右欄は調価履歴で開く）だけ */
async function openByName(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }));
}
/** 品名を押して右欄を「修改」へ。編集欄の試験の入口 */
async function pick(name: string) {
  await openByName(name);
  const tab = screen.queryByTestId('pb-pane-tab-edit');
  if (tab) fireEvent.click(tab);
}
const buyInput = () => screen.getByLabelText(ja('productBoard.f_buy')) as HTMLInputElement;
/** 最後に出た「元に戻す」付きの toast の action を押す */
const pressUndo = () => {
  const call = [...toast.mock.calls].reverse().find((c: unknown[]) => (c[1] as { action?: unknown } | undefined)?.action);
  (call![1] as { action: { onClick: () => void } }).action.onClick();
};

describe('盤面: 分類ごとに並べ、押した商品を右で直す', () => {
  it('分類の見出しの下にカードが並び、未選択の右欄は案内を出す', async () => {
    mount();
    expect(await screen.findByText('鉄くず')).toBeTruthy();
    expect(screen.getByText('タンク')).toBeTruthy();
    expect(screen.getByRole('region', { name: '鉄類' })).toBeTruthy();
    expect(screen.getByText(ja('productBoard.pick'))).toBeTruthy();
    // バッジ: ダスト率と固定控除
    expect(screen.getByText('5%')).toBeTruthy();
    expect(screen.getByText('−10kg')).toBeTruthy();
  });
});

describe('裁定③ 値段は Enter で保存・8 秒の元に戻す・打ち間違いは黄色', () => {
  it('Enter で買値だけを送り、元に戻すは前の値を理由つきで送り直す', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    fireEvent.keyDown(buyInput(), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { unitPrice: 46, changeSource: 'BOARD' }, '大王'));
    expect(toast).toHaveBeenCalledWith(ja('productBoard.saved', { n: '鉄くず', a: '44', b: '46' }), expect.objectContaining({ duration: 8000 }));
    pressUndo();
    await waitFor(() => expect(productApi.update).toHaveBeenLastCalledWith(1, { unitPrice: 44, changeReason: ja('productBoard.undoReason'), changeSource: 'UNDO' }, '大王'));
  });

  it('±30% を超える値は保存せず黄色で確かめ、もう一度 Enter で保存する', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '60' } });
    fireEvent.keyDown(buyInput(), { key: 'Enter' });
    expect(await screen.findByText(ja('productBoard.typoQ', { a: '44', b: '60' }))).toBeTruthy();
    expect(productApi.update).not.toHaveBeenCalled();
    fireEvent.keyDown(buyInput(), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { unitPrice: 60, changeSource: 'BOARD' }, '大王'));
  });

  it('黄色のまま Esc なら送らない', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '440' } });
    fireEvent.keyDown(buyInput(), { key: 'Enter' });
    expect(await screen.findByText(ja('productBoard.typoWhy'))).toBeTruthy();
    fireEvent.keyDown(buyInput(), { key: 'Escape' });
    expect(screen.queryByText(ja('productBoard.typoWhy'))).toBeNull();
    expect(productApi.update).not.toHaveBeenCalled();
  });
});

describe('裁定② 削除は使ったことの無い商品だけ・停止はすぐ効いて戻せる', () => {
  it('伝票で使った商品の削除は灰色で、件数つきの理由と「統合」の案内を言う', async () => {
    mount();
    await pick('鉄くず');
    await waitFor(() => expect((screen.getByRole('button', { name: ja('productBoard.del') }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByTestId('pb-action-reason').textContent).toBe(ja('productBoard.delNoMerge', { n: '312' }));
  });

  it('使っていない商品は毎回確かめてから消す', async () => {
    productApi.delete.mockResolvedValue({ data: {} });
    mount();
    await pick('タンク');
    const del = await screen.findByRole('button', { name: ja('productBoard.del') });
    await waitFor(() => expect((del as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(del);
    expect(productApi.delete).not.toHaveBeenCalled();
    expect(screen.getByText(ja('productBoard.delQ', { n: 'タンク' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.doDel') }));
    await waitFor(() => expect(productApi.delete).toHaveBeenCalledWith(2));
  });

  it('操作員には削除も統合もさせない（理由を言う）・停止は押せる', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    mount();
    await pick('タンク');
    expect(await screen.findByText(ja('productBoard.delAdmin'))).toBeTruthy();
    expect((screen.getByRole('button', { name: ja('productBoard.merge') }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: ja('productBoard.stop') }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('停止はすぐ送り、元に戻すで再開を送る', async () => {
    productApi.deactivate.mockResolvedValue({ data: {} });
    productApi.activate.mockResolvedValue({ data: {} });
    mount();
    await pick('タンク');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.stop') }));
    await waitFor(() => expect(productApi.deactivate).toHaveBeenCalledWith(2));
    pressUndo();
    await waitFor(() => expect(productApi.activate).toHaveBeenCalledWith(2));
  });
});

describe('固定控除 kg と関連価格（09-29 の規則は盤面でも同じ）', () => {
  it('固定控除 kg を Enter で直すと defaultWeightDeduction だけを送る', async () => {
    mount();
    await pick('タンク');
    const kg = screen.getByLabelText(ja('productBoard.f_kg'));
    fireEvent.change(kg, { target: { value: '8' } });
    fireEvent.keyDown(kg, { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { defaultWeightDeduction: 8, changeSource: 'BOARD' }));
    expect(priceCenterApi.saveProductPriceRelation).not.toHaveBeenCalled();
  });

  it('🔴 売りの控除 % を Enter で直すと saleDeductionRate だけを送る（A 査読 #1081: 送らなくても緑だった）', async () => {
    mount();
    await pick('鉄くず');
    const rate = screen.getByLabelText(ja('productBoard.f_saleRate'));
    fireEvent.change(rate, { target: { value: '1' } });
    fireEvent.keyDown(rate, { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { saleDeductionRate: 1, changeSource: 'BOARD' }));
  });

  it('🔴 売りの控除 % も未保存に数え、ダストと一緒に「保存」1 回で送る（#1081 合流後）', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_saleRate')), { target: { value: '1' } });
    expect(screen.getByTestId('pb-dot-saleRate').className).toContain('bg-[#0071e3]');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_dust')), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.saveAll') }));
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { saleDeductionRate: 1, dustRate: 3, changeSource: 'BOARD' }));
    expect(productApi.update).toHaveBeenCalledTimes(1);
  });

  it('連動中の商品は買値を打たせず、基準と差額を出す', async () => {
    priceCenterApi.getProductPriceRelations.mockResolvedValue({ data: [{ id: 9, dependentProductId: 2, baseProductId: 1, fixedDelta: -19 }] });
    mount();
    await pick('タンク');
    expect(await screen.findByText(ja('productBoard.relAuto', { r: '鉄くず −19' }))).toBeTruthy();
    expect(screen.queryByLabelText(ja('productBoard.f_buy'))?.tagName).not.toBe('INPUT');
  });

  it('固定控除を直して元に戻したら、欄も戻った値を出す（もう一度 Enter で直した値を送り直さない）', async () => {
    mount();
    await pick('タンク');
    const kg = screen.getByLabelText(ja('productBoard.f_kg')) as HTMLInputElement;
    fireEvent.change(kg, { target: { value: '20' } });
    products = [iron, { ...tank, defaultWeightDeduction: 20 }];
    fireEvent.keyDown(kg, { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { defaultWeightDeduction: 20, changeSource: 'BOARD' }));
    products = [iron, tank];
    pressUndo();
    await waitFor(() => expect(productApi.update).toHaveBeenLastCalledWith(2, expect.objectContaining({ defaultWeightDeduction: 10 })));
    await waitFor(() => expect((screen.getByLabelText(ja('productBoard.f_kg')) as HTMLInputElement).value).toBe('10'));
  });
});

describe('写入の接線（A 審査 10-23：売値と連動の 4 本は送る中身まで守る）', () => {
  const saleInput = () => screen.getByLabelText(ja('productBoard.f_sale')) as HTMLInputElement;

  it('売値を空にして Enter なら clearSalePrice を送る（null の salePrice は後端で「変更なし」になり消えない）', async () => {
    products = [{ ...iron, salePrice: 60 } as Product, tank];
    useProductStore.setState({ products });
    mount();
    await pick('鉄くず');
    await waitFor(() => expect(saleInput().value).toBe('60'));
    fireEvent.change(saleInput(), { target: { value: '' } });
    fireEvent.keyDown(saleInput(), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { clearSalePrice: true, changeSource: 'BOARD' }));
    expect(productApi.update).toHaveBeenCalledTimes(1);
  });

  it('売値は salePrice だけを送り、買値（unitPrice）には触れない', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(saleInput(), { target: { value: '50' } });
    fireEvent.keyDown(saleInput(), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { salePrice: 50, changeSource: 'BOARD' }));
    expect(productApi.update.mock.calls.every(c => !('unitPrice' in (c[1] as object)))).toBe(true);
  });

  it('「連動を外す」は連動の削除を送る', async () => {
    priceCenterApi.getProductPriceRelations.mockResolvedValue({ data: [{ id: 9, dependentProductId: 2, baseProductId: 1, fixedDelta: -19 }] });
    priceCenterApi.deleteProductPriceRelation.mockResolvedValue({ data: {} });
    mount();
    await pick('タンク');
    fireEvent.click(await screen.findByRole('button', { name: ja('productBoard.relOff') }));
    await waitFor(() => expect(priceCenterApi.deleteProductPriceRelation).toHaveBeenCalledWith(2));
    expect(priceCenterApi.saveProductPriceRelation).not.toHaveBeenCalled();
  });

  it('連動を選んで保存すると基準と差額を送る', async () => {
    mount();
    await pick('タンク');
    fireEvent.click(await screen.findByRole('button', { name: ja('productBoard.relLink') }));
    const base = screen.getByLabelText(ja('productBoard.relBase'));
    fireEvent.focus(base);
    fireEvent.change(base, { target: { value: '鉄くず' } });   // 打てば最初の一致が強調される
    fireEvent.keyDown(base, { key: 'Enter' });
    fireEvent.change(screen.getByLabelText(ja('productBoard.relDelta')), { target: { value: '-19' } });
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.saveAll') }));
    await waitFor(() => expect(priceCenterApi.saveProductPriceRelation).toHaveBeenCalledWith({ dependentProductId: 2, baseProductId: 1, fixedDelta: -19 }));
  });
});

describe('新規追加: 押した分類の「＋」で作る', () => {
  it('開いたまま別の分類の「＋」を押すと、分類とダスト率の初期値もその分類へ替わる', async () => {
    mount();
    await screen.findByText('鉄くず');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.addIn', { c: '鉄類' }) }));
    const sel = () => screen.getByLabelText(ja('productBoard.f_cat')) as HTMLSelectElement;
    expect(sel().value).toBe('鉄類');
    expect((screen.getByLabelText(ja('productBoard.f_dust')) as HTMLInputElement).value).toBe('5');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.addIn', { c: '銅類' }) }));
    await waitFor(() => expect(sel().value).toBe('銅類'));
    expect((screen.getByLabelText(ja('productBoard.f_dust')) as HTMLInputElement).value).toBe('0');
  });
});

describe('多言語品名と翻訳 CSV（10-12 の規則は盤面でも同じ）', () => {
  it('詳細で直した名前だけを送り、空にすると空文字を送る', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(ja('productBoard.more')) }));
    expect((screen.getByLabelText('英語名') as HTMLInputElement).value).toBe('Scrap iron');
    fireEvent.change(screen.getByLabelText('ベトナム語名'), { target: { value: 'Sắt vụn' } });
    fireEvent.change(screen.getByLabelText('中国語名'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.saveAll') }));
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { nameVi: 'Sắt vụn', nameZh: '', changeSource: 'BOARD' }));
  });

  it('翻訳 CSV の取込は管理者だけ', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    mount();
    await screen.findByText('鉄くず');
    expect(screen.queryByTestId('i18n-import-input')).toBeNull();
    cleanup();
    useAuthStore.setState({ role: 'ADMIN' });
    mount();
    await screen.findByText('鉄くず');
    expect(screen.getByTestId('i18n-import-input')).toBeTruthy();
  });
});

describe('保存釦と離れる前の確認（10-24 草稿 v1 XrMr5U1RTPJWKVECGmZRuo）', () => {
  const saveBtn = () => screen.getByRole('button', { name: ja('productBoard.saveAll') }) as HTMLButtonElement;
  const heading = () => screen.getByRole('heading', { level: 3 }).textContent;

  it('何も直していなければ灰色で押せず、直した瞬間に押せて「未保存」「前：」を出す', async () => {
    mount();
    await pick('鉄くず');
    expect(saveBtn().disabled).toBe(true);
    expect(screen.getByText(ja('productBoard.noChange'))).toBeTruthy();
    expect(screen.getByTestId('pb-was-buy').textContent).toBe('');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    expect(saveBtn().disabled).toBe(false);
    expect(screen.getByText(ja('productBoard.unsaved', { n: 1, list: ja('productBoard.d_buy') }))).toBeTruthy();
    expect(screen.getByTestId('pb-was-buy').textContent).toBe(ja('productBoard.was', { v: '¥44' }));
    expect(screen.getByTestId('pb-dot-buy').className).toContain('bg-[#0071e3]');
    expect(screen.getByTestId('pb-dot-dust').className).toContain('bg-transparent');
  });

  it('保存釦は直した欄を 1 回で送り、元に戻すも 1 回で全部戻す', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_dust')), { target: { value: '3' } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { unitPrice: 46, dustRate: 3, changeSource: 'BOARD' }, '大王'));
    expect(productApi.update).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(
      ja('productBoard.savedMany', { n: '鉄くず', list: `${ja('productBoard.d_buy')} ¥44 → ¥46・${ja('productBoard.d_dust')} 5 → 3` }),
      expect.objectContaining({ duration: 8000 }));
    pressUndo();
    await waitFor(() => expect(productApi.update).toHaveBeenLastCalledWith(1,
      { unitPrice: 44, changeReason: ja('productBoard.undoReason'), dustRate: 5, changeSource: 'UNDO' }, '大王'));
  });

  it('打ちかけのまま別の商品を押しても黙って消えない：聞いて、「保存しない」なら送らずに移る', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    await pick('タンク');
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain(ja('productBoard.leaveQ', { n: '鉄くず' }));
    expect(dlg.textContent).toContain(`${ja('productBoard.d_buy')} ¥44 → ¥46`);
    expect(heading()).toBe('鉄くず');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.leaveDiscard') }));
    await waitFor(() => expect(heading()).toBe('タンク'));
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('「保存して移る」は保存してから移る', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    await pick('タンク');
    fireEvent.click(await screen.findByRole('button', { name: ja('productBoard.leaveSave') }));
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { unitPrice: 46, changeSource: 'BOARD' }, '大王'));
    await waitFor(() => expect(heading()).toBe('タンク'));
  });

  it('「保存して移る」でも ±30% なら黄色を出して移らない', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '60' } });
    await pick('タンク');
    fireEvent.click(await screen.findByRole('button', { name: ja('productBoard.leaveSave') }));
    expect(await screen.findByText(ja('productBoard.typoWhy'))).toBeTruthy();
    expect(heading()).toBe('鉄くず');
    expect(buyInput().value).toBe('60');
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('Esc で戻れば打ちかけは残る', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    await pick('タンク');
    await screen.findByRole('alertdialog');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(heading()).toBe('鉄くず');
    expect(buyInput().value).toBe('46');
  });

  it('入力欄の外で ↓ を押しても、別の画面へのリンクを押しても聞く', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_kg')), { target: { value: '8' } });
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.leaveBack') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.click(screen.getByRole('link', { name: ja('productBoard.web') }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
  });

  it('価格管理の上のタブ（data-leave-guard）も止め、「保存しない」のあとで同じタブを押し直す', async () => {
    const onTab = vi.fn();
    render(<MemoryRouter><button type="button" data-leave-guard="" onClick={onTab}>競合価格</button><ProductBoardPanel /></MemoryRouter>);
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    fireEvent.click(screen.getByRole('button', { name: '競合価格' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(onTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.leaveDiscard') }));
    await waitFor(() => expect(onTab).toHaveBeenCalledTimes(1));
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('何も直していなければ聞かずに移る', async () => {
    mount();
    await pick('鉄くず');
    await pick('タンク');
    await waitFor(() => expect(heading()).toBe('タンク'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('保存釦の守り（A 審査 10-24 RETURN：生き残った変異を止める）', () => {
  const saveBtn = () => screen.getByRole('button', { name: ja('productBoard.saveAll') }) as HTMLButtonElement;
  const status = () => screen.getByRole('status').textContent;
  const linkTank = () => {
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.relLink') }));
    const base = screen.getByLabelText(ja('productBoard.relBase'));
    fireEvent.focus(base);
    fireEvent.change(base, { target: { value: '鉄くず' } });
    fireEvent.keyDown(base, { key: 'Enter' });
    fireEvent.change(screen.getByLabelText(ja('productBoard.relDelta')), { target: { value: '-19' } });
  };

  it('価格管理の上のタブは商品管理を開いている間だけ、別のタブに data-leave-guard を付ける', () => {
    expect(priceManagementSource).toContain("data-leave-guard={activeTab === 'products' && tab.key !== 'products' ? '' : undefined}");
  });

  it('裁定 111: 「前：」行は中身が無くても高さ h-4 を取り、税の理由欄は invisible で場所を取っておく', () => {
    expect(boardSource).toContain('data-testid={`pb-was-${f}`} className="mt-0.5 h-4 ');
    expect(boardSource).toContain("${isDirty('tax') ? '' : 'invisible'}");
  });

  it('連動だけ失敗したら「ほかの欄は保存しました」と言い、元に戻すは出さず、連動は未保存のまま残す', async () => {
    priceCenterApi.saveProductPriceRelation.mockRejectedValueOnce(new Error('boom'));
    mount();
    await pick('タンク');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_kg')), { target: { value: '8' } });
    linkTank();
    const loads = productApi.getAllIncludeInactive.mock.calls.length;
    fireEvent.click(saveBtn());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String), { description: ja('productBoard.restSaved') }));
    expect(productApi.update).toHaveBeenCalledWith(2, { defaultWeightDeduction: 8, changeSource: 'BOARD' });
    await waitFor(() => expect(productApi.getAllIncludeInactive.mock.calls.length).toBe(loads + 1));
    expect(toast.mock.calls.some((c: unknown[]) => (c[1] as { action?: unknown } | undefined)?.action)).toBe(false);
    expect(status()).toContain(ja('productBoard.d_rel'));
  });

  it('連動だけ失敗したら「保存して移る」でも移らない', async () => {
    priceCenterApi.saveProductPriceRelation.mockRejectedValueOnce(new Error('boom'));
    mount();
    await pick('タンク');
    linkTank();
    await pick('鉄くず');
    fireEvent.click(await screen.findByRole('button', { name: ja('productBoard.leaveSave') }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('タンク');
  });

  it('商品の更新が失敗したら連動は送らない', async () => {
    productApi.update.mockRejectedValueOnce(new Error('boom'));
    mount();
    await pick('タンク');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_kg')), { target: { value: '8' } });
    linkTank();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(priceCenterApi.saveProductPriceRelation).not.toHaveBeenCalled();
  });

  // A 審査 10-25（#1089 PASS 時の残り変異）: 読めない値は何も送らず、欄も「未保存」も残す
  it('売りの控除 % が 100 を超えたら送らずに知らせる（SALERATE-RANGE）', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_saleRate')), { target: { value: '101' } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(ja('productBoard.saleRateInvalid')));
    expect(productApi.update).not.toHaveBeenCalled();
    expect(screen.getByTestId('pb-dot-saleRate').className).toContain('bg-[#0071e3]');
  });

  it('ダスト率を空にしたら送らずに知らせる（DUST-EMPTY-OK）', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_dust')), { target: { value: '' } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(ja('productList.dustInvalid')));
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('連動の差額が読めなければ、ほかの欄も連動も送らない（PLAN-INVALID-OK）', async () => {
    mount();
    await pick('タンク');
    fireEvent.change(screen.getByLabelText(ja('productBoard.f_kg')), { target: { value: '8' } });
    linkTank();
    fireEvent.change(screen.getByLabelText(ja('productBoard.relDelta')), { target: { value: 'abc' } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(ja('productList.relation.deltaInvalid')));
    expect(productApi.update).not.toHaveBeenCalled();
    expect(priceCenterApi.saveProductPriceRelation).not.toHaveBeenCalled();
  });

  it('売値も ±30% を超えたら保存せず黄色で確かめ、もう一度 Enter で保存する', async () => {
    products = [{ ...iron, salePrice: 50 } as Product, tank];
    useProductStore.setState({ products });
    mount();
    await pick('鉄くず');
    const sale = screen.getByLabelText(ja('productBoard.f_sale')) as HTMLInputElement;
    await waitFor(() => expect(sale.value).toBe('50'));
    fireEvent.change(sale, { target: { value: '80' } });
    fireEvent.click(saveBtn());
    expect(await screen.findByText(ja('productBoard.typoWhy'))).toBeTruthy();
    expect(productApi.update).not.toHaveBeenCalled();
    fireEvent.keyDown(sale, { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(1, { salePrice: 80, changeSource: 'BOARD' }));
  });

  it('閉じる・再読込: 未保存のときだけ beforeunload を止める', async () => {
    mount();
    await pick('鉄くず');
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(buyInput(), { target: { value: '46' } });
    const dirty = new Event('beforeunload', { cancelable: true });
    const prevent = vi.spyOn(dirty, 'preventDefault');   // jsdom は returnValue だけでも止まるので、本命の preventDefault を見る
    window.dispatchEvent(dirty);
    expect(prevent).toHaveBeenCalled();
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('別の源のリンクと、いまと同じ場所へのリンクは止めない', async () => {
    const onOuter = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    const onSame = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(<MemoryRouter>
      <a href="https://example.com/x" onClick={onOuter}>外</a>
      <a href="/" onClick={onSame}>同じ</a>
      <ProductBoardPanel />
    </MemoryRouter>);
    await pick('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    fireEvent.click(screen.getByRole('link', { name: '外' }));
    fireEvent.click(screen.getByRole('link', { name: '同じ' }));
    expect(onOuter).toHaveBeenCalledTimes(1);
    expect(onSame).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('価格表（裁定 155〔仮番〕・草稿 XxEAFyLwKjwamDkekdNYAV）', () => {
  const cellOf = (key: string) => document.querySelector(`[data-key="${key}"]`) as HTMLElement;
  async function typeInto(key: string, value: string, enter = 'Enter') {
    fireEvent.click(cellOf(key));
    const input = cellOf(key).querySelector('input')!;
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: enter });
  }

  it('既定は価格表。直しても送らず、「保存 N 件」→ 対照 → 保存で開表時の値を expected に送る', async () => {
    mountGrid();
    await screen.findByTestId('price-grid');
    await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
    await typeInto('1:BUY', '４６');
    expect(cellOf('1:BUY').dataset.tone).toBe('edited');
    expect(productApi.update).not.toHaveBeenCalled();
    expect(productApi.savePriceGrid).not.toHaveBeenCalled();
    productApi.savePriceGrid.mockResolvedValue({ data: { saved: 1, conflicts: [] } });
    fireEvent.click(screen.getByTestId('grid-save'));
    fireEvent.click(await screen.findByTestId('grid-commit'));
    await waitFor(() => expect(productApi.savePriceGrid).toHaveBeenCalledWith([{ productId: 1, field: 'BUY', expected: 44, value: 46 }]));
  });

  it('保存は通ったが読み直しに失敗したら「保存できませんでした」と言わず、保存した件数と読み直せなかったことを出す（A 審査 10-27）', async () => {
    mountGrid();
    await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
    await typeInto('1:BUY', '46');
    productApi.savePriceGrid.mockResolvedValue({ data: { saved: 1, conflicts: [] } });
    productApi.getAllIncludeInactive.mockRejectedValueOnce(new Error('network'));
    fireEvent.click(screen.getByTestId('grid-save'));
    fireEvent.click(await screen.findByTestId('grid-commit'));
    await waitFor(() => expect(screen.getByTestId('grid-message').textContent).toContain('読み直せませんでした'));
    expect(screen.getByTestId('grid-message').textContent).toContain('1 件保存しました');
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('保存できませんでした'));
  });

  it('黄色（桁が変わる）は ✓ するまで保存できない', async () => {
    mountGrid();
    await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
    await typeInto('1:BUY', '440');
    expect(cellOf('1:BUY').dataset.tone).toBe('typo');
    fireEvent.click(screen.getByTestId('grid-save'));
    const commit = await screen.findByTestId('grid-commit') as HTMLButtonElement;
    expect(commit.disabled).toBe(true);
    fireEvent.click(screen.getByTestId('grid-dialog').querySelector('input[type=checkbox]')!);
    expect(commit.disabled).toBe(false);
  });

  it('他の人が先に変えた格は赤くして「誰 時刻 変更済・未保存」、打てない字は受けない', async () => {
    mountGrid();
    await waitFor(() => expect(cellOf('2:BUY')).toBeTruthy());
    await typeInto('2:BUY', 'abc');
    expect(cellOf('2:BUY').querySelector('input')).toBeTruthy();
    fireEvent.keyDown(cellOf('2:BUY').querySelector('input')!, { key: 'Escape' });
    await typeInto('2:BUY', '26');
    productApi.savePriceGrid.mockResolvedValue({ data: { saved: 0, conflicts: [{ productId: 2, field: 'BUY', current: 27, changedBy: '佐藤', changedAt: '2026-10-27T14:05:00' }] } });
    fireEvent.click(screen.getByTestId('grid-save'));
    fireEvent.click(await screen.findByTestId('grid-commit'));
    await waitFor(() => expect(cellOf('2:BUY').dataset.tone).toBe('conflict'));
    expect(screen.getAllByTestId('grid-delta').some(d => d.textContent?.includes('佐藤 14:05'))).toBe(true);
  });

  it('操作員は価格表を見るだけ（大王 10-28「价格表整张只有管理员能改」）：格は開かず、保存・一括は押せず、理由を出す', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    mountGrid();
    await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
    fireEvent.click(cellOf('1:BUY'));
    expect(cellOf('1:BUY').querySelector('input')).toBeNull();
    expect(screen.getByTestId('grid-message').textContent).toBe(ja('priceGrid.adminOnly'));
    expect((screen.getByTestId('grid-save') as HTMLButtonElement).disabled).toBe(true);
    const picks = screen.getByTestId('price-grid').querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect(picks.length).toBeGreaterThan(0);
    picks.forEach(c => expect(c.disabled).toBe(true));
    cleanup();
    useAuthStore.setState({ role: 'ADMIN' });
    mountGrid();
    await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
    fireEvent.click(cellOf('1:BUY'));
    expect(cellOf('1:BUY').querySelector('input')).toBeTruthy();
    expect(screen.getByTestId('grid-message').textContent).not.toBe(ja('priceGrid.adminOnly'));
  });

  it('未保存のまま「分類盤面」へ移ろうとすると聞く', async () => {
    mountGrid();
    await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
    await typeInto('1:BUY', '45');
    fireEvent.click(screen.getByTestId('view-board'));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByTestId('price-grid')).toBeTruthy();
  });
});

describe('裁定 126・155: どの離れ方でも未保存を黙って捨てない（審計 11-05）', () => {
  const cellOf = (key: string) => document.querySelector(`[data-key="${key}"]`) as HTMLElement;
  async function typeCell(key: string, value: string) {
    fireEvent.click(cellOf(key));
    const input = cellOf(key).querySelector('input')!;
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter' });
  }
  /** 価格表で格を 1 つ直し、右の編集欄も打ちかけにする */
  async function dirtyBoth() {
    await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
    await typeCell('2:BUY', '26');
    fireEvent.keyDown(cellOf('1:BUY').querySelector('input') ?? document.body, { key: 'Escape' });
    fireEvent.click(document.querySelector('[data-open-product][title="鉄くず"]')!);
    await waitFor(() => expect(screen.getByTestId('grid-overlay')).toBeTruthy());
    fireEvent.click(screen.getByTestId('pb-pane-tab-edit'));
    fireEvent.change(buyInput(), { target: { value: '46' } });
  }
  const dialog = () => screen.findByRole('alertdialog');
  const press = (key: Parameters<typeof ja>[0]) => fireEvent.click(screen.getByRole('button', { name: ja(key) }));

  describe('裁定 155 ⑦: 編集欄と価格表の両方が未保存', () => {
    const mountWithTab = (onTab: () => void) => {
      render(<MemoryRouter><button type="button" data-leave-guard="" onClick={onTab}>競合価格</button><ProductBoardPanel /></MemoryRouter>);
      toGrid();
    };

    it('編集欄を「保存して移る」と、移らずに価格表を聞き、「保存して移る」で両方送ってから移る', async () => {
      const onTab = vi.fn();
      productApi.savePriceGrid.mockResolvedValue({ data: { saved: 1, conflicts: [] } });
      mountWithTab(onTab);
      await dirtyBoth();
      fireEvent.click(screen.getByRole('button', { name: '競合価格' }));
      expect((await dialog()).textContent).toContain(ja('productBoard.leaveQ', { n: '鉄くず' }));
      press('productBoard.leaveSave');
      await waitFor(() => expect(productApi.update).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain(ja('priceGrid.leaveTitle', { n: 1 })));
      expect(onTab).not.toHaveBeenCalled();
      press('productBoard.leaveSave');
      await waitFor(() => expect(productApi.savePriceGrid).toHaveBeenCalledWith([{ productId: 2, field: 'BUY', expected: 25, value: 26 }]));
      await waitFor(() => expect(onTab).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('編集欄を「保存しない」でも価格表は聞く。そこで「保存しない」なら何も送らず移る', async () => {
      const onTab = vi.fn();
      mountWithTab(onTab);
      await dirtyBoth();
      fireEvent.click(screen.getByRole('button', { name: '競合価格' }));
      await dialog();
      press('productBoard.leaveDiscard');
      await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain(ja('priceGrid.leaveTitle', { n: 1 })));
      expect(onTab).not.toHaveBeenCalled();
      press('productBoard.leaveDiscard');
      await waitFor(() => expect(onTab).toHaveBeenCalledTimes(1));
      expect(productApi.update).not.toHaveBeenCalled();
      expect(productApi.savePriceGrid).not.toHaveBeenCalled();
    });

    it('2 度目の確認で「戻る」なら留まり、格も編集欄も打ったまま残る', async () => {
      const onTab = vi.fn();
      mountWithTab(onTab);
      await dirtyBoth();
      fireEvent.click(screen.getByRole('button', { name: '競合価格' }));
      await dialog();
      press('productBoard.leaveDiscard');
      await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain(ja('priceGrid.leaveTitle', { n: 1 })));
      press('productBoard.leaveBack');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(onTab).not.toHaveBeenCalled();
      expect(cellOf('2:BUY').dataset.tone).toBe('edited');
      expect(buyInput().value).toBe('46');
    });

    it('価格表の保存が他の人とぶつかったら移らない（赤い格を見せる）', async () => {
      const onTab = vi.fn();
      productApi.savePriceGrid.mockResolvedValue({ data: { saved: 0, conflicts: [{ productId: 2, field: 'BUY', current: 27, changedBy: '佐藤', changedAt: '2026-10-27T14:05:00' }] } });
      mountWithTab(onTab);
      await dirtyBoth();
      fireEvent.click(screen.getByRole('button', { name: '競合価格' }));
      await dialog();
      press('productBoard.leaveDiscard');
      await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain(ja('priceGrid.leaveTitle', { n: 1 })));
      press('productBoard.leaveSave');
      await waitFor(() => expect(cellOf('2:BUY').dataset.tone).toBe('conflict'));
      expect(onTab).not.toHaveBeenCalled();
    });

    it('欄の外を押して編集欄だけ閉じるときは、価格表のことは聞かない（表に留まるので消えない）', async () => {
      mountGrid();
      await dirtyBoth();
      fireEvent.click(screen.getByTestId('price-grid'));
      await dialog();
      press('productBoard.leaveDiscard');
      await waitFor(() => expect(screen.queryByTestId('grid-overlay')).toBeNull());
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(cellOf('2:BUY').dataset.tone).toBe('edited');
    });
  });

  describe('裁定 126: 別の頁へ（リンクではない離れ方）', () => {
    /** /a から /products へ入ったところ。本物の履歴（BrowserRouter）で試す */
    async function mountRouted() {
      window.history.replaceState(null, '', '/a');
      render(
        <BrowserRouter>
          <Routes>
            <Route path="/a" element={<Link to="/products">行く</Link>} />
            <Route path="/products" element={<><PageHeader title="商品管理" /><ProductBoardPanel /></>} />
          </Routes>
        </BrowserRouter>);
      fireEvent.click(screen.getByRole('link', { name: '行く' }));
      toGrid();
      await waitFor(() => expect(cellOf('1:BUY')).toBeTruthy());
      expect(window.location.pathname).toBe('/products');
    }
    const backButton = () => screen.getByRole('button', { name: ja('common.back') });

    it('価格表だけ未保存で見出しの「戻る」: 聞く・押す前の頁に留まる。「保存しない」でやっと戻り、もう聞かない', async () => {
      await mountRouted();
      await typeCell('1:BUY', '45');
      fireEvent.click(backButton());
      expect((await dialog()).textContent).toContain(ja('priceGrid.leaveTitle', { n: 1 }));
      expect(window.location.pathname).toBe('/products');
      press('productBoard.leaveDiscard');
      await waitFor(() => expect(window.location.pathname).toBe('/a'));
      await screen.findByRole('link', { name: '行く' });
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('分類盤面の編集欄が未保存で見出しの「戻る」: 聞いて、「戻る」なら打ったまま留まる', async () => {
      await mountRouted();
      fireEvent.click(screen.getByTestId('view-board'));
      await pick('鉄くず');
      fireEvent.change(buyInput(), { target: { value: '46' } });
      fireEvent.click(backButton());
      expect((await dialog()).textContent).toContain(ja('productBoard.leaveQ', { n: '鉄くず' }));
      press('productBoard.leaveBack');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(window.location.pathname).toBe('/products');
      expect(buyInput().value).toBe('46');
    });

    it('何も直していなければ見出しの「戻る」は聞かずに戻る', async () => {
      await mountRouted();
      fireEvent.click(backButton());
      await waitFor(() => expect(window.location.pathname).toBe('/a'));
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('ブラウザの戻る: 取り消して聞く。頁も履歴の位置も打った格もそのまま', async () => {
      await mountRouted();
      const idx = window.history.state.idx;
      await typeCell('1:BUY', '45');
      window.history.back();
      await dialog();
      await waitFor(() => expect(window.location.pathname).toBe('/products'));
      await waitFor(() => expect(window.history.state.idx).toBe(idx));
      expect(cellOf('1:BUY').dataset.tone).toBe('edited');
      press('productBoard.leaveBack');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(cellOf('1:BUY').dataset.tone).toBe('edited');
    });

    it('ブラウザの戻る→「保存しない」で本当に戻り、もう聞かない', async () => {
      await mountRouted();
      await typeCell('1:BUY', '45');
      window.history.back();
      await dialog();
      await waitFor(() => expect(window.location.pathname).toBe('/products'));
      press('productBoard.leaveDiscard');
      await screen.findByRole('link', { name: '行く' });
      expect(window.location.pathname).toBe('/a');
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('ブラウザの戻る→「保存して移る」は保存してから戻る。保存に失敗したら留まる', async () => {
      await mountRouted();
      productApi.savePriceGrid.mockRejectedValueOnce(new Error('boom'));
      await typeCell('1:BUY', '45');
      window.history.back();
      await dialog();
      await waitFor(() => expect(window.location.pathname).toBe('/products'));
      press('productBoard.leaveSave');
      await waitFor(() => expect(productApi.savePriceGrid).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(window.location.pathname).toBe('/products');
      expect(cellOf('1:BUY').dataset.tone).toBe('edited');
      productApi.savePriceGrid.mockResolvedValue({ data: { saved: 1, conflicts: [] } });
      window.history.back();
      await dialog();
      await waitFor(() => expect(window.location.pathname).toBe('/products'));
      press('productBoard.leaveSave');
      await screen.findByRole('link', { name: '行く' });
      expect(window.location.pathname).toBe('/a');
    });

    it('何も直していなければブラウザの戻るはそのまま通す', async () => {
      await mountRouted();
      window.history.back();
      await screen.findByRole('link', { name: '行く' });
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
  });

  it('a ではない釦で別の画面へ飛ぶ所（見出しの戻る・登出・導覧の再生）は data-leave-guard を付けている', () => {
    expect(backButtonSource).toMatch(/data-leave-guard=""\s+onClick=\{handleClick\}/);
    const logouts = (src: string) => [src.match(/onClick=\{handleLogout\}/g)?.length ?? 0, src.match(/data-leave-guard=""\s+onClick=\{handleLogout\}/g)?.length ?? 0];
    expect(logouts(layoutSource)).toEqual([4, 4]);
    expect(logouts(mobileNavSource)).toEqual([1, 1]);
    expect(layoutSource.match(/resetTour\(\)/g)?.length).toBe(2);
    expect(layoutSource.match(/data-leave-guard=""\s+onClick=\{\(\) => \{\s+useTourStore\.getState\(\)\.resetTour\(\)/g)?.length).toBe(2);
  });

  it('戻る／進むの関所は main.tsx が React より先に読む（Chromium は window の監視を登録順に呼ぶ。effect で付けると Router の後ろになる）', () => {
    expect(mainSource.indexOf("import './utils/popGate'")).toBeGreaterThanOrEqual(0);
    // B6: App は言語表と並べて import('./App') で読む（静的 import だと滝になる）。関所はそれより前
    expect(mainSource.indexOf("import('./App')")).toBeGreaterThan(0);
    expect(mainSource.indexOf("import './utils/popGate'")).toBeLessThan(mainSource.indexOf("import('./App')"));
    expect(boardSource).not.toContain("addEventListener('popstate'");
  });

  it('確認の窓は共通 Modal（z-[60]）より上に出す: 受付の復旧窓の中の釦から聞くと、同じ高さでは後ろに隠れる', () => {
    expect(modalSource).toContain('z-[60]');
    expect(boardSource).toMatch(/fixed inset-0 z-\[100\][^"]*bg-black\/30/);
    expect(recoveryDialogSource).toMatch(/data-leave-guard=""[^>]*onClick=\{\(\) => void openOrder\(row\)\}/);
  });
});

describe('価格表の右の編集欄は、欄の外を押したら ✕ と同じに閉じる（大王 2026-10-31）', () => {
  const overlay = () => screen.queryByTestId('grid-overlay');
  const openInGrid = async (name: string) => {
    await waitFor(() => expect(document.querySelector(`[data-open-product][title="${name}"]`)).toBeTruthy());
    fireEvent.click(document.querySelector(`[data-open-product][title="${name}"]`)!);
    await waitFor(() => expect(overlay()).toBeTruthy());
    fireEvent.click(screen.getByTestId('pb-pane-tab-edit')); // 右欄の既定は調価履歴（裁定 299）
  };
  const outside = () => screen.getByTestId('price-grid');

  it('打ちかけが無ければ、外を押すと聞かずに閉じる', async () => {
    mountGrid();
    await openInGrid('鉄くず');
    fireEvent.click(outside());
    await waitFor(() => expect(overlay()).toBeNull());
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('欄の中を押しても、欄の中で押し始めて外で離しても（文字の選択）閉じない', async () => {
    mountGrid();
    await openInGrid('鉄くず');
    fireEvent.click(buyInput());
    fireEvent.pointerDown(buyInput());
    fireEvent.click(outside());
    expect(overlay()).toBeTruthy();
  });

  it('別の品名を押せば閉じずにその商品へ移る（今までどおり）', async () => {
    mountGrid();
    await openInGrid('鉄くず');
    fireEvent.click(document.querySelector('[data-open-product][title="タンク"]')!);
    await waitFor(() => expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('タンク'));
    expect(overlay()).toBeTruthy();
  });

  it('打ちかけがあれば ✕ と同じく聞く：「戻る」なら残り、「保存しない」なら送らずに閉じる', async () => {
    mountGrid();
    await openInGrid('鉄くず');
    fireEvent.change(buyInput(), { target: { value: '46' } });
    fireEvent.click(outside());
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain(ja('productBoard.leaveQ', { n: '鉄くず' }));
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.leaveBack') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(buyInput().value).toBe('46');
    fireEvent.click(outside());
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.leaveDiscard') }));
    await waitFor(() => expect(overlay()).toBeNull());
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('価格表の右欄で基準商品の候補を押すと、欄は残り、その商品が選ばれる（A 審 #1230 の指摘）', async () => {
    mountGrid();
    await openInGrid('鉄くず');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.relLink') }));
    const box = await within(screen.getByTestId('grid-overlay')).findByRole('combobox', { name: ja('productBoard.relBase') });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'タ' } });
    const option = await screen.findByRole('option', { name: /タンク/ });
    fireEvent.pointerDown(option);
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    expect(overlay()).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect((box as HTMLInputElement).value).toContain('タンク'));
  });
});

describe('統合（大王 2026-11-16・草稿 NB7L2YDeM9utF8ShHiA9ve）', () => {
  const brass = { id: 3, name: '真鍮A（付物無）', category: '鉄類', unitPrice: 800, dustRate: 0, unit: 'kg', priceDirection: 'flat', isActive: true } as Product;
  const typo = { id: 4, name: '真鍮', category: '鉄類', unitPrice: 800, dustRate: 0, unit: 'kg', priceDirection: 'flat', isActive: true } as Product;
  const preview = {
    sourceId: 4, sourceName: '真鍮', sourceCategory: '鉄類', targetId: 3, targetName: '真鍮A（付物無）', targetCategory: '鉄類',
    slipCount: 2, itemCount: 3, inventoryCount: 0,
    slips: [{ slipId: 9, slipNo: 100123, transactionDate: '2026-11-15T10:00:00', status: 'PRINTED', lines: 2, netWeight: 12.5, unitPrice: 800, amount: 10000 }],
    blockers: [] as string[],
  };
  beforeEach(() => {
    products = [iron, tank, brass, typo];
    productApi.usageCounts.mockResolvedValue({ data: { 1: 312, 4: 2 } });
    productApi.mergePreview.mockResolvedValue({ data: preview });
    productApi.mergeInto.mockResolvedValue({ data: { mergeId: 1, historyId: 50, sourceName: '真鍮', targetName: '真鍮A（付物無）', slipCount: 2, itemCount: 3 } });
  });

  it('品名のすぐ下の「他の商品へ統合…」→ 名前の近い順 → 動く伝票と変わらないものを見せてから統合する', async () => {
    mount();
    await pick('^真鍮(?!A)');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.merge') }));
    const dlg = await screen.findByRole('dialog');
    const first = within(within(dlg).getByTestId('merge-candidates')).getAllByRole('button')[0];
    expect(first.textContent).toContain('真鍮A（付物無）');
    expect((within(dlg).getByRole('button', { name: ja('mergeDlg.go', { n: '…' }) }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(first);
    await waitFor(() => expect(productApi.mergePreview).toHaveBeenCalledWith(4, 3));
    expect(await within(dlg).findByText(ja('mergeDlg.slips', { n: '2', m: '3' }))).toBeTruthy();
    expect(within(dlg).getByText('No.100123')).toBeTruthy();
    expect(within(dlg).getByText(ja('mergeDlg.unchanged'))).toBeTruthy();
    expect(within(dlg).getByText(ja('mergeDlg.paper'))).toBeTruthy();
    expect(productApi.mergeInto).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: ja('mergeDlg.go', { n: '真鍮A（付物無）' }) }));
    await waitFor(() => expect(productApi.mergeInto).toHaveBeenCalledWith(4, 3));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast.success).toHaveBeenCalledWith(ja('mergeDlg.done', { a: '真鍮', b: '真鍮A（付物無）', n: '2' }));
  });

  it('後端が「統合できない理由」を返したら釦は押せず、理由を見せる', async () => {
    productApi.mergePreview.mockResolvedValue({ data: { ...preview, blockers: ['官網公開価格で使われています'] } });
    mount();
    await pick('^真鍮(?!A)');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.merge') }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(within(dlg).getByTestId('merge-candidates')).getAllByRole('button')[0]);
    expect(await within(dlg).findByText(ja('mergeDlg.blocked', { r: '官網公開価格で使われています' }))).toBeTruthy();
    expect((within(dlg).getByRole('button', { name: ja('mergeDlg.go', { n: '真鍮A（付物無）' }) }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('統合の窓が開いている間は、盤面の ↓ で後ろの商品が替わらない', async () => {
    mount();
    await pick('^真鍮(?!A)');
    fireEvent.click(screen.getByRole('button', { name: ja('productBoard.merge') }));
    await screen.findByRole('dialog');
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { level: 3, name: '真鍮' })).toBeTruthy();
  });
});

describe('右欄の頁签「调价历史｜修改」（D 稿 DdU9utkG・2026-11-20）', () => {
  it('既定は调价历史（裁定 299）。修改で打ち、调价历史へ替えても打ちかけの値は消えず、戻れば残っている', async () => {
    mount();
    await openByName('鉄くず');
    expect(screen.getByTestId('pb-pane-tab-history').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('pb-pane-edit').hidden).toBe(true);
    fireEvent.click(screen.getByTestId('pb-pane-tab-edit'));
    fireEvent.change(buyInput(), { target: { value: '47' } });
    fireEvent.click(screen.getByTestId('pb-pane-tab-history'));
    expect(screen.getByTestId('pb-pane-edit').hidden).toBe(true);
    expect(await screen.findByTestId('product-price-history')).toBeTruthy();
    expect(productApi.getPriceHistoryBetween).toHaveBeenCalledWith(1, '1970-01-01', expect.any(String));
    fireEvent.click(screen.getByTestId('pb-pane-tab-edit'));
    expect(buyInput().value).toBe('47');
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('↑↓ で商品を替えても選んだ頁签のまま。品名を押したときは调价历史で開く（D 稿 ①）', async () => {
    mount();
    await pick('鉄くず');
    fireEvent.keyDown(buyInput(), { key: 'ArrowUp' }); // 盤面の順はタンク（id 2）→鉄くず
    await waitFor(() => expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('タンク'));
    expect(screen.getByTestId('pb-pane-tab-edit').getAttribute('aria-selected')).toBe('true');
    await openByName('鉄くず');
    expect(screen.getByTestId('pb-pane-tab-history').getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(productApi.getPriceHistoryBetween).toHaveBeenCalledWith(1, '1970-01-01', expect.any(String)));
  });
});

describe('盤面のカードで直接改价（裁定 299〔仮番〕・D 稿 DdU9utkGeoVAS3aqJKKsxz）', () => {
  const price = (n: string) => screen.getByLabelText(ja('productBoard.cardPrice', { n })) as HTMLInputElement;
  const sub = (id: number) => screen.getByTestId(`pb-card-sub-${id}`).textContent;
  /** 後端の代わり: PUT で盤面の値も変わる */
  const liveUpdate = () => productApi.update.mockImplementation(async (id: number, body: { unitPrice?: number }) => {
    if (body.unitPrice != null) products = products.map(p => (p.id === id ? { ...p, unitPrice: body.unitPrice! } : p));
    return { data: {} };
  });
  const type = (n: string, v: string) => { fireEvent.focus(price(n)); fireEvent.change(price(n), { target: { value: v } }); };

  it('押して打って Enter: 右欄と同じ口で送り、次の格へ。下の行は「前」と ▲', async () => {
    liveUpdate();
    mount();
    await screen.findByText('タンク');
    expect(price('タンク').value).toBe('25');
    type('タンク', '２７');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { unitPrice: 27, changeSource: 'BOARD' }, '大王'));
    await waitFor(() => expect(document.activeElement).toBe(price('鉄くず')));
    await waitFor(() => expect(sub(2)).toContain(`${ja('productBoard.cardWas', { v: '25' })} ▲2`));
    expect(price('タンク').value).toBe('27');
    pressUndo();
    await waitFor(() => expect(productApi.update).toHaveBeenLastCalledWith(2,
      { unitPrice: 25, changeReason: ja('productBoard.undoReason'), changeSource: 'UNDO' }, '大王'));
  });

  it('同じ値の Enter は送らずに次へ。読めない値は送らず元へ戻す', async () => {
    mount();
    await screen.findByText('タンク');
    fireEvent.focus(price('タンク'));
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(document.activeElement).toBe(price('鉄くず')));
    type('鉄くず', 'abc');
    fireEvent.keyDown(price('鉄くず'), { key: 'Enter' });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(ja('productBoard.priceInvalid')));
    expect(price('鉄くず').value).toBe('44');
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('±30% を超えると送らずに黄色で聞き、「このまま保存」で送る', async () => {
    liveUpdate();
    mount();
    await screen.findByText('タンク');
    type('タンク', '250');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    const box = await screen.findByRole('alert');
    expect(box.textContent).toContain(ja('productBoard.typoQ', { a: '25', b: '250' }));
    expect(productApi.update).not.toHaveBeenCalled();
    fireEvent.click(within(box).getByRole('button', { name: ja('productBoard.typoOk') }));
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { unitPrice: 250, changeSource: 'BOARD' }, '大王'));
  });

  it('Enter の前に別の人が直していたら上書きしない。赤い格でその値を言い、もう一度 Enter で送る', async () => {
    liveUpdate();
    mount();
    await screen.findByText('タンク');
    products = products.map(p => (p.id === 2 ? { ...p, unitPrice: 26 } : p)); // 別の端末で 26 に
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(ja('productBoard.cardConflict', { n: 'タンク', v: '26' })));
    expect(productApi.update).not.toHaveBeenCalled();
    expect(sub(2)).toContain(ja('productBoard.cardTheirs', { v: '26' }));
    expect(price('タンク').value).toBe('27'); // 打った値は残す
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { unitPrice: 27, changeSource: 'BOARD' }, '大王'));
  });

  it('今の値が読めなくても保存は止めない（宁可记错，不挡营业）', async () => {
    liveUpdate();
    productApi.getById.mockRejectedValue(new Error('offline'));
    mount();
    await screen.findByText('タンク');
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { unitPrice: 27, changeSource: 'BOARD' }, '大王'));
  });

  it('↑↓ は保存せずに格を移り、打ちかけは青く残って下の帯で数える。「全部保存」で送る', async () => {
    liveUpdate();
    mount();
    await screen.findByText('タンク');
    expect(screen.queryByTestId('pb-pending-bar')).toBeNull();
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(price('鉄くず'));
    fireEvent.blur(price('タンク'));
    expect(productApi.update).not.toHaveBeenCalled();
    expect(price('タンク').value).toBe('27');
    expect(price('タンク').className).toContain('bg-[#e8f1fc]');
    expect(screen.getByTestId('pb-pending-bar').textContent).toContain(ja('productBoard.pendingBar', { n: 1 }));
    fireEvent.click(screen.getByTestId('pb-pending-save'));
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { unitPrice: 27, changeSource: 'BOARD' }, '大王'));
    await waitFor(() => expect(screen.queryByTestId('pb-pending-bar')).toBeNull());
  });

  it('「全部保存」は ±30% の格を飛ばして数だけ言う。「全部放弃」で元の値へ', async () => {
    mount();
    await screen.findByText('タンク');
    type('タンク', '250');
    fireEvent.blur(price('タンク'));
    fireEvent.click(screen.getByTestId('pb-pending-save'));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(ja('productBoard.pendingBig', { n: 1 }), expect.anything()));
    expect(productApi.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('pb-pending-drop'));
    expect(price('タンク').value).toBe('25');
    expect(screen.queryByTestId('pb-pending-bar')).toBeNull();
  });

  it('Esc は打ちかけを捨てる。離れたとき今と同じ値なら青く残さない', async () => {
    mount();
    await screen.findByText('タンク');
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'Escape' });
    expect(price('タンク').value).toBe('25');
    type('タンク', '25');
    fireEvent.blur(price('タンク'));
    expect(screen.queryByTestId('pb-pending-bar')).toBeNull();
  });

  it('打ちかけのまま価格表へ移ろうとすると聞き、「保存しない」なら青い格を消して移る', async () => {
    mount();
    await screen.findByText('タンク');
    type('タンク', '27');
    fireEvent.blur(price('タンク'));
    fireEvent.click(screen.getByTestId('view-grid'));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain(ja('productBoard.leaveQ', { n: ja('productBoard.pendingTitle') }));
    expect(dlg.textContent).toContain('タンク 25 → 27');
    fireEvent.click(within(dlg).getByRole('button', { name: ja('productBoard.leaveDiscard') }));
    await screen.findByTestId('price-grid');
    fireEvent.click(screen.getByTestId('view-board'));
    expect(price('タンク').value).toBe('25');
    expect(productApi.update).not.toHaveBeenCalled();
  });

  it('連動中の商品は打たせず、点線の箱で基準を言う', async () => {
    priceCenterApi.getProductPriceRelations.mockResolvedValue({ data: [{ dependentProductId: 2, baseProductId: 1, fixedDelta: -19 }] });
    mount();
    const lock = await screen.findByTestId('pb-card-lock-2');
    expect(lock.textContent).toBe('⇄ 25');
    expect(lock.getAttribute('title')).toBe(ja('productBoard.cardLinked', { b: '鉄くず' }));
    expect(screen.queryByLabelText(ja('productBoard.cardPrice', { n: 'タンク' }))).toBeNull();
  });

  it('7 天の買値の動きを下の行に出す（取り消しの一対は数えない）', async () => {
    productApi.getProductChangesBetween.mockResolvedValue({ data: [
      { id: 1, productId: 1, productName: '鉄くず', oldPrice: 50, newPrice: 44, changeType: 'MANUAL', createdAt: `${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)}T09:00:00` },
    ] });
    mount();
    await waitFor(() => expect(sub(1)).toContain(`${ja('productBoard.cardWeek')} ▼6`));
    expect(sub(2)).not.toContain(ja('productBoard.cardWeek'));
  });

  it('保存が失敗したら打った値は消さず青く残し、次の格へ移らない（A2 #1789 P2）', async () => {
    productApi.update.mockRejectedValue(new Error('offline'));
    mount();
    await screen.findByText('タンク');
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(productApi.update).toHaveBeenCalledTimes(1);
    expect(price('タンク').value).toBe('27');
    expect(screen.getByTestId('pb-pending-bar').textContent).toContain(ja('productBoard.pendingBar', { n: 1 }));
    expect(document.activeElement).not.toBe(price('鉄くず'));
  });

  it('Enter を続けて 2 回押しても送るのは 1 回（A2 #1789 P3）', async () => {
    let finish: () => void = () => {};
    productApi.update.mockImplementation((id: number, body: { unitPrice?: number }) => new Promise(resolve => {
      finish = () => {
        if (body.unitPrice != null) products = products.map(p => (p.id === id ? { ...p, unitPrice: body.unitPrice! } : p));
        resolve({ data: {} });
      };
    }));
    mount();
    await screen.findByText('タンク');
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await act(async () => { finish(); });
    await waitFor(() => expect(sub(2)).toContain(`${ja('productBoard.cardWas', { v: '25' })} ▲2`));
    expect(productApi.update).toHaveBeenCalledTimes(1);
  });

  it('保存の応答を待つ間に打ち直した値は消さない（送った値だけ片付け、新しい値は青く残して留まる・Codex P2）', async () => {
    let finish: () => void = () => {};
    productApi.update.mockImplementation((id: number, body: { unitPrice?: number }) => new Promise(resolve => {
      finish = () => {
        if (body.unitPrice != null) products = products.map(p => (p.id === id ? { ...p, unitPrice: body.unitPrice! } : p));
        resolve({ data: {} });
      };
    }));
    mount();
    await screen.findByText('タンク');
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(productApi.update).toHaveBeenCalledWith(2, { unitPrice: 27, changeSource: 'BOARD' }, '大王'));
    fireEvent.change(price('タンク'), { target: { value: '29' } });
    await act(async () => { finish(); });
    await waitFor(() => expect(sub(2)).toContain(`${ja('productBoard.cardWas', { v: '25' })} ▲2`));
    expect(price('タンク').value).toBe('29');
    expect(screen.getByTestId('pb-pending-bar').textContent).toContain(ja('productBoard.pendingBar', { n: 1 }));
    expect(document.activeElement).not.toBe(price('鉄くず')); // 次の格へ移らない
  });

  it('撤销のあとも 7 天を読み直す（盤面を読み直すたび。古い ▲ を残さない）', async () => {
    liveUpdate();
    mount();
    await screen.findByText('タンク');
    type('タンク', '27');
    fireEvent.keyDown(price('タンク'), { key: 'Enter' });
    await waitFor(() => expect(sub(2)).toContain(`${ja('productBoard.cardWas', { v: '25' })} ▲2`));
    productApi.getProductChangesBetween.mockResolvedValue({ data: [
      { id: 9, productId: 2, productName: 'タンク', oldPrice: 20, newPrice: 25, changeType: 'MANUAL', createdAt: `${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)}T09:00:00` },
    ] });
    pressUndo();
    await waitFor(() => expect(sub(2)).toContain(`${ja('productBoard.cardWeek')} ▲5`));
  });

  it('品名を押すと右欄は調価履歴で開き、頭に分類・収・扣尘を出す', async () => {
    // jsdom の select() は焦点を動かさないので、誰の select() が呼ばれたかで見る
    const select = vi.spyOn(HTMLInputElement.prototype, 'select');
    mount();
    await openByName('鉄くず');
    expect(screen.getByTestId('pb-pane-tab-history').getAttribute('aria-selected')).toBe('true');
    const head = screen.getByTestId('pb-pane-head').textContent ?? '';
    expect(head).toContain('鉄類');
    expect(head).toContain(ja('productBoard.metaDust', { v: 5 }));
    expect(select.mock.contexts).not.toContain(buyInput()); // 隠れた修改欄は焦点を取らない
    fireEvent.click(screen.getByTestId('pb-pane-tab-edit'));
    expect(select.mock.contexts).toContain(buyInput()); // 修改を開いたらすぐ打てる
    select.mockRestore();
  });
});
