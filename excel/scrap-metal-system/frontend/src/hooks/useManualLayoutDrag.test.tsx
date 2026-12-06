// @vitest-environment jsdom
/**
 * 手で並べる拖拽（品目）の落とし先は「掴んだ時点の札の位置」で決める。
 *
 * 2026-10-20 老哈の報告「拖拽で品目が乱跳・消える・思う順に並ばない」の再現。
 * 落とし先をプレビュー後の札（＝自分が動かした札）で測っていたため、
 * 別の分類の途中へ差し込むと見出し（続き）が増えて札が下へずれ → 落とし先が変わる → 見出しが消える…と
 * 指を止めていても 2 つの位置を往復した。離した瞬間に往復のどちら側に居たかで確定するので「思う所に入らない」。
 * 往復そのものは FLIP（滑っている最中の札の位置）が要るので jsdom では出ない —— 実ブラウザで再現・確認した。
 * ここで釘を刺すのは「落とし先の番号は掴んだ時点の札の位置で数える」こと（直す前はプレビューの札で数えて B3 の後ろへ入った）。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useManualLayoutDrag } from './useManualLayoutDrag';
import type { ManualLayout } from '../utils/productSelectorManualLayout';

const TILE_H = 50;
const HEAD_H = 28;
const GAP = 6;
const COL_W = 200;

const CAT: Record<number, string> = { 1: 'A', 2: 'A', 3: 'B', 4: 'B', 5: 'B', 6: 'B', 7: 'C', 8: 'C' };
const catOf = (id: number) => CAT[id];

function runsOf(col: number[]) {
  const runs: Array<{ cat: string; ids: number[] }> = [];
  for (const id of col) {
    const last = runs[runs.length - 1];
    if (last && last.cat === catOf(id)) last.ids.push(id);
    else runs.push({ cat: catOf(id), ids: [id] });
  }
  return runs;
}

type DragEnd = (kind: 'item' | 'block', end: 'moved' | 'cancel' | 'recat' | 'tooShort') => void;
function Harness({ base, onCommit, onDragEnd, onHint = () => {} }: { base: ManualLayout; onCommit: (l: ManualLayout) => void; onDragEnd?: DragEnd; onHint?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { view } = useManualLayoutDrag({
    enabled: true,
    containerRef: ref,
    getBase: () => base,
    catOf,
    getFits: () => () => true,
    getTile: () => 1,
    onCommit,
    onRecategorize: () => {},
    onHint,
    onDragEnd,
    hoverTag: (c) => c,
  });
  const layout = view?.layout ?? base;
  return (
    <div ref={ref} data-testid="root">
      <div className="ps-columns">
        {layout.cols.map((col, ci) => (
          <div key={ci} data-col={ci}>
            {runsOf(col).flatMap((r, ri) => [
              <div key={`h${ri}`} data-run-header={r.cat}>{r.cat}</div>,
              ...r.ids.map((id) => (
                <div
                  key={id}
                  className="ps-tile"
                  data-product-id={id}
                  {...(view?.dimmed.has(id) ? { 'data-ps-placeholder': '1' } : {})}
                >{id}</div>
              )),
            ])}
          </div>
        ))}
      </div>
    </div>
  );
}

// jsdom は配置しないので、列の中の順番から矩形を組み立てる（見出し 28・札 50・隙間 6）
const origRect = Element.prototype.getBoundingClientRect;
function rectOf(el: Element): DOMRect {
  const mk = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
  const h = el as HTMLElement;
  if (h.dataset?.testid === 'root') return mk(0, 0, COL_W * 3, 1000);
  if (h.dataset?.col !== undefined) return mk(Number(h.dataset.col) * COL_W, 0, COL_W, 1000);
  const col = h.closest<HTMLElement>('[data-col]');
  if (!col) return mk(0, 0, 0, 0);
  let top = 0;
  for (const c of Array.from(col.children) as HTMLElement[]) {
    const height = c.dataset.runHeader !== undefined ? HEAD_H : TILE_H;
    if (c === h) return mk(Number(col.dataset.col) * COL_W, top, COL_W, height);
    top += height + GAP;
  }
  return mk(0, 0, 0, 0);
}

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.getBoundingClientRect = function (this: Element) { return rectOf(this); };
});
afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = origRect;
  vi.useRealTimers();
});

function pointer(type: string, x: number, y: number, target: EventTarget = window) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.assign(e, { pointerId: 1, pointerType: 'mouse' });
  act(() => { target.dispatchEvent(e); });
  // 落とし先の計算は rAF／保険の 48ms タイマーで走る
  act(() => { vi.advanceTimersByTime(60); });
}

function grab(root: HTMLElement, id: number) {
  const tile = root.querySelector(`[data-product-id="${id}"]`) as HTMLElement;
  const r = tile.getBoundingClientRect();
  pointer('pointerdown', r.left + 20, r.top + 20, tile);
  pointer('pointermove', r.left + 20, r.top + 30); // 4px 超で掴む
}

describe('品目の拖拽: 落とし先は掴んだ時点の札の位置で決める', () => {
  it('🔴 離したら、掴んだ時点で指の下にあった札の前へ入る（B5 の上半分 → B4 と B5 の間）', () => {
    const base: ManualLayout = { cols: [[1, 2, 3, 4, 5, 6], [7, 8]] };
    const onCommit = vi.fn();
    const { getByTestId } = render(<Harness base={base} onCommit={onCommit} />);
    const root = getByTestId('root');
    const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
    grab(root, 1);
    for (let i = 0; i < 4; i++) pointer('pointermove', 100 + (i % 2), b5.top + 10);
    pointer('pointerup', 100, b5.top + 10);
    act(() => { vi.advanceTimersByTime(300); });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0][0].cols).toEqual([[2, 3, 4, 1, 5, 6], [7, 8]]);
  });

  it('隣の列へ: 掴んだ時点の C8 の上半分で離す → C7 と C8 の間', () => {
    const base: ManualLayout = { cols: [[1, 2, 3, 4, 5, 6], [7, 8]] };
    const onCommit = vi.fn();
    const { getByTestId } = render(<Harness base={base} onCommit={onCommit} />);
    const root = getByTestId('root');
    const c8 = root.querySelector('[data-product-id="8"]')!.getBoundingClientRect();
    grab(root, 4);
    for (let i = 0; i < 4; i++) pointer('pointermove', c8.left + 50 + (i % 2), c8.top + 10);
    pointer('pointerup', c8.left + 50, c8.top + 10);
    act(() => { vi.advanceTimersByTime(300); });
    expect(onCommit.mock.calls[0][0].cols).toEqual([[1, 2, 3, 5, 6], [7, 4, 8]]);
  });
});

/** ⑬ の記録（PS_DRAG の end）: 並びが変わった／見出しで止まらず離した を取り違えない（A 審査 T5・T12） */
describe('拖拽の終わり方の記録', () => {
  const base: ManualLayout = { cols: [[1, 2, 3, 4, 5, 6], [7, 8]] };
  // 列 0 の 2 つ目の見出し（B）: 見出し A 28 + 隙間 6 + 札 2 枚 (50+6)×2 = 146
  const headB = { x: 100, y: 146 + 14 };

  it('🔴 別の札の所で離して並びが変わると moved（cancel にしない）', () => {
    const onCommit = vi.fn();
    const onDragEnd = vi.fn();
    const { getByTestId } = render(<Harness base={base} onCommit={onCommit} onDragEnd={onDragEnd} />);
    const root = getByTestId('root');
    const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
    grab(root, 1);
    for (let i = 0; i < 4; i++) pointer('pointermove', 100 + (i % 2), b5.top + 10);
    pointer('pointerup', 100, b5.top + 10);
    act(() => { vi.advanceTimersByTime(300); });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onDragEnd.mock.calls).toEqual([['item', 'moved']]);
  });

  it('🔴 別の分類の見出しの上で止まらずに離すと tooShort（cancel にしない）・ヒントを出す・並びは変えない', () => {
    const onCommit = vi.fn();
    const onDragEnd = vi.fn();
    const onHint = vi.fn();
    const { getByTestId } = render(<Harness base={base} onCommit={onCommit} onDragEnd={onDragEnd} onHint={onHint} />);
    grab(getByTestId('root'), 1);
    pointer('pointermove', headB.x, headB.y);
    pointer('pointerup', headB.x, headB.y);
    act(() => { vi.advanceTimersByTime(300); });
    expect(onDragEnd.mock.calls).toEqual([['item', 'tooShort']]);
    expect(onHint).toHaveBeenCalledWith('tooShort');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('見出しの上で止めてから離すと recat', () => {
    const onDragEnd = vi.fn();
    const { getByTestId } = render(<Harness base={base} onCommit={vi.fn()} onDragEnd={onDragEnd} />);
    grab(getByTestId('root'), 1);
    pointer('pointermove', headB.x, headB.y);
    act(() => { vi.advanceTimersByTime(1000); });
    pointer('pointerup', headB.x, headB.y);
    expect(onDragEnd.mock.calls).toEqual([['item', 'recat']]);
  });
});

describe('外れたら遅らせた計時を残さない（main の CI で「window is not defined」が偶発した穴・#1624 の後始末）', () => {
  const base: ManualLayout = { cols: [[1, 2, 3, 4, 5, 6], [7, 8]] };
  const headB = { x: 100, y: 146 + 14 };
  const ghosts = () => document.body.querySelectorAll(':scope > [aria-hidden="true"][data-product-id]').length;
  // 前の例が残した写しで数を狂わせない（各例が自分の写しだけを数える）
  beforeEach(() => { document.body.querySelectorAll(':scope > [aria-hidden="true"][data-product-id]').forEach((g) => g.remove()); });

  it('🔴 離した直後（確定の 120ms 前）に外れても、確定・片付けの計時は全部止まる', () => {
    const onCommit = vi.fn();
    const { getByTestId, unmount } = render(<Harness base={base} onCommit={onCommit} />);
    const root = getByTestId('root');
    const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
    grab(root, 1);
    for (let i = 0; i < 4; i++) pointer('pointermove', 100 + (i % 2), b5.top + 10);
    pointer('pointerup', 100, b5.top + 10);
    expect(onCommit).not.toHaveBeenCalled(); // 確定はまだ待っている（母数: 計時が在る状態で外す）
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onCommit).not.toHaveBeenCalled(); // 外れた部品の state を触らない
  });

  it('🔴 写しが滑っている最中に外れたら、写しはその場で消す（計時を止めても body に残さない）', () => {
    const orig = HTMLElement.prototype.animate;
    // 終わらない動き（onfinish が来ない）＝保険の計時だけが写しを消す状態
    HTMLElement.prototype.animate = function () { return {} as Animation; } as typeof HTMLElement.prototype.animate;
    try {
      const { getByTestId, unmount } = render(<Harness base={base} onCommit={vi.fn()} />);
      const root = getByTestId('root');
      const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
      grab(root, 1);
      for (let i = 0; i < 4; i++) pointer('pointermove', 100 + (i % 2), b5.top + 10);
      pointer('pointerup', 100, b5.top + 10);
      expect(ghosts()).toBe(1); // 母数: 写しがまだ在る
      unmount();
      expect(ghosts()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      HTMLElement.prototype.animate = orig;
    }
  });

  it('🔴 見出しの上で待っている途中（拖拽中）に外れても、待ちの計時を残さない', () => {
    const onDragEnd = vi.fn();
    const { getByTestId, unmount } = render(<Harness base={base} onCommit={vi.fn()} onDragEnd={onDragEnd} />);
    grab(getByTestId('root'), 1);
    pointer('pointermove', headB.x, headB.y);
    expect(vi.getTimerCount()).toBeGreaterThan(0); // 母数: 見出しの待ちが走っている
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(ghosts()).toBe(0);
  });
});

describe('拖拽中・離した後の時限（A の変異で素通りした 4 か所・#1633 の追い）', () => {
  const base: ManualLayout = { cols: [[1, 2, 3, 4, 5, 6], [7, 8]] };
  const headB = { x: 100, y: 146 + 14 };
  // pointer() と違って時計を進めない（時限そのものを測るため）
  const raw = (type: string, x: number, y: number, target: EventTarget = window) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.assign(e, { pointerId: 1, pointerType: 'mouse' });
    act(() => { target.dispatchEvent(e); });
  };
  const col0 = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-col="0"] [data-product-id]')).map((el) => Number(el.dataset.productId));
  const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('🔴 rAF が来ない環境でも、保険の 48ms で落とし先を測る（47ms ではまだ・48ms で動く）', () => {
    const origRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = (() => 1) as typeof window.requestAnimationFrame; // 来ない
    try {
      const { getByTestId } = render(<Harness base={base} onCommit={vi.fn()} />);
      const root = getByTestId('root');
      const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
      grab(root, 1);
      const before = col0(root);
      raw('pointermove', 100, b5.top + 10);
      tick(47);
      expect(col0(root)).toEqual(before);
      tick(1);
      expect(col0(root)).not.toEqual(before);
    } finally {
      window.requestAnimationFrame = origRaf;
    }
  });

  it('🔴 rAF が来る環境では、保険を待たずに 1 フレームで落とし先を測る', () => {
    const { getByTestId } = render(<Harness base={base} onCommit={vi.fn()} />);
    const root = getByTestId('root');
    const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
    grab(root, 1);
    const before = col0(root);
    raw('pointermove', 100, b5.top + 10);
    tick(20);
    expect(col0(root)).not.toEqual(before);
  });

  const clickCount = (root: HTMLElement) => {
    const hits = { n: 0 };
    root.querySelector('[data-product-id="2"]')!.addEventListener('click', () => { hits.n += 1; });
    return hits;
  };
  const click = (root: HTMLElement) => act(() => { root.querySelector('[data-product-id="2"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });

  it('🔴 離した直後のクリックは飲む・60ms 経てば通す（並べ替え）', () => {
    const { getByTestId } = render(<Harness base={base} onCommit={vi.fn()} />);
    const root = getByTestId('root');
    const hits = clickCount(root);
    const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
    grab(root, 1);
    for (let i = 0; i < 4; i++) pointer('pointermove', 100 + (i % 2), b5.top + 10);
    raw('pointerup', 100, b5.top + 10);
    click(root);
    tick(59);
    click(root);
    expect(hits.n).toBe(0);
    tick(1);
    click(root);
    expect(hits.n).toBe(1);
  });

  it('🔴 見出しへ落として分類変更の確認へ回したときも、60ms だけクリックを飲む', () => {
    const onDragEnd = vi.fn();
    const { getByTestId } = render(<Harness base={base} onCommit={vi.fn()} onDragEnd={onDragEnd} />);
    const root = getByTestId('root');
    const hits = clickCount(root);
    grab(root, 1);
    pointer('pointermove', headB.x, headB.y);
    tick(1000);
    raw('pointerup', headB.x, headB.y);
    expect(onDragEnd.mock.calls).toEqual([['item', 'recat']]); // 母数: 確認へ回った枝
    click(root);
    tick(59);
    click(root);
    expect(hits.n).toBe(0);
    tick(1);
    click(root);
    expect(hits.n).toBe(1);
  });
});

describe('外れた瞬間に残る計時（A の変異 M5/M6/M8/M9・#1636 の追い）', () => {
  const base: ManualLayout = { cols: [[1, 2, 3, 4, 5, 6], [7, 8]] };
  const headB = { x: 100, y: 146 + 14 };
  // 時計を進めない（外す直前に計時を生かしたままにする）
  const raw = (type: string, x: number, y: number, target: EventTarget = window) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.assign(e, { pointerId: 1, pointerType: 'mouse' });
    act(() => { target.dispatchEvent(e); });
  };

  it('🔴 動かした直後（落とし先の保険 48ms・rAF が待っている間）に外れても計時を残さず、rAF も取り消す', () => {
    const cancelRaf = vi.spyOn(window, 'cancelAnimationFrame');
    const { getByTestId, unmount } = render(<Harness base={base} onCommit={vi.fn()} />);
    const root = getByTestId('root');
    const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
    grab(root, 1);
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
    raw('pointermove', 100, b5.top + 10);
    expect(rafSpy).toHaveBeenCalledTimes(1); // 母数: 1 フレームを頼んだ
    const rafId = rafSpy.mock.results[0].value as number;
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    cancelRaf.mockClear();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(cancelRaf).toHaveBeenCalledWith(rafId);
  });

  it('🔴 離した 0ms 後（確定・抑止とも待っている間）に外れても計時を残さない', () => {
    const { getByTestId, unmount } = render(<Harness base={base} onCommit={vi.fn()} />);
    const root = getByTestId('root');
    const b5 = root.querySelector('[data-product-id="5"]')!.getBoundingClientRect();
    grab(root, 1);
    for (let i = 0; i < 4; i++) pointer('pointermove', 100 + (i % 2), b5.top + 10);
    raw('pointerup', 100, b5.top + 10);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('🔴 見出しへ落として分類変更の確認へ回した直後（抑止の 60ms の間）に外れても計時を残さない', () => {
    const onDragEnd = vi.fn();
    const { getByTestId, unmount } = render(<Harness base={base} onCommit={vi.fn()} onDragEnd={onDragEnd} />);
    grab(getByTestId('root'), 1);
    pointer('pointermove', headB.x, headB.y);
    act(() => { vi.advanceTimersByTime(1000); });
    raw('pointerup', headB.x, headB.y);
    expect(onDragEnd.mock.calls).toEqual([['item', 'recat']]); // 母数: 確認へ回った枝
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
