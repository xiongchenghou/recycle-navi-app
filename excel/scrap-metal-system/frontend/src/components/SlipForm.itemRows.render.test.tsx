// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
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
import SlipViewPrefsMenu from './SlipViewPrefsMenu';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });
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
describe('default row choice and live entry focus', () => {
  it('renders 3/5/7 choices, resizes an empty order and keeps the new-order preference', () => {
    // 初期行数は ☰ 菜単（SlipViewPrefsMenu）で選ぶ（品目明細の見出し 方案 A・大王 11-07）
    const view = render(<><SlipViewPrefsMenu /><SlipForm tabId={tabId} products={[]} operators={[]} isActive /></>);
    // 見出しの選択は手機だけ（md:hidden）。卓上の入口は ☰ だけ（#1429 の Codex 査読で手機分を戻した）
    expect(view.getByTestId('slip-default-rows-mobile').className).toMatch(/(^|\s)md:hidden(\s|$)/);
    fireEvent.click(view.getByTestId('slip-default-rows-mobile-5'));
    expect(rows()).toBe(5);
    expect(view.getByTestId('slip-default-rows-mobile-5').getAttribute('aria-pressed')).toBe('true');
    // 原生の select に戻さない（大王 11-01）
    expect(view.getByTestId('slip-default-rows-mobile').querySelector('select')).toBeNull();
    const group = within(view.getByTestId('slip-view-prefs')).getByRole('group', { name: '默认行数' });
    expect(Array.from(group.querySelectorAll('button'), b => b.textContent)).toEqual(['3', '5', '7']);
    for (const count of [5, 7, 3]) {
      fireEvent.click(view.getByTestId(`slip-default-rows-${count}`));
      expect(view.getByTestId(`slip-default-rows-${count}`).getAttribute('aria-pressed')).toBe('true');
      expect(rows()).toBe(count);
      expect(store().getTab(tabId)!.isDirty).toBe(false);
    }
    act(() => { store().addTab(); });
    expect(store().getTab(store().activeTabId)!.items).toHaveLength(3);
  });
  it('saving 中は手機の初期行数の 3 釦とも押せず、行数も変わらない（保存が終われば押せる）', () => {
    // A 審 #1452 の D3: `|| tab.saving` を外しても緑のままだった。保存中に行数を変えさせない
    act(() => { store().markTabSaving(tabId, true); });
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    for (const count of [3, 5, 7]) expect(view.getByTestId(`slip-default-rows-mobile-${count}`)).toHaveProperty('disabled', true);
    fireEvent.click(view.getByTestId('slip-default-rows-mobile-7'));
    expect(rows()).toBe(3);
    act(() => { store().markTabSaving(tabId, false); });
    for (const count of [3, 5, 7]) expect(view.getByTestId(`slip-default-rows-mobile-${count}`)).toHaveProperty('disabled', false);
  });
  it('appends once while typing in the last row and does not steal focus; Enter uses that spare row', () => {
    store().updateTabItem(tabId, 0, { productName: '合成鉄' });
    store().updateTabItem(tabId, 1, { productName: '合成銅' });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const weight = container.querySelector<HTMLInputElement>('input[data-entry-row="2"][data-entry-field="grossWeight"]')!;
    act(() => weight.focus());
    fireEvent.change(weight, { target: { value: '1' } });
    expect(rows()).toBe(4);
    expect(document.activeElement).toBe(weight);
    fireEvent.change(weight, { target: { value: '12' } });
    expect(rows()).toBe(4);
    expect(document.activeElement).toBe(weight);
    fireEvent.keyDown(weight, { key: 'Enter' });
    act(() => { vi.runOnlyPendingTimers(); });
    expect(rows()).toBe(4);
    expect(document.activeElement).toBe(container.querySelector('input[data-entry-row="3"][data-entry-field="grossWeight"]'));
  });
  // 大王 09-27「无论如何让我往下加」・総司令 10-05: 「＋ 行を追加」は押したら必ず 1 行増える。
  // 末行が空でも「もう空行があるから」と焦点だけ移して終わらせない。
  it('「＋ 行を追加」always appends a row, even when the last row is empty, and focuses the first usable blank', () => {
    // 見出しの「＋ 行を追加」は 7 行以上の表に出る（utils/slipContinuation.offersAddRow）。既定 7 行で始める。
    useSlipTabStore.setState({ defaultItemRows: 7 });
    act(() => { store().addTab(); });   // 前のテストの入力が残らない新しいタブで始める
    tabId = store().activeTabId;
    const { container, getByTestId } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(rows()).toBe(7);
    fireEvent.click(getByTestId('slip-add-item-row'));
    act(() => { vi.runOnlyPendingTimers(); });
    expect(rows()).toBe(8);   // 末行が空でも増える
    expect(document.activeElement).toBe(container.querySelector('input[data-row="0"][data-col="0"]'));
    fireEvent.click(getByTestId('slip-add-item-row'));
    expect(rows()).toBe(9);
    act(() => { store().updateTabItem(tabId, 0, { productName: '合成鉄' }); });
    const before = rows();
    fireEvent.click(getByTestId('slip-add-item-row'));
    expect(rows()).toBe(before + 1);
  });
});
