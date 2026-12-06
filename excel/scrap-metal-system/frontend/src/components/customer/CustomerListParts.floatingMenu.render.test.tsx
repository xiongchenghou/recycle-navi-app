// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FloatingMenu } from './CustomerListParts';

/** 浮いた小窓は top から画面の下端までに収まる（低い窓で「列」の下の項目が画面外で切れて巻けなかった） */
describe('FloatingMenu の高さ', () => {
  afterEach(() => { cleanup(); Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 }); });

  it.each([
    { innerHeight: 600, bottom: 500, top: 280, maxHeight: 312 },
    { innerHeight: 600, bottom: 100, top: 104, maxHeight: 488 },
    { innerHeight: 300, bottom: 200, top: 8, maxHeight: 284 },
  ])('窓 $innerHeight px・釦の下端 $bottom → top $top・高さ上限 $maxHeight', ({ innerHeight, bottom, top, maxHeight }) => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight });
    const anchor = { right: 900, bottom } as DOMRect;
    render(<FloatingMenu open anchor={anchor} token="t" onClose={() => {}} label="列" testId="menu"><div /></FloatingMenu>);
    const menu = screen.getByTestId('menu');
    expect(menu.style.top).toBe(`${top}px`);
    expect(menu.style.maxHeight).toBe(`${maxHeight}px`);
  });

  it('alignLeft は左端を釦に揃え、右へはみ出すなら画面の中へ戻す', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    const { rerender } = render(<FloatingMenu open alignLeft width={360} anchor={{ left: 300, right: 340, bottom: 100 } as DOMRect} token="t" onClose={() => {}} label="車" testId="menu"><div /></FloatingMenu>);
    expect(screen.getByTestId('menu').style.left).toBe('300px');
    rerender(<FloatingMenu open alignLeft width={360} anchor={{ left: 1100, right: 1140, bottom: 100 } as DOMRect} token="t" onClose={() => {}} label="車" testId="menu"><div /></FloatingMenu>);
    expect(screen.getByTestId('menu').style.left).toBe('912px');
  });
});
