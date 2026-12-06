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

const dustRateInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[data-entry-field="dustRate"][data-entry-row="0"]')!;
const dustKgInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[data-entry-field="dustDeduction"][data-entry-row="0"]')!;
const item0 = () => store().getTab(tabId)!.items[0];

function mount(patch: Record<string, string> = {}) {
  store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '111', emptyWeight: '', unitPrice: '30', ...patch });
  return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}

/** Q-20261009-01（大王 10-09）: ダスト率・ダスト引 kg の数字の後ろに単位。逆算した率は表示だけ小数 1 位。金額・kg・率の保存値は一切変えない */
describe('ダスト％・ダスト引 kg の単位表示（Q-20261009-01）', () => {
  it('🔴 率 4 → 「4」＋「%」、ダスト引 4.44 → 「4.44」＋「kg」（入力中は単位を消す）', () => {
    const { container } = mount({ dustRate: '4' });
    expect(dustRateInput(container).value).toBe('4');
    expect(container.querySelector('[data-testid="dust-rate-unit"]')?.textContent).toBe('%');
    expect(dustKgInput(container).value).toBe('4.44');                       // 111×4% = 4.44 → 小数 2 位まで（大王 10-21「内场也显示 2 位」・外場と同じ）
    expect(container.querySelector('[data-testid="dust-kg-unit"]')?.textContent).toBe('kg');
    act(() => dustRateInput(container).focus());
    expect(container.querySelector('[data-testid="dust-rate-unit"]')).toBeNull();
  });
  it('🔴 kg から逆算した率（基礎 111・4.4kg → 保存は 3.964）は「4.0」と表示するが、保存値・正味・金額は 4.4kg のまま', () => {
    const { container } = mount();
    const before = JSON.stringify(item0());
    const kg = dustKgInput(container);
    act(() => kg.focus());
    fireEvent.change(kg, { target: { value: '4.4' } });
    fireEvent.blur(kg);
    const after = item0();
    expect(after.dustRate).toBe('3.964');                                   // 保存される率は 4 桁のまま（丸めない）
    expect(parseFloat(after.dustDeduction)).toBeCloseTo(4.4, 2);
    expect(parseFloat(after.netWeight)).toBeCloseTo(106.6, 2);              // 111 − 4.4
    expect(dustRateInput(container).value).toBe('4.0');                    // 見せ方だけ小数 1 位
    expect(JSON.stringify(item0())).not.toBe(before);
    // 率の欄に触れて離れても、保存値は変わらない（丸めた 4.0 を書き戻さない）
    const rate = dustRateInput(container);
    act(() => rate.focus());
    expect(rate.value).toBe('3.964');                                       // 入力中は保存値そのまま
    fireEvent.blur(rate);
    expect(item0().dustRate).toBe('3.964');
    expect(parseFloat(item0().netWeight)).toBeCloseTo(106.6, 2);
    expect(dustRateInput(container).value).toBe('4.0');
  });
});
