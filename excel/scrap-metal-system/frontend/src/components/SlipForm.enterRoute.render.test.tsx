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
const rows = () => store().tabs.find(tab => tab.id === tabId)!.items.length;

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
  useSlipTabStore.setState({ defaultItemRows: 7 });
  store().closeAllTabs();
  tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerName: '入力確認', plateNo: '1234' });
  store().updateTabItem(tabId, 0, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('開単頁の Enter（Q-20260927-02・7 行を超える明細）', () => {
  it('🔴 総重量で Enter → 次の行の総重量', () => {
    const { container } = worksheet();
    const weight = field(container, 'grossWeight', 0);
    act(() => weight.focus());
    fireEvent.keyDown(weight, { key: 'Enter' });
    expect(document.activeElement).toBe(field(container, 'grossWeight', 1));
  });

  it('🔴 入力の在る最後の行で Enter → 行が増え、増えた行の総重量へ入る（7 行を超えて続けられる）', () => {
    const last = rows() - 1;
    store().updateTabItem(tabId, last, { productName: '銅', grossWeight: '5', unitPrice: '1000' });
    const { container } = worksheet();
    const weight = field(container, 'grossWeight', last);
    act(() => weight.focus());
    act(() => { fireEvent.keyDown(weight, { key: 'Enter' }); });
    act(() => { vi.runOnlyPendingTimers(); });
    expect(rows()).toBe(last + 2);
    expect(document.activeElement).toBe(field(container, 'grossWeight', last + 1));
  });

  it('空の最後の行で Enter しても行は増えない', () => {
    const last = rows() - 1;
    const { container } = worksheet();
    const weight = field(container, 'grossWeight', last);
    act(() => weight.focus());
    fireEvent.keyDown(weight, { key: 'Enter' });
    expect(rows()).toBe(last + 1);
  });

  it('🔴 品名だけの最後の行（重量なし）で Enter しても行が増える（大王 10:3x「任意内容都要能再往下添加」）', () => {
    const last = rows() - 1;
    store().updateTabItem(tabId, last, { productName: '鉄くず' });
    const { container } = worksheet();
    const name = container.querySelector<HTMLInputElement>(`input[data-row="${last}"][data-col="1"]`)!;
    act(() => name.focus());
    act(() => { fireEvent.keyDown(name, { key: 'Enter' }); });
    act(() => { vi.runOnlyPendingTimers(); });
    expect(rows()).toBe(last + 2);
  });

  // 大王 09-27「无论如何让我往下加」・総司令 10-05: 自動補行の空行があっても、押せば必ず 1 行増える。
  it('見出しの「＋ 行を追加」は 7 行が品名だけでも見え、押すと必ず 1 行増え、焦点は入力できる空行（自動補行の行）へ', () => {
    const initialRows = rows();
    for (let i = 0; i < initialRows; i++) store().updateTabItem(tabId, i, { productName: '鉄くず', grossWeight: '', unitPrice: '' });
    const before = rows();
    const { container } = worksheet();
    const add = container.querySelector<HTMLButtonElement>('[data-testid="slip-add-item-row"]');
    expect(add).not.toBeNull();
    expect(add!.disabled).toBe(false);
    act(() => { fireEvent.click(add!); });
    act(() => { vi.runOnlyPendingTimers(); });
    expect(rows()).toBe(before + 1);
    expect(document.activeElement).toBe(container.querySelector(`input[data-row="${before - 1}"][data-col="0"]`));
  });
});
