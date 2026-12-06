// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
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
const stroke = { pngBase64: 'synthetic-ink', strokes: [], summary: { pointCount: 4, strokeCount: 1, durationMs: 100, hasPressure: false, inputKind: 'TOUCH' } };
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: () => <div data-testid="scan-face">scanning</div>, WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: ({ total, onConfirm, awaitingPc, confirmLabelKey }: { total: string; onConfirm: () => void; awaitingPc: boolean; confirmLabelKey?: string }) => (
    <div data-testid={confirmLabelKey ? 'mine-face' : 'details-face'}><span>{total}</span>
      {awaitingPc ? <span>waiting-pc</span> : <button onClick={onConfirm}>{confirmLabelKey ? 'to-sign' : 'confirm-details'}</button>}</div>),
  SignatureFace: ({ onSubmit, busy }: { onSubmit: (s: typeof stroke) => void; busy: boolean }) => (
    <div data-testid="signature-face"><button disabled={busy} onClick={() => onSubmit(stroke)}>sign</button></div>),
}));
vi.mock('../components/counter/CounterSplitFaces', () => ({
  CounterSplitNextFace: () => <div data-testid="next-face">next</div>, CounterSplitTurnChip: () => null,
}));
import CounterTabletPage from './CounterTabletPage';

const display = (rev: string, total: string) => JSON.stringify({ partyKind: 'INDIVIDUAL', splitTurn: { no: 1, of: 2 }, plateNo: '1847', name: '合成 太郎',
  detailsRev: rev, detailsTotalYen: 11000, total, items: [{ productName: '合成鉄', amount: total }] });
const at = (step: string, rev = 'rev-A', total = '¥11,000') => ({ id: 'split-1', step, receptionMode: 'STANDARD', displayJson: display(rev, total) });
const noReading = { status: 'NONE' };
const hang = () => new Promise<never>(() => {});
const stale = Object.assign(new Error('Request failed'), { isAxiosError: true,
  response: { status: 409, data: { message: '明細が更新されています。新しい明細を見て確認してください' } } });
/* 受付の長ポーリング。待っている便へ PC が送った明細を返す */
let waiting: ((value: unknown) => void)[] = [];
const longPoll = () => new Promise(resolve => { waiting.push(resolve); });
let pushed = 0;
const pcPushes = async (session: ReturnType<typeof at>) => {
  await waitFor(() => expect(waiting.length).toBeGreaterThan(0), { timeout: 8000 });
  const list = waiting; waiting = []; pushed += 1;
  // 世代が動いていると応答は捨てられ、版なしで読み直す（本物と同じ）—— 読み直しにも同じ物を返す
  api.current.mockResolvedValueOnce({ session, idDocument: noReading, version: `pushed-${pushed}` });
  await act(async () => { list.forEach(resolve => resolve({ session, idDocument: noReading, version: `pushed-${pushed}` })); });
};

beforeEach(() => {
  vi.clearAllMocks();
  waiting = [];
  api.poll.mockResolvedValue({ session: at('SIGNATURE') });
  api.current.mockReset().mockResolvedValueOnce({ session: at('SIGNATURE'), idDocument: noReading, version: 'v1' }).mockImplementation(longPoll);
  api.get.mockResolvedValue({ selection: null });
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined); api.signature.mockResolvedValue(undefined);
  api.confirm.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('拆単: 客が見た明細で確定する（A 審 #1320 F1）', () => {
  it('🔴 署名の頁で明細が変わると「自分の分」へ戻り、新しい金額を見た版で確定する', async () => {
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByText('to-sign'));
    await screen.findByTestId('signature-face');
    await pcPushes(at('SIGNATURE', 'rev-B', '¥25,000'));
    expect((await screen.findByTestId('mine-face')).textContent).toContain('¥25,000');
    expect(screen.queryByTestId('signature-face')).toBeNull();
    fireEvent.click(screen.getByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    expect(api.confirm.mock.calls[0][0]).toBe('split-1');
    expect(api.confirm.mock.calls[0][2]).toBe('DETAILS');
    expect(api.confirm.mock.calls[0][4]).toBe('rev-B');
  }, 20000);

  it('🔴 古い版で署名して断られたら「次の方」へ送らず、明細で見直して今の版で確定する', async () => {
    api.confirm.mockRejectedValueOnce(stale);
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    expect(api.confirm.mock.calls[0][4]).toBe('rev-A');
    expect(await screen.findByText('confirm-details')).toBeTruthy();
    expect(screen.queryByTestId('next-face')).toBeNull();
    await pcPushes(at('DETAILS', 'rev-B', '¥25,000'));
    await waitFor(() => expect(screen.getByTestId('details-face').textContent).toContain('¥25,000'));
    fireEvent.click(screen.getByText('confirm-details'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
    expect(api.confirm.mock.calls[1][4]).toBe('rev-B');
    expect(await screen.findByTestId('next-face')).toBeTruthy();
  }, 20000);

  it('🔴 再読み込みで見た版の控えが無ければ自動で確定しない（明細で見直す）', async () => {
    api.poll.mockResolvedValue({ session: at('DETAILS') });
    api.current.mockReset().mockResolvedValueOnce({ session: at('DETAILS'), idDocument: noReading, version: 'v1' }).mockImplementation(hang);
    render(<CounterTabletPage />);
    expect(await screen.findByText('confirm-details')).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(api.confirm).not.toHaveBeenCalled();
    expect(screen.queryByTestId('next-face')).toBeNull();
  }, 20000);

  it('普通の受付（拆単でない）は見た版を送らない', async () => {
    const plain = { ...at('DETAILS'), displayJson: JSON.stringify({ ...JSON.parse(display('rev-A', '¥11,000')), splitTurn: undefined }) };
    api.poll.mockResolvedValue({ session: plain });
    api.current.mockReset().mockResolvedValueOnce({ session: plain, idDocument: noReading, version: 'v1' }).mockImplementation(hang);
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByText('confirm-details'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalled());
    expect(api.confirm.mock.calls[0]).toHaveLength(3);
  }, 20000);
});
