// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashPrimaryTask } from '../../types/cashControl';

const getOperators = vi.fn();
const startBaseline = vi.fn();

vi.mock('../../api/statistics', () => ({
  operatorApi: { getAll: () => getOperators() },
}));

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    startBaseline: (...args: unknown[]) => startBaseline(...args),
  },
}));

import CashBaselineDialog from './CashBaselineDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { expectUnloadBlocked } from './unloadGuard.probe';
import { menuOptionLabels, waitForMenuOption } from '../ui/selectFieldTesting';

const baselineTask: CashPrimaryTask = {
  type: 'UNINITIALIZED',
  label: '運用開始の基準を設定',
  explanation: '初期担当者を指定してください。',
  target: { kind: 'WORKSPACE' },
  urgency: 'BLOCKING',
  primaryAction: 'START_BASELINE',
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  getOperators.mockReset();
  startBaseline.mockReset();
  useAuthStore.setState({ operatorId: 99, operatorName: '管理者 青木' });
  getOperators.mockResolvedValue({
    data: [
      { id: 7, name: '田中 一郎' },
      { id: 9, name: '鈴木 次郎' },
      { id: 10, name: '佐藤 花子' },
    ],
  });
});

afterEach(cleanup);

describe('CashBaselineDialog', () => {
  it('shows the logged-in operator who will remain in the audit trail', async () => {
    render(<CashBaselineDialog task={baselineTask} onClose={vi.fn()} onCompleted={vi.fn()} />);

    await waitForMenuOption('田中 一郎');
    expect(screen.getByText('ログイン中：管理者 青木')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
  });

  it('fails closed when the logged-in operator identity is incomplete', async () => {
    useAuthStore.setState({ operatorId: null, operatorName: '管理者 青木' });
    render(<CashBaselineDialog task={baselineTask} onClose={vi.fn()} onCompleted={vi.fn()} />);

    await waitForMenuOption('田中 一郎');
    fireEvent.change(screen.getByLabelText('現物箱A（買取現金箱）の担当者'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('現物箱B（小口現金箱）の担当者'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('運用開始の理由'), { target: { value: 'Web管理へ切替' } });
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });

    expect(screen.getByText('ログイン中：確認できません')).toBeTruthy();
    expect(screen.getByRole('button', { name: '運用開始の基準を設定' })).toHaveProperty('disabled', true);
    expect(startBaseline).not.toHaveBeenCalled();
  });
  it.each([
    ['action', { ...baselineTask, primaryAction: 'START_COUNT' } as CashPrimaryTask],
    ['target', { ...baselineTask, target: { kind: 'ACCOUNT', accountCode: 'PURCHASE_DRAWER' } } as CashPrimaryTask],
  ])('fails closed when the server %s does not identify baseline start', (_case, task) => {
    render(<CashBaselineDialog task={task} onClose={vi.fn()} onCompleted={vi.fn()} />);

    expect(screen.getByRole('alert').textContent).toContain('運用開始の対象を確認できません');
    expect(screen.queryByLabelText('現物箱A（買取現金箱）の担当者')).toBeNull();
    expect(getOperators).not.toHaveBeenCalled();
  });

  it('loads active operators and explains the server-owned cutover gate without accepting denominations', async () => {
    render(<CashBaselineDialog task={baselineTask} onClose={vi.fn()} onCompleted={vi.fn()} />);

    await waitForMenuOption('田中 一郎');
    expect(menuOptionLabels().filter((l) => l === '田中 一郎')).toHaveLength(2);
    expect(screen.getByText(/サーバーが最終判定/)).toBeTruthy();
    expect(screen.getByText(/日本時間（JST）/)).toBeTruthy();
    // 月末の条件は 2026-09-01 に撤去（大王の裁定）。代わりに「何を封じ、いつから使えるか」を言う
    expect(screen.getByText(/前月末までの帳簿を封じ/)).toBeTruthy();
    expect(screen.getByText(/当月 1 日から新しい現金管理/)).toBeTruthy();
    expect(screen.getByText(/本日の業務を終え/)).toBeTruthy();
    expect(screen.getByText(/Excel（VBA）からの書き込みを停止/)).toBeTruthy();
    expect(screen.getByText(/金種や金額は入力しません/)).toBeTruthy();
    expect(screen.queryByLabelText('1万円')).toBeNull();
    expect(screen.queryByLabelText('2000円')).toBeNull();

    for (const control of [
      screen.getByLabelText('現物箱A（買取現金箱）の担当者'),
      screen.getByLabelText('現物箱B（小口現金箱）の担当者'),
      screen.getByLabelText('運用開始の理由'),
      screen.getByLabelText('現在の操作者PIN'),
      screen.getByRole('button', { name: '運用開始の基準を設定' }),
    ]) {
      expect(control.className).toContain('min-h-12');
    }
  });

  // 大王の裁定 2026-09-01「每天这些资金都是一个人管理的」——
  // 同一人が両方の現物箱を持てる。職務分離を前提にした別人強制は撤去した
  it('lets one person hold both boxes, and still requires a reason and the PIN', async () => {
    render(<CashBaselineDialog task={baselineTask} onClose={vi.fn()} onCompleted={vi.fn()} />);

    await waitForMenuOption('田中 一郎');
    const purchase = screen.getByLabelText('現物箱A（買取現金箱）の担当者');
    const petty = screen.getByLabelText('現物箱B（小口現金箱）の担当者');
    const submit = screen.getByRole('button', { name: '運用開始の基準を設定' }) as HTMLButtonElement;

    fireEvent.change(purchase, { target: { value: '7' } });
    fireEvent.change(petty, { target: { value: '7' } });
    expect(submit.disabled).toBe(true);          // 理由と PIN がまだ

    fireEvent.change(screen.getByLabelText('運用開始の理由'), { target: { value: 'Web管理へ切替' } });
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });

    // 同一人でも警告を出さず、そのまま実行できる
    expect(screen.queryByText(/別々の担当者/)).toBeNull();
    expect(submit.disabled).toBe(false);
  });

  it.each([[1, '1'], [3, '123'], [5, '12345']])(
    'does not start the baseline with a %i-digit PIN',
    async (_pinLength, invalidPin) => {
      render(<CashBaselineDialog task={baselineTask} onClose={vi.fn()} onCompleted={vi.fn()} />);

      await waitForMenuOption('田中 一郎');
      fireEvent.change(screen.getByLabelText('現物箱A（買取現金箱）の担当者'), {
        target: { value: '7' },
      });
      fireEvent.change(screen.getByLabelText('現物箱B（小口現金箱）の担当者'), {
        target: { value: '9' },
      });
      fireEvent.change(screen.getByLabelText('運用開始の理由'), {
        target: { value: 'Web管理へ切替' },
      });
      fireEvent.change(screen.getByLabelText('現在の操作者PIN'), {
        target: { value: invalidPin },
      });
      fireEvent.click(screen.getByRole('button', { name: '運用開始の基準を設定' }));

      await Promise.resolve();
      expect(startBaseline).not.toHaveBeenCalled();
    },
  );

  it.each([
    [2_000, true],
    [2_001, false],
  ])('accepts a reason length of %i only when it is within the 2000-character contract', async (
    reasonLength,
    accepted,
  ) => {
    startBaseline.mockResolvedValue({ data: { operationalHorizon: '2026-08-31' } });
    render(<CashBaselineDialog task={baselineTask} onClose={vi.fn()} onCompleted={vi.fn()} />);

    await waitForMenuOption('田中 一郎');
    fireEvent.change(screen.getByLabelText('現物箱A（買取現金箱）の担当者'), {
      target: { value: '7' },
    });
    fireEvent.change(screen.getByLabelText('現物箱B（小口現金箱）の担当者'), {
      target: { value: '9' },
    });
    const reasonInput = screen.getByLabelText('運用開始の理由') as HTMLTextAreaElement;
    expect(reasonInput.maxLength).toBe(2_000);
    fireEvent.change(reasonInput, { target: { value: '理'.repeat(reasonLength) } });
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '運用開始の基準を設定' }));

    if (accepted) {
      await waitFor(() => expect(startBaseline).toHaveBeenCalledTimes(1));
    } else {
      await Promise.resolve();
      expect(startBaseline).not.toHaveBeenCalled();
    }
  });

  it('starts the baseline with the two custodians, reason, PIN, and one idempotency key', async () => {
    startBaseline.mockResolvedValue({
      data: {
        operationalHorizon: '2026-08-31',
        nextTask: 'BASELINE_COUNT_REQUIRED',
        allowedActions: ['START_COUNT'],
      },
    });
    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(
      <CashBaselineDialog
        task={baselineTask}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    );

    await waitForMenuOption('田中 一郎');
    fireEvent.change(screen.getByLabelText('現物箱A（買取現金箱）の担当者'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('現物箱B（小口現金箱）の担当者'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('運用開始の理由'), { target: { value: '  Excel運用を終了  ' } });
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '１２34' } });
    fireEvent.click(screen.getByRole('button', { name: '運用開始の基準を設定' }));

    await waitFor(() => expect(startBaseline).toHaveBeenCalledTimes(1));
    expect(startBaseline.mock.calls[0][0]).toEqual({
      purchaseCustodianOperatorId: 7,
      pettyCustodianOperatorId: 9,
      reason: 'Excel運用を終了',
      pin: '1234',
    });
    expect(startBaseline.mock.calls[0][0]).not.toHaveProperty('denominations');
    expect(typeof startBaseline.mock.calls[0][1]).toBe('string');
    expect(startBaseline.mock.calls[0][1]).not.toBe('');
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('locks the uncertain draft, prevents closing, and retries the same content with the same key', async () => {
    startBaseline
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        data: {
          operationalHorizon: '2026-08-31',
          nextTask: 'BASELINE_COUNT_REQUIRED',
          allowedActions: ['START_COUNT'],
        },
      });
    const onClose = vi.fn();
    render(<CashBaselineDialog task={baselineTask} onClose={onClose} onCompleted={vi.fn()} />);

    await waitForMenuOption('田中 一郎');
    fireEvent.change(screen.getByLabelText('現物箱A（買取現金箱）の担当者'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('現物箱B（小口現金箱）の担当者'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('運用開始の理由'), { target: { value: 'Excel運用を終了' } });
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '運用開始の基準を設定' }));

    await screen.findByText('結果未確認です。閉じたり内容を変えず、同じ内容でもう一度実行してください。');
    const purchase = screen.getByLabelText('現物箱A（買取現金箱）の担当者');
    const petty = screen.getByLabelText('現物箱B（小口現金箱）の担当者');
    const reason = screen.getByLabelText('運用開始の理由');
    expect(purchase).toHaveProperty('value', '7');
    expect(petty).toHaveProperty('value', '9');
    expect(reason).toHaveProperty('value', 'Excel運用を終了');
    expect(screen.getByLabelText('現在の操作者PIN')).toHaveProperty('value', '');
    expect(purchase).toHaveProperty('disabled', true);
    expect(petty).toHaveProperty('disabled', true);
    expect(reason).toHaveProperty('disabled', true);

    await expectUnloadBlocked();

    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));

    await waitFor(() => expect(startBaseline).toHaveBeenCalledTimes(2));
    expect(startBaseline.mock.calls[0][1]).toBe(startBaseline.mock.calls[1][1]);
    expect(startBaseline.mock.calls[1][0]).toEqual(startBaseline.mock.calls[0][0]);
  });

  it('keeps a rejected 4xx draft editable and closable', async () => {
    startBaseline.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { message: '状態が変わりました' } },
    });
    const onClose = vi.fn();
    render(<CashBaselineDialog task={baselineTask} onClose={onClose} onCompleted={vi.fn()} />);

    await waitForMenuOption('田中 一郎');
    fireEvent.change(screen.getByLabelText('現物箱A（買取現金箱）の担当者'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('現物箱B（小口現金箱）の担当者'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('運用開始の理由'), { target: { value: 'Web管理へ切替' } });
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '運用開始の基準を設定' }));

    await screen.findByText('状態が変わりました');
    expect(screen.getByLabelText('運用開始の理由')).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
