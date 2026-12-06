// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

const session = {
  id: 's1', status: 'COMPLETED', step: 'DONE', signedAt: '2026-09-26T10:00:00',
  collectedAt: '2026-09-26T10:01:00', submittedJson: '{}',
};
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  getCounterSession: vi.fn(async () => session),
  getCounterSignature: vi.fn(async () => ({
    meta: { id: 'g', sessionId: 's1', imageWidth: 10, imageHeight: 10, pointCount: 3, strokeCount: 1, hasPressure: false },
    pngBase64: 'AAAA',
  })),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));

import CounterSessionStrip from './CounterSessionStrip';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

/**
 * BOARD #40（Q-20260926-01/02/07・大王 2026-09-26）: 伝票が済んだら受付条の「閉じる」「身分証が出せない」を引っ込める。
 * 署名の小図は押すと大きく見られる（証件の小図と同じ形）。
 */
const strip = (slipFinished: boolean) => render(
  <CounterSessionStrip sessionId="s1" who="架空" savedSlipId={87} onCollected={vi.fn()} onSessionRead={vi.fn()}
    onDismiss={vi.fn()} onPickIdExit={vi.fn()} slipFinished={slipFinished} />,
);

describe('受付条: 伝票が済んだら引っ込める', () => {
  it('compact signature remains directly visible and opens the original without collecting or dismissing', async () => {
    const collected = vi.fn(), dismissed = vi.fn();
    render(<CounterSessionStrip compact sessionId="s1" who="架空" savedSlipId={87}
      onCollected={collected} onDismiss={dismissed} slipFinished />);
    const signatureTrigger = await screen.findByTestId('counter-strip-signature-thumb');
    expect(signatureTrigger.querySelector('img')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    signatureTrigger.focus(); fireEvent.click(signatureTrigger);
    expect(screen.getByRole('dialog', { name: 'お客様の署名' })).toBeTruthy();
    expect(screen.getByTestId('counter-strip-signature-large')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(signatureTrigger);
    expect(collected).not.toHaveBeenCalled(); expect(dismissed).not.toHaveBeenCalled();
    expect(screen.queryByTestId('counter-strip-dismiss')).toBeNull();
  });
  it('陽性対照: 済んでいなければ「閉じる」が出る（受け取り済みの受付では「身分証が出せない」は出さない・Q-20261006-08）', async () => {
    strip(false);
    await waitFor(() => expect(screen.getByTestId('counter-strip-dismiss')).toBeTruthy());
    expect(screen.queryByTestId('counter-strip-id-exit')).toBeNull();
  });

  it('🔴 済んだ伝票では 2 つとも出さない', async () => {
    strip(true);
    await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb')).toBeTruthy());
    expect(screen.queryByTestId('counter-strip-dismiss')).toBeNull();
    expect(screen.queryByTestId('counter-strip-id-exit')).toBeNull();
  });

  it('署名の小図を押すと大きく出る', async () => {
    strip(true);
    fireEvent.click(await screen.findByTestId('counter-strip-signature-thumb'));
    expect(await screen.findByTestId('counter-strip-signature-large')).toBeTruthy();
  });
});
