// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import LoadNoticeSlot from './LoadNoticeSlot';

afterEach(() => cleanup());

const state = (root: HTMLElement) => root.querySelector('[data-load-notice]')?.getAttribute('data-load-notice') ?? null;

describe('LoadNoticeSlot: 確認中→警告／問題なし を同じ枠で置き換える（最高指示 111・留位置）', () => {
  it('読み込み中は「確認中…」、返って警告が無ければ緑の「問題なし」、有れば警告だけ —— 枠は同じ要素のまま', () => {
    const { container, rerender } = render(<LoadNoticeSlot loading>{false}</LoadNoticeSlot>);
    const slot = container.firstElementChild as HTMLElement;
    expect(slot.hasAttribute('data-reserved-slot')).toBe(true);
    expect(state(slot)).toBe('checking');

    rerender(<LoadNoticeSlot loading={false}>{false}</LoadNoticeSlot>);
    expect(container.firstElementChild).toBe(slot);
    expect(state(slot)).toBe('ok');

    rerender(<LoadNoticeSlot loading={false}><div role="alert">未記入が 2 件あります</div></LoadNoticeSlot>);
    expect(container.firstElementChild).toBe(slot);
    expect(state(slot)).toBeNull();
    expect(slot.textContent).toContain('未記入が 2 件あります');
  });

  it('読み込み中は警告の条件が真でも出さない（返る前の値で瞬かせない）', () => {
    const { container } = render(<LoadNoticeSlot loading><div role="alert">古い警告</div></LoadNoticeSlot>);
    expect(container.textContent).not.toContain('古い警告');
    expect(state(container)).toBe('checking');
  });

  it('枠の最小の高さを持つ（既定 h-10）', () => {
    const { container } = render(<LoadNoticeSlot loading={false} heightClass="h-12">{null}</LoadNoticeSlot>);
    expect(container.querySelector('[data-reserved-slot-space]')!.className.split(/\s+/)).toContain('h-12');
  });
});
