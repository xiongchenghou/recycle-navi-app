// @vitest-environment jsdom
/**
 * ★常用（頻度で自動に並ぶ群）は**出さない** —— 大王裁定 2026-09-20「热门产品那个去掉，挺腻死了」。
 * ★列はお気に入りだけ。frequentIds が入っていても、群も 🔥 切替も画面に出ない。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { translate } from '../i18n';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));

const iron = { id: 1, name: '鉄くず', category: '鉄類', unitPrice: 43, dustRate: 5, priceDirection: 'flat' } as Product;
const copper = { id: 2, name: '銅A', category: '銅類', unitPrice: 2070, dustRate: 0, priceDirection: 'up' } as Product;

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('ProductSelector — ★常用 は出さない', () => {
  it('🔴 frequentIds が在っても「常用」の群は描かれない（お気に入りは描かれる＝陽性対照）', () => {
    useFavoriteStore.setState({ favoriteIds: new Set([copper.id]), frequentIds: [iron.id, copper.id], loaded: true });
    const view = render(<ProductSelector products={[iron, copper]} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} />);
    // ★お気に入りの列は既定でオフ（2026-10-09）。陽性対照のため外観・テンプレートで開く
    fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
    const text = view.container.textContent ?? '';
    const frequentLabel = translate('ja-JP', 'ui.productSelector.group.frequent');
    const favoritesLabel = translate('ja-JP', 'ui.productSelector.group.favorites');
    expect(frequentLabel.length).toBeGreaterThan(0);
    expect(text).toContain(favoritesLabel);   // ★お気に入り は居る
    expect(text).not.toContain(frequentLabel); // ★常用 は居ない
    expect(view.container.querySelector('[data-cat-key="★常用"]')).toBeNull();
    expect(view.container.querySelector('[data-cat-key="★お気に入り"]')).not.toBeNull();
  });

  it('🔥 の切替そのものが無い', () => {
    useFavoriteStore.setState({ favoriteIds: new Set(), frequentIds: [iron.id], loaded: true });
    render(<ProductSelector products={[iron, copper]} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} />);
    expect(screen.queryByRole('switch', { name: translate('ja-JP', 'ui.productSelector.showFrequentToggle') })).toBeNull();
  });
});
