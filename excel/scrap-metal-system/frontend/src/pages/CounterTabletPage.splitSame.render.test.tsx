// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(), confirmRegistration: vi.fn(),
  step: vi.fn(), declared: vi.fn(), capture: vi.fn(), signature: vi.fn(), confirm: vi.fn(), scanner: vi.fn(), notSame: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  selectCounterRegistration: api.select, confirmCounterRegistration: api.confirmRegistration,
  markCounterStep: api.step, saveCounterDeclared: api.declared,
  postCounterSignature: api.signature, confirmCounterSession: api.confirm, agentSplitNotSame: api.notSame }));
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
  DetailsFace: (props: { onConfirm: () => void; awaitingPc: boolean; confirmLabelKey?: string; topNotice?: ReactNode; backLabelKey?: string; backDisabled?: boolean; onBack?: (() => void) | null }) => (
    <div data-testid={props.confirmLabelKey ? 'mine-face' : 'details-face'}>
      {props.topNotice}
      {props.confirmLabelKey ? <button data-testid="back" disabled={props.backDisabled} data-label={props.backLabelKey} data-has-back={String(!!props.onBack)} onClick={() => props.onBack?.()}>back</button> : null}
      {props.awaitingPc ? <span>waiting-pc</span> : <button onClick={props.onConfirm}>{props.confirmLabelKey ? 'to-sign' : 'confirm-details'}</button>}</div>),
  SignatureFace: ({ onSubmit, busy }: { onSubmit: (s: typeof stroke) => void; busy: boolean }) => (
    <div data-testid="signature-face"><button disabled={busy} onClick={() => onSubmit(stroke)}>sign</button></div>),
}));
vi.mock('../components/counter/CounterSplitFaces', () => ({
  CounterSplitNextFace: () => <div data-testid="next-face">next</div>, CounterSplitTurnChip: () => null, CounterSplitResignBar: ({ kind }: { kind: string }) => <div data-testid="resign-bar">{kind}</div>,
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
  api.confirm.mockReset().mockResolvedValue(undefined);
  api.notSame.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/* 開き直しの「自分の分」の面（A 審 #1323 の変異 C8〜C11・N4 が生き残った所） */
describe('拆単: 開き直した受付の「自分の分」の面', () => {
  const firstSign = async () => {
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    await screen.findByTestId('next-face');
  };
  const reachMine = async (kind: 'same' | 'return') => {
    await firstSign();
    await pcPushes(reopened(kind, 'v-1', 'rev-B'));
    if (kind === 'return') fireEvent.click(await screen.findByTestId('handback-face'));
    await screen.findByTestId('mine-face');
  };
  const backButton = () => screen.getByTestId('back') as HTMLButtonElement;

  it('🔴 同じ方でした: 札に種類が出て、戻る釦は「違います」になる', async () => {
    await reachMine('same');
    expect(screen.getByTestId('resign-bar').textContent).toBe('same');
    expect(backButton().dataset.label).toBe('counterTablet.split.notSame');
    expect(backButton().disabled).toBe(false);
  }, 20000);

  it('🔴 「違います」を押すと PC へ知らせ、押した印へ変わって二度は押せない', async () => {
    await reachMine('same');
    fireEvent.click(backButton());
    await waitFor(() => expect(api.notSame).toHaveBeenCalledTimes(1));
    expect(api.notSame).toHaveBeenCalledWith('split-1');
    expect(backButton().dataset.label).toBe('counterTablet.split.notSameSent');
    expect(backButton().disabled).toBe(true);
  }, 20000);

  it('🔴 「違います」が届かなければ押し直せる（黙って押した印のままにしない）', async () => {
    api.notSame.mockRejectedValueOnce(new Error('通信失敗'));
    await reachMine('same');
    fireEvent.click(backButton());
    await waitFor(() => expect(api.notSame).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(backButton().dataset.label).toBe('counterTablet.split.notSame'));
    expect(backButton().disabled).toBe(false);
  }, 20000);

  it('🔴 元へ戻した: 札に種類が出て、戻る先は無い（前の頁へ戻らない）', async () => {
    await reachMine('return');
    expect(screen.getByTestId('resign-bar').textContent).toBe('return');
    expect(backButton().dataset.label).toBe('counterTablet.back');
    expect(backButton().dataset.hasBack).toBe('false');
  }, 20000);

  it('🔴 前の確定が済んだ印を持ち越さない: 2 度目の署名の確定中に「確定する」を出さない', async () => {
    await reachMine('same');
    fireEvent.click(await screen.findByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
    await pcPushes(reopened('same', 'v-2', 'rev-C'));
    api.confirm.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(await screen.findByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(3));
    expect(screen.queryByText('confirm-details')).toBeNull();
  }, 20000);
});
