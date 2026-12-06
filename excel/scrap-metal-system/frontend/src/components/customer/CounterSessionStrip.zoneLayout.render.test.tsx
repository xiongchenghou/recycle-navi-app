// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: vi.fn(), closeCounterIpad: vi.fn(),
  getCounterSession: vi.fn(async () => state.session),
  // 署名の小図が出る（署名済みの受付）
  getCounterSignature: vi.fn(async () => ({ meta: { sessionId: 's1', hasPressure: false }, pngBase64: 'AAAA' })),
  // お客様確認の帯が出る（明細は送信済み・客はまだ確認していない）
  getCounterDetailConfirmation: vi.fn(async () => ''),
  getCounterDetailConfirmationSignature: vi.fn(async () => ''),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
const warn = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: warn, info: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';

const signed = { id: 's1', step: 'DETAILS', status: 'IN_PROGRESS', signedAt: '2026-10-08T10:00:00', collectedAt: null,
  submittedJson: '{}', details: { rev: 'r1', total: 1000 }, deviceOnline: true, deviceSoundArmed: true };
const cancelled = { id: 's1', step: 'PROFILE', status: 'CANCELLED', cancelReason: 'OPERATOR', submittedJson: '{}', deviceOnline: true, deviceSoundArmed: true };

function mount(opts: { zoneLayout: boolean; host: HTMLElement; compact?: boolean; managementOnly?: boolean; primaryHost?: HTMLElement | null; autoCollectHold?: boolean }) {
  return render(<CounterSessionStrip sessionId="s1" who="架空" compact={opts.compact} zoneLayout={opts.zoneLayout} managementOnly={opts.managementOnly}
    actionsHost={opts.host} primaryHost={opts.primaryHost} autoCollectHold={opts.autoCollectHold} onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} onPickIdExit={vi.fn()} slipFinished={false} />);
}
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); vi.clearAllMocks(); });
afterEach(cleanup);

const EXTRAS_SIGNED = ['counter-confirm-bar', 'counter-strip-signature'];

describe('受付条 zoneLayout: 帯に居座る物（確認帯・署名の小図・閉じる）の落点（客人確認の区の固定高・D v4）', () => {
  it('zoneLayout=true: 確認帯と署名の小図は actionsHost（更多）の中に出て、帯の中には出ない', async () => {
    state.session = { ...signed };
    const host = document.createElement('div'); document.body.appendChild(host);
    const { container } = mount({ zoneLayout: true, host });
    await waitFor(() => expect(host.querySelector('[data-testid="counter-strip-signature"]')).toBeTruthy());
    for (const id of EXTRAS_SIGNED) {
      expect(host.querySelector(`[data-testid="${id}"]`), id).toBeTruthy();
      expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    }
    host.remove();
  });

  it('zoneLayout=false（手機・従来）: 確認帯と署名の小図は帯の中に留まり、host へは行かない', async () => {
    state.session = { ...signed };
    const host = document.createElement('div'); document.body.appendChild(host);
    const { container } = mount({ zoneLayout: false, host });
    await waitFor(() => expect(container.querySelector('[data-testid="counter-strip-signature"]')).toBeTruthy());
    for (const id of EXTRAS_SIGNED) {
      expect(container.querySelector(`[data-testid="${id}"]`), id).toBeTruthy();
      expect(host.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    }
    host.remove();
  });

  it('「閉じる」（済んだ受付を畳む）も同じ: zoneLayout=true は host の中、false は帯の中', async () => {
    state.session = { ...cancelled };
    const hostA = document.createElement('div'); document.body.appendChild(hostA);
    const a = mount({ zoneLayout: true, host: hostA });
    await waitFor(() => expect(hostA.querySelector('[data-testid="counter-strip-dismiss"]')).toBeTruthy());
    expect(a.container.querySelector('[data-testid="counter-strip-dismiss"]')).toBeNull();
    cleanup(); hostA.remove();
    const hostB = document.createElement('div'); document.body.appendChild(hostB);
    const b = mount({ zoneLayout: false, host: hostB });
    await waitFor(() => expect(b.container.querySelector('[data-testid="counter-strip-dismiss"]')).toBeTruthy());
    expect(hostB.querySelector('[data-testid="counter-strip-dismiss"]')).toBeNull();
    hostB.remove();
  });
});

describe('受付条 zoneLayout: 文字の枠は置かず、状態は主釦が担う（大王 2026-10-08 最終指示）', () => {
  const hostEl = () => { const h = document.createElement('div'); document.body.appendChild(h); return h; };
  const primary = () => { const h = hostEl(); return h; };

  it('応答していない: 主釦が「詳細を開く」釦に変わり（字は主釦に載る）、帯そのものは隠れ、toast で 1 回知らせる', async () => {
    state.session = { id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', submittedJson: '{}', deviceOnline: false, deviceSoundArmed: true };
    const ph = primary();
    mount({ zoneLayout: true, host: hostEl(), primaryHost: ph, compact: true });
    const btn = await screen.findByTestId('counter-strip-details-open');
    expect(ph.contains(btn)).toBe(true);
    expect(btn.textContent).toContain('OCR の接続を確認');
    expect(screen.getByTestId('counter-strip').classList.contains('hidden')).toBe(true);
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('iPad が応答していません'), expect.anything()));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('🔴 署名が伝票に載らない（managementOnly）警告は主釦が担う（A 審 #660 P1・黙らせない）', async () => {
    state.session = { id: 's1', step: 'DETAILS', status: 'COMPLETED', submittedJson: '{}', deviceOnline: true, deviceSoundArmed: true, signedAt: '2026-10-08T10:00:00' };
    const ph = primary();
    mount({ zoneLayout: true, host: hostEl(), primaryHost: ph, compact: true, managementOnly: true });
    const btn = await screen.findByTestId('counter-strip-details-open');
    expect(ph.contains(btn)).toBe(true);
    expect(btn.textContent).toContain('受付を見る');
    await waitFor(() => expect(warn).toHaveBeenCalled());
  });

  // D 草稿 v6（2026-10-23）: 普段の進行中は主釦の位置が「看画面／暂停／取消」の 3 つになる（注意の色の主釦・詳細は出さない）
  it('進行中で手を動かす必要が無い（音が出ない・普段）: 主釦の位置は 3 つの釦だけ・帯は隠れ・toast も出ない', async () => {
    for (const armed of [false, true]) {
      cleanup(); warn.mockClear();
      state.session = { id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', submittedJson: '{}', deviceOnline: true, deviceSoundArmed: armed };
      const ph = primary();
      mount({ zoneLayout: true, host: hostEl(), primaryHost: ph, compact: true });
      const root = await screen.findByTestId('counter-strip');
      expect(root.classList.contains('hidden')).toBe(true);
      expect(ph.querySelector('[data-testid="zone-trio"]')).toBeTruthy();
      expect(ph.querySelector('.entry-zone-c__primary-btn')).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    }
  });

  it('手で受け取る場面（HOLD＝人に見せる異常）だけ主釦が「受け取る」になる', async () => {
    state.session = { id: 's1', step: 'DONE', status: 'COMPLETED', submittedJson: '{}', submittedAt: '2026-10-08T10:00:00', signedAt: '2026-10-08T10:00:00', collectedAt: null, deviceOnline: true, deviceSoundArmed: true };
    const ph = primary();
    mount({ zoneLayout: true, host: hostEl(), primaryHost: ph, compact: true, autoCollectHold: true });
    const btn = await screen.findByTestId('counter-strip-collect');
    expect(ph.contains(btn)).toBe(true);
    expect(btn.className).toContain('entry-zone-c__primary-btn');
  });

  it('🔴 自動で受け取る場面は緑の「収下」を主釦にしない（待ち表示のみ）。手動の収下は「更多」へ', async () => {
    state.session = { id: 's1', step: 'DONE', status: 'IN_PROGRESS', submittedJson: '{}', signedAt: '2026-10-08T10:00:00', collectedAt: null, partyProfileConfirmed: true, deviceOnline: true, deviceSoundArmed: true };
    const ph = primary(); const more = hostEl();
    mount({ zoneLayout: true, host: more, primaryHost: ph, compact: true });
    expect(await screen.findByTestId('counter-strip-collect-pending')).toBeTruthy();
    expect(ph.querySelector('[data-testid="counter-strip-collect"]')).toBeNull();
    expect((ph.querySelector('[data-testid="counter-strip-collect-pending"]') as HTMLButtonElement).disabled).toBe(true);
    expect(more.querySelector('[data-testid="counter-strip-collect-manual"]')).toBeTruthy();
  });

  it('非区（手機・従来）は帯の中に警告の文と手当てが出る', async () => {
    state.session = { id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', submittedJson: '{}', deviceOnline: false, deviceSoundArmed: true };
    mount({ zoneLayout: false, host: hostEl(), compact: false });
    const alert = await screen.findByTestId('counter-strip-device-offline');
    expect(alert.textContent).toContain('iPad が応答していません');
    expect(alert.textContent).toContain('この受付は残っています');
  });
});
