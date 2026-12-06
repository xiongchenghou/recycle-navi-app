// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ plan: vi.fn(), batches: vi.fn(), execute: vi.fn(), restore: vi.fn() }));
vi.mock('../../api/customerDormancy', () => ({ customerDormancyApi: api }));
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}|${Object.values(p).join('|')}` : key) }),
}));
import DormancyPanel from './DormancyPanel';

const plan = { asOf: '2026-10-13', cutoff: '2025-10-13', eligible: 3923, outstandingReview: [
  { id: 37239, name: '山口', plateNo: '25', lastActivity: '2026-10-05', transactions: 7, defaultPaymentMethod: null, payableRemaining: 350 },
  { id: 37855, name: 'NEW369', plateNo: '369', lastActivity: '2026-09-18', transactions: 84, defaultPaymentMethod: 'MONTHLY', payableRemaining: 0 }] };
const batch = { id: 5, createdAt: '2026-10-14T21:05:00', createdBy: '管理員', rule: 'r', customerCount: 3923, backupTable: 'b', restoredAt: null, restoredBy: null, stillDormant: 3915 };

beforeEach(() => {
  vi.clearAllMocks();
  api.plan.mockResolvedValue({ data: plan });
  api.batches.mockResolvedValue({ data: [batch] });
});
afterEach(cleanup);

describe('老客の休眠パネル（管理員）', () => {
  it('実行時刻の口径の件数と、未結清で休眠にしない客の一覧、批次を出す', async () => {
    render(<DormancyPanel />);
    expect((await screen.findByTestId('dormancy-eligible')).textContent).toBe('3,923');
    const review = within(screen.getByTestId('dormancy-review'));
    expect(review.getByText(/37239/).textContent).toContain('山口');
    expect(screen.getByTestId('dormancy-review').textContent).toContain('dormancy.review.payable|¥350');
    expect(screen.getByTestId('dormancy-review').textContent).toContain('dormancy.review.monthly');
    expect(screen.getByTestId('dormancy-batches').textContent).toContain('dormancy.batch.still|3915');
  });

  it('「休眠にする」は画面内の確認を挟み、確認して初めて実行し、実行後に再計算する。キャンセルでは実行しない', async () => {
    api.execute.mockResolvedValue({ data: { batchId: 6, backupTable: 'b6', dormantCount: 3923, at: 'x' } });
    render(<DormancyPanel />);
    fireEvent.click(await screen.findByTestId('dormancy-execute'));
    expect(screen.getByTestId('dormancy-confirm').textContent).toContain('dormancy.confirm.execute|3923');
    expect(api.execute).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId('dormancy-confirm')).getByText('ui.common.cancel'));
    expect(screen.queryByTestId('dormancy-confirm')).toBeNull();
    expect(api.execute).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('dormancy-execute'));
    fireEvent.click(screen.getByTestId('dormancy-confirm-go'));
    await waitFor(() => expect(api.execute).toHaveBeenCalledTimes(1));
    expect((await screen.findByTestId('dormancy-done')).textContent).toContain('dormancy.done.execute|3923|6');
    expect(api.plan).toHaveBeenCalledTimes(2);   // 実行後に再計算
  });

  it('批次の「一括で戻す」も確認を挟む。戻し済みの批次には釦が無い', async () => {
    api.restore.mockResolvedValue({ data: { batchId: 5, restored: 3915, alreadyAwake: 8 } });
    api.batches.mockResolvedValue({ data: [batch, { ...batch, id: 4, restoredAt: '2026-10-13T10:00:00', restoredBy: 'x' }] });
    render(<DormancyPanel />);
    expect(screen.queryByTestId('dormancy-restore-4')).toBeNull();
    fireEvent.click(await screen.findByTestId('dormancy-restore-5'));
    expect(screen.getByTestId('dormancy-confirm').textContent).toContain('dormancy.confirm.restore|3915|5');
    expect(api.restore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('dormancy-confirm-go'));
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith(5));
  });

  it('件数が 0 なら「休眠にする」は押せない。読み込みに失敗したら理由を出す', async () => {
    api.plan.mockResolvedValue({ data: { ...plan, eligible: 0, outstandingReview: [] } });
    render(<DormancyPanel />);
    expect((await screen.findByTestId('dormancy-execute') as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    api.plan.mockRejectedValue(new Error('boom'));
    render(<DormancyPanel />);
    expect((await screen.findByTestId('dormancy-error')).textContent!.length).toBeGreaterThan(0);
  });
});
