// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

/**
 * 🔴 受付中の主釦の位置（D 草稿 v6・大王 2026-10-23「按第 6 版改」）。
 * 「交给 OCR」を押した後、主釦の枠は<b>同じ大きさのまま</b>3 つの大きい釦（看画面／暂停／取消）に置き換わる。
 * 以前は枠の中へ「画面を見る」をもう 1 つ足して主釦を半分の高さに潰していた（最高指示 111 の違反）。
 * 取消の確認は浮層（absolute）で、行を足さない。暂停は確認なしで即。
 */
const api = vi.hoisted(() => ({
  session: {} as Record<string, unknown>,
  suspend: vi.fn(async () => ({})),
  cancel: vi.fn(async () => ({})),
}));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: api.cancel, collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: api.suspend,
  recordIpadUnavailable: vi.fn(), closeCounterIpad: vi.fn(), transcribeCounterOperatorDeclaration: vi.fn(),
  getCounterSession: vi.fn(async () => api.session),
  getCounterSignature: vi.fn(async () => null),
  getCounterManualDeclaration: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';

const base = { id: 's1', step: 'IDENTITY', status: 'IN_PROGRESS', signedAt: null, collectedAt: null, intakeId: null,
  submittedJson: '{}', displayJson: '{"mode":"PURCHASE"}', deviceOnline: true, deviceSoundArmed: true };

function mount(session: Record<string, unknown> = {}) {
  api.session = { ...base, ...session };
  const more = document.createElement('div'); document.body.appendChild(more);
  const primary = document.createElement('span'); document.body.appendChild(primary);
  const onDismiss = vi.fn();
  const onOperatorCancel = vi.fn();
  render(<CounterSessionStrip sessionId="s1" who="架空" compact zoneLayout actionsHost={more} primaryHost={primary}
    onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={onDismiss} onOperatorCancel={onOperatorCancel} onPickIdExit={vi.fn(async () => undefined)} slipFinished={false} />);
  return { more, primary, onDismiss, onOperatorCancel };
}

beforeEach(() => { useLayoutStore.setState({ locale: 'zh-CN' }); vi.clearAllMocks(); });
afterEach(() => { cleanup(); document.body.innerHTML = ''; });

describe('受付中の主釦の位置: 看画面／暂停／取消の 3 つ', () => {
  it('受付が走っている間、主釦の位置に 3 つの釦が並ぶ（枠の他の物は CSS の :has で隠れる）', async () => {
    const { primary } = mount();
    const trio = await waitFor(() => within(primary).getByTestId('zone-trio'));
    expect(trio.className).toContain('entry-zone-c__trio');
    // 区 375px（大王 2026-11-24 問答卡 A 黄金比）で字を切らないよう釦の字は短く、全文は title（鼠标提示）に残す
    const watch = within(trio).getByTestId('zone-trio-watch');
    expect(watch.textContent).toContain('看 iPad');
    expect(watch.textContent).not.toContain('画面');
    expect(watch.getAttribute('title')).toBe('在新窗口打开客人此刻在 OCR 上看到的画面');
    // 10-25 大王「恶心之极」: 2 段目の「● OCR 受付中」をやめ、3 つとも SVG の絵＋1 行の字（字体の ▣⏸✕ を使わない）
    for (const id of ['zone-trio-watch', 'zone-trio-suspend', 'zone-trio-cancel']) {
      const b = within(trio).getByTestId(id);
      expect(b.querySelector('small')).toBeNull();
      expect(b.querySelector('svg')).not.toBeNull();
      expect(b.textContent).not.toMatch(/[▣●⏸✕]/u);
    }
    expect(within(trio).getByTestId('zone-trio-watch').textContent).not.toContain('受付中');
    expect(within(trio).getByTestId('zone-trio-suspend').textContent).toContain('暂停');
    expect(within(trio).getByTestId('zone-trio-cancel').textContent).toContain('取消');
  });

  it('「更多」の中の暂停・取消は残す（よく使う物を前へ出しただけ）', async () => {
    const { more } = mount();
    await waitFor(() => expect(more.querySelector('[data-testid="counter-strip-suspend"]')).toBeTruthy());
    expect(more.querySelector('[data-testid="counter-strip-cancel"]')).toBeTruthy();
  });

  it('暂停は確認なしで即', async () => {
    const { primary } = mount();
    fireEvent.click(await waitFor(() => within(primary).getByTestId('zone-trio-suspend')));
    await waitFor(() => expect(api.suspend).toHaveBeenCalledWith('s1'));
  });

  it('🔴 取消を押した時点で親へ知らせる（待っている保存を止める）。通れば done、送れなければ failed で畳まない', async () => {
    const { primary, onDismiss, onOperatorCancel } = mount();
    const press = async () => {
      fireEvent.click(await waitFor(() => within(primary).getByTestId('zone-trio-cancel')));
      fireEvent.click(within(primary).getByTestId('zone-trio-cancel-yes'));
    };
    api.cancel.mockRejectedValueOnce(new Error('synthetic offline'));
    await press();
    await waitFor(() => expect(onOperatorCancel.mock.calls).toEqual([['s1', 'start'], ['s1', 'failed']]));
    expect(onDismiss).not.toHaveBeenCalled();
    await waitFor(() => expect((within(primary).getByTestId('zone-trio-cancel') as HTMLButtonElement).disabled).toBe(false));
    onOperatorCancel.mockClear();
    let finish!: () => void;
    api.cancel.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({}); }));
    await press();
    await waitFor(() => expect(onOperatorCancel.mock.calls).toEqual([['s1', 'start']]));
    finish();
    await waitFor(() => expect(onOperatorCancel.mock.calls).toEqual([['s1', 'start'], ['s1', 'done']]));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledTimes(1));
  });

  it('取消は浮層で確かめる（行を足さない）→「确定取消」で取消・「返回」で閉じる', async () => {
    const { primary, onDismiss } = mount();
    fireEvent.click(await waitFor(() => within(primary).getByTestId('zone-trio-cancel')));
    const pop = within(primary).getByTestId('zone-trio-cancel-confirm');
    expect(pop.className.split(/\s+/), '確認は浮層（下を押し下げない）').toContain('absolute');
    expect(pop.textContent).toContain('取消这一单接待');
    fireEvent.click(within(pop).getByTestId('zone-trio-cancel-no'));
    expect(within(primary).queryByTestId('zone-trio-cancel-confirm')).toBeNull();
    expect(api.cancel).not.toHaveBeenCalled();

    fireEvent.click(within(primary).getByTestId('zone-trio-cancel'));
    fireEvent.click(within(primary).getByTestId('zone-trio-cancel-yes'));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('s1', 'PC_CANCEL_ZONE'));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
  });

  it('取消の浮層は外を押すと閉じる', async () => {
    const { primary } = mount();
    fireEvent.click(await waitFor(() => within(primary).getByTestId('zone-trio-cancel')));
    expect(within(primary).getByTestId('zone-trio-cancel-confirm')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(within(primary).queryByTestId('zone-trio-cancel-confirm')).toBeNull();
  });

  it('暂停中は 3 つを出さず「接着上次」（主釦は 1 つ）', async () => {
    const { primary } = mount({ status: 'SUSPENDED' });
    await waitFor(() => expect(within(primary).getByTestId('counter-strip-resume')).toBeTruthy());
    expect(screen.queryByTestId('zone-trio')).toBeNull();
  });
});
