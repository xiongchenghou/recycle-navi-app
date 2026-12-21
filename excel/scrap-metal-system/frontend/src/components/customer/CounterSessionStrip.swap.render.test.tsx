// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CounterCustomerSwap } from '../../utils/counterCustomerSwap';

/**
 * 取り消さずにお客様を切り替える釦（大王 2026-12-21「换客人不用取消重来」）。
 * PC では受付中の 3 つの釦と<b>同じ枠に 1 つだけ</b>出る（枠へ足さない・最高指示 111）。暂停・取消は「更多」に残る。
 */
const api = vi.hoisted(() => ({ session: {} as Record<string, unknown>, cancel: vi.fn(async () => ({})) }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: api.cancel, collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: vi.fn(), closeCounterIpad: vi.fn(), transcribeCounterOperatorDeclaration: vi.fn(),
  getCounterSession: vi.fn(async () => api.session),
  getCounterSignature: vi.fn(async () => null),
  getCounterManualDeclaration: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';

const base = { id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', signedAt: null, collectedAt: null, intakeId: null,
  submittedJson: '{}', displayJson: '{"mode":"PURCHASE"}', deviceOnline: true, deviceSoundArmed: true };
const customer: CounterCustomerSwap = { reason: 'CUSTOMER', from: '架空商店', to: '架空 花子' };

function mount(swap: CounterCustomerSwap | null, { session = {}, busy = false, zone = true, compact = true } = {}) {
  api.session = { ...base, ...session };
  const more = document.createElement('div'); document.body.appendChild(more);
  const primary = document.createElement('span'); document.body.appendChild(primary);
  const onSwap = vi.fn();
  const place = zone ? { zoneLayout: true, actionsHost: more, primaryHost: primary } : {};
  render(<CounterSessionStrip sessionId="s1" who="架空" compact={compact} {...place} swap={swap && { ...swap, busy, onSwap }}
    onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} onOperatorCancel={vi.fn()} onPickIdExit={vi.fn(async () => undefined)} slipFinished={false} />);
  return { more, primary, onSwap };
}

beforeEach(() => { useLayoutStore.setState({ locale: 'zh-CN' }); vi.clearAllMocks(); });
afterEach(() => { cleanup(); document.body.innerHTML = ''; });

describe('取り消さずに切り替える釦', () => {
  it('🔴 PC: 3 つの釦の枠に「換成 ○○」1 つだけが出て、押せば切り替えへ進む（取消は飛ばない）', async () => {
    const { primary, more, onSwap } = mount(customer);
    const button = await waitFor(() => within(primary).getByTestId('zone-swap'));
    expect(button.textContent).toBe('换成 架空 花子');
    expect(button.className).toContain('entry-zone-c__primary-btn');
    expect(primary.children, '枠の中は 1 つだけ（足して他を縮めない）').toHaveLength(1);
    expect(button.getAttribute('title')).toContain('iPad 上还是「架空商店」');
    fireEvent.click(button);
    expect(onSwap).toHaveBeenCalledOnce();
    expect(api.cancel).not.toHaveBeenCalled();
    // 取消・暂停は「更多」から消えない
    expect(more.querySelector('[data-testid="counter-strip-cancel"]')).toBeTruthy();
    expect(more.querySelector('[data-testid="counter-strip-suspend"]')).toBeTruthy();
    expect(more.querySelector('[data-testid="counter-strip-swap"]'), 'PC では二重に出さない').toBeNull();
  });

  it('名前が長くても「換成」は省略されない（省略するのは名前だけ）', async () => {
    const { primary } = mount({ ...customer, to: '架空'.repeat(20) });
    const button = await waitFor(() => within(primary).getByTestId('zone-swap'));
    const [head, name] = Array.from(button.querySelectorAll('span'));
    expect(head.textContent).toBe('换成 '); expect(head.className).toContain('shrink-0');
    expect(name.className).toContain('truncate'); expect(name.className).toContain('min-w-0');
    expect(button.getAttribute('title')).toContain('架空'.repeat(20));
  });

  it.each([['ja-JP', '架空 花子 様に切替', '法人に切替'], ['zh-CN', '换成 架空 花子', '改成法人'], ['en-US', 'Switch to 架空 花子', 'Switch to Company']] as const)(
    '%s の字', async (locale, person, kind) => {
      useLayoutStore.setState({ locale });
      const first = mount(customer);
      expect((await waitFor(() => within(first.primary).getByTestId('zone-swap'))).textContent).toBe(person);
      cleanup(); document.body.innerHTML = '';
      const second = mount({ reason: 'KIND', from: '架空 花子', to: 'CORPORATE' });
      expect((await waitFor(() => within(second.primary).getByTestId('zone-swap'))).textContent).toBe(kind);
    });

  it('勧めるものが無ければ、今までどおり 3 つの釦', async () => {
    const { primary } = mount(null);
    await waitFor(() => within(primary).getByTestId('zone-trio'));
    expect(within(primary).queryByTestId('zone-swap')).toBeNull();
  });

  it('送っている間は押せない（二度押しで 2 件起こさない）', async () => {
    const { primary, onSwap } = mount(customer, { busy: true });
    const button = await waitFor(() => within(primary).getByTestId('zone-swap')) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onSwap).not.toHaveBeenCalled();
  });

  it('iPad が応答していない時は、その知らせを優先する（切り替えの釦で隠さない）', async () => {
    const { primary } = mount(customer, { session: { deviceOnline: false } });
    await waitFor(() => expect(primary.textContent).not.toBe(''));
    expect(within(primary).queryByTestId('zone-swap')).toBeNull();
  });

  it('🔴 手機（区の外）: 状態の釦と同じ枠に入れ替わる —— 行を足さず、下の釦を 1px も動かさない（最高指示 111）', async () => {
    const plain = mount(null, { zone: false });
    await waitFor(() => screen.getByTestId('counter-strip-details-open'));
    const before = [...screen.getByTestId('counter-strip-actions').children].map(e => (e as HTMLElement).dataset.testid);
    const box = screen.getByTestId('counter-strip-details-open');
    const seat = [...box.parentElement!.children].indexOf(box);
    cleanup(); plain.more.remove(); plain.primary.remove();

    const { onSwap } = mount(customer, { zone: false });
    const button = await waitFor(() => screen.getByTestId('counter-strip-swap'));
    expect(button.textContent).toBe('换成 架空 花子');
    expect(screen.queryByTestId('counter-strip-details-open'), '二つ並べると行が増える').toBeNull();
    expect([...button.parentElement!.children].indexOf(button)).toBe(seat);
    expect(button.className.split(' ')).toContain('entry-status-button');
    expect([...screen.getByTestId('counter-strip-actions').children].map(e => (e as HTMLElement).dataset.testid)).toEqual(before);
    fireEvent.click(button);
    expect(onSwap).toHaveBeenCalledOnce();
  });

  it('手機で帯の中身を広げている場面（証件の候補など）は、釦の並びの最後に出す', async () => {
    mount(customer, { zone: false, compact: false });
    const button = await waitFor(() => screen.getByTestId('counter-strip-swap'));
    expect(button.closest('[data-testid="counter-strip-actions"]')).toBeTruthy();
    expect(button.className).toContain('order-last');
  });
});
