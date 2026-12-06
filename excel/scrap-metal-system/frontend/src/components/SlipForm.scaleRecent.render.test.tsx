// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { ScaleBoth, ScaleOne } from '../api/scale';

const scale = vi.hoisted(() => ({
  status: vi.fn(),
  wait: vi.fn(),
  take: vi.fn(),
  discard: vi.fn(),
}));
vi.mock('../api/scale', () => ({ scaleApi: scale }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
import SlipForm from './SlipForm';
import { useScaleStore } from '../hooks/useScaleLive';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const truck = (over: Partial<ScaleOne> = {}): ScaleOne => ({ enabled: true, connected: true, value: 5620, stable: true, seq: 7, taken: false, ageMs: 100, step: 10, ...over });
const both = (t: ScaleOne): ScaleBoth => ({ token: 'b:1', small: off, truck: t });

const store = () => useSlipTabStore.getState();
let tabId: string;
const item = (row: number) => store().getTab(tabId)!.items[row];
const cell = (c: HTMLElement, row: number, col: number) => c.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${col}"]`)!;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const shiftF9 = (el: Element | Window = window) => fireEvent.keyDown(el, { key: 'F9', shiftKey: true });
const reading = async (t: ScaleOne) => { act(() => useScaleStore.getState().set(both(t))); await flush(); };
const takesOk = (value: number, seq = 7) => scale.take.mockResolvedValueOnce({ ok: true, code: 'OK', value, seq });

async function mount(t: ScaleOne) {
  scale.status.mockResolvedValue(both(t));
  scale.wait.mockReturnValue(new Promise(() => {}));
  store().updateTabItem(tabId, 0, { productName: '合成鉄' });
  store().updateTabFields(tabId, { plateNo: '0428' });
  const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  await flush();
  return view;
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  // 幅 1440 は元の配置（底部条の帯）。matchMedia の stub は広い画面と答えるので、既定（新しい配置・大王 2026-11-29）を使わず明示する
  useOrderLayoutStore.setState({ layout: 'classic' });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  useSlipTabStore.setState({ tabs: [], tabOrder: [], activeTabId: '' });
  store().addTab();
  tabId = store().activeTabId;
  scale.status.mockReset(); scale.wait.mockReset(); scale.take.mockReset();
  scale.discard.mockReset(); scale.discard.mockResolvedValue({ ok: true, released: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * 大秤データ活用 第 1・2 条（D 稿 AtpaQw・大王 11-10 問答卡・handoff §1・§2）。
 * 押すキーは今までどおり（F8・F9・⇧F9・格の小札）。取れるかは後端が決め、画面は取り方を送るだけ。
 */
const left = { value: 5627, seq: 7, agoMs: 3_000, remainMs: 57_000 };
const sway = { min: 5560, max: 5690, mode: 5627 };
const gone = truck({ value: 0, stable: true, seq: 12, justLeft: left });
const swaying = truck({ value: 5650, stable: false, seq: 20, swing: sway });

describe('第 1 条 車が降りた後の直前の安定値', () => {
  it('0 へ戻っても帯は直前の値（破線の青・薄い数）と経過秒・押せる', async () => {
    const { getByTestId, container } = await mount(gone);
    const band = getByTestId('scale-band');
    expect(band.dataset.band).toBe('justLeft');
    expect(band.dataset.tone).toBe('recent');
    expect(band.getAttribute('aria-disabled')).toBe('false');
    expect(getByTestId('scale-band-state').textContent).toBe('直前');
    expect(getByTestId('scale-band-value').textContent).toContain('5,620');
    expect(getByTestId('scale-band-to').textContent).toBe('直前の安定値 · 3 秒前 → 1行目 総重量・0428');
    expect(getByTestId('scale-band-action').textContent).toContain('入れる');
    expect(getByTestId('scale-cell-ghost').textContent).toContain('5,620');
    expect(cell(container, 0, 1).hasAttribute('data-scale-target')).toBe(true);
  });
  it('⇧F9 で直前の値の番号と取り方を送り、格に入れて「秤・直前」', async () => {
    const { container } = await mount(gone);
    scale.take.mockResolvedValueOnce({ ok: true, code: 'OK', value: 5620, seq: 7, takeId: 41 });
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledWith('truck', 7, expect.objectContaining({ targetRow: 0, targetField: 'gross' }), { mode: 'JUST_LEFT', value: undefined });
    expect(item(0).grossWeight).toBe('5620');
    expect(item(0).scaleMarks?.gross).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620, at: expect.any(Number), takeId: 41, mode: 'JUST_LEFT' });
    const box = cell(container, 0, 1).parentElement!;
    expect(box.getAttribute('data-scale-src')).toBe('秤・直前');
    expect(box.getAttribute('title')).toMatch(/^直前の安定値（車が降りた後に入力） \d{2}:\d{2}$/);
  });
  it('後端が断った（次の車・60 秒）→ 格は触らず「もう使えません」', async () => {
    const { getByTestId } = await mount(gone);
    scale.take.mockResolvedValueOnce({ ok: false, code: 'MOVED', value: null, seq: 13 });
    shiftF9();
    await flush();
    expect(item(0).grossWeight).toBe('');
    expect(getByTestId('scale-band-to').textContent).toContain('直前の値はもう使えません');
  });
  it('受け取ってから 60 秒過ぎた直前の値は画面でも出さず、押しても送らない', async () => {
    const { getByTestId } = await mount(gone);
    act(() => useScaleStore.setState({ both: both(gone), receivedAt: Date.now() - 58_000 }));
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('zero');
    shiftF9();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });
});

describe('第 2 条 揺れが続いたときの一番長く出ていた値', () => {
  it('帯は琥珀のまま今の数・幅と最多の値・格には最多の値（切り下げ）を預填', async () => {
    const { getByTestId } = await mount(swaying);
    const band = getByTestId('scale-band');
    expect(band.dataset.band).toBe('swing');
    expect(band.dataset.tone).toBe('wait');
    expect(getByTestId('scale-band-value').textContent).toContain('5,650');
    expect(getByTestId('scale-band-to').textContent).toBe('5,560〜5,690 でゆれ中 · 最多 5,620 → 1行目 総重量・0428');
    expect(getByTestId('scale-cell-ghost').textContent).toContain('5,620');
  });
  it('⇧F9 は予約でなく最多の値を取る（生の最多値を送る）・「秤・ゆれ中」', async () => {
    const { container } = await mount(swaying);
    // 後端は揺れの取り入れに読数と重ならない負の番号を返す（#1586 A 11-12）
    scale.take.mockResolvedValueOnce({ ok: true, code: 'OK', value: 5620, seq: -21, takeId: 42 });
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledWith('truck', 20, expect.objectContaining({ targetRow: 0, targetField: 'gross' }), { mode: 'UNSTABLE', value: 5627 });
    expect(item(0).grossWeight).toBe('5620');
    expect(item(0).scaleMarks?.gross).toMatchObject({ seq: -21, value: 5620, takeId: 42, mode: 'UNSTABLE' });
    expect(cell(container, 0, 1).parentElement!.getAttribute('data-scale-src')).toBe('秤・ゆれ中');
  });
  it('押す間に揺れの値が変わった → 格は触らず「もう一度押して」', async () => {
    const { getByTestId } = await mount(swaying);
    scale.take.mockResolvedValueOnce({ ok: false, code: 'MOVED', value: null, seq: 21 });
    shiftF9();
    await flush();
    expect(item(0).grossWeight).toBe('');
    expect(getByTestId('scale-band-to').textContent).toContain('ゆれの値が変わりました');
  });
  it('揺れ始め（後端がまだ swing を出さない）は今までどおり予約', async () => {
    const { getByTestId } = await mount(truck({ value: 5650, stable: false, seq: 20 }));
    shiftF9();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(getByTestId('scale-band').dataset.band).toBe('reserved');
  });
});
