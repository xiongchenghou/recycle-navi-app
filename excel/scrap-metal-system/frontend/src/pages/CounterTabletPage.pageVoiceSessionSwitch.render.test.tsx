// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 🔴 次の客が来た最初の 1 描画で、前の客の頁の声を鳴らさない（2026-10-17 本地の連続受付で実測）。
 *
 * <p>受付が替わっても `step` は効果が回るまで前の客の値（DETAILS）のまま。その 1 描画で
 * 頁の声を決めると、新しい客のスキャン頁で「明細をご確認ください」（p17）が鳴っていた。
 * 2026-10-18 から最初の声はその頁の声（スキャン頁なら P03）なので、次の客の声は P03 ただ 1 つ。</p>
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(), confirmRegistration: vi.fn(),
  step: vi.fn(), declared: vi.fn(), capture: vi.fn(), signature: vi.fn(), confirm: vi.fn(), scanner: vi.fn(), cues: [] as string[], profileRenders: [] as string[] }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  selectCounterRegistration: api.select, confirmCounterRegistration: api.confirmRegistration,
  markCounterStep: api.step, saveCounterDeclared: api.declared,
  postCounterSignature: api.signature, confirmCounterSession: api.confirm }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: (active: boolean) => {
  api.scanner(active); return { videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: api.capture, open: vi.fn() };
} }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: (cue: string | null, scope: string) => { if (cue) api.cues.push(`${scope}:${cue}`); } }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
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

const session = (id: string, step: string, extra: object = {}) => ({ id, step, status: 'IN_PROGRESS', plateNo: '247', receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', items: [{ productName: '銅' }], ...extra }) });
const hang = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  api.cues.length = 0;
  api.profileRenders.length = 0;
  useLayoutStore.getState().setLocale('ja-JP');
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ companies: [], selection: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('受付が替わった最初の描画は前の客の頁の声を出さない', () => {
  it('🔴 明細の頁で終わった客の次の客に、スキャン頁で p17 を鳴らさない', async () => {
    // 1 本目は錠が外れると張り直される。2 本目で明細の頁の客、譲ったあと 3 本目で次の客
    api.poll.mockImplementationOnce(hang)
      .mockResolvedValueOnce({ session: session('first', 'DETAILS') })
      .mockResolvedValueOnce({ session: session('second', 'PROFILE') })
      .mockImplementation(hang);
    let release: (v: unknown) => void = () => {};
    api.current.mockImplementationOnce(() => new Promise(r => { release = r; })).mockImplementation(hang);
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.poll).toHaveBeenCalledTimes(1));
    fireEvent.pointerDown(window);
    await waitFor(() => expect(api.cues).toContain('first:p17'));   // 陽性対照: 明細の頁では p17 が鳴る
    await act(async () => { release({ session: null, ended: 'COMPLETED_NEXT', version: 'v2' }); });
    await waitFor(() => expect(document.querySelector('[data-testid="scan-face"]')).not.toBeNull());   // 次の客はスキャン頁
    // 次の客の最初の声はスキャン頁の P03 だけ（前の客の p17 を挟まない）
    await waitFor(() => expect(api.cues).toContain('second:p03'));
    // 帳簿は描画ごとに積む（同じ cue を 1 回だけ鳴らすのはフックの役目）ので、種類で数える
    expect([...new Set(api.cues.filter(c => c.startsWith('second:')))]).toEqual(['second:p03']);
  });

  it('🔴 確認頁で中断した客の次の客に、確認頁（ProfileFace）の声を鳴らさない', async () => {
    // 確認頁は自分で声を持つ（CounterFaces の ProfileFace）。最初の 1 描画は前の客の確認頁のまま
    // 新しい受付番号で描かれるので、頁の側でも黙らせないと次の客のスキャン頁で p10/p15 が鳴る
    api.poll.mockImplementationOnce(hang)
      .mockResolvedValueOnce({ session: session('first', 'PROFILE', { idExitRoute: 'CUSTOMER_INPUT' }) })   // 申告の道 = 読まずに確認頁へ
      .mockResolvedValueOnce({ session: session('second', 'PROFILE') })
      .mockImplementation(hang);
    let release: (v: unknown) => void = () => {};
    api.current.mockImplementationOnce(() => new Promise(r => { release = r; })).mockImplementation(hang);
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.poll).toHaveBeenCalledTimes(1));
    fireEvent.pointerDown(window);
    await waitFor(() => expect(api.profileRenders).toContain('first:live'));   // 陽性対照: 前の客の確認頁は声を出す
    await act(async () => { release({ session: null, ended: 'COMPLETED_NEXT', version: 'v2' }); });
    await waitFor(() => expect(document.querySelector('[data-testid="scan-face"]')).not.toBeNull());
    expect(api.profileRenders.filter(r => r === 'second:live')).toEqual([]);
  });
});
