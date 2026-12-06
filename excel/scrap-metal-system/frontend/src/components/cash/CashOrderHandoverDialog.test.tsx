// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashPrimaryTask, OutstandingCashOrder } from '../../types/cashControl';

const handoverOrderCash = vi.fn();

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    handoverOrderCash: (...args: unknown[]) => handoverOrderCash(...args),
  },
}));

import CashOrderHandoverDialog from './CashOrderHandoverDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';

const task: CashPrimaryTask = {
  type: 'CASH_HANDOVER_OUTSTANDING',
  label: '買取代金を手渡してください',
  explanation: '現物箱Aからお客様へ現金を手渡します。',
  target: {
    kind: 'CASH_ORDER',
    accountCode: 'PURCHASE_DRAWER',
    slipId: 81,
    slipVersion: 4,
  },
  urgency: 'BLOCKING',
  primaryAction: 'HANDOVER_ORDER_CASH',
};

const order: OutstandingCashOrder = {
  slipId: 81,
  slipVersion: 4,
  slipNo: 'P-2026-00081',
  transactionDate: '2026-08-30',
  customerId: 19,
  customerName: '山田商店',
  fullPlate: '千葉 100 あ 12-34',
  paymentMethod: 'CASH',
  status: 'SAVED',
  amount: 3_004_536,
  allowedActions: ['HANDOVER_ORDER_CASH'],
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ operatorId: 99, operatorName: '管理者 青木' });
});

afterEach(cleanup);

describe('CashOrderHandoverDialog', () => {
  it('shows the logged-in operator who will remain in the audit trail', () => {
    render(<CashOrderHandoverDialog task={task} order={order} onClose={vi.fn()} onCompleted={vi.fn()} />);

    expect(screen.getByText('ログイン中：管理者 青木')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
  });
  it('shows the exact server order and records cash only after amount, delivery, and PIN confirmation', async () => {
    handoverOrderCash.mockResolvedValue({ data: { eventId: 701 } });
    const onClose = vi.fn();
    const onCompleted = vi.fn();

    render(
      <CashOrderHandoverDialog
        task={task}
        order={order}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    );

    expect(screen.getByText('P-2026-00081')).toBeTruthy();
    expect(screen.getByText('山田商店')).toBeTruthy();
    expect(screen.getByText('千葉 100 あ 12-34')).toBeTruthy();
    expect(screen.getByText('現金')).toBeTruthy();
    expect(screen.getByText('伝票版 4')).toBeTruthy();
    expect(screen.getByText('¥3,004,536')).toBeTruthy();

    const submit = screen.getByRole('button', { name: '現金交付を記録' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(handoverOrderCash).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('確認金額'), { target: { value: '３００４５３６' } });
    expect(submit.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('現金をお客様に手渡しました'));
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });
    fireEvent.click(submit);

    await waitFor(() => expect(handoverOrderCash).toHaveBeenCalledTimes(1));
    expect(handoverOrderCash.mock.calls[0][0]).toBe(81);
    expect(handoverOrderCash.mock.calls[0][1]).toEqual({
      slipVersion: 4,
      confirmationAmount: 3_004_536,
      handoverState: 'CASH_DELIVERED',
      pin: '1234',
    });
    expect(typeof handoverOrderCash.mock.calls[0][2]).toBe('string');
    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not treat a blank confirmation as zero', async () => {
    const zeroOrder = { ...order, amount: 0 };
    render(
      <CashOrderHandoverDialog
        task={task}
        order={zeroOrder}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('現金をお客様に手渡しました'));
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });

    const submit = screen.getByRole('button', { name: '現金交付を記録' }) as HTMLButtonElement;
    expect((screen.getByLabelText('確認金額') as HTMLInputElement).value).toBe('');
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    await Promise.resolve();
    expect(handoverOrderCash).not.toHaveBeenCalled();
  });

  it('keeps the command blocked when the re-entered amount differs from the displayed amount', () => {
    render(
      <CashOrderHandoverDialog
        task={task}
        order={order}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('確認金額'), { target: { value: '3004535' } });
    fireEvent.click(screen.getByLabelText('現金をお客様に手渡しました'));
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });

    expect(screen.getByRole('alert').textContent).toContain('表示金額と一致しません');
    expect((screen.getByRole('button', { name: '現金交付を記録' }) as HTMLButtonElement).disabled).toBe(true);
    expect(handoverOrderCash).not.toHaveBeenCalled();
  });

  it.each([[1, '1'], [3, '123'], [5, '12345']])(
    'does not record the cash handover with a %i-digit PIN',
    async (_pinLength, invalidPin) => {
      render(
        <CashOrderHandoverDialog
          task={task}
          order={order}
          onClose={vi.fn()}
          onCompleted={vi.fn()}
        />,
      );

      fireEvent.change(screen.getByLabelText('確認金額'), { target: { value: '3004536' } });
      fireEvent.click(screen.getByLabelText('現金をお客様に手渡しました'));
      fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: invalidPin } });
      fireEvent.click(screen.getByRole('button', { name: '現金交付を記録' }));

      await Promise.resolve();
      expect(handoverOrderCash).not.toHaveBeenCalled();
    },
  );

  it('reuses the same idempotency key when the same draft is retried', async () => {
    handoverOrderCash
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { eventId: 701 } });
    render(
      <CashOrderHandoverDialog
        task={task}
        order={order}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('確認金額'), { target: { value: '3004536' } });
    fireEvent.click(screen.getByLabelText('現金をお客様に手渡しました'));
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '現金交付を記録' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText<HTMLInputElement>('担当者PIN').value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('確認金額').value).toBe('3004536');
    expect(screen.getByLabelText<HTMLInputElement>('現金をお客様に手渡しました').checked).toBe(true);
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));

    await waitFor(() => expect(handoverOrderCash).toHaveBeenCalledTimes(2));
    expect(handoverOrderCash.mock.calls[0][2]).toBe(handoverOrderCash.mock.calls[1][2]);
    expect(handoverOrderCash.mock.calls[1][1]).toMatchObject({ pin: '5678' });
  });

  it('cannot discard the idempotency key by closing while the financial command is in flight', async () => {
    handoverOrderCash.mockReturnValue(new Promise(() => undefined));
    const onClose = vi.fn();
    render(
      <CashOrderHandoverDialog
        task={task}
        order={order}
        onClose={onClose}
        onCompleted={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('確認金額'), { target: { value: '3004536' } });
    fireEvent.click(screen.getByLabelText('現金をお客様に手渡しました'));
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '現金交付を記録' }));
    await waitFor(() => expect(handoverOrderCash).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ['action', { ...task, primaryAction: 'START_COUNT' } as CashPrimaryTask, order],
    ['target kind', { ...task, target: { ...task.target, kind: 'ACCOUNT' } } as CashPrimaryTask, order],
    ['slip id', { ...task, target: { ...task.target, slipId: 82 } } as CashPrimaryTask, order],
    ['slip version', { ...task, target: { ...task.target, slipVersion: 5 } } as CashPrimaryTask, order],
    ['allowed action', task, { ...order, allowedActions: [] } as OutstandingCashOrder],
    ['payment method', task, { ...order, paymentMethod: 'TRANSFER' } as OutstandingCashOrder],
    ['amount', task, { ...order, amount: Number.NaN } as OutstandingCashOrder],
  ])('fails closed when the server %s contract does not identify this order', (_case, invalidTask, invalidOrder) => {
    render(
      <CashOrderHandoverDialog
        task={invalidTask}
        order={invalidOrder}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('交付対象を確認できません');
    expect(screen.queryByLabelText('確認金額')).toBeNull();
    expect(screen.queryByLabelText('担当者PIN')).toBeNull();
    expect(handoverOrderCash).not.toHaveBeenCalled();
  });

  it('keeps every interactive target at least 48px by contract classes', () => {
    render(
      <CashOrderHandoverDialog
        task={task}
        order={order}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('確認金額').className).toContain('min-h-12');
    expect(screen.getByLabelText('担当者PIN').className).toContain('min-h-12');
    expect(screen.getByLabelText('現金をお客様に手渡しました').closest('label')?.className).toContain('min-h-12');
    expect(screen.getByRole('button', { name: 'やめる' }).className).toContain('min-h-12');
    expect(screen.getByRole('button', { name: '現金交付を記録' }).className).toContain('min-h-12');
  });
});
