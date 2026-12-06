// @vitest-environment jsdom
import { useRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCustomerNameWidth } from './useCustomerNameWidth';

function Harness({ name }: { name: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const width = useCustomerNameWidth(ref, name);
  return <div data-testid="name-field" style={{ width }}><input ref={ref} value={name} readOnly /></div>;
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '', measureText: (text: string) => ({ width: [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 127 ? 24 : 12), 0) }),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    fontSize: '24px', fontWeight: '600', fontFamily: 'sans-serif',
    paddingLeft: '16px', paddingRight: '32px', letterSpacing: '-0.48px',
  } as CSSStyleDeclaration);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('customer name field sizing', () => {
  it('keeps empty and ordinary names at 400px instead of filling the available row', () => {
    const view = render(<Harness name="" />);
    expect(screen.getByTestId('name-field').style.width).toBe('400px');
    view.rerender(<Harness name="株式会社 青葉金属" />);
    expect(screen.getByTestId('name-field').style.width).toBe('400px');
  });

  it('grows for measured text, caps very long names, and shrinks back without replacing the input', () => {
    const view = render(<Harness name="高橋" />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    input.focus();
    view.rerender(<Harness name={'金属'.repeat(10)} />);
    const width = Number.parseFloat(screen.getByTestId('name-field').style.width);
    expect(width).toBeGreaterThan(400);
    expect(width).toBeLessThan(800);
    expect(screen.getByRole('textbox')).toBe(input);
    expect(document.activeElement).toBe(input);
    view.rerender(<Harness name={'金属'.repeat(50)} />);
    expect(screen.getByTestId('name-field').style.width).toBe('800px');
    view.rerender(<Harness name="森田商店" />);
    expect(screen.getByTestId('name-field').style.width).toBe('400px');
  });

  it('uses rendered glyph widths so Latin letters do not expand like Japanese characters', () => {
    const view = render(<Harness name={'A'.repeat(20)} />);
    expect(screen.getByTestId('name-field').style.width).toBe('400px');
    view.rerender(<Harness name={'金'.repeat(20)} />);
    expect(Number.parseFloat(screen.getByTestId('name-field').style.width)).toBeGreaterThan(400);
  });
});
