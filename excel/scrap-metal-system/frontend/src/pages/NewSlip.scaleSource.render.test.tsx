// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { CreateSlipRequest, Slip } from '../types';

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
 * 大秤の出所（第 3 条〔仮番 251〕・V203）。「保存して閉じる」は SlipForm の保存を通らない独立の経路で、
 * 明細を手で組んでいた頃は出所 6 列が落ち、後端の作り直しで保存済みの出所まで消えた（#1515 Codex P2）
 */
describe('save and close keeps the truck-scale source of each weight cell', () => {
  function saved(): Slip {
    return { id: 51, slipNo: 901, version: 1, customerId: 42, customerName: '出所確認', plateNo: '3300', operatorName: '担当',
      slipType: 'PURCHASE', status: 'SAVED', totalAmount: 96600, taxAmount: 0, items: [
        { id: 7, productId: 2, productName: '鉄', grossWeight: 5600, emptyWeight: 2380, dustRate: 0, weightDeduction: 0, unitPrice: 30,
          netWeight: 3220, amount: 96600,
          grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: 41, tareScaleSource: 'TRUCK', tareScaleValue: 2380, tareScaleTakeId: 42 },
      ] } as Slip;
  }

  it('改单后出所还在: 保存済みの伝票を開いて単価だけ直し「保存して閉じる」→ 出所を送る', async () => {
    store().closeAllTabs();
    useSlipTabStore.setState({ initialized: true, plateEditorValidity: {} });
    store().addTabFromSlip(saved());
    tabId = store().activeTabId;
    store().updateTabItem(tabId, 0, { unitPrice: '31' });
    await saveAndClose();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1].items[0]).toMatchObject({
      itemId: 7, unitPrice: 31,
      // 総重量は手で直してあった（秤 5,620 → 手 5,600）・皮重は秤のまま
      grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: null,
      tareScaleSource: 'TRUCK', tareScaleValue: 2380, tareScaleTakeId: 42,
    });
  });
});
