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
import { useOrderShortcuts } from '../hooks/useOrderShortcuts';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { DEFAULT_SHORTCUTS, ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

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
  useSlipTabStore.setState({ defaultItemRows: 3 });
  useSlipTabStore.setState({ tabs: [], tabOrder: [], activeTabId: '' });
  store().addTab();
  tabId = store().activeTabId;
  scale.status.mockReset(); scale.wait.mockReset(); scale.take.mockReset();
  scale.discard.mockReset(); scale.discard.mockResolvedValue({ ok: true, released: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('裁定 215 開関 OFF: 今の画面のまま', () => {
  it('帯も標示も無く、⇧F9・Ctrl+Shift+D を奪わない', async () => {
    const { container, queryByTestId } = await mount(off);
    expect(queryByTestId('scale-band')).toBeNull();
    expect(container.querySelector('[data-scale-target]')).toBeNull();
    expect(shiftF9()).toBe(true);
    expect(fireEvent.keyDown(window, { key: 'D', ctrlKey: true, shiftKey: true })).toBe(true);
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });
});

describe('裁定 215 ①② 帯と行き先', () => {
  it('安定: 数・車号入りの行き先・格の標示', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck());
    expect(getByTestId('scale-band').textContent).toContain('5,620');
    expect(getByTestId('scale-band-to').textContent).toBe('→ 1行目 総重量・0428');
    expect(cell(container, 0, 1).hasAttribute('data-scale-target')).toBe(true);
    // 裁定 238〔仮番〕: 読み値は行き先の格の中に預填（書かない）。名片に大秤の行は出さない
    expect(getByTestId('scale-cell-ghost').textContent).toContain('5,620');
    expect(getByTestId('scale-cell-ghost').dataset.ready).toBe('true');
    expect(item(0).grossWeight).toBe('');
    expect(queryByTestId('scale-take-truck')).toBeNull();
  });
  it('0 のときは行き先の標示も札も出さない（暇な時に行を隠さない）', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck({ value: 0 }));
    expect(getByTestId('scale-band-to').textContent).toBe('トラック待ち');
    expect(container.querySelector('[data-scale-target]')).toBeNull();
    expect(queryByTestId('scale-card')).toBeNull();
  });
  it('線が切れた: 古い数を見せず手入力へ', async () => {
    const { getByTestId } = await mount(truck());
    await reading(truck({ connected: false, value: null, seq: null }));
    expect(getByTestId('scale-band').textContent).not.toContain('5,620');
    expect(getByTestId('scale-band-to').textContent).toContain('未接続');
  });
  it('通信失敗（姿が null）でも帯を消さない', async () => {
    const { getByTestId } = await mount(truck());
    act(() => useScaleStore.getState().set(null));
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('offline');
  });
  it('焦点の重量格が行き先に勝つ', async () => {
    const { container, getByTestId } = await mount(truck());
    act(() => cell(container, 1, 2).focus());
    await flush();
    expect(getByTestId('scale-band-to').textContent).toBe('→ 2行目 皮重・0428');
    expect(cell(container, 1, 2).hasAttribute('data-scale-target')).toBe(true);
    expect(cell(container, 0, 1).hasAttribute('data-scale-target')).toBe(false);
  });
});

describe('裁定 228 F8＝総重量・F9＝皮重', () => {
  /** TabBar と同じ渡し方。キーの判定から帯の取り入れまで通す */
  const send = (detail: string) => () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail })); };
  const dispatchScale = { scaleGross: send('scaleGross'), scaleTare: send('scaleTare'), scaleSmall: send('scaleSmall') };
  function KeyHost() { useOrderShortcuts(dispatchScale); return null; }
  const f8 = (el: Element | Window = window) => fireEvent.keyDown(el, { key: 'F8', code: 'F8' });
  const f9 = (el: Element | Window = window) => fireEvent.keyDown(el, { key: 'F9', code: 'F9' });
  const bind = (over: Partial<typeof DEFAULT_SHORTCUTS>) => act(() => useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, ...over } }));
  afterEach(() => bind({}));

  it('🔴 設定なしで F8 は総重量へ。帯の字は F8。⇧F9 も効いたまま', async () => {
    const { container, getByTestId } = await mount(truck());
    render(<KeyHost />);
    act(() => cell(container, 0, 1).focus());
    await flush();
    takesOk(5620);
    expect(getByTestId('scale-band').querySelector('kbd')?.textContent).toBe('F8');
    expect(getByTestId('scale-cell-ghost-take').textContent).toBe('F8');
    expect(f8(cell(container, 0, 1))).toBe(false);
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(item(0).grossWeight).toBe('5620');

    await reading(truck({ value: 2180, seq: 8 }));
    takesOk(2180, 8);
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(2);
  });
  it('🔴 F9 は光標がどこでも今の行の皮重へ（総重量の格に居ても総重量へ入れない）', async () => {
    const { container, getByTestId } = await mount(truck());
    render(<KeyHost />);
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    await flush();
    takesOk(5620);
    expect(f9(gross)).toBe(false);
    await flush();
    expect(scale.take).toHaveBeenCalledWith('truck', 7, expect.objectContaining({ targetRow: 0, targetField: 'tare' }));
    expect(item(0).emptyWeight).toBe('5620');
    expect(item(0).grossWeight).toBe('');
    expect(document.activeElement).toBe(gross);
    expect(getByTestId('scale-band')).toBeTruthy();
  });
  it('🔴 F8 は皮重の格に居ても総重量へ（次の格ではなく決めた格）', async () => {
    const { container } = await mount(truck());
    render(<KeyHost />);
    const tare = cell(container, 0, 2);
    act(() => tare.focus());
    await flush();
    takesOk(5620);
    f8(tare);
    await flush();
    expect(item(0).grossWeight).toBe('5620');
    expect(item(0).emptyWeight).toBe('');
  });
  it('🔴 F8 は光標が品名でも今の行の総重量へ', async () => {
    const { container } = await mount(truck());
    render(<KeyHost />);
    const name = cell(container, 0, 0);
    act(() => name.focus());
    takesOk(5620);
    f8(name);
    await flush();
    expect(item(0).grossWeight).toBe('5620');
    expect(document.activeElement).toBe(name);
  });
  it('🔴 揺れ中の F8 は予約。F9 を押し直せば皮重の予約に替わり、入るのは皮重 1 回だけ', async () => {
    await mount(truck({ stable: false }));
    render(<KeyHost />);
    f8();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    f9();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    takesOk(5620);
    await reading(truck());
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(scale.take).toHaveBeenCalledWith('truck', 7, expect.objectContaining({ targetField: 'tare' }));
    expect(item(0).grossWeight).toBe('');
  });
  it('🔴 開関 OFF は F8・F9 とも奪わない', async () => {
    await mount(off);
    render(<KeyHost />);
    expect(f8()).toBe(true);
    expect(f9()).toBe(true);
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('☰ で替えたキーで入り、帯もそのキー。外した F8 では取らない', async () => {
    bind({ scaleGross: 'F7' });
    const { container, getByTestId } = await mount(truck());
    render(<KeyHost />);
    expect(getByTestId('scale-band').querySelector('kbd')?.textContent).toBe('F7');
    f8();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    takesOk(5620);
    fireEvent.keyDown(cell(container, 0, 0), { key: 'F7', code: 'F7' });
    await flush();
    expect(item(0).grossWeight).toBe('5620');
  });
  it('両方外しても ⇧F9 は残る。帯は ⇧F9', async () => {
    bind({ scaleGross: null, scaleTare: null });
    const { getByTestId } = await mount(truck());
    render(<KeyHost />);
    expect(getByTestId('scale-band').querySelector('kbd')?.textContent).toBe('⇧F9');
    takesOk(5620);
    shiftF9();
    await flush();
    expect(item(0).grossWeight).toBe('5620');
  });
  it('🔴 大秤 ON で F9 を譲った小秤: ☰ のキーで総重量の格へ入る', async () => {
    bind({ scaleSmall: 'F6' });
    const small: ScaleOne = { ...truck({ value: 12, seq: 3 }), step: 1 };
    const bothOn: ScaleBoth = { token: 'b:1', small, truck: truck() };
    scale.status.mockResolvedValue(bothOn);
    scale.wait.mockReturnValue(new Promise(() => {}));
    store().updateTabItem(tabId, 0, { productName: '合成鉄' });
    store().updateTabFields(tabId, { plateNo: '0428' });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await flush();
    render(<KeyHost />);
    await flush();
    act(() => cell(container, 0, 1).focus());
    await flush();
    takesOk(12, 3);
    fireEvent.keyDown(cell(container, 0, 1), { key: 'F6', code: 'F6' });
    await flush();
    expect(scale.take).toHaveBeenCalledWith('small', 3, expect.objectContaining({ targetRow: 0 }));
    expect(item(0).grossWeight).toBe('12');
  });
});

describe('裁定 215 ③④ 取り入れ', () => {
  it('☰ のキーを通さなければ素の F9 で大秤を取らない', async () => {
    const { container } = await mount(truck());
    act(() => cell(container, 0, 0).focus());
    fireEvent.keyDown(window, { key: 'F9' });
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('');
  });
  it('焦点が重量格でなくても ⇧F9 で行き先へ・焦点は動かさない', async () => {
    const { container } = await mount(truck());
    const name = cell(container, 0, 0);
    act(() => name.focus());
    takesOk(5620);
    shiftF9(name);
    await flush();
    expect(scale.take).toHaveBeenCalledWith('truck', 7, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('5620');
    expect(document.activeElement).toBe(name);
  });
  it('総重量に居て入れると光標は同じ行の皮重へ（Enter の経路ではない）', async () => {
    const { container } = await mount(truck());
    act(() => cell(container, 0, 1).focus());
    takesOk(5620);
    shiftF9(cell(container, 0, 1));
    await flush();
    expect(document.activeElement).toBe(cell(container, 0, 2));
  });
  it('販売: 皮重 → 同じ行の総重量', async () => {
    store().updateTabFields(tabId, { slipType: 'SALE' });
    const { container } = await mount(truck({ value: 14040 }));
    act(() => cell(container, 0, 2).focus());
    takesOk(14040);
    shiftF9(cell(container, 0, 2));
    await flush();
    expect(item(0).emptyWeight).toBe('14040');
    expect(document.activeElement).toBe(cell(container, 0, 1));
  });
  it('🔴 販売の皮重先取り: 総重量待ちの間は正味を赤くしない（実機で発見）・手打ちは赤のまま', async () => {
    store().updateTabFields(tabId, { slipType: 'SALE' });
    const { container, queryByText } = await mount(truck({ value: 14040 }));
    takesOk(14040);
    shiftF9();
    await flush();
    expect(item(0).emptyWeight).toBe('14040');
    expect(queryByText('正味 < 0')).toBeNull();
    expect(cell(container, 0, 2).getAttribute('aria-invalid')).toBeNull();
    fireEvent.change(cell(container, 0, 2), { target: { value: '14000' } });
    await flush();
    expect(queryByText('正味 < 0')).not.toBeNull();
  });
  it('1 回目の後、読み値が変わると同じ行の皮重が行き先になる（手打ちの行はならない）', async () => {
    const { container, getByTestId } = await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    await reading(truck({ value: 3140, seq: 8 }));
    expect(getByTestId('scale-band-to').textContent).toBe('→ 1行目 皮重・0428');
    expect(cell(container, 0, 2).hasAttribute('data-scale-target')).toBe(true);
    takesOk(3140, 8);
    shiftF9();
    await flush();
    expect(item(0).emptyWeight).toBe('3140');
  });
  it('印は保存の形に載らない欄で、値と一緒に付く', async () => {
    await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    expect(item(0).scaleMarks?.gross).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620, at: expect.any(Number) });
  });
  it('秤から入れた格は「秤」の胶囊と「大秤読入 HH:MM」・手で直せば「秤→手」・空にすれば消える（手打ちは無印・第 3 条〔仮番〕）', async () => {
    const { container } = await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    const box = cell(container, 0, 1).parentElement!;
    expect(box.getAttribute('data-scale-src')).toBe('秤');
    expect(box.getAttribute('data-scale-kind')).toBe('scale');
    expect(box.getAttribute('title')).toMatch(/^大秤読入 \d{2}:\d{2}$/);
    expect(box.getAttribute('data-scale-pill')).toMatch(/^(pill|dot|none)$/);
    fireEvent.change(cell(container, 0, 1), { target: { value: '5600' } });
    await flush();
    expect(box.getAttribute('data-scale-src')).toBe('秤→手');
    expect(box.getAttribute('data-scale-kind')).toBe('edited');
    expect(box.getAttribute('title')).toBe('秤 5,620 → 手 5,600');
    fireEvent.change(cell(container, 0, 1), { target: { value: '' } });
    await flush();
    expect(box.hasAttribute('data-scale-src')).toBe(false);
    expect(box.hasAttribute('title')).toBe(false);
  });
  it('🔴 隠れたタブで画面幅が変わっても胶囊を消さず、戻れば測り直す（Codex P2）', async () => {
    let width = 160;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    // jsdom は幅を測れないので、測り用の span だけ数字の幅を返す（測れなければ胶囊を置かない仕様）
    const zero = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this.hasAttribute('data-scale-measure') ? { ...zero, width: 40, right: 40 } : zero) as DOMRect;
    });
    const view = await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    const box = cell(view.container, 0, 1).parentElement!;
    expect(box.getAttribute('data-scale-pill')).toBe('pill');
    view.rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive={false} />);
    width = 0; // hidden
    act(() => { window.dispatchEvent(new Event('resize')); });
    await flush();
    expect(box.getAttribute('data-scale-pill')).toBe('pill');
    width = 160;
    view.rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await flush();
    expect(box.getAttribute('data-scale-src')).toBe('秤');
    expect(box.getAttribute('data-scale-pill')).toBe('pill');
    // 測り用の span は毎回片付く（#1463 A 意見②・try/finally）
    expect(document.querySelectorAll('[data-scale-measure]').length).toBe(0);
  });

  it('札の押下でも入る（焦点を奪わない）', async () => {
    const { container, getByTestId } = await mount(truck());
    const name = cell(container, 0, 0);
    act(() => name.focus());
    takesOk(5620);
    fireEvent.click(getByTestId('scale-band'));
    await flush();
    expect(item(0).grossWeight).toBe('5620');
    expect(document.activeElement).toBe(name);
  });
  it('弹窗中と IME 組字中は取らない', async () => {
    await mount(truck());
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    shiftF9();
    await flush();
    modal.remove();
    fireEvent.keyDown(window, { key: 'F9', shiftKey: true, isComposing: true });
    fireEvent.keyDown(window, { key: 'F9', shiftKey: true, keyCode: 229 });
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('🔴 自動で取り込まない: 読み値が安定しても人が押すまで欄は空', async () => {
    await mount(truck({ stable: false }));
    await reading(truck());
    await reading(truck({ seq: 9 }));
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('');
  });
  it('🔴 同じ読み値は 2 行へ入れない: この単で取込済なら入れ直しの出口だけ言う', async () => {
    const { getByTestId } = await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    await reading(truck({ taken: true }));
    expect(getByTestId('scale-band-to').textContent).toContain('1行目');
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(getByTestId('scale-band-to').textContent).toContain('Delete');
  });
  it('🔴 別の単で取込済の読み値: 前の取り入れの行を言わず、Delete の出口も言わない（実機で発見）', async () => {
    const { getByTestId } = await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    await reading(truck({ value: 7000, seq: 8, taken: true }));
    expect(getByTestId('scale-band-to').textContent).not.toContain('1行目');
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(getByTestId('scale-band-to').textContent).not.toContain('Delete');
  });
});

describe('裁定 215 ⑤ 予約（実機の 460→1070 変動→1070 安定）', () => {
  it('🔴 ① 700kg 未満で揺れている間（460）に押すと車待ち、1070 が安定したら入る（D 稿 7BtAJkyZ ①・実機の 460→1070）', async () => {
    const { getByTestId } = await mount(truck({ value: 460, stable: false }));
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    expect(scale.take).not.toHaveBeenCalled();
    await reading(truck({ value: 1070, stable: false, seq: 8 }));
    expect(scale.take).not.toHaveBeenCalled();
    takesOk(1070, 9);
    await reading(truck({ value: 1070, seq: 9 }));
    expect(scale.take).toHaveBeenCalledWith('truck', 9, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('1070');
    expect(getByTestId('scale-band').dataset.band).not.toBe('waitTruck');
  });
  it('揺れている間（700kg 以上）に押すと予約、安定で入る', async () => {
    const { getByTestId } = await mount(truck({ value: 1070, stable: false, seq: 8 }));
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('reserved');
    expect(scale.take).not.toHaveBeenCalled();
    takesOk(1070, 9);
    await reading(truck({ value: 1070, seq: 9 }));
    expect(scale.take).toHaveBeenCalledWith('truck', 9, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('1070');
    expect(getByTestId('scale-band').dataset.band).not.toBe('reserved');
  });
  it('予約中の行き先は固定（途中で別の重量格へ移っても動かない）', async () => {
    const { container, getByTestId } = await mount(truck({ value: 460, stable: false }));
    shiftF9();
    await flush();
    act(() => cell(container, 2, 2).focus());
    await flush();
    expect(getByTestId('scale-band-to').textContent).toContain('1行目 総重量');
    takesOk(1070, 9);
    await reading(truck({ value: 1070, seq: 9 }));
    expect(item(0).grossWeight).toBe('1070');
    expect(item(2).emptyWeight).toBe('');
  });
  it('Esc で取消・以後の安定で入らない', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    shiftF9();
    await flush();
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
    expect(getByTestId('scale-band-to').textContent).toContain('取り消しました');
    await reading(truck({ seq: 9 }));
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('秤が 0 に戻ると取消（車が去った）', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    shiftF9();
    await flush();
    await reading(truck({ value: 0, stable: false }));
    expect(getByTestId('scale-band-to').textContent).toContain('0 に戻った');
    await reading(truck({ seq: 9 }));
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('20 秒で取消', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    vi.useFakeTimers();
    shiftF9();
    await act(async () => { await vi.advanceTimersByTimeAsync(19_900); });
    expect(getByTestId('scale-band').dataset.band).toBe('reserved');
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(getByTestId('scale-band-to').textContent).toContain('20 秒');
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('0 のときは予約ではなく ① 車待ち。車が載って安定したら入る（D 稿 7BtAJkyZ の試し画面「0・軽い値で F8＝車を待つ」・215 ⑤ を更正）', async () => {
    const { getByTestId } = await mount(truck({ value: 0 }));
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    expect(scale.take).not.toHaveBeenCalled();
    takesOk(3560, 9);
    await reading(truck({ value: 3560, seq: 9 }));
    expect(scale.take).toHaveBeenCalledWith('truck', 9, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('3560');
  });
  it('🔴 予約した行を消したら取消（下の行が繰り上がって空でも、別の品目へ入れない）', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    store().updateTabItem(tabId, 1, { productName: '銅' });
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('reserved');
    act(() => store().clearTabItemRow(tabId, 0));
    await flush();
    expect(item(0).productName).toBe('銅');
    expect(getByTestId('scale-band').dataset.band).not.toBe('reserved');
    await reading(truck({ seq: 9 }));
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('');
  });
  it('🔴 予約した行より上を消しても取消（同じ番号へ来た別の行へ入れない）', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    store().updateTabItem(tabId, 0, { grossWeight: '100' });
    store().updateTabItem(tabId, 1, { productName: '銅' });
    store().updateTabItem(tabId, 2, { productName: '真鍮' });
    await flush();
    act(() => cell(document.body, 1, 1)?.focus());
    await flush();
    // ② 1 行目が手打ちの 100kg ＝小秤の単。格は灰に退き、1 回目は呼び戻すだけ（D 稿 7BtAJkyZ 場面 B）
    expect(getByTestId('scale-band-rest')).toBeTruthy();
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('moving');
    expect(scale.take).not.toHaveBeenCalled();
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('reserved');
    expect(getByTestId('scale-band-to').textContent).toContain('2');
    act(() => store().clearTabItemRow(tabId, 0));
    await flush();
    expect(getByTestId('scale-band').dataset.band).not.toBe('reserved');
    await reading(truck({ seq: 9 }));
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('別の行を直しても予約は残る（予約した行の物は変わらない）', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    store().updateTabItem(tabId, 1, { productName: '銅' });
    shiftF9();
    await flush();
    act(() => store().updateTabItem(tabId, 1, { productName: '真鍮' }));
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('reserved');
  });
  it('予約した格を手で埋めたら取消（後の手入力を上書きしない）', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    shiftF9();
    await flush();
    act(() => store().updateTabItem(tabId, 0, { grossWeight: '999' }));
    await flush();
    expect(getByTestId('scale-band').dataset.band).not.toBe('reserved');
    await reading(truck({ seq: 9 }));
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('999');
  });
});

describe('裁定 215 ⑥ 読み値を返す', () => {
  it('秤の値を消すと discard・印が消え、行き先が戻る', async () => {
    const { getByTestId } = await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    act(() => store().updateTabItem(tabId, 0, { grossWeight: '' }));
    await flush();
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('truck', 7);
    expect(item(0).scaleMarks?.gross).toBeUndefined();
    expect(getByTestId('scale-band-to').textContent).toBe('→ 1行目 総重量・0428');
  });
  it('手打ちで上書きも同じ。皮重待ちにも数えない', async () => {
    const { getByTestId } = await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    act(() => store().updateTabItem(tabId, 0, { grossWeight: '5600' }));
    await flush();
    expect(scale.discard).toHaveBeenCalledWith('truck', 7);
    expect(getByTestId('scale-band-to').textContent).toBe('→ 2行目 総重量・0428');
  });
  it('discard が失敗しても止めない', async () => {
    scale.discard.mockRejectedValue(new Error('down'));
    await mount(truck());
    takesOk(5620);
    shiftF9();
    await flush();
    act(() => store().updateTabItem(tabId, 0, { grossWeight: '' }));
    await flush();
    expect(item(0).scaleMarks?.gross).toBeUndefined();
  });
});

describe('裁定 215 ⑦ 上と同じ', () => {
  // 裁定 313 ②: 条は行き先の行が使われた時だけ出る（ここでは 2 行目に品名）。Ctrl+Shift+D は条が無くても効く（下の試験）
  const chain = async (nextName = 'アルミ') => {
    store().updateTabItem(tabId, 0, { grossWeight: '5620', emptyWeight: '4380' });
    store().updateTabItem(tabId, 1, { productName: nextName });
    return mount(truck({ value: 4380, taken: true }));
  };
  it('裁定 313 ②: 2 行目が空（品名なし・光標なし・新しい読み値なし）なら条は出ないが、Ctrl+Shift+D は入る', async () => {
    const { queryByTestId } = await chain('');
    expect(queryByTestId('scale-copy')).toBeNull();
    expect(fireEvent.keyDown(window, { key: 'D', ctrlKey: true, shiftKey: true })).toBe(false);
    await flush();
    expect(item(1).grossWeight).toBe('4380');
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('札に 1 行足し、Ctrl+Shift+D で入る。取秤に数えず来源は複', async () => {
    const { container, getByTestId } = await chain();
    expect(getByTestId('scale-copy').textContent).toContain('上の皮重と同じ');
    expect(getByTestId('scale-copy').textContent).toContain('Ctrl+Shift+D');
    expect(fireEvent.keyDown(window, { key: 'D', ctrlKey: true, shiftKey: true })).toBe(false);
    await flush();
    expect(item(1).grossWeight).toBe('4380');
    expect(item(1).scaleMarks?.gross).toEqual({ kind: 'copy', value: 4380, at: expect.any(Number) });
    expect(scale.take).not.toHaveBeenCalled();
    // 来源の胶囊は格の箱（input の親）に付く・複写は「複」・時刻つきの title（D 草稿 Gn96tUfX5TjsiT8LPHp64r）
    const box = cell(container, 1, 1).parentElement!;
    expect(box.getAttribute('data-scale-src')).toBe('複');
    expect(box.getAttribute('data-scale-kind')).toBe('copy');
    expect(box.getAttribute('title')).toMatch(/^上の行から複写 \d{2}:\d{2}$/);
    expect(cell(container, 1, 1).closest('td')!.hasAttribute('data-scale-src')).toBe(false);
  });
  it('複写の後は同じ行の皮重が行き先。消しても discard しない', async () => {
    const { getByTestId } = await chain();
    fireEvent.click(getByTestId('scale-copy'));
    await flush();
    await reading(truck({ value: 3760, seq: 9 }));
    expect(getByTestId('scale-band-to').textContent).toBe('→ 2行目 皮重・0428');
    act(() => store().updateTabItem(tabId, 1, { grossWeight: '' }));
    await flush();
    expect(scale.discard).not.toHaveBeenCalled();
  });
  it('🔴 Ctrl+D は写せる時も写さない（「同じ客でタブ複製」のまま・裁定 215 更正）', async () => {
    await chain();
    expect(fireEvent.keyDown(window, { key: 'd', ctrlKey: true })).toBe(true);
    await flush();
    expect(item(1).grossWeight).toBe('');
  });
  it('写せない時の Ctrl+Shift+D は何も入れず、ブラウザの全タブ登録も開かない', async () => {
    await mount(truck());
    expect(fireEvent.keyDown(window, { key: 'D', ctrlKey: true, shiftKey: true })).toBe(false);
    await flush();
    expect(item(0).grossWeight).toBe('');
  });
});

describe('裁定 215 鍵の掛かった単', () => {
  it('行き先を出さず取らない（11-19 からは秤台条が「この伝票」の灰の条に替わる・読み値は出さない）', async () => {
    store().updateTabFields(tabId, { savedSlipId: 1, slipStatus: 'PRINTED' } as never);
    const { getByTestId, queryByTestId } = await mount(truck());
    expect(queryByTestId('scale-band')).toBeNull();
    expect(getByTestId('scale-band-rest').dataset.mode).toBe('locked');
    expect(getByTestId('scale-band-rest').textContent).not.toContain('5,620');
    shiftF9();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });
});

describe('裁定 238〔仮番〕 秤台条と格の預填（D 稿 BWQQB1Ujkupt2B48XzMcK1 S1）', () => {
  it('秤台条は品目明細の見出しの外（見出しの下の置き場）に 1 本。OFF の間の置き場は空', async () => {
    const { container, getByTestId } = await mount(truck());
    const band = getByTestId('scale-band');
    expect(getByTestId('scale-band-host').contains(band)).toBe(true);
    expect(container.querySelector('.entry-form__items-heading')?.contains(band)).toBe(false);
    expect(band.dataset.tone).toBe('ready');
    expect(getByTestId('scale-band-value').textContent).toContain('5,620');
    cleanup();
    const offView = await mount(off);
    expect(offView.getByTestId('scale-band-host').childElementCount).toBe(0);
  });

  it('二回計量の進み具合: 総重量が「今」・皮重と正味は後', async () => {
    const { getByTestId } = await mount(truck());
    const steps = [...getByTestId('scale-band-steps').querySelectorAll('[data-step]')].map(el => `${(el as HTMLElement).dataset.step}:${(el as HTMLElement).dataset.state}`);
    expect(steps).toEqual(['gross:now', 'tare:todo', 'net:todo']);
  });

  it('格の小札を押すと入る（書くのは押したときだけ）', async () => {
    const { getByTestId } = await mount(truck());
    expect(item(0).grossWeight).toBe('');
    takesOk(5620);
    fireEvent.click(getByTestId('scale-cell-ghost-take'));
    await flush();
    expect(scale.take).toHaveBeenCalledWith('truck', 7, expect.objectContaining({ targetSlipId: null, targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('5620');
  });

  it('手で打つと預填はどく', async () => {
    const { container, queryByTestId } = await mount(truck());
    expect(queryByTestId('scale-cell-ghost')).not.toBeNull();
    const gross = cell(container, 0, 1);
    act(() => gross.focus());
    fireEvent.change(gross, { target: { value: '7' } });
    await flush();
    expect(queryByTestId('scale-cell-ghost')).toBeNull();
  });

  it('揺れている間は灰で預填・条は琥珀', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    expect(getByTestId('scale-band').dataset.tone).toBe('wait');
    expect(getByTestId('scale-cell-ghost').dataset.ready).toBe('false');
  });
});

describe('裁定 238〔仮番〕 本地窓の実機指摘 11-07', () => {
  it('② 入れた直後の緑は 3 秒だけ。過ぎたら灰（次の計量を待つ）', async () => {
    const { getByTestId } = await mount(truck({ taken: true }));
    expect(getByTestId('scale-band').dataset.tone).toBe('taken');
    await act(() => new Promise((resolve) => setTimeout(resolve, 3100)));
    expect(getByTestId('scale-band').dataset.tone).toBe('idle');
  });

  it('③ 取消の一言が出ている間に予約し直したら、すぐ予約の画面（取り消した画面に見せない）', async () => {
    const { getByTestId } = await mount(truck({ stable: false }));
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('reserved');
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
    expect(getByTestId('scale-band').dataset.tone).toBe('notice');
    shiftF9();
    await flush();
    const band = getByTestId('scale-band');
    expect(band.dataset.band).toBe('reserved');
    expect(band.dataset.tone).toBe('wait');
    expect(getByTestId('scale-band-value').textContent).toContain('5,620');
    expect(getByTestId('scale-band-action').textContent).not.toBe('');
  });

  it('④ 秤に車が無い（0）は灰', async () => {
    const { getByTestId } = await mount(truck({ value: 0 }));
    expect(getByTestId('scale-band').dataset.tone).toBe('idle');
    expect(getByTestId('scale-band').className).toContain('bg-gray-100');
  });
});

/* 取数が終わったら大秤の格は灰に退く（295〔仮番〕）: 灰の間の F8 は大秤を戻すだけで、読み値を格へ書かない（秤の上は多分次の車） */
describe('新しい配置: 灰の大秤の格で F8 を押しても読み値を書かない', () => {
  const send = (detail: string) => () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail })); };
  const dispatchScale = { scaleGross: send('scaleGross'), scaleTare: send('scaleTare'), scaleSmall: send('scaleSmall') };
  function KeyHost() { useOrderShortcuts(dispatchScale); return null; }
  afterEach(() => { act(() => useOrderLayoutStore.setState({ layout: 'classic' })); });

  it('保存して直していない伝票: F8 → 大秤が戻るだけ・取り入れない・総重量は元のまま', async () => {
    act(() => useOrderLayoutStore.setState({ layout: 'rail', operatorId: null }));
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '1200', emptyWeight: '200', unitPrice: '50' });
    const { getByTestId, queryByTestId } = await mount(truck({ value: 5620, seq: 9 }));
    // mount が品名・車番を入れて dirty にするので、保存済み・未変更は後から置く
    act(() => { store().updateTabFields(tabId, { savedSlipId: 9101, savedSlipNo: 100101, slipStatus: 'SAVED', isDirty: false }); });
    await flush();
    render(<KeyHost />);
    expect(getByTestId('rail-slip-weighing').getAttribute('data-mode')).toBe('rest');

    takesOk(5620, 9);
    fireEvent.keyDown(window, { key: 'F8', code: 'F8' });
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('1200');
    expect(queryByTestId('rail-slip-weighing')).toBeNull();
  });
});

/* 元の配置（既定）の秤台条も同じ規矩（大王 11-19 問答卡「要，旧版也照改」・旧版草稿 Bb5jWyMxwVu3TzvniZCHvC Q1「A」Q2）:
   取数が終わったら同じ席で灰の「この伝票の計量」・読み値は出さない・叫び戻しは 重量の格／⇧F9・F8／「もう一度量る」 */
describe('裁定 296 元の配置: 取数が終わった秤台条は灰の「この伝票の計量」', () => {
  async function savedClean() {
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '1200', emptyWeight: '200', unitPrice: '50' });
    const view = await mount(truck({ value: 5620, seq: 9 }));
    act(() => { store().updateTabFields(tabId, { savedSlipId: 9101, savedSlipNo: 100101, slipStatus: 'SAVED', isDirty: false }); });
    await flush();
    return view;
  }

  it('保存して直していない伝票: 秤台条の席に灰の条・この伝票の正味（「正味」と書く）・読み値は出さない', async () => {
    const { getByTestId, queryByTestId } = await savedClean();
    expect(queryByTestId('scale-band')).toBeNull();
    const rest = getByTestId('scale-band-rest');
    expect(rest.dataset.mode).toBe('rest');
    expect(getByTestId('scale-band-host').contains(rest)).toBe(true);
    expect(getByTestId('scale-band-rest-net').textContent).toContain('正味');
    expect(getByTestId('scale-band-rest-net').textContent).toContain('1,000.0');
    expect(getByTestId('scale-band-rest-formula').textContent).toContain('総重量 1,200.0 − 皮重 200.0');
    expect(rest.textContent).not.toContain('5,620');
    // 同じ高さ（裁定 111）: 実時の条と同じ 60／76px
    expect(rest.className).toContain('h-[60px]');
    expect(rest.className).toContain('min-[1680px]:h-[76px]');
    expect(getByTestId('scale-band-wake').querySelector('kbd')?.textContent).toBe('F8');
    // 履歴の釦は同じ所に残る
    expect(getByTestId('scale-history-open')).toBeTruthy();
  });

  it('「もう一度量る」を押すと実時の秤台条に戻る', async () => {
    const { getByTestId, queryByTestId } = await savedClean();
    fireEvent.click(getByTestId('scale-band-wake'));
    await flush();
    expect(queryByTestId('scale-band-rest')).toBeNull();
    expect(getByTestId('scale-band').textContent).toContain('5,620');
  });

  it('灰の間の ⇧F9: 秤台条が戻るだけで読み値を格へ書かない', async () => {
    const { getByTestId, queryByTestId } = await savedClean();
    takesOk(5620, 9);
    shiftF9();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('1200');
    expect(queryByTestId('scale-band-rest')).toBeNull();
    expect(getByTestId('scale-band')).toBeTruthy();
  });

  it('総重量の格を押すと実時の秤台条に戻る', async () => {
    const { container, getByTestId, queryByTestId } = await savedClean();
    act(() => { cell(container, 0, 1).focus(); });
    await flush();
    expect(queryByTestId('scale-band-rest')).toBeNull();
    expect(getByTestId('scale-band')).toBeTruthy();
  });

  it('鎖定した伝票（印刷済）: 札は「この伝票」・「もう一度量る」は無い', async () => {
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '1200', emptyWeight: '200', unitPrice: '50' });
    store().updateTabFields(tabId, { savedSlipId: 1, slipStatus: 'PRINTED' } as never);
    const { getByTestId, queryByTestId } = await mount(truck());
    expect(getByTestId('scale-band-rest-chip').textContent).toBe('この伝票');
    expect(queryByTestId('scale-band-wake')).toBeNull();
    expect(getByTestId('scale-band-rest-net').textContent).toContain('1,000.0');
  });

  it('入力中（未保存）の伝票は今までどおり実時の秤台条', async () => {
    const { getByTestId, queryByTestId } = await mount(truck());
    expect(queryByTestId('scale-band-rest')).toBeNull();
    expect(getByTestId('scale-band').textContent).toContain('5,620');
  });
});
