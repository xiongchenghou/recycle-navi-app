// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, cancel: vi.fn() }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: (...a: unknown[]) => state.cancel(...a), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: vi.fn(),
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';

const base = { id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', signedAt: null, collectedAt: null, submittedJson: '{}' };
function mount(host?: HTMLElement | null) {
  state.session = { ...base };
  return render(<CounterSessionStrip sessionId="s1" who="架空" actionsHost={host} onCollected={vi.fn()}
    onSessionRead={vi.fn()} onDismiss={vi.fn()} onPickIdExit={vi.fn()} slipFinished={false} />);
}
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); vi.clearAllMocks(); state.cancel = vi.fn(async () => undefined); });
afterEach(cleanup);

describe('受付条: 操作釦は右の「お客様確認」区へ（大王 2026-10-07）', () => {
  it('actionsHost を渡すと、拿不出证件・中断・iPad 使えない・取消は host の中に出て、帯の中には出ない', async () => {
    const host = document.createElement('div'); document.body.appendChild(host);
    const { container } = mount(host);
    await waitFor(() => expect(host.querySelector('[data-testid="counter-strip-cancel"]')).toBeTruthy());
    for (const id of ['counter-strip-id-exit', 'counter-strip-suspend', 'counter-strip-ipad-bypass', 'counter-strip-cancel']) {
      expect(host.querySelector(`[data-testid="${id}"]`), id).toBeTruthy();
      expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    }
    host.remove();
  });

  it('host が未確定（null）の間は釦を出さず、渡さない（undefined）なら従来どおり帯の中に出る', async () => {
    mount(null);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('counter-strip-cancel')).toBeNull();
    cleanup();
    mount();
    expect(await screen.findByTestId('counter-strip-cancel')).toBeTruthy();
  });

  it('黄色の「音が出ない／iPad 停止」ブロックは出さない', async () => {
    state.session = { ...base, deviceOffline: true };
    mount();
    await screen.findByTestId('counter-strip-cancel');
    expect(screen.queryByTestId('counter-strip-sound-off')).toBeNull();
    expect(screen.queryByTestId('counter-strip-device-offline')).toBeNull();
  });

  it('取消の確認は釦の隣の浮層に出て、釦は消えず（行が増えない）、「戻る」で畳める', async () => {
    mount();
    const cancel = await screen.findByTestId('counter-strip-cancel');
    fireEvent.click(cancel);
    const confirm = screen.getByTestId('counter-strip-cancel-confirm');
    expect(screen.getByTestId('counter-strip-cancel')).toBe(cancel);
    expect(confirm.className).toContain('absolute');
    expect(screen.getByTestId('counter-strip-ipad-bypass')).toBeTruthy();
    fireEvent.click(screen.getByTestId('counter-strip-cancel-no'));
    expect(screen.queryByTestId('counter-strip-cancel-confirm')).toBeNull();
  });

  it('取消の「破棄」確定は、その受付だけを取り消す。戻るでは何も送らない', async () => {
    mount();
    fireEvent.click(await screen.findByTestId('counter-strip-cancel'));
    fireEvent.click(screen.getByTestId('counter-strip-cancel-no'));
    expect(state.cancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('counter-strip-cancel'));
    fireEvent.click(screen.getByTestId('counter-strip-cancel-yes'));
    await waitFor(() => expect(state.cancel).toHaveBeenCalledTimes(1));
    expect(state.cancel).toHaveBeenCalledWith('s1', 'PC_CANCEL_STRIP');
  });

  it('宛先の読み上げ文は、状態胶囊が畳まれていても DOM に在る（押した時点の宛先）', async () => {
    mount();
    await screen.findByTestId('counter-strip-cancel');
    expect(screen.getByTestId('counter-strip-who').textContent).toContain('架空');
  });
});
