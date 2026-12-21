// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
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
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { resetTruckSession, useTruckSessionStore } from '../stores/useTruckSessionStore';
import { truckMark } from '../utils/scaleTruckEntry';

/*
 * 大秤が小秤の客の単・別のタブを乱さない（大王 2026-12-05「全按草稿做」・D 稿 7BtAJkyZ）。開単頁を丸ごと描いて 4 条を通す。
 * 判断の細部は utils の試験（scaleTruckQuiet / scaleTruckEntry / railCheckout / scaleBandFace）。ここは繋ぎ目だけを見る。数は虚構
 */
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const truck = (over: Partial<ScaleOne> = {}): ScaleOne => ({ enabled: true, connected: true, value: 5620, stable: true, seq: 7, taken: false, ageMs: 100, step: 10, ...over });
const smallOn: ScaleOne = { enabled: true, connected: true, value: 128.3, stable: true, seq: 5, taken: false, ageMs: 100, step: 0.5 };
const both = (t: ScaleOne, s: ScaleOne = off): ScaleBoth => ({ token: 'b:1', small: s, truck: t });

const store = () => useSlipTabStore.getState();
let tabId: string;
const item = (row: number, id = tabId) => store().getTab(id)!.items[row];
const cell = (c: HTMLElement, row: number, col: number) => c.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${col}"]`)!;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const shiftF9 = () => fireEvent.keyDown(window, { key: 'F9', shiftKey: true });
const reading = async (t: ScaleOne, s: ScaleOne = off) => { act(() => useScaleStore.getState().set(both(t, s))); await flush(); };
const takesOk = (value: number, seq = 7) => scale.take.mockResolvedValueOnce({ ok: true, code: 'OK', value, seq });
const typeIn = async (c: HTMLElement, row: number, col: number, value: string) => {
  fireEvent.change(cell(c, row, col), { target: { value } });
  await flush();
};

async function mount(t: ScaleOne, s: ScaleOne = off) {
  scale.status.mockResolvedValue(both(t, s));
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
  // 「今の 1 台」は全タブで 1 つ・前の用例の車を持ち越さない
  useScaleStore.getState().set(null);
  resetTruckSession();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetTruckSession(); });

describe('① 700kg 未満は車ではない: 灰で待ち、押すと車を待つ', () => {
  it('安定した 460: 灰の「車ではありません」・格に預填も標示も出さない・押すと車待ち（入れない）', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck({ value: 460 }));
    expect(getByTestId('scale-band').dataset.band).toBe('light');
    expect(getByTestId('scale-band').dataset.tone).toBe('idle');
    expect(getByTestId('scale-band-to').textContent).toContain('車ではありません');
    expect(queryByTestId('scale-cell-ghost')).toBeNull();
    expect(container.querySelector('[data-scale-target]')).toBeNull();
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    expect(getByTestId('scale-band-to').textContent).toContain('車を待っています');
    // 待っている間は行き先の格に標示（押せばこの格へ入る）
    expect(cell(container, 0, 1).hasAttribute('data-scale-target')).toBe(true);
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('空のまま 0 に戻らない（後端の emptyMin）: 同じ帯が琥珀になり字だけ替わる・押せば今までどおり車待ち', async () => {
    const { getByTestId } = await mount(truck({ value: 30, emptyMin: 12 }));
    expect(getByTestId('scale-band').dataset.band).toBe('light');
    expect(getByTestId('scale-band').dataset.tone).toBe('notice');
    expect(getByTestId('scale-band-to').textContent).toBe('空のまま 30 kg（12 分）・秤のゼロを押してください');
    expect(getByTestId('scale-band-value').textContent).toContain('30');
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    expect(getByTestId('scale-band-to').textContent).toContain('車を待っています');
    await reading(truck({ value: 0, seq: 9 }));
    expect(getByTestId('scale-band-to').textContent).not.toContain('空のまま');
  });

  it('車待ちの間にもう一度押すと、今の値（650）をそのまま入れる（多くて 2 回）', async () => {
    const { getByTestId } = await mount(truck({ value: 650, seq: 8 }));
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    expect(getByTestId('scale-band-action').textContent).toContain('650 を入れる');
    takesOk(650, 8);
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(scale.take).toHaveBeenCalledWith('truck', 8, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('650');
    expect(getByTestId('scale-band').dataset.band).not.toBe('waitTruck');
  });

  it('車待ちは Esc で取消・後から車が載って安定しても入れない', async () => {
    const { getByTestId } = await mount(truck({ value: 0 }));
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
    expect(getByTestId('scale-band').dataset.band).not.toBe('waitTruck');
    await reading(truck({ value: 3560, seq: 9 }));
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('');
  });

  it('20 秒車が来なければ「車が来なかった」と灰の一言で取り消す', async () => {
    const { getByTestId } = await mount(truck({ value: 0 }));
    vi.useFakeTimers();
    shiftF9();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    // 残りの秒を数える（1 秒ごとに描き直す）
    expect(getByTestId('scale-band-to').textContent).toContain('15 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(14_900); });
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(getByTestId('scale-band-to').textContent).toContain('車が来なかった');
    // 琥珀で騒がない
    expect(getByTestId('scale-band').dataset.tone).not.toBe('notice');
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('🔴 タブを離れたら車待ちをやめる（その間に車が来ても、戻っても入れない）', async () => {
    const view = await mount(truck({ value: 0 }));
    shiftF9();
    await flush();
    expect(view.getByTestId('scale-band').dataset.band).toBe('waitTruck');
    view.rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive={false} />);
    await flush();
    await reading(truck({ value: 3560, seq: 9 }));
    view.rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('');
    expect(view.getByTestId('scale-band').dataset.band).toBe('ready');
  });
});

describe('② 小秤の単（手で打った 700kg 未満だけ）は大秤の格が灰に退く', () => {
  it('元の配置: 小さい重さを打つと秤台条が灰の「この伝票」・手入力の回数・大秤の読み値は出さない', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck());
    expect(getByTestId('scale-band')).toBeTruthy();
    await typeIn(container, 0, 1, '650');
    expect(queryByTestId('scale-band')).toBeNull();
    const rest = getByTestId('scale-band-rest');
    expect(rest.dataset.small).toBe('');
    expect(getByTestId('scale-band-rest-chip').textContent).toBe('この伝票');
    expect(getByTestId('scale-band-rest-formula').textContent).toBe('手入力 1 回・大秤は読んでいません');
    expect(rest.textContent).not.toContain('5,620');
    // 空いた格に大秤の青い枠を残さない（「大秤がそこへ入る」と見えて小秤の客の単の邪魔になる）
    expect(container.querySelector('[data-scale-target]')).toBeNull();
  });

  it('重量の格を押しても起きない・小秤の札は残る（小秤の客は小秤で量る）', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck(), smallOn);
    await typeIn(container, 0, 1, '12.5');
    act(() => cell(container, 1, 1).focus());
    await flush();
    expect(getByTestId('scale-band-rest').dataset.small).toBe('');
    expect(queryByTestId('scale-band')).toBeNull();
    // 札には小秤だけ（大秤の行・預填は出さない）
    expect(getByTestId('scale-card').textContent).toContain('128');
    expect(getByTestId('scale-card').textContent).not.toContain('5,620');
    expect(queryByTestId('scale-cell-ghost')).toBeNull();
  });

  it('⇧F9 の 1 回目は呼び戻すだけ（入れない）', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck());
    await typeIn(container, 0, 1, '650');
    takesOk(5620, 7);
    shiftF9();
    await flush();
    expect(queryByTestId('scale-band-rest')).toBeNull();
    expect(getByTestId('scale-band')).toBeTruthy();
    expect(scale.take).not.toHaveBeenCalled();
    expect(item(0).grossWeight).toBe('650');
  });

  it('呼び戻した時が軽い値（人・小物）なら、その 1 回で車待ちも始める', async () => {
    const { container, getByTestId } = await mount(truck({ value: 460 }));
    await typeIn(container, 0, 1, '650');
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('呼び戻した後に小さい行をもう 1 行打つと、また灰に退く', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck());
    await typeIn(container, 0, 1, '650');
    fireEvent.click(getByTestId('scale-band-wake'));
    await flush();
    expect(getByTestId('scale-band')).toBeTruthy();
    store().updateTabItem(tabId, 1, { productName: '銅' });
    await typeIn(container, 1, 1, '120');
    expect(queryByTestId('scale-band')).toBeNull();
    expect(getByTestId('scale-band-rest-formula').textContent).toBe('手入力 2 回・大秤は読んでいません');
  });

  it('700kg 以上を打った単は小秤の単ではない（今までどおり実時の秤台条）', async () => {
    const { container, getByTestId, queryByTestId } = await mount(truck());
    await typeIn(container, 0, 1, '1200');
    expect(queryByTestId('scale-band-rest')).toBeNull();
    expect(getByTestId('scale-band')).toBeTruthy();
  });

  it('新しい配置: 右栏の大秤の格が「この伝票」の計量表に替わる', async () => {
    act(() => useOrderLayoutStore.setState({ layout: 'rail', operatorId: null }));
    const { container, getByTestId } = await mount(truck());
    await typeIn(container, 0, 1, '650');
    const weighing = getByTestId('rail-slip-weighing');
    expect(weighing.dataset.mode).toBe('rest');
    expect(weighing.dataset.small).toBe('');
    expect(weighing.querySelector('.rail-weigh__foot-src')?.textContent).toBe('手入力 1 回・大秤は読んでいません');
  });
});

describe('③ 別のタブで入れた車: 灰で「どのタブか」・帯で移る・2 回目で入れる', () => {
  /** 車番 304 のタブがこの車（seq 7・3,560kg）を入れた */
  function ownerTab() {
    store().addTab();
    const id = store().activeTabId;
    store().updateTabFields(id, { plateNo: '304' });
    store().updateTabItem(id, 0, { productName: '合成鉄', grossWeight: '3560', scaleMarks: { gross: truckMark('truck', 7, 3560)! } });
    store().setActiveTab(tabId);
    useTruckSessionStore.getState().take(id, 7);
    return id;
  }

  it('帯は灰の「この車は「304」のタブで入れています」・右の席は「304 へ」・格に標示しない', async () => {
    ownerTab();
    const { container, getByTestId } = await mount(truck({ value: 3570, seq: 8 }));
    expect(getByTestId('scale-band').dataset.band).toBe('other');
    expect(getByTestId('scale-band').dataset.tone).toBe('idle');
    expect(getByTestId('scale-band-to').textContent).toBe('この車は「304」のタブで入れています');
    expect(getByTestId('scale-band-action').textContent).toContain('304 へ');
    expect(container.querySelector('[data-scale-target]')).toBeNull();
  });

  it('帯を押すとそのタブへ移る（入れない・打ちかけの格は離す）', async () => {
    const owner = ownerTab();
    const { container, getByTestId } = await mount(truck({ value: 3570, seq: 8 }));
    act(() => cell(container, 1, 1).focus());
    await flush();
    fireEvent.click(getByTestId('scale-band'));
    await flush();
    expect(store().activeTabId).toBe(owner);
    expect(document.activeElement).toBe(document.body);
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('⇧F9 の 1 回目は案内だけ（琥珀）・2 回目でこの伝票にも入れる', async () => {
    ownerTab();
    const { container, getByTestId } = await mount(truck({ value: 3570, seq: 8 }));
    shiftF9();
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('otherHint');
    expect(getByTestId('scale-band').dataset.tone).toBe('notice');
    expect(getByTestId('scale-band-to').textContent).toContain('304 の車・もう一度押すと入れます');
    expect(cell(container, 0, 1).hasAttribute('data-scale-target')).toBe(true);
    expect(scale.take).not.toHaveBeenCalled();
    takesOk(3570, 8);
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(scale.take).toHaveBeenCalledWith('truck', 8, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('3570');
  });

  it('🔴 タブ 0428 で ⇧F9 で入れた車は、別のタブの帯に「0428」と出る（入れた所から繋がる）', async () => {
    await mount(truck({ value: 3560, seq: 7 }));
    takesOk(3560, 7);
    shiftF9();
    await flush();
    expect(item(0).grossWeight).toBe('3560');
    // 次の客のタブを開く（0428 のタブは隠れたまま載っている）
    store().addTab();
    const next = store().activeTabId;
    store().updateTabItem(next, 0, { productName: '合成鉄' });
    const other = render(<SlipForm tabId={next} products={[]} operators={[]} isActive />);
    await flush();
    const band = within(other.container).getByTestId('scale-band');
    expect(band.dataset.band).toBe('other');
    expect(within(other.container).getByTestId('scale-band-to').textContent).toBe('この車は「0428」のタブで入れています');
  });

  it('秤が 0 に戻って次の車が載ったら、前のタブの話はしない', async () => {
    ownerTab();
    const { getByTestId } = await mount(truck({ value: 3570, seq: 8 }));
    expect(getByTestId('scale-band').dataset.band).toBe('other');
    await reading(truck({ value: 0, seq: 9 }));
    await reading(truck({ value: 2400, seq: 10 }));
    expect(getByTestId('scale-band').dataset.band).toBe('ready');
  });
});

describe('④ その格にありえない値: 琥珀で訳を言い、2 回目で入れる', () => {
  it('総重量 3,560 を手で打った行の皮重の格で 3,560: 「皮重にしては重すぎます」・1 回目は入れない・2 回目で入れる', async () => {
    const { container, getByTestId } = await mount(truck({ value: 3560, seq: 8 }));
    await typeIn(container, 0, 1, '3560');
    act(() => cell(container, 0, 2).focus());
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('impossible');
    expect(getByTestId('scale-band').dataset.tone).toBe('notice');
    expect(getByTestId('scale-band-to').textContent).toContain('皮重にしては重すぎます（総重量 3,560）');
    expect(cell(container, 0, 2).hasAttribute('data-scale-target')).toBe(false);
    shiftF9();
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(getByTestId('scale-band').dataset.band).toBe('again');
    expect(getByTestId('scale-band-to').textContent).toContain('もう一度押すとこのまま入れます');
    expect(cell(container, 0, 2).hasAttribute('data-scale-target')).toBe(true);
    takesOk(3560, 8);
    shiftF9();
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(scale.take).toHaveBeenCalledWith('truck', 8, expect.objectContaining({ targetRow: 0, targetField: 'tare' }));
    expect(item(0).emptyWeight).toBe('3560');
  });
});

describe('F8 も同じ（☰ のキーを通す）', () => {
  const send = (detail: string) => () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail })); };
  function KeyHost() { useOrderShortcuts({ scaleGross: send('scaleGross'), scaleTare: send('scaleTare'), scaleSmall: send('scaleSmall') }); return null; }

  it('0 で F8 → 車待ち・車が載って安定したら総重量へ入る', async () => {
    const { getByTestId } = await mount(truck({ value: 0 }));
    render(<KeyHost />);
    fireEvent.keyDown(window, { key: 'F8', code: 'F8' });
    await flush();
    expect(getByTestId('scale-band').dataset.band).toBe('waitTruck');
    takesOk(3560, 9);
    await reading(truck({ value: 3560, seq: 9 }));
    expect(scale.take).toHaveBeenCalledWith('truck', 9, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(item(0).grossWeight).toBe('3560');
  });
});
