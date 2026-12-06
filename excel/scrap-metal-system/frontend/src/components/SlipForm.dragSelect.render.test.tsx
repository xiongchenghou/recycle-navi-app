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

// jsdom は版面が無い。「いま指の下に居るセル」は elementFromPoint の差し替えで与える
const origEFP = document.elementFromPoint;
let under: Element | null = null;
beforeEach(() => { under = null; document.elementFromPoint = () => under; });
afterEach(() => { document.elementFromPoint = origEFP; });

const ptr = (type: string, target: EventTarget, x = 0, y = 0, extra: PointerEventInit = {}) =>
  act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, ...extra })); });
/** 起点セルを押し、(x,y) へ動かしてフレームを回す */
function dragTo(from: HTMLElement, to: HTMLElement, y = 40, extra: PointerEventInit = {}) {
  ptr('pointerdown', from, 0, 0, extra);
  under = to;
  ptr('pointermove', window, 0, y, extra);
  act(() => { vi.advanceTimersByTime(60); });   // rAF／保険タイマー（48ms）まで
}

describe('左ボタンのまま別のセルへ拖す（Alt 不要・2026-10-10）', () => {
  it('🔴 点一下（動かさない）は選択にならず、そのセルへ焦点が入ったまま編集できる', () => {
    const { container } = mount();
    const c = cell(container, 0, 1);
    ptr('pointerdown', c);
    act(() => c.focus());
    ptr('pointerup', window);
    expect(selectedCount(container)).toBe(0);
    expect(document.activeElement).toBe(c);
  });

  it('🔴 起点のセルの中で動かしても選択にならない（入力欄の文字選択のまま）', () => {
    const { container } = mount();
    const c = cell(container, 0, 1);
    ptr('pointerdown', c);
    under = c;
    ptr('pointermove', window, 30, 0);
    act(() => { vi.advanceTimersByTime(20); });
    expect(selectedCount(container)).toBe(0);
  });

  it('🔴 別のセルへ出ると矩形選択になり、同じ列の範囲の合計が出る。store は変わらない', () => {
    const { container } = mount();
    const before = JSON.stringify(store().getTab(tabId)!.items);
    dragTo(cell(container, 0, 1), cell(container, 2, 1));
    expect(selectedCount(container)).toBe(3);          // 枠は拖している最中から動く
    expect(chip()).toBeNull();                          // 統計は離したときに 1 回だけ（拖している間は再描画しない）
    ptr('pointerup', window);
    expect(chip()?.textContent).toContain('350');
    expect(JSON.stringify(store().getTab(tabId)!.items)).toBe(before);
  });

  it('列をまたぐ矩形も選べる（個数だけ・既存の統計規則のまま）', () => {
    const { container } = mount();
    dragTo(cell(container, 0, 1), cell(container, 1, 5));
    expect(selectedCount(container)).toBeGreaterThanOrEqual(6);
    ptr('pointerup', window);
    expect(chip()?.textContent).toContain('只显示个数');
  });

  it('🔴 矩形に入ったら起点の入力欄から焦点が外れ、数字・Delete を打っても どのセルの値も変わらない', () => {
    const { container } = mount();
    const c = cell(container, 0, 1);
    act(() => c.focus());
    const before = JSON.stringify(store().getTab(tabId)!.items);
    dragTo(c, cell(container, 2, 1));
    expect(document.activeElement).not.toBe(c);
    fireEvent.keyDown(document.body, { key: '5' });
    fireEvent.keyDown(document.body, { key: 'Delete' });
    fireEvent.keyDown(document.body, { key: 'Backspace' });
    ptr('pointerup', window);
    expect(JSON.stringify(store().getTab(tabId)!.items)).toBe(before);
  });

  it('🔴 離したあとの click は 1 回だけ吞まれる（終点のセルを編集に入れない）', () => {
    const { container } = mount();
    const end = cell(container, 2, 1);
    dragTo(cell(container, 0, 1), end);
    ptr('pointerup', window);
    const reached = vi.fn();
    document.addEventListener('click', reached);
    end.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(reached).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(80); });
    end.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(reached).toHaveBeenCalledTimes(1);
    document.removeEventListener('click', reached);
  });

  it('🔴 ペン・タッチでは始まらない（スクロール／署名を吞まない）', () => {
    const { container } = mount();
    dragTo(cell(container, 0, 1), cell(container, 2, 1), 40, { pointerType: 'touch' });
    expect(selectedCount(container)).toBe(0);
    dragTo(cell(container, 0, 1), cell(container, 2, 1), 40, { pointerType: 'pen' });
    expect(selectedCount(container)).toBe(0);
  });

  it('修飾キー付き（Shift／Ctrl）の押下は別の手勢なので拖選を始めない。品名（選べない列）からも始まらない', () => {
    const { container } = mount();
    dragTo(cell(container, 0, 1), cell(container, 2, 1), 40, { shiftKey: true });
    expect(selectedCount(container)).toBe(0);
    dragTo(cell(container, 0, 0), cell(container, 2, 1));
    expect(selectedCount(container)).toBe(0);
  });

  it('拖している最中の Esc は選択を取り消す', () => {
    const { container } = mount();
    dragTo(cell(container, 0, 1), cell(container, 2, 1));
    expect(selectedCount(container)).toBe(3);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(selectedCount(container)).toBe(0);
  });

  it('🔴 隠れたタブ（isActive=false）では何も張らない: 2 つ目のタブの拖選で、隠れた側の選択・焦点は変わらない', () => {
    store().addTab();
    const second = store().tabs[1].id;
    store().updateTabItem(second, 0, { productName: '合成鉄', grossWeight: '10' });
    store().updateTabItem(second, 1, { productName: '合成鉄', grossWeight: '20' });
    const a = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const b = render(<SlipForm tabId={second} products={[]} operators={[]} isActive={false} />);
    const bCell = cell(b.container, 0, 1);
    act(() => bCell.focus());
    dragTo(cell(a.container, 0, 1), cell(a.container, 1, 1));
    expect(selectedCount(a.container)).toBe(2);
    expect(selectedCount(b.container)).toBe(0);
    ptr('pointerdown', cell(b.container, 0, 1));
    under = cell(b.container, 1, 1);
    ptr('pointermove', window, 0, 40);
    act(() => { vi.advanceTimersByTime(20); });
    expect(selectedCount(b.container)).toBe(0); // 隠れたタブは拖しても選択にならない
  });

  it('いま見えているタブが隠れると選択は解ける', () => {
    const { container, rerender } = mount();
    dragTo(cell(container, 0, 1), cell(container, 1, 1));
    ptr('pointerup', window);
    expect(selectedCount(container)).toBe(2);
    rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive={false} />);
    expect(selectedCount(container)).toBe(0);
  });
});
