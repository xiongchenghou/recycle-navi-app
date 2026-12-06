// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TabBar from './TabBar';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { translate } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';

const base = useSlipTabStore.getState().tabs[0];
const tabs = ['a', 'b', 'c', 'd', 'e'].map(id => ({ ...base, id, customerName: `Customer ${id}`, plateNo: id }));
let width = 800;
let resizeCallback: ResizeObserverCallback | undefined;
let observed: Element | undefined;
const disconnect = vi.fn();
const reorder = vi.fn();

function Harness() {
  const [active, setActive] = useState('e');
  return <TabBar tabs={tabs} tabOrder={tabs.map(tab => tab.id)} activeTabId={active}
    onSelectTab={setActive} onAddTab={() => {}} onCloseTab={() => {}} onCloseOthers={() => {}}
    onCloseAll={() => {}} onReorder={reorder} onCopyTab={() => {}} onRefreshTab={() => {}} />;
}

function deliverResize(next: number) {
  width = next;
  act(() => {
    resizeCallback?.([{ target: observed, contentRect: { width: next, height: next ? 56 : 0 } } as ResizeObserverEntry], {} as ResizeObserver);
    vi.runAllTimers();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  width = 800; resizeCallback = undefined; observed = undefined; disconnect.mockClear(); reorder.mockClear();
  useLayoutStore.setState({ locale: 'en-US' });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('ResizeObserver', class {
    private target?: Element;
    private callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) { this.callback = callback; }
    observe(target: Element) {
      this.target = target;
      if (target.classList.contains('entry-tabbar__tabs')) { observed = target; resizeCallback = this.callback; }
    }
    disconnect() { if (this.target && this.target === observed) disconnect(); }
  });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => (width ? [{}] : []) as unknown as DOMRectList);
  // 選択中の標籤は scrollIntoView ではなく軌道の scrollTo で中央へ寄せる（Q-20261006-06）
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
});

describe('desktop order strip visibility after mobile drawer selection', () => {
  it('reveals the currently selected order when the hidden strip becomes visible without another selection', () => {
    const { container } = render(<Harness />);
    act(() => vi.runAllTimers());
    deliverResize(0);
    fireEvent.click(screen.getByRole('button', { name: 'All orders · 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: n => n.includes(`${translate('en-US', 'slipType.purchaseShort')} a · Customer a`) }));
    act(() => vi.runAllTimers());
    const current = container.querySelector('[data-tab-active="true"]')!;
    expect(current.textContent).toContain('Customer a');
    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();
    deliverResize(800);
    expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledOnce();
    expect(vi.mocked(HTMLElement.prototype.scrollTo).mock.instances[0]).toBe(container.querySelector('.entry-tabbar__tabs'));
    expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith({ left: expect.any(Number), behavior: 'auto' });
    expect(reorder).not.toHaveBeenCalled();
  });

  it('rechecks the active order for a sidebar width change and stops observing on unmount', () => {
    const { container, unmount } = render(<Harness />);
    act(() => vi.runAllTimers());
    expect(container.querySelector('[data-tab-active="true"]')).toBeTruthy();
    vi.mocked(HTMLElement.prototype.scrollTo).mockClear();
    deliverResize(500);
    expect(vi.mocked(HTMLElement.prototype.scrollTo).mock.instances[0]).toBe(container.querySelector('.entry-tabbar__tabs'));
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
