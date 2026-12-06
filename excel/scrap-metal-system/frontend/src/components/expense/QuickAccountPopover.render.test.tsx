// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import QuickAccountPopover from './QuickAccountPopover';
import { useLayoutStore } from '../../stores/useLayoutStore';

vi.mock('../../api/expenseAccounts', () => ({ expenseAccountApi: { quickCreate: vi.fn() } }));

afterEach(cleanup);

describe('QuickAccountPopover の大分類', () => {
  it('🔴 一覧は面板（z-[9999]）より上に出て、押しても面板は閉じず選んだ分類になる', () => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    render(<QuickAccountPopover accounts={[{ id: 1, code: '1', name: '切手', majorCategory: '通信費' }, { id: 2, code: '2', name: '電車', majorCategory: '旅費交通費' }]} selectedAccountId="" onCreated={() => {}} />);
    fireEvent.click(screen.getByRole('button'));
    const panel = screen.getByRole('dialog');
    const combo = panel.querySelector('[role="combobox"]') as HTMLButtonElement;
    fireEvent.click(combo);
    const list = screen.getByRole('listbox');
    const float = list.parentElement as HTMLElement;
    const z = (el: Element) => Number(/\bz-\[(\d+)\]/.exec(el.className)?.[1]);
    expect(z(float)).toBeGreaterThan(z(panel));
    const others = Array.from(list.querySelectorAll('[role="option"]')).filter(o => o.getAttribute('aria-selected') !== 'true');
    expect(others.length).toBeGreaterThan(0);
    const pick = others[0] as HTMLElement;
    fireEvent.mouseDown(pick);
    fireEvent.click(pick);
    expect(screen.getByRole('dialog')).toBe(panel);
    expect(combo.dataset.value).toBe(pick.dataset.value);
  });
});
