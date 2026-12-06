import { forgetClosedCounterTab } from '../utils/counterTabClose';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
vi.setConfig({ testTimeout: 20000 });

const A_SESSION = vi.hoisted(() => ({ current: { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
  signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: null as number | null } as Record<string, unknown> }));
const release = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const list = vi.hoisted(() => vi.fn());
const fillDeclared = vi.hoisted(() => vi.fn());
const createContact = vi.hoisted(() => vi.fn());
const getCustomer = vi.hoisted(() => vi.fn());
const updateContact = vi.hoisted(() => vi.fn());
const listContacts = vi.hoisted(() => vi.fn());
const createCustomer = vi.hoisted(() => vi.fn());
const attach = vi.hoisted(() => vi.fn().mockResolvedValue({ attempted: false }));
const stripCallbacks = vi.hoisted(() => ({ read: null as null | ((s: never) => void), collected: null as null | ((s: never) => void) }));
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    // Preserve this legacy receipt fixture without issuing a real request for the new dependency.
    getCounterTransactionProfile: vi.fn().mockRejectedValue({response:{status:404}}),
    listCounterSessionsByTab: list,
    getCounterSession: vi.fn(async () => A_SESSION.current),
    collectCounterSession: vi.fn(async () => A_SESSION.current),
    releaseCounterSessionFromTab: release,
    attachCounterSlip: attach,
    requestCounterSession: vi.fn().mockResolvedValue('sess-B'),
    getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SIG', meta: { hasPressure: false, sessionId: 'sess-A' } }),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,ID${id}` }));
vi.mock('../api/customers', () => ({ customerApi: { create: createCustomer, fillDeclaredFields: fillDeclared, createContact, updateContact, listContacts, getById: getCustomer, searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../api/idDocuments', async (orig) => {
  const real = await orig<typeof import('../api/idDocuments')>();
  return { ...real, idDocumentApi: { ...real.idDocumentApi, getStatus: vi.fn().mockResolvedValue({ data: { customerKind: 'INDIVIDUAL' } }) } };
});
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onNewCustomer }: { onNewCustomer: () => void }) =>
  <button onClick={onNewCustomer}>register-new-person</button> }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('./customer/CounterSessionStrip', async (orig) => {
  const real = await orig<typeof import('./customer/CounterSessionStrip')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => {
    stripCallbacks.read = props.onSessionRead ?? null;
    stripCallbacks.collected = props.onCollected;
    return <real.default {...props} />;
  } };
});
import SlipForm from './SlipForm';
import { toast } from 'sonner';
import { collectCounterSession } from '../api/counter';

const store = () => useSlipTabStore.getState();
let tabId: string;
beforeEach(() => {
  // 各合成ケースの受付占用追跡を隔離する。製品の解放門は変えない。
  useSlipTabStore.getState().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: vi.fn((key: string) => storage.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { storage.set(key, value); }), removeItem: vi.fn(), clear: vi.fn() });
  list.mockReset().mockImplementation(async () => [A_SESSION.current]);
  release.mockReset().mockResolvedValue(undefined);
  attach.mockClear();
  stripCallbacks.read = null;
  stripCallbacks.collected = null;
  fillDeclared.mockReset().mockResolvedValue({ data: { filled: [], kept: [], customer: {} } });
  createContact.mockReset(); updateContact.mockReset(); listContacts.mockReset().mockResolvedValue({ data: [{ id: 71, name: '架空担当Ａ' }] });
  getCustomer.mockReset().mockResolvedValue({ data: null });
  useCounterDeviceStore.setState({ dispatch: null, state: null });
  createCustomer.mockReset().mockResolvedValue({ data: { id: 31, name: '合成 太郎', plateNo: '1234' } });
  // 合成受付を毎ケース作り直し、顧客・本人確認・収下状態を持ち越さない。
  A_SESSION.current = { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
    signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: null };
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs(); tabId = store().activeTabId;
  A_SESSION.current.pcTabKey = tabId;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); release.mockClear(); });

/**
 * 🔴 0 の決定 2026-09-27・A の査読 #416: 伝票を消したら（新規）、前の客の受付を次の客の伝票へ結ばない。
 * 受け取ったが結び付いていない受付は後端でタブから放す（再読込の復元が受け取り済みも返すようになったため）。
 * 画面の層でしか捕まらない —— SlipForm は「新規」で作り直されず、受付の状態が残る。
 */
describe('伝票を消した後の受付 —— 前の客の受付を次の客の伝票へ結ばない', () => {
  it('PC reload retries the collected same-person phone so a first visit does not lose its declaration', async () => {
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', customerId: 31,
      collectedAt: '2026-09-27T10:01:00', slipId: null,
      identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 31 }),
      submittedJson: JSON.stringify({ declared: { name: '合成 太郎', phone: '000-0000-0031' } }) };
    A_SESSION.current.pcTabKey = tabId;
    store().updateTabFields(tabId, { customerId: 31, customerName: '合成 太郎', plateNo: '1234' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(fillDeclared).toHaveBeenCalledWith(31,
      { phone: '000-0000-0031', counterSessionId: 'sess-A' }));
  });

  it('first-visit manual customer registration stores the already collected phone', async () => {
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', collectedAt: '2026-09-27T10:01:00',
      pcTabKey: tabId, slipId: null, identityResolution: JSON.stringify({ outcome: 'NOT_FOUND' }),
      submittedJson: JSON.stringify({ declared: { name: '合成 太郎', phone: '000-0000-0031' } }) };
    store().updateTabFields(tabId, { customerName: '合成 太郎', plateNo: '1234' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(document.querySelector('[data-counter-strip-tab]')).not.toBeNull());
    fireEvent.click(screen.getAllByText('register-new-person')[0]);
    fireEvent.click(screen.getByRole('button', { name: '顧客登録' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalled());
    await waitFor(() => expect(fillDeclared).toHaveBeenCalledWith(31,
      { phone: '000-0000-0031', counterSessionId: 'sess-A' }));
  });

  async function beginDelayedCollection() {
    let finishRead!: (value: unknown) => void;
    const pendingRead = new Promise(resolve => { finishRead = resolve; });
    A_SESSION.current = { ...A_SESSION.current, status: 'IN_PROGRESS', pcTabKey: tabId,
      collectedAt: undefined, slipId: null, customerId: 31,
      identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 31 }),
      submittedJson: JSON.stringify({ declared: { name: '合成 太郎', phone: '000-0000-0031' } }) };
    // 署名済みの受付は自動で収下する（Q-15）。この試験は収下の完了を自分で駆動するので、自動の収下は返らせない
    vi.mocked(collectCounterSession).mockImplementation(() => new Promise(() => {}));
    store().updateTabFields(tabId, { customerId: 31, customerName: '合成 太郎', plateNo: '1234' });
    store().updateTabFields(tabId, { items: [{ ...store().getTab(tabId)!.items[0],
      productName: '合成銅', grossWeight: '10', netWeight: '10', unitPrice: '100', amount: '1000' }] });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(stripCallbacks.collected).toBeTypeOf('function'));
    await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb')
      .querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,SIG'));
    // Finish initial page reads before delaying the collection's own master read.
    await act(async () => {});
    getCustomer.mockClear().mockImplementation(() => pendingRead);
    const collected = { ...A_SESSION.current, status: 'COMPLETED', collectedAt: 'collected' };
    await act(async () => {
      stripCallbacks.collected!(collected as never);
    });
    await waitFor(() => expect(getCustomer).toHaveBeenCalledExactlyOnceWith(31));
    // Receipt polling and a locale rerender must not let recovery bypass the pending collection read.
    await act(async () => { stripCallbacks.read!(collected as never); });
    act(() => useLayoutStore.setState({ locale: 'zh-CN' }));
    vi.mocked(toast.error).mockClear();
    return { finishRead };
  }

  it('a delayed master read after collection cannot send customer A phone to newly selected B', async () => {
    const { finishRead } = await beginDelayedCollection();
    expect(fillDeclared).not.toHaveBeenCalled();
    act(() => store().updateTabFields(tabId, { customerId: 32, customerName: '別の人' }));
    await act(async () => {
      finishRead({ data: { id: 31, phone: null } });
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(fillDeclared).not.toHaveBeenCalled();
    expect(store().getTab(tabId)).toMatchObject({ customerId: 32, customerName: '別の人', plateNo: '1234' });
    expect(store().getTab(tabId)!.items[0]).toMatchObject({ productName: '合成銅', netWeight: '10', unitPrice: '100', amount: '1000' });
  });

  it('the same customer still gets the collected phone after the delayed master read completes', async () => {
    const { finishRead } = await beginDelayedCollection();
    expect(fillDeclared).not.toHaveBeenCalled();
    const items = store().getTab(tabId)!.items;
    await act(async () => {
      finishRead({ data: { id: 31, phone: null } });
    });
    await waitFor(() => expect(fillDeclared).toHaveBeenCalledExactlyOnceWith(31,
      { phone: '000-0000-0031', counterSessionId: 'sess-A' }));
    expect(store().getTab(tabId)).toMatchObject({ customerId: 31, customerName: '合成 太郎', plateNo: '1234', items });
    expect(document.querySelector('[data-counter-strip-tab]')).not.toBeNull();
    // 客区が pointer-events-none の間も受付条の釦は押せる（A 意見 #1295 ①）
    expect(document.querySelector('[data-counter-strip-tab]')?.className.split(/\s+/)).toContain('pointer-events-auto');
    expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src'))
      .toBe('data:image/png;base64,SIG');
  });

  async function mountAndReset() {
    store().updateTabFields(tabId, { customerName: '前の客Ａ', plateNo: '1234', isDirty: true });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => { await new Promise(r => setTimeout(r, 2000)); });
    const before = document.querySelector('[data-counter-strip-tab]') != null;
    act(() => { store().resetTabToNew(tabId, '担当'); });
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    return before;
  }

  it('🔴 読み直しの合図で受付を持ち直す（保存後に再読込した PC へ、開き直した受付を戻す・裁定 194）', async () => {
    list.mockReset();
    list.mockResolvedValue([]);
    store().updateTabFields(tabId, { customerName: '前の客Ａ', plateNo: '1234', savedSlipId: 7 });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => { await new Promise(r => setTimeout(r, 500)); });
    expect(document.querySelector('[data-counter-strip-tab]')).toBeNull();
    list.mockResolvedValue([{ ...A_SESSION.current, status: 'IN_PROGRESS', step: 'SIGNATURE', collectedAt: null }]);
    act(() => { store().updateTabFields(tabId, { counterRestoreAt: 1 }); });
    await waitFor(() => expect(document.querySelector('[data-counter-strip-tab]')).not.toBeNull());
  });

  it('🔴 受け取った・未結び付けの受付（再読込で戻った）: 「新規」でタブから放し、帯も消す', async () => {
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', collectedAt: '2026-09-27T10:01:00', slipId: null };
    expect(await mountAndReset()).toBe(true);
    expect(release).toHaveBeenCalledWith('sess-A');
    expect(document.querySelector('[data-counter-strip-tab]')).toBeNull();
  });

  it('🔴 まだ客が触っている受付は放さない・帯も消さない', async () => {
    A_SESSION.current = { ...A_SESSION.current, status: 'IN_PROGRESS', collectedAt: undefined, slipId: null };
    expect(await mountAndReset()).toBe(true);
    expect(release).not.toHaveBeenCalled();
    expect(document.querySelector('[data-counter-strip-tab]')).not.toBeNull();
  });

  it('解放通信失敗→再読込でも前の客は戻さず、解放を再試行する', async () => {
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', collectedAt: '2026-09-27T10:01:00', slipId: null };
    release.mockRejectedValue(new Error('offline'));
    expect(await mountAndReset()).toBe(true);
    const persisted = localStorage.getItem('counter-discarded-sessions:' + tabId);
    expect(JSON.parse(persisted!)).toContain('sess-A');
    cleanup();
    release.mockResolvedValue(undefined);
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(release).toHaveBeenCalledTimes(2));
    expect(document.querySelector('[data-counter-strip-tab]')).toBeNull();
    expect(store().getTab(tabId)?.customerName).toBe('');
  });

  it('復元の通信中に新規→遅れて来た受け取り済みを次の客へ戻さない', async () => {
    let resolve!: (value: Record<string, unknown>[]) => void;
    list.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    act(() => { store().resetTabToNew(tabId, '担当'); });
    await act(async () => { resolve([{ ...A_SESSION.current, status: 'COMPLETED', collectedAt: '2026-09-27T10:01:00', slipId: null }]); });
    await waitFor(() => expect(release).toHaveBeenCalledWith('sess-A'));
    expect(document.querySelector('[data-counter-strip-tab]')).toBeNull();
  });

  it('記録を保存できなければ黙って安全扱いせずエラーを出す', async () => {
    const { toast } = await import('sonner');
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', collectedAt: '2026-09-27T10:01:00', slipId: null };
    vi.mocked(localStorage.setItem).mockImplementation(() => { throw new Error('quota'); });
    await mountAndReset();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('保存できません'), expect.anything());
    expect(document.querySelector('[data-counter-strip-tab]')).toBeNull();
  });

  it('新しい客の保存後に旧客の輪詢・収下が遅れて届いても署名を結ばない', async () => {
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', collectedAt: '2026-09-27T10:01:00', slipId: null };
    release.mockRejectedValue(new Error('offline'));
    await mountAndReset();
    act(() => { store().updateTabFields(tabId, { customerName: '次の客Ｂ', customerId: 22, savedSlipId: 222, savedSlipNo: 100222 }); });
    expect(stripCallbacks.read).toBeTypeOf('function');
    expect(stripCallbacks.collected).toBeTypeOf('function');
    await act(async () => {
      stripCallbacks.read!(A_SESSION.current as never);
      stripCallbacks.collected!(A_SESSION.current as never);
      await new Promise(r => setTimeout(r, 100));
    });
    expect(attach).not.toHaveBeenCalled();
    expect(store().getTab(tabId)?.customerName).toBe('次の客Ｂ');
    expect(document.querySelector('[data-counter-strip-tab]')).toBeNull();
  });

  it('法人の連絡先と担当者の保存応答が新規後に届いても新しい客へ流れない', async () => {
    let resolveFill!: (value: unknown) => void;
    let resolveContact!: (value: unknown) => void;
    fillDeclared.mockImplementationOnce(() => new Promise(r => { resolveFill = r; }));
    updateContact.mockImplementationOnce(() => new Promise(r => { resolveContact = r; }));
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', collectedAt: '2026-09-27T10:01:00', slipId: null,
      submittedJson: JSON.stringify({ declared: { party: 'CORPORATE', company: { name: '架空会社Ａ', address: '旧会社の連絡先' }, contact: { id: 71, name: '架空担当Ａ' } } }) };
    store().updateTabFields(tabId, { customerId: 7, customerName: '架空会社Ａ', isDirty: true });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(stripCallbacks.collected).toBeTypeOf('function'));
    await act(async () => { stripCallbacks.collected!(A_SESSION.current as never); });
    await waitFor(() => expect(updateContact).toHaveBeenCalledWith(7, 71, expect.anything()));
    expect(createContact).not.toHaveBeenCalled();
    await waitFor(() => expect(fillDeclared).toHaveBeenCalled());
    act(() => {
      store().resetTabToNew(tabId, '担当');
      store().updateTabFields(tabId, { customerId: 22, customerName: '次の客Ｂ', customerAddress: '次の住所', savedSlipId: 222, savedSlipNo: 100222 });
    });
    await act(async () => {});
    const nextAddress = store().getTab(tabId)?.customerAddress;
    await act(async () => {
      resolveFill({ data: { filled: ['address'], kept: [], customer: {} } });
      resolveContact({ data: { id: 71, name: '架空担当Ａ' } });
    });
    expect(store().getTab(tabId)?.customerAddress).toBe(nextAddress);
    expect(store().getTab(tabId)?.customerAddress).not.toBe('旧会社の連絡先');
    // 新受付は、旧 callback の id 差し替えではなく実際の「渡す」操作で作る。
    getCustomer.mockResolvedValue({ data: { id: 22, name: '次の客Ｂ', customerKind: 'INDIVIDUAL' } });
    useCounterDeviceStore.setState({ dispatch: { deviceId: 'test-ipad', testMode: true }, state: { readiness: 'READY' }, confirmed: ['test-ipad', 'other-test-device', 'another-ipad', 'other-ipad'] /* 初回確認は済み（大王 2026-10-19 v2 ③） */ });
    act(() => store().updateTabFields(tabId, { plateNo: '1234' }));
    A_SESSION.current = { ...A_SESSION.current, id: 'sess-B', pcTabKey: tabId, customerId: 22, submittedJson: undefined };
    await act(async () => { fireEvent.click(screen.getByTestId('counter-handoff')); });
    await waitFor(() => expect(document.querySelector('[data-counter-strip-tab]')).not.toBeNull());
    await act(async () => { stripCallbacks.collected!(A_SESSION.current as never); });
    await waitFor(() => expect(attach).toHaveBeenCalledWith('sess-B', 222, null));
    expect(attach).not.toHaveBeenCalledWith('sess-B', 222, 71);
  });

});
