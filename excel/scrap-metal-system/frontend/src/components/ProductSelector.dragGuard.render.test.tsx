// @vitest-environment jsdom
/**
 * 防手滑（裁定 201〔仮番〕第 2 期 ⑦ drag-guard・大王 2026-11-06 批）を本物の ProductSelector で確かめる。
 * 押して 0.18 秒未満は 16px までの揺れを点選に・それ以後は 8px を超えたら掴む。判断は utils/productSelectorDragGuard.ts。
 * 時刻は performance.now を差し込む（setTimeout で待たない）。版面の差し込みは recategorize の試験と同じ。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { productApi } from '../api/products';
import type { Product } from '../types';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [
  { id: 1, name: '鉄類', color: '#475569', icon: '⚙️' }, { id: 2, name: '銅類', color: '#c2410c', icon: '🔶' }, { id: 3, name: 'アルミ', color: '#0369a1', icon: '💠' },
] }) } }));
vi.mock('../api/products', () => ({ productApi: { batchMoveCategory: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

const mk = (id: number, name: string, category: string) =>
  ({ id, name, category, unitPrice: 100 + id, dustRate: 0, priceDirection: 'flat' }) as Product;
const P = [mk(1, '鉄くずA', '鉄類'), mk(2, '鉄くずB', '鉄類'), mk(4, '銅A', '銅類'), mk(5, '銅B', '銅類'), mk(6, 'アルミ缶', 'アルミ')];
const move = vi.mocked(productApi.batchMoveCategory);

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
const ghosts = () => document.body.querySelectorAll(':scope > .ps-tile[aria-hidden="true"]').length;
const tileOf = (c: HTMLElement, name: string) => [...c.querySelectorAll<HTMLElement>('.ps-tile')].find((t) => t.textContent?.includes(name))!;

async function open(onSelect = vi.fn()) {
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const view = render(<ProductSelector products={P} onSelect={onSelect} onClose={vi.fn()} operatorId={7} />);
  await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
  document.elementFromPoint = () => tileOf(view.container, '銅A');
  return { ...view, onSelect };
}

describe('⑦ 防手滑：手の揺れは掴まない', () => {
  it('🔴 押してすぐ 12px 揺れても掴まず、そのまま離せば点選（品目が選ばれる）', async () => {
    const { container, onSelect } = await open();
    const t = tileOf(container, '鉄くずA');
    now = 1000;
    await act(async () => { ptr('pointerdown', 50, 10, t); });
    now = 1100; // 0.1 秒
    await act(async () => { ptr('pointermove', 62, 10); });
    expect(ghosts(), '掴んでいない').toBe(0);
    await act(async () => { ptr('pointerup', 62, 10); fireEvent.click(t); });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe(1);
  });

  it('🔴 0.18 秒以上押してから 10px 動かせば掴む（本当に動かしたい手は変えない）', async () => {
    const { container } = await open();
    const t = tileOf(container, '鉄くずA');
    now = 1000;
    await act(async () => { ptr('pointerdown', 50, 10, t); });
    now = 1200;
    await act(async () => { ptr('pointermove', 60, 10); });
    expect(ghosts()).toBe(1);
    await act(async () => { ptr('pointerup', 60, 10); });
  });

  it('押してすぐでも 20px 動かせば掴む', async () => {
    const { container } = await open();
    const t = tileOf(container, '鉄くずA');
    now = 1000;
    await act(async () => { ptr('pointerdown', 50, 10, t); });
    now = 1050;
    await act(async () => { ptr('pointermove', 70, 10); });
    expect(ghosts()).toBe(1);
    await act(async () => { ptr('pointerup', 70, 10); });
  });

  it('🔴 0.18 秒以上押しても 8px 以内なら掴まない（旧い 4px の門は使わない）', async () => {
    const { container } = await open();
    const t = tileOf(container, '鉄くずA');
    now = 1000;
    await act(async () => { ptr('pointerdown', 50, 10, t); });
    now = 1500;
    await act(async () => { ptr('pointermove', 56, 10); });
    expect(ghosts()).toBe(0);
    await act(async () => { ptr('pointerup', 56, 10); });
  });
});
