// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, cancel: vi.fn() }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: (...a: unknown[]) => state.cancel(...a),
  collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));

import CounterSessionStrip from './CounterSessionStrip';

const base = { id: 's1', step: 'PROFILE', signedAt: null, collectedAt: null, submittedJson: '{}' };
function mount(session: Record<string, unknown>) {
  state.session = { ...base, ...session };
  const onDismiss = vi.fn();
  render(<CounterSessionStrip sessionId="s1" who="架空" savedSlipId={null} onCollected={vi.fn()} onSessionRead={vi.fn()}
    onDismiss={onDismiss} onPickIdExit={vi.fn()} slipFinished={false} />);
  return onDismiss;
}
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); state.cancel = vi.fn(async () => undefined); });
afterEach(cleanup);

/**
 * 大王 Q-20261006-08: 取消した後の受付条に「身分証が出せない」は要らない。取り消した受付は畳む。
 * 例外は客が iPad で「私ではありません」と答えた取消（NOT_ME・裁定 28-2）。
 */
describe('受付条: 終わった受付に「身分証が出せない」を残さない', () => {
  it('陽性対照: 進行中の受付は従来どおり「身分証が出せない」「中断」「取消」が出る', async () => {
    mount({ status: 'IN_PROGRESS' });
    await waitFor(() => expect(screen.getByTestId('counter-strip-id-exit')).toBeTruthy());
    expect(screen.getByTestId('counter-strip-cancel')).toBeTruthy();
  });

  it.each([
    ['操作員の取消', { status: 'CANCELLED', cancelReason: 'OPERATOR' }],
    ['理由なしの取消', { status: 'CANCELLED' }],
    ['期限切れ', { status: 'EXPIRED' }],
    ['受け取り済み', { status: 'COMPLETED', collectedAt: '2026-10-06T10:00:00', signedAt: '2026-10-06T09:59:00' }],
  ])('%s: 「身分証が出せない」を出さない（「閉じる」は出る）', async (_name, session) => {
    mount(session);
    await waitFor(() => expect(screen.getByTestId('counter-strip-dismiss')).toBeTruthy());
    expect(screen.queryByTestId('counter-strip-id-exit')).toBeNull();
  });

  it('客が「私ではありません」で取り消した（NOT_ME）ときは出口を残す（候補の選び直しへ戻る合図）', async () => {
    mount({ status: 'CANCELLED', cancelReason: 'NOT_ME' });
    await waitFor(() => expect(screen.getByTestId('counter-strip-dismiss')).toBeTruthy());
    expect(screen.getByTestId('counter-strip-id-exit')).toBeTruthy();
  });

  it('受け取る前の COMPLETED（客が送り返したが未収下）は従来どおり出口が残る', async () => {
    mount({ status: 'COMPLETED', collectedAt: null, signedAt: '2026-10-06T09:59:00' });
    await waitFor(() => expect(screen.getByTestId('counter-strip-id-exit')).toBeTruthy());
  });
});

const cancelNowOn = async () => {
  fireEvent.click(await screen.findByTestId('counter-strip-cancel'));
  fireEvent.click(await screen.findByTestId('counter-strip-cancel-yes'));
};

describe('受付条: 操作員が自分で取り消したら成功後にそのまま畳む', () => {
  const cancelNow = async () => {
    fireEvent.click(await screen.findByTestId('counter-strip-cancel'));
    fireEvent.click(await screen.findByTestId('counter-strip-cancel-yes'));
  };

  it('取消が成功したら onDismiss を 1 回呼ぶ（「已取消…」を残さない）', async () => {
    const onDismiss = mount({ status: 'IN_PROGRESS' });
    await cancelNow();
    await waitFor(() => expect(state.cancel).toHaveBeenCalledWith('s1', 'PC_CANCEL_STRIP'));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledTimes(1));
  });

  it('取消が失敗したら畳まない（受付条を残して操作員が見える）', async () => {
    state.cancel = vi.fn(async () => { throw new Error('boom'); });
    const onDismiss = mount({ status: 'IN_PROGRESS' });
    await cancelNow();
    await waitFor(() => expect(state.cancel).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('取消の応答を待つ間に離れた・別の受付へ替わったなら onDismiss を呼ばない（いまの受付を巻き込まない）', async () => {
    let release!: () => void;
    state.cancel = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    state.session = { ...base, status: 'IN_PROGRESS' };
    const onDismiss = vi.fn();
    const strip = (id: string) => (
      <CounterSessionStrip sessionId={id} who="架空" savedSlipId={null} onCollected={vi.fn()} onSessionRead={vi.fn()}
        onDismiss={onDismiss} onPickIdExit={vi.fn()} slipFinished={false} />
    );
    const { rerender, unmount } = render(strip('s1'));
    await cancelNowOn();
    await waitFor(() => expect(state.cancel).toHaveBeenCalledWith('s1', 'PC_CANCEL_STRIP'));
    rerender(strip('s2')); // 別の受付へ替わった
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(onDismiss).not.toHaveBeenCalled();
    unmount();
  });

  it('取消を「やめる」と押したら何も呼ばない', async () => {
    const onDismiss = mount({ status: 'IN_PROGRESS' });
    fireEvent.click(await screen.findByTestId('counter-strip-cancel'));
    fireEvent.click(await screen.findByTestId('counter-strip-cancel-no'));
    expect(state.cancel).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
