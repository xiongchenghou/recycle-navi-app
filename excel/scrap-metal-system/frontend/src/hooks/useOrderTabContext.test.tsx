// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOrderTabContext } from './useOrderTabContext';
import { isQuietFocus } from '../utils/quietFocus';

const ids = ['a', 'b'];
function Harness({ onCommit = () => {} }: { onCommit?: (id: string) => void }) {
  const [active, setActive] = useState('a');
  const { rootRef, prepareSwitch } = useOrderTabContext(active, ids);
  return <>
    {ids.map(id => <button key={id} onClick={() => { prepareSwitch(); setActive(id); }}>{id}</button>)}
    <div ref={rootRef}>{ids.map(id => <div key={id} data-order-tab-id={id} hidden={active !== id}>
      <div data-testid={`scroll-${id}`} style={{ overflow: 'auto' }}>
        <input aria-label={`field-${id}`} defaultValue={id === 'a' ? '123.4' : '567.8'} onBlur={() => onCommit(id)} />
      </div>
    </div>)}</div>
  </>;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  vi.stubGlobal('matchMedia', () => ({ matches: window.innerWidth < 768, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('independent order entry context', () => {
  it('commits the old field before switching, then restores the original field, selection and scroll', () => {
    const commit = vi.fn(); render(<Harness onCommit={commit} />);
    const a = screen.getByLabelText('field-a') as HTMLInputElement;
    const b = screen.getByLabelText('field-b') as HTMLInputElement;
    const scroller = screen.getByTestId('scroll-a');
    a.focus(); a.setSelectionRange(1, 3, 'backward');
    scroller.scrollTop = 137; scroller.scrollLeft = 41; fireEvent.scroll(scroller);
    fireEvent.click(screen.getByRole('button', { name: 'b' }));
    expect(commit).toHaveBeenCalledExactlyOnceWith('a');
    act(() => vi.runAllTimers());
    expect(document.activeElement).toBe(b);
    expect(b.value).toBe('567.8');
    scroller.scrollTop = 0; scroller.scrollLeft = 0;
    fireEvent.click(screen.getByRole('button', { name: 'a' }));
    act(() => vi.runAllTimers());
    expect(document.activeElement).toBe(a);
    expect(a.selectionStart).toBe(1); expect(a.selectionEnd).toBe(3);
    expect(a.selectionDirection).toBe('backward'); expect(a.value).toBe('123.4');
    expect(scroller.scrollTop).toBe(137); expect(scroller.scrollLeft).toBe(41);
  });

  it('タブを戻して焦点を復元しても、欄には「人が押した」と見えない（候補を勝手に開かない・大王 2026-11-22）', () => {
    const quiet: boolean[] = [];
    function Probe() {
      const [active, setActive] = useState('a');
      const { rootRef, prepareSwitch } = useOrderTabContext(active, ids);
      return <>
        {ids.map(id => <button key={id} onClick={() => { prepareSwitch(); setActive(id); }}>{id}</button>)}
        <div ref={rootRef}>{ids.map(id => <div key={id} data-order-tab-id={id} hidden={active !== id}>
          <input aria-label={`p-${id}`} onFocus={e => quiet.push(isQuietFocus(e.currentTarget))} />
        </div>)}</div>
      </>;
    }
    render(<Probe />);
    const a = screen.getByLabelText('p-a') as HTMLInputElement;
    a.focus();
    expect(quiet).toEqual([false]); // 人が置いた焦点
    fireEvent.click(screen.getByRole('button', { name: 'b' }));
    act(() => vi.runAllTimers());
    fireEvent.click(screen.getByRole('button', { name: 'a' }));
    act(() => vi.runAllTimers());
    expect(document.activeElement).toBe(a);
    expect(quiet.slice(1)).toEqual([true, true]); // b への復元・a への復元とも静か
  });

  it('下書き復元でタブが丸ごと入れ替わったとき（前のタブがもう無い）は最初の欄へ焦点を置かない', () => {
    // 再読込のたびに車号欄へ焦点が落ち、旧実装では focus が顧客検索を起こして候補が
    // 勝手に開いていた（大王 2026-09-16）。「切り替え」と「入れ替え」は別物
    function Restore() {
      const [ids, setIds] = useState<readonly string[]>(['boot']);
      const [active, setActive] = useState('boot');
      const { rootRef } = useOrderTabContext(active, ids);
      return <>
        <button onClick={() => { setIds(['a', 'b']); setActive('a'); }}>restore</button>
        <div ref={rootRef}>{ids.map(id => <div key={id} data-order-tab-id={id} hidden={active !== id}>
          <input aria-label={`field-${id}`} />
        </div>)}</div>
      </>;
    }
    render(<Restore />);
    fireEvent.click(screen.getByRole('button', { name: 'restore' }));
    act(() => vi.runAllTimers());
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByLabelText('field-a')).toBeTruthy();   // 復元自体はできている（陽性対照）
  });

  it('does not auto-focus an input on mobile order switches', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    render(<Harness />); screen.getByLabelText('field-a').focus();
    fireEvent.click(screen.getByRole('button', { name: 'b' }));
    act(() => vi.runAllTimers());
    expect(document.activeElement).not.toBe(screen.getByLabelText('field-b'));
  });

  it('does not take focus away from an open modal when the active order changes', () => {
    render(<Harness />);
    const modal = document.createElement('div'); modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    fireEvent.click(screen.getByRole('button', { name: 'b' })); act(() => vi.runAllTimers());
    expect(document.activeElement).not.toBe(screen.getByLabelText('field-b'));
    modal.remove();
  });
});
