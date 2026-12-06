// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import ReservedSlot from './ReservedSlot';

afterEach(() => cleanup());

const space = (root: HTMLElement) => root.querySelector('[data-reserved-slot-space]') as HTMLElement;

describe('ReservedSlot: 中身の有無で外寸を変えない（最高指示 111）', () => {
  it('空でも同じ高さの空きを持ち、読み上げからは外す', () => {
    const { container, rerender } = render(<ReservedSlot heightClass="h-12">{false}</ReservedSlot>);
    const slot = container.firstElementChild as HTMLElement;
    expect(space(slot).className.split(/\s+/)).toContain('h-12');
    expect(slot.getAttribute('aria-hidden')).toBe('true');

    rerender(<ReservedSlot heightClass="h-12"><p role="alert">送信できませんでした</p></ReservedSlot>);
    const filled = container.firstElementChild as HTMLElement;
    expect(filled).toBe(slot);
    expect(space(filled).className.split(/\s+/)).toContain('h-12');
    expect(filled.getAttribute('aria-hidden')).toBeNull();
  });

  it('複数の条件がすべて偽（false の配列）なら空として扱う', () => {
    const { container } = render(<ReservedSlot heightClass="h-12">{false}{null}{undefined}</ReservedSlot>);
    expect((container.firstElementChild as HTMLElement).getAttribute('aria-hidden')).toBe('true');
  });

  it('長い文は切らず・枠の中でスクロールさせない（空きと中身を同じ格子区画に重ね、高い方に合わせる）', () => {
    const { container } = render(<ReservedSlot heightClass="h-10" className="mb-3" innerClassName="flex flex-col gap-1">x</ReservedSlot>);
    const slot = container.firstElementChild as HTMLElement;
    const cls = slot.className.split(/\s+/);
    expect(cls).toContain('grid');
    expect(cls).toContain('mb-3');
    expect(cls.some((c) => c.startsWith('overflow-') || /^h-/.test(c))).toBe(false);
    const content = slot.lastElementChild as HTMLElement;
    expect(content.className.split(/\s+/)).toEqual(expect.arrayContaining(['col-start-1', 'row-start-1', 'flex', 'flex-col']));
    expect(space(slot).className.split(/\s+/)).toEqual(expect.arrayContaining(['col-start-1', 'row-start-1', 'h-10']));
  });
});
