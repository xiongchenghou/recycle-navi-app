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
  CounterSplitNextFace: () => <div data-testid="next-face">next</div>, CounterSplitTurnChip: () => null, CounterSplitResignBar: () => null,
  CounterSplitHandBackFace: ({ ready, onStart }: { ready: boolean; onStart: () => void }) => <button data-testid="handback-face" disabled={!ready} onClick={onStart}>handback</button>,
}));
import CounterTabletPage from './CounterTabletPage';

/* 同じ受付が開き直された形（A 審 #1323 F1）: id は変わらず、後端は段を SIGNATURE へ戻して署名を消している */
const reopened = (kind: 'return' | 'same', voidedAt: string, rev?: string) => ({ id: 'split-1', step: 'SIGNATURE', receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', splitResign: kind, signatureRevision: { voidedAt }, plateNo: '1847', name: '合成 太郎',
    ...(rev ? { detailsRev: rev, detailsTotalYen: 25000 } : {}), total: '¥25,000', items: [{ productName: '合成鉄', amount: '¥25,000' }] }) });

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

describe('拆単: 同じ受付が開き直されたら署名からやり直す（A 審 #1323 F1）', () => {
  const signFirst = async () => {
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    await screen.findByTestId('next-face');
  };

  it('🔴 元へ戻す: iPad が同じ受付のままでも 渡し直し→自分の分→署名 を通り、見た版で確定する', async () => {
    await signFirst();
    await pcPushes(reopened('return', 'v-1'));
    expect((await screen.findByTestId('handback-face') as HTMLButtonElement).disabled).toBe(true);
    await pcPushes(reopened('return', 'v-1', 'rev-B'));
    await waitFor(() => expect((screen.getByTestId('handback-face') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('handback-face'));
    fireEvent.click(await screen.findByText('to-sign'));
    expect(screen.queryByText('confirm-details')).toBeNull();
    expect(api.confirm).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.signature).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
    expect(api.confirm.mock.calls[1][4]).toBe('rev-B');
  }, 20000);

  /* 手元の受付の step は取った時のまま（表示だけが更新される）。開き直しの段は後端の最新を使う（A 審 #1323） */
  const claimedAt = async (step: string) => {
    api.poll.mockResolvedValue({ session: at(step) });
    api.current.mockReset().mockResolvedValueOnce({ session: at(step), idDocument: noReading, version: 'v1' }).mockImplementation(longPoll);
    render(<CounterTabletPage />);
    await screen.findByTestId(step === 'PROFILE' ? 'scan-face' : 'details-face');
    await pcPushes(reopened('return', 'v-1', 'rev-B'));
    fireEvent.click(await screen.findByTestId('handback-face'));
    fireEvent.click(await screen.findByText('to-sign'));
    expect(screen.queryByTestId('scan-face')).toBeNull();
    expect(screen.queryByText('confirm-details')).toBeNull();
    expect(api.confirm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.signature).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    expect(api.confirm.mock.calls[0][4]).toBe('rev-B');
  };
  it('🔴 読み取りの段で取った受付でも、開き直したら署名から（読み取りへ戻らない）', () => claimedAt('PROFILE'), 20000);
  it('🔴 明細の段で取った受付（再読み込み後）でも、開き直したら署名から（明細の確定を先に出さない）', () => claimedAt('DETAILS'), 20000);

  it('🔴 2 度目の開き直しでも同じ（前の確定の印を持ち越さない）', async () => {
    await signFirst();
    await pcPushes(reopened('same', 'v-1', 'rev-B'));
    fireEvent.click(await screen.findByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
    await pcPushes(reopened('same', 'v-2', 'rev-C'));
    fireEvent.click(await screen.findByText('to-sign'));
    expect(screen.queryByText('confirm-details')).toBeNull();
    expect(api.confirm).toHaveBeenCalledTimes(2);
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.signature).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(3));
    expect(api.confirm.mock.calls[2][4]).toBe('rev-C');
  }, 20000);
});
