// @vitest-environment jsdom
// 一画面に収める・主档外は出さない・★ は左へ固定 —— 2026-09-18 大王裁定。
// 「未分類が増え続けて一画面に入らなくなる」のを入口で止めるのが目的なので、
// 過濾が効いていることと、効きすぎて空画面にならないことの両方を見張る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { Product } from '../types';

const categories = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../api/categories', () => ({ categoryApi: categories }));
vi.mock('../api/products', () => ({ productApi: { update: vi.fn() } }));

const make = (id: number, name: string, category: string): Product =>
  ({ id, name, category, unit: 'kg', unitPrice: 100 + id, dustRate: 0, priceDirection: 'flat' }) as Product;

const iron = make(1, '鉄くず', '鉄類');
const scrap = make(2, '上雑品', '雑品類');
const stray = make(3, 'クロム', '未分類');        // 主档に無い＝伝票から自動作成された品目
const stray2 = make(4, '13インチ', '未分類');

const MASTER = [
  { id: 1, name: '鉄類', color: '#475569', icon: '⚙️' },
  { id: 2, name: '雑品類', color: '#b45309', icon: '📦' },
];

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useFavoriteStore.setState({ favoriteIds: new Set(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  categories.getAll.mockResolvedValue({ data: MASTER });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** ★お気に入りの列は既定でオフ（2026-10-09）。外観・テンプレートのスイッチで開く */
function turnOnFavorites() {
  fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
  fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
  fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
}

async function open(products: Product[], operatorId?: number) {
  const onSelect = vi.fn();
  const view = render(<ProductSelector products={products} onSelect={onSelect} onClose={vi.fn()} operatorId={operatorId} />);
  await screen.findByText('商品選択');
  // 分類主档の到着（=過濾の判定材料）を待つ
  await vi.waitFor(() => expect(categories.getAll).toHaveBeenCalled());
  await new Promise(r => setTimeout(r, 0));
  return { view, onSelect, desktop: view.container.querySelector<HTMLElement>('.ps-content')! };
}
const names = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-product-id]')].map(el => el.querySelector('.font-bold')?.textContent ?? '');

describe('主档に無い分類は出さない', () => {
  it('伝票から自動作成された品目は一覧に出ない', async () => {
    const { view } = await open([iron, scrap, stray, stray2]);
    const all = names(view.container);
    expect(all).toContain('鉄くず');
    expect(all).toContain('上雑品');
    expect(all).not.toContain('クロム');
    expect(all).not.toContain('13インチ');
  });

  it('検索しても出てこない — 出したいなら後台で分類を付ける', async () => {
    const { view } = await open([iron, stray]);
    fireEvent.change(screen.getByPlaceholderText('品目を検索...'), { target: { value: 'クロム' } });
    expect(names(view.container)).toEqual([]);
    expect(screen.getAllByText('該当する商品がありません').length).toBeGreaterThan(0);
  });

  it('総数も過濾後を数える', async () => {
    await open([iron, scrap, stray, stray2]);
    expect(screen.getByText('2 商品')).toBeTruthy();
  });
});

describe('過濾が効きすぎて空画面にならない', () => {
  it('分類主档が空なら過濾しない（未設定の環境で全品目が消えない）', async () => {
    categories.getAll.mockResolvedValue({ data: [] });
    const { view } = await open([iron, stray]);
    expect(names(view.container)).toContain('クロム');
  });

  it('分類主档が引けなくても過濾しない', async () => {
    categories.getAll.mockRejectedValue(new Error('offline'));
    const { view } = await open([iron, stray]);
    expect(names(view.container)).toContain('クロム');
  });
});

describe('★ の群は左の一本へ固定', () => {
  it('お気に入りは左側、本体の分類は右側', async () => {
    useFavoriteStore.setState({ favoriteIds: new Set([iron.id]), frequentIds: [], loaded: true });
    const { view } = await open([iron, scrap], 7);
    expect(view.container.querySelector('.ps-pinned')).toBeNull(); // 既定はオフ＝列の幅も取らない
    turnOnFavorites();
    const pinned = view.container.querySelector<HTMLElement>('.ps-pinned')!;
    const grid = view.container.querySelector<HTMLElement>('.ps-content')!;
    expect(within(pinned).getByText('お気に入り')).toBeTruthy();
    expect(names(pinned)).toEqual(['鉄くず']);
    expect(names(grid)).toEqual(expect.arrayContaining(['鉄くず', '上雑品']));
    expect(within(grid).queryByText('お気に入り')).toBeNull();
  });

  it('★ が無ければ左の列そのものを出さない', async () => {
    const { view } = await open([iron, scrap], 7);
    expect(view.container.querySelector('.ps-pinned')).toBeNull();
  });

  it('右側は縦に流さない（一画面が要件）', async () => {
    const { view } = await open([iron, scrap], 7);
    expect(view.container.querySelector('.ps-content')!.className).toContain('overflow-hidden');
  });

  it('左側だけは縦に流せる（星が多い人のため）', async () => {
    useFavoriteStore.setState({ favoriteIds: new Set([iron.id]), frequentIds: [], loaded: true });
    const { view } = await open([iron, scrap], 7);
    turnOnFavorites();
    expect(view.container.querySelector('.ps-pinned')!.className).toContain('overflow-y-auto');
  });
});
