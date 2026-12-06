// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 明細待ちスロットの頁の層（総司令 11-05 の遺漏 3 項）。
 * ① status は本当に明細待ちの頁に入った客だけ（次の客の最初の描画で聞かない）
 * ② 「明細ができたよ」は拉杆した客だけ・p17 が鳴る客には言わない
 * 🔴 実機の iPad では見ていない（声が耳に届くかは試験で分からない）。
 */
const api = vi.hoisted(() => ({ confirm: vi.fn(), poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), status: vi.fn(), draw: vi.fn(), play: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.step, confirmCounterSession: api.confirm }));
vi.mock('../api/counterSlot', () => ({ fetchSlotStatus: api.status, drawSlot: api.draw }));
vi.mock('../utils/counterSlotVoice', async original => ({ ...await original<object>(), playCounterSlotCue: api.play }));
vi.mock('../utils/counterSlotSfx', () => ({ slotSfx: new Proxy({}, { get: () => () => undefined }), unlockCounterSlotSfx: vi.fn(), setCounterSlotSfxOn: vi.fn(), resetCounterSlotSfxForTest: vi.fn() }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: vi.fn() }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () => ({ videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: vi.fn(), open: vi.fn() }) }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceSecondary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  ScanFace: () => <div data-testid="scan-face" />, WaitForOperatorFace: () => <div />, ProfileFace: () => <div data-testid="profile-face" />,
  DetailsFace: ({ items, onConfirm, awaitingPc, backToMachine }: { items: unknown[]; onConfirm: () => void; awaitingPc?: boolean; backToMachine?: () => void }) => <div data-testid="details-face">
    {`items:${items.length}`}{awaitingPc ? ' awaiting' : ''}
    <button data-testid="confirm" onClick={onConfirm}>confirm</button>
    {backToMachine && <button data-testid="to-machine" onClick={backToMachine}>to machine</button>}
  </div>,
  SignatureFace: () => <div data-testid="signature-face" />,
}));
import CounterTabletPage from './CounterTabletPage';
import { resetSlotPlayedForTest } from '../utils/counterSlot';
import { useLayoutStore } from '../stores/useLayoutStore';

const session = (id: string, step: string, display: object = {}) => ({ id, step, status: 'IN_PROGRESS', plateNo: '247', receptionMode: 'STANDARD',
  displayJson: JSON.stringify({ partyKind: 'INDIVIDUAL', items: [], ...display }) });
const hang = () => new Promise<never>(() => {});
const ITEMS = { items: [{ productName: '銅' }] };
const FAMILIAR = { voiceFamiliar: { muted: true } };

beforeEach(() => {
  vi.clearAllMocks();
  resetSlotPlayedForTest();
  useLayoutStore.getState().setLocale('ja-JP');
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  api.step.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ companies: [], selection: null });
  api.status.mockResolvedValue({ show: true, drawn: false });
  api.draw.mockResolvedValue({ drawId: 1, tier: 'MID', result: 'NONE' });
  api.poll.mockReset(); api.current.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** 明細待ちの客を出し、release で次の段（明細が届く・次の客）を渡せる形にする */
async function openWaiting(first: object) {
  let release: (v: unknown) => void = () => {};
  api.poll.mockImplementationOnce(hang).mockResolvedValueOnce({ session: first }).mockImplementation(hang);
  api.current.mockImplementationOnce(() => new Promise(r => { release = r; })).mockImplementation(hang);
  render(<CounterTabletPage />);
  await waitFor(() => expect(api.poll).toHaveBeenCalledTimes(1));
  fireEvent.pointerDown(window);
  return { deliver: async (v: unknown) => { await act(async () => { release(v); }); } };
}
const pull = async () => {
  fireEvent.click(await screen.findByTestId('counter-slot'));
  await waitFor(() => expect(screen.getByTestId('counter-slot-stage').getAttribute('data-phase')).not.toBe('ready'));
};

describe('status を聞く時', () => {
  it('🔴 前の客が明細の頁で終わっても、次の客の最初の描画で status を聞かない', async () => {
    const { deliver } = await openWaiting(session('first', 'DETAILS', ITEMS));
    await screen.findByText('items:1');
    api.poll.mockReset().mockResolvedValueOnce({ session: session('second', 'PROFILE') }).mockImplementation(hang);
    await deliver({ session: null, ended: 'COMPLETED_NEXT', version: 'v2' });
    await screen.findByTestId('scan-face');
    /* 明細の段に居た前の客には聞く（確定後に機台へ戻すため）。次の客の最初の描画では聞かない */
    expect(api.status).not.toHaveBeenCalledWith('second');
  });

  it('陽性対照: 本当に明細待ちの頁へ入った客は 1 回だけ聞き、機械が出る', async () => {
    await openWaiting(session('s1', 'DETAILS'));
    await screen.findByTestId('counter-slot');
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(api.status).toHaveBeenCalledWith('s1');
  });
});

describe('「明細ができたよ」', () => {
  const details = (id: string, extra: object) => ({ session: session(id, 'DETAILS', { ...ITEMS, ...extra }), idDocument: { status: 'NONE' }, version: 'v2' });
  const said = () => api.play.mock.calls.map((c) => c[0]);
  /**
   * 🔴 「明細ができたよ」は頁の useEffect（passive effect）の中で鳴る。機台が消えた DOM の変化で waitFor は放すが、
   * その時点では effect がまだ走っていないことがある（CI で 3 回赤・2026-11-11）。数える前に act で effect を流し切る。
   * 待ち時間を伸ばす・断言を緩めるのではなく、「描画が終わった後」を確定させてから数える。
   */
  const settle = () => act(async () => { await Promise.resolve(); });

  it('🔴 拉杆していない熟客には言わない（見てもいない機械の声）', async () => {
    const { deliver } = await openWaiting(session('s2', 'DETAILS', FAMILIAR));
    await screen.findByTestId('counter-slot');
    await deliver(details('s2', FAMILIAR));
    await screen.findByText('items:1');
    await settle();
    expect(said()).not.toContain('slot_details');
  });

  it('🔴 拉杆した熟客（p17 が黙る）には言う', async () => {
    const { deliver } = await openWaiting(session('s3', 'DETAILS', FAMILIAR));
    await pull();
    await deliver(details('s3', FAMILIAR));
    // 機台が消えた「後」に effect が鳴らす。消えたことではなく、鳴ったことを待つ（鳴らなければ 9 秒で赤）
    await waitFor(() => {
      expect(screen.queryByTestId('counter-slot-stage')).toBeNull();
      expect(said()).toContain('slot_details');
    }, { timeout: 9000 });
    await settle();
    // 1 回だけ（明細の到着と再描画で 2 度言わない）
    expect(said().filter((c) => c === 'slot_details')).toHaveLength(1);
  }, 12000);

  it('🔴 拉杆した普通の客は p17 が鳴るので言わない（切り合わせない）', async () => {
    const { deliver } = await openWaiting(session('s4', 'DETAILS'));
    await pull();
    await deliver(details('s4', {}));
    await waitFor(() => expect(screen.queryByTestId('counter-slot-stage')).toBeNull(), { timeout: 9000 });
    await settle();
    expect(said()).not.toContain('slot_details');
  }, 12000);
});

describe('全屏の機台（大王 2026-11-07・D 草稿 Kxt825）', () => {
  const details = (id: string, extra: object = {}) => ({ session: session(id, 'DETAILS', { ...ITEMS, ...extra }), idDocument: { status: 'NONE' }, version: 'v2' });
  const stage = () => screen.queryByTestId('counter-slot-stage');

  it('🔴 回していない客は明細が届いたら即座に明細・確定の後に機台へ戻り、「明細を見る」で行き来できる', async () => {
    api.confirm.mockResolvedValue(undefined);
    const { deliver } = await openWaiting(session('a1', 'DETAILS'));
    await screen.findByTestId('counter-slot-stage');
    // 本物の display.total は表示用の文字列（counterDisplayTotal）
    await deliver({ ...details('a1'), session: session('a1', 'DETAILS', { ...ITEMS, total: '¥12,345' }) });
    await screen.findByText(/items:1/);
    expect(stage()).toBeNull();
    fireEvent.click(screen.getByTestId('confirm'));
    await screen.findByTestId('counter-slot-see-details');
    expect(stage()?.textContent).toContain('¥12,345');
    expect(stage()?.textContent).not.toContain('NaN');
    expect(stage()?.getAttribute('data-after')).toBe('1');
    fireEvent.click(screen.getByTestId('counter-slot-see-details'));
    await waitFor(() => expect(stage()).toBeNull());
    fireEvent.click(screen.getByTestId('to-machine'));
    await screen.findByTestId('counter-slot-see-details');
  });

  it('🔴 回している間に明細が届いても機台のまま（転びを見届ける）', async () => {
    const { deliver } = await openWaiting(session('a2', 'DETAILS'));
    await pull();
    await deliver(details('a2'));
    expect(stage()).not.toBeNull();
  });

  it('🔴 抽選の答えが返らなくても 8 秒で必ず明細へ', async () => {
    api.draw.mockImplementation(() => new Promise(() => {}));
    const { deliver } = await openWaiting(session('a2c', 'DETAILS'));
    await pull();
    await deliver(details('a2c'));
    expect(stage()).not.toBeNull();
    await waitFor(() => expect(stage()).toBeNull(), { timeout: 9500 });
    await screen.findByText('items:1');
  }, 12000);

  it('🔴 遊んだ客は確定の後も明細に留まる（1 伝票 1 回）', async () => {
    api.confirm.mockResolvedValue(undefined);
    api.status.mockResolvedValue({ show: true, drawn: true });
    api.draw.mockResolvedValue({ drawId: 1, tier: 'MID', result: 'NONE' });
    await openWaiting(session('a3', 'DETAILS', ITEMS));
    fireEvent.click(await screen.findByTestId('confirm'));
    await screen.findByText(/awaiting/);
    expect(stage()).toBeNull();
    expect(screen.queryByTestId('to-machine')).toBeNull();
  });

  it('🔴 機台が使えない客（status が閉）は確定の後も明細のまま', async () => {
    api.confirm.mockResolvedValue(undefined);
    api.status.mockResolvedValue({ show: false });
    await openWaiting(session('a4', 'DETAILS', ITEMS));
    fireEvent.click(await screen.findByTestId('confirm'));
    await screen.findByText(/awaiting/);
    expect(stage()).toBeNull();
  });

  it('🔴 拆単の順番中は全屏の機台を出さない', async () => {
    await openWaiting(session('a5', 'DETAILS', { splitTurn: { no: 1, of: 2 } }));
    await screen.findByTestId('details-face');
    expect(stage()).toBeNull();
  });
});
