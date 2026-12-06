// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { CashAccountTask } from '../../types/cashControl';
import CashAccountCard from './CashAccountCard';
import { useLayoutStore } from '../../stores/useLayoutStore';

const purchaseAccount: CashAccountTask = {
  accountCode: 'PURCHASE_DRAWER',
  readiness: 'READY',
  currentCustodian: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
  nextTask: 'START_COUNT',
  allowedActions: ['INITIATE_CUSTODY', 'START_COUNT'],
  availableBalance: 2_188_023,
  restrictedBalance: 0,
  controlledTotal: 2_188_023,
};

afterEach(cleanup);
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

describe('CashAccountCard', () => {
  it('shows the approved physical-box meaning and only server-returned amounts', () => {
    render(<CashAccountCard account={purchaseAccount} amountsRedacted={false} />);

    expect(screen.getByRole('heading', { name: '買取現金箱' })).toBeTruthy();
    expect(screen.getByText('買取支払に使う現物箱A')).toBeTruthy();
    expect(screen.getByText('¥2,188,023')).toBeTruthy();
    expect(screen.getByText('田中 一郎')).toBeTruthy();
  });

  it('does not expose a ledger amount while the server marks totals redacted', () => {
    render(<CashAccountCard account={purchaseAccount} amountsRedacted />);

    expect(screen.getByText('点検受理後に表示')).toBeTruthy();
    expect(screen.queryByText('¥2,188,023')).toBeNull();
  });

  it('keeps server action order, emits the exact action, and uses 48px targets', () => {
    const onAction = vi.fn();
    render(
      <CashAccountCard
        account={purchaseAccount}
        amountsRedacted={false}
        onAction={onAction}
      />,
    );

    const actions = within(screen.getByRole('group', { name: '買取現金箱の操作' }))
      .getAllByRole('button');
    expect(actions.map((button) => button.textContent)).toEqual(['担当を引き継ぐ', '点検を開始']);
    expect(actions.every((button) => button.className.includes('min-h-12'))).toBe(true);

    fireEvent.click(actions[1]);
    expect(onAction).toHaveBeenCalledWith('START_COUNT');
  });

  it('does not invent an action when the server returns none', () => {
    render(
      <CashAccountCard
        account={{ ...purchaseAccount, allowedActions: [] }}
        amountsRedacted={false}
      />,
    );

    expect(screen.queryByRole('group', { name: '買取現金箱の操作' })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
