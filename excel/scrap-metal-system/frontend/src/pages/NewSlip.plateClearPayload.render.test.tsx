// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { CreateSlipRequest } from '../types';

const create = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const customerCreate = vi.hoisted(() => vi.fn());
const findSameName = vi.hoisted(() => vi.fn());
const customerSearch = vi.hoisted(() => vi.fn());
const customerDetail = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async orig => ({...await orig<typeof import('../api/counter')>(),listCounterSessionsByTab:vi.fn().mockResolvedValue([])}));
vi.mock('../api/slips', () => ({ slipApi: { create, update } }));
vi.mock('../api/customers', () => ({ customerApi: { create: customerCreate, findSameName, searchByPlateExact: customerSearch, getById: customerDetail } }));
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
import { toast } from 'sonner';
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
 * 「保存して閉じる」は SlipForm.handleManualSave を通らない<b>独立の保存経路</b>。
 * 車牌詳細を空にしたまま閉じたとき、ここでも空文字を送らなければ後端には
 * 「無指定＝知らない」として届き、MyBatis Plus の既定戦略(NOT_NULL)が SET 句から
 * 落として<b>旧値を残す</b>。同じ欠陥が経路ごとに書かれているので、片方だけ直すと
 * 「Ctrl+S なら消えるのに、閉じるボタン経由だと戻ってくる」形で再発する。
 */
describe('save and close reaches the slip with a cleared plate detail', () => {
  it('sends empty strings for the three plate columns', async () => {
    store().updateTabFields(tabId, { pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });

    await saveAndClose();

    expect(update).toHaveBeenCalledTimes(1);
    const payload = update.mock.calls[0][1];
    expect(payload.plateRegion).toBe('');
    expect(payload.plateClass).toBe('');
    expect(payload.plateKana).toBe('');
  });

  it('still sends the entered plate detail unchanged when it is not cleared', async () => {
    // 陽性対照: 同じ経路で、値があるときは素通しできていることを示す
    store().updateTabFields(tabId, { pendingPlateRegion: '横浜', pendingPlateClass: '330', pendingPlateKana: 'あ' });

    await saveAndClose();

    expect(update).toHaveBeenCalledTimes(1);
    const payload = update.mock.calls[0][1];
    expect(payload.plateRegion).toBe('横浜');
    expect(payload.plateClass).toBe('330');
    expect(payload.plateKana).toBe('あ');
  });
});

/** 裁定 227〔仮番〕: 一括保存は同名でも止めない。全部終わった後に名前を言う */
describe('save and close with a same-name customer', () => {
  beforeEach(() => {
    store().updateTabFields(tabId, { customerId: undefined, customerName: '見本金属', savedSlipId: undefined, savedSlipNo: undefined, savedSlipVersion: undefined });
  });

  it('🔴 同名がいても作って保存し、名前を警告する', async () => {
    findSameName.mockResolvedValue({ data: [{ id: 9, name: '(株)見本金属' }] });
    await saveAndClose();
    expect(findSameName).toHaveBeenCalledWith('見本金属');
    expect(customerCreate).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls.map(c => String(c[0])).join()).toContain('見本金属');
  });

  it('🔴 客を作れなかった行は名前を言わない（作っていない客を「作った」と言わない）', async () => {
    findSameName.mockResolvedValue({ data: [{ id: 9, name: '(株)見本金属' }] });
    customerCreate.mockRejectedValue({ response: { status: 400 } });
    await saveAndClose();
    expect(customerCreate).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(vi.mocked(toast.warning).mock.calls.map(c => String(c[0])).join()).not.toContain('見本金属');
  });

  it('🔴 作成が失敗して既存の客へ戻した行も名前を言わない', async () => {
    findSameName.mockResolvedValue({ data: [{ id: 9, name: '(株)見本金属' }] });
    customerCreate.mockRejectedValue({ response: { status: 409 } });
    customerSearch.mockResolvedValue({ data: [{ id: 7, name: '見本金属', plateNo: '3300' }] });
    await saveAndClose();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({ customerId: 7 });
    expect(vi.mocked(toast.warning).mock.calls.map(c => String(c[0])).join()).not.toContain('見本金属');
  });

  it('客を作れた後で伝票の保存が失敗しても、作った客の名前は言う', async () => {
    findSameName.mockResolvedValue({ data: [{ id: 9, name: '(株)見本金属' }] });
    create.mockRejectedValue(new Error('slip failed'));
    await saveAndClose();
    expect(customerCreate).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls.map(c => String(c[0])).join()).toContain('見本金属');
  });

  it('同名がいない・探せないときは警告も止めるもなし', async () => {
    findSameName.mockRejectedValue(new Error('timeout'));
    await saveAndClose();
    expect(customerCreate).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls.map(c => String(c[0])).join()).not.toContain('見本金属');
  });
});
