// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MobileSlipItemCard from '../components/MobileSlipItemCard';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useIsMobile } from './useIsMobile';
import { useOrderTabContext } from './useOrderTabContext';

vi.mock('../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const store = () => useSlipTabStore.getState();
const item = () => store().tabs[0].items[0];
let matches: boolean;
let listeners: Set<(event: MediaQueryListEvent) => void>;
let subscribe: ReturnType<typeof vi.fn>;
let unsubscribe: ReturnType<typeof vi.fn>;

function setMobile(next: boolean) {
  matches = next;
  for (const listener of listeners) listener({ matches: next } as MediaQueryListEvent);
}

function Worksheet({ events }: { events: string[] }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile(768, () => {
    events.push('before-change');
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && rootRef.current?.contains(field)) field.blur();
    events.push(`committed:${item().amount}`);
  });
  const tab = useSlipTabStore(state => state.tabs[0]);
  return <div ref={rootRef}>
    {isMobile ? <MobileSlipItemCard item={tab.items[0]} index={0} active isLocked={false} detailOpen
      onUpdate={(index, patch) => {
        events.push('update');
        store().updateTabItem(tab.id, index, patch);
      }}
      onClear={() => {}} onOpenProductSelector={() => {}} onProductNameInput={() => {}}
      guardEdit={() => true}
    /> : <output aria-label="desktop amount">{tab.items[0].amount}</output>}
  </div>;
}

function Probe({ callback }: { callback?: (next: boolean) => void }) {
  const mobile = useIsMobile(768, callback);
  return <output>{mobile ? 'mobile' : 'desktop'}</output>;
}

function FocusWorksheet() {
  const tab = useSlipTabStore(state => state.tabs[0]);
  const { rootRef } = useOrderTabContext(tab.id, [tab.id]);
  const mobile = useIsMobile(768, () => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && rootRef.current?.contains(focused)) focused.blur();
  });
  const [desktopDraft, setDesktopDraft] = useState<string | null>(null);
  return <div ref={rootRef}><div data-order-tab-id={tab.id}>
    {mobile ? <MobileSlipItemCard item={tab.items[0]} index={0} active isLocked={false} detailOpen
      onUpdate={(index, patch) => store().updateTabItem(tab.id, index, patch)}
      onClear={() => {}} onOpenProductSelector={() => {}} onProductNameInput={() => {}} guardEdit={() => true}
    /> : <input aria-label="desktop amount editor" data-entry-row="0" data-entry-field="amount"
      value={desktopDraft ?? `¥${Number(tab.items[0].amount).toLocaleString()}`}
      onFocus={() => setDesktopDraft(tab.items[0].amount)} onChange={() => {}} />}
  </div></div>;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  matches = true;
  listeners = new Set();
  subscribe = vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener));
  unsubscribe = vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener));
  vi.stubGlobal('matchMedia', vi.fn(() => ({ get matches() { return matches; }, addEventListener: subscribe, removeEventListener: unsubscribe })));
  store().closeAllTabs();
  store().updateTabItem(store().tabs[0].id, 0, { productName: '鉄', grossWeight: '10', unitPrice: '100' });
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('entry drafts at a responsive layout boundary', () => {
  it('commits a real mobile amount and restores its caret after the desktop focus handler removes formatting', () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    HTMLElement.prototype.scrollIntoView = vi.fn();
    render(<FocusWorksheet />);
    const amount = screen.getByRole('textbox', { name: 'ui.slip.item.amountLabel 1' }) as HTMLInputElement;
    act(() => amount.focus());
    fireEvent.change(amount, { target: { value: '12000' } });
    amount.setSelectionRange(1, 4, 'backward');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    act(() => setMobile(false));
    act(() => vi.runAllTimers());
    const desktop = screen.getByLabelText('desktop amount editor') as HTMLInputElement;
    expect(item().amount).toBe('12000');
    expect(desktop.value).toBe('12000');
    expect(document.activeElement).toBe(desktop);
    expect([desktop.selectionStart, desktop.selectionEnd, desktop.selectionDirection]).toEqual([1, 4, 'backward']);
  });

  it.each(['12000', '-12000'])('commits real mobile amount %s before its editor unmounts and retains it on return', raw => {
    const events: string[] = [];
    render(<Worksheet events={events} />);
    const amount = screen.getByRole('textbox', { name: 'ui.slip.item.amountLabel 1' }) as HTMLInputElement;
    act(() => amount.focus());
    fireEvent.change(amount, { target: { value: raw } });
    expect(item().amount).toBe('1000');
    expect(events).toEqual([]);

    act(() => setMobile(false));
    expect(events).toEqual(['before-change', 'update', `committed:${raw}`]);
    expect(amount.isConnected).toBe(false);
    expect(screen.getByLabelText('desktop amount').textContent).toBe(raw);
    expect(item().amount).toBe(raw);

    act(() => setMobile(true));
    const restored = screen.getByRole('textbox', { name: 'ui.slip.item.amountLabel 1' }) as HTMLInputElement;
    expect(restored.value).toBe(`¥${Number(raw).toLocaleString('ja-JP')}`);
    expect(document.activeElement).not.toBe(restored);
  });

  it('commits the real dust-kg editor through the existing rate calculation before unmount', () => {
    const events: string[] = [];
    render(<Worksheet events={events} />);
    const dust = screen.getByRole('textbox', { name: 'ui.slip.item.dustDeduction' }) as HTMLInputElement;
    act(() => dust.focus());
    fireEvent.change(dust, { target: { value: '2.5' } });
    expect(item().dustRate).toBe('');

    act(() => setMobile(false));
    expect(item()).toMatchObject({ dustRate: '25', dustDeduction: '2.5', netWeight: '7.5', amount: '750' });
    expect(events).toEqual(['before-change', 'update', 'committed:750']);
    expect(screen.getByLabelText('desktop amount').textContent).toBe('750');
  });
});

describe('optional responsive transition callback', () => {
  it('uses the latest callback without resubscribing and ignores unchanged media events', () => {
    const first = vi.fn();
    const latest = vi.fn((next: boolean) => {
      expect(next).toBe(false);
      expect(screen.getByText('mobile')).toBeTruthy();
    });
    const view = render(<Probe callback={first} />);
    view.rerender(<Probe callback={latest} />);
    expect(subscribe).toHaveBeenCalledOnce();
    act(() => setMobile(true));
    expect(latest).not.toHaveBeenCalled();
    act(() => setMobile(false));
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.getByText('desktop')).toBeTruthy();
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
  });

  it('keeps existing callers without a callback responsive in both directions', () => {
    render(<Probe />);
    expect(screen.getByText('mobile')).toBeTruthy();
    act(() => setMobile(false));
    expect(screen.getByText('desktop')).toBeTruthy();
    act(() => setMobile(true));
    expect(screen.getByText('mobile')).toBeTruthy();
  });
});
