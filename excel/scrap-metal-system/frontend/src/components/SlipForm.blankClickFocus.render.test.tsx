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
vi.mock('../api/offSlipCharges', () => ({
  offSlipChargeApi: { gomi: () => new Promise(() => {}), forSlip: () => new Promise(() => {}) },
}));
import SlipForm from './SlipForm';

/**
 * 変異検査 11-18: 判断の道具（slipCellClickFocus / vehicleGroupClickFocus）は単体で守られていたが、
 * SlipForm の onClick の配線を外しても緑のままだった（#1605 明細の格・#1680 「01 車両情報」の組）。
 * 本物の SlipForm を描いて、余白を押したら入力欄へ焦点が入ることを固定する。
 */
const store = () => useSlipTabStore.getState();
let tabId: string;
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function renderForm() {
  return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}

describe('余白を押したら入力欄へ（SlipForm の配線）', () => {
  it('🔴 #1605: 明細の格の余白（td そのもの）を押すと、その格の入力欄に焦点が入る', async () => {
    const { container } = renderForm();
    await act(async () => { await Promise.resolve(); });
    const input = Array.from(container.querySelectorAll<HTMLInputElement>('td input[data-entry-field]'))
      .find(i => !i.disabled && !i.readOnly);
    expect(input, '明細の表に入力できる格がある').toBeTruthy();
    const td = input!.closest('td')!;
    expect(document.activeElement).not.toBe(input);
    fireEvent.click(td, { button: 0, clientX: 0 });
    expect(document.activeElement, '格の余白を押したら、その格の入力欄へ').toBe(input);
  });

  it('🔴 #1680: 「01 車両情報」の見出しを押すと、車号の入力欄に焦点が入る', async () => {
    const { container } = renderForm();
    await act(async () => { await Promise.resolve(); });
    const title = container.querySelector<HTMLElement>('.entry-form__vehicle-group .entry-form__group-title');
    expect(title, '車両の組の見出しがある').toBeTruthy();
    const plate = container.querySelector<HTMLInputElement>('.entry-form__vehicle-group input[placeholder="0000"]');
    expect(plate, '車号の入力欄がある').toBeTruthy();
    expect(document.activeElement).not.toBe(plate);
    fireEvent.click(title!, { button: 0 });
    expect(document.activeElement, '見出しを押したら車号へ').toBe(plate);
  });
});
