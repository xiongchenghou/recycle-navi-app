// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { forgetClosedCounterTab } from '../utils/counterTabClose';
import { newSplitPlan, setSplitMove, setSplitParty } from '../utils/slipSplit';
vi.setConfig({ testTimeout: 20000 });

const list = vi.hoisted(() => vi.fn());
const samePerson = vi.hoisted(() => vi.fn());
const pushDisplay = vi.hoisted(() => vi.fn());
const live = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const stripRead = vi.hoisted(() => ({ read: null as null | ((s: never) => void) }));
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    getCounterTransactionProfile: vi.fn().mockRejectedValue({ response: { status: 404 } }),
    listCounterSessionsByTab: list,
    getCounterSession: vi.fn(async () => live.current),
    getSplitSamePerson: samePerson,
    pushCounterDisplay: pushDisplay,
  };
});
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
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('./customer/CounterSessionStrip', async (orig) => {
  const real = await orig<typeof import('./customer/CounterSessionStrip')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => {
    stripRead.read = (props.onSessionRead ?? null) as never;
    return null;
  } };
});
import SlipForm from './SlipForm';
import { toast } from 'sonner';

const store = () => useSlipTabStore.getState();
const session = (over: Record<string, unknown>) => ({ id: 'sess-2', status: 'IN_PROGRESS', step: 'PROFILE', mode: 'PURCHASE', plateNo: '1234',
  intakeId: null, signedAt: null, collectedAt: null, slipId: null, receptionMode: 'STANDARD', ...over });
const settle = (ms = 200) => act(async () => { await new Promise(r => setTimeout(r, ms)); });

let childId: string;
let originId: string;
beforeEach(() => {
  store().tabs.forEach(t => forgetClosedCounterTab(t.id));
  vi.clearAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useCounterDeviceStore.setState({ dispatch: null, state: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  originId = store().activeTabId;
  store().updateTabFields(originId, { plateNo: '1234', customerName: '合成 太郎' });
  store().updateTabItem(originId, 0, { productName: '鉄', grossWeight: '1000', unitPrice: '50' });
  const items = store().getTab(originId)!.items;
  store().applyTabSplit(originId, setSplitParty(setSplitMove(items, newSplitPlan(items), 0, 1, 380), 1, 'OTHER_PERSONAL'));
  childId = store().tabs.find(t => t.splitOrigin?.tabId === originId)!.id;
  store().setSplitRelay(originId, { splitSignedSession: 'sess-1' });
  list.mockReset().mockImplementation(async (id: string) => (id === childId ? [live.current] : []));
  samePerson.mockReset().mockResolvedValue({ ready: true, same: false });
  pushDisplay.mockReset().mockResolvedValue(undefined);
  stripRead.read = null;
  live.current = session({ pcTabKey: childId });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mountChild = async (tabId = childId) => {
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  await waitFor(() => expect(stripRead.read).not.toBeNull());
};
const read = async (over: Record<string, unknown>, tabId = childId) => {
  live.current = session({ pcTabKey: tabId, ...over });
  await act(async () => { stripRead.read!(live.current as never); });
  await settle();
};

describe('拆単: 同じ方か比べる（A 審 #1323 の変異 F3・F5・F6 が生き残った所）', () => {
  it('🔴 証明書を読み始めるまで聞かない（同じ取引先でも同じ人とは限らない）', async () => {
    await mountChild();
    await read({ intakeId: null });
    expect(samePerson).not.toHaveBeenCalled();
    await read({ intakeId: 55 });
    await waitFor(() => expect(samePerson).toHaveBeenCalledWith('sess-1', 'sess-2'));
  });

  it('🔴 読み取りがまだなら間を置いて聞き直し、別の方と分かったら併せない', async () => {
    samePerson.mockResolvedValueOnce({ ready: false, same: false }).mockResolvedValueOnce({ ready: true, same: false });
    await mountChild();
    await read({ intakeId: 55 });
    await waitFor(() => expect(samePerson).toHaveBeenCalledTimes(1));
    await settle(2300);
    expect(samePerson).toHaveBeenCalledTimes(2);
    await settle(2300);
    expect(samePerson).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
    expect(store().getTab(childId)).toBeDefined();
  });

  it('🔴 客が「違います」と押したら帯の印を立てて知らせる（一度だけ）', async () => {
    store().setSplitRelay(childId, { splitSame: { at: 1, payAligned: false } });
    await mountChild();
    await read({ intakeId: 55 });
    expect(store().getTab(childId)!.splitSame?.denied).toBeFalsy();
    await read({ intakeId: 55, splitNotSameAt: '2026-11-06T10:00:00' });
    expect(store().getTab(childId)!.splitSame?.denied).toBe(true);
    expect(toast.warning).toHaveBeenCalledTimes(1);
    await read({ intakeId: 55, splitNotSameAt: '2026-11-06T10:00:30' });
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });
});

describe('拆単: 開き直した受付は併せた後でも明細を自動で送る（A 審 #1323 の変異 F2）', () => {
  const plainTab = () => {
    store().closeAllTabs();
    const id = store().activeTabId;
    store().updateTabFields(id, { plateNo: '1234', customerName: '合成 太郎' });
    store().updateTabItem(id, 0, { productName: '鉄', grossWeight: '1000', unitPrice: '50' });
    list.mockReset().mockImplementation(async () => [live.current]);
    live.current = session({ pcTabKey: id, step: 'SIGNATURE' });
    return id;
  };
  it('🔴 まとまりが無くなっていても、開き直した印があれば送る', async () => {
    const id = plainTab();
    await mountChild(id);
    await read({ step: 'SIGNATURE', splitResign: 'return' }, id);
    await settle(1500);
    expect(pushDisplay).toHaveBeenCalled();
  });
  it('印が無ければ買取の明細は自動で送らない', async () => {
    const id = plainTab();
    await mountChild(id);
    await read({ step: 'SIGNATURE' }, id);
    await settle(1500);
    expect(pushDisplay).not.toHaveBeenCalled();
  });
});
