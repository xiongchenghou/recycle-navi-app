// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));

// 大王 2026-11-10「除了商品按钮外，点击其它所有空白处都可以返回主页面」
const products = [
  { id: 1, name: '鉄くず', category: '鉄類', unit: 'kg', unitPrice: 45, dustRate: 5, priceDirection: 'flat' },
  { id: 2, name: 'ピカ銅', category: '銅類', unit: 'kg', unitPrice: 2100, dustRate: 0, priceDirection: 'flat' },
] as Product[];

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

function open() {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const view = render(<ProductSelector products={products} onSelect={onSelect} onClose={onClose} />);
  return { c: view.container, onSelect, onClose };
}

/** 押して離す（同じ所・または動かして） */
function press(down: Element, up: Element = down, move = 0) {
  fireEvent.pointerDown(down, { clientX: 100, clientY: 100 });
  fireEvent.click(up, { clientX: 100 + move, clientY: 100 });
}

describe('商品選択: 空いている所を押すと閉じる', () => {
  it('格子の空き・見出し帯・脚注帯を押すと閉じる', () => {
    for (const sel of ['.ps-content', 'header', 'footer']) {
      const { c, onClose } = open();
      const el = c.querySelector(sel)!;
      expect(el, sel).toBeTruthy();
      press(el);
      expect(onClose, sel).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });

  it('品目の札を押すと選ぶだけで「空き」として閉じない', () => {
    const { c, onSelect, onClose } = open();
    const card = c.querySelector('.ps-content [data-product-id="1"]')!;
    expect(card).toBeTruthy();
    press(card);
    expect(onSelect).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('検索欄・分類の見出し（掴む所）は閉じない', () => {
    const { c, onClose } = open();
    const search = c.querySelector('header input')!;
    const catHeader = c.querySelector('[data-ps-cat-header]')!;
    expect(search).toBeTruthy();
    expect(catHeader).toBeTruthy();
    press(search);
    press(catHeader);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('札を掴んで空きへ落とした・空きで 8px 以上動かしたは閉じない', () => {
    const { c, onClose } = open();
    const grid = c.querySelector('.ps-content')!;
    press(c.querySelector('.ps-content [data-product-id="1"]')!, grid);
    press(grid, grid, 12);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('滚動条の上を押しても閉じない・同じ要素の中身の空きは閉じる（Windows は滚動条が常に出る・A 査読 #1497 ②）', () => {
    const { c, onClose } = open();
    const grid = c.querySelector('.ps-content') as HTMLElement;
    // 縦の滚動条 17px（Windows の既定）。jsdom は寸法を持たないので置く
    for (const [k, v] of Object.entries({ offsetWidth: 300, clientWidth: 283, clientLeft: 0, offsetHeight: 500, clientHeight: 500, clientTop: 0 })) {
      Object.defineProperty(grid, k, { configurable: true, value: v });
    }
    // 要素は画面の x=1000 から始まる＝滚動条は画面座標 1283〜1300（要素の左上からの距離へ換算して判定する）
    grid.getBoundingClientRect = () => ({ left: 1000, top: 0, right: 1300, bottom: 500, width: 300, height: 500, x: 1000, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(grid, { clientX: 1290, clientY: 100 });
    fireEvent.click(grid, { clientX: 1290, clientY: 100 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(grid, { clientX: 1100, clientY: 100 });
    fireEvent.click(grid, { clientX: 1100, clientY: 100 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('編集モード: 次の単価欄へ直接移るのは空きではない・空きを押すと編集だけ抜けて窓は閉じない（A 査読 #1497 ①）', () => {
    const { c, onClose } = open();
    const enter = Array.from(c.querySelectorAll('header button, button')).find((b) => b.textContent?.includes('✎'))!;
    expect(enter).toBeTruthy();
    fireEvent.click(enter);
    const p1 = c.querySelector('[data-price-input="1"]')!;
    const p2 = c.querySelector('[data-price-input="2"]')!;
    expect(p1).toBeTruthy();
    expect(p2).toBeTruthy();
    press(p1);
    press(p2);
    expect(c.querySelector('[data-price-input="2"]')).toBeTruthy();
    press(c.querySelector('.ps-content')!);
    expect(c.querySelector('[data-price-input]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
