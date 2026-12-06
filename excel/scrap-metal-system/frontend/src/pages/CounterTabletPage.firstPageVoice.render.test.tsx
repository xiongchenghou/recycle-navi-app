// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 🔴 PC が「OCR へ渡す」を押したら、<b>実際に最初に出た頁の声</b>が最初の声（大王 2026-10-18
 * 「交给 OCR 后真实出现哪个页面，用哪段配音」）。到着だけの挨拶（いらっしゃいませ）は鳴らさない。
 *
 * <p>首頁の道ごとに 1 例。数えるのは頁の声の帳簿（`useCounterPageVoice` へ渡った cue）の<b>先頭</b>。
 * 確認頁から始まる道は確認頁の内側が声を持つので、ここでは「受付頁は黙り、確認頁の声が生きている」を見て、
 * 声の中身は `counterPageCue.firstPage.test.ts` が数える。</p>
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(), confirmRegistration: vi.fn(),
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
import CounterTabletPage from './CounterTabletPage';
import { useLayoutStore } from '../stores/useLayoutStore';

const session = (id: string, step: string, display: Record<string, unknown>, extra: object = {}) =>
  ({ id, step, status: 'IN_PROGRESS', plateNo: '247', receptionMode: 'STANDARD', displayJson: JSON.stringify(display), ...extra });
const hang = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  api.camera = 'READY';
  api.cues.length = 0;
  api.profileRenders.length = 0;
  useLayoutStore.getState().setLocale('ja-JP');
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ companies: [], selection: null });
  api.current.mockImplementation(hang);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** 受付を 1 件届け、錠を外す（1 本目の問い合わせは錠が外れた時点で張り直されるので 2 本目で届かせる） */
async function deliver(s: object) {
  api.poll.mockImplementationOnce(hang).mockResolvedValueOnce({ session: s }).mockImplementation(hang);
  render(<CounterTabletPage />);
  await waitFor(() => expect(api.poll).toHaveBeenCalledTimes(1));
  fireEvent.pointerDown(window);
}
const firstCue = () => api.cues[0];

describe('最初の声 = 実際に最初に出た頁の声', () => {
  it('標準の買い（証明書を置く頁）→ P03', async () => {
    await deliver(session('std', 'PROFILE', { partyKind: 'INDIVIDUAL' }));
    await waitFor(() => expect(document.querySelector('[data-testid="scan-face"]')).not.toBeNull());
    await waitFor(() => expect(api.cues.length).toBeGreaterThan(0));
    expect(firstCue()).toBe('std:p03');
  });
  it('カメラが使えない（拒否）→ P07（P03 を先に言わない）', async () => {
    api.camera = 'DENIED';
    await deliver(session('cam', 'PROFILE', { partyKind: 'INDIVIDUAL' }));
    await waitFor(() => expect(api.cues.length).toBeGreaterThan(0));
    expect(firstCue()).toBe('cam:p07');
    expect(api.cues).not.toContain('cam:p03');
  });
  it('係員が代わりに打つ道（OPERATOR_INPUT）→ P08', async () => {
    await deliver(session('wait', 'PROFILE', { partyKind: 'INDIVIDUAL', idExitRoute: 'OPERATOR_INPUT' }));
    await waitFor(() => expect(api.cues.length).toBeGreaterThan(0));
    expect(firstCue()).toBe('wait:p08');
  });
  it('申告の道（CUSTOMER_INPUT）→ 確認頁から始まり、受付頁は黙って確認頁の声が生きている', async () => {
    await deliver(session('decl', 'PROFILE', { partyKind: 'INDIVIDUAL', idExitRoute: 'CUSTOMER_INPUT' }));
    await waitFor(() => expect(api.profileRenders).toContain('decl:live'));
    expect(document.querySelector('[data-testid="scan-face"]')).toBeNull();   // 置く頁は出ていない
    expect(api.cues.filter(c => c.startsWith('decl:'))).toEqual([]);         // P03 を言わない
  });
  it('法人の速い便（署名頁から）→ P16', async () => {
    await deliver(session('quick', 'SIGNATURE', { partyKind: 'CORPORATE', items: [{ productName: '銅' }] }, { receptionMode: 'CORPORATE_QUICK' }));
    await waitFor(() => expect(document.querySelector('[data-testid="signature-face"]')).not.toBeNull());
    await waitFor(() => expect(api.cues.length).toBeGreaterThan(0));
    expect(firstCue()).toBe('quick:p16');
  });
  it('販売（明細の頁から）→ S1。証明書を置いての声は言わない', async () => {
    await deliver(session('sale', 'DETAILS', { mode: 'SALE', items: [{ productName: '銅', amount: 1000 }], total: 1000 }));
    await waitFor(() => expect(api.cues.length).toBeGreaterThan(0));
    expect(firstCue()).toBe('sale:s1');
    expect(api.cues).not.toContain('sale:p03');
  });
});
