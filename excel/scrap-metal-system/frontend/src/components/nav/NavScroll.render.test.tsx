// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import NavScroll from './NavScroll';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function sizes(client: number, scroll: number) {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(client);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scroll);
}
const box = (c: HTMLElement) => c.querySelector('.nav-scrollbox') as HTMLElement;
const view = (c: HTMLElement) => c.querySelector('.nav-scrollbox__view') as HTMLElement;

describe('NavScroll（続きがある側の端に影）', () => {
  it('🔴 溢れていれば下に出て、末尾まで巻くと上に替わる', () => {
    sizes(500, 900);
    const { container } = render(<NavScroll><p>中身</p></NavScroll>);
    expect(box(container).hasAttribute('data-more-down')).toBe(true);
    expect(box(container).hasAttribute('data-more-up')).toBe(false);
    view(container).scrollTop = 400;
    fireEvent.scroll(view(container));
    expect(box(container).hasAttribute('data-more-down')).toBe(false);
    expect(box(container).hasAttribute('data-more-up')).toBe(true);
  });

  it('溢れていなければ出ない。組を開いて溢れたら、その再描画で出る', () => {
    sizes(500, 500);
    const { container, rerender } = render(<NavScroll><p>短い</p></NavScroll>);
    expect(box(container).hasAttribute('data-more-down')).toBe(false);
    vi.restoreAllMocks();
    sizes(500, 900);
    rerender(<NavScroll><p>長い</p></NavScroll>);
    expect(box(container).hasAttribute('data-more-down')).toBe(true);
  });
});
