// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { AdjudicationView, CashPrimaryTask } from '../../types/cashControl';

const getAdjudication = vi.fn();
const adjudicate = vi.fn();

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    getAdjudication: (...args: unknown[]) => getAdjudication(...args),
    adjudicate: (...args: unknown[]) => adjudicate(...args),
  },
}));

import CashAdjudicationDialog from './CashAdjudicationDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';

const task: CashPrimaryTask = {
  type: 'ADMIN_ADJUDICATION_REQUIRED',
  label: '3回の点検結果を確認してください',
  explanation: '管理者が現物確認済みの結果を選びます。',
  target: {
    kind: 'COUNT_SESSION',
    accountCode: 'PURCHASE_DRAWER',
    countSessionId: 'session-three-different',
  },
  urgency: 'BLOCKING',
  primaryAction: 'VIEW_COUNT_ADJUDICATION',
};

const adjudicationView: AdjudicationView = {
  sessionId: 'session-three-different',
  attempts: [
    {
      attemptId: 101,
      attemptNo: 1,
      denominations: {
        yen10000: 1,
        yen5000: 2,
        yen1000: 3,
        yen500: 4,
        yen100: 5,
        yen50: 6,
        yen10: 7,
        yen5: 8,
        yen1: 9,
      },
      // Deliberately does not equal the vector total: the browser must display
      // the server total, not silently derive another financial truth.
      total: 1_234_567,
    },
    {
      attemptId: 102,
      attemptNo: 2,
      denominations: {
        yen10000: 0,
        yen5000: 1,
        yen1000: 2,
        yen500: 3,
        yen100: 4,
        yen50: 5,
        yen10: 6,
        yen5: 7,
        yen1: 8,
      },
      total: 8_765,
    },
    {
      attemptId: 103,
      attemptNo: 3,
      denominations: {
        yen10000: 9,
        yen5000: 8,
        yen1000: 7,
        yen500: 6,
        yen100: 5,
        yen50: 4,
        yen10: 3,
        yen5: 2,
        yen1: 1,
      },
      total: 140_741,
    },
  ],
  allowedActions: ['ADJUDICATE_COUNT'],
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.resetAllMocks();
  useAuthStore.setState({ operatorId: 99, operatorName: '管理者 青木' });
  getAdjudication.mockResolvedValue({ data: adjudicationView });
});

afterEach(cleanup);

describe('CashAdjudicationDialog', () => {
  it('shows the logged-in operator who will remain in the audit trail', async () => {
    render(<CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />);

    expect(await screen.findByText('ログイン中：管理者 青木')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
  });
  it.each([
    ['task type', { ...task, type: 'RECOUNT_THIRD' } as CashPrimaryTask],
    ['primary action', { ...task, primaryAction: 'SUBMIT_COUNT' } as CashPrimaryTask],
    ['target kind', { ...task, target: { ...task.target, kind: 'ACCOUNT' } } as CashPrimaryTask],
    ['account', { ...task, target: { kind: 'COUNT_SESSION', countSessionId: 'session-three-different' } } as CashPrimaryTask],
    ['session', { ...task, target: { kind: 'COUNT_SESSION', accountCode: 'PURCHASE_DRAWER' } } as CashPrimaryTask],
  ])('fails closed before loading when the server %s does not identify adjudication', (_case, invalidTask) => {
    render(
      <CashAdjudicationDialog
        task={invalidTask}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('裁定対象を確認できません');
    expect(getAdjudication).not.toHaveBeenCalled();
    expect(adjudicate).not.toHaveBeenCalled();
  });

  it('loads the exact count session and only shows candidate numbers, all 9 denominations, and server totals', async () => {
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );

    expect(screen.getByText('候補を読み込み中…')).toBeTruthy();
    await waitFor(() => expect(getAdjudication).toHaveBeenCalledWith('session-three-different'));

    const first = await screen.findByTestId('adjudication-attempt-101');
    expect(within(first).getByText('1回目')).toBeTruthy();
    expect(within(first).getByText('¥1,234,567')).toBeTruthy();
    for (const [label, quantity] of [
      ['10,000円', '1'],
      ['5,000円', '2'],
      ['1,000円', '3'],
      ['500円', '4'],
      ['100円', '5'],
      ['50円', '6'],
      ['10円', '7'],
      ['5円', '8'],
      ['1円', '9'],
    ]) {
      expect(within(first).getByText(label)).toBeTruthy();
      expect(within(first).getByText(quantity, { selector: '[data-denomination-quantity]' })).toBeTruthy();
    }

    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.queryByText('2,000円')).toBeNull();
    expect(screen.queryByText(/期待残高/)).toBeNull();
    expect(screen.queryByText(/差異/)).toBeNull();
  });

  it('fails closed when the loaded session differs or the server no longer allows adjudication', async () => {
    getAdjudication.mockResolvedValueOnce({
      data: { ...adjudicationView, sessionId: 'another-session' },
    });
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('候補を確認できません');
    expect(screen.queryByRole('radio')).toBeNull();

    cleanup();
    getAdjudication.mockResolvedValueOnce({
      data: { ...adjudicationView, allowedActions: [] },
    });
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );
    expect((await screen.findByRole('alert')).textContent).toContain('裁定できません');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(adjudicate).not.toHaveBeenCalled();
  });

  it('fails closed instead of rendering partial or malformed candidate evidence', async () => {
    getAdjudication.mockResolvedValueOnce({
      data: {
        ...adjudicationView,
        attempts: adjudicationView.attempts.slice(0, 2),
      },
    });
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('3回分の候補が完全ではありません');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(adjudicate).not.toHaveBeenCalled();
  });

  it('offers a safe retry when candidate loading fails', async () => {
    getAdjudication
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: adjudicationView });
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('点検候補を取得できませんでした');
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '候補をもう一度読み込む' }));

    expect(await screen.findByRole('radio', { name: '1回目の点検結果を選ぶ' })).toBeTruthy();
    expect(getAdjudication).toHaveBeenCalledTimes(2);
    expect(adjudicate).not.toHaveBeenCalled();
  });

  it('requires one server candidate, a management reason, and the manager PIN', async () => {
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );

    const submit = await screen.findByRole('button', { name: '選んだ結果で確定' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: '2回目の点検結果を選ぶ' }));
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('管理理由'), { target: { value: '二人で現物確認済み' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '１２34' } });
    expect(submit.disabled).toBe(false);
  });

  it.each([[1, '1'], [3, '123'], [5, '12345']])(
    'does not adjudicate a count with a %i-digit PIN',
    async (_pinLength, invalidPin) => {
      render(
        <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
      );

      fireEvent.click(await screen.findByRole('radio', { name: '2回目の点検結果を選ぶ' }));
      fireEvent.change(screen.getByLabelText('管理理由'), { target: { value: '現物確認済み' } });
      fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: invalidPin } });
      fireEvent.click(screen.getByRole('button', { name: '選んだ結果で確定' }));

      await Promise.resolve();
      expect(adjudicate).not.toHaveBeenCalled();
    },
  );

  it.each([
    [2_000, true],
    [2_001, false],
  ])('accepts a reason length of %i only when it is within the 2000-character contract', async (
    reasonLength,
    accepted,
  ) => {
    adjudicate.mockResolvedValue({ data: { sessionId: 'session-three-different' } });
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole('radio', { name: '2回目の点検結果を選ぶ' }));
    const reasonInput = screen.getByLabelText('管理理由') as HTMLTextAreaElement;
    expect(reasonInput.maxLength).toBe(2_000);
    fireEvent.change(reasonInput, { target: { value: '理'.repeat(reasonLength) } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '選んだ結果で確定' }));

    if (accepted) {
      await waitFor(() => expect(adjudicate).toHaveBeenCalledTimes(1));
    } else {
      await Promise.resolve();
      expect(adjudicate).not.toHaveBeenCalled();
    }
  });

  it('submits only the selected server attempt with trimmed reason, PIN, and one command key', async () => {
    adjudicate.mockResolvedValue({
      data: { sessionId: 'session-three-different', nextTask: 'CLOSED', allowedActions: [] },
    });
    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(
      <CashAdjudicationDialog task={task} onClose={onClose} onCompleted={onCompleted} />,
    );

    fireEvent.click(await screen.findByRole('radio', { name: '2回目の点検結果を選ぶ' }));
    fireEvent.change(screen.getByLabelText('管理理由'), { target: { value: '  二人で現物確認済み  ' } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '１２34' } });
    fireEvent.click(screen.getByRole('button', { name: '選んだ結果で確定' }));

    await waitFor(() => expect(adjudicate).toHaveBeenCalledTimes(1));
    expect(adjudicate.mock.calls[0][0]).toBe('session-three-different');
    expect(adjudicate.mock.calls[0][1]).toEqual({
      selectedAttemptId: 102,
      reason: '二人で現物確認済み',
      pin: '1234',
    });
    expect(typeof adjudicate.mock.calls[0][2]).toBe('string');
    expect(adjudicate.mock.calls[0][2]).not.toBe('');
    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps selection and reason, clears PIN, and reuses the same key after command failure', async () => {
    adjudicate
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        data: { sessionId: 'session-three-different', nextTask: 'CLOSED', allowedActions: [] },
      });
    render(
      <CashAdjudicationDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />,
    );

    const selected = await screen.findByRole('radio', { name: '3回目の点検結果を選ぶ' }) as HTMLInputElement;
    fireEvent.click(selected);
    fireEvent.change(screen.getByLabelText('管理理由'), { target: { value: '金庫責任者と確認' } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '選んだ結果で確定' }));

    await screen.findByRole('alert');
    expect(selected.checked).toBe(true);
    expect(screen.getByLabelText('管理理由')).toHaveProperty('value', '金庫責任者と確認');
    expect(screen.getByLabelText('管理者PIN')).toHaveProperty('value', '');

    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));
    await waitFor(() => expect(adjudicate).toHaveBeenCalledTimes(2));
    expect(adjudicate.mock.calls[0][2]).toBe(adjudicate.mock.calls[1][2]);
    expect(adjudicate.mock.calls[1][1]).toMatchObject({ pin: '5678' });
  });

  it('does not permit a second command when recording succeeded but workspace refresh failed', async () => {
    adjudicate.mockResolvedValue({
      data: { sessionId: 'session-three-different', nextTask: 'CLOSED', allowedActions: [] },
    });
    const onCompleted = vi.fn().mockRejectedValue(new Error('refresh failed'));
    const onClose = vi.fn();
    render(
      <CashAdjudicationDialog task={task} onClose={onClose} onCompleted={onCompleted} />,
    );

    fireEvent.click(await screen.findByRole('radio', { name: '1回目の点検結果を選ぶ' }));
    fireEvent.change(screen.getByLabelText('管理理由'), { target: { value: '現物確認済み' } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '選んだ結果で確定' }));

    expect((await screen.findByRole('alert')).textContent).toContain('裁定は記録済み');
    const recordedButton = screen.getByRole('button', { name: '記録済み' }) as HTMLButtonElement;
    expect(recordedButton.disabled).toBe(true);
    fireEvent.click(recordedButton);
    expect(adjudicate).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps command-time controls at least 48px and cannot close while adjudication is in flight', async () => {
    adjudicate.mockReturnValue(new Promise(() => undefined));
    const onClose = vi.fn();
    render(
      <CashAdjudicationDialog task={task} onClose={onClose} onCompleted={vi.fn()} />,
    );

    const radio = await screen.findByRole('radio', { name: '1回目の点検結果を選ぶ' });
    fireEvent.click(radio);
    fireEvent.change(screen.getByLabelText('管理理由'), { target: { value: '確認済み' } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });

    for (const control of [
      radio.closest('label'),
      screen.getByLabelText('管理理由'),
      screen.getByLabelText('管理者PIN'),
      screen.getByRole('button', { name: 'やめる' }),
      screen.getByRole('button', { name: '選んだ結果で確定' }),
    ]) {
      expect(control?.className).toContain('min-h-12');
    }

    fireEvent.click(screen.getByRole('button', { name: '選んだ結果で確定' }));
    await waitFor(() => expect(adjudicate).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });
});
