// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useNoIdCueStore } from '../../stores/useNoIdCueStore';

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: vi.fn(), transcribeCounterOperatorDeclaration: vi.fn(),
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';

/**
 * 「証明書がない」の札（Layout）で選ばれた道を、その受付の受付条が受け取って送る（大王 2026-10-17 草稿 v2）。
 * 送り方は「拿不出证件」の窓と同じ onPickIdExit 1 本。
 */
const base = { id: 's1', step: 'IDENTITY', status: 'IN_PROGRESS', signedAt: null, collectedAt: null, intakeId: 7, idDocumentRead: false,
  submittedJson: '{}', displayJson: '{"mode":"PURCHASE","idExitRequestedAt":"2026-10-17T10:42:00"}' };

function mount(props: { managementOnly?: boolean; sessionId?: string } = {}) {
  const pick = vi.fn(async () => undefined);
  const reuse = vi.fn();
  state.session = { ...base, id: props.sessionId ?? 's1' };
  render(<CounterSessionStrip sessionId={props.sessionId ?? 's1'} who="架空" managementOnly={props.managementOnly}
    onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} slipFinished={false}
    onPickIdExit={pick} onUseStoredCopy={reuse} />);
  return { pick, reuse };
}
const choose = (sessionId: string, action: 'STORED_COPY' | 'CUSTOMER_INPUT' | 'OPERATOR_INPUT' | 'RETRY') =>
  act(() => { useNoIdCueStore.getState().choose(sessionId, action); });

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useNoIdCueStore.setState({ cards: [], dismissed: new Set(), soundLocked: false, pending: null });
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('受付条が札の道を受け取る', () => {
  it('客が書く → onPickIdExit(CUSTOMER_INPUT) を 1 回だけ', async () => {
    const { pick } = mount();
    await screen.findByTestId('counter-strip-notice-id-exit-requested');
    choose('s1', 'CUSTOMER_INPUT');
    await waitFor(() => expect(pick).toHaveBeenCalledWith('CUSTOMER_INPUT'));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(useNoIdCueStore.getState().pending).toBeNull();
  });

  it('代わりに打つ → onPickIdExit(OPERATOR_INPUT)', async () => {
    const { pick } = mount();
    await screen.findByTestId('counter-strip-notice-id-exit-requested');
    choose('s1', 'OPERATOR_INPUT');
    await waitFor(() => expect(pick).toHaveBeenCalledWith('OPERATOR_INPUT'));
  });

  it('前回の写しを使う → 親に旧写しの帯を出し直させる（道は送らない）', async () => {
    const { pick, reuse } = mount();
    await screen.findByTestId('counter-strip-notice-id-exit-requested');
    choose('s1', 'STORED_COPY');
    await waitFor(() => expect(reuse).toHaveBeenCalledTimes(1));
    expect(pick).not.toHaveBeenCalled();
  });

  it('別の受付への頼みは受け取らない・管理専用の帯も受け取らない', async () => {
    const { pick } = mount();
    await screen.findByTestId('counter-strip-notice-id-exit-requested');
    choose('s2', 'CUSTOMER_INPUT');
    await new Promise((r) => setTimeout(r, 30));
    expect(pick).not.toHaveBeenCalled();
    expect(useNoIdCueStore.getState().pending).toMatchObject({ sessionId: 's2' });
    cleanup();

    useNoIdCueStore.setState({ pending: null });
    const second = mount({ managementOnly: true });
    await new Promise((r) => setTimeout(r, 30));
    choose('s1', 'CUSTOMER_INPUT');
    await new Promise((r) => setTimeout(r, 30));
    expect(second.pick).not.toHaveBeenCalled();
  });

  it('跳んだ先の受付条が後から出てきても、置かれていた頼みを受け取る', async () => {
    choose('s1', 'CUSTOMER_INPUT');
    const { pick } = mount();
    await waitFor(() => expect(pick).toHaveBeenCalledWith('CUSTOMER_INPUT'));
  });
});
