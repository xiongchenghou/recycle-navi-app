// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer, SlipTabState } from '../types';

vi.mock('../api/slips', () => ({ slipApi: { update: vi.fn(), create: vi.fn(),
  executeActions: vi.fn(), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
const customerApi = vi.hoisted(() => ({
  getById: vi.fn().mockResolvedValue({ data: null }),
  search: vi.fn().mockResolvedValue({ data: [] }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  listSalesPartners: vi.fn().mockResolvedValue({ data: [] }),
  listContacts: vi.fn().mockResolvedValue({ data: [] }),
  recentPlates: vi.fn().mockResolvedValue({ data: [] }),
  plateSuggestions: vi.fn().mockResolvedValue({ data: {} }),
}));
vi.mock('../api/customers', () => ({ customerApi }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../hooks/usePlateSuggestions', () => ({ usePlateSuggestions: () => ({ regions: [], classes: [] }) }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

// 候補は「車号 13 で引いた結果」を直接置く（検索の経路はこの試験の対象外）。下拉は本物を使う
const shonan = { id: 1, name: '湘南の客', plateNo: '13', plateRegion: '湘南', plateClass: '500', plateKana: 'あ' } as Customer;
const sagami = { id: 2, name: '相模の客', plateNo: '13', plateRegion: '相模', plateClass: '300', plateKana: 'い' } as Customer;
const search = vi.hoisted(() => ({ results: [] as Customer[] }));
vi.mock('../hooks/useCustomerSearch', () => {
  const fns = { search: vi.fn(), searchByName: vi.fn(), clear: vi.fn(), updateResult: vi.fn(), removeResult: vi.fn(), loadMore: vi.fn() };
  return { useCustomerSearch: () => ({
    results: search.results, loading: false, noMatch: false, error: false, activeField: 'plate',
    totalCount: search.results.length, hasMore: false, truncated: false, searchKey: '13', ...fns,
  }) };
});
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const tab = () => store().getTab(tabId)!;
function patchTab(patch: Partial<SlipTabState>) {
  useSlipTabStore.setState({ tabs: store().tabs.map(t => t.id === tabId ? { ...t, ...patch } : t) });
}
const plateInput = () => document.querySelector<HTMLInputElement>('input[data-tour="plate-no"]')!;
const filterRow = () => document.querySelector<HTMLElement>('[data-testid="candidate-plate-filter"]');
const shown = (name: string) => [...document.querySelectorAll('[aria-label]')].some(e => e.getAttribute('aria-label')?.includes(name));

/** 実ブラウザの一押し: mousedown が既定動作を止めなければ、押した物（か、その一番近い焦点を取れる祖先）へ焦点が移る */
async function realClick(el: HTMLElement) {
  fireEvent.pointerDown(el);
  const notPrevented = fireEvent.mouseDown(el);
  const focusable = el.closest<HTMLElement>('button, input, textarea, select, [tabindex]');
  if (notPrevented) {
    if (focusable) focusable.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  }
  fireEvent.mouseUp(el);
  fireEvent.click(el);
  // 候補の「離れたら閉じる」猶予（250ms）と、浮層が自分の入力欄へ焦点を置く 50ms を越える
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
}

async function openCandidates() {
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  await act(async () => { plateInput().focus(); await vi.advanceTimersByTimeAsync(50); });
  expect(filterRow()).not.toBeNull();
  expect(shown('湘南の客') && shown('相模の客')).toBe(true);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  (Element.prototype as { scrollTo?: unknown }).scrollTo = vi.fn();
  // jsdom は全要素が 0×0。それだと候補の層が「車号欄が見えない」と読んで自分で閉じる（CustomerDropdownLayer の measure）
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 100, top: 100, right: 300, bottom: 130, width: 200, height: 30, x: 100, y: 100, toJSON: () => ({}) } as DOMRect);
  (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  // 前の試験で選んだ車牌詳細がタブに残らないよう毎回空から
  patchTab({ plateNo: '13', slipType: 'PURCHASE', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
  search.results = [shonan, sagami];
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/**
 * 🔴 2026-10-14 大王（本番の截図）: 車号「13」で出た候補の「車牌で絞る」—— 地名・分類・かな のどれを押しても
 * <b>候補ごと消える</b>。釦（と開いた浮層の入力欄）へ焦点が移ると車号欄が blur し、250ms 後の「閉じる」が
 * 「焦点はまだ車号欄の容器の中か」しか見ていなかった。候補は body へ portal されているので、その中の釦は「外」扱いだった。
 */
describe('候補の「車牌で絞る」を押しても候補は閉じない（SlipForm の接線ごと）', () => {
  it('🔴 地名: 押しても候補が残り、選ぶと違う地名の客が畳まれる', async () => {
    await openCandidates();
    await realClick(filterRow()!.querySelector<HTMLElement>('button')!);
    expect(filterRow()).not.toBeNull();
    const picker = document.querySelector<HTMLElement>('[data-mini-region-picker]');
    expect(picker).not.toBeNull();
    const pick = [...picker!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === '湘南')!;
    await realClick(pick);
    expect(tab().pendingPlateRegion).toBe('湘南');
    expect(filterRow()).not.toBeNull();
    expect(shown('湘南の客')).toBe(true);
    expect(shown('相模の客')).toBe(false);
  });

  it('🔴 分類: 押しても候補が残り、3 桁を確定すると違う分類の客が畳まれる', async () => {
    await openCandidates();
    await realClick(filterRow()!.querySelector<HTMLElement>('button[data-class-numpad]')!);
    expect(filterRow()).not.toBeNull();
    const pad = document.querySelector<HTMLElement>('[data-class-numpad][role="dialog"]');
    expect(pad).not.toBeNull();
    const key = (label: string) => [...pad!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === label)!;
    for (const d of ['5', '0', '0']) await realClick(key(d));
    await realClick(key('確定'));
    expect(tab().pendingPlateClass).toBe('500');
    expect(filterRow()).not.toBeNull();
    expect(shown('湘南の客')).toBe(true);
    expect(shown('相模の客')).toBe(false);
  });

  it('🔴 かな: 押しても候補が残り、選ぶと違うかなの客が畳まれる', async () => {
    await openCandidates();
    await realClick(filterRow()!.querySelector<HTMLElement>('input[aria-label]')!);
    expect(filterRow()).not.toBeNull();
    const picker = document.querySelector<HTMLElement>('[data-kana-picker]');
    expect(picker).not.toBeNull();
    await realClick([...picker!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'あ')!);
    expect(tab().pendingPlateKana).toBe('あ');
    expect(filterRow()).not.toBeNull();
    expect(shown('湘南の客')).toBe(true);
    expect(shown('相模の客')).toBe(false);
  });

  it('本当に外を押せば閉じる（絞り込みを使った後でも）', async () => {
    await openCandidates();
    await realClick(filterRow()!.querySelector<HTMLElement>('button')!);
    const pick = [...document.querySelectorAll<HTMLButtonElement>('[data-mini-region-picker] button')].find(b => b.textContent === '湘南')!;
    await realClick(pick);
    expect(filterRow()).not.toBeNull();
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    await realClick(outside);
    expect(filterRow()).toBeNull();
    outside.remove();
  });

  /** A 審査 #842 P3: 地名の浮層は外の mousedown で自分を卸す —— 焦点のあった入力欄ごと消え、blur が出ない（Chrome 152 実測）。
   *  保持が解けずに候補が残り、もう一押し要っていた */
  it('🔴 地名の浮層を開いたまま何も選ばず外を押しても、一押しで候補ごと閉じる', async () => {
    await openCandidates();
    await realClick(filterRow()!.querySelector<HTMLElement>('button')!);
    expect(document.querySelector('[data-mini-region-picker]')).not.toBeNull();
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    await realClick(outside);
    expect(document.querySelector('[data-mini-region-picker]')).toBeNull();
    expect(filterRow()).toBeNull();
    outside.remove();
  });

  it('地名の浮層を開いたまま客の行を押せば、その客が選ばれる', async () => {
    await openCandidates();
    await realClick(filterRow()!.querySelector<HTMLElement>('button')!);
    const row = [...document.querySelectorAll<HTMLElement>('[aria-label]')].find(e => e.getAttribute('aria-label')?.includes('相模の客'))!;
    await realClick(row);
    expect(tab().customerId).toBe(2);
  });

  it('かな・分類の浮層を開いたまま外を押しても一押しで閉じる（対照）', async () => {
    for (const open of ['input[aria-label]', 'button[data-class-numpad]']) {
      await openCandidates();
      await realClick(filterRow()!.querySelector<HTMLElement>(open)!);
      const outside = document.createElement('div');
      document.body.appendChild(outside);
      await realClick(outside);
      expect(filterRow(), open).toBeNull();
      outside.remove();
      cleanup();
    }
  });

  it('車号欄から外へ出ても閉じる（従来どおり）', async () => {
    await openCandidates();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    await realClick(outside);
    expect(filterRow()).toBeNull();
    outside.remove();
  });

  it('Escape で閉じる（従来どおり）', async () => {
    await openCandidates();
    fireEvent.keyDown(document, { key: 'Escape' });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(filterRow()).toBeNull();
  });
});
