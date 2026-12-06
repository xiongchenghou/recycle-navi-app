// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';

const fixture = vi.hoisted(() => ({
  session: { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
    signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: 77 },
  read: vi.fn(),
}));
vi.mock('../api/counter', async original => ({ ...await original<object>(),
  listCounterSessionsByTab: vi.fn().mockResolvedValue([fixture.session]),
  getCounterSession: fixture.read,
  getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SIG', meta: { hasPressure: false } }),
  getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
}));
// Same immediately available image used by the failed CI fixture.
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,ID${id}` }));
vi.mock('../api/customers', () => ({ customerApi: {
  getById: vi.fn().mockResolvedValue({ data: null }), searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }),
} }));
vi.mock('../api/slips', () => ({ slipApi: {
  idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }), photoThumbs: vi.fn().mockResolvedValue({ data: [] }),
} }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/IntakeOcrReadPanel', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import SlipForm from './SlipForm';

let tabId: string;
let completeRead: (session: typeof fixture.session) => void;
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  useSlipTabStore.getState().closeAllTabs();
  tabId = useSlipTabStore.getState().activeTabId;
  const response = new Promise<typeof fixture.session>(resolve => { completeRead = resolve; });
  fixture.read.mockReset().mockReturnValue(response);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('restored finished slip: first exposed thumbnail click', () => {
  it.each([
    ['PRINTED', 3], ['PRINTED', 5], ['PRINTED', 7],
    ['LEDGER_CONFIRMED', 3], ['LEDGER_CONFIRMED', 5], ['LEDGER_CONFIRMED', 7],
  ] as const)('%s with %s default rows opens once on first exposure and keeps editing locked', async (slipStatus, defaultRows) => {
    useSlipTabStore.getState().setDefaultItemRows(defaultRows);
    useSlipTabStore.getState().updateTabFields(tabId, {
      customerId: 1, customerName: '合成の客Ａ', plateNo: '1234', savedSlipId: 77, savedSlipNo: 77, slipStatus, isDirty: false,
    });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    // Start the restore deterministically, rather than delaying the click.
    await waitFor(() => expect(fixture.read).toHaveBeenCalled());
    expect(screen.queryByTestId('customer-id-thumb')).toBeNull();
    let clicks = 0;
    const observer = new MutationObserver(() => {
      const button = container.querySelector<HTMLButtonElement>('[data-testid="customer-id-thumb"]');
      if (!button || clicks) return;
      clicks += 1;
      button.click();
    });
    observer.observe(container, { subtree: true, childList: true });
    try {
      completeRead(fixture.session);
      const image = await screen.findByTestId('customer-id-large');
      expect(clicks).toBe(1);
      expect(image.getAttribute('src')).toBe('data:image/png;base64,ID55');
      expect(screen.getByDisplayValue('合成の客Ａ')).toHaveProperty('disabled', true);
      if (defaultRows === 7) expect(screen.getByTestId('slip-add-item-row')).toHaveProperty('disabled', true);
      else expect(screen.queryByTestId('slip-add-item-row')).toBeNull();
      // 卓上の初期行数は ☰ 菜単（方案 A）。手機の選択は見出しに残り、ロック中は押せない
      for (const count of [3, 5, 7]) expect(screen.getByTestId(`slip-default-rows-mobile-${count}`)).toHaveProperty('disabled', true);
      const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[data-row="0"]'));
      expect(inputs.length).toBeGreaterThan(0);
      expect(inputs.every(input => input.disabled)).toBe(true);
      expect(useSlipTabStore.getState().getTab(tabId)?.items).toHaveLength(defaultRows);
      expect(container.querySelector('.entry-form__save')).toBeNull();
      expect(useSlipTabStore.getState().tabs.find(tab => tab.id === tabId)?.slipStatus).toBe(slipStatus);
    } finally { observer.disconnect(); }
  });
});
