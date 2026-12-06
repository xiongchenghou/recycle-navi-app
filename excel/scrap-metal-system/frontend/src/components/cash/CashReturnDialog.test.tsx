// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';

const getEvent = vi.hoisted(() => vi.fn());
const returnCash = vi.hoisted(() => vi.fn());
const getKey = vi.hoisted(() => vi.fn(() => 'return-key-1'));
const markSucceeded = vi.hoisted(() => vi.fn());
const discardDraft = vi.hoisted(() => vi.fn());

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    getEvent: (...args: unknown[]) => getEvent(...args),
    returnCash: (...args: unknown[]) => returnCash(...args),
  },
}));

vi.mock('../../hooks/useCashCommandKey', () => ({
  useCashCommandKey: () => ({ getKey, markSucceeded, discardDraft }),
}));

import CashReturnDialog from './CashReturnDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';

const context = {
  eventId: 501,
  eventType: 'PETTY_EXPENSE_PAID_OUT',
  businessDate: '2026-08-31',
  occurredAt: '2026-08-31T10:00:00+09:00',
  amount: 1_800,
  sourceType: 'CASH_EXPENSE',
  sourceId: '91',
  actor: { operatorId: 8, loginCode: 'petty-8', name: '佐藤 花子' },
  postings: [],
  denominations: {},
  approvals: [],
  cashReturn: {
    payoutEventId: 501,
    accountCode: 'PETTY_CASH',
    confirmationAmount: 1_800,
    allowedActions: ['RETURN_CASH_PAYOUT'],
  },
};

const onClose = vi.fn();
const onCompleted = vi.fn<() => Promise<void>>();

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  getEvent.mockReset();
  returnCash.mockReset();
  getKey.mockReturnValue('return-key-1');
  getEvent.mockResolvedValue({ data: context });
  returnCash.mockResolvedValue({ data: { eventId: 601 } });
  onCompleted.mockResolvedValue();
  useAuthStore.setState({ operatorId: 8, operatorName: '佐藤 花子' });
});

afterEach(cleanup);

describe('現金返却ダイアログ', () => {
  it('監査に残るログイン担当者を表示し、身份不明なら送信を物理的に禁止する', async () => {
    const { unmount } = render(
      <CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />,
    );
    expect(await screen.findByText('ログイン中：佐藤 花子')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
    unmount();

    useAuthStore.setState({ operatorId: null, operatorName: null });
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);
    await screen.findByLabelText('実際に戻った金額');
    fireEvent.change(screen.getByLabelText('実際に戻った金額'), { target: { value: '1800' } });
    fireEvent.change(screen.getByLabelText('返却理由'), { target: { value: '返品' } });
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });
    expect(screen.getByText('ログイン中：確認できません')).toBeTruthy();
    expect((screen.getByRole('button', { name: '現金返却を記録' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('事件ID与服务器return context双重一致后才显示返还输入', async () => {
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);

    const dialog = screen.getByRole('dialog', { name: '支払済み現金の返却' });
    await waitFor(() => expect(getEvent).toHaveBeenCalledWith(501));
    expect(within(dialog).getByText('小口現金箱')).toBeTruthy();
    expect(within(dialog).getByText('¥1,800')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: '現金返却を記録' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('全额再输入・理由・PINを稳定幂等键で送信する', async () => {
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);
    await screen.findByLabelText('実際に戻った金額');
    fireEvent.change(screen.getByLabelText('実際に戻った金額'), { target: { value: '１８００' } });
    fireEvent.change(screen.getByLabelText('返却理由'), { target: { value: '購入取消のため返却' } });
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '１２３４' } });
    fireEvent.click(screen.getByRole('button', { name: '現金返却を記録' }));

    await waitFor(() => expect(returnCash).toHaveBeenCalledWith(501, {
      confirmationAmount: 1_800,
      reason: '購入取消のため返却',
      pin: '1234',
    }, 'return-key-1'));
    expect(markSucceeded).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([[1, '1'], [3, '123'], [5, '12345']])('PINが%i桁なら現金返却を送信しない', async (
    _pinLength,
    invalidPin,
  ) => {
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);
    await screen.findByLabelText('実際に戻った金額');
    fireEvent.change(screen.getByLabelText('実際に戻った金額'), { target: { value: '1800' } });
    fireEvent.change(screen.getByLabelText('返却理由'), { target: { value: '返品' } });
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: invalidPin } });
    fireEvent.click(screen.getByRole('button', { name: '現金返却を記録' }));

    await Promise.resolve();
    expect(returnCash).not.toHaveBeenCalled();
  });

  it('服务器未授权时只显示阻塞理由且不提交', async () => {
    getEvent.mockResolvedValue({
      data: {
        ...context,
        cashReturn: {
          ...context.cashReturn,
          allowedActions: [],
          blockingReason: '現在の担当者だけが返却を記録できます。',
        },
      },
    });
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);

    expect(await screen.findByText('現在、この現金は返却できません')).toBeTruthy();
    expect(screen.getByText('現在の担当者だけが返却を記録できます。')).toBeTruthy();
    expect(returnCash).not.toHaveBeenCalled();
  });

  it('已返还事件只读显示，不提供再次提交', async () => {
    getEvent.mockResolvedValue({
      data: {
        ...context,
        cashReturn: { ...context.cashReturn, returnEventId: 601, allowedActions: [] },
      },
    });
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);

    expect(await screen.findByText('この現金は返却記録済みです')).toBeTruthy();
    expect(screen.getByText('返却イベント #601')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '現金返却を記録' })).toBeNull();
  });

  it('応答不明なら草稿を固定して閉じられず、PINだけ入れ直して同じ鍵で再送する', async () => {
    returnCash
      .mockRejectedValueOnce(new AxiosError('Network Error'))
      .mockResolvedValueOnce({ data: { eventId: 601 } });
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);
    await screen.findByLabelText('実際に戻った金額');
    fireEvent.change(screen.getByLabelText('実際に戻った金額'), { target: { value: '1800' } });
    fireEvent.change(screen.getByLabelText('返却理由'), { target: { value: '返品' } });
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1111' } });
    fireEvent.click(screen.getByRole('button', { name: '現金返却を記録' }));
    await waitFor(() => expect(returnCash).toHaveBeenCalledTimes(1));

    expect((screen.getByLabelText('担当者PIN') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('実際に戻った金額') as HTMLInputElement).value).toBe('1800');
    expect((screen.getByLabelText('返却理由') as HTMLTextAreaElement).value).toBe('返品');
    expect((screen.getByLabelText('実際に戻った金額') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('返却理由') as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText(/結果未確認です/)).toBeTruthy();
    const lockedClose = screen.getByRole('button', { name: '閉じられません' }) as HTMLButtonElement;
    expect(lockedClose.disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '2222' } });
    fireEvent.click(screen.getByRole('button', { name: '同じ内容でもう一度実行' }));
    await waitFor(() => expect(returnCash).toHaveBeenCalledTimes(2));
    expect(returnCash.mock.calls[1][1]).toEqual({ ...returnCash.mock.calls[0][1], pin: '2222' });
    expect(returnCash.mock.calls[1][2]).toBe(returnCash.mock.calls[0][2]);
  });

  it('4xxで明確に拒否された後は内容を直して閉じられる', async () => {
    const error = new AxiosError('bad request');
    error.response = {
      data: { message: 'explicit rejection' },
      status: 400,
      statusText: 'bad request',
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    };
    returnCash.mockRejectedValue(error);
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);
    await screen.findByLabelText('実際に戻った金額');
    fireEvent.change(screen.getByLabelText('実際に戻った金額'), { target: { value: '1800' } });
    fireEvent.change(screen.getByLabelText('返却理由'), { target: { value: '返品' } });
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '現金返却を記録' }));
    await screen.findByText('explicit rejection');

    const reason = screen.getByLabelText('返却理由') as HTMLTextAreaElement;
    expect(reason.disabled).toBe(false);
    fireEvent.change(reason, { target: { value: '訂正後' } });
    expect(reason.value).toBe('訂正後');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('命令已成功但刷新失败时禁止再送', async () => {
    onCompleted.mockRejectedValue(new Error('refresh failed'));
    render(<CashReturnDialog payoutEventId={501} onClose={onClose} onCompleted={onCompleted} />);
    await screen.findByLabelText('実際に戻った金額');
    fireEvent.change(screen.getByLabelText('実際に戻った金額'), { target: { value: '1800' } });
    fireEvent.change(screen.getByLabelText('返却理由'), { target: { value: '返品' } });
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '現金返却を記録' }));

    expect(await screen.findByText(/現金返却は記録済み/)).toBeTruthy();
    expect((screen.getByLabelText('担当者PIN') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('button', { name: '記録済み' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});
