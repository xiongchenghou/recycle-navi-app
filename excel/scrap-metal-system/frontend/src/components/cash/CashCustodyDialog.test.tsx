// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashAccountTask } from '../../types/cashControl';

const getOperators = vi.fn();
const initiateCustody = vi.fn();
const confirmCustody = vi.fn();
const cancelCustody = vi.fn();
const emergencyTakeover = vi.fn();

vi.mock('../../api/statistics', () => ({
  operatorApi: { getAll: () => getOperators() },
}));

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    initiateCustody: (...args: unknown[]) => initiateCustody(...args),
    confirmCustody: (...args: unknown[]) => confirmCustody(...args),
    cancelCustody: (...args: unknown[]) => cancelCustody(...args),
    emergencyTakeover: (...args: unknown[]) => emergencyTakeover(...args),
  },
}));

import CashCustodyDialog from './CashCustodyDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { waitForMenuOption } from '../ui/selectFieldTesting';

const account: CashAccountTask = {
  accountCode: 'PURCHASE_DRAWER',
  readiness: 'READY',
  currentCustodian: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
  pendingCustody: {
    handoverId: 'handover-31',
    outgoing: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
    incoming: { operatorId: 9, loginCode: 'buyer-9', name: '鈴木 次郎' },
    initiatedAt: '2026-08-31T17:40:00+09:00',
  },
  nextTask: 'CUSTODY_PENDING',
  allowedActions: ['CONFIRM_CUSTODY', 'CANCEL_CUSTODY'],
  restrictedBalance: 0,
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  getOperators.mockReset();
  initiateCustody.mockReset();
  confirmCustody.mockReset();
  cancelCustody.mockReset();
  emergencyTakeover.mockReset();
  useAuthStore.setState({ operatorId: 7, operatorName: '田中 一郎' });
  getOperators.mockResolvedValue({ data: [
    { id: 7, name: '田中 一郎' },
    { id: 9, name: '鈴木 次郎' },
    { id: 10, name: '佐藤 花子' },
  ] });
});

function axiosErrorWithStatus(status: number): AxiosError {
  const error = new AxiosError('boom');
  error.response = {
    data: { message: 'explicit rejection' },
    status,
    statusText: 'error',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  };
  return error;
}

afterEach(cleanup);

describe('CashCustodyDialog', () => {
  it('shows the logged-in audit identity and fails closed when it is unknown', async () => {
    const target = { ...account, pendingCustody: undefined };
    const { unmount } = render(
      <CashCustodyDialog action="INITIATE_CUSTODY" account={target} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );
    expect(screen.getByText('ログイン中：田中 一郎')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
    unmount();

    useAuthStore.setState({ operatorId: null, operatorName: null });
    render(<CashCustodyDialog action="INITIATE_CUSTODY" account={target} onClose={vi.fn()} onCompleted={vi.fn()} />);
    await waitForMenuOption('佐藤 花子');
    fireEvent.change(screen.getByLabelText('次の担当者'), { target: { value: '10' } });
    expect(screen.getByText('ログイン中：確認できません')).toBeTruthy();
    expect((screen.getByRole('button', { name: '引継ぎを記録' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('records an incoming person and optional reason without counting or client-supplied time', async () => {
    initiateCustody.mockResolvedValue({ data: { handoverId: 'new-handover' } });
    const onCompleted = vi.fn();
    render(
      <CashCustodyDialog
        action="INITIATE_CUSTODY"
        account={{ ...account, pendingCustody: undefined }}
        onClose={vi.fn()}
        onCompleted={onCompleted}
      />,
    );

    await waitForMenuOption('佐藤 花子');
    fireEvent.change(screen.getByLabelText('次の担当者'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('引継ぎメモ（任意）'), { target: { value: '夜勤へ引継ぎ' } });
    fireEvent.click(screen.getByRole('button', { name: '引継ぎを記録' }));

    await waitFor(() => expect(initiateCustody).toHaveBeenCalledTimes(1));
    expect(initiateCustody.mock.calls[0][0]).toBe('PURCHASE_DRAWER');
    expect(initiateCustody.mock.calls[0][1]).toEqual({ incomingOperatorId: 10, reason: '夜勤へ引継ぎ' });
    expect(initiateCustody.mock.calls[0][1]).not.toHaveProperty('outgoingOperatorId');
    expect(initiateCustody.mock.calls[0][1]).not.toHaveProperty('occurredAt');
    expect(typeof initiateCustody.mock.calls[0][2]).toBe('string');
    expect(screen.queryByText(/金種|点検|¥/)).toBeNull();
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it('confirms the server pending handover with the incoming operator PIN only', async () => {
    useAuthStore.setState({ operatorId: 9, operatorName: '鈴木 次郎' });
    confirmCustody.mockResolvedValue({ data: { handoverId: 'handover-31', state: 'CONFIRMED' } });
    render(
      <CashCustodyDialog
        action="CONFIRM_CUSTODY"
        account={account}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    expect(screen.getByText('渡す担当：田中 一郎')).toBeTruthy();
    expect(screen.getByText('受ける担当：鈴木 次郎')).toBeTruthy();
    const pin = screen.getByLabelText('受取担当者のPIN') as HTMLInputElement;
    const submit = screen.getByRole('button', { name: '受取を確認' }) as HTMLButtonElement;
    expect(pin.maxLength).toBe(4);
    fireEvent.change(pin, { target: { value: '１２a３' } });
    expect(pin.value).toBe('123');
    expect(submit.disabled).toBe(true);
    fireEvent.change(pin, { target: { value: '１２３４５' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(pin, { target: { value: '１２34' } });
    expect(pin.value).toBe('1234');
    expect(submit.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '受取を確認' }));

    await waitFor(() => expect(confirmCustody).toHaveBeenCalledTimes(1));
    expect(confirmCustody.mock.calls[0][0]).toBe('handover-31');
    expect(confirmCustody.mock.calls[0][1]).toEqual({ pin: '1234' });
  });

  it('clears the PIN, keeps the reason, and reuses the same key after a failed takeover', async () => {
    emergencyTakeover
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { handoverId: 'handover-31', state: 'CONFIRMED' } });
    render(
      <CashCustodyDialog
        action="EMERGENCY_CUSTODY_TAKEOVER"
        account={{ ...account, allowedActions: ['EMERGENCY_CUSTODY_TAKEOVER'] }}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    const pin = screen.getByLabelText('管理者PIN') as HTMLInputElement;
    const reason = screen.getByLabelText('緊急引継ぎの理由') as HTMLTextAreaElement;
    fireEvent.change(pin, { target: { value: '1234' } });
    fireEvent.change(reason, { target: { value: '担当者が退勤済み' } });
    fireEvent.click(screen.getByRole('button', { name: '緊急引継ぎを実行' }));
    await screen.findByRole('alert');

    expect(pin.value).toBe('');
    expect(reason.value).toBe('担当者が退勤済み');
    expect((screen.getByRole('button', { name: '同じ内容でもう一度実行' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(pin, { target: { value: '4321' } });
    fireEvent.click(screen.getByRole('button', { name: '同じ内容でもう一度実行' }));

    await waitFor(() => expect(emergencyTakeover).toHaveBeenCalledTimes(2));
    expect(emergencyTakeover.mock.calls[0][1]).toEqual({ pin: '1234', reason: '担当者が退勤済み' });
    expect(emergencyTakeover.mock.calls[1][1]).toEqual({ pin: '4321', reason: '担当者が退勤済み' });
    expect(emergencyTakeover.mock.calls[0][2]).toBe(emergencyTakeover.mock.calls[1][2]);
  });

  it('does not close from Escape, backdrop, or cancel while a custody request is pending', async () => {
    useAuthStore.setState({ operatorId: 9, operatorName: '鈴木 次郎' });
    let resolveRequest!: (value: {
      data: { handoverId: string; state: string };
    }) => void;
    confirmCustody.mockImplementation(() => new Promise((resolve) => {
      resolveRequest = resolve;
    }));
    const onClose = vi.fn();

    render(
      <CashCustodyDialog
        action="CONFIRM_CUSTODY"
        account={account}
        onClose={onClose}
        onCompleted={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('受取担当者のPIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '受取を確認' }));
    await waitFor(() => expect(confirmCustody).toHaveBeenCalledTimes(1));

    const cancel = screen.getByRole('button', { name: 'やめる' }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();

    resolveRequest({ data: { handoverId: 'handover-31', state: 'CONFIRMED' } });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('keeps a completed custody command recorded and prevents resend when refresh fails', async () => {
    useAuthStore.setState({ operatorId: 9, operatorName: '鈴木 次郎' });
    const onClose = vi.fn();
    const onCompleted = vi.fn().mockRejectedValue(new Error('refresh failed'));
    confirmCustody.mockResolvedValue({ data: { handoverId: 'handover-31', state: 'CONFIRMED' } });

    render(
      <CashCustodyDialog
        action="CONFIRM_CUSTODY"
        account={account}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    );
    fireEvent.change(screen.getByLabelText('受取担当者のPIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '受取を確認' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('引継ぎは記録されましたが、画面を更新できませんでした');
    expect(confirmCustody).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /受取を確認|もう一度試す/ })).toBeNull();
    expect(screen.queryByLabelText('受取担当者のPIN')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(confirmCustody).toHaveBeenCalledTimes(1);
  });

  it('cancels only with an explicit reason', async () => {
    cancelCustody.mockResolvedValue({ data: { handoverId: 'handover-31', state: 'CANCELLED' } });
    render(
      <CashCustodyDialog
        action="CANCEL_CUSTODY"
        account={account}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    const submit = screen.getByRole('button', { name: '引継ぎを取り消す' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('取消理由'), { target: { value: '担当者変更' } });
    fireEvent.click(submit);

    await waitFor(() => expect(cancelCustody).toHaveBeenCalledTimes(1));
    expect(cancelCustody.mock.calls[0][1]).toEqual({ reason: '担当者変更' });
  });

  it.each([
    {
      action: 'INITIATE_CUSTODY' as const,
      label: '引継ぎメモ（任意）',
      targetAccount: { ...account, pendingCustody: undefined },
    },
    {
      action: 'CANCEL_CUSTODY' as const,
      label: '取消理由',
      targetAccount: account,
    },
    {
      action: 'EMERGENCY_CUSTODY_TAKEOVER' as const,
      label: '緊急引継ぎの理由',
      targetAccount: { ...account, allowedActions: ['EMERGENCY_CUSTODY_TAKEOVER' as const] },
    },
  ])('$label accepts 2000 characters and truncates character 2001', async ({
    action,
    label,
    targetAccount,
  }) => {
    render(
      <CashCustodyDialog
        action={action}
        account={targetAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    const field = screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement;
    const exactly2000 = 'あ'.repeat(2000);
    expect(field.maxLength).toBe(2000);

    fireEvent.change(field, { target: { value: exactly2000 } });
    expect(field.value).toBe(exactly2000);

    fireEvent.change(field, { target: { value: `${exactly2000}い` } });
    expect(field.value).toBe(exactly2000);
  });

  it('fails closed when no pending handover identifies the target', () => {
    render(
      <CashCustodyDialog
        action="CONFIRM_CUSTODY"
        account={{ ...account, pendingCustody: undefined }}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('引継ぎ対象を確認できません');
    expect(screen.queryByLabelText('受取担当者のPIN')).toBeNull();
  });

  it.each([
    ['INITIATE_CUSTODY', { ...account, pendingCustody: undefined }, 9, '鈴木 次郎', '現在の担当者だけが引継ぎを開始できます'],
    ['CONFIRM_CUSTODY', account, 7, '田中 一郎', '受取担当者だけが受取確認できます'],
    ['CANCEL_CUSTODY', account, 9, '鈴木 次郎', '渡す担当者だけが引継ぎを取り消せます'],
  ] as const)('%s rejects a logged-in operator who is not the required handover person', async (
    action,
    targetAccount,
    operatorId,
    operatorName,
    message,
  ) => {
    useAuthStore.setState({ operatorId, operatorName });
    render(
      <CashCustodyDialog action={action} account={targetAccount} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );
    expect(screen.getByText(message)).toBeTruthy();
    expect((screen.getByRole('button', { name: action === 'INITIATE_CUSTODY'
      ? '引継ぎを記録'
      : action === 'CONFIRM_CUSTODY'
        ? '受取を確認'
        : '引継ぎを取り消す' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('locks an uncertain takeover reason, blocks closing, and retries with only a new PIN and the same key', async () => {
    emergencyTakeover
      .mockRejectedValueOnce(new AxiosError('Network Error'))
      .mockResolvedValueOnce({ data: { handoverId: 'handover-31', state: 'CONFIRMED' } });
    useAuthStore.setState({ operatorId: 42, operatorName: '管理 四郎' });
    const onClose = vi.fn();
    render(
      <CashCustodyDialog
        action="EMERGENCY_CUSTODY_TAKEOVER"
        account={{ ...account, allowedActions: ['EMERGENCY_CUSTODY_TAKEOVER'] }}
        onClose={onClose}
        onCompleted={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('緊急引継ぎの理由'), { target: { value: '担当者が退勤済み' } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '緊急引継ぎを実行' }));

    expect(await screen.findByText(/結果未確認です/)).toBeTruthy();
    expect((screen.getByLabelText('緊急引継ぎの理由') as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByLabelText('管理者PIN')).toHaveProperty('value', '');
    const cancel = screen.getByRole('button', { name: '閉じられません' }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '4321' } });
    fireEvent.click(screen.getByRole('button', { name: '同じ内容でもう一度実行' }));
    await waitFor(() => expect(emergencyTakeover).toHaveBeenCalledTimes(2));
    expect(emergencyTakeover.mock.calls[1][1]).toEqual({ pin: '4321', reason: '担当者が退勤済み' });
    expect(emergencyTakeover.mock.calls[1][2]).toBe(emergencyTakeover.mock.calls[0][2]);
  });

  it('unlocks fields and permits closing after an explicit 4xx rejection', async () => {
    emergencyTakeover.mockRejectedValue(axiosErrorWithStatus(400));
    useAuthStore.setState({ operatorId: 42, operatorName: '管理 四郎' });
    const onClose = vi.fn();
    render(
      <CashCustodyDialog
        action="EMERGENCY_CUSTODY_TAKEOVER"
        account={{ ...account, allowedActions: ['EMERGENCY_CUSTODY_TAKEOVER'] }}
        onClose={onClose}
        onCompleted={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('緊急引継ぎの理由'), { target: { value: '理由A' } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '緊急引継ぎを実行' }));
    await screen.findByText('explicit rejection');
    const reason = screen.getByLabelText('緊急引継ぎの理由') as HTMLTextAreaElement;
    expect(reason.disabled).toBe(false);
    fireEvent.change(reason, { target: { value: '理由B' } });
    expect(reason.value).toBe('理由B');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
