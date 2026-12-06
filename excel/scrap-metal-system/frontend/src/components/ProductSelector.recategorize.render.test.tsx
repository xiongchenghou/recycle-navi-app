// @vitest-environment jsdom
/**
 * 品目を別の大分類の見出しへ運ぶ＝分類変更（大王 2026-10-10 D v6）。
 * 見出しの上で 0.3 秒止めて離す → 確認条〔移す〕→ 主档を変更 → 8 秒だけ〔元に戻す〕。
 * 判断は版面が要る（elementFromPoint）ので、jsdom では測れる値と見出しの当たりを差し込む。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { productApi } from '../api/products';
import type { Product } from '../types';
import { traceUsage } from '../utils/pcTrace/usageTrace';

vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [
  { id: 1, name: '鉄類', color: '#475569', icon: '⚙️' }, { id: 2, name: '銅類', color: '#c2410c', icon: '🔶' }, { id: 3, name: 'アルミ', color: '#0369a1', icon: '💠' },
] }) } }));
vi.mock('../utils/pcTrace/usageTrace', () => ({ traceUsage: vi.fn() })); // ⑬ 記録の中身を見る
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function open() {
  const view = render(<ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} />);
  await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
  await waitFor(() => expect(view.container.querySelector('[data-run-header]')).toBeTruthy());
  return view;
}
const tileOf = (c: HTMLElement, name: string) => [...c.querySelectorAll<HTMLElement>('.ps-tile')].find((t) => t.textContent?.includes(name))!;
const headerOf = (c: HTMLElement, cat: string) => c.querySelector<HTMLElement>(`[data-run-header="${cat}"]`)!;
const ptr = (type: string, x: number, y: number, target?: Element | Window) =>
  (target ?? window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1 }));

/**
 * 鉄くずA を掴み、銅類の見出しの上へ運ぶ。`holdMs` 止めて離す。
 * 🔴 0.3 秒の溜め（HOVER_ARM_MS）を測るので、運ぶ間だけ偽の時計で進める。
 *    実時間の sleep だと、混んだ CI 機では「止めずに離す」の 140ms が 0.3 秒を越え、
 *    見出しが armed になって確認条へ回り ps-move-msg が出なかった（run 47612315094）。
 */
async function dragToCopperHeader(c: HTMLElement, holdMs: number, release = true) {
  const header = headerOf(c, '銅類');
  document.elementFromPoint = () => header;
  const t = tileOf(c, '鉄くずA');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  try {
    ptr('pointerdown', 50, 10, t);
    await act(async () => { ptr('pointermove', 320, 10); await vi.advanceTimersByTimeAsync(80); });
    await act(async () => { ptr('pointermove', 330, 15); await vi.advanceTimersByTimeAsync(60); });
    if (holdMs) await act(async () => { await vi.advanceTimersByTimeAsync(holdMs); });
    if (release) await act(async () => { ptr('pointerup', 330, 15); await vi.advanceTimersByTimeAsync(30); });
  } finally {
    vi.useRealTimers();
  }
}

describe('品目を別の分類の見出しへ（0.3 秒止めて離す）', () => {
  it('🔴 0.3 秒止めると見出しが「離すと分類変更」になり、離すと確認条が出る。この時点で主档はまだ変わっていない', async () => {
    const { container } = await open();
    await dragToCopperHeader(container, 400, false);
    expect(container.querySelectorAll('.ps-hd-armed')).toHaveLength(1);
    expect(headerOf(container, '銅類').className).toContain('ps-hd-armed');
    expect(screen.getAllByTestId('ps-armed-label')).toHaveLength(1); // 見出しの上に居る 1 つだけ
    await act(async () => { ptr('pointerup', 330, 15); await sleep(30); });
    const bar = screen.getByTestId('ps-recat-bar');
    expect(bar.textContent).toContain('「鉄くずA」を 鉄類 → 銅類 に移しますか？');
    expect(bar.textContent).toContain('過去の伝票の分類は変わりません');
    expect(move).not.toHaveBeenCalled();
    // 「未確定」として銅類へ先頭に置かれる
    const pending = container.querySelector<HTMLElement>('[data-ps-pending="1"]')!;
    expect(pending.textContent).toContain('未確定');
    expect(pending.closest('[data-cat-key]')?.getAttribute('data-cat-key')).toBe('銅類');
  });

  it('🔴 札の差し込みで見出しが動いても、掴んだ時点の見出しの場所で受ける（目指す見出しが跳ねて掴めない不具合・2026-10-10）', async () => {
    const { container } = await open();
    // 今の画面では指の下に札が居る（＝見出しは別の場所へ動いた）状況。それでも元の見出しの上なら分類変更の的になる
    const t = tileOf(container, '鉄くずA');
    document.elementFromPoint = () => tileOf(container, '銅A');
    ptr('pointerdown', 50, 10, t);
    await act(async () => { ptr('pointermove', 320, 10); await sleep(80); });
    await act(async () => { ptr('pointermove', 330, 15); await sleep(450); });
    expect(headerOf(container, '銅類').className).toContain('ps-hd-armed');
    expect(container.querySelectorAll('.ps-hd-armed')).toHaveLength(1);
    await act(async () => { ptr('pointerup', 330, 15); await sleep(30); });
    expect(screen.getByTestId('ps-recat-bar').textContent).toContain('鉄類 → 銅類');
  });

  it('🔴 止めずに離す（誤放）: 何も変わらず、ヒントの一言。確認条は出ない', async () => {
    const { container } = await open();
    await dragToCopperHeader(container, 0);
    expect(screen.queryByTestId('ps-recat-bar')).toBeNull();
    expect(screen.getByTestId('ps-move-msg').textContent).toContain('何も変わっていません');
    expect(move).not.toHaveBeenCalled();
    expect(tileOf(container, '鉄くずA').closest('[data-cat-key]')?.getAttribute('data-cat-key')).toBe('鉄類');
  });

  it('🔴 最高指示 111: 結果の知らせは道具帯（header）へ差し込まず、窓の下端に浮かべる（外観釦が動かない）・× で閉じる', async () => {
    const { container } = await open();
    await dragToCopperHeader(container, 0);
    const msg = screen.getByTestId('ps-move-msg');
    expect(msg.closest('header')).toBeNull();
    expect(msg.getAttribute('data-no-jump')).toBe('float');
    expect(msg.className).toContain('absolute');
    expect(msg.parentElement?.classList.contains('ps-modal')).toBe(true);
    fireEvent.click(screen.getByTestId('ps-move-close'));
    expect(screen.queryByTestId('ps-move-msg')).toBeNull();
  });

  it('🔴 〔移す〕で主档を更新（batchMoveCategory）→ 銅類へ移り、8 秒の〔元に戻す〕が出る。〔元に戻す〕で戻る', async () => {
    const { container } = await open();
    await dragToCopperHeader(container, 400);
    await act(async () => { fireEvent.click(screen.getByTestId('ps-recat-move')); await sleep(30); });
    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith([1], '銅類', 2);
    await waitFor(() => expect(screen.getByTestId('ps-move-msg').textContent).toContain('銅類 に移しました'));
    expect(screen.queryByTestId('ps-recat-bar')).toBeNull();
    expect(tileOf(container, '鉄くずA').closest('[data-cat-key]')?.getAttribute('data-cat-key')).toBe('銅類');
    const undo = screen.getByTestId('ps-move-undo');
    expect(undo.textContent).toContain('元に戻す');
    await act(async () => { fireEvent.click(undo); await sleep(30); });
    expect(move).toHaveBeenLastCalledWith([1], '鉄類', 1);
    await waitFor(() => expect(screen.getByTestId('ps-move-msg').textContent).toContain('元に戻しました'));
    expect(tileOf(container, '鉄くずA').closest('[data-cat-key]')?.getAttribute('data-cat-key')).toBe('鉄類');
    // ⑬ 掴んで分類変更の確認へ回った 1 回と、元に戻した 1 回
    expect(vi.mocked(traceUsage)).toHaveBeenCalledWith('PS_DRAG', { kind: 'item', end: 'recat' });
    expect(vi.mocked(traceUsage)).toHaveBeenCalledWith('PS_UNDO', { what: 'recat', ok: true });
  });

  it('🔴 ⑬ 分類の元に戻すの応答が返る前に別の伝票へ移っても、記録は押した伝票の軌跡へ（Codex P2）', async () => {
    vi.mocked(traceUsage).mockClear();
    const view = render(<ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabA#1" />);
    const { container } = view;
    await waitFor(() => expect(container.querySelectorAll('.ps-tile').length).toBe(P.length));
    await waitFor(() => expect(container.querySelector('[data-run-header]')).toBeTruthy());
    await dragToCopperHeader(container, 400);
    await act(async () => { fireEvent.click(screen.getByTestId('ps-recat-move')); await sleep(30); });
    await waitFor(() => expect(screen.getByTestId('ps-move-undo')).toBeTruthy());
    let release!: () => void;
    move.mockImplementationOnce(() => new Promise((r) => { release = () => r(undefined as never); }));
    await act(async () => { fireEvent.click(screen.getByTestId('ps-move-undo')); await sleep(10); });
    view.rerender(<ProductSelector products={P} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabB#2" />);
    await act(async () => { release(); await sleep(30); });
    expect(vi.mocked(traceUsage).mock.calls.filter((c) => c[0] === 'PS_UNDO')).toEqual([['PS_UNDO', { what: 'recat', ok: true }, 'tabA#1']]);
    expect(vi.mocked(traceUsage)).toHaveBeenCalledWith('PS_DRAG', { kind: 'item', end: 'recat' }, 'tabA#1');
  });

  it('🔴 確認中の Esc は確認だけを閉じ、主档も配置も動かない（弾窓は閉じない）', async () => {
    const onClose = vi.fn();
    const view = render(<ProductSelector products={P} onSelect={vi.fn()} onClose={onClose} operatorId={7} />);
    await waitFor(() => expect(view.container.querySelectorAll('.ps-tile').length).toBe(P.length));
    await dragToCopperHeader(view.container, 400);
    expect(screen.getByTestId('ps-recat-bar')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('ps-recat-bar')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
    expect(tileOf(view.container, '鉄くずA').closest('[data-cat-key]')?.getAttribute('data-cat-key')).toBe('鉄類');
  });

  it('API が失敗したら元のまま・エラーを言う（部分的に変わったように見せない）', async () => {
    move.mockRejectedValueOnce(new Error('boom'));
    const { container } = await open();
    await dragToCopperHeader(container, 400);
    await act(async () => { fireEvent.click(screen.getByTestId('ps-recat-move')); await sleep(30); });
    await waitFor(() => expect(screen.getByTestId('ps-move-msg')).toBeTruthy());
    expect(screen.queryByTestId('ps-move-undo')).toBeNull();
    expect(tileOf(container, '鉄くずA').closest('[data-cat-key]')?.getAttribute('data-cat-key')).toBe('鉄類');
  });

  it('自分の分類の見出しの上は分類変更にならない（排版のまま）', async () => {
    const { container } = await open();
    document.elementFromPoint = () => headerOf(container, '鉄類');
    ptr('pointerdown', 50, 10, tileOf(container, '鉄くずA'));
    await act(async () => { ptr('pointermove', 60, 20); await sleep(80); });
    await act(async () => { ptr('pointermove', 70, 25); await sleep(420); });
    expect(headerOf(container, '鉄類').className).not.toContain('ps-hd-armed');
    await act(async () => { ptr('pointerup', 70, 25); await sleep(30); });
    expect(screen.queryByTestId('ps-recat-bar')).toBeNull();
  });

  it('🔴 大分類の見出しを掴んで（整块拖）別の見出しの上を通っても、青い枠も確認条も出ない', async () => {
    const { container } = await open();
    document.elementFromPoint = () => headerOf(container, '銅類');
    ptr('pointerdown', 50, 10, headerOf(container, '鉄類'));
    await act(async () => { ptr('pointermove', 60, 20); await sleep(80); });
    await act(async () => { ptr('pointermove', 70, 25); await sleep(450); });
    expect(container.querySelector('.ps-hd-armed')).toBeNull();
    expect(container.querySelector('.ps-hd-hv')).toBeNull();
    await act(async () => { ptr('pointerup', 70, 25); await sleep(30); });
    expect(screen.queryByTestId('ps-recat-bar')).toBeNull();
    expect(move).not.toHaveBeenCalled();
  });
});
