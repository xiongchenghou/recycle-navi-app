// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import SameNameConfirmDialog from './SameNameConfirmDialog';
import type { Customer } from '../../types';

const c = (id: number, over: Partial<Customer> = {}) => ({ id, name: '見本金属', plateNo: '5678', isSalesPartner: true, ...over }) as Customer;

function open(candidates: Customer[]) {
  const onUse = vi.fn(); const onCreateNew = vi.fn(); const onBack = vi.fn();
  render(<SameNameConfirmDialog enteredName="見本金属" plateNo="1234" candidates={candidates} onUse={onUse} onCreateNew={onCreateNew} onBack={onBack} />);
  return { onUse, onCreateNew, onBack };
}

describe('SameNameConfirmDialog', () => {
  afterEach(cleanup);

  it('行のどこを押してもその客を選ぶ', () => {
    const { onUse, onCreateNew } = open([c(1), c(2)]);
    fireEvent.click(screen.getAllByTestId('same-name-candidate')[1]);
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
    expect(onCreateNew).not.toHaveBeenCalled();
  });

  it('「新しいお客様」は 1 押しで決まる（二次確認なし）', () => {
    const { onCreateNew, onUse } = open([c(1)]);
    fireEvent.click(screen.getByTestId('same-name-create-new'));
    expect(onCreateNew).toHaveBeenCalledTimes(1);
    expect(onUse).not.toHaveBeenCalled();
  });

  it('Esc・戻るは戻るだけ', () => {
    const { onBack, onUse, onCreateNew } = open([c(1)]);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.click(screen.getByTestId('same-name-back'));
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(onUse).not.toHaveBeenCalled();
    expect(onCreateNew).not.toHaveBeenCalled();
  });

  it('開いた時に候補へ焦点を置かない（保存の連打の Enter で選ばない）', () => {
    open([c(1)]);
    expect(document.activeElement).not.toBe(screen.getByTestId('same-name-candidate'));
    expect(document.activeElement).not.toBe(screen.getByTestId('same-name-create-new'));
  });

  it('売り先・法人の札と今回の入力を見せる', () => {
    open([c(1, { dataStatus: { idImageCount: 0, name: 'CORPORATE', address: false, phone: false } })]);
    const row = within(screen.getByTestId('same-name-candidate'));
    expect(row.getByTestId('same-name-tag-sellTarget')).toBeTruthy();
    expect(row.getByTestId('same-name-tag-corporate')).toBeTruthy();
    expect(screen.getByTestId('same-name-entered').textContent).toContain('1234');
  });
});
