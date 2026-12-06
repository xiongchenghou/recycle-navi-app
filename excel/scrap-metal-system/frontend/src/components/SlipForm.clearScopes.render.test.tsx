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
const field = (container: HTMLElement, name: string, row = 0) => container.querySelector<HTMLInputElement>(
  `input[data-entry-row="${row}"][data-entry-field="${name}"]`,
)!;
const cur = () => store().tabs.find(tab => tab.id === tabId)!;
const clearButtons = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLButtonElement>('button[title="クリア"]'));

function worksheet(products: Parameters<typeof SlipForm>[0]['products'] = []) {
  return render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  // This suite specifically exercises seven-row continuation; default-row choice is covered separately.
  store().closeAllTabs();
  tabId = store().activeTabId;
  store().updateTabFields(tabId, {
    customerName: '山田商店', customerId: 7, plateNo: '1234',
    pendingPlateRegion: '品川', pendingPlateClass: '100', pendingPlateKana: 'あ',
    vehicleFromMaster: { region: '品川', class: '100', kana: 'あ' } as never,
  });
  store().updateTabItem(tabId, 0, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});


describe('姓名×／車号× の消す範囲（Q-20261008-06）', () => {
  it('🔴 姓名× は客だけを外し、車号と車牌詳情は残る（同じ車で運転手が替わる）', () => {
    const { container } = worksheet();
    const buttons = clearButtons(container);
    const nameClear = buttons.find(b => b.dataset.testid === 'slip-customer-name-clear')!;
    expect(nameClear).toBeTruthy();
    act(() => { fireEvent.mouseDown(nameClear); });
    const t = cur();
    expect(t.customerName).toBe('');
    expect(t.customerId).toBeUndefined();
    expect(t.plateNo).toBe('1234');
    expect([t.pendingPlateRegion, t.pendingPlateClass, t.pendingPlateKana]).toEqual(['品川', '100', 'あ']);
    expect(t.vehicleFromMaster).toBeUndefined();
    expect(t.items[0].productName).toBe('タイヤ');
  });

  // 車号× の範囲は 2026-10-23 の裁定 133（仮番）で覆った（10-08 は「車号・車牌詳情・客をまとめて空」）。
  // 大王「点击哪处的删除x就只消除哪个输入框的内容」—— 車号だけを消す。
  it('🔴 車号× は車号だけを空にし、車牌詳情・客・明細は動かさない（裁定 133 仮番）', () => {
    const { container } = worksheet();
    const plateClear = clearButtons(container)[0];
    act(() => { fireEvent.click(plateClear); });
    const t = cur();
    expect(t.plateNo).toBe('');
    expect(t.customerId).toBe(7);
    expect(t.customerName).toBe('山田商店');
    expect([t.pendingPlateRegion, t.pendingPlateClass, t.pendingPlateKana]).toEqual(['品川', '100', 'あ']);
    expect(t.items[0].productName).toBe('タイヤ');
    expect(t.items[0].grossWeight).toBe('3');
  });

  it('車号× は客が掛かっていないときも、手で打った姓名・車牌詳情に触れない', () => {
    store().updateTabFields(tabId, { customerId: undefined, customerName: '手で打った名', vehicleFromMaster: undefined });
    const { container } = worksheet();
    act(() => { fireEvent.click(clearButtons(container)[0]); });
    const t = cur();
    expect(t.plateNo).toBe('');
    expect([t.pendingPlateRegion, t.pendingPlateClass, t.pendingPlateKana]).toEqual(['品川', '100', 'あ']);
    expect(t.customerName).toBe('手で打った名');
  });
});
