// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { CreateSlipRequest } from '../types';
import { toast } from 'sonner';
import { completeCounterTabRestore, forgetClosedCounterTab, markCounterTabRestoreUnknown } from '../utils/counterTabClose';

const create = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const customerCreate = vi.hoisted(() => vi.fn());
const customerSearch = vi.hoisted(() => vi.fn());
const customerDetail = vi.hoisted(() => vi.fn());
const discard = vi.hoisted(() => vi.fn());
const counterMetadata = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async orig => ({...await orig<typeof import('../api/counter')>(),listCounterSessionsByTab:counterMetadata}));
vi.mock('../api/slips', () => ({ slipApi: { create, update } }));
vi.mock('../api/customers', () => ({ customerApi: { create: customerCreate, searchByPlateExact: customerSearch, getById: customerDetail } }));
vi.mock('../api/products', () => ({ productApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/serverDraft', () => ({ discardServerDraft: discard }));
vi.mock('../utils/draftStorage', () => ({ loadDraft: () => null, saveDraft: () => true }));
vi.mock('../components/SlipForm', () => ({ default: () => null }));
// 頁の上の帯（営業開始・OCR 端末なし）は Router の中でしか描けない。帯そのものは CounterOpenBanner.render.test が見る
vi.mock('../components/counter/CounterOpenBanner', () => ({ default: () => null }));
vi.mock('../components/counter/FieldTerminalBanner', () => ({ default: () => null }));
vi.mock('../components/OnboardingTour', () => ({ default: () => null }));
vi.mock('../components/DraftListDialog', () => ({ default: () => null }));
vi.mock('../components/InputHistoryDialog', () => ({ default: () => null }));
vi.mock('../components/TabBar', () => ({ default: ({ activeTabId, onCloseTab, onCloseOthers, onCloseAll }: { activeTabId: string; onCloseTab: (id: string) => void; onCloseOthers: (id: string) => void; onCloseAll: () => void }) =>
  <><button onClick={() => onCloseTab(activeTabId)}>Close current</button><button onClick={() => onCloseOthers(activeTabId)}>Close others</button><button onClick={onCloseAll}>Close all</button></> }));
vi.mock('../stores/useTourStore', () => ({ default: (selector: (value: unknown) => unknown) => selector({ hasSeenTour: true, tourActive: false, startTour: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import NewSlip from './NewSlip';
import slipFormSource from '../components/SlipForm.tsx?raw';

const store = () => useSlipTabStore.getState();
let tabId: string;
const current = () => store().tabs.find(tab => tab.id === tabId);
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function response(request: CreateSlipRequest, ids = [101, 102]) {
  const items = request.items.map((item, index) => ({ ...item, id: ids[index], lineNo: index + 1,
    unit: '本', dustDeduction: 0, netWeight: item.grossWeight, amount: item.grossWeight * item.unitPrice }));
  return { data: { id: 51, slipNo: 901, version: 1, items, totalAmount: items.reduce((sum, item) => sum + item.amount, 0), taxAmount: 3 } };
}
async function startSave(all = false) {
  render(<NewSlip />);
  fireEvent.click(screen.getByRole('button', { name: all ? 'Close all' : 'Close current' }));
  fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
  await act(async () => {});
}
beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  store().tabs.forEach(tab => forgetClosedCounterTab(tab.id)); store().closeAllTabs();
  useSlipTabStore.setState({ initialized: true, plateEditorValidity: {} });
  tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerId: 42, customerName: '保存確認', plateNo: '8201', operatorName: '担当' });
  store().updateTabItem(tabId, 0, { productName: 'タイヤ', productId: 2, grossWeight: '3', unitPrice: '10' });
  discard.mockResolvedValue(undefined);
  customerSearch.mockResolvedValue({ data: [] });
  counterMetadata.mockReset().mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('save and close validates every targeted plate editor before any request', () => {
  it.each(['IN_PROGRESS','COMPLETED'])('本次%s受付の未保存資料は普通保存へ戻し、旁路create/releaseしない',async status=>{
    create.mockImplementation(request => Promise.resolve(response(request)));
    counterMetadata.mockResolvedValue([{id:'owned-profile',pcTabKey:tabId,customerId:42,plateNo:'8201',status,
      signedAt:'2026-10-04T00:01:00',collectedAt:status==='COMPLETED'?'2026-10-04T00:02:00':null,slipId:null}]);
    await startSave();await act(async()=>{});
    expect(create).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();expect(customerCreate).not.toHaveBeenCalled();expect(discard).not.toHaveBeenCalled();
    expect(current()).toBeTruthy();expect(store().activeTabId).toBe(tabId);expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByRole('button',{name:'保存して閉じる'})).toBeNull();
  });
  it('普通保存済みでcleanな扫描単はそのまま閉じられる',async()=>{
    store().updateTabFields(tabId,{savedSlipId:51,savedSlipNo:901,savedSlipVersion:1,isDirty:false,slipStatus:'SAVED'});
    completeCounterTabRestore(tabId,[{id:'collected-own',pcTabKey:tabId,status:'COMPLETED',collectedAt:'2026-10-04T00:02:00'}]);
    render(<NewSlip />);fireEvent.click(screen.getByRole('button',{name:'Close current'}));await act(async()=>{});
    expect(current()).toBeUndefined();expect(create).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();
  });
  it('未知受付metadataの確認失敗では保存前にtabとserver draftを残し、閉じた通知を出さない', async () => {
    create.mockImplementation(request => Promise.resolve(response(request)));
    markCounterTabRestoreUnknown(tabId); counterMetadata.mockRejectedValue(new Error('offline'));
    await startSave(); await waitFor(() => expect(counterMetadata).toHaveBeenCalled()); await act(async()=>{});
    expect(current()).toBeTruthy(); expect(create).not.toHaveBeenCalled(); expect(discard).not.toHaveBeenCalled(); expect(toast.success).not.toHaveBeenCalled();
  });
  it('discarded受付記録を読めない場合も保存前に止まり、入力へ戻す', async () => {
    counterMetadata.mockResolvedValue([{ id: 'owned-profile', pcTabKey: tabId, status: 'COMPLETED', slipId: null }]);
    localStorage.setItem('counter-discarded-sessions:' + tabId, '{}');
    await startSave();
    expect(create).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled(); expect(customerCreate).not.toHaveBeenCalled(); expect(discard).not.toHaveBeenCalled();
    expect(current()).toBeTruthy(); expect(store().activeTabId).toBe(tabId);
    expect(screen.queryByRole('button', { name: '保存して閉じる' })).toBeNull();
    expect(toast.error).toHaveBeenCalledWith('今回の受付資料を確認できないため、伝票の保存・タブの閉じは行いませんでした。現在の伝票で保存を再試行してください。');
  });
  function allowSaveRequests() {
    customerCreate.mockResolvedValue({ data: { id: 42 } });
    create.mockImplementation(request => Promise.resolve(response(request)));
    update.mockImplementation((_id, request) => Promise.resolve(response(request)));
  }

  function expectNoSaveOrClose(targetIds: string[]) {
    expect(customerCreate).not.toHaveBeenCalled();
    expect(customerSearch).not.toHaveBeenCalled();
    expect(customerDetail).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
    expect(store().tabs.map(tab => tab.id)).toEqual(targetIds);
    expect(toast.error).toHaveBeenCalledWith('車牌詳細の入力内容を確認してください');
    expect(screen.getByRole('button', { name: '保存して閉じる' })).toBeTruthy();
  }

  it.each(['new', 'saved'] as const)('blocks an invalid %s order using validity reported after the close dialog opened, then permits a corrected retry', async kind => {
    allowSaveRequests();
    store().updateTabFields(tabId, kind === 'new' ? { customerId: undefined }
      : { savedSlipId: 51, savedSlipNo: 901, savedSlipVersion: 1, slipStatus: 'SAVED', isDirty: true });
    const targetIds = store().tabs.map(tab => tab.id);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    act(() => useSlipTabStore.setState({ plateEditorValidity: {
      [tabId]: { detail: false, registration: true },
    } }));
    fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
    await act(async () => {});
    expectNoSaveOrClose(targetIds);

    act(() => useSlipTabStore.setState({ plateEditorValidity: {
      [tabId]: { detail: true, registration: true },
    } }));
    fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
    await waitFor(() => expect(current()).toBeUndefined());
    expect(kind === 'new' ? create : update).toHaveBeenCalledOnce();
  });

  it.each([
    ['Close all', false], ['Close all', true],
    ['Close others', false], ['Close others', true],
  ] as const)('%s blocks all requests when an inactive target has an invalid editor, including already saved targets: %s', async (closeAction, alreadySaved) => {
    allowSaveRequests();
    const firstId = tabId;
    store().addTab();
    const invalidId = store().activeTabId;
    store().updateTabFields(invalidId, { customerId: 42, customerName: '第二単', plateNo: '8202' });
    store().updateTabItem(invalidId, 0, { productName: '鉄', grossWeight: '4', unitPrice: '10' });
    if (alreadySaved) store().markTabSaved(invalidId, 61, 961);
    if (closeAction === 'Close others') store().addTab();
    else store().setActiveTab(firstId);
    useSlipTabStore.setState({ plateEditorValidity: { [invalidId]: { detail: false } } });
    expect(store().activeTabId).not.toBe(invalidId);
    const targetIds = store().tabs.map(tab => tab.id);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: closeAction }));
    fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
    await act(async () => {});
    expectNoSaveOrClose(targetIds);
  });

  it.each(['Close current', 'Close others'] as const)('%s ignores invalid editors on tabs outside the close targets', async closeAction => {
    allowSaveRequests();
    const closingId = tabId;
    store().addTab();
    const retainedId = store().activeTabId;
    useSlipTabStore.setState({ plateEditorValidity: { [retainedId]: { detail: false } } });
    if (closeAction === 'Close current') store().setActiveTab(closingId);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: closeAction }));
    fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
    await waitFor(() => expect(store().tabs.some(tab => tab.id === closingId)).toBe(false));
    expect(store().tabs.some(tab => tab.id === retainedId)).toBe(true);
    expect(create).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('save and close holds one submission snapshot across pending requests', () => {
  it.each(['PRINTED', 'LEDGER_CONFIRMED', 'VOID'] as const)(
    'closes a locked %s tab with an incidental dirty bit without offering or sending another save',
    slipStatus => {
      const lockedId = tabId;
      store().updateTabFields(lockedId, { savedSlipId: 51, savedSlipNo: 901, slipStatus, isDirty: true });
      render(<NewSlip />);
      fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
      expect(store().tabs.some(tab => tab.id === lockedId)).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    },
  );

  it('marks saving before customer creation and maps a moved identical-product row to the actual submitted row', async () => {
    store().updateTabFields(tabId, { customerId: undefined });
    store().updateTabItem(tabId, 1, { productName: 'タイヤ', productId: 2, grossWeight: '5', unitPrice: '10' });
    const customer = deferred<{ data: { id: number } }>();
    const save = deferred<ReturnType<typeof response>>();
    customerCreate.mockReturnValue(customer.promise); create.mockReturnValue(save.promise);
    await startSave();
    expect(current()?.saving).toBe(true);
    expect(create).not.toHaveBeenCalled();
    act(() => store().clearTabItemRow(tabId, 0));
    await act(async () => customer.resolve({ data: { id: 42 } }));
    const sent = create.mock.calls[0][0] as CreateSlipRequest;
    expect(sent.items.map(item => item.grossWeight)).toEqual([3, 5]);
    await act(async () => save.resolve(response(sent)));
    expect(current()?.items[0]).toMatchObject({ itemId: 102, grossWeight: '5', unit: '本' });
    expect(current()).toMatchObject({ saving: false, isDirty: true, savedSlipId: 51 });
    expect(screen.getByRole('button', { name: '保存して閉じる' })).toBeTruthy();
    update.mockImplementation((_id, request) => Promise.resolve(response(request, [102])));
    fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
    await waitFor(() => expect(current()).toBeUndefined());
    expect(create).toHaveBeenCalledOnce();
    expect(update.mock.calls[0][1].items[0].itemId).toBe(102);
  });

  it.each(['quantity', 'remarks'] as const)('keeps a %s edit made during the save instead of closing the order', async field => {
    const save = deferred<ReturnType<typeof response>>(); create.mockReturnValue(save.promise);
    await startSave();
    const sent = create.mock.calls[0][0] as CreateSlipRequest;
    act(() => field === 'quantity' ? store().updateTabItem(tabId, 0, { grossWeight: '7' })
      : store().updateTabFields(tabId, { remarks: 'after submission' }));
    await act(async () => save.resolve(response(sent)));
    expect(current()).toMatchObject({ savedSlipId: 51, saving: false, isDirty: true });
    if (field === 'quantity') expect(current()?.items[0].grossWeight).toBe('7');
    else expect(current()?.remarks).toBe('after submission');
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it.each(['create', 'lookup'] as const)('does not bind delayed customer A from %s to the newly selected customer B', async path => {
    store().updateTabFields(tabId, { customerId: undefined });
    const registration = deferred<{ data: { id: number } }>();
    const lookup = deferred<{ data: { id: number; name: string; plateNo: string; isSalesPartner: boolean }[] }>();
    customerCreate.mockReturnValue(path === 'create' ? registration.promise : Promise.reject(new Error('already exists')));
    customerSearch.mockReturnValue(lookup.promise);
    create.mockImplementation(request => Promise.resolve(response(request)));
    await startSave();
    act(() => store().updateTabFields(tabId, { customerId: 77, customerName: 'customer B', plateNo: '9000', customerIsSalesPartner: true }));
    await act(async () => {
      if (path === 'create') registration.resolve({ data: { id: 42 } });
      else lookup.resolve({ data: [{ id: 42, name: '保存確認', plateNo: '8201', isSalesPartner: false }] });
    });
    expect(create.mock.calls[0][0]).toMatchObject({ customerId: 42, customerName: '保存確認', plateNo: '8201' });
    expect(current()).toMatchObject({ customerId: 77, customerName: 'customer B', plateNo: '9000',
      customerIsSalesPartner: true, isDirty: true, saving: false });
  });

  it.each(['different-number', 'ambiguous', 'missing'] as const)('keeps pending input and does not save or close after %s recovery', async mode => {
    store().updateTabFields(tabId, { customerId: undefined, pendingInvoiceRegistration: 'T1234567890123' });
    customerCreate.mockRejectedValue(new Error('conflict'));
    const customer = { id: 42, name: '保存確認', plateNo: '8201' };
    customerSearch.mockResolvedValue({ data: mode === 'missing' ? [] : mode === 'ambiguous' ? [customer, { ...customer, id: 43 }] : [customer] });
    customerDetail.mockResolvedValue({ data: { ...customer, invoiceRegistration: 'T9999999999999' } });
    await startSave();
    expect(create).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled(); expect(discard).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ customerId: undefined, pendingInvoiceRegistration: 'T1234567890123', isDirty: true, saving: false, hasError: true });
    expect(current()?.errorMessage).toContain('顧客を確定できない');
    expect(screen.getByRole('button', { name: '保存して閉じる' })).toBeTruthy();
    act(() => store().updateTabFields(tabId, { customerId: 42, customerInvoiceRegistration: 'T1234567890123', pendingInvoiceRegistration: '' }));
    create.mockImplementation(request => Promise.resolve(response(request)));
    fireEvent.click(screen.getByRole('button', { name: '保存して閉じる' }));
    await waitFor(() => expect(current()).toBeUndefined());
    expect(create).toHaveBeenCalledOnce();
  });

  it('validates a pending invoice before the save-and-close customer request', async () => {
    store().updateTabFields(tabId, { customerId: undefined, pendingInvoiceRegistration: 'T123' });
    await startSave();
    expect(customerCreate).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ customerId: undefined, pendingInvoiceRegistration: 'T123', isDirty: true });
  });

  it('releases saving after a rejected request and allows a retry', async () => {
    const save = deferred<ReturnType<typeof response>>(); create.mockReturnValue(save.promise);
    await startSave();
    await act(async () => save.reject(new Error('offline')));
    expect(current()).toMatchObject({ saving: false, isDirty: true });
    expect((screen.getByRole('button', { name: '保存して閉じる' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('rechecks dirty after server-draft cleanup before closing', async () => {
    const cleanupPending = deferred<void>(); discard.mockReturnValue(cleanupPending.promise);
    create.mockImplementation(request => Promise.resolve(response(request)));
    await startSave();
    expect(current()?.savedSlipId).toBe(51);
    act(() => store().updateTabFields(tabId, { remarks: 'while cleanup is pending' }));
    await act(async () => cleanupPending.resolve());
    expect(current()).toMatchObject({ isDirty: true, saving: false, remarks: 'while cleanup is pending' });
  });

  it('keeps an originally clean close-all target if it changes while another order is saving', async () => {
    const originalId = tabId;
    store().markTabSaved(originalId, 61, 961);
    store().addTab(); tabId = store().activeTabId;
    store().updateTabFields(tabId, { customerId: 42, customerName: '第二単', plateNo: '8202' });
    store().updateTabItem(tabId, 0, { productName: '鉄', grossWeight: '4', unitPrice: '10' });
    const save = deferred<ReturnType<typeof response>>(); create.mockReturnValue(save.promise);
    await startSave(true);
    const sent = create.mock.calls[0][0] as CreateSlipRequest;
    act(() => store().updateTabFields(originalId, { remarks: 'changed clean order' }));
    await act(async () => save.resolve(response(sent)));
    expect(store().tabs.find(tab => tab.id === originalId)).toMatchObject({ remarks: 'changed clean order', isDirty: true });
    expect(current()?.savedSlipId).toBe(51);
  });

  it('keeps an originally clean inactive target whose plate editor becomes invalid while another order is saving', async () => {
    const originalId = tabId;
    store().markTabSaved(originalId, 61, 961);
    store().addTab(); tabId = store().activeTabId;
    store().updateTabFields(tabId, { customerId: 42, customerName: '第二単', plateNo: '8202' });
    store().updateTabItem(tabId, 0, { productName: '鉄', grossWeight: '4', unitPrice: '10' });
    const targetIds = store().tabs.map(tab => tab.id);
    const save = deferred<ReturnType<typeof response>>(); create.mockReturnValue(save.promise);
    await startSave(true);
    const sent = create.mock.calls[0][0] as CreateSlipRequest;
    act(() => store().setPlateEditorValidity(originalId, 'detail', false));
    expect(store().tabs.find(tab => tab.id === originalId)?.isDirty).toBe(false);
    await act(async () => save.resolve(response(sent)));

    expect(store().tabs.map(tab => tab.id)).toEqual(targetIds);
    expect(store().hasInvalidPlateEditor(originalId)).toBe(true);
    expect(store().tabs.find(tab => tab.id === originalId)).toMatchObject({ savedSlipId: 61, isDirty: false });
    expect(current()).toMatchObject({ savedSlipId: 51, isDirty: false, saving: false });
    expect(create).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('車牌詳細の入力内容を確認してください');
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByText('8201 保存確認')).toBeTruthy();
    expect(screen.getByRole('button', { name: '保存して閉じる' })).toBeTruthy();
  });

  it('blocks the real order undo/redo shortcut while any modal, including NewSlip close, owns input', () => {
    const undoHandler = slipFormSource.slice(slipFormSource.indexOf('const isUndo = k ==='), slipFormSource.indexOf('const done = isUndo ?'));
    expect(undoHandler).toContain('document.querySelector(\'[aria-modal="true"]\')');
  });
});
