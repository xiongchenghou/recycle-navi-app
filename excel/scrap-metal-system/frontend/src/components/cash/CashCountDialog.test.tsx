// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashPrimaryTask } from '../../types/cashControl';

const startCount = vi.fn();
const submitCountAttempt = vi.fn();

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    startCount: (...args: unknown[]) => startCount(...args),
    submitCountAttempt: (...args: unknown[]) => submitCountAttempt(...args),
  },
}));

import CashCountDialog from './CashCountDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';

const startTask: CashPrimaryTask = {
  type: 'START_COUNT',
  label: '現物箱Aを点検してください',
  explanation: '空欄から数えます。',
  target: { kind: 'ACCOUNT', accountCode: 'PURCHASE_DRAWER' },
  urgency: 'ACTION_REQUIRED',
  primaryAction: 'START_COUNT',
};

const submitTask: CashPrimaryTask = {
  ...startTask,
  type: 'SUBMIT_COUNT',
  target: {
    kind: 'COUNT_SESSION',
    accountCode: 'PURCHASE_DRAWER',
    countSessionId: 'session-1',
  },
  primaryAction: 'SUBMIT_COUNT',
};

function fillAll(value = '0') {
  screen.getAllByRole('textbox').forEach((input) => {
    fireEvent.change(input, { target: { value } });
  });
}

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

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  startCount.mockReset();
  submitCountAttempt.mockReset();
  useAuthStore.setState({ operatorId: 7, operatorName: '田中 一郎' });
});

afterEach(cleanup);

describe('CashCountDialog', () => {
  it('shows the logged-in counter and physically disables the start command when identity is unknown', () => {
    const { unmount } = render(
      <CashCountDialog task={startTask} onClose={vi.fn()} onStarted={vi.fn()} onCompleted={vi.fn()} />,
    );
    expect(screen.getByText('ログイン中：田中 一郎')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
    unmount();

    useAuthStore.setState({ operatorId: null, operatorName: null });
    render(<CashCountDialog task={startTask} onClose={vi.fn()} onStarted={vi.fn()} onCompleted={vi.fn()} />);
    expect(screen.getByText('ログイン中：確認できません')).toBeTruthy();
    expect((screen.getByRole('button', { name: '空の状態から点検を始める' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('requires an explicit start confirmation before creating a session, then opens a blank form', async () => {
    startCount.mockResolvedValue({
      data: {
        sessionId: 'session-new',
        attemptCount: 0,
        nextTask: 'SUBMIT_COUNT',
        allowedActions: ['SUBMIT_COUNT'],
      },
    });

    render(
      <CashCountDialog
        task={startTask}
        onClose={vi.fn()}
        onStarted={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    expect(startCount).not.toHaveBeenCalled();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '空の状態から点検を始める' }));

    await waitFor(() => expect(startCount).toHaveBeenCalledTimes(1));
    expect(startCount.mock.calls[0][0]).toBe('PURCHASE_DRAWER');
    expect(startCount.mock.calls[0][1]).toEqual({ countState: 'COUNT_STARTED' });
    expect(typeof startCount.mock.calls[0][2]).toBe('string');
    await waitFor(() => expect(screen.getAllByRole('textbox')).toHaveLength(9));
    expect((screen.getByLabelText('1万円札の枚数') as HTMLInputElement).value).toBe('');
  });

  it('reuses the same idempotency key when start retry follows a network failure', async () => {
    startCount
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        data: {
          sessionId: 'session-new',
          attemptCount: 0,
          nextTask: 'SUBMIT_COUNT',
          allowedActions: ['SUBMIT_COUNT'],
        },
      });

    render(
      <CashCountDialog
        task={startTask}
        onClose={vi.fn()}
        onStarted={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '空の状態から点検を始める' }));
    await screen.findByText(/結果未確認です/);
    fireEvent.click(screen.getByRole('button', { name: '同じ内容でもう一度実行' }));
    await waitFor(() => expect(startCount).toHaveBeenCalledTimes(2));
    expect(startCount.mock.calls[0][2]).toBe(startCount.mock.calls[1][2]);
  });

  it('cannot close after an uncertain start outcome but can close after an explicit 4xx rejection', async () => {
    const onClose = vi.fn();
    startCount.mockRejectedValueOnce(new AxiosError('Network Error'));
    const { unmount } = render(
      <CashCountDialog task={startTask} onClose={onClose} onStarted={vi.fn()} onCompleted={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '空の状態から点検を始める' }));
    await screen.findByText(/結果未確認です/);
    const lockedCancel = screen.getByRole('button', { name: '閉じられません' }) as HTMLButtonElement;
    expect(lockedCancel.disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
    unmount();

    startCount.mockRejectedValueOnce(axiosErrorWithStatus(400));
    render(<CashCountDialog task={startTask} onClose={onClose} onStarted={vi.fn()} onCompleted={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '空の状態から点検を始める' }));
    await screen.findByText('explicit rejection');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('submits a session target and resets to a blank form for a server-requested recount', async () => {
    submitCountAttempt.mockResolvedValue({
      data: {
        sessionId: 'session-1',
        attemptNoAccepted: 1,
        nextTask: 'RECOUNT_SECOND',
        allowedActions: ['SUBMIT_COUNT'],
      },
    });

    render(
      <CashCountDialog
        task={submitTask}
        onClose={vi.fn()}
        onStarted={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );
    fillAll('0');
    fireEvent.click(screen.getByRole('button', { name: '点検結果を送信' }));

    await waitFor(() => expect(submitCountAttempt).toHaveBeenCalledTimes(1));
    expect(submitCountAttempt.mock.calls[0][0]).toBe('session-1');
    expect(submitCountAttempt.mock.calls[0][1]).toEqual({
      countState: 'COUNT_CONFIRMED',
      denominations: {
        yen10000: 0,
        yen5000: 0,
        yen1000: 0,
        yen500: 0,
        yen100: 0,
        yen50: 0,
        yen10: 0,
        yen5: 0,
        yen1: 0,
      },
    });
    await screen.findByText('もう一度、空欄から点検してください');
    expect((screen.getByLabelText('1万円札の枚数') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(/期待|差額|前回|¥/)).toBeNull();
  });

  it('closes and refreshes after a terminal server response', async () => {
    const onClose = vi.fn();
    const onCompleted = vi.fn();
    submitCountAttempt.mockResolvedValue({
      data: {
        sessionId: 'session-1',
        closeVersionId: 71,
        nextTask: 'CLOSED',
        allowedActions: [],
      },
    });

    render(
      <CashCountDialog
        task={submitTask}
        onClose={onClose}
        onStarted={vi.fn()}
        onCompleted={onCompleted}
      />,
    );
    fillAll('0');
    fireEvent.click(screen.getByRole('button', { name: '点検結果を送信' }));

    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close from Escape, backdrop, or cancel while a count request is pending', async () => {
    let resolveRequest!: (value: {
      data: {
        sessionId: string;
        attemptNoAccepted: number;
        nextTask: string;
        allowedActions: string[];
      };
    }) => void;
    submitCountAttempt.mockImplementation(() => new Promise((resolve) => {
      resolveRequest = resolve;
    }));
    const onClose = vi.fn();

    render(
      <CashCountDialog
        task={submitTask}
        onClose={onClose}
        onStarted={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );
    fillAll('0');
    fireEvent.click(screen.getByRole('button', { name: '点検結果を送信' }));
    await waitFor(() => expect(submitCountAttempt).toHaveBeenCalledTimes(1));

    const cancel = screen.getByRole('button', { name: 'やめる' }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();

    resolveRequest({
      data: {
        sessionId: 'session-1',
        attemptNoAccepted: 1,
        nextTask: 'RECOUNT_SECOND',
        allowedActions: ['SUBMIT_COUNT'],
      },
    });
    await screen.findByText('もう一度、空欄から点検してください');
  });

  it('locks all nine denominations after an uncertain submit and retries the identical vector with the same key', async () => {
    submitCountAttempt
      .mockRejectedValueOnce(new AxiosError('Network Error'))
      .mockResolvedValueOnce({
        data: {
          sessionId: 'session-1',
          attemptNoAccepted: 1,
          nextTask: 'RECOUNT_SECOND',
          allowedActions: ['SUBMIT_COUNT'],
        },
      });
    const onClose = vi.fn();
    render(
      <CashCountDialog task={submitTask} onClose={onClose} onStarted={vi.fn()} onCompleted={vi.fn()} />,
    );
    fillAll('2');
    fireEvent.click(screen.getByRole('button', { name: '点検結果を送信' }));

    await screen.findByText(/結果未確認です/);
    expect(screen.getAllByRole('textbox').every((field) => (field as HTMLInputElement).disabled)).toBe(true);
    expect((screen.getByRole('button', { name: 'やめる' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '同じ点検結果でもう一度実行' }));

    await waitFor(() => expect(submitCountAttempt).toHaveBeenCalledTimes(2));
    expect(submitCountAttempt.mock.calls[1][1]).toEqual(submitCountAttempt.mock.calls[0][1]);
    expect(submitCountAttempt.mock.calls[1][2]).toBe(submitCountAttempt.mock.calls[0][2]);
  });

  it('keeps a terminal count recorded and prevents a second send when refresh fails', async () => {
    const onClose = vi.fn();
    const onCompleted = vi.fn().mockRejectedValue(new Error('refresh failed'));
    submitCountAttempt.mockResolvedValue({
      data: {
        sessionId: 'session-1',
        closeVersionId: 71,
        nextTask: 'CLOSED',
        allowedActions: [],
      },
    });

    render(
      <CashCountDialog
        task={submitTask}
        onClose={onClose}
        onStarted={vi.fn()}
        onCompleted={onCompleted}
      />,
    );
    fillAll('0');
    fireEvent.click(screen.getByRole('button', { name: '点検結果を送信' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('点検結果は記録されましたが、画面を更新できませんでした');
    expect(submitCountAttempt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /点検結果を送信|もう一度試す/ })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(submitCountAttempt).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the server target cannot identify an account or session', () => {
    render(
      <CashCountDialog
        task={{ ...submitTask, target: { kind: 'COUNT_SESSION' } }}
        onClose={vi.fn()}
        onStarted={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('対象を確認できません');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(startCount).not.toHaveBeenCalled();
    expect(submitCountAttempt).not.toHaveBeenCalled();
  });

  it('stays in the accepted count session when the parent refresh after start fails', async () => {
    const onStarted = vi.fn().mockRejectedValue(new Error('refresh failed'));
    startCount.mockResolvedValue({
      data: {
        sessionId: 'session-new',
        attemptCount: 0,
        nextTask: 'SUBMIT_COUNT',
        allowedActions: ['SUBMIT_COUNT'],
      },
    });

    render(
      <CashCountDialog
        task={startTask}
        onClose={vi.fn()}
        onStarted={onStarted}
        onCompleted={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '空の状態から点検を始める' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('点検は開始されましたが、画面を更新できませんでした');
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(startCount).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('textbox')).toHaveLength(9);
    expect(screen.queryByRole('button', { name: /空の状態から点検を始める|もう一度試す/ })).toBeNull();
  });
});
