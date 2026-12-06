import { forgetClosedCounterTab } from '../utils/counterTabClose';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
vi.setConfig({ testTimeout: 20000 });

/*
 * 🔴 P0 A（大王 2026-10-10 08:19「客人先签字，打印前在电脑上认人」・草稿 D ② 大王批准）: 待認の受付では顧客欄の下に三択の卡片を出す。
 * 取消の受付には出さない（受付が無かった扱い・A 審 P1-②）。「この方です」で決めたら受付を読み直し、タブをその客へ結ぶ。
 * （以下は雛形 SlipForm.pcCompanyAssign の注記: 2026-10-10 P0（法人の死路）: 客が OCR で「法人」を選んで会社を待っている受付では、PC が顧客欄で選んだ会社を
 * その受付へ指定する（POST …/pc-company）。指定しないと OCR は会社が来るまで進めない（以前の死路）。
 * 会社待ちでない受付には指定しない（別タブの受付はこの開単頁へ復元されないので、ここでは試さない）。
 */
const SESSION = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const assign = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const getSession = vi.hoisted(() => vi.fn());
const identity = vi.hoisted(() => ({ get: vi.fn(), decide: vi.fn() }));
const customerById = vi.hoisted(() => vi.fn());
const slipCreate = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    getCounterTransactionProfile: vi.fn().mockRejectedValue({ response: { status: 404 } }),
    listCounterSessionsByTab: vi.fn(async () => [SESSION.current]),
    getCounterSession: getSession,
    assignCounterPcCompany: assign,
    getCounterIdentity: identity.get,
    decideCounterIdentity: identity.decide,
    releaseCounterSessionFromTab: vi.fn().mockResolvedValue(undefined),
    attachCounterSlip: vi.fn().mockResolvedValue({ attempted: false }),
    requestCounterSession: vi.fn().mockResolvedValue('sess-B'),
    getCounterSignature: vi.fn().mockResolvedValue(null),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('../api/customers', () => ({ customerApi: { create: vi.fn(), fillDeclaredFields: vi.fn().mockResolvedValue({ data: { filled: [], kept: [], customer: {} } }),
  createContact: vi.fn(), updateContact: vi.fn(), listContacts: vi.fn().mockResolvedValue({ data: [] }), getById: customerById,
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }), search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../api/idDocuments', async (orig) => {
  const real = await orig<typeof import('../api/idDocuments')>();
  return { ...real, idDocumentApi: { ...real.idDocumentApi, getStatus: vi.fn().mockResolvedValue({ data: { customerKind: 'CORPORATE' } }) } };
});
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onSelect }: { onSelect: (c: unknown) => void }) =>
  <button onClick={() => onSelect({ id: 22, name: '合成運送（株）', customerKind: 'CORPORATE', plateNo: '1234' })}>pick-company</button> }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const PENDING = JSON.stringify({ outcome: 'PENDING_PC_IDENTITY', reason: '', candidates: [31] });
function liveSession(over: Record<string, unknown> = {}) {
  return { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55, signedAt: '2026-10-10T09:00:00', collectedAt: '2026-10-10T09:01:00',
    slipId: null, customerId: null, identityResolution: PENDING, pcTabKey: tabId, ...over };
}
beforeEach(() => {
  useSlipTabStore.getState().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: vi.fn((key: string) => storage.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { storage.set(key, value); }), removeItem: vi.fn(), clear: vi.fn() });
  useCounterDeviceStore.setState({ dispatch: null, state: null });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabField(tabId, 'plateNo', '1234'); // 実運用では車号を入れてから OCR へ渡す（受付と同じ車号）
  assign.mockReset().mockResolvedValue(undefined);
  identity.get.mockReset().mockResolvedValue({ sessionId: 'sess-A', version: 'v1', status: 'COMPLETED', reason: '', intakeId: 55,
    person: { name: '合成 太郎' }, candidates: [{ customerId: 31, name: '合成 太郎', plateNo: '1234', lastVisit: '2026-10-02', hasStoredFront: false, conflict: false }] });
  identity.decide.mockReset().mockResolvedValue({ customerId: 31, created: false, documentId: 7 });
  customerById.mockReset().mockResolvedValue({ data: { id: 31, name: '合成 太郎', customerKind: 'INDIVIDUAL', plateNo: '1234' } });
  slipCreate.mockReset().mockImplementation(() => new Promise(() => {}));
  SESSION.current = liveSession();
  getSession.mockReset().mockImplementation(async () => SESSION.current);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/* 卡片と候補は「受付を読む → 開単頁を描き直す → 卡片が候補を取る → また描き直す」の後に出る。開単頁は重く、
   負荷の高い機ではこれだけで 1 秒を超える（2026-10-18 実測: 受付は約 0.2 秒で読めて正しく採られ、候補の釦は約 1.3 秒後）。
   findBy の既定 1000ms では偶発的に赤くなる —— 卡片・候補を待つ所は全部 8000ms を明示する */
async function renderAndWaitForReceipt() {
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  await waitFor(() => expect(getSession).toHaveBeenCalled(), { timeout: 8000 });
}

describe('🔴 待認の受付: 顧客欄の下の三択（P0 A）', () => {
  it('待認ならこのタブに卡片を出す（支払いの前の一言・三つの出口）', async () => {
    await renderAndWaitForReceipt();
    expect(await screen.findByTestId('counter-identity-card', {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.getByText('認人してからお支払いください')).toBeTruthy();
    expect(screen.getByRole('button', { name: '新しいお客様として登録' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ほかのお客様を検索して選ぶ' })).toBeTruthy();
    // 卡は描かれた時点で釦まで出る。候補を取る getCounterIdentity は卡の effect の中なので、DOM より遅れて来る
    // （CI の忙しい時に「卡は在るのに 0 回」で時々赤かった・2026-11）。呼ばれるまで待つ
    await waitFor(() => expect(identity.get).toHaveBeenCalledWith('sess-A', tabId), { timeout: 8000 });
  });

  it('🔴 PC では顧客欄の下へ浮かせ（流れへ戻さない・裁定 111）、卡は押せる（浮き層の pointer-events-none を卡の包みが打ち消す・A 審 #1291 ②）', async () => {
    await renderAndWaitForReceipt();
    const card = await screen.findByTestId('counter-identity-card', {}, { timeout: 8000 });
    const float = screen.getByTestId('counter-pc-float-cards');
    expect(float.contains(card)).toBe(true);
    expect(float.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute', 'top-full', 'pointer-events-none']));
    // jsdom は CSS を当てないので、class の継承を手で辿る：自分から上へ、最初に当たった pointer-events-* が効く
    const effective = (el: Element | null): string | null => {
      for (let n = el; n; n = n.parentElement) {
        const hit = [...n.classList].find(c => c === 'pointer-events-auto' || c === 'pointer-events-none');
        if (hit) return hit;
      }
      return null;
    };
    expect(effective(card)).toBe('pointer-events-auto');
    expect(effective(screen.getByRole('button', { name: '新しいお客様として登録' }))).toBe('pointer-events-auto');
  });

  it('取消の受付には出さない（受付が無かった扱い）', async () => {
    SESSION.current = liveSession({ status: 'CANCELLED' });
    await renderAndWaitForReceipt();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(screen.queryByTestId('counter-identity-card')).toBeNull();
    expect(identity.get).not.toHaveBeenCalled();
  });

  it('「この方です」で決めると受付を読み直し、タブをその客へ結ぶ', async () => {
    await renderAndWaitForReceipt();
    const pick = await screen.findByRole('button', { name: /この方です/ }, { timeout: 8000 });
    SESSION.current = liveSession({ customerId: 31, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 31, decidedAfterSignature: true,
      documentResolution: { state: 'EXISTING', customerId: 31, basis: 'PC_SAME_AFTER_SIGNATURE' } }) });
    fireEvent.click(pick);
    await waitFor(() => expect(identity.decide).toHaveBeenCalledWith('sess-A', { pcTabKey: tabId, version: 'v1', choice: 'SAME', customerId: 31 }));
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(31), { timeout: 8000 });
  });
});

describe('🔴 印刷の門（P0 A「没认的单不让打印」）', () => {
  const decidedSession = () => liveSession({ customerId: 31, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 31, decidedAfterSignature: true,
    documentResolution: { state: 'EXISTING', customerId: 31, basis: 'PC_SAME_AFTER_SIGNATURE' } }) });
  beforeEach(() => { store().updateTabItem(tabId, 0, { productName: '鉄', grossWeight: '100', unitPrice: '30' }); });

  it('待認のまま保存・印刷を押すと三択の対話框が出て、保存へ進まない。「この方です」で決めるとその客で保存へ進む', async () => {
    await renderAndWaitForReceipt();
    await screen.findByTestId('counter-identity-card', {}, { timeout: 8000 });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', {}, { timeout: 8000 });
    expect(dialog.textContent).toContain('印刷の前に、どなたの伝票か決めてください');
    expect(slipCreate).not.toHaveBeenCalled();
    SESSION.current = decidedSession();
    // 候補は CounterIdentityChoice が非同期に取ってから出る（CI の遅い機で getByRole が先に走って落ちた）
    fireEvent.click(await within(dialog).findByRole('button', { name: /この方です/ }, { timeout: 8000 }));
    await waitFor(() => expect(slipCreate).toHaveBeenCalled(), { timeout: 8000 });
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ customerId: 31 });
  });

  it('🔴 対話框の「署名なしで強制印刷」も車番・顧客名が空なら灰色で押せない。名前を入れると押せる（大王 10-14「必须有内容才能强制打印」・A 審 #849 P3）', async () => {
    await renderAndWaitForReceipt();
    await screen.findByTestId('counter-identity-card', {}, { timeout: 8000 });
    act(() => { store().updateTabFields(tabId, { customerName: '' }); });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', {}, { timeout: 8000 });
    const force = within(dialog).getByTestId('force-print-dialog') as HTMLButtonElement;
    expect(force.disabled).toBe(true);
    expect(force.className).toContain('border-[#c7ccd1]');
    fireEvent.click(force);
    expect(screen.queryByTestId('force-print-confirm')).toBeNull();
    act(() => { store().updateTabFields(tabId, { customerName: '合成 飛込' }); });
    await waitFor(() => expect((within(screen.getByRole('dialog')).getByTestId('force-print-dialog') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(screen.getByRole('dialog')).getByTestId('force-print-dialog'));
    expect(screen.getByTestId('force-print-confirm')).toBeTruthy();
  });

  it('対話框を取り消すと保存も印刷もしない（草稿にも落とさない）', async () => {
    await renderAndWaitForReceipt();
    await screen.findByTestId('counter-identity-card', {}, { timeout: 8000 });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', {}, { timeout: 8000 });
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル（印刷しない）' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(slipCreate).not.toHaveBeenCalled();
    expect(identity.decide).not.toHaveBeenCalled();
    expect(store().getTab(tabId)?.slipStatus).not.toBe('DRAFT');
  });
});
