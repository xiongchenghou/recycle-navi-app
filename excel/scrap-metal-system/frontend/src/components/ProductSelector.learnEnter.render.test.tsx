// @vitest-environment jsdom
// 🔴 A 査読 #912（psbest）: 弾窓の Enter（searchBest）が学習を見ずに素の matchScore だけで選んでも、
//   utils 層の試験（isBetterMatch と rankProductMatches の一致）は緑のままだった。弾窓そのもので固定する。
//   同点の候補を別の分類に置き、学習した方が後ろの分類に居ても Enter がそちらを選ぶこと。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { translate } from '../i18n';
import { appendLearn, learnKey } from '../utils/productQueryLearn';
import { productSelectorPrefsKey } from '../utils/productSelectorPrefs';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));

const mk = (id: number, name: string, category: string) =>
  ({ id, name, category, unitPrice: 100 + id, dustRate: 0, priceDirection: 'flat' }) as Product;
const products = [mk(1, 'アルミサッシ', 'アルミ'), mk(2, 'アルミ線', '銅類')];

let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ loginCode: null });
  useFavoriteStore.setState({ favoriteIds: new Set(), useCount: new Map(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function enterWith(query: string) {
  const onSelect = vi.fn();
  render(<ProductSelector products={products} onSelect={onSelect} onClose={vi.fn()} operatorId={7} />);
  const input = screen.getByPlaceholderText(translate('ja-JP', 'ui.productSelector.searchPlaceholder')) as HTMLInputElement;
  fireEvent.change(input, { target: { value: query } });
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(onSelect).toHaveBeenCalledTimes(1);
  return onSelect.mock.calls[0][0].name as string;
}

describe('商品弾窓の Enter と学習', () => {
  it('陽性対照: 学習が無ければ前の分類の アルミサッシ', () => {
    expect(enterWith('アルミ')).toBe('アルミサッシ');
  });

  it('🔴 「アルミ → アルミ線」を学習済みなら、後ろの分類でも Enter は アルミ線（psbest で赤）', () => {
    const key = learnKey(productSelectorPrefsKey(null, 7));
    storage.set(key, JSON.stringify(appendLearn([], 'アルミ', products[1], Date.now())));
    expect(enterWith('アルミ')).toBe('アルミ線');
  });
});
