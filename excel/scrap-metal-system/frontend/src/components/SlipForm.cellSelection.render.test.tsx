// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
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
const store = () => useSlipTabStore.getState();
let tabId: string;
const rows = () => store().getTab(tabId)!.items.length;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const cell = (container: HTMLElement, row: number, col: number) => container.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${col}"]`)!;
const chip = () => document.querySelector('[data-testid="cell-selection-sum"]');
const selectedCount = (container: HTMLElement) => container.querySelectorAll('td[data-cell-selected="true"]').length;

function mount() {
  store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '100.5', unitPrice: '30' });
  store().updateTabItem(tabId, 1, { productName: '合成鉄', grossWeight: '200', unitPrice: '34' });
  store().updateTabItem(tabId, 2, { productName: '合成鉄', grossWeight: '49.5', unitPrice: '40' });
  return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}

describe('列内セル選択（Q-26）: 3 つの手勢・統計・入力を止めない', () => {
  it('🔴 ① セルへ焦点＋Shift+別のセルを押す → 間の同じ列が選ばれ、合計・平均・個数が出る。store は変わらない', () => {
    const { container } = mount();
    const before = JSON.stringify(store().getTab(tabId)!.items);
    act(() => cell(container, 0, 1).focus());
    fireEvent.mouseDown(cell(container, 2, 1), { button: 0, shiftKey: true });
    expect(selectedCount(container)).toBe(3);
    expect(chip()?.textContent).toContain('350');
    expect(chip()?.textContent).toContain('116.67');
    expect(chip()?.textContent).toContain('3');
    expect(JSON.stringify(store().getTab(tabId)!.items)).toBe(before);
  });

  it('🔴 ② Shift+↓ で 1 行ずつ伸び、Shift+↑ で縮む。Esc で解除', () => {
    const { container } = mount();
    act(() => cell(container, 0, 1).focus());
    fireEvent.keyDown(cell(container, 0, 1), { key: 'ArrowDown', shiftKey: true });
    expect(selectedCount(container)).toBe(2);
    fireEvent.keyDown(cell(container, 0, 1), { key: 'ArrowDown', shiftKey: true });
    expect(selectedCount(container)).toBe(3);
    fireEvent.keyDown(cell(container, 0, 1), { key: 'ArrowUp', shiftKey: true });
    expect(selectedCount(container)).toBe(2);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(selectedCount(container)).toBe(0);
    expect(chip()).toBeNull();
  });

  it('🔴 ③ Alt+押して他のセルへドラッグ → その範囲が選ばれる（マウスを放したら止まる）', () => {
    const { container } = mount();
    fireEvent.mouseDown(cell(container, 0, 1), { button: 0, altKey: true, buttons: 1 });
    fireEvent.mouseOver(cell(container, 1, 1), { buttons: 1 });
    expect(selectedCount(container)).toBe(2);
    fireEvent.mouseUp(window);
    fireEvent.mouseOver(cell(container, 2, 1), { buttons: 1 });
    expect(selectedCount(container)).toBe(2);
  });

  it('🔴 正味のセル（入力欄ではない）も、押す→Shift+押すで選べて合計が出る', () => {
    store().updateTabItem(tabId, 0, { netWeight: '100.5' });
    store().updateTabItem(tabId, 1, { netWeight: '200' });
    const { container } = mount();
    const net = (r: number) => container.querySelector<HTMLElement>(`td[data-sel-row="${r}"][data-sel-col="4.5"]`)!;
    act(() => net(0).focus());
    fireEvent.mouseDown(net(1), { button: 0, shiftKey: true });
    expect(chip()?.textContent).toContain('300.5');
    expect(selectedCount(container)).toBe(2);
  });

  it('列をまたぐと個数だけ（単位が違うので合計・平均は出さない）', () => {
    const { container } = mount();
    act(() => cell(container, 0, 1).focus());
    fireEvent.mouseDown(cell(container, 1, 5), { button: 0, shiftKey: true });
    expect(chip()?.textContent).toContain('只显示个数');
    expect(chip()?.textContent).not.toContain('合计');
  });

  it('🔴 選択中に打鍵（文字）すると解除される。矢印・Tab では解除しない', () => {
    const { container } = mount();
    act(() => cell(container, 0, 1).focus());
    fireEvent.keyDown(cell(container, 0, 1), { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(cell(container, 0, 1), { key: 'Tab' });
    fireEvent.keyDown(cell(container, 0, 1), { key: 'ArrowDown' });
    expect(selectedCount(container)).toBe(2);
    fireEvent.keyDown(cell(container, 0, 1), { key: '5' });
    expect(selectedCount(container)).toBe(0);
  });

  it('普通にセルを押したら選択は解除（編集へ戻る）。行番号で行を選ぶとセル選択は消える', () => {
    const { container } = mount();
    act(() => cell(container, 0, 1).focus());
    fireEvent.keyDown(cell(container, 0, 1), { key: 'ArrowDown', shiftKey: true });
    expect(selectedCount(container)).toBe(2);
    fireEvent.mouseDown(cell(container, 1, 1), { button: 0 });
    expect(selectedCount(container)).toBe(0);
    fireEvent.keyDown(cell(container, 0, 1), { key: 'ArrowDown', shiftKey: true });
    fireEvent.mouseDown(container.querySelector('[data-testid="row-number-0"]')!, { button: 0 });
    expect(chip()).toBeNull();
    expect(container.querySelector('[data-testid="row-selection-sum"]') ?? container.querySelector('[data-row-selected="true"]')).not.toBeNull();
  });

  it('🔴 Shift+↑↓ は既存のセル移動へ渡さない: 焦点は起点のセルに残り、先頭行の Shift+↑ でも客名の欄へ飛ばない', () => {
    const { container } = mount();
    const top = cell(container, 0, 1);
    act(() => top.focus());
    fireEvent.keyDown(top, { key: 'ArrowDown', shiftKey: true });
    expect(document.activeElement).toBe(top);
    fireEvent.keyDown(top, { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyDown(top, { key: 'ArrowUp', shiftKey: true });          // 先頭行でさらに ↑
    expect(document.activeElement).toBe(top);
    expect(selectedCount(container)).toBe(1);
  });

  it('🔴 行選択のあとで Shift+セルを押すと、行選択は消えてセルの選択印が出る（同時に 2 つ持たない）', () => {
    const { container } = mount();
    fireEvent.mouseDown(container.querySelector('[data-testid="row-number-0"]')!, { button: 0 });
    expect(container.querySelector('tr[data-row-selected="true"]')).not.toBeNull();
    act(() => cell(container, 0, 1).focus());
    fireEvent.mouseDown(cell(container, 2, 1), { button: 0, shiftKey: true });
    expect(container.querySelector('tr[data-row-selected="true"]')).toBeNull();
    expect(selectedCount(container)).toBe(3);
  });
});

describe('Ctrl/⌘＋セルで飛び飛びに選ぶ（大王 2026-10-26）', () => {
  it('🔴 1 行目の総重量に焦点 → Ctrl＋3 行目 → 2 つだけの合計。焦点も store も動かない', () => {
    const { container } = mount();
    const before = JSON.stringify(store().getTab(tabId)!.items);
    act(() => cell(container, 0, 1).focus());
    fireEvent.mouseDown(cell(container, 2, 1), { button: 0, ctrlKey: true });
    expect(selectedCount(container)).toBe(2);
    expect(cell(container, 1, 1).closest('td')!.hasAttribute('data-cell-selected')).toBe(false);
    expect(chip()?.textContent).toContain('150');
    expect(document.activeElement).toBe(cell(container, 0, 1));
    expect(JSON.stringify(store().getTab(tabId)!.items)).toBe(before);
  });

  it('🔴 もう一度 Ctrl＋同じセルで外れる。全部外せば小札も消える（⌘ でも同じ）', () => {
    const { container } = mount();
    act(() => cell(container, 0, 1).focus());
    fireEvent.mouseDown(cell(container, 2, 1), { button: 0, metaKey: true });
    fireEvent.mouseDown(cell(container, 2, 1), { button: 0, metaKey: true });
    expect(selectedCount(container)).toBe(1);
    expect(chip()?.textContent).toContain('100.5');
    fireEvent.mouseDown(cell(container, 0, 1), { button: 0, ctrlKey: true });
    expect(selectedCount(container)).toBe(0);
    expect(chip()).toBeNull();
  });

  it('🔴 Ctrl で足したあと Shift＋セルは足したセルを残したまま広げる', () => {
    const { container } = mount();
    act(() => cell(container, 0, 1).focus());
    fireEvent.mouseDown(cell(container, 2, 1), { button: 0, ctrlKey: true });
    fireEvent.mouseDown(cell(container, 1, 1), { button: 0, shiftKey: true });
    expect(selectedCount(container)).toBe(3);
    expect(chip()?.textContent).toContain('350');
  });

  it('列をまたいで Ctrl で足すと個数だけ。普通に押せば解除', () => {
    const { container } = mount();
    act(() => cell(container, 0, 1).focus());
    fireEvent.mouseDown(cell(container, 1, 5), { button: 0, ctrlKey: true });
    expect(selectedCount(container)).toBe(2);
    expect(chip()?.textContent).toContain('只显示个数');
    fireEvent.mouseDown(cell(container, 2, 1), { button: 0 });
    expect(selectedCount(container)).toBe(0);
  });
});
