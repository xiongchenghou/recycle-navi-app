// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';

const layout = vi.hoisted(() => ({ mobile: false }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => layout.mobile }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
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
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  layout.mobile = false;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * 🔴 第 10 版 L2a（2026-10-06）: 車両・客の組。守るのは<b>置き場</b>——車号と車牌詳細は「車両情報」の組、
 * 顧客名の入力は「顧客情報」の組の中に居て、入力は従来どおり store を更新する（中身の挙動は
 * SlipForm.* の既存テストが持つ）。見出しの出し分けは CSS（高さ ≥1000px）で、実ブラウザで測った。
 */
describe('第 10 版 L2a: 車両・顧客の組', () => {
  it.each([[false, 1920], [true, 390]])('mobile=%s: 車号・車牌詳細は車両の組、顧客名は顧客の組に入り、車号の入力は store へ届く', async (mobile, width) => {
    layout.mobile = mobile;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => {});
    const vehicle = screen.getByRole('group', { name: '車両情報' });
    const customer = screen.getByRole('group', { name: '顧客情報' });
    expect(vehicle).not.toBe(customer);
    const plate = container.querySelector<HTMLInputElement>('.entry-form__plate input')!;
    expect(vehicle.contains(plate)).toBe(true);
    expect(vehicle.contains(container.querySelector('.entry-form__plate-detail'))).toBe(true);
    expect(customer.contains(container.querySelector('.entry-form__name-input input, .entry-form__name-input textarea, .entry-form__name input'))).toBe(true);
    // 車両の組の中に顧客名の入力は無い（組が混ざっていない）
    expect(vehicle.querySelector('.entry-form__name')).toBeNull();
    act(() => { fireEvent.change(plate, { target: { value: '0' } }); });
    expect(store().getTab(tabId)?.plateNo).toBe('0');
    // 見出しは両方の組に在る（描くかどうかは CSS＝高さ ≥1000px。jsdom は CSS を当てるので hidden も含めて探す）
    // （display:none の要素は役割の名前が空になるので、見出しは textContent で確かめる）
    expect(vehicle.querySelector('h3')?.textContent).toBe('01車両情報');
    expect(customer.querySelector('h3')?.textContent).toBe('02顧客情報');
  });

  it('PC では交易条（L1）が組の前に在る', async () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => {});
    const strip = screen.getByTestId('entry-trade-strip');
    expect(strip.compareDocumentPosition(screen.getByRole('group', { name: '車両情報' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll('.entry-form__vehicle-group')).toHaveLength(1);
  });
  // 診断 11-14 UX-021・大王 11-16 卡: 見出し・空白を押したら車号へ。クリアの釦は奪わない・記入済みは動かない
  it('🔴 「01 車両情報」の見出し・組の空白を押したら車号の入力欄へ焦点が入る。クリアの釦は奪わない', async () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => {});
    const vehicle = screen.getByRole('group', { name: '車両情報' });
    const plate = container.querySelector<HTMLInputElement>('.entry-form__plate input')!;
    const away = container.querySelector<HTMLElement>('.entry-form__name input, .entry-form__name-input input, .entry-form__name textarea')!;
    for (const spot of [vehicle.querySelector('h3')!, vehicle.querySelector('h3 span')!, vehicle, vehicle.querySelector('.entry-form__plate-head')!]) {
      act(() => { away.focus(); });
      expect(document.activeElement).not.toBe(plate);
      fireEvent.click(spot);
      expect(document.activeElement, spot.className || spot.tagName).toBe(plate);
    }
    act(() => { away.focus(); });
    const clear = screen.getByTestId('clear-slip-button');
    fireEvent.click(clear.querySelector('span')!);
    expect(document.activeElement).not.toBe(plate);
  });
});
