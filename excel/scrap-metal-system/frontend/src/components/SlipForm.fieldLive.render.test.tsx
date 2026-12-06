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

/**
 * 外場と同時に触る明細（D 草稿 v5 ⑧）: 外場が入力中の行だけ灰色＋札・入力欄が閉じる／札を押せば開く／期限で消える。
 * 外場が直した欄は数秒だけ「外場が変更」。
 */
const store = () => useSlipTabStore.getState();
let tabId: string;
// 来場はテストごとに別の作業（同じ workId だと openFieldWorkTab が前のテストのタブ・札をそのまま返す）
let workSeq = 0;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  const opened = store().openFieldWorkTab({ workId: `w${++workSeq}`, shiftId: 's1', callNumber: 1, plate: { number: '12', region: null, class: null, kana: null } });
  tabId = opened.tabId;
  store().applyFieldReadings(tabId, [
    { readingId: 'r1', productId: '7', productName: '鉄くず', gross: '100', deduction: '0' },
    { readingId: 'r2', productId: '7', productName: '鉄くず', gross: '50', deduction: '0' },
  ], () => '0', Date.now(), undefined, false);
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const gross = (c: HTMLElement, row: number) => c.querySelector<HTMLInputElement>(`input[data-entry-row="${row}"][data-entry-field="grossWeight"]`)!;
const rowOf = (c: HTMLElement, row: number) => gross(c, row).closest('tr')!;

describe('外場と同時に触る明細', () => {
  it('🔴 外場が入力中の行だけ灰色・札・入力欄が閉じる。期限が来れば元に戻る', () => {
    act(() => { store().applyFieldBusy(tabId, [{ lineId: 'L1', readingIds: ['r1'], until: Date.now() + 60_000, fence: 1 }]); });
    const { container, getAllByText } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(rowOf(container, 0).dataset.fieldBusy).toBe('true');
    expect(gross(container, 0).disabled).toBe(true);
    expect(rowOf(container, 1).dataset.fieldBusy).toBeUndefined();
    expect(gross(container, 1).disabled).toBe(false);
    expect(getAllByText('外場が入力中')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(60_100); });
    expect(rowOf(container, 0).dataset.fieldBusy).toBeUndefined();
    expect(gross(container, 0).disabled).toBe(false);
    expect(container.querySelector('[data-field-busy-badge]')).toBeNull();
  });

  it('🔴 札を押せば、その行はこの PC で直せる（外場の租約が切れるのを待たせない）', () => {
    act(() => { store().applyFieldBusy(tabId, [{ lineId: 'L1', readingIds: ['r1'], until: Date.now() + 60_000, fence: 1 }]); });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    fireEvent.click(container.querySelector('[data-field-busy-badge]')!);
    expect(gross(container, 0).disabled).toBe(false);
    expect(rowOf(container, 0).dataset.fieldBusy).toBeUndefined();
  });

  it('🔴 外場が入力中の行は行末の消去も効かない（消すと外場の読取が二度と戻らない）。札を押せば消せる', () => {
    act(() => { store().applyFieldBusy(tabId, [{ lineId: 'L1', readingIds: ['r1'], until: Date.now() + 60_000, fence: 1 }]); });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const clearOf = (row: number) => rowOf(container, row).querySelector<HTMLButtonElement>('td:last-child button')!;
    expect(clearOf(0).disabled).toBe(true);
    fireEvent.click(clearOf(0));
    expect(store().tabs.find(t => t.id === tabId)!.items[0].grossWeight).toBe('100');
    fireEvent.click(container.querySelector('[data-field-busy-badge]')!);
    expect(clearOf(0).disabled).toBe(false);
    fireEvent.click(clearOf(0));
    expect(store().tabs.find(t => t.id === tabId)!.items.some(i => i.clientItemKey === 'field:r1')).toBe(false);
  });

  it('🔴 札は租約の世代ごと: 外場が離して取り直した（fence が変わった）行はまた灰色、同じ世代の更新（renew）では札が効いたまま', () => {
    act(() => { store().applyFieldBusy(tabId, [{ lineId: 'L1', readingIds: ['r1'], until: Date.now() + 60_000, fence: 3 }]); });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    fireEvent.click(container.querySelector('[data-field-busy-badge]')!);
    act(() => { store().applyFieldBusy(tabId, [{ lineId: 'L1', readingIds: ['r1'], until: Date.now() + 70_000, fence: 3 }]); });
    expect(rowOf(container, 0).dataset.fieldBusy).toBeUndefined();
    act(() => { store().applyFieldBusy(tabId, [{ lineId: 'L1', readingIds: ['r1'], until: Date.now() + 80_000, fence: 5 }]); });
    expect(rowOf(container, 0).dataset.fieldBusy).toBe('true');
    expect(gross(container, 0).disabled).toBe(true);
  });

  it('外場が直した欄は「外場が変更」を数秒だけ出す（他の欄・他の行には出さない）', () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    act(() => {
      store().applyFieldReadings(tabId, [{ readingId: 'r1', productId: '7', productName: '鉄くず', gross: '120', deduction: '0',
        prev: { productId: '7', productName: '鉄くず', gross: '100', deduction: '0' } }], () => '0', Date.now());
    });
    const changed = [...container.querySelectorAll<HTMLElement>('td[data-field-changed]')];
    expect(changed).toHaveLength(1);
    expect(changed[0].dataset.fieldChanged).toBe('外場が変更');
    expect(changed[0].contains(gross(container, 0))).toBe(true);
    act(() => { vi.advanceTimersByTime(2_500); });
    expect(container.querySelectorAll('td[data-field-changed]')).toHaveLength(0);
  });

  it('外場のタブでなければ何も出ない（普通の伝票の行は変わらない）', () => {
    act(() => { store().addTab(); });
    const plain = store().activeTabId;
    const { container } = render(<SlipForm tabId={plain} products={[]} operators={[]} isActive />);
    expect(container.querySelector('[data-field-busy]')).toBeNull();
    expect(container.querySelector('td[data-field-changed]')).toBeNull();
  });
});
