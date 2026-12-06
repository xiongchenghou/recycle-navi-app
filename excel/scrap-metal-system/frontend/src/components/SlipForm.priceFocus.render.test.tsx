// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
const item = () => store().tabs.find(tab => tab.id === tabId)!.items[0];
const field = (container: HTMLElement, name: string) => container.querySelector<HTMLInputElement>(
  `input[data-entry-row="0"][data-entry-field="${name}"]`,
)!;

// jsdom does not insert text for a keydown. Apply each character to the actual current
// selection and dispatch a native input event, so a lost selection appends instead of
// hiding the bug by replacing the whole value with fireEvent.change(..., '-500').
function typeAtSelection(input: HTMLInputElement, text: string) {
  for (const char of text) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const value = input.value.slice(0, start) + char + input.value.slice(end);
    fireEvent.input(input, { target: { value }, inputType: 'insertText', data: char });
    const caret = Math.min(start + char.length, input.value.length);
    input.setSelectionRange(caret, caret);
  }
}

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

describe('real SlipForm price focus and replacement', () => {
  it.each([false, true])('commits only explicit PC amount edits while the calculated amount changes (manual edit=%s)', manualEdit => {
    store().updateTabItem(tabId, 0, { grossWeight: '10', unitPrice: '250' });
    const { container } = worksheet();
    const amount = field(container, 'amount');
    expect(item()).toMatchObject({ netWeight: '10', unitPrice: '250', amount: '2500' });
    act(() => amount.focus());
    expect(document.activeElement).toBe(amount);
    expect(amount.value).toBe('2500');
    if (manualEdit) fireEvent.change(amount, { target: { value: '2495' } });
    else {
      // Another entry boundary updates weight while the amount field is still focused.
      act(() => store().updateTabItem(tabId, 0, { grossWeight: '10.02' }));
      expect(item()).toMatchObject({ netWeight: '10.02', unitPrice: '250', amount: '2505' });
      expect(document.activeElement).toBe(amount);
      expect(amount.value).toBe('2500');
    }
    act(() => amount.blur());
    expect(item().unitPrice).toBe(manualEdit ? '249.5' : '250');
    expect(item().amount).toBe(manualEdit ? '2495' : '2505');
    expect(field(container, 'unitPrice').value).toBe(manualEdit ? '¥249.5' : '¥250');
  });

  it.each([
    ['100', '¥100'], ['1234.5', '¥1,234.5'], ['-300', '¥-300'],
  // ⚠️ 2026-09-27 から総重量の Enter は次の行の総重量へ行く（Q-20260927-02）。単価へ Enter で入る道は
  //    重量引 → 単価（utils/entryEnterRoute）。ここで見たいのは「Enter で入った単価が全選択され、打てば置き換わる」こと
  ])('selects price %s after Enter from weight deduction, then replaces it with a negative price', (raw, formatted) => {
    store().updateTabItem(tabId, 0, { unitPrice: raw });
    const { container } = worksheet();
    const weight = field(container, 'weightDeduction');
    const price = field(container, 'unitPrice');
    expect(price.value).toBe(formatted);
    act(() => weight.focus());
    fireEvent.keyDown(weight, { key: 'Enter' });
    expect(document.activeElement).toBe(price);
    expect(price.value).toBe(raw);
    expect([price.selectionStart, price.selectionEnd]).toEqual([0, raw.length]);
    typeAtSelection(price, '-500');
    expect(item().unitPrice).toBe('-500');
    expect(item().amount).toBe('-1500');
  });

  it('preserves selection when a non-focused price is focused and selected in one native operation', () => {
    const { container } = worksheet();
    const price = field(container, 'unitPrice');
    act(() => { price.focus(); price.select(); });
    expect(price.value).toBe('100');
    expect([price.selectionStart, price.selectionEnd]).toEqual([0, 3]);
    typeAtSelection(price, '-500');
    expect(item().unitPrice).toBe('-500');
  });

  it.each([false, true])('selects the price on native Tab focus without a test-supplied select (reverse: %s)', reverse => {
    store().updateTabItem(tabId, 0, { unitPrice: '-500' });
    const { container } = worksheet();
    const previous = field(container, reverse ? 'amount' : 'weightDeduction');
    const price = field(container, 'unitPrice');
    act(() => previous.focus());
    expect(fireEvent.keyDown(previous, { key: 'Tab', shiftKey: reverse })).toBe(true);
    // jsdom has no native Tab traversal. Move focus only: supplying select() here
    // masked the real Chrome failure by repairing the selection from the test.
    act(() => price.focus());
    expect([price.selectionStart, price.selectionEnd]).toEqual([0, 4]);
    typeAtSelection(price, '-250');
    expect(item().unitPrice).toBe('-250');
    expect(item().amount).toBe('-750');
  });

  it('does not select all on a pointer focus even if an earlier Tab did not move focus', () => {
    const { container } = worksheet();
    const deduction = field(container, 'weightDeduction');
    const price = field(container, 'unitPrice');
    act(() => deduction.focus());
    fireEvent.keyDown(deduction, { key: 'Tab' });
    fireEvent.pointerDown(price, { pointerType: 'mouse' });
    const select = vi.spyOn(price, 'select');
    act(() => price.focus());
    expect(select).not.toHaveBeenCalled();
    price.setSelectionRange(1, 2);
    typeAtSelection(price, '2');
    expect(item().unitPrice).toBe('120');
  });

  it('consumes Tab intent when another control receives focus and does not change a later programmatic price caret', () => {
    const { container } = worksheet();
    const weight = field(container, 'grossWeight');
    const deduction = field(container, 'weightDeduction');
    const price = field(container, 'unitPrice');
    act(() => weight.focus());
    fireEvent.keyDown(weight, { key: 'Tab' });
    act(() => deduction.focus());
    const select = vi.spyOn(price, 'select');
    act(() => price.focus());
    expect(select).not.toHaveBeenCalled();
  });

  it.each([
    ['アルミサッシ', 'OTHER_METAL'], ['ピカ銅', 'COPPER_BASED'], ['基板A', 'UNCLASSIFIED'],
  ] as const)('uses the product default for %s without a per-row material choice', (name, classification) => {
    const { container } = worksheet([{
      id: 7, name, unit: 'kg', unitPrice: 400, category: '固定品目',
      dustRate: 0, priceDirection: 'PURCHASE', taxMaterialClassification: classification,
    }]);
    fireEvent.change(field(container, 'productName'), { target: { value: name } });
    expect(item().taxMaterialClassification).toBe(classification);
    expect(item().taxMaterialClassificationSource).toBe('PRODUCT_DEFAULT');
    expect(screen.queryByRole('button', { name: '税務上の材質区分' })).toBeNull();
    expect(screen.queryByRole('button', { name: '材質' })).toBeNull();
    fireEvent.change(field(container, 'grossWeight'), { target: { value: '10' } });
    expect(item().amount).toBe('4000');
    expect(item().taxMaterialClassification).toBe(classification);
  });

  it('preserves a saved material snapshot while normal quantity entry continues', () => {
    store().updateTabItem(tabId, 0, {
      itemId: 81, productId: 7, productName: 'アルミサッシ',
      taxMaterialClassification: 'UNCLASSIFIED',
      taxMaterialClassificationSource: 'LEGACY_UNCLASSIFIED',
    });
    const { container } = worksheet([{
      id: 7, name: 'アルミサッシ', unit: 'kg', unitPrice: 400, category: 'アルミ',
      dustRate: 0, priceDirection: 'PURCHASE', taxMaterialClassification: 'OTHER_METAL',
    }]);
    fireEvent.change(field(container, 'grossWeight'), { target: { value: '12' } });
    expect(item().taxMaterialClassification).toBe('UNCLASSIFIED');
    expect(item().taxMaterialClassificationSource).toBe('LEGACY_UNCLASSIFIED');
  });

  it('retains deliberate caret edits after focus and select-all performed after focus already settled', () => {
    const { container } = worksheet();
    const price = field(container, 'unitPrice');
    act(() => price.focus());
    price.select();
    typeAtSelection(price, '-500');
    price.setSelectionRange(2, 3);
    typeAtSelection(price, '2');
    expect(item().unitPrice).toBe('-520');
    expect([price.selectionStart, price.selectionEnd]).toEqual([3, 3]);
  });
});
