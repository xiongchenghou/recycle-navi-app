// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SlotPrizeNotice } from './SlotPrizeNotice';

afterEach(() => cleanup());

describe('SlotPrizeNotice（PC 右上・スロットの当たりだけ）', () => {
  it('普通は金枠なし・コーラは金枠・外れは出さない', () => {
    render(<SlotPrizeNotice onHanded={() => {}} items={[
      { id: 1, name: '山田', result: 'NORMAL' },
      { id: 2, name: '佐藤', result: 'COLA' },
      { id: 3, name: '鈴木', result: 'NONE' },
    ]} />);
    const rows = screen.getAllByTestId('slot-prize-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-gold')).toBeNull();
    expect(rows[0].textContent).toContain('山田');
    expect(rows[1].getAttribute('data-gold')).toBe('yes');
    expect(rows[1].textContent).toContain('佐藤');
  });

  it('名前も車番も無い客は「様」を付けない（「様 当たり：コーラ」にしない）', () => {
    render(<SlotPrizeNotice onHanded={() => {}} items={[
      { id: 1, name: '', result: 'NORMAL' },
      { id: 2, name: '  ', result: 'COLA' },
    ]} />);
    const rows = screen.getAllByTestId('slot-prize-row');
    expect(rows[0].textContent).not.toContain('様');
    expect(rows[1].textContent).not.toContain('様');
    expect(rows[1].getAttribute('data-gold')).toBe('yes');
  });

  it('当たりが無ければ何も描かない', () => {
    const { container } = render(<SlotPrizeNotice onHanded={() => {}} items={[{ id: 3, name: '鈴木', result: 'NONE' }]} />);
    expect(container.innerHTML).toBe('');
  });

  it('「渡した」はその行の id を返す', () => {
    const onHanded = vi.fn();
    render(<SlotPrizeNotice onHanded={onHanded} items={[{ id: 'a', name: '山田', result: 'NORMAL' }, { id: 'b', name: '佐藤', result: 'COLA' }]} />);
    fireEvent.click(screen.getAllByRole('button')[1]);
    expect(onHanded).toHaveBeenCalledWith('b');
  });
});
