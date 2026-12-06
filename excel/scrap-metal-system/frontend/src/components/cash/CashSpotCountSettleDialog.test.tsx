// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CashPrimaryTask } from '../../types/cashControl';

const settleSafeSpotCount = vi.hoisted(() => vi.fn());

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    settleSafeSpotCount: (...args: unknown[]) => settleSafeSpotCount(...args),
  },
}));

import CashSpotCountSettleDialog from './CashSpotCountSettleDialog';

const task: CashPrimaryTask = {
  type: 'SAFE_ADMIN_APPROVAL_REQUIRED',
  label: '金庫・予備現金の実査を確定してください',
  explanation: '数えた金額で帳簿を更新します。月次の締めは行いません。',
  target: {
    kind: 'COUNT_SESSION',
    accountCode: 'SAFE_RESERVE',
    countSessionId: 'spot-session-1',
  },
  urgency: 'ACTION_REQUIRED',
  primaryAction: 'SETTLE_SAFE_SPOT_COUNT',
};

function renderDialog(
  target: CashPrimaryTask = task,
  onClose = vi.fn(),
  onCompleted = vi.fn().mockResolvedValue(undefined),
) {
  render(
    <CashSpotCountSettleDialog task={target} onClose={onClose} onCompleted={onCompleted} />,
  );
  return { onClose, onCompleted };
}

function fillSettlement(reason = '銀行から下ろした分を入れたので数え直した', pin = '1234') {
  fireEvent.change(screen.getByLabelText('実査の理由'), { target: { value: reason } });
  fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: pin } });
}

beforeEach(() => {
  // 断言は日本語のまま守る（現金弾窓テストの既定作法）
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ operatorId: 99, operatorName: '管理者 青木' });
  settleSafeSpotCount.mockResolvedValue({
    data: {
      sessionId: 'spot-session-1',
      spotCountId: 7,
      adjustmentEventId: 41,
      expectedTotal: 1_000_000,
      countedTotal: 940_000,
      variance: -60_000,
      nextTask: 'READY',
    },
  });
});

afterEach(cleanup);

describe('CashSpotCountSettleDialog', () => {
  it('数える前に帳簿の金額を見せない（見せたら盲点検の意味が消える）', () => {
    renderDialog();
    expect(document.body.textContent).not.toContain('¥');
    expect(screen.getByText(/今月の締めは行いません/)).toBeTruthy();
  });

  it('理由とPINがそろうまで確定できない', () => {
    renderDialog();
    const submit = screen.getByRole('button', { name: '実査を確定する' });
    expect(submit.hasAttribute('disabled')).toBe(true);

    fireEvent.change(screen.getByLabelText('実査の理由'), { target: { value: '数え直した' } });
    expect(screen.getByRole('button', { name: '実査を確定する' }).hasAttribute('disabled')).toBe(true);

    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '12' } });
    expect(screen.getByRole('button', { name: '実査を確定する' }).hasAttribute('disabled')).toBe(true);

    fireEvent.change(screen.getByLabelText('管理者PIN'), { target: { value: '1234' } });
    expect(screen.getByRole('button', { name: '実査を確定する' }).hasAttribute('disabled')).toBe(false);
  });

  it('確定後に帳簿・実際・差額を出し、締めていないことを言う', async () => {
    const { onCompleted } = renderDialog();
    fillSettlement();
    fireEvent.click(screen.getByRole('button', { name: '実査を確定する' }));

    await waitFor(() => expect(settleSafeSpotCount).toHaveBeenCalledTimes(1));
    expect(settleSafeSpotCount.mock.calls[0][0]).toBe('spot-session-1');
    expect(settleSafeSpotCount.mock.calls[0][1]).toEqual({
      reason: '銀行から下ろした分を入れたので数え直した',
      pin: '1234',
    });
    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));

    expect(await screen.findByText('¥1,000,000')).toBeTruthy();
    expect(screen.getByText('¥940,000')).toBeTruthy();
    expect(screen.getByText('-¥60,000')).toBeTruthy();
    expect(screen.getByText(/今月の締めはまだ行っていません/)).toBeTruthy();
  });

  it('差異ゼロなら「金額は動かしていません」と言う', async () => {
    settleSafeSpotCount.mockResolvedValue({
      data: {
        sessionId: 'spot-session-1',
        spotCountId: 8,
        expectedTotal: 1_000_000,
        countedTotal: 1_000_000,
        variance: 0,
        nextTask: 'READY',
      },
    });
    renderDialog();
    fillSettlement();
    fireEvent.click(screen.getByRole('button', { name: '実査を確定する' }));

    expect(await screen.findByText(/金額は動かしていません/)).toBeTruthy();
  });

  it('対象が月末確定のときは実査として開かない（出口を取り違えない）', () => {
    renderDialog({ ...task, primaryAction: 'APPROVE_SAFE_CLOSE' });
    expect(screen.getByText('実査の対象を確認できません')).toBeTruthy();
    expect(screen.queryByLabelText('管理者PIN')).toBeNull();
  });
});
