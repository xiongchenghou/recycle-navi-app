// @vitest-environment jsdom
/**
 * 商品選択「手で並べた配置」の描画（大王 2026-10-09 D 草稿 v5）。
 * jsdom には版面が無いので、列の幅・札の高さは測れる値を差し込む（実機は別途ブラウザで測る）。
 * 拖拽そのものの判断は utils/productSelector{ManualLayout,ManualFit,DragTarget}.test.ts が持つ。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));

const mk = (id: number, name: string, category: string) =>
  ({ id, name, category, unitPrice: 100 + id, dustRate: 0, priceDirection: 'flat' }) as Product;
const P = [
  mk(1, '鉄くずA', '鉄類'), mk(2, '鉄くずB', '鉄類'), mk(3, '鉄くずC', '鉄類'),
  mk(4, '銅A', '銅類'), mk(5, '銅B', '銅類'),
  mk(6, 'アルミ缶', 'アルミ'), mk(7, 'アルミ箔', 'アルミ'),
];
const KEY = 'jinwa:product-selector:prefs:kuma';

let storage: Map<string, string>;
let contentH = 800; // 内容領域の高さ。小さくすると配置が一画面に入らなくなる
const origRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  storage = new Map();
  contentH = 800;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  useLayoutStore.setState({ locale: 'ja-JP', resolvedTheme: 'light' } as never);
  useAuthStore.setState({ loginCode: 'kuma' } as never);
  useFavoriteStore.setState({ favoriteIds: new Set(), useCount: new Map(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  // 版面: 内容領域は 1800×800。列の器は grid の列幅、札は 50px、分類の塊は 30px の枠＋札
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList?.contains('ps-content') ? 1800 : 100; } });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.classList?.contains('ps-content') ? contentH : 30; } });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const el = this as HTMLElement;
    const mk = (w: number, h: number) => ({ x: 0, y: 0, left: 0, top: 0, right: w, bottom: h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
    if (el.classList?.contains('ps-tile')) return mk(200, 50);
    if (el.dataset?.catKey) return mk(200, 30 + el.querySelectorAll('.ps-tile').length * 56);
    if (el.parentElement?.classList?.contains('ps-columns')) {
      const tpl = (el.parentElement as HTMLElement).style.gridTemplateColumns;
      const w = Number(/repeat\(\d+,\s*(\d+)px\)/.exec(tpl)?.[1] ?? 200);
      return mk(w, 100);
    }
    return mk(100, 30);
  };
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Element.prototype.getBoundingClientRect = origRect;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
});

const columnsOf = (c: HTMLElement) =>
  [...c.querySelectorAll<HTMLElement>('.ps-columns > div')].map((col) => [...col.querySelectorAll<HTMLElement>('.ps-tile')].map((t) => t.dataset.productId));
const headersOf = (c: HTMLElement) =>
  [...c.querySelectorAll<HTMLElement>('.ps-columns > div')].map((col) => [...col.querySelectorAll<HTMLElement>('[data-cat-key]')].map((h) => `${h.dataset.catKey}${h.textContent?.includes('続き') ? '(続き)' : ''}`));

async function open() {
  const view = render(<ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} />);
  await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
  return view;
}

describe('手で並べた配置の描画', () => {
  it('🔴 保存した配置どおりに列へ並び、分類が離れたら見出しに「（続き）」。見出しは並びから算出する', async () => {
    // 列 0: 鉄(1,2) 銅(4)  ／ 列 1: 鉄(3) アルミ(6,7) ／ 列 2: 銅(5)
    storage.set(KEY, JSON.stringify({ layout: { cols: [[1, 2, 4], [3, 6, 7], [5]] } }));
    const { container } = await open();
    await waitFor(() => expect(columnsOf(container)).toEqual([['1', '2', '4'], ['3', '6', '7'], ['5']]));
    const h = headersOf(container);
    expect(h[0]).toEqual(['鉄類', '銅類']);
    expect(h[1]).toEqual(['鉄類(続き)', 'アルミ']); // 鉄は列 0 に既に出ている
    expect(h[2]).toEqual(['銅類(続き)']);
    // 品目はすべてちょうど 1 回
    expect(columnsOf(container).flat().sort()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  });

  it('新しい品目（配置に載っていない）は最短の列の末尾へ。居ない品目の id は無視する', async () => {
    // 7 が未掲載・99 は存在しない。自動配置とは違う並び（3,2,1 / 5,4）にして、配置が使われたことも確かめる
    storage.set(KEY, JSON.stringify({ layout: { cols: [[3, 2, 1, 99], [5, 4], [6]] } }));
    const { container } = await open();
    await waitFor(() => expect(columnsOf(container)).toEqual([['3', '2', '1'], ['5', '4'], ['6', '7']]));
  });

  it('🔴 検索中は自動配置へ戻る（配置は消さない）。検索をやめれば配置が戻る', async () => {
    storage.set(KEY, JSON.stringify({ layout: { cols: [[7, 6], [5, 4], [3, 2, 1]] } }));
    const { container } = await open();
    await waitFor(() => expect(columnsOf(container)[0]).toEqual(['7', '6']));
    const input = screen.getByPlaceholderText('品目を検索...');
    fireEvent.change(input, { target: { value: '鉄' } });
    await waitFor(() => expect(container.querySelectorAll('.ps-tile').length).toBe(3));
    expect(columnsOf(container).flat()).toEqual(['1', '2', '3']); // 鉄だけ・自動の並び（配置のままなら 3,2,1）
    expect(JSON.parse(storage.get(KEY)!).layout.cols).toEqual([[7, 6], [5, 4], [3, 2, 1]]);
    fireEvent.change(input, { target: { value: '' } });
    await waitFor(() => expect(columnsOf(container)[0]).toEqual(['7', '6']));
  });

  it('壊れた配置は無視して自動配置（落ちない）。外観パネルの「自動に戻す」で配置が消える', async () => {
    storage.set(KEY, JSON.stringify({ layout: { cols: [[1, 'x']] } }));
    const bad = await open();
    expect(bad.container.querySelectorAll('.ps-tile').length).toBe(7);
    cleanup();
    storage.set(KEY, JSON.stringify({ layout: { cols: [[1, 2, 3], [4, 5], [6, 7]] } }));
    await open();
    fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
    fireEvent.click(screen.getByTestId('ps-layout-reset'));
    expect(JSON.parse(storage.get(KEY)!).layout).toBeNull();
    expect(screen.queryByTestId('ps-layout-reset')).toBeNull();
  });

  it('🔴 保存した配置が最小の段でも一画面に入らなければ自動配置へ退く（一画面は硬い要件）。配置は消さない', async () => {
    // 7 品を 1 列に積む配置。高さ 300 では最小の段（44px）でも入らない。自動配置なら複数列へ散るので入る
    contentH = 300;
    const layout = { cols: [[1, 2, 3, 4, 5, 6, 7], [], []] };
    storage.set(KEY, JSON.stringify({ layout }));
    const { container } = await open();
    await waitFor(() => expect(container.querySelectorAll('.ps-columns > div').length).toBeGreaterThan(0));
    const cols = columnsOf(container);
    expect(cols.flat().sort()).toEqual(['1', '2', '3', '4', '5', '6', '7']); // 全部ちゃんと出ている
    expect(Math.max(...cols.map((c) => c.length)), '1 列に 7 個積まれたままではない＝自動配置').toBeLessThan(7);
    expect(JSON.parse(storage.get(KEY)!).layout, '配置は消えていない').toEqual(layout);
  });

  it('🔴 ⑨ 溢れて自動へ退いたとき、自動配置は手の配置の列数（1 列）を強いない（強いたままだと自動も 1 列に積まれて溢れる）', async () => {
    // 1 列だけの配置。幅 1800 なら 1 列は「読める太さ」なので列数が強いられる → 自動も 1 列＝7 個積み＝溢れる、が直す前の姿
    contentH = 300;
    const layout = { cols: [[1, 2, 3, 4, 5, 6, 7]] };
    storage.set(KEY, JSON.stringify({ layout }));
    const { container } = await open();
    await waitFor(() => expect(container.querySelectorAll('.ps-columns > div').length, '自動の列数（1 列ではない）').toBeGreaterThan(1));
    const cols = columnsOf(container);
    expect(cols.flat().sort()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(Math.max(...cols.map((c) => c.length))).toBeLessThan(7);
    expect(JSON.parse(storage.get(KEY)!).layout, '配置は消えていない').toEqual(layout);
  });

  it('🔴 保存後に品目の分類が変わっていたら、古い位置に残さず新しい分類の末尾へ（孤立した見出しを残さない）', async () => {
    // 保存時は 鉄(1,2,3) | 銅(4,5) | アルミ(6,7)。その後「鉄くずB(2)」の分類が 銅類 に変わった
    storage.set(KEY, JSON.stringify({ layout: {
      cols: [[1, 2, 3], [4, 5], [6, 7]],
      cats: { 1: '鉄類', 2: '鉄類', 3: '鉄類', 4: '銅類', 5: '銅類', 6: 'アルミ', 7: 'アルミ' },
    } }));
    const changed = P.map((p) => (p.id === 2 ? { ...p, category: '銅類' } : p));
    const view = render(<ProductSelector products={changed} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} />);
    await waitFor(() => expect(columnsOf(view.container)).toEqual([['1', '3'], ['4', '5', '2'], ['6', '7']]));
    expect(headersOf(view.container)[1]).toEqual(['銅類']); // 2 は銅の隣へ。続きの見出しは出ない
  });
});
