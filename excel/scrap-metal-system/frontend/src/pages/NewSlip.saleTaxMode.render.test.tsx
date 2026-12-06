// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { CreateSlipRequest } from '../types';

const create = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const customerCreate = vi.hoisted(() => vi.fn());
const customerSearch = vi.hoisted(() => vi.fn());
const customerDetail = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async orig => ({...await orig<typeof import('../api/counter')>(),listCounterSessionsByTab:vi.fn().mockResolvedValue([])}));
vi.mock('../api/slips', () => ({ slipApi: { create, update } }));
vi.mock('../api/customers', () => ({ customerApi: { create: customerCreate, searchByPlateExact: customerSearch, getById: customerDetail } }));
vi.mock('../api/products', () => ({ productApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/serverDraft', () => ({ discardServerDraft: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../utils/draftStorage', () => ({ loadDraft: () => null, saveDraft: () => true }));
vi.mock('../components/SlipForm', () => ({ default: () => null }));
// 頁の上の帯（営業開始・OCR 端末なし）は Router の中でしか描けない。帯そのものは CounterOpenBanner.render.test が見る
vi.mock('../components/counter/CounterOpenBanner', () => ({ default: () => null }));
vi.mock('../components/counter/FieldTerminalBanner', () => ({ default: () => null }));
vi.mock('../components/OnboardingTour', () => ({ default: () => null }));
vi.mock('../components/DraftListDialog', () => ({ default: () => null }));
vi.mock('../components/InputHistoryDialog', () => ({ default: () => null }));
vi.mock('../components/TabBar', () => ({ default: ({ activeTabId, onCloseTab }: { activeTabId: string; onCloseTab: (id: string) => void }) =>
  <button onClick={() => onCloseTab(activeTabId)}>Close current</button> }));
vi.mock('../stores/useTourStore', () => ({ default: (selector: (value: unknown) => unknown) => selector({ hasSeenTour: true, tourActive: false, startTour: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import NewSlip from './NewSlip';

const store = () => useSlipTabStore.getState();
let tabId: string;

function response(request: CreateSlipRequest) {
  const items = request.items.map((item, index) => ({ ...item, id: 101 + index, lineNo: index + 1,
    dustDeduction: 0, netWeight: item.grossWeight, amount: item.grossWeight * item.unitPrice }));
  return { data: { id: 51, slipNo: 901, version: 2, items,
    totalAmount: items.reduce((sum, item) => sum + item.amount, 0), taxAmount: 3 } };
}
async function saveAndClose() {
  render(<NewSlip />);
  fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
  fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
  await act(async () => {});
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  store().closeAllTabs();
  useSlipTabStore.setState({ initialized: true, plateEditorValidity: {} });
  tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerId: 42, customerName: '車牌クリア確認', plateNo: '3300',
    operatorName: '担当', savedSlipId: 51, savedSlipNo: 901, savedSlipVersion: 1 });
  store().updateTabItem(tabId, 0, { productName: '鉄', productId: 2, grossWeight: '100', unitPrice: '30' });
  customerSearch.mockResolvedValue({ data: [] });
  customerCreate.mockResolvedValue({ data: { id: 42 } });
  create.mockImplementation(request => Promise.resolve(response(request)));
  update.mockImplementation((_id, request) => Promise.resolve(response(request)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/**
 * 整単の税別（2026-10-05）。「保存して閉じる」は SlipForm の保存を通らない独立の経路なので、
 * 頭字段 `salePriceTaxMode` を足し忘れると、閉じるときだけ税込の伝票が EXCL（既定）に落ちる。
 */
describe('save and close carries the whole-slip sale tax mode', () => {
  const sale = (mode: 'EXCL' | 'INCL', rows: ('EXCL' | 'INCL')[], extra: Record<string, unknown> = {}) => {
    store().updateTabFields(tabId, { slipType: 'SALE', taxRate: 10, salePriceTaxMode: mode, ...extra });
    rows.forEach((rowMode, index) => store().updateTabItem(tabId, index,
      { productName: `鉄${index}`, productId: 2, grossWeight: '100', unitPrice: '30', priceTaxMode: rowMode }));
  };

  it('sends INCL for a tax-inclusive sale', async () => {
    sale('INCL', ['INCL', 'INCL']);
    await saveAndClose();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1].salePriceTaxMode).toBe('INCL');
  });

  it('sends EXCL for a tax-exclusive sale', async () => {
    sale('EXCL', ['EXCL']);
    await saveAndClose();
    expect(update.mock.calls[0][1].salePriceTaxMode).toBe('EXCL');
  });

  it('does not send it for a legacy mixed sale (the backend keeps the stored values when the lines are untouched)', async () => {
    sale('EXCL', ['EXCL', 'INCL']);
    await saveAndClose();
    expect(update.mock.calls[0][1].salePriceTaxMode).toBeUndefined();
  });

  it('does not send it for a purchase', async () => {
    store().updateTabFields(tabId, { slipType: 'PURCHASE' });
    await saveAndClose();
    expect(update.mock.calls[0][1].salePriceTaxMode).toBeUndefined();
  });
});
