// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProductSelector from './ProductSelector';
import selectorSrc from './ProductSelector.tsx?raw';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { Product } from '../types';
import { jstToday } from '../utils/priceHistoryStats';
const api = vi.hoisted(() => ({ getPriceHistoryBetween: vi.fn(), update: vi.fn() }));
vi.mock('../api/products', () => ({ productApi: api }));
vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
const product = { id: 17, name: '履歴試験商品', category: '雑品類', unit: '本', unitPrice: 100, dustRate: 0, priceDirection: 'flat' } as Product;
beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useFavoriteStore.setState({ favoriteIds: new Set(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  api.getPriceHistoryBetween.mockResolvedValue({ data: [{ id: 1, productId: 17, productName: product.name, oldPrice: 100, newPrice: 100, changeType: 'RENAME', changeReason: '名称変更: 旧名 → 履歴試験商品', createdAt: '2026-09-06T09:00:00' }] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('picker history is read-only and nested', () => {
  it('履歴の窓を滚っても「✕」が上に残る CSS を選品窓が読み込む（PR4 で旧小窓と一緒に外れて実ブラウザで消えた）', () => {
    const src = selectorSrc;
    expect(src).toMatch(/^import '\.\.\/styles\/product-history\.css';$/m);
    expect(src).toContain('className="product-history-dialog"');
  });
  it.each(['close', 'escape', 'backdrop'])('%s closes only history and preserves uncommitted price input', async method => {
    const onClose = vi.fn(); const onSelect = vi.fn();
    const { container } = render(<ProductSelector products={[product]} onSelect={onSelect} onClose={onClose} />);
    const desktop = within(container.querySelector<HTMLElement>('.ps-content')!);
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));
    const input = desktop.getByRole('textbox') as HTMLInputElement;
    input.focus(); fireEvent.change(input, { target: { value: '321' } });
    fireEvent.click(desktop.getByTitle('価格履歴'));
    const dialog = await screen.findByRole('dialog', { name: '商品変更履歴' });
    expect(await within(dialog).findByTestId('price-hist-none')).toBeTruthy();
    expect(api.update).not.toHaveBeenCalled();
    if (method === 'close') fireEvent.click(within(dialog).getByRole('button', { name: '閉じる' }));
    if (method === 'escape') fireEvent.keyDown(dialog, { key: 'Escape' });
    if (method === 'backdrop') fireEvent.click(container.querySelector('.system-modal__backdrop')!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled(); expect(onSelect).not.toHaveBeenCalled(); expect(api.update).not.toHaveBeenCalled();
    expect(input.value).toBe('321'); expect(document.activeElement).toBe(input);
  });
  it('offers a direct mobile history action without editing or selecting the product', async () => {
    const onClose = vi.fn(); const onSelect = vi.fn();
    const { container } = render(<ProductSelector products={[product]} onSelect={onSelect} onClose={onClose} />);
    const mobile = within(container.querySelector<HTMLElement>('.ps-mobile')!);
    fireEvent.click(mobile.getByRole('button', { name: /雑品類/ }));
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));
    fireEvent.click(mobile.getByRole('button', { name: '履歴試験商品 · 商品変更履歴' }));
    expect(await screen.findByRole('dialog', { name: '商品変更履歴' })).toBeTruthy();
    // 商品管理の右欄と同じ部品（D 稿 DdU9utkG ⑤・裁定 299）。期初を出すため全期間を取る
    expect(within(await screen.findByRole('dialog')).getByTestId('product-price-history')).toBeTruthy();
    expect(api.getPriceHistoryBetween).toHaveBeenCalledWith(17, '1970-01-01', jstToday());
    expect(onSelect).not.toHaveBeenCalled(); expect(api.update).not.toHaveBeenCalled();
  });
  it('consumes Escape before any host window listener can close the picker in the same event', async () => {
    const leakedEscape = vi.fn();
    window.addEventListener('keydown', leakedEscape);
    try {
      const onClose = vi.fn();
      const { container } = render(<ProductSelector products={[product]} onSelect={vi.fn()} onClose={onClose} />);
      const mobile = within(container.querySelector<HTMLElement>('.ps-mobile')!);
      fireEvent.click(mobile.getByRole('button', { name: /雑品類/ }));
      fireEvent.click(screen.getByTestId('ps-edit-toggle'));
      fireEvent.click(mobile.getByRole('button', { name: '履歴試験商品 · 商品変更履歴' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(leakedEscape).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally { window.removeEventListener('keydown', leakedEscape); }
  });
  it('keeps retry focus in the dialog and Escape closes only that dialog after the retry button disappears', async () => {
    api.getPriceHistoryBetween.mockRejectedValueOnce(new Error('temporary failure'));
    const onClose = vi.fn();
    const { container } = render(<ProductSelector products={[product]} onSelect={vi.fn()} onClose={onClose} />);
    const desktop = within(container.querySelector<HTMLElement>('.ps-content')!);
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));
    fireEvent.click(desktop.getByTitle('価格履歴'));
    const dialog = await screen.findByRole('dialog');
    const alert = await within(dialog).findByRole('alert');
    const retry = within(alert).getByRole('button');
    retry.focus();
    fireEvent.click(retry);
    expect(await within(dialog).findByTestId('price-hist-none')).toBeTruthy();
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(api.update).not.toHaveBeenCalled();
  });
  it('consumes Escape even when focus was lost to BODY', async () => {
    const onClose = vi.fn(); const leakedEscape = vi.fn();
    const { container } = render(<ProductSelector products={[product]} onSelect={vi.fn()} onClose={onClose} />);
    const desktop = within(container.querySelector<HTMLElement>('.ps-content')!);
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));
    fireEvent.click(desktop.getByTitle('価格履歴'));
    const dialog = await screen.findByRole('dialog');
    (dialog as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    window.addEventListener('keydown', leakedEscape);
    try {
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(leakedEscape).not.toHaveBeenCalled();
    } finally { window.removeEventListener('keydown', leakedEscape); }
  });
  it('leaves history open when Escape belongs to IME composition', async () => {
    const onClose = vi.fn();
    const { container } = render(<ProductSelector products={[product]} onSelect={vi.fn()} onClose={onClose} />);
    const desktop = within(container.querySelector<HTMLElement>('.ps-content')!);
    fireEvent.click(screen.getByTestId('ps-edit-toggle'));
    fireEvent.click(desktop.getByTitle('価格履歴'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape', isComposing: true });
    expect(screen.getByRole('dialog')).toBe(dialog);
    fireEvent.keyDown(dialog, { key: 'Escape', keyCode: 229 });
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(onClose).not.toHaveBeenCalled();
  });
});
