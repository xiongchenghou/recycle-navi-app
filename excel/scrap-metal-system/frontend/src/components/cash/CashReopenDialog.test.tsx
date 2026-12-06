// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashAccountTask } from '../../types/cashControl';

const reopen = vi.hoisted(() => vi.fn());

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    reopen: (...args: unknown[]) => reopen(...args),
  },
}));

import CashReopenDialog from './CashReopenDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';

const closedAccount: CashAccountTask = {
  accountCode: 'PURCHASE_DRAWER',
  readiness: 'CLOSED',
  nextTask: 'CLOSED',
  allowedActions: ['REOPEN_CLOSE'],
  restrictedBalance: 0,
  activeClose: {
    closeVersionId: 71,
    revision: 3,
    state: 'CLOSED_OK',
    closedAt: '2026-08-30T18:45:00+09:00',
  },
};

function renderDialog(
  account: CashAccountTask = closedAccount,
  onClose = vi.fn(),
  onCompleted = vi.fn().mockResolvedValue(undefined),
) {
  render(
    <CashReopenDialog
      account={account}
      onClose={onClose}
      onCompleted={onCompleted}
    />,
  );
  return { onClose, onCompleted };
}

function fillApproval(reason = '現物をもう一度確認するため', pin = '1234') {
  fireEvent.change(screen.getByLabelText('再開する理由'), { target: { value: reason } });
  fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: pin } });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ operatorId: 99, operatorName: '管理者 青木' });
});

afterEach(cleanup);

describe('CashReopenDialog', () => {
  it('shows the logged-in operator who will remain in the audit trail', () => {
    renderDialog();

    expect(screen.getByText('ログイン中：管理者 青木')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
  });
  it.each([
    ['server permission is absent', { ...closedAccount, allowedActions: [] }],
    ['the account is not closed', { ...closedAccount, nextTask: 'READY' }],
    ['the active close is absent', { ...closedAccount, activeClose: undefined }],
    ['the close id is zero', {
      ...closedAccount,
      activeClose: { ...closedAccount.activeClose!, closeVersionId: 0 },
    }],
    ['the close id is fractional', {
      ...closedAccount,
      activeClose: { ...closedAccount.activeClose!, closeVersionId: 71.5 },
    }],
  ] as const)('fails closed when %s', (_case, account) => {
    renderDialog(account as CashAccountTask);

    expect(screen.getByRole('alert').textContent).toContain('再開対象を確認できません');
    expect(screen.queryByLabelText('再開する理由')).toBeNull();
    expect(screen.queryByLabelText('管理者PIN')).toBeNull();
    expect(reopen).not.toHaveBeenCalled();
  });

  it('shows the exact account and close version, explains the impact, and uses mobile-full 48px controls', () => {
    renderDialog();

    const dialog = screen.getByRole('dialog', { name: '締め済み期間を再開' });
    expect(dialog.className).toContain('h-full');
    expect(dialog.className).toContain('rounded-none');
    expect(screen.getByText('買取現金箱（現物箱A）')).toBeTruthy();
    expect(screen.getByText('確定版 #71')).toBeTruthy();
    expect(screen.getByText(/既存の確定記録は削除・上書きされません/)).toBeTruthy();
    expect(screen.getByText(/再点検と再締め/)).toBeTruthy();

    const submit = screen.getByRole('button', { name: 'この締めを再開' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    for (const control of [
      screen.getByLabelText('再開する理由'),
      screen.getByLabelText('管理者PIN'),
      screen.getByRole('button', { name: 'やめる' }),
      submit,
    ]) {
      expect(control.className).toContain('min-h-12');
    }

    fillApproval();
    expect(submit.disabled).toBe(false);
  });

  it.each([[1, '1'], [3, '123'], [5, '12345']])(
    'does not reopen a close with a %i-digit PIN',
    async (_pinLength, invalidPin) => {
      renderDialog();
      fillApproval('現物を再確認するため', invalidPin);

      fireEvent.click(screen.getByRole('button', { name: 'この締めを再開' }));

      await Promise.resolve();
      expect(reopen).not.toHaveBeenCalled();
    },
  );

  it.each([
    [2_000, true],
    [2_001, false],
  ])('accepts a reason length of %i only when it is within the 2000-character contract', async (
    reasonLength,
    accepted,
  ) => {
    reopen.mockResolvedValue({ data: { closeVersionId: 71 } });
    renderDialog();
    const reasonInput = screen.getByLabelText('再開する理由') as HTMLTextAreaElement;
    expect(reasonInput.maxLength).toBe(2_000);
    fillApproval('理'.repeat(reasonLength), '1234');

    fireEvent.click(screen.getByRole('button', { name: 'この締めを再開' }));

    if (accepted) {
      await waitFor(() => expect(reopen).toHaveBeenCalledTimes(1));
    } else {
      await Promise.resolve();
      expect(reopen).not.toHaveBeenCalled();
    }
  });

  it('sends the server close id with trimmed reason, normalized PIN, and one idempotency key', async () => {
    reopen.mockResolvedValue({
      data: {
        closeVersionId: 71,
        accountCode: 'PURCHASE_DRAWER',
        nextTask: 'REOPENED',
        allowedActions: [],
      },
    });
    const { onClose, onCompleted } = renderDialog();
    fillApproval('  現物を再確認するため  ', '１２34');

    fireEvent.click(screen.getByRole('button', { name: 'この締めを再開' }));

    await waitFor(() => expect(reopen).toHaveBeenCalledTimes(1));
    expect(reopen.mock.calls[0][0]).toBe(71);
    expect(reopen.mock.calls[0][1]).toEqual({
      reason: '現物を再確認するため',
      pin: '1234',
    });
    expect(typeof reopen.mock.calls[0][2]).toBe('string');
    expect(reopen.mock.calls[0][2]).not.toBe('');
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clears only PIN after request failure and reuses the same idempotency key', async () => {
    reopen
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        data: {
          closeVersionId: 71,
          accountCode: 'PURCHASE_DRAWER',
          nextTask: 'REOPENED',
          allowedActions: [],
        },
      });
    renderDialog();
    fillApproval('現物を再確認するため', '1234');
    fireEvent.click(screen.getByRole('button', { name: 'この締めを再開' }));

    await screen.findByRole('alert');
    expect(screen.getByLabelText<HTMLInputElement>('再開する理由').value).toBe('現物を再確認するため');
    expect(screen.getByLabelText<HTMLInputElement>('管理者PIN').value).toBe('');

    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));

    await waitFor(() => expect(reopen).toHaveBeenCalledTimes(2));
    expect(reopen.mock.calls[0][2]).toBe(reopen.mock.calls[1][2]);
    expect(reopen.mock.calls[1][1]).toEqual({
      reason: '現物を再確認するため',
      pin: '5678',
    });
  });

  it('does not close through Escape, backdrop, or cancel while the command is running', async () => {
    let resolveReopen!: (value: unknown) => void;
    reopen.mockImplementation(() => new Promise((resolve) => { resolveReopen = resolve; }));
    const { onClose } = renderDialog();
    fillApproval();
    fireEvent.click(screen.getByRole('button', { name: 'この締めを再開' }));
    await waitFor(() => expect(reopen).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('presentation'));
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(onClose).not.toHaveBeenCalled();

    resolveReopen({
      data: {
        closeVersionId: 71,
        accountCode: 'PURCHASE_DRAWER',
        nextTask: 'REOPENED',
        allowedActions: [],
      },
    });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('shows recorded state and prevents resubmission when refresh fails after a successful reopen', async () => {
    reopen.mockResolvedValue({
      data: {
        closeVersionId: 71,
        accountCode: 'PURCHASE_DRAWER',
        nextTask: 'REOPENED',
        allowedActions: [],
      },
    });
    const onCompleted = vi.fn().mockRejectedValue(new Error('refresh failed'));
    const onClose = vi.fn();
    renderDialog(closedAccount, onClose, onCompleted);
    fillApproval('現物を再確認するため', '1234');
    fireEvent.click(screen.getByRole('button', { name: 'この締めを再開' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('再開は記録済みですが、画面を更新できませんでした');
    expect(screen.getByLabelText<HTMLInputElement>('再開する理由').value).toBe('現物を再確認するため');
    expect(screen.getByLabelText<HTMLInputElement>('管理者PIN').value).toBe('');
    const recorded = screen.getByRole('button', { name: '記録済み' }) as HTMLButtonElement;
    expect(recorded.disabled).toBe(true);
    fireEvent.click(recorded);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
