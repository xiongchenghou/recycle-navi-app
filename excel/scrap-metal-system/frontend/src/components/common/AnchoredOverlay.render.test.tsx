// @vitest-environment jsdom
import { useRef, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import AnchoredOverlay from './AnchoredOverlay';

let anchorTop: number;
let anchorLeft: number;
const disconnected = vi.fn();
const makeRect = (left: number, top: number, width: number, height: number) => ({
  left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
  toJSON: () => ({}),
});

function Harness(props: Partial<ComponentProps<typeof AnchoredOverlay>> & { onSelect?: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return <div data-testid="scrollport" style={{ overflowX: 'auto', overflowY: 'auto' }}>
    <input ref={ref} aria-label="anchor" />
    <AnchoredOverlay
      getAnchor={() => ref.current}
      width={320}
      maxHeight={256}
      onDismiss={props.onDismiss ?? (() => {})}
      {...props}
      className="overlay-test"
    >
      {Array.from({ length: 8 }, (_, i) => <button
        key={i} data-overlay-index={i}
        onMouseDown={event => { event.preventDefault(); props.onSelect?.(); }}
      >Candidate {i + 1}</button>)}
    </AnchoredOverlay>
  </div>;
}

beforeEach(() => {
  anchorTop = 240;
  anchorLeft = 100;
  vi.stubGlobal('innerWidth', 800);
  vi.stubGlobal('innerHeight', 400);
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() { disconnected(); }
  });
  disconnected.mockClear();
  // jsdom has no layout engine: these explicit dimensions model an actual clipped scrollport.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'INPUT') return makeRect(anchorLeft, anchorTop, 150, 30);
    if (this.dataset.testid === 'scrollport') return makeRect(80, 180, 400, 140);
    if (this.classList.contains('overlay-test')) return makeRect(
      Number.parseFloat(this.style.left) || 0, Number.parseFloat(this.style.top) || 0,
      Number.parseFloat(this.style.width) || 320, this.clientHeight,
    );
    if (this.hasAttribute('data-overlay-index')) {
      const parent = this.parentElement!;
      return makeRect(0, (Number.parseFloat(parent.style.top) || 0) + Number(this.dataset.overlayIndex) * 40 - parent.scrollTop, 300, 40);
    }
    return makeRect(0, 0, 800, 400);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('overlay-test') ? 320 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('overlay-test') ? Math.min(320, Number.parseFloat(this.style.maxHeight) || 256) : 140;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.clientHeight; });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('portalled entry overlays', () => {
  it('keeps a mobile editor in the visible viewport when the keyboard reduces its height', () => {
    vi.stubGlobal('innerWidth', 390);
    const viewport = new EventTarget();
    Object.assign(viewport, { width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
    vi.stubGlobal('visualViewport', viewport);
    render(<Harness mobileSheet maxHeight={520} width={480} />);
    const panel = document.querySelector<HTMLElement>('.overlay-test')!;
    expect(panel.style.top).toBe('8px');
    expect(panel.style.width).toBe('374px');
    expect(panel.style.maxHeight).toBe('520px');
    Object.assign(viewport, { height: 380, offsetTop: 40 });
    act(() => { viewport.dispatchEvent(new Event('resize')); });
    expect(panel.style.top).toBe('48px');
    expect(panel.style.maxHeight).toBe('364px');
  });

  it('uses the requested near-full viewport dimensions for a task editor', () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 900);
    render(<Harness viewportModal width={1760} maxHeight={1200} />);
    const panel = document.querySelector<HTMLElement>('.overlay-test')!;
    expect(Number.parseFloat(panel.style.left)).toBeCloseTo(38.4);
    expect(panel.style.top).toBe('36px');
    expect(Number.parseFloat(panel.style.width)).toBeCloseTo(1203.2);
    expect(panel.style.height).toBe('828px');
    expect(panel.style.maxHeight).toBe('828px');
  });

  it('escapes the clipped worksheet, fits above the anchor and keeps input focus during selection', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    const panel = document.querySelector<HTMLElement>('.overlay-test')!;
    expect(panel.parentElement).toBe(document.body);
    expect(screen.getByTestId('scrollport').contains(panel)).toBe(false);
    expect(panel.style.top).toBe('8px');
    expect(panel.style.maxHeight).toBe('228px');
    expect(panel.dataset.placement).toBe('top');
    const input = screen.getByRole('textbox');
    input.focus();
    expect(fireEvent.mouseDown(screen.getByText('Candidate 2'))).toBe(false);
    expect(onSelect).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(input);
  });

  it('remeasures scroll and resize instead of retaining stale coordinates', () => {
    render(<Harness />);
    const panel = document.querySelector<HTMLElement>('.overlay-test')!;
    anchorTop = 200;
    fireEvent.scroll(screen.getByTestId('scrollport'));
    expect(panel.style.maxHeight).toBe('188px');
    vi.stubGlobal('innerWidth', 375);
    fireEvent.resize(window);
    expect(panel.style.left).toBe('47px');
    expect(panel.style.width).toBe('320px');
  });

  it('dismisses a menu when its anchor scrolls outside the original clipping ancestor', () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} />);
    anchorTop = 100;
    fireEvent.scroll(screen.getByTestId('scrollport'));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('keyboard highlighting scrolls only the menu so the last candidate becomes visible', () => {
    const { rerender } = render(<Harness highlightedIndex={0} />);
    const panel = document.querySelector<HTMLElement>('.overlay-test')!;
    const scrollport = screen.getByTestId('scrollport');
    expect(panel.scrollTop).toBe(0);
    rerender(<Harness highlightedIndex={7} />);
    expect(panel.scrollTop).toBe(92);
    expect(scrollport.scrollTop).toBe(0);
    rerender(<Harness highlightedIndex={0} />);
    expect(panel.scrollTop).toBe(0);
  });

  it('action options focus a usable item and Escape dismisses and restores the trigger', () => {
    const onDismiss = vi.fn();
    render(<Harness focusOnOpen backdrop label="Run options" onDismiss={onDismiss} />);
    expect(document.activeElement).toBe(screen.getByText('Candidate 1'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
  });

  it('IME composition Escape cancels conversion without dismissing product candidates', () => {
    const onDismiss = vi.fn();
    render(<Harness onDismiss={onDismiss} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', isComposing: true });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', keyCode: 229 });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('provides a backdrop close route and cleans up observers on unmount', () => {
    const onDismiss = vi.fn();
    const { unmount } = render(<Harness backdrop focusOnOpen onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('presentation'));
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    unmount();
    expect(disconnected).toHaveBeenCalled();
    fireEvent.resize(window);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('closes action options when keyboard focus leaves the panel', () => {
    const onDismiss = vi.fn();
    render(<><Harness focusOnOpen onDismiss={onDismiss} /><button>Next control</button></>);
    screen.getByText('Next control').focus();
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
