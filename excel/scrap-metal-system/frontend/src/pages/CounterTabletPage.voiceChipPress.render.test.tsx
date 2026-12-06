// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 🔴 客が右上の札で押した向きは、サーバの印が一度でも変わったら捨てる（Codex #1867 指摘 1）。
 * 捨てずに持つと、PC が後で印を押した時の形へ戻した瞬間に、古い向きが蘇って札と声が PC の決定に逆らう。
 */
const api = vi.hoisted(() => ({ toggle: vi.fn(), poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(), confirmRegistration: vi.fn(),
  step: vi.fn(), declared: vi.fn(), capture: vi.fn(), signature: vi.fn(), confirm: vi.fn(), scanner: vi.fn(), camera: 'READY', cues: [] as string[], profileRenders: [] as string[] }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  selectCounterRegistration: api.select, confirmCounterRegistration: api.confirmRegistration,
  markCounterStep: api.step, saveCounterDeclared: api.declared,
  postCounterSignature: api.signature, confirmCounterSession: api.confirm }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: (active: boolean) => {
  api.scanner(active); return { videoRef: { current: null }, camera: api.camera, streamVerdict: null, capture: api.capture, open: vi.fn() };
} }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: (cue: string | null, scope: string) => { if (cue) api.cues.push(`${scope}:${cue}`); } }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceActions: ({ primary, back }: { primary: ReactNode; back: ReactNode }) => <div>{back}{primary}</div>,
  ScanFace: () => <div data-testid="scan-face">scanning</div>, WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: ({ sessionId, voiceSuspended }: { sessionId?: string; voiceSuspended?: boolean }) => {
    api.profileRenders.push(`${sessionId}:${voiceSuspended ? 'muted' : 'live'}`);
    return <div data-testid="profile-face">profile</div>;
  },
  DetailsFace: ({ items, total }: { items: { productName?: string }[]; total?: number }) =>
    <div data-testid="details-face"><span data-testid="details-count">{items.length}</span><span data-testid="details-total">{total ?? ''}</span></div>,
  SignatureFace: ({ onSubmit }: { onSubmit: (d: unknown) => void }) => <div data-testid="signature-face">
    <button data-testid="sign" onClick={() => onSubmit({ pngBase64: 'iVBORw0KGgo=', strokes: [], width: 10, height: 10,
      summary: { pointCount: 30, strokeCount: 2, durationMs: 900, hasPressure: false, inputKind: 'touch' } })}>sign</button>
  </div>,
}));
vi.mock('../api/counterVoiceCues', async importOriginal => ({ ...await importOriginal<object>(),
  toggleCustomerVoice: api.toggle, reportVoicePageSeen: () => Promise.resolve() }));
import CounterTabletPage from './CounterTabletPage';
import { useLayoutStore } from '../stores/useLayoutStore';

const session = (display: Record<string, unknown>) =>
  ({ id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', plateNo: '247', receptionMode: 'STANDARD', displayJson: JSON.stringify(display) });
const hang = () => new Promise<never>(() => {});
const chip = () => document.querySelector('[data-testid="counter-voice-chip"]');

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.getState().setLocale('ja-JP');
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ companies: [], selection: null });
  api.current.mockImplementation(hang);
  api.toggle.mockResolvedValue({ muted: true, remembered: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('iPad 音声札: 押した向きの寿命', () => {
  it('サーバの印が変わった後で元の形へ戻っても、押した向きは蘇らない', { timeout: 20000 }, async () => {
    const auto = { partyKind: 'INDIVIDUAL', voiceFamiliar: { muted: false, source: 'AUTO' } };
    const pcOn = { partyKind: 'INDIVIDUAL', voiceFamiliar: { muted: false, source: 'ONCE' } };
    const next: ((v: unknown) => void)[] = [];
    api.poll.mockImplementationOnce(hang).mockResolvedValueOnce({ session: session(auto) }).mockImplementation(hang);
    api.current.mockImplementation(() => new Promise(r => { next.push(r); }));   // 受付中の更新はこちらの口
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.poll).toHaveBeenCalledTimes(1));
    fireEvent.pointerDown(window);
    await waitFor(() => expect(chip()).not.toBeNull());
    expect(chip()?.getAttribute('data-muted')).toBe('false');

    fireEvent.click(chip()!);                                         // 客が「なし」
    await waitFor(() => expect(chip()?.getAttribute('data-muted')).toBe('true'));
    expect(api.toggle).toHaveBeenCalledWith('s1', true);

    await waitFor(() => expect(next.length).toBe(1), { timeout: 5000 });
    next[0]({ session: session(pcOn), idDocument: { status: 'NONE' }, version: 'v1' });
    await waitFor(() => expect(chip()?.getAttribute('data-muted')).toBe('false'), { timeout: 5000 });

    await waitFor(() => expect(next.length).toBe(2), { timeout: 5000 });
    next[1]({ session: session(auto), idDocument: { status: 'NONE' }, version: 'v2' });                              // PC が元の形へ戻した
    await waitFor(() => expect(next.length).toBe(3), { timeout: 5000 });
    expect(chip()?.getAttribute('data-muted')).toBe('false');         // 押した「なし」は蘇らない
  });
});
