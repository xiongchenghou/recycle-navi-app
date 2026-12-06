// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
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
vi.mock('../api/offSlipCharges', () => ({
  offSlipChargeApi: {
    gomi: () => Promise.resolve({ data: { id: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', defaultPrice: 150, showOnEntry: true, sortOrder: 1 } }),
    forSlip: () => new Promise(() => {}),
  },
}));
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import SlipForm from './SlipForm';
const store = () => useSlipTabStore.getState();
let tabId: string;
const gomi = (id: string) => store().getTab(id)!.offSlipCharges?.length ?? 0;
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

describe('Ctrl+G（ゴミ行）は表に出ている伝票だけ（#1187 Codex 指摘）', () => {
  it('🔴 買取タブが 2 枚載っていても、合図で増えるのは活動中の 1 枚だけ', async () => {
    act(() => { store().addTab(); });
    const other = store().activeTabId;
    render(<><SlipForm tabId={tabId} products={[]} operators={[]} isActive={false} /><SlipForm tabId={other} products={[]} operators={[]} isActive /></>);
    await act(async () => {
      window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'gomi' }));
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    });
    expect(gomi(other)).toBe(1);
    expect(gomi(tabId)).toBe(0);
  });
});
