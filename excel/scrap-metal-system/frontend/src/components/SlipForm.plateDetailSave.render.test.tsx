// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { emptySlipFormItem, type SlipTabState } from '../types';

const slipUpdate = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { update: slipUpdate, create: vi.fn(),
  executeActions: vi.fn(), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
const customerApi = vi.hoisted(() => ({
  getById: vi.fn().mockResolvedValue({ data: { id: 77, name: '車牌保存確認', plateNo: '45' } }),
  search: vi.fn().mockResolvedValue({ data: [] }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  create: vi.fn(), update: vi.fn(),
  updatePlateDetails: vi.fn().mockResolvedValue({ data: { id: 77, name: '車牌保存確認' } }),
  listSalesPartners: vi.fn().mockResolvedValue({ data: [] }),
}));
vi.mock('../api/customers', () => ({ customerApi }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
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
const dropdown = vi.hoisted(() => ({ onSelect: null as null | ((c: unknown, intent?: unknown) => void) }));
vi.mock('./CustomerSearchDropdown', () => ({ default: (p: { onSelect: (c: unknown, intent?: unknown) => void }) => {
  dropdown.onSelect = p.onSelect; return null;
} }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
function patchTab(patch: Partial<SlipTabState>) {
  useSlipTabStore.setState({ tabs: store().tabs.map(tab => tab.id === tabId ? { ...tab, ...patch } : tab) });
}
function tabWithPlate(plate: { region: string; cls: string; kana: string }, extra: Partial<SlipTabState> = {}) {
  patchTab({
    customerId: 77, customerName: '車牌保存確認', plateNo: '3300', slipType: 'PURCHASE',
    pendingPlateRegion: plate.region, pendingPlateClass: plate.cls, pendingPlateKana: plate.kana,
    items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100',
      netWeight: '100', unitPrice: '30', amount: '3000' }],
    ...extra,
  });
}
const confirmButton = () => [...document.querySelectorAll<HTMLButtonElement>('button.plate-quick-entry__confirm')].find(b => b.textContent === '完了')!;
const clearButton = () => document.querySelector<HTMLButtonElement>('[data-testid="slip-plate-detail-clear"]');
const trigger = () => document.querySelector<HTMLButtonElement>('button.entry-plate-detail-trigger')!;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  customerApi.updatePlateDetails.mockClear();
  customerApi.getById.mockResolvedValue({ data: { id: 77, name: '車牌保存確認', plateNo: '45' } });
  vi.mocked(toast.success).mockClear(); vi.mocked(toast.error).mockClear();
  slipUpdate.mockReset();
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});


async function openPanelThenPick(plate: { region: string; cls: string; kana: string }) {
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  await act(async () => { trigger().click(); await vi.advanceTimersByTimeAsync(50); });
  // 操作員が弹窗で選んだ値（PlateQuickEntry は onRegion/Class/KanaChange でタブへ書く。ここではその結果を直接置く）
  act(() => patchTab({ pendingPlateRegion: plate.region, pendingPlateClass: plate.cls, pendingPlateKana: plate.kana }));
}

/**
 * 🔴 Q-20261007-27: 選んだ客を載せて車牌詳細の「完了」を押すと、その客の主档へ書く（弹窗の「保存到：{name}」は本当にする）。
 * 09-30 の 2b43c24be でこの呼び出しが落ち、「完了」が本次タブにしか効かず、档案は永遠に空だった。
 */
describe('plate detail 「完了」 updates the selected customer master to today\'s latest values', () => {
  it('master empty → PATCH with the optimistic-lock base and the changed fields, no confirmation', async () => {
    tabWithPlate({ region: '', cls: '', kana: '' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });

    expect(customerApi.updatePlateDetails).toHaveBeenCalledTimes(1);
    expect(customerApi.updatePlateDetails).toHaveBeenCalledWith(77, {
      expectedPlateRegion: '', expectedPlateClass: '', expectedPlateKana: '',
      plateRegion: '相模', plateClass: '400', plateKana: 'あ',
    });
    expect(toast.success).toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('🔴 master already has values → updated to the new values, and NO overwrite dialog (company = most recent vehicle)', async () => {
    tabWithPlate({ region: '横浜', cls: '330', kana: 'い' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });

    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(customerApi.updatePlateDetails).toHaveBeenCalledTimes(1);
    expect(customerApi.updatePlateDetails).toHaveBeenCalledWith(77, {
      expectedPlateRegion: '横浜', expectedPlateClass: '330', expectedPlateKana: 'い',
      plateRegion: '相模', plateClass: '400', plateKana: 'あ',
    });
  });

  it('🔴 only the changed fields are sent', async () => {
    tabWithPlate({ region: '相模', cls: '330', kana: 'い' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'い' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    const body = customerApi.updatePlateDetails.mock.calls[0][1];
    expect(body).toEqual({ expectedPlateRegion: '相模', expectedPlateClass: '330', expectedPlateKana: 'い', plateClass: '400' });
  });

  it('🔴 a failed save is reported, never swallowed (and 「完了」 does not pretend it succeeded)', async () => {
    customerApi.updatePlateDetails.mockRejectedValueOnce(new Error('boom'));
    tabWithPlate({ region: '', cls: '', kana: '' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });

    expect(customerApi.updatePlateDetails).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('🔴 409 (someone else updated first): retries ONCE silently with the latest master as the base — no error shown', async () => {
    customerApi.updatePlateDetails.mockRejectedValueOnce(Object.assign(new Error('conflict'), {
      response: { status: 409, data: { current: { id: 77, plateRegion: '横浜', plateClass: '', plateKana: '' } } },
    }));
    tabWithPlate({ region: '', cls: '', kana: '' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });

    expect(customerApi.updatePlateDetails).toHaveBeenCalledTimes(2);
    expect(customerApi.updatePlateDetails.mock.calls[1][1]).toEqual({
      expectedPlateRegion: '横浜', expectedPlateClass: '', expectedPlateKana: '',
      plateRegion: '相模', plateClass: '400', plateKana: 'あ',
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
  });

  it('🔴 409 twice → the error is reported (no endless retry, not treated as done)', async () => {
    const conflict = () => Object.assign(new Error('conflict'), {
      response: { status: 409, data: { current: { id: 77, plateRegion: '横浜', plateClass: '', plateKana: '' } } },
    });
    customerApi.updatePlateDetails.mockRejectedValueOnce(conflict()).mockRejectedValueOnce(conflict());
    tabWithPlate({ region: '', cls: '', kana: '' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).toHaveBeenCalledTimes(2);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('409 whose latest master already equals today\'s values: no second PATCH, counted as done', async () => {
    customerApi.updatePlateDetails.mockRejectedValueOnce(Object.assign(new Error('conflict'), {
      response: { status: 409, data: { current: { id: 77, plateRegion: '相模', plateClass: '400', plateKana: 'あ' } } },
    }));
    tabWithPlate({ region: '', cls: '', kana: '' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });


  it('🔴 an emptied field is NEVER written (the backend would erase the master value) — only non-empty changed fields are sent', async () => {
    tabWithPlate({ region: '相模', cls: '400', kana: 'あ' }, { plateNo: '45' });
    await openPanelThenPick({ region: '', cls: '', kana: '' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
  });

  it('🔴 cleared region + changed class: only the class is sent, the master region stays', async () => {
    tabWithPlate({ region: '相模', cls: '400', kana: 'あ' }, { plateNo: '45' });
    await openPanelThenPick({ region: '', cls: '300', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).toHaveBeenCalledTimes(1);
    const body = customerApi.updatePlateDetails.mock.calls[0][1];
    expect(body).toEqual({ expectedPlateRegion: '相模', expectedPlateClass: '400', expectedPlateKana: 'あ', plateClass: '300' });
    expect('plateRegion' in body).toBe(false);
  });

  it('🔴 裁定 204: 档案と別の車号の車（履歴の車）で「完了」→ この伝票だけ。档案へ PATCH しない', async () => {
    customerApi.getById.mockResolvedValue({ data: { id: 77, name: '車牌保存確認', plateNo: '88' } });
    tabWithPlate({ region: '横浜', cls: '330', kana: 'い' }, { plateNo: '45' });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });

    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.success).mock.calls[0][0])).toContain('この伝票');
    const live = store().getTab(tabId)!;
    expect([live.pendingPlateRegion, live.pendingPlateClass, live.pendingPlateKana]).toEqual(['相模', '400', 'あ']);
  });

  it('🔴 裁定 204: 候補で押した履歴の車は、車号が档案と同じでも詳細が別の車なので档案へ書かない', async () => {
    customerApi.getById.mockResolvedValue({ data: { id: 77, name: '車牌保存確認', plateNo: '45' } });
    tabWithPlate({ region: '横浜', cls: '330', kana: 'い' }, { plateNo: '45', chosenHistoryCar: { customerId: 77, plateNo: '45' } });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });

    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('🔴 裁定 204 の接線: 履歴の車を押すと印が付いて档案へ書かない／档案の車を押すと印は付かず今まで通り書く', async () => {
    const car = { id: 77, name: '車牌保存確認', plateNo: '45', plateRegion: '横浜', plateClass: '330', plateKana: 'い' };
    tabWithPlate({ region: '', cls: '', kana: '' }, { plateNo: '', customerId: undefined, customerName: '' });
    await openPanelThenPick({ region: '', cls: '', kana: '' });
    await act(async () => { dropdown.onSelect!(car, { chosenCar: true, historyCar: true }); await vi.advanceTimersByTimeAsync(50); });
    expect(store().getTab(tabId)!.chosenHistoryCar).toEqual({ customerId: 77, plateNo: '45', region: '横浜', plateClass: '330', kana: 'い' });
    act(() => patchTab({ pendingPlateRegion: '相模', pendingPlateClass: '400', pendingPlateKana: 'あ' }));
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();

    await act(async () => { dropdown.onSelect!(car, { chosenCar: true, historyCar: false }); await vi.advanceTimersByTimeAsync(50); });
    expect(store().getTab(tabId)!.chosenHistoryCar).toBeUndefined();
  });

  describe('✕ で消した後に同じ客を選び直す（大王 2026-11-07「车牌详细又挂不上去」）', () => {
    const master = { id: 77, name: '車牌保存確認', plateNo: '3300', plateRegion: '相模', plateClass: '400', plateKana: 'ぬ' };
    const details = () => { const t = store().getTab(tabId)!; return [t.pendingPlateRegion, t.pendingPlateClass, t.pendingPlateKana]; };
    const clearThenPick = async (intent?: unknown) => {
      tabWithPlate({ region: '相模', cls: '400', kana: 'ぬ' });
      render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="slip-plate-detail-clear"]')!.click(); });
      expect(details()).toEqual(['', '', '']);
      await act(async () => { dropdown.onSelect!(master, intent); await vi.advanceTimersByTimeAsync(50); });
    };

    it('🔴 候補を押せば 3 項とも档案から戻る', async () => {
      await clearThenPick();
      expect(details()).toEqual(['相模', '400', 'ぬ']);
      expect(store().getTab(tabId)!.visitPlateDetailEdits).toBeUndefined();
    });

    it('🔴「今回だけ」の道（preserveVehicleDetails）は戻さず、印も守る', async () => {
      await clearThenPick({ preserveVehicleDetails: true });
      expect(details()).toEqual(['', '', '']);
      expect(store().getTab(tabId)!.visitPlateDetailEdits).toEqual({ region: true, class: true, kana: true, by: 77 });
    });
  });

  it('no customer selected: nothing to PATCH (the visit tab only)', async () => {
    tabWithPlate({ region: '', cls: '', kana: '' }, { plateNo: '45', customerId: undefined });
    await openPanelThenPick({ region: '相模', cls: '400', kana: 'あ' });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
  });

  it('nothing changed: no PATCH', async () => {
    tabWithPlate({ region: '相模', cls: '400', kana: 'あ' }, { plateNo: '45' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => { trigger().click(); await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
  });
});
