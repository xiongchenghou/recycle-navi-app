// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 拆単 B2-4b 署名のあとのスロット＋飲み物の頁の接線（裁定 196〔仮番〕・194⑧）。判断は utils/counterSplitDrink.test.ts、
 * ここは「その判断が頁に繋がっているか」（機械・頁・次の人の 3 つの受け渡し）。
 * 🔴 実機の iPad では見ていない。声と 60 秒の時計は useCounterSplitDrink.test.tsx。
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), status: vi.fn(), draw: vi.fn(), signature: vi.fn(), confirm: vi.fn(), tray: vi.fn(), choice: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.step, postCounterSignature: api.signature, confirmCounterSession: api.confirm }));
vi.mock('../api/counterSlot', () => ({ fetchSlotStatus: api.status, drawSlot: api.draw }));
vi.mock('../api/counterPerks', async importOriginal => ({ ...await importOriginal<object>(), fetchPerkTray: api.tray, sendPerkChoice: api.choice }));
vi.mock('../utils/counterSlotVoice', async original => ({ ...await original<object>(), playCounterSlotCue: vi.fn() }));
vi.mock('../utils/counterSlotSfx', () => ({ slotSfx: new Proxy({}, { get: () => () => undefined }), unlockCounterSlotSfx: vi.fn(), setCounterSlotSfxOn: vi.fn(), resetCounterSlotSfxForTest: vi.fn() }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: vi.fn() }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () => ({ videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: vi.fn(), open: vi.fn() }) }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成商事' } }) }));
const stroke = { pngBase64: 'synthetic-ink', strokes: [], summary: { pointCount: 4, strokeCount: 1, durationMs: 100, hasPressure: false, inputKind: 'TOUCH' } };
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick, testId, disabled, cue }: { children: ReactNode; onClick: () => void; testId?: string; disabled?: boolean; cue?: boolean }) => <button data-testid={testId} data-cue={String(!!cue)} disabled={disabled} onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: () => <div data-testid="scan-face" />, WaitForOperatorFace: () => <div />, ProfileFace: () => <div data-testid="profile-face" />,
  DetailsFace: ({ onConfirm, awaitingPc, confirmLabelKey, receive }: { onConfirm: () => void; awaitingPc: boolean; confirmLabelKey?: string; receive?: unknown }) => (
    <div data-testid="details-face" data-receive={String(receive != null)}>{awaitingPc ? <span>waiting-pc</span> : <button onClick={onConfirm}>{confirmLabelKey ? 'to-sign' : 'confirm-details'}</button>}</div>),
  SignatureFace: ({ onSubmit, busy }: { onSubmit: (s: typeof stroke) => void; busy: boolean }) => (
    <div data-testid="signature-face"><button disabled={busy} onClick={() => onSubmit(stroke)}>sign</button></div>),
}));
vi.mock('../components/counter/CounterTakeBack', () => ({ CounterTakeBackOverlay: () => null }));
import CounterTabletPage from './CounterTabletPage';
import { resetSlotPlayedForTest } from '../utils/counterSlot';
import { useLayoutStore } from '../stores/useLayoutStore';

const money = (yen: number) => ({ plateNo: '1847', name: '合成 太郎', paymentMethod: 'CASH', summary: { slipType: 'PURCHASE' }, detailsRev: `rev-${yen}`, detailsTotalYen: yen,
  total: `¥${yen}`, items: [{ productName: '合成鉄', amount: `¥${yen}` }] });
const turn = (id: string, no: number, yen: number, step = 'SIGNATURE') => ({ id, step, receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', splitTurn: { no, of: 2 }, ...money(yen) }) });
const same = (yen: number) => ({ id: 'first', step: 'SIGNATURE', receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', splitResign: 'same', signatureRevision: { voidedAt: 'v-1' }, ...money(yen) }) });

const TRAY = { items: [{ id: 1, nameJa: '合成茶', drink: true }], allDrink: true, openVideo: 'B', specialMinYen: 100_000 };
let waiting: ((value: unknown) => void)[] = [];
const longPoll = () => new Promise(resolve => { waiting.push(resolve); });
const pcSends = async (value: { session: unknown; ended?: string }) => {
  await waitFor(() => expect(waiting.length).toBeGreaterThan(0), { timeout: 8000 });
  const list = waiting; waiting = [];
  const reply = { idDocument: { status: 'NONE' }, version: `pushed-${Math.random()}`, ...value };
  api.current.mockResolvedValueOnce(reply);
  await act(async () => { list.forEach(resolve => resolve(reply)); });
};
const claim = (session: { id: string }) => {
  api.poll.mockReset().mockResolvedValue({ session });
  api.current.mockReset().mockResolvedValueOnce({ session, idDocument: { status: 'NONE' }, version: 'v1' }).mockImplementation(longPoll);
};
const signAgain = async () => {
  fireEvent.click(await screen.findByText('to-sign'));
  fireEvent.click(await screen.findByText('sign'));
};
const page = () => screen.findByTestId('counter-split-drink', undefined, { timeout: 8000 });

beforeEach(() => {
  vi.clearAllMocks();
  resetSlotPlayedForTest();
  useLayoutStore.getState().setLocale('ja-JP');
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  waiting = [];
  api.get.mockResolvedValue({ companies: [], selection: null });
  api.step.mockResolvedValue(undefined); api.signature.mockResolvedValue(undefined); api.confirm.mockResolvedValue(undefined);
  api.status.mockResolvedValue({ show: true, drawn: false });
  api.draw.mockResolvedValue({ drawId: 1, tier: 'MID', result: 'NONE' });
  api.tray.mockResolvedValue(TRAY); api.choice.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('拆単の署名のあとの頁', () => {
  it('🔴 第 1 位の頁は次の人の受付が届いても残り、釦を押すまで「次の方」へ進まない', async () => {
    claim(turn('first', 1, 11000));
    render(<CounterTabletPage />);
    await signAgain();
    expect((await page()).dataset.machine).toBe('true');
    expect(screen.getByTestId('counter-split-drink-go').dataset.cue).toBe('false');
    api.poll.mockReset().mockResolvedValue({ session: turn('second', 2, 11000, 'PROFILE') });
    await pcSends({ session: null, ended: 'COMPLETED_NEXT' });
    await waitFor(() => expect(api.poll).toHaveBeenCalled(), { timeout: 8000 });
    await act(async () => { await new Promise(r => setTimeout(r, 200)); });
    expect(screen.getByTestId('counter-split-drink')).toBeTruthy();
    expect(screen.queryByTestId('counter-split-next')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-split-drink-go'));
    await screen.findByTestId('counter-split-next');
    expect(screen.queryByTestId('counter-split-drink')).toBeNull();
  }, 20000);

  it('🔴 第 2 位の受付が切り離しで取り消されたら、第 1 位の頁を畳んで待機へ（Codex #1343・裁定 195）', async () => {
    claim(turn('first', 1, 11000));
    render(<CounterTabletPage />);
    await signAgain();
    await page();
    api.poll.mockReset().mockResolvedValue({ session: turn('second', 2, 11000, 'PROFILE') });
    await pcSends({ session: null, ended: 'COMPLETED_NEXT' });
    await waitFor(() => expect(api.poll).toHaveBeenCalled(), { timeout: 8000 });
    await act(async () => { await new Promise(r => setTimeout(r, 200)); });
    expect(screen.getByTestId('counter-split-drink')).toBeTruthy();
    api.poll.mockReset().mockImplementation(longPoll);
    await pcSends({ session: null, ended: 'CANCELLED' });
    await waitFor(() => expect(screen.queryByTestId('counter-split-drink')).toBeNull(), { timeout: 8000 });
    expect(screen.queryByTestId('counter-split-next')).toBeNull();
  }, 20000);

  it('🔴 同じ方でした: 第 1 位が摇った後に署名し直しても、2 回目の機械を出さない（2026-11-06 実測・194⑧）', async () => {
    claim(turn('first', 1, 11000));
    render(<CounterTabletPage />);
    await signAgain();
    await page();
    fireEvent.pointerDown(window);
    fireEvent.click(await screen.findByTestId('counter-slot'));
    await waitFor(() => expect(screen.getByTestId('counter-slot').getAttribute('data-phase')).not.toBe('ready'));
    await pcSends({ session: same(25000) });
    await waitFor(() => expect(screen.queryByTestId('counter-split-drink')).toBeNull());
    await signAgain();
    expect((await page()).dataset.machine).toBe('false');
    expect(screen.queryByTestId('counter-slot')).toBeNull();
    expect(api.draw).toHaveBeenCalledTimes(1);
  }, 20000);

  it('同じ方でした: 第 1 位が摇っていなければ、まとめた金額で 1 回摇れる', async () => {
    claim(turn('first', 1, 11000));
    render(<CounterTabletPage />);
    await signAgain();
    await page();
    await pcSends({ session: same(25000) });
    await waitFor(() => expect(screen.queryByTestId('counter-split-drink')).toBeNull());
    await signAgain();
    expect((await page()).dataset.machine).toBe('true');
    expect(await screen.findByTestId('counter-slot')).toBeTruthy();
  }, 20000);

  it('🔴 10 万以上: 主釦は次へ進まず特典を開く（選ぶ前に第 2 位へ渡さない）', async () => {
    claim(turn('first', 1, 120000));
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.tray).toHaveBeenCalled());
    await signAgain();
    await page();
    await waitFor(() => expect(screen.getByTestId('counter-split-drink-cell-preview')).toBeTruthy());
    expect(screen.queryByTestId('counter-perk-overlay')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-split-drink-go'));
    await screen.findByTestId('counter-perk-overlay');
    expect(screen.getByTestId('counter-split-drink')).toBeTruthy();
    expect(screen.queryByTestId('counter-split-next')).toBeNull();
  }, 20000);

  it('🔴 機械が閉じた 10 万以上は入った瞬間に特典が開く', async () => {
    api.status.mockResolvedValue({ show: false, drawn: false });
    claim(turn('first', 1, 120000));
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.tray).toHaveBeenCalled());
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    await signAgain();
    expect((await page()).dataset.machine).toBe('false');
    await screen.findByTestId('counter-perk-overlay');
  }, 20000);

  it('機械が閉じていて 5 千未満なら頁を出さず、そのまま「次の方」', async () => {
    api.status.mockResolvedValue({ show: false, drawn: false });
    claim(turn('first', 1, 3000));
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    await signAgain();
    await screen.findByTestId('counter-split-next', undefined, { timeout: 8000 });
    expect(screen.queryByTestId('counter-split-drink')).toBeNull();
  }, 20000);

  it('機械が閉じていても 5 千以上は飲み物の格だけの頁（機械の格を空けない）', async () => {
    api.status.mockResolvedValue({ show: false, drawn: false });
    claim(turn('first', 1, 11000));
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    await signAgain();
    expect((await page()).dataset.machine).toBe('false');
    expect(screen.getByTestId('counter-split-drink-cell-drink')).toBeTruthy();
    expect(screen.queryByTestId('counter-split-drink-invite')).toBeNull();
    expect(screen.getByTestId('counter-split-drink-go').dataset.cue).toBe('true');
  }, 20000);
});

describe('確定した後の「お受け取り」の画面（大王 2026-12-21）は、拆単では出さない', () => {
  const details = (extra: object) => ({ id: 'only', step: 'DETAILS', receptionMode: 'STANDARD', displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', ...money(3000), ...extra }) });
  it.each([
    ['ふつうの便は出す', {}, 'true'],
    ['拆単の第 2 位は今までの帯のまま', { splitTurn: { no: 2, of: 2 } }, 'false'],
    ['署名し直し（同じ方でした）も今までの帯のまま', { splitResign: 'same', signatureRevision: { voidedAt: 'v-1' } }, 'false'],
  ])('🔴 %s', async (_name, extra, shown) => {
    api.status.mockResolvedValue({ show: false, drawn: false });
    claim(details(extra));
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByText(/^(confirm-details|to-sign)$/));
    const sign = screen.queryByText('sign');
    if (sign) fireEvent.click(sign);
    await screen.findByText('waiting-pc', undefined, { timeout: 8000 });
    expect(screen.getByTestId('details-face').dataset.receive).toBe(shown);
  }, 20000);
});
