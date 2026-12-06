// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccountSwapBar, AccountSwapChip } from './AccountSwapBar';
import type { AccountSwapMemo } from '../../utils/counterAccountSwap';

/** 裁定 96・D 稿 ④。浮く層で、8 秒で畳み、鼠標が乗っている間は畳まない */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => p ? `${k}${JSON.stringify(p)}` : k, lang: 'ja-JP' }) }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

const memo = (over: Partial<AccountSwapMemo> = {}): AccountSwapMemo => ({ sessionId: 's', version: 'v1', direction: 'TO_DOCUMENT', created: true,
  originalId: 10, documentId: 20, originalName: 'A', documentName: 'B', paymentNote: null, ...over });

describe('AccountSwapBar', () => {
  it('🔴 absolute で浮き、新規・既存・戻した後で文が替わり、釦は同じ格で入れ替わる', () => {
    const noop = () => {};
    const { rerender } = render(<AccountSwapBar memo={memo()} busy={false} onSwap={noop} onClose={noop} />);
    expect(screen.getByTestId('account-swap-bar').className).toContain('absolute');
    expect(screen.getByTestId('account-swap-text').textContent).toBe('accountSwap.newCustomer{"b":"B"}');
    expect(screen.getByTestId('account-swap-action').textContent).toBe('accountSwap.back{"a":"A"}');
    rerender(<AccountSwapBar memo={memo({ created: false })} busy={false} onSwap={noop} onClose={noop} />);
    expect(screen.getByTestId('account-swap-text').textContent).toBe('accountSwap.changed{"b":"B"}');
    rerender(<AccountSwapBar memo={memo({ direction: 'RETURNED', version: 'v2' })} busy={false} onSwap={noop} onClose={noop} />);
    expect(screen.getByTestId('account-swap-text').textContent).toBe('accountSwap.returned{"a":"A","b":"B"}');
    expect(screen.getByTestId('account-swap-action').textContent).toBe('accountSwap.toDocument{"b":"B"}');
  });
  it('付款を変えたときだけ一言出す', () => {
    const noop = () => {};
    const { rerender } = render(<AccountSwapBar memo={memo()} busy={false} onSwap={noop} onClose={noop} />);
    expect(screen.queryByTestId('account-swap-pay')).toBeNull();
    rerender(<AccountSwapBar memo={memo({ paymentNote: 'TO_CASH' })} busy={false} onSwap={noop} onClose={noop} />);
    expect(screen.getByTestId('account-swap-pay').textContent).toBe('accountSwap.payToCash');
    rerender(<AccountSwapBar memo={memo({ paymentNote: 'BACK_TO_MONTHLY' })} busy={false} onSwap={noop} onClose={noop} />);
    expect(screen.getByTestId('account-swap-pay').textContent).toBe('accountSwap.payBack');
  });
  it('🔴 8 秒で畳む・鼠標が乗っている間は畳まない・× はすぐ閉じる・釦は onSwap', () => {
    vi.useFakeTimers();
    const close = vi.fn(), swap = vi.fn();
    render(<AccountSwapBar memo={memo()} busy={false} onSwap={swap} onClose={close} />);
    fireEvent.mouseEnter(screen.getByTestId('account-swap-bar'));
    act(() => { vi.advanceTimersByTime(20000); });
    expect(close).not.toHaveBeenCalled();
    fireEvent.mouseLeave(screen.getByTestId('account-swap-bar'));
    act(() => { vi.advanceTimersByTime(7999); });
    expect(close).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(close).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('account-swap-close'));
    expect(close).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('account-swap-action'));
    expect(swap).toHaveBeenCalledTimes(1);
  });
});

describe('AccountSwapChip', () => {
  it('字で条を開き・青い部分で名義を替える', () => {
    const open = vi.fn(), swap = vi.fn();
    render(<AccountSwapChip memo={memo()} busy={false} onOpen={open} onSwap={swap} />);
    fireEvent.click(screen.getByTestId('account-swap-chip-open'));
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('account-swap-chip-action'));
    expect(swap).toHaveBeenCalledTimes(1);
  });
  it('🔴 保存・印刷の後は説明だけ残り、押せる物が無い', () => {
    render(<AccountSwapChip memo={memo({ created: false })} busy={false} />);
    expect(screen.getByTestId('account-swap-chip').textContent).toBe('accountSwap.chipChanged');
    expect(screen.getByTestId('account-swap-chip').querySelector('button')).toBeNull();
  });
});
