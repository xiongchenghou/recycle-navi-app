// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 分けた伝票の頁の声（裁定 194〔仮番〕⑩）。どの頁でどの句を言うか・何回言うか・他の声に切られないか。
 * 句の中身と録音は #1318、熟客の扱いは counterVoiceFamiliar（ここは「どの句を渡すか」だけ）。
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(), confirmRegistration: vi.fn(),
  step: vi.fn(), declared: vi.fn(), capture: vi.fn(), signature: vi.fn(), confirm: vi.fn(), seq: [] as (string | null)[], cues: [] as string[], takeBack: [] as string[] }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  selectCounterRegistration: api.select, confirmCounterRegistration: api.confirmRegistration,
  markCounterStep: api.step, saveCounterDeclared: api.declared,
  postCounterSignature: api.signature, confirmCounterSession: api.confirm }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () => ({ videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: api.capture, open: vi.fn() }) }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: (cue: string | null, scope: string) => { api.seq.push(cue); if (cue) api.cues.push(`${scope}|${cue}`); } }));
vi.mock('../utils/counterTakeBackVoice', async importOriginal => ({ ...await importOriginal<object>(),
  playCounterTakeBackCue: (kind: string) => { api.takeBack.push(kind); } }));
const fetchBranding = () => Promise.resolve();
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: fetchBranding, settings: { companyName: '合成', logoUrl: null } }) }));
const stroke = { pngBase64: 'synthetic-ink', strokes: [], summary: { pointCount: 4, strokeCount: 1, durationMs: 100, hasPressure: false, inputKind: 'TOUCH' } };
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: () => <div data-testid="scan-face">scanning</div>, WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: ({ onConfirm, awaitingPc, confirmLabelKey }: { onConfirm: () => void; awaitingPc: boolean; confirmLabelKey?: string }) => (
    <div data-testid={confirmLabelKey ? 'mine-face' : 'details-face'}>
      {awaitingPc ? <span>waiting-pc</span> : <button onClick={onConfirm}>{confirmLabelKey ? 'to-sign' : 'confirm-details'}</button>}</div>),
  SignatureFace: ({ onSubmit, busy }: { onSubmit: (s: typeof stroke) => void; busy: boolean }) => (
    <div data-testid="signature-face"><button disabled={busy} onClick={() => onSubmit(stroke)}>sign</button></div>),
}));
vi.mock('../components/counter/CounterSplitFaces', () => ({
  CounterSplitNextFace: ({ ready, onStart }: { ready: boolean; onStart: () => void }) => <button data-testid="next-face" disabled={!ready} onClick={onStart}>next</button>,
  CounterSplitTurnChip: () => null, CounterSplitResignBar: () => null,
  CounterSplitHandBackFace: ({ ready, onStart }: { ready: boolean; onStart: () => void }) => <button data-testid="handback-face" disabled={!ready} onClick={onStart}>handback</button>,
}));
vi.mock('../components/counter/CounterTakeBack', () => ({ CounterTakeBackOverlay: () => null }));
import CounterTabletPage from './CounterTabletPage';

const show = (id: string, no: number, step: string) => ({ id, step, receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', splitTurn: { no, of: 2 }, plateNo: '1847', name: '合成 太郎',
    detailsRev: 'rev-A', detailsTotalYen: 11000, total: '¥11,000', items: [{ productName: '合成鉄', amount: '¥11,000' }] }) });
const reopened = (kind: 'return' | 'same', voidedAt: string) => ({ id: 'first', step: 'SIGNATURE', receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', splitResign: kind, signatureRevision: { voidedAt }, plateNo: '1847', name: '合成 太郎',
    detailsRev: 'rev-B', detailsTotalYen: 25000, total: '¥25,000', items: [{ productName: '合成鉄', amount: '¥25,000' }] }) });
const noReading = { status: 'NONE' };
let waiting: ((value: unknown) => void)[] = [];
const longPoll = () => new Promise(resolve => { waiting.push(resolve); });
let pushed = 0;
const pcSends = async (value: { session: unknown; ended?: string }) => {
  await waitFor(() => expect(waiting.length).toBeGreaterThan(0), { timeout: 8000 });
  const list = waiting; waiting = []; pushed += 1;
  const reply = { idDocument: noReading, version: `pushed-${pushed}`, ...value };
  api.current.mockResolvedValueOnce(reply);
  await act(async () => { list.forEach(resolve => resolve(reply)); });
};
/** 種類で数える（帳簿は描画ごとに積む。同じ句を 1 回だけ鳴らすのは scope ごとにフックが見る） */
const kinds = () => [...new Set(api.cues)];
const splitKinds = () => kinds().filter(c => c.includes('|split_'));

const claim = (session: { id: string }, idDocument: unknown = noReading) => {
  api.poll.mockReset().mockResolvedValue({ session });
  api.current.mockReset().mockResolvedValueOnce({ session, idDocument, version: 'v1' }).mockImplementation(longPoll);
};
const signFirst = async () => {
  render(<CounterTabletPage />);
  fireEvent.click(await screen.findByText('to-sign'));
  fireEvent.click(await screen.findByText('sign'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  await screen.findByTestId('next-face');
};

beforeEach(() => {
  vi.clearAllMocks();
  api.cues.length = 0; api.seq.length = 0; api.takeBack.length = 0; waiting = [];
  claim(show('first', 1, 'SIGNATURE'));
  api.get.mockResolvedValue({ selection: null });
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined); api.signature.mockResolvedValue(undefined);
  api.confirm.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('分けた伝票の頁の声', () => {
  it('🔴 自分の分を見る頁は split_mine（署名の声を重ねない）', async () => {
    render(<CounterTabletPage />);
    await screen.findByTestId('mine-face');
    expect(kinds()).toEqual(['first|split_mine']);
  });

  it('🔴 次の方: 前の人の受付が閉じても、次の人が届いても 1 回の交代で 1 度だけ（同じ scope のまま）', async () => {
    await signFirst();
    await waitFor(() => expect(splitKinds()).toContain('split-next:first|split_next'));
    api.poll.mockReset().mockResolvedValue({ session: show('second', 2, 'PROFILE') });
    await pcSends({ session: null, ended: 'COMPLETED_NEXT' });
    await screen.findByTestId('next-face');
    await waitFor(() => expect((screen.getByTestId('next-face') as HTMLButtonElement).disabled).toBe(false), { timeout: 8000 });
    expect(splitKinds()).toEqual(['first|split_mine', 'split-next:first|split_next']);
  }, 20000);

  it('🔴 次の人が届いた最初の描画でも「次の方」の声を切らない（段が未同期の 1 描画で null を挟むと録音が止まり、続きも鳴らない・Codex #1330）', async () => {
    await signFirst();
    await waitFor(() => expect(splitKinds()).toContain('split-next:first|split_next'));
    api.poll.mockReset().mockResolvedValue({ session: show('second', 2, 'PROFILE') });
    await pcSends({ session: null, ended: 'COMPLETED_NEXT' });
    await waitFor(() => expect((screen.getByTestId('next-face') as HTMLButtonElement).disabled).toBe(false), { timeout: 8000 });
    expect(api.seq.slice(api.seq.indexOf('split_next')).filter(c => c !== 'split_next')).toEqual([]);
  }, 20000);

  it('🔴 3 人: 交代ごとに「次の方」を言う（2 回目の交代を 1 回目の scope に残すと黙る・A 審 #1330）', async () => {
    const turnOf3 = (id: string, no: number) => {
      const face = show(id, no, 'SIGNATURE');
      return { ...face, displayJson: JSON.stringify({ ...JSON.parse(face.displayJson), splitTurn: { no, of: 3 } }) };
    };
    claim(turnOf3('first', 1));
    await signFirst();
    await waitFor(() => expect(splitKinds()).toContain('split-next:first|split_next'));
    api.poll.mockReset().mockResolvedValue({ session: turnOf3('second', 2) });
    await pcSends({ session: null, ended: 'COMPLETED_NEXT' });
    await waitFor(() => expect((screen.getByTestId('next-face') as HTMLButtonElement).disabled).toBe(false), { timeout: 8000 });
    api.current.mockReset().mockResolvedValueOnce({ session: turnOf3('second', 2), idDocument: noReading, version: 'v2' }).mockImplementation(longPoll);
    fireEvent.click(screen.getByTestId('next-face'));
    fireEvent.click(await screen.findByText('to-sign'));
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
    await screen.findByTestId('next-face');
    await waitFor(() => expect(splitKinds()).toContain('split-next:second|split_next'));
    expect(splitKinds()).toEqual(['first|split_mine', 'split-next:first|split_next', 'second|split_mine', 'split-next:second|split_next']);
  }, 30000);

  it('🔴 元へ戻した: 渡し直しは split_first・戻った自分の分はもう一度 split_mine（前回の「言った」を持ち越さない）', async () => {
    await signFirst();
    await pcSends({ session: reopened('return', 'v-1') });
    await screen.findByTestId('handback-face');
    await waitFor(() => expect(splitKinds()).toContain('first:return:v-1|split_first'));
    fireEvent.click(screen.getByTestId('handback-face'));
    await screen.findByText('to-sign');
    await waitFor(() => expect(splitKinds()).toContain('first:return:v-1|split_mine'));
  }, 20000);

  it('🔴 同じ方でした: まとめた自分の分は split_same（split_mine を言わない）', async () => {
    await signFirst();
    api.cues.length = 0;
    await pcSends({ session: reopened('same', 'v-1') });
    await screen.findByText('to-sign');
    await waitFor(() => expect(splitKinds()).toContain('first:same:v-1|split_same'));
    expect(splitKinds().filter(c => c.startsWith('first:same') && c.endsWith('split_mine'))).toEqual([]);
  }, 20000);

  it('分けていない受付は今まで通り（署名の頁は受付番号の scope で p16）', async () => {
    claim({ id: 'plain', step: 'SIGNATURE', receptionMode: 'STANDARD',
      displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', plateNo: '1847', name: '合成 太郎', items: [{ productName: '合成鉄', amount: '¥11,000' }] }) } as ReturnType<typeof show>);
    render(<CounterTabletPage />);
    await screen.findByTestId('signature-face');
    await waitFor(() => expect(kinds()).toContain('plain|p16'));
    expect(splitKinds()).toEqual([]);
  });

  it('🔴 署名の後に明細へ残る最後の人には、普通の明細の頁の声を重ねない', async () => {
    claim(show('second', 2, 'DETAILS'));
    render(<CounterTabletPage />);
    fireEvent.pointerDown(window);
    await screen.findByTestId('details-face');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
    expect(kinds()).toEqual([]);
  });

  const scanned = { status: 'DONE', intakeId: 7, fields: { name: '合成 太郎' } };
  it('🔴 証明書の声は自分の分の頁を切らない（署名の頁へ移ってから言う）', async () => {
    claim(show('first', 1, 'SIGNATURE'), scanned);
    render(<CounterTabletPage />);
    fireEvent.pointerDown(window);
    await screen.findByTestId('mine-face');
    await waitFor(() => expect(kinds()).toContain('first|split_mine'));
    // 覆いの effect は描画の後に回るので、少し待ってから「鳴っていない」を見る（待たないと壊しても緑）
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
    expect(api.takeBack).toEqual([]);
    fireEvent.click(screen.getByText('to-sign'));
    await screen.findByTestId('signature-face');
    await waitFor(() => expect(api.takeBack).toEqual(['takeBack']));
  }, 20000);

  it('🔴 渡し直しの頁（handback）では証明書の声を出さない（渡し直した相手が署名の頁へ移ってから言う・A 審 #1330 P8）', async () => {
    claim(reopened('return', 'v-1'), scanned);
    render(<CounterTabletPage />);
    fireEvent.pointerDown(window);
    await screen.findByTestId('handback-face');
    await waitFor(() => expect(splitKinds()).toContain('first:return:v-1|split_first'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
    expect(api.takeBack).toEqual([]);
    fireEvent.click(screen.getByTestId('handback-face'));
    fireEvent.click(await screen.findByText('to-sign'));
    await screen.findByTestId('signature-face');
    await waitFor(() => expect(api.takeBack).toEqual(['takeBack']));
  }, 20000);

  it('🔴 次の方の頁で「取り忘れ」の声を重ねない（split_next が証明書のことを自分で言う）', async () => {
    claim(show('first', 1, 'SIGNATURE'), scanned);
    render(<CounterTabletPage />);
    fireEvent.pointerDown(window);
    fireEvent.click(await screen.findByText('to-sign'));
    await screen.findByTestId('signature-face');
    api.takeBack.length = 0;
    fireEvent.click(await screen.findByText('sign'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    await screen.findByTestId('next-face');
    await waitFor(() => expect(splitKinds()).toContain('split-next:first|split_next'));
    expect(api.takeBack).toEqual([]);
  }, 20000);
});
