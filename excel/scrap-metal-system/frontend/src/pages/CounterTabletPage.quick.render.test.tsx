// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { CounterSignaturePayload, CurrentCounterSession } from '../api/counterAgent';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(), confirmRegistration: vi.fn(),
  step: vi.fn(), declared: vi.fn(), capture: vi.fn(), signature: vi.fn(), confirm: vi.fn(), scanner: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  selectCounterRegistration: api.select, confirmCounterRegistration: api.confirmRegistration,
  markCounterStep: api.step, saveCounterDeclared: api.declared,
  postCounterSignature: api.signature, confirmCounterSession: api.confirm }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: (active: boolean) => {
  api.scanner(active); return { videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: api.capture, open: vi.fn() };
} }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
const fetchBranding = () => Promise.resolve();
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: fetchBranding, settings: { companyName: '合成店舗' } }) }));
const stroke = { pngBase64: 'synthetic-ink', strokes: [], summary: { pointCount: 4, strokeCount: 1, durationMs: 100, hasPressure: false, inputKind: 'TOUCH' }, width: 700, height: 240 };
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: () => <div data-testid="scan-face">scanning</div>, WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: ({ total, onConfirm, awaitingPc }: { total: string; onConfirm: () => void; awaitingPc: boolean }) => <div data-testid="details-face">{total}<button onClick={onConfirm}>confirm-details</button><span>{awaitingPc ? 'waiting-pc' : ''}</span></div>,
  SignatureFace: ({ quickSummary, onSubmit, onBack, onChangePlate, consentText, busy }: {
    quickSummary?: { companyName: string; plateNo: string }; onSubmit: (s: typeof stroke) => void;
    onBack: null | (() => void); onChangePlate?: (p: { region: string }) => void; consentText: string; busy: boolean;
  }) => <div data-testid="signature-face"><span>{quickSummary?.companyName}</span><span>{quickSummary?.plateNo}</span><span>{consentText}</span>
    <button disabled={busy} onClick={() => onSubmit(stroke)}>sign</button>{onBack && <button onClick={onBack}>back-profile</button>}
    {onChangePlate && <button onClick={() => onChangePlate({ region: '湘南' })}>edit-plate</button>}</div>,
}));
import CounterTabletPage from './CounterTabletPage';
const session = { id: 'quick-1', step: 'SIGNATURE', receptionMode: 'CORPORATE_QUICK', displayJson: JSON.stringify({
  partyKind: 'CORPORATE', company: { name: '合成会社', address: '旧会社住所', phone: '0000000000' }, plateNo: '1847', companyCheck: { state: 'CONFIRMED', companyId: 7 },
  name: '旧担当者', contact: { name: '旧担当者', phone: '00000000000' }, idDoc: { name: '旧担当者' },
  idExitRoute: 'CUSTOMER_INPUT', detailsRev: 'revision-1', detailsTotalYen: 11000, total: '¥11,000', items: [{ productName: '合成鉄', amount: '¥11,000' }],
}) };
const doc = { status: 'DONE', intakeId: 8, name: '遅れた証明書名', address: '遅れた住所', returning: { phone: '00000000000' } };
const hang = () => new Promise<never>(() => {});
beforeEach(() => {
  vi.clearAllMocks();
  api.poll.mockResolvedValue({ session });
  api.current.mockResolvedValueOnce({ session, idDocument: doc, version: 'v1' }).mockImplementation(hang);
  api.get.mockResolvedValue({ selection: { kind: 'CORPORATE', person: { name: '旧担当者' } } });
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined); api.signature.mockResolvedValue(undefined);
  api.confirm.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('corporate quick iPad route', () => {
  it('claims directly into signature and ignores identity/declaration/returning material', async () => {
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('signature-face')).toBeTruthy();
    expect(screen.getByText('合成会社')).toBeTruthy(); expect(screen.getByText('1847')).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('profile-face')).toBeNull(); expect(screen.queryByTestId('scan-face')).toBeNull();
    expect(screen.queryByText('旧担当者')).toBeNull(); expect(screen.queryByText('遅れた証明書名')).toBeNull();
    expect(screen.queryByText('back-profile')).toBeNull();
    expect(api.get).not.toHaveBeenCalled(); expect(api.select).not.toHaveBeenCalled(); expect(api.confirmRegistration).not.toHaveBeenCalled();
    expect(api.declared).not.toHaveBeenCalled(); expect(api.capture).not.toHaveBeenCalled();
    expect(api.scanner.mock.calls.every(([active]) => !active)).toBe(true);
  });
  it('sends only a real signature (the OCR no longer edits the plate — 2026-10-18), then details confirmation without identity claims', async () => {
    render(<CounterTabletPage />); await screen.findByTestId('signature-face');
    expect(screen.queryByText('edit-plate')).toBeNull();
    fireEvent.click(screen.getByText('sign'));
    expect(await screen.findByTestId('details-face')).toBeTruthy();
    expect(api.step).toHaveBeenCalledWith('quick-1', 'DETAILS');
    const sent = api.signature.mock.calls[0][0] as CounterSignaturePayload;
    expect(sent).toMatchObject({ sessionId: 'quick-1', imageWidth: 700, imageHeight: 240, consentVersion: 'counter-quick-signature-v1' });
    expect(JSON.parse(sent.displayJson!)).not.toHaveProperty('contact');
    expect(JSON.parse(sent.displayJson!)).not.toHaveProperty('idDoc');
    fireEvent.click(screen.getByText('confirm-details'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledWith('quick-1', JSON.stringify({ detailsConfirmed: true, details: { rev: 'revision-1', total: 11000 } }), 'DETAILS'));
    expect(await screen.findByText('waiting-pc')).toBeTruthy(); expect(api.declared).not.toHaveBeenCalled();
    // 客はナンバーを送らない（大王 2026-10-18）—— 送る口そのものが無い
    expect(Object.keys(await vi.importActual<object>('../api/counterAgent'))).not.toContain('saveCounterPlate');
  });
  it('restores a signed quick visit directly to details after refresh without registration/OCR', async () => {
    const restored = { ...session, step: 'DETAILS' }; api.poll.mockResolvedValue({ session: restored });
    api.current.mockReset().mockResolvedValueOnce({ session: restored, idDocument: doc, version: 'v1' }).mockImplementation(hang);
    render(<CounterTabletPage />); expect(await screen.findByTestId('details-face')).toBeTruthy();
    expect(screen.queryByTestId('signature-face')).toBeNull(); expect(screen.queryByTestId('profile-face')).toBeNull();
    expect(api.get).not.toHaveBeenCalled(); expect(api.declared).not.toHaveBeenCalled(); expect(api.step).not.toHaveBeenCalled();
  });
  it('does not move to details when signature storage or the server step fails', async () => {
    api.signature.mockRejectedValueOnce(new Error('offline'));
    render(<CounterTabletPage />); await screen.findByTestId('signature-face'); fireEvent.click(screen.getByText('sign'));
    await waitFor(() => expect((screen.getByText('sign') as HTMLButtonElement).disabled).toBe(false));
    expect(api.step).not.toHaveBeenCalled(); expect(screen.queryByTestId('details-face')).toBeNull();
    api.step.mockRejectedValueOnce(new Error('offline')); fireEvent.click(screen.getByText('sign'));
    await waitFor(() => expect(api.step).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('details-face')).toBeNull();
  });
  it('keeps details and supports retry when the server has not confirmed the shown revision', async () => {
    api.confirm.mockRejectedValueOnce(new Error('changed revision'));
    const restored = { ...session, step: 'DETAILS' }; api.poll.mockResolvedValue({ session: restored });
    render(<CounterTabletPage />); await screen.findByTestId('details-face'); fireEvent.click(screen.getByText('confirm-details'));
    await screen.findByRole('alert');
    expect(screen.queryByText('waiting-pc')).toBeNull(); expect(screen.getByTestId('details-face')).toBeTruthy();
    fireEvent.click(screen.getByText('confirm-details'));
    expect(await screen.findByText('waiting-pc')).toBeTruthy(); expect(api.confirm).toHaveBeenCalledTimes(2);
  });
  it('cannot hydrate or change mode from a stale same-id standard poll response', async () => {
    api.current.mockReset().mockResolvedValueOnce({ session: { ...session, receptionMode: 'STANDARD', step: 'PROFILE' }, idDocument: doc, version: 'v1' }).mockImplementation(hang);
    render(<CounterTabletPage />); await screen.findByTestId('signature-face');
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('profile-face')).toBeNull(); expect(api.get).not.toHaveBeenCalled(); expect(api.step).not.toHaveBeenCalled();
  });
  it('a signature response after cancellation cannot advance or finish the next visit', async () => {
    let resolveSignature!: () => void; let cancel!: (x: CurrentCounterSession) => void;
    api.signature.mockImplementation(() => new Promise<void>(r => { resolveSignature = r; }));
    api.current.mockReset().mockImplementationOnce(() => new Promise<CurrentCounterSession>(r => { cancel = r; })).mockImplementation(hang);
    api.poll.mockResolvedValueOnce({ session }).mockResolvedValueOnce({ session: { ...session, id: 'quick-2', displayJson: JSON.stringify({ company: { name: '次の会社' }, plateNo: '2367', companyCheck: { state: 'CONFIRMED' } }) } });
    render(<CounterTabletPage />); await screen.findByTestId('signature-face'); fireEvent.click(screen.getByText('sign'));
    await act(async () => { cancel({ session: null, ended: 'SUSPENDED', idDocument: { status: 'NONE', name: null, address: null }, version: 'v2' }); });
    expect(await screen.findByText('次の会社')).toBeTruthy();
    await act(async () => { resolveSignature(); });
    expect(api.step).not.toHaveBeenCalled(); expect(screen.queryByTestId('details-face')).toBeNull();
    expect((screen.getByText('sign') as HTMLButtonElement).disabled).toBe(false);
  });
});
