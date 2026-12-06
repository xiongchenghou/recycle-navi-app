// @vitest-environment jsdom
// 右クリック「選択肢から外す…」— 大王 2026-10-06（使わない品目を品目選択から外したい）。
// 物理削除ではなく既存の無効化（PUT /products/{id}/deactivate）。戻すのは activate。過去の伝票・価格履歴は残る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { translate } from '../i18n';
import type { Product } from '../types';
import { traceUsage } from '../utils/pcTrace/usageTrace';

vi.mock('../utils/pcTrace/usageTrace', () => ({ traceUsage: vi.fn() })); // ⑬ 記録の中身を見る
vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
const deactivate = vi.fn();
const activate = vi.fn();
const hardDelete = vi.fn();
vi.mock('../api/products', () => ({
  productApi: {
    update: vi.fn().mockResolvedValue({ data: {} }),
    deactivate: (...a: unknown[]) => deactivate(...a),
    activate: (...a: unknown[]) => activate(...a),
    delete: (...a: unknown[]) => hardDelete(...a),
  },
}));
const toastFn = vi.fn();
const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: Object.assign((...a: unknown[]) => toastFn(...a), { error: (...a: unknown[]) => toastError(...a), success: vi.fn() }) }));

const iron = { id: 1, name: '鉄くず', category: '鉄類', unit: 'kg', unitPrice: 43, dustRate: 5, priceDirection: 'up' } as Product;
const long = { id: 2, name: '長尺', category: '鉄類', unit: 'kg', unitPrice: 35, dustRate: 0, priceDirection: 'flat' } as Product;
const ja = (key: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ja-JP', key, p);

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useFavoriteStore.setState({ favoriteIds: new Set(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  deactivate.mockReset().mockResolvedValue({});
  activate.mockReset().mockResolvedValue({});
  hardDelete.mockReset();
  toastFn.mockReset(); toastError.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(withCallback = true) {
  const onProductsChanged = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <ProductSelector products={[iron, long]} onSelect={vi.fn()} onClose={onClose} operatorId={7}
      onProductsChanged={withCallback ? onProductsChanged : undefined} />
  );
  const desktop = view.container.querySelector<HTMLElement>('.ps-content')!;
  return { desktop, onProductsChanged, onClose };
}
const tileOf = (root: HTMLElement, p: Product) => root.querySelector<HTMLElement>(`[data-product-id="${p.id}"]`)!;
const openMenuOn = (desktop: HTMLElement, p: Product) => fireEvent.contextMenu(tileOf(desktop, p));
const removeItem = () => screen.queryByRole('menuitem', { name: ja('ui.productSelector.menu.removeOption') });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('右クリックメニューの「選択肢から外す…」', () => {
  it('メニューの末尾に出る（既存の項目は残る）', () => {
    const { desktop } = open();
    openMenuOn(desktop, long);
    const items = screen.getAllByRole('menuitem').map(e => e.textContent);
    expect(items[items.length - 1]).toBe(ja('ui.productSelector.menu.removeOption'));
    expect(items).toContain(ja('ui.productSelector.priceHistory'));
  });
  it('反映先（onProductsChanged）が無い呼び出し元には出さない — 外しても一覧が変わらない釦は置かない', () => {
    const { desktop } = open(false);
    openMenuOn(desktop, long);
    expect(removeItem()).toBeNull();
  });
});

describe('確認 → 無効化 → 元に戻す', () => {
  it('押すと確認が出る。名前と「過去の伝票と価格履歴は残る」を言い、まだ API は呼ばない', () => {
    const { desktop } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(ja('ui.productSelector.remove.title', { name: '長尺' }))).toBeTruthy();
    expect(dialog.textContent).toContain(ja('ui.productSelector.remove.body'));
    expect(dialog.textContent).toContain(ja('ui.productSelector.remove.restoreHint'));
    expect(deactivate).not.toHaveBeenCalled();
  });
  it('「戻る」なら何も起きない', () => {
    const { desktop, onProductsChanged } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ja('ui.productSelector.remove.cancel') }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(deactivate).not.toHaveBeenCalled();
    expect(onProductsChanged).not.toHaveBeenCalled();
  });
  it('Esc は確認だけを閉じる（品目選択は閉じない）', () => {
    const { desktop, onClose } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(deactivate).not.toHaveBeenCalled();
  });
  it('確認すると deactivate（物理削除ではない）を 1 回だけ呼び、一覧を取り直し、8 秒の「元に戻す」付きで知らせる', async () => {
    const { desktop, onProductsChanged } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: ja('ui.productSelector.remove.confirm') });
    // 二重押し: 再描画（disabled）が間に入らない同一拍で 2 回押しても 1 回に畳む
    act(() => { confirm.click(); confirm.click(); });
    await flush();
    expect(deactivate).toHaveBeenCalledExactlyOnceWith(long.id);
    expect(hardDelete).not.toHaveBeenCalled();
    expect(onProductsChanged).toHaveBeenCalledTimes(1);
    const [message, options] = toastFn.mock.calls[0] as [string, { duration: number; action: { label: string; onClick: () => void } }];
    expect(message).toBe(ja('ui.productSelector.remove.done', { name: '長尺' }));
    expect(options.duration).toBe(8000);
    expect(options.action.label).toBe(ja('ui.productSelector.remove.undo'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('「元に戻す」は activate を呼んで一覧を取り直す', async () => {
    const { desktop, onProductsChanged } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ja('ui.productSelector.remove.confirm') }));
    await flush();
    const options = toastFn.mock.calls[0][1] as { action: { onClick: () => void } };
    await act(async () => { options.action.onClick(); });
    await flush();
    expect(activate).toHaveBeenCalledExactlyOnceWith(long.id);
    expect(onProductsChanged).toHaveBeenCalledTimes(2);
    expect(vi.mocked(traceUsage)).toHaveBeenCalledWith('PS_UNDO', { what: 'remove', ok: true }); // ⑬
  });
  it('🔴 ⑬ 取り消しの通知を別の伝票へ移ってから押しても、記録は外した伝票の軌跡へ（Codex P2）', async () => {
    vi.mocked(traceUsage).mockClear();
    const view = render(<ProductSelector products={[iron, long]} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} onProductsChanged={vi.fn()} traceKey="tabA#1" />);
    const desktop = view.container.querySelector<HTMLElement>('.ps-content')!;
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ja('ui.productSelector.remove.confirm') }));
    await flush();
    view.rerender(<ProductSelector products={[iron, long]} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} onProductsChanged={vi.fn()} traceKey="tabB#2" />);
    const options = toastFn.mock.calls[0][1] as { action: { onClick: () => void } };
    await act(async () => { options.action.onClick(); });
    await flush();
    expect(vi.mocked(traceUsage).mock.calls.filter((c) => c[0] === 'PS_UNDO')).toEqual([['PS_UNDO', { what: 'remove', ok: true }, 'tabA#1']]);
  });
  it('失敗したら知らせ、一覧は取り直さない', async () => {
    deactivate.mockRejectedValueOnce(new Error('boom'));
    const { desktop, onProductsChanged } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ja('ui.productSelector.remove.confirm') }));
    await flush();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(onProductsChanged).not.toHaveBeenCalled();
    expect(toastFn).not.toHaveBeenCalled();
  });
});

describe('処理中・取り消しの失敗（A の査読 #578）', () => {
  it('無効化の通信中は確認を閉じられない（戻る・Esc とも）。終わったら閉じる', async () => {
    let resolve!: () => void;
    deactivate.mockReturnValueOnce(new Promise<void>(r => { resolve = r; }));
    const { desktop, onClose } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: ja('ui.productSelector.remove.confirm') }));
    await flush();
    expect((within(dialog).getByRole('button', { name: ja('ui.productSelector.remove.cancel') }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    resolve();
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('「元に戻す」が失敗したら知らせ、一覧を取り直さない', async () => {
    activate.mockRejectedValueOnce(new Error('boom'));
    const { desktop, onProductsChanged } = open();
    openMenuOn(desktop, long);
    fireEvent.click(removeItem()!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ja('ui.productSelector.remove.confirm') }));
    await flush();
    const options = toastFn.mock.calls[0][1] as { action: { onClick: () => void } };
    await act(async () => { options.action.onClick(); });
    await flush();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(onProductsChanged).toHaveBeenCalledTimes(1);   // 外したときの 1 回だけ
    expect(vi.mocked(traceUsage)).toHaveBeenCalledWith('PS_UNDO', { what: 'remove', ok: false }); // ⑬
  });
});
