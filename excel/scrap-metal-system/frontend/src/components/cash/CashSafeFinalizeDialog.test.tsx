// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashPrimaryTask, SafeFinalizeContext } from '../../types/cashControl';

const getSafeFinalizeContext = vi.hoisted(() => vi.fn());
const finalizeSafe = vi.hoisted(() => vi.fn());

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    getSafeFinalizeContext: (...args: unknown[]) => getSafeFinalizeContext(...args),
    finalizeSafe: (...args: unknown[]) => finalizeSafe(...args),
  },
}));

import CashSafeFinalizeDialog from './CashSafeFinalizeDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';

const task: CashPrimaryTask = {
  type: 'SAFE_ADMIN_APPROVAL_REQUIRED',
  label: '金庫の月末確定',
  explanation: '管理者が封印現金を確認します',
  target: {
    kind: 'COUNT_SESSION',
    accountCode: 'SAFE_RESERVE',
    countSessionId: 'safe-session-1',
  },
  urgency: 'BLOCKING',
  primaryAction: 'APPROVE_SAFE_CLOSE',
};

const context: SafeFinalizeContext = {
  sessionId: 'safe-session-1',
  accountCode: 'SAFE_RESERVE',
  closeMode: 'NO_VARIANCE',
  nextReviewRequired: false,
  eligibleEnvelopes: [
    { envelopeId: 71, sealNo: 'SAFE-A-071', amount: 12_300 },
    { envelopeId: 84, sealNo: 'SAFE-B-084', amount: 5_000 },
  ],
  allowedActions: ['APPROVE_SAFE_CLOSE'],
};

function renderDialog(
  target: CashPrimaryTask = task,
  onClose = vi.fn(),
  onCompleted = vi.fn().mockResolvedValue(undefined),
) {
  render(
    <CashSafeFinalizeDialog
      task={target}
      onClose={onClose}
      onCompleted={onCompleted}
    />,
  );
  return { onClose, onCompleted };
}

async function confirmEnvelopeEvidence() {
  fireEvent.click(await screen.findByRole('checkbox', { name: '封印 SAFE-A-071 の現物を確認' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '封印 SAFE-B-084 の現物を確認' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '表示された封印現金をすべて現物確認した' }));
}

function fillApproval(reason = '封印と現物を管理者が照合', pin = '1234') {
  fireEvent.change(screen.getByLabelText('確定理由'), { target: { value: reason } });
  fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: pin } });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ operatorId: 99, operatorName: '管理者 青木' });
  getSafeFinalizeContext.mockResolvedValue({ data: context });
});

afterEach(cleanup);

describe('CashSafeFinalizeDialog', () => {
  it('shows the logged-in operator who will remain in the audit trail', async () => {
    renderDialog();

    expect(await screen.findByText('ログイン中：管理者 青木')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
  });
  it('loads the ADMIN context first and shows every server-frozen envelope without inventing totals', async () => {
    renderDialog();

    expect(getSafeFinalizeContext).toHaveBeenCalledWith('safe-session-1');
    expect(await screen.findByText('差異なし')).toBeTruthy();
    expect(screen.getByText('SAFE-A-071')).toBeTruthy();
    expect(screen.getByText('SAFE-B-084')).toBeTruthy();
    expect(screen.getByText('¥12,300')).toBeTruthy();
    expect(screen.getByText('¥5,000')).toBeTruthy();
    expect(screen.getByText((_content, element) => (
      element?.textContent === '封印現金 2件'
    ))).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'SAFE月末確定' }).className).toContain('h-full');
    expect(screen.getByRole('dialog').textContent).not.toContain('2,000円');

    const submit = screen.getByRole('button', { name: 'SAFEを月末確定' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await confirmEnvelopeEvidence();
    fillApproval();
    expect(submit.disabled).toBe(false);
  });

  it.each([
    ['wrong task type', {
      ...task,
      type: 'VARIANCE_SETTLEMENT_REQUIRED',
    } as CashPrimaryTask],
    ['wrong primary action', {
      ...task,
      primaryAction: 'SETTLE_VARIANCE',
    } as CashPrimaryTask],
    ['wrong account', {
      ...task,
      target: { ...task.target, accountCode: 'PURCHASE_DRAWER' },
    } as CashPrimaryTask],
    ['wrong target kind', {
      ...task,
      target: { kind: 'ACCOUNT', accountCode: 'SAFE_RESERVE' },
    } as CashPrimaryTask],
    ['blank count-session id', {
      ...task,
      target: { ...task.target, countSessionId: ' ' },
    } as CashPrimaryTask],
  ])('fails closed for a %s locator and never asks the context endpoint', (_case, invalidTask) => {
    renderDialog(invalidTask);

    expect(screen.getByRole('alert').textContent).toContain('SAFE確定対象を確認できません');
    expect(getSafeFinalizeContext).not.toHaveBeenCalled();
    expect(finalizeSafe).not.toHaveBeenCalled();
  });

  it.each([
    ['session mismatch', { ...context, sessionId: 'another-session' }],
    ['wrong account', { ...context, accountCode: 'PURCHASE_DRAWER' }],
    ['server action absent', { ...context, allowedActions: [], blockingReason: '状態が変わりました' }],
    ['duplicate envelope id', {
      ...context,
      eligibleEnvelopes: [context.eligibleEnvelopes[0], {
        ...context.eligibleEnvelopes[1],
        envelopeId: context.eligibleEnvelopes[0].envelopeId,
      }],
    }],
    ['blank seal', {
      ...context,
      eligibleEnvelopes: [{ ...context.eligibleEnvelopes[0], sealNo: ' ' }],
    }],
  ] as const)('does not expose a command form when the GET context has %s', async (_case, value) => {
    getSafeFinalizeContext.mockResolvedValue({ data: value });
    renderDialog();

    expect((await screen.findByRole('alert')).textContent).toMatch(/確定できません|確認できません/);
    expect(screen.queryByLabelText('管理者PIN')).toBeNull();
    expect(finalizeSafe).not.toHaveBeenCalled();
  });

  it('posts only the exact server envelope proofs with trimmed reason, normalized PIN, and one key', async () => {
    finalizeSafe.mockResolvedValue({
      data: {
        sessionId: 'safe-session-1',
        closeVersionId: 91,
        closeState: 'CLOSED_OK',
        nextTask: 'CLOSED',
      },
    });
    const { onClose, onCompleted } = renderDialog();
    await confirmEnvelopeEvidence();
    fillApproval('  封印と現物を照合済み  ', '１２34');

    fireEvent.click(screen.getByRole('button', { name: 'SAFEを月末確定' }));

    await waitFor(() => expect(finalizeSafe).toHaveBeenCalledTimes(1));
    expect(finalizeSafe.mock.calls[0][0]).toBe('safe-session-1');
    expect(finalizeSafe.mock.calls[0][1]).toEqual({
      envelopes: [
        { envelopeId: 71, sealNo: 'SAFE-A-071' },
        { envelopeId: 84, sealNo: 'SAFE-B-084' },
      ],
      reason: '封印と現物を照合済み',
      pin: '1234',
    });
    expect(typeof finalizeSafe.mock.calls[0][2]).toBe('string');
    expect(finalizeSafe.mock.calls[0][2]).not.toBe('');
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([[1, '1'], [3, '123'], [5, '12345']])(
    'does not finalize SAFE with a %i-digit PIN',
    async (_pinLength, invalidPin) => {
      renderDialog();
      await confirmEnvelopeEvidence();
      fillApproval('封印と現物を照合済み', invalidPin);

      fireEvent.click(screen.getByRole('button', { name: 'SAFEを月末確定' }));

      await Promise.resolve();
      expect(finalizeSafe).not.toHaveBeenCalled();
    },
  );

  it.each([
    [2_000, true],
    [2_001, false],
  ])('accepts a reason length of %i only when it is within the 2000-character contract', async (
    reasonLength,
    accepted,
  ) => {
    finalizeSafe.mockResolvedValue({ data: { sessionId: 'safe-session-1' } });
    renderDialog();
    await confirmEnvelopeEvidence();
    const reasonInput = screen.getByLabelText('確定理由') as HTMLTextAreaElement;
    expect(reasonInput.maxLength).toBe(2_000);
    fireEvent.change(reasonInput, { target: { value: '理'.repeat(reasonLength) } });
    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'SAFEを月末確定' }));

    if (accepted) {
      await waitFor(() => expect(finalizeSafe).toHaveBeenCalledTimes(1));
    } else {
      await Promise.resolve();
      expect(finalizeSafe).not.toHaveBeenCalled();
    }
  });

  it('supports the server-frozen empty envelope set without manufacturing a proof row', async () => {
    getSafeFinalizeContext.mockResolvedValue({
      data: {
        ...context,
        closeMode: 'BASELINE',
        eligibleEnvelopes: [],
      },
    });
    finalizeSafe.mockResolvedValue({ data: { sessionId: 'safe-session-1' } });
    renderDialog();

    expect(await screen.findByText('初期基準')).toBeTruthy();
    expect(screen.getByText(/サーバーの確定対象は0件/)).toBeTruthy();
    const overall = screen.getByRole<HTMLInputElement>('checkbox', {
      name: '表示された封印現金をすべて現物確認した',
    });
    expect(overall.disabled).toBe(false);
    fireEvent.click(overall);
    fillApproval();
    fireEvent.click(screen.getByRole('button', { name: 'SAFEを月末確定' }));

    await waitFor(() => expect(finalizeSafe).toHaveBeenCalledTimes(1));
    expect(finalizeSafe.mock.calls[0][1]).toMatchObject({ envelopes: [] });
  });

  it('requires a strictly future next-review datetime when the server says it is required', async () => {
    getSafeFinalizeContext.mockResolvedValue({
      data: {
        ...context,
        closeMode: 'OPEN_VARIANCE',
        nextReviewRequired: true,
      },
    });
    finalizeSafe.mockResolvedValue({ data: { sessionId: 'safe-session-1' } });
    renderDialog();
    await confirmEnvelopeEvidence();
    fillApproval();

    expect(await screen.findByText('差異あり・継続確認')).toBeTruthy();
    const submit = screen.getByRole('button', { name: 'SAFEを月末確定' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('次回確認日時'), {
      target: { value: '2000-01-01T09:30' },
    });
    expect(submit.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('現在より後の日時');
    fireEvent.change(screen.getByLabelText('次回確認日時'), {
      target: { value: '2099-09-01T09:30' },
    });
    expect(screen.queryByText(/現在より後の日時/)).toBeNull();
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(finalizeSafe).toHaveBeenCalledTimes(1));
    expect(finalizeSafe.mock.calls[0][1]).toMatchObject({
      nextReviewAt: new Date('2099-09-01T09:30').toISOString(),
    });
  });

  it('rechecks next-review time at submit and rejects a draft that became stale', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(new Date('2099-09-01T09:00').getTime());
    try {
      getSafeFinalizeContext.mockResolvedValue({
        data: { ...context, closeMode: 'OPEN_VARIANCE', nextReviewRequired: true },
      });
      renderDialog();
      await confirmEnvelopeEvidence();
      fillApproval();
      fireEvent.change(screen.getByLabelText('次回確認日時'), {
        target: { value: '2099-09-01T09:30' },
      });

      const submit = screen.getByRole('button', { name: 'SAFEを月末確定' }) as HTMLButtonElement;
      expect(submit.disabled).toBe(false);

      now.mockReturnValue(new Date('2099-09-01T10:00').getTime());
      fireEvent.click(submit);

      await Promise.resolve();
      expect(finalizeSafe).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it('clears only PIN after failure and preserves evidence, review time, reason, and the same key', async () => {
    getSafeFinalizeContext.mockResolvedValue({
      data: { ...context, closeMode: 'OPEN_VARIANCE', nextReviewRequired: true },
    });
    finalizeSafe
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { sessionId: 'safe-session-1' } });
    renderDialog();
    await confirmEnvelopeEvidence();
    fillApproval('差異の再確認予定を登録', '1234');
    fireEvent.change(screen.getByLabelText('次回確認日時'), {
      target: { value: '2099-09-01T09:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'SAFEを月末確定' }));

    await screen.findByRole('alert');
    expect(screen.getByLabelText<HTMLInputElement>('管理者PIN').value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('次回確認日時').value).toBe('2099/09/01');
    expect(screen.getByLabelText<HTMLInputElement>('次回確認日時 時刻').value).toBe('09:30');
    expect(screen.getByLabelText<HTMLTextAreaElement>('確定理由').value)
      .toBe('差異の再確認予定を登録');
    expect(screen.getByRole<HTMLInputElement>('checkbox', {
      name: '封印 SAFE-A-071 の現物を確認',
    }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', {
      name: '表示された封印現金をすべて現物確認した',
    }).checked).toBe(true);

    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));
    await waitFor(() => expect(finalizeSafe).toHaveBeenCalledTimes(2));
    expect(finalizeSafe.mock.calls[0][2]).toBe(finalizeSafe.mock.calls[1][2]);
    expect(finalizeSafe.mock.calls[1][1]).toMatchObject({ pin: '5678' });
  });

  it('does not close while posting and keeps every command control at least 48px', async () => {
    finalizeSafe.mockReturnValue(new Promise(() => undefined));
    const onClose = vi.fn();
    renderDialog(task, onClose);
    await confirmEnvelopeEvidence();
    fillApproval();

    for (const control of [
      screen.getByRole('checkbox', { name: '封印 SAFE-A-071 の現物を確認' }).closest('label'),
      screen.getByRole('checkbox', { name: '表示された封印現金をすべて現物確認した' }).closest('label'),
      screen.getByLabelText('確定理由'),
      screen.getByLabelText('管理者PIN'),
      screen.getByRole('button', { name: 'やめる' }),
      screen.getByRole('button', { name: 'SAFEを月末確定' }),
    ]) {
      expect(control?.className).toContain('min-h-12');
    }

    fireEvent.click(screen.getByRole('button', { name: 'SAFEを月末確定' }));
    await waitFor(() => expect(finalizeSafe).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('presentation'));
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('marks the financial command recorded before refresh and never posts it twice', async () => {
    finalizeSafe.mockResolvedValue({ data: { sessionId: 'safe-session-1' } });
    const onCompleted = vi.fn().mockRejectedValue(new Error('refresh failed'));
    const onClose = vi.fn();
    renderDialog(task, onClose, onCompleted);
    await confirmEnvelopeEvidence();
    fillApproval();
    fireEvent.click(screen.getByRole('button', { name: 'SAFEを月末確定' }));

    expect((await screen.findByRole('alert')).textContent).toContain('SAFE月末確定は記録済み');
    const recorded = screen.getByRole('button', { name: '記録済み' }) as HTMLButtonElement;
    expect(recorded.disabled).toBe(true);
    fireEvent.click(recorded);
    expect(finalizeSafe).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps writes disabled after a GET failure and can retry the context read', async () => {
    getSafeFinalizeContext
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: context });
    renderDialog();

    expect((await screen.findByRole('alert')).textContent).toContain('SAFE確定情報を取得できませんでした');
    expect(screen.queryByRole('button', { name: 'SAFEを月末確定' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '確定情報をもう一度読み込む' }));
    expect(await screen.findByText('SAFE-A-071')).toBeTruthy();
    expect(getSafeFinalizeContext).toHaveBeenCalledTimes(2);
  });
});
