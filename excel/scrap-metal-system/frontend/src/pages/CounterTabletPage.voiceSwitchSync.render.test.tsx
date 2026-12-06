// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 🔴 受付端末は会社設定の「OCR の音声案内」の開関を<b>実際に</b>拾う（大王 2026-10-19・#962 follow-up）。
 *
 * <p>`counterPageVoiceWiring.guard.test.ts` は原文の 1 行を読む守衛。ここは頁を描いて、
 * 開いたとき・受付が替わったときに端末の資格で `/counter-agent/voice-cues` を聞きに行き、
 * 返った句が黙ることを数える（呼び出しや hook の中身を外すと赤くなる）。</p>
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), declared: vi.fn(), cues: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.declared }));
vi.mock('../api/counterVoiceCues', async importOriginal => ({ ...await importOriginal<object>(), fetchAgentVoiceCues: api.cues }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'READY', streamVerdict: null, capture: vi.fn(), open: vi.fn() }) }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: () => {} }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: () => <div data-testid="scan-face">scanning</div>, WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: () => <div data-testid="details-face" />, SignatureFace: () => <div data-testid="signature-face" />,
}));
import CounterTabletPage from './CounterTabletPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import { isCounterVoiceCueOn, resetCounterVoiceSwitchesForTest } from '../utils/counterVoiceSwitches';

const hang = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  resetCounterVoiceSwitchesForTest();
  useLayoutStore.getState().setLocale('ja-JP');
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ companies: [], selection: null });
  api.current.mockImplementation(hang);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetCounterVoiceSwitchesForTest(); });

describe('受付頁が音声案内の開関を拾う', () => {
  it('🔴 開いたら聞きに行き、切られた句は黙る。受付が届いたら聞き直す', async () => {
    api.cues.mockResolvedValue({ disabled: ['p03'] });
    api.poll.mockImplementationOnce(hang)
      .mockResolvedValueOnce({ session: { id: 'std', step: 'PROFILE', status: 'IN_PROGRESS', plateNo: '247',
        receptionMode: 'STANDARD', displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL' }) } })
      .mockImplementation(hang);
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.cues).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isCounterVoiceCueOn('p03')).toBe(false));
    expect(isCounterVoiceCueOn('p04')).toBe(true);

    api.cues.mockResolvedValue({ disabled: [] });
    fireEvent.pointerDown(window);
    await waitFor(() => expect(document.querySelector('[data-testid="scan-face"]')).not.toBeNull());
    await waitFor(() => expect(api.cues).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isCounterVoiceCueOn('p03')).toBe(true));
  });
});
