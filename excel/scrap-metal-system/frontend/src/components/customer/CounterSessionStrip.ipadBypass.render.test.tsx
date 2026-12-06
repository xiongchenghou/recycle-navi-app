// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, bypass: vi.fn() }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: (...a: unknown[]) => state.bypass(...a),
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';
import { toast } from 'sonner';

const base = { id: 's1', step: 'PROFILE', signedAt: null, collectedAt: null, submittedJson: '{}' };
function mount(session: Record<string, unknown>, extra: { savedSlipId?: number | null; managementOnly?: boolean } = {}) {
  state.session = { ...base, ...session };
  const onDismiss = vi.fn(), onIpadBypassed = vi.fn();
  render(<CounterSessionStrip sessionId="s1" who="架空" savedSlipId={extra.savedSlipId ?? null} managementOnly={extra.managementOnly}
    onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={onDismiss} onIpadBypassed={onIpadBypassed} slipFinished={false} />);
  return { onDismiss, onIpadBypassed };
}
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); state.bypass = vi.fn(async () => undefined); vi.clearAllMocks(); });
afterEach(cleanup);

const go = async (reasonLabel = 'iPad が使えない（故障・電池切れ）') => {
  fireEvent.click(await screen.findByTestId('counter-strip-ipad-bypass'));
  fireEvent.click(screen.getByLabelText(reasonLabel));
  fireEvent.click(screen.getByTestId('counter-ipad-record'));
};

describe('受付条: 「iPad が使えないので署名なしで進める」', () => {
  it('進行中の買取の受付に出る（陽性対照）／終わった受付・販売の受付・管理専用の帯には出ない', async () => {
    mount({ status: 'IN_PROGRESS' });
    await waitFor(() => expect(screen.getByTestId('counter-strip-ipad-bypass')).toBeTruthy());
    cleanup();
    for (const [session, extra] of [
      [{ status: 'CANCELLED' }, {}], [{ status: 'EXPIRED' }, {}], [{ status: 'COMPLETED', collectedAt: '2026-10-06T10:00:00' }, {}],
      [{ status: 'IN_PROGRESS', mode: 'SALE' }, {}], [{ status: 'IN_PROGRESS' }, { managementOnly: true }],
    ] as const) {
      mount(session as Record<string, unknown>, extra);
      await waitFor(() => expect(screen.queryByTestId('counter-strip-cancel') ?? screen.queryByTestId('counter-strip-dismiss') ?? document.body).toBeTruthy());
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByTestId('counter-strip-ipad-bypass'), JSON.stringify(session)).toBeNull();
      cleanup();
    }
  });

  it('保存前: 記録して受付を畳み、保存後に監査行を足すよう知らせる（slipRecorded=false）。API へは slipId なしで送る', async () => {
    const { onDismiss, onIpadBypassed } = mount({ status: 'IN_PROGRESS' });
    await go();
    await waitFor(() => expect(state.bypass).toHaveBeenCalledWith('s1', 'IPAD_UNAVAILABLE', '', null));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledTimes(1));
    expect(onIpadBypassed).toHaveBeenCalledWith({ reason: 'IPAD_UNAVAILABLE', note: '', slipRecorded: false });
    expect(toast.success).toHaveBeenCalledWith('記録しました。伝票を保存すると、伝票番号つきで監査ログに残します');
  });

  it('保存済み: slipId を付けて送り、slipRecorded=true（後で足す必要が無い）', async () => {
    const { onDismiss, onIpadBypassed } = mount({ status: 'IN_PROGRESS' }, { savedSlipId: 87 });
    await go();
    await waitFor(() => expect(state.bypass).toHaveBeenCalledWith('s1', 'IPAD_UNAVAILABLE', '', 87));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledTimes(1));
    expect(onIpadBypassed).toHaveBeenCalledWith({ reason: 'IPAD_UNAVAILABLE', note: '', slipRecorded: true });
  });

  it('失敗したら畳まず、窓も閉じない（操作員が直して再送できる）', async () => {
    state.bypass = vi.fn(async () => { throw new Error('boom'); });
    const { onDismiss, onIpadBypassed } = mount({ status: 'IN_PROGRESS' });
    await go();
    await waitFor(() => expect(state.bypass).toHaveBeenCalled());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onIpadBypassed).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-ipad-bypass')).toBeTruthy();
  });
});
