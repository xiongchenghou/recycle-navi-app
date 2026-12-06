// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOrderTabContext } from './useOrderTabContext';
import { useIsMobile } from './useIsMobile';

const ids = ['a', 'b'];
let mobile = true;
let listeners: Set<(event: MediaQueryListEvent) => void>;

function Worksheet({ id, active, disabled = false }: { id: string; active: boolean; disabled?: boolean }) {
  const form = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile(768, () => {
    const focused = document.activeElement;
    if (active && focused instanceof HTMLElement && form.current?.contains(focused)) focused.blur();
  });
  return <div ref={form} data-order-tab-id={id} hidden={!active}>
    <input aria-label={`customer-${id}`} defaultValue={`customer ${id}`} />
    {isMobile && <input aria-label={`mobile-${id}`} data-entry-field="amount" data-entry-row="6" defaultValue="12000" />}
    <div hidden={isMobile}>
      <input aria-label={`first-${id}`} data-entry-field="productName" data-entry-row="0" defaultValue="鉄" />
      <input aria-label={`desktop-${id}`} data-entry-field="amount" data-entry-row="6" defaultValue="12000" disabled={disabled} />
    </div>
  </div>;
}

function Harness({ disabled = false }: { disabled?: boolean }) {
  const [active, setActive] = useState('a');
  const { rootRef, prepareSwitch } = useOrderTabContext(active, ids);
  return <>
    <button onClick={() => { prepareSwitch(); setActive(active === 'a' ? 'b' : 'a'); }}>switch</button>
    <button>outside action</button>
    <div ref={rootRef}>{ids.map(id => <Worksheet key={id} id={id} active={id === active} disabled={disabled} />)}</div>
  </>;
}

function resize(nextMobile: boolean, flushFrame = true) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: nextMobile ? 375 : 1440 });
  act(() => {
    mobile = nextMobile;
    for (const listener of listeners) listener({ matches: mobile } as MediaQueryListEvent);
  });
  if (flushFrame) act(() => vi.runAllTimers());
}

beforeEach(() => {
  vi.useFakeTimers();
  mobile = true;
  listeners = new Set();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
  vi.stubGlobal('matchMedia', () => ({ get matches() { return mobile; },
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
  }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('order input continuity across the 768px layout boundary', () => {
  it('restores the corresponding seventh-row desktop field and backward caret after the mobile DOM unmounts', () => {
    render(<Harness />);
    const mobileField = screen.getByLabelText('mobile-a') as HTMLInputElement;
    mobileField.focus(); mobileField.setSelectionRange(1, 4, 'backward');
    resize(false);
    const desktop = screen.getByLabelText('desktop-a') as HTMLInputElement;
    expect(mobileField.isConnected).toBe(false);
    expect(document.activeElement).toBe(desktop);
    expect([desktop.selectionStart, desktop.selectionEnd, desktop.selectionDirection]).toEqual([1, 4, 'backward']);
    expect(desktop.value).toBe('12000');
    expect(screen.getByLabelText('desktop-b')).not.toBe(document.activeElement);
  });

  it('retains the desktop caret through a mobile inspection without opening its keyboard', () => {
    resize(false); render(<Harness />);
    const desktop = screen.getByLabelText('desktop-a') as HTMLInputElement;
    desktop.focus(); desktop.setSelectionRange(2, 3);
    resize(true);
    expect(document.activeElement).toBe(document.body);
    resize(false);
    expect(document.activeElement).toBe(desktop);
    expect([desktop.selectionStart, desktop.selectionEnd]).toEqual([2, 3]);
  });

  it('uses the current order context after switching on mobile, never the hidden order field', () => {
    render(<Harness />);
    screen.getByLabelText('mobile-a').focus();
    fireEvent.click(screen.getByRole('button', { name: 'switch' }));
    const b = screen.getByLabelText('mobile-b') as HTMLInputElement;
    b.focus(); b.setSelectionRange(1, 2);
    resize(false);
    expect(document.activeElement).toBe(screen.getByLabelText('desktop-b'));
    expect((document.activeElement as HTMLInputElement).selectionStart).toBe(1);
  });

  it.each(['modal', 'new-focus', 'disabled'] as const)('does not steal focus for %s during restoration', reason => {
    render(<Harness disabled={reason === 'disabled'} />);
    screen.getByLabelText('mobile-a').focus();
    resize(false, false);
    const outside = screen.getByRole('button', { name: 'outside action' });
    if (reason === 'new-focus') outside.focus();
    if (reason === 'modal') outside.setAttribute('aria-modal', 'true');
    act(() => vi.runAllTimers());
    expect(document.activeElement).toBe(reason === 'new-focus' ? outside : document.body);
  });

  it('leaves an untouched order unfocused on resize and cleans up pending restoration', () => {
    const { unmount } = render(<Harness />);
    resize(false);
    expect(document.activeElement).toBe(document.body);
    screen.getByLabelText('desktop-a').focus();
    resize(true); resize(false, false);
    unmount(); act(() => vi.runAllTimers());
    expect(document.activeElement).toBe(document.body);
    expect(listeners.size).toBe(0);
  });
});
