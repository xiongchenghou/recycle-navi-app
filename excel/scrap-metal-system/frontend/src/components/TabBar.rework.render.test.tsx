// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import type { SlipTabState } from '../types';

/**
 * 订单标签栏の重做（大王点头 Q-20261006-06）:
 * 空白は「＋N 空白」へ合流・選ばれていない「入力中」は状態語を出さない・iPad を握る標籤が外なら端に印。
 * 大王 2026-10-24: 標籤は選択中も含めて等宽（乙）、空白は最小幅でも溢れるときだけ最右から畳む（屏 B）。
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, patch: Partial<SlipTabState> = {}): SlipTabState => ({ ...emptyTab, id, ...patch });
const typed = (id: string, plate: string, name: string, patch: Partial<SlipTabState> = {}) =>
  tab(id, { plateNo: plate, customerName: name, ...patch });

function props(patch: Partial<ComponentProps<typeof TabBar>> = {}): ComponentProps<typeof TabBar> {
  const tabs = patch.tabs ?? [typed('a', '1234', '青葉金属'), typed('b', '5678', '森田商店')];
  return {
    tabs, tabOrder: tabs.map(x => x.id), activeTabId: tabs[0]!.id,
    onSelectTab: vi.fn(), onAddTab: vi.fn(), onCloseTab: vi.fn(), onCloseOthers: vi.fn(),
    onCloseAll: vi.fn(), onReorder: vi.fn(), onCopyTab: vi.fn(), onRefreshTab: vi.fn(),
    ...patch,
  };
}
const bar = (c: HTMLElement) => c.querySelector<HTMLElement>('.entry-tabbar:not(.entry-tabbar--mobile)')!;
const track = (c: HTMLElement) => c.querySelector<HTMLElement>('.entry-tabbar__tabs')!;
/** 一覧は軌道の overflow を抜けるため body へ出す */
const page = () => within(document.body);
/** 軌道の幅を決める（jsdom は 0 を返し、0 のときは畳まない）。190px＋間隔 4px で何枚入るかが決まる */
const trackWidth = (width: number) =>
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('entry-tabbar__tabs') ? width : 0;
  });
const wrapperOf = (c: HTMLElement, id: string) =>
  track(c).querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!.parentElement!;

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  useLayoutStore.setState({ locale: 'zh-CN', theme: 'light', resolvedTheme: 'light' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useCounterDeviceStore.setState({ state: null }); });

describe('空白の新規伝票は、最小幅でも溢れるときだけ「＋N 空白」へ合流する', () => {
  const mixed = () => [typed('a', '1234', '青葉金属'), tab('b'), tab('c', { slipType: 'SALE' }), typed('d', '9', '田中')];
  // 600px: 胶囊なしで 3 枚・胶囊ありで 2 枚 → 4 枚は溢れるので、最右の空白から 2 枚畳む
  beforeEach(() => { trackWidth(600); });
  afterEach(() => vi.restoreAllMocks());

  it('最小幅で入るなら空白も普通の標籤として並べる（胶囊は出ない）', () => {
    vi.restoreAllMocks(); trackWidth(2000);
    const { container } = render(<TabBar {...props({ tabs: mixed() })} />);
    expect(track(container).querySelectorAll('.entry-tab')).toHaveLength(4);
    expect(within(bar(container)).queryByTestId('tab-blank-pill')).toBeNull();
  });

  it('胶囊は最後の標籤と「＋」の間に在る', () => {
    const { container } = render(<TabBar {...props({ tabs: mixed() })} />);
    const pill = within(bar(container)).getByTestId('tab-blank-pill');
    const plus = track(container).querySelector('.entry-tabbar__new-tab')!;
    const lastTab = track(container).querySelector('[data-tab-id="d"]')!;
    expect(lastTab.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pill.compareDocumentPosition(plus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('選択を替えても畳み直さない（開いた／閉じた瞬間だけ決める）。畳んだ空白を選ぶと戻り、離れても戻ったまま', () => {
    const handlers = props({ tabs: mixed() });
    const { container, rerender } = render(<TabBar {...handlers} />);
    expect(within(bar(container)).getByTestId('tab-blank-pill').textContent).toBe('＋2 空白');
    rerender(<TabBar {...handlers} activeTabId="d" />);
    expect(within(bar(container)).getByTestId('tab-blank-pill').textContent).toBe('＋2 空白');
    rerender(<TabBar {...handlers} activeTabId="c" />);
    expect(track(container).querySelector('[data-tab-id="c"]')).not.toBeNull();
    rerender(<TabBar {...handlers} activeTabId="a" />);
    expect(track(container).querySelector('[data-tab-id="c"]')).not.toBeNull();
    expect(within(bar(container)).getByTestId('tab-blank-pill').textContent).toBe('＋1 空白');
  });

  it('標籤を開いた瞬間は決め直す（1 枚閉じて入るようになれば胶囊は消える）', () => {
    const handlers = props({ tabs: mixed() });
    const { container, rerender } = render(<TabBar {...handlers} />);
    expect(within(bar(container)).getByTestId('tab-blank-pill')).toBeTruthy();
    const three = mixed().filter(x => x.id !== 'd');
    rerender(<TabBar {...handlers} tabs={three} tabOrder={three.map(x => x.id)} />);
    expect(within(bar(container)).queryByTestId('tab-blank-pill')).toBeNull();
    expect(track(container).querySelectorAll('.entry-tab')).toHaveLength(3);
  });

  it('選ばれていない空白は標籤列から消え、胶囊に件数が出る', () => {
    const { container } = render(<TabBar {...props({ tabs: mixed() })} />);
    expect(track(container).querySelectorAll('.entry-tab')).toHaveLength(2);
    expect(track(container).querySelector('[data-tab-id="b"]')).toBeNull();
    expect(within(bar(container)).getByTestId('tab-blank-pill').textContent).toBe('＋2 空白');
  });

  it('空白が無ければ溢れても胶囊は出ない（陰性対照）', () => {
    const { container } = render(<TabBar {...props()} />);
    expect(within(bar(container)).queryByTestId('tab-blank-pill')).toBeNull();
  });

  it('選択中の空白は標籤に残り、胶囊は残りの数だけ数える', () => {
    const { container } = render(<TabBar {...props({ tabs: mixed(), activeTabId: 'b' })} />);
    expect(track(container).querySelector('[data-tab-id="b"]')).not.toBeNull();
    expect(within(bar(container)).getByTestId('tab-blank-pill').textContent).toBe('＋1 空白');
  });

  it('畳んだ空白は一覧に取引区分の札つきで出る（空白でも買取／販売は見分けられる）', () => {
    const { container } = render(<TabBar {...props({ tabs: mixed() })} />);
    fireEvent.click(within(bar(container)).getByTestId('tab-blank-pill'));
    expect(page().getByTestId('tab-blank-list').querySelector('[data-slip-type="SALE"]')).not.toBeNull();
  });

  it('一覧から選ぶとその標籤へ戻り（onSelectTab）、一覧は畳む', () => {
    const handlers = props({ tabs: mixed() });
    const { container } = render(<TabBar {...handlers} />);
    fireEvent.click(within(bar(container)).getByTestId('tab-blank-pill'));
    const list = page().getByTestId('tab-blank-list');
    fireEvent.click(within(list).getAllByRole('button')[1]!);
    expect(handlers.onSelectTab).toHaveBeenCalledExactlyOnceWith('c');
    expect(page().queryByTestId('tab-blank-list')).toBeNull();
  });

  it('一覧の中で押しても（mousedown）一覧は閉じず、選べる（一覧は body にあるので外と取り違えない）', () => {
    const handlers = props({ tabs: mixed() });
    const { container } = render(<TabBar {...handlers} />);
    fireEvent.click(within(bar(container)).getByTestId('tab-blank-pill'));
    const choice = within(page().getByTestId('tab-blank-list')).getAllByRole('button')[0]!;
    fireEvent.mouseDown(choice);
    expect(page().queryByTestId('tab-blank-list')).not.toBeNull();
    fireEvent.click(choice);
    expect(handlers.onSelectTab).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('「空白をすべて閉じる」は合流した空白だけを閉じる（選択中・内容のある標籤は閉じない）', () => {
    const handlers = props({ tabs: mixed() });
    const { container } = render(<TabBar {...handlers} />);
    fireEvent.click(within(bar(container)).getByTestId('tab-blank-pill'));
    fireEvent.click(page().getByTestId('tab-blank-close-all'));
    expect(vi.mocked(handlers.onCloseTab).mock.calls.map(c => c[0])).toEqual(['b', 'c']);
  });

  it('iPad を握る空白標籤は合流しない（印が消えると探せない）', () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      live: { pcTabKey: 'b', plateNo: '', operatorName: '真', since: null } } });
    const { container } = render(<TabBar {...props({ tabs: mixed() })} />);
    expect(track(container).querySelector('[data-tab-id="b"]')).not.toBeNull();
    expect(within(bar(container)).getByTestId('tab-blank-pill').textContent).toBe('＋1 空白');
  });
});

describe('一覧の閉じ方と焦点（A 審 P2）', () => {
  const mixed = () => [typed('a', '1234', '青葉金属'), tab('b'), tab('c')];
  // 400px: 胶囊なしで 2 枚・胶囊ありで 1 枚 → 3 枚は溢れる
  beforeEach(() => { trackWidth(400); });
  afterEach(() => vi.restoreAllMocks());
  it('Esc で畳み、焦点は胶囊へ戻る（body へ落とさない）', () => {
    const { container } = render(<TabBar {...props({ tabs: mixed() })} />);
    const pill = within(bar(container)).getByTestId('tab-blank-pill');
    fireEvent.click(pill);
    const list = page().getByTestId('tab-blank-list');
    expect(list.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(page().queryByTestId('tab-blank-list')).toBeNull();
    expect(document.activeElement).toBe(pill);
  });
  it('選択・全部閉じるでも焦点は胶囊へ戻る', () => {
    const handlers = props({ tabs: mixed() });
    const { container } = render(<TabBar {...handlers} />);
    const pill = within(bar(container)).getByTestId('tab-blank-pill');
    fireEvent.click(pill);
    fireEvent.click(within(page().getByTestId('tab-blank-list')).getAllByRole('button')[0]!);
    expect(document.activeElement).toBe(pill);
    fireEvent.click(pill);
    fireEvent.click(page().getByTestId('tab-blank-close-all'));
    expect(document.activeElement).toBe(pill);
  });
  it('署名が届いた空白標籤は合流しない（描画で確認）', () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      arrivals: [{ pcTabKey: 'b', sessionId: 's1', plateNo: '', customerName: '', signedAt: '2026-10-06T10:00:00' } as never] } });
    const { container } = render(<TabBar {...props({ tabs: mixed() })} />);
    expect(track(container).querySelector('[data-tab-id="b"]')).not.toBeNull();
    expect(within(bar(container)).getByTestId('tab-blank-pill').textContent).toBe('＋1 空白');
  });
});

describe('標籤は選択中も含めて等宽（大王 2026-10-24「乙 等宽」）', () => {
  it('全部 flex 0 1 360px・最大 360・最小 190。選択を替えても幅は変わらない', () => {
    const handlers = props();
    const { container, rerender } = render(<TabBar {...handlers} />);
    for (const id of ['a', 'b']) {
      expect(wrapperOf(container, id).style.flex).toBe('0 1 360px');
      expect(wrapperOf(container, id).style.maxWidth).toBe('360px');
      expect(wrapperOf(container, id).style.minWidth).toBe('190px');
    }
    rerender(<TabBar {...handlers} activeTabId="b" />);
    expect(wrapperOf(container, 'b').style.flex).toBe('0 1 360px');
    expect(wrapperOf(container, 'a').style.flex).toBe('0 1 360px');
  });
});

describe('選ばれていない「入力中」は状態語を出さない', () => {
  const typing = () => [typed('a', '1234', '青葉金属'), typed('b', '5678', '森田商店')];
  it('選択中は状態語あり・選ばれていない入力中は無し（車号と名前は常にある）', () => {
    const { container } = render(<TabBar {...props({ tabs: typing() })} />);
    const status = (id: string) => track(container).querySelector(`[data-tab-id="${id}"] .entry-tab__status`);
    expect(status('a')).not.toBeNull();
    expect(status('b')).toBeNull();
    const other = track(container).querySelector('[data-tab-id="b"]')!;
    expect(other.querySelector('.entry-tab__plate')?.textContent).toBe('5678');
    expect(other.querySelector('.entry-tab__customer')?.textContent).toBe('森田商店');
  });

  it('作廃は選ばれていなくても状態語を残す', () => {
    const voided = typed('b', '5678', '森田商店', { slipStatus: 'VOID' });
    const { container } = render(<TabBar {...props({ tabs: [typed('a', '1234', '青葉金属'), voided] })} />);
    expect(track(container).querySelector('[data-tab-id="b"] .entry-tab__status')?.textContent).toBeTruthy();
  });

  it('未保存（橙）など動作を求める状態語は、選ばれていなくても残す', () => {
    const modified = typed('b', '5678', '森田商店', {
      isDirty: true,
      items: emptyTab.items.map((item, i) => i === 0 ? { ...item, productName: '鉄', grossWeight: '120', unitPrice: '40' } : item),
    });
    const { container } = render(<TabBar {...props({ tabs: [typed('a', '1234', '青葉金属'), modified] })} />);
    expect(track(container).querySelector('[data-tab-id="b"] .entry-tab__status')).not.toBeNull();
  });
});

describe('iPad を握る標籤が画面の外にあるとき、端に印を立てる', () => {
  const holder = () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      live: { pcTabKey: 'a', plateNo: '1234', operatorName: '真', since: null } } });
  };
  const rects = (holderRect: { left: number; right: number }) => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.dataset.tabId === 'a' ? holderRect
        : this.classList.contains('entry-tabbar__tabs') ? { left: 100, right: 1100 } : { left: 300, right: 490 };
      return { ...r, top: 0, bottom: 56, width: r.right - r.left, height: 56, x: r.left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
  };
  afterEach(() => vi.restoreAllMocks());

  it('左の外: 印が出て、押すとその標籤を選ぶ', () => {
    holder(); rects({ left: -300, right: -110 });
    const handlers = props({ activeTabId: 'b' });
    const { container } = render(<TabBar {...handlers} />);
    const pin = within(bar(container)).getByTestId('tab-ipad-pin');
    expect(pin.dataset.side).toBe('left');
    expect(pin.textContent).toContain('1234');
    fireEvent.click(pin);
    expect(handlers.onSelectTab).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('右の外でも出る', () => {
    holder(); rects({ left: 1300, right: 1490 });
    const { container } = render(<TabBar {...props({ activeTabId: 'b' })} />);
    expect(within(bar(container)).getByTestId('tab-ipad-pin').dataset.side).toBe('right');
  });

  it('見えているときは出ない（陰性対照）', () => {
    holder(); rects({ left: 400, right: 590 });
    const { container } = render(<TabBar {...props({ activeTabId: 'b' })} />);
    expect(within(bar(container)).queryByTestId('tab-ipad-pin')).toBeNull();
  });

  it('持ち主が居なくなれば印は消える', () => {
    holder(); rects({ left: -300, right: -110 });
    const { container } = render(<TabBar {...props({ activeTabId: 'b' })} />);
    expect(within(bar(container)).getByTestId('tab-ipad-pin')).toBeTruthy();
    act(() => useCounterDeviceStore.setState({ state: { readiness: 'READY' } }));
    expect(within(bar(container)).queryByTestId('tab-ipad-pin')).toBeNull();
  });

  it('iPad を誰も握っていなければ出ない', () => {
    rects({ left: -300, right: -110 });
    const { container } = render(<TabBar {...props({ activeTabId: 'b' })} />);
    expect(within(bar(container)).queryByTestId('tab-ipad-pin')).toBeNull();
  });
});

describe('寸法が変わっただけなら、見えている選択中は動かさない（A 審 P3）', () => {
  it('ResizeObserver の通知では、選択中が丸ごと見えていれば scrollTo を呼ばない', () => {
    vi.useFakeTimers();
    let cb: ResizeObserverCallback | undefined;
    vi.stubGlobal('ResizeObserver', class { constructor(c: ResizeObserverCallback) { cb = c; } observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => setTimeout(() => f(0), 0));
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.dataset.tabActive === 'true' ? { left: 400, right: 740 }
        : this.classList.contains('entry-tabbar__tabs') ? { left: 100, right: 1100 } : { left: 0, right: 190 };
      return { ...r, top: 0, bottom: 56, width: r.right - r.left, height: 56, x: r.left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList);
    try {
      render(<TabBar {...props()} />);
      scrollTo.mockClear();
      act(() => { cb?.([], {} as ResizeObserver); vi.runAllTimers(); });
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
      vi.restoreAllMocks(); vi.useRealTimers();
    }
  });
});

describe('選択中の標籤を中央へ寄せる', () => {
  it('選択が変わると軌道の scrollTo が、中心を見える幅の中心に合わせた left で呼ばれる', () => {
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.dataset.tabActive === 'true' ? { left: 1500, right: 1840 }
        : this.classList.contains('entry-tabbar__tabs') ? { left: 100, right: 1100 } : { left: 0, right: 190 };
      return { ...r, top: 0, bottom: 56, width: r.right - r.left, height: 56, x: r.left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => 3000 });
    try {
      render(<TabBar {...props()} />);
      // 中身の左端からの位置 = 1500 − 100 + scrollLeft(0)、幅 340 → 1400 − (1000 − 340)/2 = 1070
      expect(scrollTo).toHaveBeenCalledWith({ left: 1070, behavior: 'smooth' });
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
      Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
      vi.restoreAllMocks();
    }
  });
});
