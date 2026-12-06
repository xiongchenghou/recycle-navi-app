// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { translate } from '../i18n';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));

const tire = {
  id: 17, name: 'タイヤ', category: '雑品類', unit: '本', unitPrice: -300,
  dustRate: 0, priceDirection: 'flat',
} as Product;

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
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function renderPicker(product: Product, salePriceRefs: Map<string, number> | null = null) {
  const onSelect = vi.fn();
  const view = render(<ProductSelector products={[product]} onSelect={onSelect} onClose={vi.fn()} salePriceRefs={salePriceRefs} />);
  const desktop = view.container.querySelector<HTMLElement>('.ps-content')!;
  const mobile = view.container.querySelector<HTMLElement>('.ps-mobile')!;
  fireEvent.click(within(mobile).getByRole('button', { name: /雑品類/ }));
  return { desktop, mobile, onSelect };
}

describe('ProductSelector price units', () => {
  it.each([
    ['本', '本'],
    ['台', '台'],
    [undefined, 'kg'],
    ['', 'kg'],
  ])('shows product unit %s in desktop and mobile purchase prices', (unit, expected) => {
    const { desktop, mobile } = renderPicker({ ...tire, unit });
    expect(desktop.textContent).toContain(`¥-300/${expected}`);
    expect(mobile.textContent).toContain(`¥-300/${expected}`);
  });

  it.each([['本', '本'], [undefined, 'kg']])('uses product unit %s for previous sale prices in both layouts', (unit, expected) => {
    const { desktop, mobile } = renderPicker({ ...tire, unit }, new Map([[tire.name, 500]]));
    expect(desktop.textContent).toContain(`前売 ¥500/${expected}`);
    expect(mobile.textContent).toContain(`前売 ¥500/${expected}`);
    expect(desktop.textContent).not.toContain('¥-300');
  });

  it.each([
    ['zh-CN', '上次售价 ¥500/本'],
    ['en-US', 'Last sale ¥500/本'],
  ] as const)('localizes sale-price guidance in %s without translating the product name', (locale, label) => {
    useLayoutStore.setState({ locale });
    const { desktop, mobile } = renderPicker(tire, new Map([[tire.name, 500]]));
    expect(desktop.textContent).toContain(label);
    expect(mobile.textContent).toContain(label);
    expect(desktop.textContent).toContain('タイヤ');
  });

  it('retains the unit alongside inline price editing', () => {
    // 2026-09-18: 価格に触れるのは編集モードの中だけ（選ぶモードでは押せる部品ですらない）
    const { desktop } = renderPicker(tire);
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));
    const editor = within(desktop).getByRole('textbox');
    expect((editor as HTMLInputElement).value).toBe('-300');
    expect(editor.parentElement?.textContent).toContain('/本');
  });

  it('keeps the whole product name readable while its price is being edited', () => {
    // 品名の区別は末尾の括弧に入っている（「（付物あり）」と「（付物なし）」で単価が違う）。
    // 価格欄を出したせいで品名が切り落とされると、選び間違いがそのまま金の間違いになる。
    const longProduct = { ...tire, name: 'タイヤ大（16インチ以上・ホイール付き・現場確認用長名称）' };
    const { desktop } = renderPicker(longProduct);
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));

    const row = desktop.querySelector<HTMLElement>(`[data-product-id="${longProduct.id}"]`);
    expect(row).not.toBeNull();
    expect(within(row!).getByText(longProduct.name)).toBeTruthy();
    expect(within(row!).getByRole('textbox')).toBeTruthy();
    // 名前は縮む側・価格欄は縮まない側（どちらも truncate を持たない）
    const name = within(row!).getByText(longProduct.name);
    expect(name.className).not.toContain('truncate');
  });

  it('selects the original product without changing price or unit', () => {
    const { desktop, onSelect } = renderPicker(tire);
    fireEvent.click(within(desktop).getByText(tire.name));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(tire);
    expect(screen.getByPlaceholderText(translate('ja-JP', 'ui.productSelector.searchPlaceholder'))).toBeTruthy();
  });
});
