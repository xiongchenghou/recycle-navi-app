// @vitest-environment jsdom
// 販売伝票の売りの控除 %（V177・大王 2026-10-24）を開単の画面で固定する。
// 🔴 A 査読 #1081: 欄の ✕・品名コピー・品名欄の候補の 3 か所は、外しても store/utils の試験が緑のままだった
import type React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { translate } from '../i18n';
import type { Product } from '../types';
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
vi.mock('./common/AnchoredOverlay', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
import SlipForm from './SlipForm';

const iron = { id: 1, name: '鉄くず', category: '鉄類', unitPrice: 43, dustRate: 5, saleDeductionRate: 2, priceDirection: 'flat' } as Product;
const store = () => useSlipTabStore.getState();
let tabId: string;
const item = (i: number) => store().getTab(tabId)!.items[i];
beforeEach(() => {
  vi.useFakeTimers();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null, loginCode: 'u1' });
  useFavoriteStore.setState({ favoriteIds: new Set(), useCount: new Map(), frequentIds: [], loaded: true });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const mount = () => render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
// 前の試験（✕ で空にした行）の weightDeductionEdited が次の試験の行に残った実測がある（原因は未特定）。控除まわりは毎回まっさらにする
const ironRow = () => ({ productId: 1, productName: '鉄くず', unitPrice: '47', saleDeductionRate: '2',
  dustRate: '', weightDeduction: '', autoWeightDeduction: '', weightDeductionEdited: false });

describe('開単: 販売伝票の売りの控除 %', () => {
  it('🔴 重量引の ✕ で空にしたら、その後重量を直しても自動で入れ直さない', () => {
    store().updateTabField(tabId, 'slipType', 'SALE');
    store().updateTabItem(tabId, 0, { ...ironRow(), grossWeight: '8800', emptyWeight: '1210' });
    expect(item(0).weightDeduction).toBe('150');
    const { container } = mount();
    const cell = container.querySelector('input[data-entry-field="weightDeduction"]')!.parentElement!;
    const clear = cell.querySelector<HTMLButtonElement>(`button[title="${translate('ja-JP', 'slip.cell.clear')}"]`)!;
    fireEvent.mouseDown(clear);
    expect(item(0).weightDeduction).toBe('');
    act(() => store().updateTabItem(tabId, 0, { grossWeight: '9800' }));
    expect(item(0).weightDeduction).toBe('');
  });

  it('🔴 品名を次の行へコピーすると売りの控除 % も付いていき、重量を打てば重量引が入る', () => {
    store().updateTabField(tabId, 'slipType', 'SALE');
    store().updateTabItem(tabId, 0, { ...ironRow(), grossWeight: '8800', emptyWeight: '1210' });
    const { container } = mount();
    fireEvent.click(container.querySelector<HTMLButtonElement>(`button[title="${translate('ja-JP', 'slip.items.copyToNextRow')}"]`)!);
    expect(item(1).productName).toBe('鉄くず');
    act(() => store().updateTabItem(tabId, 1, { grossWeight: '8010', emptyWeight: '1210' }));
    expect(item(1).weightDeduction).toBe('140');
  });

  const candidateText = () => {
    const view = mount();
    const name = view.container.querySelector<HTMLInputElement>('input[data-row="0"][data-col="0"]')!;
    act(() => name.focus());
    fireEvent.change(name, { target: { value: '鉄' } });
    return [...document.body.querySelectorAll<HTMLButtonElement>('button[data-overlay-index]')].map(b => b.textContent ?? '').join('|');
  };
  it('🔴 販売の品名欄の候補は売りの控除 % を出し、買取のダスト率を出さない', () => {
    store().updateTabField(tabId, 'slipType', 'SALE');
    const text = candidateText();
    expect(text).toContain('鉄くず');
    expect(text).toContain('2%');
    expect(text).not.toContain('5%');
  });
  it('陽性対照: 買取の候補はダスト率を出す', () => {
    store().updateTabField(tabId, 'slipType', 'PURCHASE');
    const text = candidateText();
    expect(text).toContain('5%');
    expect(text).not.toContain('2%');
  });

  it('🔴 自動の重量引にダスト kg も重ねると、欄の下端に「二重に引いていませんか？」を重ねる（行を押し広げない）', () => {
    store().updateTabField(tabId, 'slipType', 'SALE');
    store().updateTabItem(tabId, 0, { ...ironRow(), grossWeight: '8800', emptyWeight: '1210' });
    const { container, queryByTestId } = mount();
    expect(queryByTestId('sale-double-deduction-0')).toBeNull();
    act(() => store().updateTabItem(tabId, 0, { dustRate: '1' }));
    const tag = queryByTestId('sale-double-deduction-0')!;
    expect(tag.textContent).toBe(translate('ja-JP', 'slip.items.saleDoubleDeduction'));
    // 浮き層: 札は absolute・欄（td）が錨。流れの中に入ると行高が変わる（裁定 111）
    expect(tag.className).toMatch(/\babsolute\b/);
    expect(tag.className).toContain('pointer-events-none');
    expect(tag.closest('td')!.className).toMatch(/\brelative\b/);
    expect(container.querySelector('input[data-entry-field="dustDeduction"]')!.closest('td')).toBe(tag.closest('td'));
  });
});
