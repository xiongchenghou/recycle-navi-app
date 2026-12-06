// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

/**
 * 🔴 PC（zoneLayout）では受付条の根が `hidden`（display:none）。操作釦は「更多」へ portal されるが、
 * 釦が開く窓を根の中に描くと<b>開いても 0×0 で見えない</b>（2026-10-23 大王「拿不出证件一直没有任何反应」・本地で実測）。
 * 「拿不出证件」「OCR 无法使用，不签名继续」「代为输入」の 3 つが該当した。窓は body へ portal する。
 * 既存の各テストは zoneLayout を使わない（手機の形）ので、この落点を守れていなかった。
 */
const state = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: vi.fn(), closeCounterIpad: vi.fn(), transcribeCounterOperatorDeclaration: vi.fn(),
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null),
  getCounterManualDeclaration: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';

const base = { id: 's1', step: 'IDENTITY', status: 'IN_PROGRESS', signedAt: null, collectedAt: null, intakeId: null,
  submittedJson: '{}', displayJson: '{"mode":"PURCHASE"}', deviceOnline: true, deviceSoundArmed: true };

function mount(session: Record<string, unknown>) {
  state.session = { ...base, ...session };
  const host = document.createElement('div'); document.body.appendChild(host);
  render(<CounterSessionStrip sessionId="s1" who="架空" compact zoneLayout actionsHost={host}
    onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} onPickIdExit={vi.fn(async () => undefined)} slipFinished={false} />);
  return host;
}

/** 窓が出て、しかも display:none の帯の根の外に居ること */
async function expectVisibleDialog(testId: string) {
  const dialog = await screen.findByTestId(testId);
  const strip = screen.getByTestId('counter-strip');
  expect(strip.className.split(/\s+/), '前提: PC の帯の根は hidden').toContain('hidden');
  expect(strip.contains(dialog), `${testId} が display:none の帯の中に描かれている`).toBe(false);
}

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); vi.clearAllMocks(); });
afterEach(() => { cleanup(); document.body.innerHTML = ''; });

describe('受付条 zoneLayout: 「更多」の釦が開く窓は見える所（body）に出る', () => {
  it('拿不出证件 → 出口の一覧', async () => {
    const host = mount({});
    await waitFor(() => expect(host.querySelector('[data-testid="counter-strip-id-exit"]')).toBeTruthy());
    fireEvent.click(host.querySelector('[data-testid="counter-strip-id-exit"]')!);
    await expectVisibleDialog('counter-idexit-retry');
  });

  it('OCR 无法使用，不签名继续 → 理由の窓', async () => {
    const host = mount({ step: 'PROFILE' });
    await waitFor(() => expect(host.querySelector('[data-testid="counter-strip-ipad-bypass"]')).toBeTruthy());
    fireEvent.click(host.querySelector('[data-testid="counter-strip-ipad-bypass"]')!);
    await expectVisibleDialog('counter-ipad-bypass');
  });

  it('代为输入 → 入力の窓', async () => {
    const host = mount({ step: 'PROFILE', displayJson: '{"idExitRoute":"OPERATOR_INPUT","mode":"PURCHASE"}' });
    await waitFor(() => expect(host.querySelector('[data-testid="counter-strip-operator-input"]')).toBeTruthy());
    fireEvent.click(host.querySelector('[data-testid="counter-strip-operator-input"]')!);
    await expectVisibleDialog('counter-operator-input-name');
  });
});
