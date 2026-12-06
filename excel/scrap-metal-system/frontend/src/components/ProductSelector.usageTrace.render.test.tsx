// @vitest-environment jsdom
/**
 * 商品選択の使い方の記録（裁定 201〔仮番〕第 2 期 ⑬・大王 2026-11-06 批「関閉・拖拽・撤销・还原・恢复を開単軌跡へ」）。
 * 本物の ProductSelector を押して traceUsage に何が渡るかを見る。値（品名・分類名・id）は載せない。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { productApi } from '../api/products';
import { traceUsage } from '../utils/pcTrace/usageTrace';
import type { Product } from '../types';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [
  { id: 1, name: '鉄類', color: '#475569', icon: '⚙️' }, { id: 2, name: '銅類', color: '#c2410c', icon: '🔶' }, { id: 3, name: 'アルミ', color: '#0369a1', icon: '💠' },
] }) } }));
vi.mock('../api/products', () => ({ productApi: { batchMoveCategory: vi.fn(), activate: vi.fn(), getRecentProductChanges: vi.fn() } }));
vi.mock('../api/productSelectorTemplates', async (orig) => {
  const m = await orig<typeof import('../api/productSelectorTemplates')>();
  return { productSelectorTemplatesApi: { ...m.productSelectorTemplatesApi, events: vi.fn().mockResolvedValue([]) } };
});
vi.mock('../utils/pcTrace/usageTrace', () => ({ traceUsage: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

const mk = (id: number, name: string, category: string) =>
  ({ id, name, category, unitPrice: 100 + id, dustRate: 0, priceDirection: 'flat' }) as Product;
const P = [mk(1, '鉄くずA', '鉄類'), mk(2, '鉄くずB', '鉄類'), mk(4, '銅A', '銅類'), mk(5, '銅B', '銅類'), mk(6, 'アルミ缶', 'アルミ')];
const move = vi.mocked(productApi.batchMoveCategory);
const activate = vi.mocked(productApi.activate);
const recent = vi.mocked(productApi.getRecentProductChanges);
const trace = vi.mocked(traceUsage);

const origRect = Element.prototype.getBoundingClientRect;
const origEFP = document.elementFromPoint;
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k),
  });
  useLayoutStore.setState({ locale: 'ja-JP', resolvedTheme: 'light' } as never);
  useAuthStore.setState({ loginCode: 'kuma' } as never);
  useFavoriteStore.setState({ favoriteIds: new Set(), useCount: new Map(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  move.mockReset().mockResolvedValue({} as never);
  activate.mockReset().mockResolvedValue({} as never);
  recent.mockReset().mockResolvedValue({ data: [] } as never);
  trace.mockReset();
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList?.contains('ps-content') ? 1800 : 100; } });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.classList?.contains('ps-content') ? 800 : 30; } });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const el = this as HTMLElement;
    const r = (w: number, h: number) => ({ x: 0, y: 0, left: 0, top: 0, right: w, bottom: h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
    if (el.classList?.contains('ps-content')) return r(1800, 800);
    if (el.classList?.contains('ps-tile')) return r(200, 50);
    // 見出しは分類ごとに別の場所（掴んだ時点の矩形で当たりを取るので、全部が原点に重なると判定できない）
    if (el.dataset?.runHeader) {
      const x = ({ 鉄類: 0, 銅類: 300, アルミ: 600 } as Record<string, number>)[el.dataset.runHeader] ?? 900;
      return { x, y: 0, left: x, top: 0, right: x + 200, bottom: 30, width: 200, height: 30, toJSON: () => ({}) } as DOMRect;
    }
    if (el.dataset?.catKey) return r(200, 30 + el.querySelectorAll('.ps-tile').length * 56);
    if (el.parentElement?.classList?.contains('ps-columns')) return r(Number(/repeat\(\d+,\s*(\d+)px\)/.exec((el.parentElement as HTMLElement).style.gridTemplateColumns)?.[1] ?? 200), 100);
    return r(100, 30);
  };
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Element.prototype.getBoundingClientRect = origRect;
  document.elementFromPoint = origEFP;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
});

let now = 1000;
const ptr = (type: string, x: number, y: number, target?: Element | Window) =>
  (target ?? window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
const tileOf = (c: HTMLElement, name: string) => [...c.querySelectorAll<HTMLElement>('.ps-tile')].find((t) => t.textContent?.includes(name))!;
const calls = (name: string) => trace.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
/** 記録の中身に品名・分類名・id が混ざっていないか（数・種類・真偽だけ） */
const noValues = () => trace.mock.calls.forEach(([, meta]) => {
  const s = JSON.stringify(meta ?? {});
  expect(s).not.toMatch(/鉄|銅|アルミ/);
  expect(s).not.toMatch(/"id"/);
});

async function open(onClose = vi.fn()) {
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  now = 1000;
  const view = render(<ProductSelector products={P} onSelect={vi.fn()} onClose={onClose} operatorId={7} />);
  await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
  document.elementFromPoint = () => tileOf(view.container, '銅A');
  return { ...view, onClose };
}

describe('⑬ 商品選択の使い方を開単軌跡へ', () => {
  it('🔴 閉じる釦: PS_CLOSE（by=button・開いていた時間・掴んだ回数 0）を 1 件、そのあと閉じる', async () => {
    const { onClose } = await open();
    now = 4500;
    fireEvent.click(screen.getByTitle('閉じる （Esc）'));
    expect(calls('PS_CLOSE')).toEqual([{ by: 'button', openMs: 3500, drags: 0 }]);
    expect(onClose).toHaveBeenCalledTimes(1);
    noValues();
  });

  it('🔴 Esc で閉じると by=esc', async () => {
    const { onClose } = await open();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(calls('PS_CLOSE').map((m) => (m as { by: string }).by)).toEqual(['esc']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('🔴 窓の外（暗い所）を押して閉じると by=backdrop（blank と混ぜない）', async () => {
    const { onClose } = await open();
    const backdrop = document.querySelector<HTMLElement>('div[role="presentation"].fixed.inset-0');
    expect(backdrop).toBeTruthy();
    fireEvent.click(backdrop!);
    expect(calls('PS_CLOSE').map((m) => (m as { by: string }).by)).toEqual(['backdrop']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('閉じたときの記録も開いた伝票の軌跡へ（traceKey を渡す）', async () => {
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const view = render(<ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabA#1" />);
    await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
    fireEvent.click(screen.getByTitle('閉じる （Esc）'));
    expect(trace.mock.calls.filter((c) => c[0] === 'PS_CLOSE').map((c) => c[2])).toEqual(['tabA#1']);
  });

  it('🔴 札を掴んで別の札の所で離す: PS_DRAG（item・moved）。閉じたときの drags に数える', async () => {
    const { container } = await open();
    const t = tileOf(container, '鉄くずA');
    await act(async () => { ptr('pointerdown', 50, 10, t); });
    now = 1300;
    await act(async () => { ptr('pointermove', 320, 70); });
    await act(async () => { ptr('pointermove', 322, 72); await new Promise((r) => setTimeout(r, 80)); });
    await act(async () => { ptr('pointerup', 322, 72); await new Promise((r) => setTimeout(r, 200)); });
    const d = calls('PS_DRAG');
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ kind: 'item' });
    expect(d[0]).toEqual({ kind: 'item', end: 'moved' });
    fireEvent.click(screen.getByTitle('閉じる （Esc）'));
    expect(calls('PS_CLOSE')[0]).toMatchObject({ drags: 1 });
    noValues();
  });

  it('掴んで Esc で取り消すと PS_DRAG（cancel）。窓は閉じない', async () => {
    const { container, onClose } = await open();
    const t = tileOf(container, '鉄くずA');
    await act(async () => { ptr('pointerdown', 50, 10, t); });
    now = 1300;
    await act(async () => { ptr('pointermove', 320, 70); });
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(calls('PS_DRAG')).toEqual([{ kind: 'item', end: 'cancel' }]);
    expect(onClose).not.toHaveBeenCalled();
    expect(calls('PS_CLOSE')).toEqual([]);
  });

  it('🔴 ⑥ 変更履歴から戻す: 外観の「変更履歴」→ 分類変更の行で元の分類へ（同じ書き込み口）・外した品目を選択肢へ。どちらも PS_UNDO（fromLog）', async () => {
    recent.mockResolvedValue({ data: [
      { id: 21, productId: 4, productName: '銅A', oldPrice: 104, newPrice: 104, changeType: 'CATEGORY', changeReason: '分類変更: 鉄類 → 銅類', createdAt: '2026-11-05T09:00:00' },
      { id: 22, productId: 99, productName: '真鍮', oldPrice: 500, newPrice: 500, changeType: 'DEACTIVATE', createdAt: '2026-11-04T09:00:00' },
      { id: 23, productId: 1, productName: '鉄くずA', oldPrice: 101, newPrice: 101, changeType: 'DEACTIVATE', createdAt: '2026-11-03T09:00:00' },
    ] } as never);
    const onProductsChanged = vi.fn();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const view = render(<ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} onProductsChanged={onProductsChanged} />);
    await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
    fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
    fireEvent.click(screen.getByTestId('ps-log-open'));
    expect(screen.getByTestId('ps-tpl-log')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('ps-log-undo-p000000000021')).toBeTruthy());
    // 鉄くずA は選択肢に出ている＝外した記録が在っても戻す釦は出さない
    expect(screen.queryByTestId('ps-log-undo-p000000000023')).toBeNull();

    fireEvent.click(screen.getByTestId('ps-log-undo-p000000000021'));
    await waitFor(() => expect(screen.getByTestId('ps-log-done-p000000000021')).toBeTruthy());
    expect(move).toHaveBeenCalledWith([4], '鉄類', 1);
    fireEvent.click(screen.getByTestId('ps-log-undo-p000000000022'));
    await waitFor(() => expect(screen.getByTestId('ps-log-done-p000000000022')).toBeTruthy());
    expect(activate).toHaveBeenCalledWith(99);
    expect(calls('PS_UNDO')).toEqual([{ what: 'recat', ok: true, fromLog: true }, { what: 'remove', ok: true, fromLog: true }]);
    expect(onProductsChanged).toHaveBeenCalledTimes(2);
    noValues();
  });

  it('🔴 ⑥ 変更履歴から戻すの記録は、押した時点の伝票の軌跡へ（応答までにタブを替えても混ざらない）', async () => {
    recent.mockResolvedValue({ data: [
      { id: 22, productId: 99, productName: '真鍮', oldPrice: 500, newPrice: 500, changeType: 'DEACTIVATE', createdAt: '2026-11-04T09:00:00' },
    ] } as never);
    let release!: () => void;
    activate.mockImplementation(() => new Promise((res) => { release = () => res({} as never); }));
    const ui = (key: string) => <ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey={key} />;
    const view = render(ui('tabA#1'));
    await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
    fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
    fireEvent.click(screen.getByTestId('ps-log-open'));
    await waitFor(() => expect(screen.getByTestId('ps-log-undo-p000000000022')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ps-log-undo-p000000000022'));
    await waitFor(() => expect(activate).toHaveBeenCalledWith(99));
    view.rerender(ui('tabB#2'));
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByTestId('ps-log-done-p000000000022')).toBeTruthy());
    expect(trace.mock.calls.filter((c) => c[0] === 'PS_UNDO')).toEqual([['PS_UNDO', { what: 'remove', ok: true, fromLog: true }, 'tabA#1']]);
  });

  it('🔴 ⑥ 変更履歴から分類を戻すの記録も、押した時点の伝票の軌跡へ（F1）', async () => {
    recent.mockResolvedValue({ data: [
      { id: 21, productId: 4, productName: '銅A', oldPrice: 104, newPrice: 104, changeType: 'CATEGORY', changeReason: '分類変更: 鉄類 → 銅類', createdAt: '2026-11-05T09:00:00' },
    ] } as never);
    let release!: () => void;
    move.mockImplementation(() => new Promise((res) => { release = () => res({} as never); }));
    const ui = (key: string) => <ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey={key} />;
    const view = render(ui('tabA#1'));
    await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
    fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
    fireEvent.click(screen.getByTestId('ps-log-open'));
    await waitFor(() => expect(screen.getByTestId('ps-log-undo-p000000000021')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ps-log-undo-p000000000021'));
    await waitFor(() => expect(move).toHaveBeenCalledWith([4], '鉄類', 1));
    view.rerender(ui('tabB#2'));
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByTestId('ps-log-done-p000000000021')).toBeTruthy());
    expect(trace.mock.calls.filter((c) => c[0] === 'PS_UNDO')).toEqual([['PS_UNDO', { what: 'recat', ok: true, fromLog: true }, 'tabA#1']]);
  });

  it('🔴 ⑥ 快捷键 psTplLog で変更履歴が開く（既定キーは無い・裁定 234）', async () => {
    await open();
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplLog' })); });
    expect(screen.getByTestId('ps-tpl-log')).toBeTruthy();
  });
});
