// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useLayoutStore } from '../../stores/useLayoutStore';

function IdentityProbe() {
  const identity = useCashCommandOperatorIdentity();
  return (
    <>
      <CashCommandOperatorNotice
        operatorName={identity.operatorName}
        hasKnownOperator={identity.hasKnownOperator}
      />
      <output data-testid="known">{String(identity.hasKnownOperator)}</output>
      <output data-testid="id">{String(identity.operatorId)}</output>
    </>
  );
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorId: 41, operatorName: '  管理 太郎  ' });
});

afterEach(cleanup);

describe('CashCommandOperatorNotice', () => {
  it('shows the authenticated operator who will be written to the audit trail', () => {
    render(<IdentityProbe />);

    expect(screen.getByText('ログイン中：管理 太郎')).toBeTruthy();
    expect(screen.getByText('この人が監査記録に残ります。違う場合は閉じてログインし直してください。')).toBeTruthy();
    expect(screen.getByTestId('known').textContent).toBe('true');
    expect(screen.getByTestId('id').textContent).toBe('41');
  });

  it.each([
    [null, '管理 太郎'],
    [0, '管理 太郎'],
    [-1, '管理 太郎'],
    [41, '   '],
    [41, null],
  ])('fails closed when operator identity is incomplete (%s, %s)', (operatorId, operatorName) => {
    useAuthStore.setState({ operatorId, operatorName });

    render(<IdentityProbe />);

    expect(screen.getByText('ログイン中：確認できません')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('ログインし直してください');
    expect(screen.getByTestId('known').textContent).toBe('false');
  });
});
