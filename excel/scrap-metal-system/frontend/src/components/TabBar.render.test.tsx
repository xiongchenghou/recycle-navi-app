// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import TabBar, { STATE_COLORS, tabStatusTextColor } from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { useEntrySkinStore } from '../stores/useEntrySkinStore';
import { ENTRY_RAIL_MIN_WIDTH } from '../utils/entryRail';
import { DEFAULT_SHORTCUTS, type ShortcutActionId } from '../utils/orderShortcuts';
import { CLEAR_TAB_EVENT } from '../utils/clearTabSignal';
import type { SlipTabState } from '../types';
import { translate } from '../i18n';

/**
 * 取引区分の呼び名（既定言語＝中文）。字面を直書きすると訳を直すたびに落ちる。
 *
 * <p>⚠️ <b>2 種類ある</b>（大王の裁定 2026-09-17）: <b>小札は短い呼び名</b>
 * （タブバーは常に一行なので幅を食えない）、<b>tooltip と絞り込みは括弧つきの全称</b>。
 * 取り違えると「小札は緑なのに断言は全称」で落ちる。</p>
 */
const PURCHASE_LABEL = translate('zh-CN', 'slipType.purchase');
const SALE_LABEL = translate('zh-CN', 'slipType.sale');
const PURCHASE_SHORT = translate('zh-CN', 'slipType.purchaseShort');
const SALE_SHORT = translate('zh-CN', 'slipType.saleShort');
import { getVisualState, isLockedVisualState } from '../utils/slipTabState';

const emptyTab = useSlipTabStore.getState().tabs[0];

function tab(id: string, customerName: string, patch: Partial<SlipTabState> = {}): SlipTabState {
  return { ...emptyTab, id, customerName, plateNo: id === 'a' ? '1234' : '5678', ...patch };
}

/**
 * 卓上のタブ列（携帯用の 1 行バーではないほう）。
 * 卓上と携帯の + は**同じ可読名**を名乗る（一つの動作に名前は一つ）ので、
 * 役割名だけで引くと両方に当たる。器で選ぶ。
 */
const desktopBar = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.entry-tabbar:not(.entry-tabbar--mobile)')!;
const desktopAdd = (container: HTMLElement) =>
  within(desktopBar(container)).getByRole('button', { name: '新建订单' });

function props(patch: Partial<ComponentProps<typeof TabBar>> = {}): ComponentProps<typeof TabBar> {
  return {
    tabs: [tab('a', '青葉金属'), tab('b', '森田商店')],
    tabOrder: ['a', 'b'], activeTabId: 'a',
    onSelectTab: vi.fn(), onAddTab: vi.fn(), onCloseTab: vi.fn(),
    onCloseOthers: vi.fn(), onCloseAll: vi.fn(), onReorder: vi.fn(),
    onCopyTab: vi.fn(), onRefreshTab: vi.fn(), onOpenDrafts: vi.fn(), onOpenHistory: vi.fn(),
    ...patch,
  };
}

beforeEach(() => {
  // Node 26 exposes a localStorage getter that can hide jsdom's storage.
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
    clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'zh-CN', theme: 'light', resolvedTheme: 'light' });
  document.documentElement.classList.remove('dark');
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('entry workspace tabs keep their operational controls', () => {
  it.each([
    ['SAVED', false, '已保存', 'saved', false, true],
    ['SAVED', true, '未保存', 'modified', false, true],
    ['PRINTED', true, '印刷済', 'saleConfirmed', true, true],
    ['VOID', true, '作廃', 'void', true, false],
  ] as const)('keeps %s/dirty=%s document and sale accounting labels separate in desktop, mobile and overflow',
    (slipStatus, isDirty, label, visualState, locked, showAccounting) => {
      const sale = tab('a', '青葉金属', { slipType: 'SALE', slipStatus, isDirty, saleRecordState: 'confirmed' });
      const { container } = render(<TabBar {...props({ tabs: [sale], tabOrder: ['a'] })} />);
      const current = screen.getByRole('button', { name: /^1234 · 青葉金属/, pressed: true });
      const mobile = container.querySelector<HTMLElement>('.order-current')!;
      for (const region of [current, mobile]) {
        expect(region.textContent).toContain(label);
        expect(region.querySelectorAll('[data-sale-record-state="confirmed"]')).toHaveLength(showAccounting ? 1 : 0);
      }
      expect(getVisualState(sale)).toBe(visualState);
      expect(isLockedVisualState(getVisualState(sale))).toBe(locked);
      fireEvent.click(mobile);
      const drawer = screen.getByRole('dialog');
      const choice = within(drawer).getByRole('button', { name: n => n.includes(`${SALE_SHORT} 1234 · 青葉金属`) });
      expect(choice.textContent).toContain(label);
      expect(choice.querySelectorAll('[data-sale-record-state="confirmed"]')).toHaveLength(showAccounting ? 1 : 0);
    });

  it('keeps both transaction types visible even for empty new orders', () => {
    const { container } = render(<TabBar {...props({
      tabs: [{ ...emptyTab, id: 'a', slipType: 'PURCHASE' }, { ...emptyTab, id: 'b', slipType: 'SALE' }],
    })} />);
    const desktop = container.querySelector('.entry-tabbar__tabs')!;
    // ⚠️ 先に「2 つの呼び名が実際に違う」ことを確かめる —— 同じ値だと下の 2 行が
    //    揃って通ってしまい、区分を取り違えても気づけない（断言が空回りする）
    expect(PURCHASE_SHORT).not.toBe(SALE_SHORT);
    // 入るなら空白も普通の標籤として並び、どちらも取引区分の札で見分けられる（大王 2026-10-24 屏 B）
    expect(desktop.querySelector('[data-slip-type="PURCHASE"]')?.textContent).toBe(PURCHASE_SHORT);
    expect(desktop.querySelector('[data-slip-type="SALE"]')?.textContent).toBe(SALE_SHORT);
    expect(within(desktopBar(container)).queryByTestId('tab-blank-pill')).toBeNull();
  });

  it('lets the mobile current-order control find and switch directly to another order without reordering', () => {
    const handlers = props(); render(<TabBar {...handlers} />);
    fireEvent.click(screen.getByRole('button', { name: '全部订单 · 2' }));
    const drawer = screen.getByRole('dialog', { name: /全部订单/ });
    fireEvent.change(within(drawer).getByRole('searchbox'), { target: { value: '森田' } });
    const choice = within(drawer).getByRole('button', { name: n => n.includes(`${PURCHASE_SHORT} 5678 · 森田商店`) });
    fireEvent.click(choice);
    expect(handlers.onSelectTab).toHaveBeenCalledExactlyOnceWith('b');
    expect(handlers.onReorder).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps close separate from selecting an order and calls the original protected-close callback', () => {
    const handlers = props(); const { container } = render(<TabBar {...handlers} />);
    const mobile = container.querySelector('.entry-tabbar--mobile')!;
    expect(mobile.querySelectorAll('button')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '全部订单 · 2' }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).queryByRole('button', { name: '关闭标签' })).toBeNull();
    fireEvent.click(within(drawer).getByRole('button', { name: '订单操作 · 5678 · 森田商店' }));
    fireEvent.click(within(drawer).getByRole('button', { name: '关闭标签' }));
    expect(handlers.onCloseTab).toHaveBeenCalledExactlyOnceWith('b');
    expect(handlers.onSelectTab).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens all orders from its shortcut, keeps IME Escape local and returns focus on close', () => {
    render(<TabBar {...props()} />);
    const trigger = screen.getByRole('button', { name: '全部订单2' });
    fireEvent.keyDown(window, { key: 'O', ctrlKey: true, shiftKey: true });
    const drawer = screen.getByRole('dialog');
    fireEvent.keyDown(within(drawer).getByRole('searchbox'), { key: 'Escape', isComposing: true });
    expect(screen.getByRole('dialog')).toBe(drawer);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  it('selects a customer from a focusable native button and exposes the active customer', () => {
    const handlers = props();
    render(<TabBar {...handlers} />);
    const current = screen.getByRole('button', { name: /^1234 · 青葉金属/, pressed: true });
    const next = screen.getByRole('button', { name: /^5678 · 森田商店/, pressed: false });
    expect(current.tagName).toBe('BUTTON');
    next.focus();
    expect(document.activeElement).toBe(next);
    fireEvent.click(next);
    expect(handlers.onSelectTab).toHaveBeenCalledExactlyOnceWith('b');
    expect(handlers.onCloseTab).not.toHaveBeenCalled();
    expect(handlers.onReorder).not.toHaveBeenCalled();
  });

  it('closing a different customer never selects that customer first', () => {
    const handlers = props();
    render(<TabBar {...handlers} />);
    fireEvent.click(screen.getByRole('button', { name: /^关闭此标签页 · 5678 · 森田商店/ }));
    expect(handlers.onCloseTab).toHaveBeenCalledExactlyOnceWith('b');
    expect(handlers.onSelectTab).not.toHaveBeenCalled();
    expect(handlers.onReorder).not.toHaveBeenCalled();
  });

  it('keeps new slip, draft and input log actions available separately from customer tabs', () => {
    const handlers = props();
    const { container } = render(<TabBar {...handlers} />);
    fireEvent.click(desktopAdd(container));
    fireEvent.click(screen.getByRole('button', { name: '草稿列表' }));
    fireEvent.click(screen.getByRole('button', { name: '录入记录' }));
    expect(handlers.onAddTab).toHaveBeenCalledOnce();
    expect(handlers.onOpenDrafts).toHaveBeenCalledOnce();
    expect(handlers.onOpenHistory).toHaveBeenCalledOnce();
    expect(handlers.onSelectTab).not.toHaveBeenCalled();
  });

  it.each([
    ['nav.tab.close', 'onCloseTab', ['b']],
    ['nav.tab.closeOthers', 'onCloseOthers', ['b']],
    ['nav.tab.closeAll', 'onCloseAll', []],
    ['nav.tab.duplicate', 'onCopyTab', ['b']],
    ['nav.tab.refresh', 'onRefreshTab', ['b']],
  ] as const)('preserves the right-click action %s on the targeted customer', (key, handler, args) => {
    const handlers = props();
    render(<TabBar {...handlers} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: /^5678 · 森田商店/, pressed: false }), {
      clientX: 120, clientY: 80,
    });
    const actionName = handler === 'onCopyTab' ? '用姓名、车号新建收购单Ctrl+D' : translate('zh-CN', key);
    fireEvent.click(screen.getByRole('button', { name: actionName }));
    expect(handlers[handler]).toHaveBeenCalledExactlyOnceWith(...args);
    expect(handlers.onSelectTab).not.toHaveBeenCalled();
  });

  it.each([
    ['ja-JP', 'すべての伝票', '伝票の操作', '名前・車号で買取を新規作成'],
    ['zh-CN', '全部订单', '订单操作', '用姓名、车号新建收购单'],
    ['en-US', 'All orders', 'Order actions', 'New purchase with name and plate'],
  ] as const)('makes the copied fields and new purchase type clear before selecting the %s action', (locale, all, more, label) => {
    useLayoutStore.setState({ locale });
    const handlers = props({ tabs: [tab('a', '青葉金属'), tab('b', '森田商店', { slipType: 'SALE' })] });
    render(<TabBar {...handlers} />);
    fireEvent.click(screen.getByRole('button', { name: `${all} · 2` }));
    const drawer = screen.getByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: `${more} · 5678 · 森田商店` }));
    const action = within(drawer).getByRole('button', { name: label });
    expect(action.title).toBe(label);
    fireEvent.click(action);
    expect(handlers.onCopyTab).toHaveBeenCalledExactlyOnceWith('b');
    expect(handlers.onSelectTab).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['SAVED', false, '已保存'],
    ['SAVED', true, '未保存'],
    ['PRINTED', true, '印刷済'],
    ['LEDGER_CONFIRMED', true, '記入済'],
    ['VOID', true, '作廃'],
  ] as const)('retains the established %s status instead of treating it as a new editable order', (slipStatus, isDirty, label) => {
    const handlers = props({ tabs: [tab('a', '青葉金属', { slipStatus, isDirty })], tabOrder: ['a'] });
    render(<TabBar {...handlers} />);
    const current = screen.getByRole('button', { name: /^1234 · 青葉金属/, pressed: true });
    expect(current.textContent).toContain(label);
    expect(screen.getByRole('button', { name: /^关闭此标签页 · 1234/ })).toBeTruthy();
  });

  it('keeps the new-order + beside the last tab, inside the track, and reachable when tabs overflow', () => {
    const { container } = render(<TabBar {...props()} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
    // 新規タブは 1 つだけ。右端の道具箱に同じ意味のボタンを並べない。
    const add = desktopAdd(container);
    expect(container.querySelector('.entry-tabbar__actions')!.contains(add)).toBe(false);
    // 最後のタブのすぐ右（Chrome と同じ位置）— 軌道の最後の子である
    const trackChildren = [...track.children];
    expect(trackChildren[trackChildren.length - 1]).toBe(add);
    const openTabs = [...track.querySelectorAll('.entry-tab')];
    expect(openTabs).toHaveLength(2);
    expect(openTabs.every(el => el.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    // 溢れても軌道の右端に貼り付いて押せる。
    // 寸法と余白の関係は newTabSlot.guard.test.ts が字面で固定する。
    expect(add.className).toContain('sticky');
    expect(add.className).toContain('right-0');
    // 剰余幅を吸ってはいけない — 吸うと最後のタブから離れて右端へ飛ぶ
    expect(add.className).not.toContain('ml-auto');
  });

  /**
   * 横送りと「右にまだある」は**振る舞いで**固定する。
   *
   * <p>字面の守衛（newTabSlot.guard）は配線の有無しか見ない。審査で
   * ① 印の真偽を反転 ② `preventDefault()` を判定より前へ移動 の 2 通りを入れたところ、
   * 4981 例が全部緑だった（2026-09-16 実測）。どちらも画面では
   * 「右にまだあるのに『ない』と言う」「タブ条の上でホイールもズームも死ぬ」という形で出る。</p>
   */
  const measure = (track: HTMLElement, scrollWidth: number, clientWidth: number, scrollLeft: number) => {
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: scrollWidth });
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: clientWidth });
    track.scrollLeft = scrollLeft;
  };
  const wheelOn = (track: HTMLElement, deltaY: number, init: WheelEventInit = {}) => {
    const event = new WheelEvent('wheel', { deltaY, cancelable: true, bubbles: true, ...init });
    track.dispatchEvent(event);
    return event;
  };

  it('says there are more tabs to the right only while there really are', () => {
    const { container } = render(<TabBar {...props()} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
    measure(track, 2000, 1000, 0);
    fireEvent.scroll(track);
    expect(track.dataset.moreRight).toBe('true');
    measure(track, 2000, 1000, 1000);
    fireEvent.scroll(track);
    expect(track.dataset.moreRight).toBe('false');
    // 閉じて溢れが消えたら印も消える（開いたままだと「右にある」と嘘をつき続ける）
    measure(track, 800, 1000, 0);
    fireEvent.scroll(track);
    expect(track.dataset.moreRight).toBe('false');
  });

  it('turns the wheel into sideways travel, and hands it back when it cannot move', () => {
    const { container } = render(<TabBar {...props()} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
    measure(track, 2000, 1000, 0);
    const moved = wheelOn(track, 120);
    expect(moved.defaultPrevented).toBe(true);
    expect(track.scrollLeft).toBe(120);

    // 端に着いたら返す — 返さないと、その上でホイールを回す人がページを送れない
    measure(track, 2000, 1000, 1000);
    expect(wheelOn(track, 120).defaultPrevented).toBe(false);

    // 溢れていなければ触らない
    measure(track, 800, 1000, 0);
    expect(wheelOn(track, 120).defaultPrevented).toBe(false);

    // 拡大縮小は奪わない
    measure(track, 2000, 1000, 0);
    expect(wheelOn(track, 120, { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it('lets the mouse grab a floating scrollbar and travel sideways', () => {
    // ネイティブのスクロールバーを隠した代償として、鼠だけの人が「掴んで送る」手段を
    // 失っていた（2026-09-16 大王が実踏）。これはその代わりが**実際に効く**ことの固定。
    const { container } = render(<TabBar {...props()} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
    const rail = container.querySelector<HTMLElement>('.entry-tabbar__rail')!;
    const thumb = container.querySelector<HTMLElement>('.entry-tabbar__thumb')!;
    Object.defineProperty(rail, 'clientWidth', { configurable: true, value: 400 });

    // 溢れていなければ出さない（隠し方は visibility — display:none だと rail の
    // 幅が 0 になって「溢れていない」と誤判定し、二度と出てこなくなる）
    measure(track, 800, 1000, 0);
    fireEvent.scroll(track);
    expect(rail.style.visibility).toBe('hidden');

    // 溢れたら出る。つまみの幅は「見える幅 / 中身の幅」
    measure(track, 2000, 1000, 0);
    fireEvent.scroll(track);
    expect(rail.style.visibility).toBe('visible');
    expect(thumb.style.width).toBe('200px');
    expect(thumb.style.transform).toBe('translateX(0px)');

    // 掴んで 50px 動かす → travel 200 に対する比で中身は 250px 送られる
    fireEvent.pointerDown(thumb, { clientX: 100, pointerId: 1 });
    // 掴んでいる間は「出したまま」の印（鼠が軌道の外へ出て hover が切れても消えない）
    expect(rail.dataset.dragging).toBe('true');
    fireEvent.pointerMove(thumb, { clientX: 150, pointerId: 1 });
    expect(track.scrollLeft).toBe(250);
    // 離したあとは追いかけないし、印も外れる
    fireEvent.pointerUp(thumb, { clientX: 150, pointerId: 1 });
    expect(rail.dataset.dragging).toBe('false');
    fireEvent.pointerMove(thumb, { clientX: 400, pointerId: 1 });
    expect(track.scrollLeft).toBe(250);
  });

  it('marks every tab root with its slip type so the active tint can follow 買取/販売', () => {
    // 選択色は取引区分で決まる（買取＝緑／販売＝橙）。CSS は根の `data-tab-slip-type` に掛かるので、
    // 属性が根から消えると全部が買取色に落ちる — 画面では「販売なのに緑」の形で出る。
    // （札の `data-slip-type` とは別名。同名にすると札を探す既存の問い合わせが根を拾う）
    const { container } = render(<TabBar {...props({
      tabs: [{ ...tab('a', '青葉金属'), slipType: 'PURCHASE' }, { ...tab('b', '森田商店'), slipType: 'SALE' }],
    })} />);
    const roots = [...container.querySelectorAll('.entry-tabbar__tabs .entry-tab')];
    expect(roots.map(el => el.getAttribute('data-tab-slip-type'))).toEqual(['PURCHASE', 'SALE']);
  });

  it('shows the page arrows only on the side that still hides tabs, and each click sends one page', () => {
    // 大王 2026-09-16「滑动选择标签不方便」→ 両端に ‹ ›。隠れた分がある側だけ出す
    const { container } = render(<TabBar {...props()} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
    const left = screen.getByRole('button', { name: '向左翻一屏' });
    const right = screen.getByRole('button', { name: '向右翻一屏' });
    // jsdom に scrollTo は無い。あれば「滑らかに」、無ければ直接代入 — どちらでも同じ行き先
    Object.assign(track, { scrollTo: (o: ScrollToOptions) => { track.scrollLeft = o.left ?? 0; } });
    track.style.setProperty('--new-tab-slot', '54px');

    measure(track, 800, 1000, 0);
    fireEvent.scroll(track);
    expect(track.dataset.moreLeft).toBe('false');
    expect(track.dataset.moreRight).toBe('false');

    measure(track, 3000, 1000, 0);
    fireEvent.scroll(track);
    expect(track.dataset.moreLeft).toBe('false');
    expect(track.dataset.moreRight).toBe('true');

    // 右へ一頁: 見えている幅 1000 − + の占有 54 = 946（jsdom は inline の変数を読む）
    fireEvent.pointerDown(right, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(right, { pointerId: 1 });
    expect(track.scrollLeft).toBe(946);
    fireEvent.scroll(track);
    expect(track.dataset.moreLeft).toBe('true');

    // 端で止まる（946 → 1892 → 2000 で頭打ち）
    fireEvent.pointerDown(right, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(right, { pointerId: 1 });
    fireEvent.pointerDown(right, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(right, { pointerId: 1 });
    expect(track.scrollLeft).toBe(2000);
    fireEvent.scroll(track);
    expect(track.dataset.moreRight).toBe('false');

    fireEvent.pointerDown(left, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(left, { pointerId: 1 });
    expect(track.scrollLeft).toBe(1054);
  });

  it('names the same action the same way on both bars', () => {
    const { container } = render(<TabBar {...props()} />);
    const mobile = container.querySelector<HTMLElement>('.entry-tabbar--mobile')!;
    // 読み上げは可読名（aria-label）を読む。卓上と携帯で違う名詞を名乗ると、
    // 音だけで使う人には別々の機能に聞こえる。
    expect(within(mobile).getByRole('button', { name: '新建订单' })).toBeTruthy();
    // hover は本人が録ったキーだけ（未設定なら名前だけ・ブラウザが取る Ctrl+N は出さない・大王 2026-11-24）
    expect(desktopAdd(container).getAttribute('title')).toBe('新建订单');
    expect(screen.getAllByRole('button', { name: '新建订单' })).toHaveLength(2);
  });

  it('never wraps to a second row, whatever height was saved before', () => {
    // 大王の裁定 2026-09-16「多行模式は無い、一行だけ」。取っ手ごと外したので、
    // 以前広げた端末に残っている値（localStorage）を読んでも二段にならない。
    localStorage.setItem('tabBar-height', '200');
    const many = Array.from({ length: 16 }, (_, i) => tab(`o${i}`, `顧客${i + 1}`));
    const { container } = render(<TabBar {...props({ tabs: many, tabOrder: many.map(t => t.id), activeTabId: 'o0' })} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
    expect(track.classList.contains('flex-nowrap')).toBe(true);
    expect(track.classList.contains('flex-wrap')).toBe(false);
    expect(track.classList.contains('overflow-x-auto')).toBe(true);
    expect(track.classList.contains('overflow-y-auto')).toBe(false);
    expect(track.style.minHeight).toBe('56px');
    expect(track.style.maxHeight).toBe('');
    expect(track.querySelectorAll('.entry-tab')).toHaveLength(16);
    // 高さの取っ手はもう無い
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('keeps every action available and the height fixed at one row', () => {
    const { container } = render(<TabBar {...props()} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
    expect(track.style.minHeight).toBe('56px');
    expect(desktopAdd(container)).toBeTruthy();
    expect(screen.getByRole('button', { name: '草稿列表' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '录入记录' })).toBeTruthy();
  });

  it('keeps more than nine orders reachable by sending the overflow sideways', () => {
    const manyTabs = Array.from({ length: 12 }, (_, index) => tab(`order-${index}`, `顧客${index + 1}`));
    const handlers = props({ tabs: manyTabs, tabOrder: manyTabs.map(item => item.id), activeTabId: 'order-0' });
    const { container, rerender } = render(<TabBar {...handlers} />);
    const track = container.querySelector<HTMLElement>('.entry-tabbar__tabs');
    expect(track?.classList.contains('overflow-x-auto')).toBe(true);
    expect(track?.querySelectorAll('.entry-tab')).toHaveLength(12);
    const last = screen.getByRole('button', { name: /^5678 · 顧客12 ·/, pressed: false });
    fireEvent.click(last);
    expect(handlers.onSelectTab).toHaveBeenCalledExactlyOnceWith('order-11');
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo });
    rerender(<TabBar {...handlers} activeTabId="order-11" />);
    expect(screen.getByRole('button', { name: /^5678 · 顧客12 ·/, pressed: true })).toBe(last);
    // 選ばれた標籤は軌道の scrollTo で中央へ寄せる（一度だけ）
    expect(scrollTo).toHaveBeenCalledOnce();
    expect(scrollTo.mock.instances[0]).toBe(track);
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
    expect(desktopAdd(container)).toBeTruthy();
    expect(screen.getByRole('button', { name: '录入记录' })).toBeTruthy();
  });

  it('does not animate tab scrolling when reduced motion is requested', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }));
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo });
    render(<TabBar {...props()} />);
    expect(scrollTo).toHaveBeenCalledWith({ left: expect.any(Number), behavior: 'auto' });
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  });

  it('keeps editing/ready/completed pills neutral and colours only the unsaved one, in both themes', () => {
    // 2026-09-17 信号清点: 動作を求めない状態は色を持たない。色が残るのは「未保存」（保存しに行け）。
    // テーマを切り替えても中性は中性のまま、未保存は STATE_COLORS の橙で追従する。
    const handlers = props({
      tabs: [
        tab('a', '青葉金属'),
        tab('b', '森田商店', {
          isDirty: true,
          items: emptyTab.items.map((item, index) => index === 0
            ? { ...item, productName: '鉄', grossWeight: '120', unitPrice: '40' }
            : item),
        }),
        tab('c', '高橋商店', { slipStatus: 'LEDGER_CONFIRMED' }),
        tab('d', '山田建材', { slipStatus: 'SAVED', savedSlipId: 9, savedSlipNo: 90009, isDirty: true }),
      ],
      tabOrder: ['a', 'b', 'c', 'd'],
    });
    const { container } = render(<TabBar {...handlers} />);
    const pill = (state: string) => container.querySelector<HTMLElement>(`[data-tab-state="${state}"] .entry-tab__status`)!;
    const quiet = ['partial', 'ready', 'confirmed'].map(pill);
    const unsaved = pill('modified');
    const texts = quiet.map(label => label.textContent);
    const current = screen.getByRole('button', { name: /^1234 · 青葉金属/, pressed: true });
    current.focus();

    // 期待色は正本（STATE_COLORS）から同じ式で引く — 数字を写すと正本を変えた日に嘘になる
    const rgb = (hex: string) => { const probe = document.createElement('span'); probe.style.color = hex; return probe.style.color; };
    const unsavedLight = rgb(tabStatusTextColor(STATE_COLORS.modified.light, false));
    const unsavedDark = rgb(tabStatusTextColor(STATE_COLORS.modified.dark, true));
    expect(unsavedLight).not.toBe(unsavedDark);

    expect(quiet.map(label => label.style.color)).toEqual(['', '', '']);
    expect(quiet.map(label => /text-content-(secondary|tertiary)/.test(label.className))).toEqual([true, true, true]);
    expect(unsaved.style.color).toBe(unsavedLight);

    act(() => useLayoutStore.getState().setTheme('dark'));
    expect(quiet.map(label => label.style.color)).toEqual(['', '', '']);
    expect(unsaved.style.color).toBe(unsavedDark);
    expect(quiet.map(label => label.textContent)).toEqual(texts);
    expect(document.activeElement).toBe(current);
    expect(handlers.onSelectTab).not.toHaveBeenCalled();

    act(() => useLayoutStore.getState().setTheme('light'));
    expect(unsaved.style.color).toBe(unsavedLight);
  });

  it('keeps a restored draft distinct from a numbered saved slip', () => {
    render(<TabBar {...props({
      tabs: [tab('a', '青葉金属', { serverDraftId: 12, isDirty: false })], tabOrder: ['a'],
    })} />);
    expect(screen.getByRole('button', { name: /^1234 · 青葉金属/, pressed: true }).textContent).toContain('草稿');
  });
});

describe('外場から来たタブの色の印（大王 2026-10-12）', () => {
  it('外場のタブだけが縦帯の目印と「外場」札を持ち、買取の札は省く。内場のタブは今までどおり', () => {
    const field = tab('b', '森田商店', { fieldWork: { workId: 'w', shiftId: 's' } });
    const { container } = render(<TabBar {...props({ tabs: [tab('a', '青葉金属'), field] })} />);
    const bar = desktopBar(container);
    const a = bar.querySelector('[data-tab-id="a"]')!;
    const b = bar.querySelector('[data-tab-id="b"]')!;
    expect(a.hasAttribute('data-field-tab')).toBe(false);
    expect(a.querySelector('[data-field-chip]')).toBeNull();
    expect(a.querySelector('[data-slip-type]')).not.toBeNull();
    expect(b.hasAttribute('data-field-tab')).toBe(true);
    expect(b.querySelector('[data-field-chip]')).not.toBeNull();
    expect(b.querySelector('[data-slip-type]')).toBeNull();
  });

  it('PC から外場へ回した伝票は「買取」札の席が蓝框「⇢外場」札になり、右上の浮いた小牌は無い（D 草稿 Q9BCWm 案 1）', () => {
    const handed = tab('b', '森田商店', { fieldWork: { workId: 'w', shiftId: 's', origin: 'PC' } });
    const { container } = render(<TabBar {...props({ tabs: [tab('a', '青葉金属'), handed] })} />);
    const b = desktopBar(container).querySelector('[data-tab-id="b"]')!;
    const chip = within(b as HTMLElement).getByTestId('tab-field-handover');
    expect(chip.textContent).toBe(translate('zh-CN', 'fieldHandover.tabBadge'));
    // 名前の前の札の席に居る（「買取」札は出さない・外場から来た黄札とも違う）
    expect(b.querySelector('[data-slip-type]')).toBeNull();
    expect(b.querySelector('[data-field-chip]')).toBeNull();
    expect(b.hasAttribute('data-field-tab')).toBe(false);
    expect(chip.closest('.entry-tab__title')).not.toBeNull();
    expect(chip.className).not.toMatch(/absolute/);
  });

  it('外場で外された（discardedAt）PC の伝票は「買取」札へ戻る', () => {
    const gone = tab('b', '森田商店', { fieldWork: { workId: 'w', shiftId: 's', origin: 'PC', discardedAt: 1 } });
    const { container } = render(<TabBar {...props({ tabs: [tab('a', '青葉金属'), gone] })} />);
    const b = desktopBar(container).querySelector('[data-tab-id="b"]')!;
    expect(b.querySelector('[data-testid="tab-field-handover"]')).toBeNull();
    expect(b.querySelector('[data-slip-type="PURCHASE"]')?.textContent).toBe(PURCHASE_SHORT);
  });

  it('外場で生まれたタブ（origin が PC でない）には「⇢外場」札も題名の印も出さない（#1213 A 意見）', () => {
    const field = tab('b', '森田商店', { fieldWork: { workId: 'w', shiftId: 's' } });
    const { container } = render(<TabBar {...props({ tabs: [tab('a', '青葉金属'), field] })} />);
    const b = desktopBar(container).querySelector('[data-tab-id="b"]')!;
    expect(b.querySelector('[data-testid="tab-field-handover"]')).toBeNull();
    expect(b.querySelector('[data-field-chip]')).not.toBeNull();
    const title = b.querySelector('[title]')!.getAttribute('title')!;
    expect(title).toContain('森田商店');
    expect(title).not.toContain(translate('zh-CN', 'fieldHandover.tabBadge'));
  });
});

describe('タブの本人キーは、開いているタブに右クリックと同じ処理を呼ぶ（裁定 234〔仮番〕）', () => {
  const press = () => fireEvent.keyDown(window, { altKey: true, code: 'KeyO', key: 'o' });
  const bind = (id: ShortcutActionId) => useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, [id]: 'Alt+O' } });
  afterEach(() => useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS } }));

  it.each([
    ['tabClose', 'onCloseTab', ['a']],
    ['tabCloseOthers', 'onCloseOthers', ['a']],
    ['tabCloseAll', 'onCloseAll', []],
    ['tabSameCustomer', 'onCopyTab', ['a']],
    ['tabCopyFull', 'onCopyFullTab', ['a']],
    ['tabRefresh', 'onRefreshTab', ['a']],
  ] as const)('%s は %s だけを呼ぶ', (id, target, args) => {
    const handlers = {
      onCloseTab: vi.fn(), onCloseOthers: vi.fn(), onCloseAll: vi.fn(),
      onCopyTab: vi.fn(), onCopyFullTab: vi.fn(), onRefreshTab: vi.fn(),
    };
    bind(id);
    render(<TabBar {...props(handlers)} />);
    press();
    for (const [name, handler] of Object.entries(handlers)) {
      if (name === target) {
        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler).toHaveBeenCalledWith(...args);
      } else {
        expect(handler).not.toHaveBeenCalled();
      }
    }
  });

  it('layoutToggle は開単頁の配置を元⇄新で切り替え、入力中の欄を先に確定させる（大王 2026-11-18・既定キーなし）', () => {
    vi.stubGlobal('innerWidth', 1920);
    useOrderLayoutStore.setState({ layout: 'classic', operatorId: null });
    bind('layoutToggle');
    render(<><input data-testid="typing" /><TabBar {...props()} /></>);
    const typing = screen.getByTestId('typing');
    typing.focus();
    const blur = vi.spyOn(typing, 'blur');
    press();
    expect(useOrderLayoutStore.getState().layout).toBe('rail');
    expect(blur).toHaveBeenCalledTimes(1);
    press();
    expect(useOrderLayoutStore.getState().layout).toBe('classic');
  });

  it('layoutToggle は手機・狭い画面では配置を替えず、焦点も動かさない（☰ の釦と同じ・大王 2026-11-20 問答卡）', () => {
    vi.stubGlobal('innerWidth', ENTRY_RAIL_MIN_WIDTH - 1);
    useOrderLayoutStore.setState({ layout: 'rail', operatorId: null });
    bind('layoutToggle');
    render(<><input data-testid="typing" /><TabBar {...props()} /></>);
    const typing = screen.getByTestId('typing');
    typing.focus();
    press();
    expect(useOrderLayoutStore.getState().layout).toBe('rail');
    expect(document.activeElement).toBe(typing);
    vi.stubGlobal('innerWidth', ENTRY_RAIL_MIN_WIDTH);
    press();
    expect(useOrderLayoutStore.getState().layout).toBe('classic');
  });

  it('skinCycle は開単頁の見た目を 5 つ順に替え、入力中の欄の焦点は動かさない（大王 2026-11-19・既定キーなし）', () => {
    useEntrySkinStore.setState({ skin: 'classic', operatorId: null });
    bind('skinCycle');
    render(<><input data-testid="typing" /><TabBar {...props()} /></>);
    const typing = screen.getByTestId('typing');
    typing.focus();
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) { press(); seen.push(useEntrySkinStore.getState().skin); }
    expect(seen).toEqual(['v1', 'v6', 'v7', 'v9', 'classic']);
    expect(document.activeElement).toBe(typing);
  });

  describe('tabClear', () => {
    const mountActive = () => {
      useSlipTabStore.getState().closeAllTabs();
      const id = useSlipTabStore.getState().activeTabId;
      bind('tabClear');
      render(<TabBar {...props({ tabs: [tab(id, '青葉金属')], tabOrder: [id], activeTabId: id })} />);
      return id;
    };
    const listen = () => {
      const seen = vi.fn();
      const on = (e: Event) => seen((e as CustomEvent<{ tabId: string }>).detail.tabId);
      window.addEventListener(CLEAR_TAB_EVENT, on);
      return { seen, stop: () => window.removeEventListener(CLEAR_TAB_EVENT, on) };
    };
    it('入力中のタブならそのタブのクリアの合図が飛ぶ', () => {
      const id = mountActive();
      const { seen, stop } = listen();
      press();
      stop();
      expect(seen).toHaveBeenCalledTimes(1);
      expect(seen).toHaveBeenCalledWith(id);
    });
    it('🔴 ロック中（記帳済み）のタブでは合図を飛ばさない', () => {
      const id = mountActive();
      act(() => useSlipTabStore.getState().updateTabFields(id, { slipStatus: 'LEDGER_CONFIRMED' }));
      const { seen, stop } = listen();
      press();
      stop();
      expect(seen).not.toHaveBeenCalled();
    });
  });
});
