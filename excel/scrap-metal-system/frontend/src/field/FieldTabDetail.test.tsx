// @vitest-environment jsdom
//
// タブの車牌詳細：タブが後から狭くなっても短い候補へ選び直す（全文のまま端で切れない）。
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import FieldTabDetail from './FieldTabDetail';

// jsdom は寸法を持たないので、1 字 10px・タブの空きを boxWidth として測らせる
let boxWidth = 200;
let fire: (() => void) | null = null;
vi.stubGlobal('ResizeObserver', class {
  constructor(cb: () => void) { fire = cb; }
  observe() {}
  disconnect() {}
});
Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
  configurable: true,
  get(this: HTMLElement) { return (this.textContent ?? '').length * 10; },
});
Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
  configurable: true,
  get(this: HTMLElement) { return this.classList.contains('fm-tab') ? boxWidth + 1000 : Math.min(boxWidth, (this.textContent ?? '').length * 10); },
});
afterEach(() => { cleanup(); boxWidth = 200; fire = null; });

describe('FieldTabDetail', () => {
  it('🔴 最初は全文が入ったタブが後から狭くなったら、地名を省いた候補へ選び直す', () => {
    render(<div className="fm-tab"><FieldTabDetail candidates={['姫路 480 さ', '480 さ', '480']} /></div>);
    expect(screen.getByTestId('field-tab-detail').textContent).toBe('姫路 480 さ');
    boxWidth = 60;
    act(() => { fire?.(); });
    expect(screen.getByTestId('field-tab-detail').textContent).toBe('480 さ');
  });
  it('🔴 最後の候補も入らなければ詳細を出さない（字の途中で切らない）・全文は title に残る', () => {
    boxWidth = 20;
    render(<div className="fm-tab"><FieldTabDetail candidates={['姫路 480 さ', '480 さ', '480']} /></div>);
    const el = screen.getByTestId('field-tab-detail');
    expect(el.textContent).toBe('');
    expect(el.title).toBe('姫路 480 さ');
  });
  it('🔴 狭まって短い候補になった後、広がれば全文へ戻る（A 変異 NO-RESET）', () => {
    render(<div className="fm-tab"><FieldTabDetail candidates={['姫路 480 さ', '480 さ', '480']} /></div>);
    boxWidth = 60;
    act(() => { fire?.(); });
    expect(screen.getByTestId('field-tab-detail').textContent).toBe('480 さ');
    boxWidth = 200;
    act(() => { fire?.(); });
    expect(screen.getByTestId('field-tab-detail').textContent).toBe('姫路 480 さ');
  });
});
