// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { ScaleBoth, ScaleOne } from '../api/scale';

const scale = vi.hoisted(() => ({
  linkSlip: vi.fn(async () => {}),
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

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const small: ScaleOne = { enabled: true, connected: true, value: 128.3, stable: true, seq: 5, taken: false, ageMs: 100, step: 0.5 };
const both = (s: ScaleOne, t: ScaleOne = off): ScaleBoth => ({ token: 'b:1', small: s, truck: t });

const store = () => useSlipTabStore.getState();
let tabId: string;
const cell = (c: HTMLElement, row: number, col: number) => c.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${col}"]`)!;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

async function mount(status: ScaleBoth) {
  scale.status.mockResolvedValue(status);
  scale.wait.mockReturnValue(new Promise(() => {}));
  store().updateTabItem(tabId, 0, { productName: '合成鉄' });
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
  useSlipTabStore.setState({ defaultItemRows: 3 });
  // 前の用例のタブが受付の結び付きで閉じられず残ることがある —— 表ごと作り直す
  useSlipTabStore.setState({ tabs: [], tabOrder: [], activeTabId: '' });
  store().addTab();
  tabId = store().activeTabId;
  scale.status.mockReset(); scale.wait.mockReset(); scale.take.mockReset();
  scale.discard.mockReset(); scale.discard.mockResolvedValue({ ok: true, released: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('秤の開関 OFF：今までどおり', () => {
  it('札を描かず・F9 を奪わず・取り入れない', async () => {
    const { container, queryByTestId } = await mount(both(off, off));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    expect(queryByTestId('scale-card')).toBeNull();
    expect(queryByTestId('scale-mark')).toBeNull();
    expect(fireEvent.keyDown(gross, { key: 'F9' })).toBe(true); // 既定動作を止めていない
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(store().getTab(tabId)!.items[0].grossWeight).toBe('');
  });
});

describe('秤の開関 ON（小秤）', () => {
  it('総重量に焦点で札が出て、入る数（切り下げ後）を見せる', async () => {
    const { container, getByTestId } = await mount(both(small));
    act(() => cell(container, 0, 1).focus());
    expect(getByTestId('scale-card').textContent).toContain('128');
    expect(getByTestId('scale-card').textContent).not.toContain('128.3');
    expect(getByTestId('scale-mark')).toBeTruthy();
  });

  it('F9 で取り入れ、総重量へ入れて Enter と同じく次の行の総重量へ進む・入れ先を記録へ渡す', async () => {
    scale.take.mockResolvedValue({ ok: true, code: 'OK', value: 128, seq: 5 });
    const { container } = await mount(both(small));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    expect(fireEvent.keyDown(gross, { key: 'F9' })).toBe(false);
    await flush();
    expect(scale.take).toHaveBeenCalledWith('small', 5, { targetRef: useSlipTabStore.getState().getTab(tabId)!.scaleRef, targetSlipId: null, targetRow: 0, targetField: 'gross' });
    expect(store().getTab(tabId)!.items[0].grossWeight).toBe('128');
    expect(document.activeElement).toBe(cell(container, 1, 1));
    expect(scale.discard).not.toHaveBeenCalled();
  });

  it('断られたら欄に触らず札に一言（MOVED）', async () => {
    scale.take.mockResolvedValue({ ok: false, code: 'MOVED', value: null, seq: 5 });
    const { container, getByTestId } = await mount(both(small));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    fireEvent.keyDown(gross, { key: 'F9' });
    await flush();
    expect(store().getTab(tabId)!.items[0].grossWeight).toBe('');
    expect(document.activeElement).toBe(gross);
    expect(getByTestId('scale-card').textContent).toContain('動いたので入れませんでした');
    expect(scale.discard).not.toHaveBeenCalled();
  });

  it('返事を待つ間に手で直したら、遅れて来た値で上書きしない（#1076 Codex P2）', async () => {
    let answer!: (v: unknown) => void;
    scale.take.mockReturnValue(new Promise((r) => { answer = r; }));
    const { container, getByTestId } = await mount(both(small));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    fireEvent.keyDown(gross, { key: 'F9' });
    act(() => store().updateTabItem(tabId, 0, { grossWeight: '300' }));
    await act(async () => { answer({ ok: true, code: 'OK', value: 128, seq: 5 }); });
    await flush();
    expect(store().getTab(tabId)!.items[0].grossWeight).toBe('300');
    expect(document.activeElement).toBe(gross);
    expect(getByTestId('scale-card').textContent).toContain('待つ間に欄が変わった');
    // 後端はもう取り入れ済みと記録した —— 捨てたと返す（同じ読数を取り直せる）
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
  });

  it('捨てたの返しが落ちても、札の一言だけで欄も焦点も変えない', async () => {
    let answer!: (v: unknown) => void;
    scale.take.mockReturnValue(new Promise((r) => { answer = r; }));
    scale.discard.mockRejectedValue(new Error('down'));
    const { container, getByTestId } = await mount(both(small));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    fireEvent.keyDown(gross, { key: 'F9' });
    act(() => store().updateTabItem(tabId, 0, { grossWeight: '300' }));
    await act(async () => { answer({ ok: true, code: 'OK', value: 128, seq: 5 }); });
    await flush();
    expect(store().getTab(tabId)!.items[0].grossWeight).toBe('300');
    expect(document.activeElement).toBe(gross);
    expect(getByTestId('scale-card').textContent).toContain('待つ間に欄が変わった');
    expect(scale.discard).toHaveBeenCalledTimes(1);
  });

  it('返事を待つ間に別の欄へ移ったら、値は入れるが焦点は奪わない', async () => {
    let answer!: (v: unknown) => void;
    scale.take.mockReturnValue(new Promise((r) => { answer = r; }));
    const { container } = await mount(both(small));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    fireEvent.keyDown(gross, { key: 'F9' });
    const name = cell(container, 0, 0);
    act(() => name.focus());
    await act(async () => { answer({ ok: true, code: 'OK', value: 128, seq: 5 }); });
    await flush();
    expect(store().getTab(tabId)!.items[0].grossWeight).toBe('128');
    expect(document.activeElement).toBe(name);
  });

  it('IME 変換中の F9 は変換の操作 —— 奪わない', async () => {
    const { container } = await mount(both(small));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    expect(fireEvent.keyDown(gross, { key: 'F9', isComposing: true })).toBe(true);
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('小秤は皮重へ入れない（札も出ない）', async () => {
    const { container, queryByTestId } = await mount(both(small));
    const tare = cell(container, 0, 2);
    act(() => tare.focus());
    expect(queryByTestId('scale-card')).toBeNull();
    expect(fireEvent.keyDown(tare, { key: 'F9' })).toBe(true);
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('揺れている間は後端へ聞かず「手で入力」', async () => {
    const { container, getByTestId } = await mount(both({ ...small, stable: false }));
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    expect(getByTestId('scale-card').textContent).toContain('手で入力');
    fireEvent.keyDown(gross, { key: 'F9' });
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('品名の欄では札を出さない・焦点が表の外へ出たら消える', async () => {
    const { container, queryByTestId } = await mount(both(small));
    act(() => cell(container, 0, 0).focus());
    expect(queryByTestId('scale-card')).toBeNull();
    act(() => cell(container, 0, 1).focus());
    expect(queryByTestId('scale-card')).not.toBeNull();
    act(() => (document.activeElement as HTMLElement).blur());
    expect(queryByTestId('scale-card')).toBeNull();
  });
});

describe('大秤（Shift+F9）', () => {
  it('皮重へも入れられる', async () => {
    scale.take.mockResolvedValue({ ok: true, code: 'OK', value: 4560, seq: 9 });
    const truck: ScaleOne = { ...small, value: 4567, seq: 9, step: 10 };
    const { container, getByTestId } = await mount(both(small, truck));
    const tare = cell(container, 0, 2);
    act(() => tare.focus());
    // 大秤の読み値は名片ではなく格の預填に出る（裁定 238〔仮番〕）
    expect(getByTestId('scale-cell-ghost').textContent).toContain('4,560');
    expect(fireEvent.keyDown(tare, { key: 'F9', shiftKey: true })).toBe(false);
    await flush();
    expect(scale.take).toHaveBeenCalledWith('truck', 9, { targetRef: useSlipTabStore.getState().getTab(tabId)!.scaleRef, targetSlipId: null, targetRow: 0, targetField: 'tare' });
    expect(store().getTab(tabId)!.items[0].emptyWeight).toBe('4560');
  });
});
