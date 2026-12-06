// @vitest-environment jsdom
// 「選ぶ」と「直す」を分ける — 2026-09-18 大王裁定。
// 品目を選びに来た手が価格編集へ落ちる事故（実測: 価格ボタンが行幅の 34%）を、
// 確認ダイアログではなく<b>モードの分離</b>で塞ぐ。ここはその契約を機械で守る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { translate } from '../i18n';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
const updateProduct = vi.fn().mockResolvedValue({ data: {} });
vi.mock('../api/products', () => ({ productApi: { update: (...args: unknown[]) => updateProduct(...args) } }));

const iron = {
  id: 1, name: '鉄くず', category: '鉄類', unit: 'kg', unitPrice: 43,
  dustRate: 5, priceDirection: 'up',
} as Product;
const breaker = {
  id: 2, name: 'ブレーカー（付物あり）', category: '雑品類', unit: 'kg', unitPrice: 250,
  dustRate: 0, priceDirection: 'flat',
} as Product;

const ja = (key: Parameters<typeof translate>[1]) => translate('ja-JP', key);

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useFavoriteStore.setState({ favoriteIds: new Set(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  updateProduct.mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(products: Product[] = [iron, breaker]) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <ProductSelector products={products} onSelect={onSelect} onClose={onClose} operatorId={7} />
  );
  const desktop = view.container.querySelector<HTMLElement>('.ps-content')!;
  const mobile = view.container.querySelector<HTMLElement>('.ps-mobile')!;
  return { view, desktop, mobile, onSelect, onClose };
}
/** 分類ブロックを跨いで、その品目の「札」を拾う（選ぶモードでは button、編集モードでは行） */
const tileOf = (root: HTMLElement, product: Product) =>
  root.querySelector<HTMLElement>(`[data-product-id="${product.id}"]`)!;
const enterEdit = () => fireEvent.click(screen.getByTestId('ps-edit-toggle'));

describe('選ぶモード（既定）', () => {
  it('価格は押せる部品ではない — 表示だけ残す', () => {
    const { desktop } = open();
    const tile = tileOf(desktop, iron);
    expect(tile.textContent).toContain('¥43');
    expect(within(tile).queryByRole('button')).toBeNull();
    expect(desktop.querySelector('input')).toBeNull();
  });

  it('札のどこを押しても品目が決まる — 価格の上でも', () => {
    const { desktop, onSelect } = open();
    const tile = tileOf(desktop, iron);
    fireEvent.click(within(tile).getByText(/¥43/));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(iron);
  });

  it('★ は出さない — 選ぶ手の邪魔をしない', () => {
    const { desktop } = open();
    expect(within(desktop).queryByTitle(ja('ui.productSelector.favoriteAdd'))).toBeNull();
  });

  it('品名は省略しない — 末尾の括弧が単価の違いそのもの', () => {
    const { desktop } = open();
    expect(tileOf(desktop, breaker).textContent).toContain('ブレーカー（付物あり）');
  });
});

describe('編集モード', () => {
  it('入ると価格が入力欄になり、品目は選べなくなる', () => {
    const { desktop, onSelect } = open();
    enterEdit();
    const tile = tileOf(desktop, iron);
    expect(within(tile).getByRole('textbox')).toBeTruthy();
    fireEvent.click(within(tile).getByText(iron.name));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('編集中だと画面が名乗る', () => {
    open();
    expect(screen.queryByText(ja('ui.productSelector.editMode.banner'))).toBeNull();
    enterEdit();
    expect(screen.getByText(ja('ui.productSelector.editMode.banner'))).toBeTruthy();
  });

  it('★ はここで付け外しする', () => {
    const { desktop } = open();
    enterEdit();
    fireEvent.click(within(tileOf(desktop, iron)).getByTitle(ja('ui.productSelector.favoriteAdd')));
    expect(useFavoriteStore.getState().favoriteIds.has(iron.id)).toBe(true);
  });

  it('価格を書き換えて Enter で保存する', () => {
    const { desktop } = open();
    enterEdit();
    const input = within(tileOf(desktop, iron)).getByRole('textbox');
    fireEvent.change(input, { target: { value: '46' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(updateProduct).toHaveBeenCalledWith(iron.id, { unitPrice: 46, changeSource: 'SELECTOR' }, undefined);
  });

  it('鍵盤の Enter でも品目は決まらない', () => {
    const { onSelect } = open();
    // 先に grid へ焦点を移す（検索欄からは ArrowDown で入る）
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    enterEdit();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('完了ボタンで選ぶモードへ戻る', () => {
    const { desktop } = open();
    enterEdit();
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));
    expect(desktop.querySelector('input')).toBeNull();
    expect(within(tileOf(desktop, iron)).queryByRole('textbox')).toBeNull();
  });

  it('Esc は編集をやめるだけ — 弾窓は閉じない', () => {
    const { desktop, onClose } = open();
    enterEdit();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(desktop.querySelector('input')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('右クリック（近道）', () => {
  it('三つの用事を出す', () => {
    const { desktop } = open();
    fireEvent.contextMenu(tileOf(desktop, iron));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText(ja('ui.productSelector.menu.editPrice'))).toBeTruthy();
    expect(within(menu).getByText(ja('ui.productSelector.favoriteAdd'))).toBeTruthy();
    expect(within(menu).getByText(ja('ui.productSelector.priceHistory'))).toBeTruthy();
  });

  it('「価格を直す」はその品目の入力欄まで連れて行く', () => {
    const { desktop } = open();
    fireEvent.contextMenu(tileOf(desktop, iron));
    fireEvent.click(screen.getByRole('menuitem', { name: ja('ui.productSelector.menu.editPrice') }));
    const input = within(tileOf(desktop, iron)).getByRole('textbox');
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('メニューを出しただけでは品目は決まらない', () => {
    const { desktop, onSelect } = open();
    fireEvent.contextMenu(tileOf(desktop, iron));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('Esc はメニューだけを閉じる', () => {
    const { desktop, onClose } = open();
    fireEvent.contextMenu(tileOf(desktop, iron));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('モバイル（iPad・スマホ）も同じ規則', () => {
  const openCategory = (mobile: HTMLElement, label: string) =>
    fireEvent.click(within(mobile).getByRole('button', { name: new RegExp(label) }));

  it('価格は押せない・札を押すと決まる', () => {
    const { mobile, onSelect } = open();
    openCategory(mobile, '鉄類');
    const tile = tileOf(mobile, iron);
    expect(within(tile).queryByRole('button')).toBeNull();
    fireEvent.click(within(tile).getByText(/¥43/));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(iron);
  });

  it('編集モードでは入力欄と履歴が出る', () => {
    const { mobile } = open();
    openCategory(mobile, '鉄類');
    enterEdit();
    const tile = tileOf(mobile, iron);
    expect(within(tile).getByRole('textbox')).toBeTruthy();
    expect(within(tile).getByRole('button', { name: new RegExp(ja('ui.productHistory.shortTitle')) })).toBeTruthy();
  });
});
