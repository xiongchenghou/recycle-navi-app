// @vitest-environment jsdom
/**
 * 商品選択の弾窓の検索は、入力欄（SlipForm の品名）と**同じ一致・同じ順位**。
 * 以前は `name.includes(q)` で、「あるみ」「pika」は入力欄では当たるのに弾窓だけ 0 件だった。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { translate } from '../i18n';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));

const mk = (id: number, name: string, category: string) =>
  ({ id, name, category, unitPrice: 100 + id, dustRate: 0, priceDirection: 'flat' }) as Product;
const products = [
  mk(1, 'アルミ缶', 'アルミ'),
  mk(2, 'アルミサッシ', 'アルミ'),
  mk(3, 'ピカ線', '銅類'),
  mk(4, '銅くずアルミ混', '銅類'),
];

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useFavoriteStore.setState({ favoriteIds: new Set(), useCount: new Map(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(onSelect = vi.fn()) {
  const view = render(<ProductSelector products={products} onSelect={onSelect} onClose={vi.fn()} operatorId={7} />);
  const input = screen.getByPlaceholderText(translate('ja-JP', 'ui.productSelector.searchPlaceholder')) as HTMLInputElement;
  return { view, input, onSelect };
}
const names = (c: HTMLElement) => [...c.querySelectorAll('.ps-tile')].map((e) => e.textContent ?? '');

describe('ProductSelector 検索（入力欄と同じ関数）', () => {
  it('🔴 ひらがな「あるみ」でカタカナ名に当たる／ローマ字も当たる（陽性対照: 無関係な「ピカ線」は出ない）', () => {
    const { view, input } = open();
    fireEvent.change(input, { target: { value: 'あるみ' } });
    const t = names(view.container).join('|');
    expect(t).toContain('アルミ缶');
    expect(t).toContain('アルミサッシ');
    expect(t).not.toContain('ピカ線');
    fireEvent.change(input, { target: { value: 'pika' } });
    expect(names(view.container).join('|')).toContain('ピカ線');
  });

  it('分類の中も得点順（前方一致「アルミ缶」「アルミサッシ」が部分一致「銅くずアルミ混」より先）', () => {
    const { view, input } = open();
    fireEvent.change(input, { target: { value: 'アルミ' } });
    const order = names(view.container).map((x) => x.replace(/[¥\d,.\s]+.*$/, ''));
    expect(order.findIndex((x) => x.startsWith('アルミ缶'))).toBeLessThan(order.findIndex((x) => x.startsWith('銅くず')));
  });

  it('当たった所に印が付く（直接一致のみ）', () => {
    const { view, input } = open();
    fireEvent.change(input, { target: { value: 'アルミ' } });
    const hits = [...view.container.querySelectorAll('[data-testid="ps-hit"]')].map((e) => e.textContent);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h === 'アルミ')).toBe(true);
  });

  it('Enter＝一番上の当たりを選ぶ（検索欄から）', () => {
    const { input, onSelect } = open();
    fireEvent.change(input, { target: { value: 'あるみ' } });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].name).toBe('アルミサッシ'); // 同点は五十音（サ＜缶）
  });

  it('当たりが 0 件なら Enter は何も選ばない', () => {
    const { input, onSelect } = open();
    fireEvent.change(input, { target: { value: 'zzzz' } });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('↓ で当たりの札へ入り、さらに ↓ で次へ進み、Enter でその札を選ぶ', () => {
    const { input, onSelect } = open();
    input.focus();
    fireEvent.change(input, { target: { value: 'アルミ' } });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect.mock.calls[0][0].name).toBe('アルミ缶'); // 1 回目の↓で サッシ、2 回目で 缶
  });

  it('🔴 IME 変換中の Enter／↓ では何も選ばない・格子へも入らない（確定の Enter を商品選択に取らない）', () => {
    const { input, onSelect } = open();
    input.focus();
    fireEvent.change(input, { target: { value: 'あるみ' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
    fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true, keyCode: 229 });
    expect(onSelect).not.toHaveBeenCalled();
    // 変換が終われば同じ Enter で選べる（陽性対照）
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('ゴミは商品選択に出さない（裁定 151〔仮番〕・D 草稿 v3 ③）', () => {
  it('一覧にも検索にも出ない（陽性対照: 同じ分類の貨物は出る）', () => {
    const view = render(<ProductSelector products={[...products, mk(9, 'ゴミ', 'アルミ')]} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} />);
    expect(names(view.container).join('|')).toContain('アルミ缶');
    expect(names(view.container).join('|')).not.toContain('ゴミ');
    const input = screen.getByPlaceholderText(translate('ja-JP', 'ui.productSelector.searchPlaceholder')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ごみ' } });
    expect(names(view.container).join('|')).not.toContain('ゴミ');
  });
});
