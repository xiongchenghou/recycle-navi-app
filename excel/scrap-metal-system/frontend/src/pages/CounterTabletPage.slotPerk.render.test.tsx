// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 全屏の機台と特典の盆の境目（A 審 #1445 ①）。10 万以上の客は確定でまず盆、選び終わるか時間切れで機台へ（大王問答卡「先特典盆再老虎机」）。
 * 🔴 実機の iPad では見ていない（声が耳に届くかは試験で分からない）。
 */
const perkMs = vi.hoisted(() => ({ pick: 60_000 }));
vi.mock('../utils/counterPerk', async original => ({ ...await original<object>(), PERK_SPECIAL_OPEN_MS: 5, PERK_SPECIAL_CONFIRM_MS: 5, get PERK_SPECIAL_PICK_TIMEOUT_MS() { return perkMs.pick; }, perkPickTimeoutMs: () => perkMs.pick }));
const api = vi.hoisted(() => ({ confirm: vi.fn(), poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), status: vi.fn(), draw: vi.fn(), play: vi.fn(), tray: vi.fn(), choice: vi.fn(), voice: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.step, confirmCounterSession: api.confirm }));
vi.mock('../api/counterSlot', () => ({ fetchSlotStatus: api.status, drawSlot: api.draw }));
vi.mock('../api/counterPerks', async importOriginal => ({ ...await importOriginal<object>(), fetchPerkTray: api.tray, sendPerkChoice: api.choice }));
vi.mock('../utils/counterSlotVoice', async original => ({ ...await original<object>(), playCounterSlotCue: api.play }));
vi.mock('../utils/counterSlotSfx', () => ({ slotSfx: new Proxy({}, { get: () => () => undefined }), unlockCounterSlotSfx: vi.fn(), setCounterSlotSfxOn: vi.fn(), resetCounterSlotSfx: vi.fn() }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: api.voice }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () => ({ videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: vi.fn(), open: vi.fn() }) }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceSecondary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  ScanFace: () => <div data-testid="scan-face" />, WaitForOperatorFace: () => <div />, ProfileFace: () => <div data-testid="profile-face" />,
  DetailsFace: ({ items, onConfirm, perk, drinkNotice, backToMachine }: { items: unknown[]; onConfirm: () => void; perk?: { flow?: { phase?: string }; onChoose?: (c: string) => void } | null; drinkNotice?: { cue?: string } | null; backToMachine?: () => void }) => <div data-testid="details">
    {`items:${items.length}`}{` perk:${perk?.flow?.phase ?? 'none'}`}{` drink:${drinkNotice?.cue ?? 'none'}`}
    <button data-testid="confirm" onClick={onConfirm}>confirm</button>
    <button data-testid="choose" onClick={() => perk?.onChoose?.('OMAKASE')}>choose</button>
    {backToMachine && <button data-testid="to-machine" onClick={backToMachine}>to machine</button>}
  </div>,
  SignatureFace: () => <div data-testid="signature-face" />,
}));
import CounterTabletPage from './CounterTabletPage';
import { resetSlotPlayedForTest } from '../utils/counterSlot';
import { useLayoutStore } from '../stores/useLayoutStore';

const TRAY = { items: [{ id: 1, nameJa: '合成茶', drink: true }], allDrink: true, openVideo: 'B', specialMinYen: 100_000 };
const session = (id: string, display: object = {}) => ({ id, step: 'DETAILS', status: 'IN_PROGRESS', plateNo: '247', receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', items: [], ...display }) });
const BIG = { items: [{ productName: '銅' }], total: '¥120,000', summary: { slipType: 'PURCHASE' }, paymentMethod: 'CASH' };
const MID = { ...BIG, total: '¥20,000' };
const hang = () => new Promise<never>(() => {});
const cues = () => [...new Set(api.voice.mock.calls.map((c) => c[0]).filter(Boolean))];

beforeEach(() => {
  vi.clearAllMocks();
  perkMs.pick = 60_000;
  resetSlotPlayedForTest();
  useLayoutStore.getState().setLocale('ja-JP');
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  api.step.mockResolvedValue(undefined); api.confirm.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ companies: [], selection: null });
  api.draw.mockResolvedValue({ drawId: 1, tier: 'MID', result: 'NONE' });
  api.tray.mockResolvedValue(TRAY); api.choice.mockResolvedValue(undefined);
  api.poll.mockReset(); api.current.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function open(id: string, display: object) {
  const rel: ((v: unknown) => void)[] = [];
  api.poll.mockImplementationOnce(hang).mockResolvedValueOnce({ session: session(id) }).mockImplementation(hang);
  api.current.mockImplementationOnce(() => new Promise(r => { rel[0] = r; }))
    .mockImplementationOnce(() => new Promise(r => { rel[1] = r; })).mockImplementation(hang);
  render(<CounterTabletPage />);
  await waitFor(() => expect(api.poll).toHaveBeenCalledTimes(1));
  fireEvent.pointerDown(window);
  await waitFor(() => expect(rel[0]).toBeTruthy());
  await act(async () => { rel[0]({ session: session(id, display), idDocument: { status: 'NONE' }, version: 'v2' }); });
  await screen.findByText(/items:1/);
  await waitFor(() => expect(api.tray).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  return rel;
}

const stage = () => screen.queryByTestId('counter-slot-stage');
const details = () => screen.getByTestId('details').textContent;

describe('10 万以上の客が遊ばずに確定した時', () => {
  it('🔴 まず盆が開き機台へは行かない・声は特典で飲み物の声も文言も出ない', async () => {
    api.status.mockResolvedValue({ show: true, drawn: false });
    await open('big', BIG);
    fireEvent.click(screen.getByTestId('confirm'));
    await waitFor(() => expect(details()).toContain('perk:pick'));
    expect(stage()).toBeNull();
    expect(details()).toContain('drink:none');
    expect(cues()).toContain('p17_special_open');
    expect(cues().filter((c) => String(c).startsWith('p17_drink'))).toEqual([]);
  });

  it('🔴 選び終わったら機台へ戻り、金額を出して飲み物の文言は出さない・選びは 1 回だけ送る', async () => {
    api.status.mockResolvedValue({ show: true, drawn: false });
    await open('big-pick', BIG);
    fireEvent.click(screen.getByTestId('confirm'));
    await waitFor(() => expect(details()).toContain('perk:pick'));
    fireEvent.click(screen.getByTestId('choose'));
    await screen.findByTestId('counter-slot-see-details');
    expect(stage()?.textContent).toContain('¥120,000');
    expect(stage()?.textContent).not.toContain('お飲み物');
    expect(api.choice.mock.calls).toEqual([['big-pick', 'OMAKASE']]);
    expect(cues().filter((c) => String(c).startsWith('p17_drink'))).toEqual([]);
  });

  it('🔴 時間切れでも機台へ戻る（PC へは「まだ」を写す）', async () => {
    perkMs.pick = 5;
    api.status.mockResolvedValue({ show: true, drawn: false });
    await open('big-time', BIG);
    fireEvent.click(screen.getByTestId('confirm'));
    await screen.findByTestId('counter-slot-see-details');
    await waitFor(() => expect(api.choice).toHaveBeenCalledWith('big-time', null));
  });

  it('🔴 機台から「明細を見る」で明細と特典の帯へ・「機台へ戻る」で戻れる', async () => {
    perkMs.pick = 5;
    api.status.mockResolvedValue({ show: true, drawn: false });
    await open('big-see', BIG);
    fireEvent.click(screen.getByTestId('confirm'));
    fireEvent.click(await screen.findByTestId('counter-slot-see-details'));
    await waitFor(() => expect(stage()).toBeNull());
    expect(details()).toContain('perk:band');
    fireEvent.click(screen.getByTestId('to-machine'));
    await screen.findByTestId('counter-slot-see-details');
  });

  it('🔴 盆の途中で PC が記入しても盆はもう出ている（一度も出ずに終わらない）', async () => {
    api.status.mockResolvedValue({ show: true, drawn: false });
    const rel = await open('big-pc', BIG);
    fireEvent.click(screen.getByTestId('confirm'));
    await waitFor(() => expect(details()).toContain('perk:pick'));
    await waitFor(() => expect(rel[1]).toBeTruthy());
    await act(async () => { rel[1]({ session: null, ended: 'COMPLETED', version: 'v3' }); });
    await waitFor(() => expect(screen.queryByTestId('details')).toBeNull());
    expect(cues()).toContain('p17_special_open');
  });

  it('対照: 機台を出さない設定でも同じ盆', async () => {
    api.status.mockResolvedValue({ show: false, drawn: false });
    await open('off', BIG);
    fireEvent.click(screen.getByTestId('confirm'));
    await waitFor(() => expect(details()).toContain('perk:pick'));
    expect(cues()).toContain('p17_special_open');
  });

  it('対照: 盆が空なら特典の客でも飲み物の帯で機台へ（待たない）', async () => {
    api.tray.mockResolvedValue({ ...TRAY, items: [] });
    api.status.mockResolvedValue({ show: true, drawn: false });
    await open('big-empty', BIG);
    fireEvent.click(screen.getByTestId('confirm'));
    await screen.findByTestId('counter-slot-see-details');
    expect(stage()?.textContent).toContain('お飲み物');
  });

  it('陽性対照: 2 万の客は盆なしで機台へ・帯に飲み物の文言と声', async () => {
    api.status.mockResolvedValue({ show: true, drawn: false });
    await open('mid', MID);
    fireEvent.click(screen.getByTestId('confirm'));
    await screen.findByTestId('counter-slot-see-details');
    await waitFor(() => expect(cues().some((c) => String(c).startsWith('p17_drink'))).toBe(true));
    expect(stage()?.textContent).toContain('お飲み物');
  });
});

describe('確定の後に回している間に PC が放した', () => {
  const end = async (rel: ((v: unknown) => void)[]) => {
    await waitFor(() => expect(rel[1]).toBeTruthy());
    await act(async () => { rel[1]({ session: null, ended: 'COMPLETED', version: 'v3' }); });
  };

  it('🔴 転びは見届けるが、抽選が返らなくても 8 秒で必ず機台を降りる', async () => {
    api.draw.mockImplementation(hang);
    api.status.mockResolvedValue({ show: true, drawn: false });
    const rel = await open('spin', MID);
    fireEvent.click(screen.getByTestId('confirm'));
    fireEvent.click(await screen.findByTestId('counter-slot'));
    await waitFor(() => expect(stage()?.getAttribute('data-phase')).not.toBe('ready'));
    await end(rel);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(stage()).not.toBeNull();
    await waitFor(() => expect(stage()).toBeNull(), { timeout: 9500 });
  }, 12000);

  it('対照: 回していなければすぐ機台を降りる', async () => {
    api.status.mockResolvedValue({ show: true, drawn: false });
    const rel = await open('idle', MID);
    fireEvent.click(screen.getByTestId('confirm'));
    await screen.findByTestId('counter-slot-see-details');
    await end(rel);
    await waitFor(() => expect(stage()).toBeNull(), { timeout: 1000 });
  });
});
