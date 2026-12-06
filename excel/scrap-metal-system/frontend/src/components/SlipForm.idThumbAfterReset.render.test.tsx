// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
vi.setConfig({ testTimeout: 20000 });

const A_SESSION = vi.hoisted(() => ({ id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
  signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: 77 }));
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    listCounterSessionsByTab: vi.fn().mockResolvedValue([A_SESSION]),
    getCounterSession: vi.fn().mockResolvedValue(A_SESSION),
    getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SIG', meta: { hasPressure: false } }),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,ID${id}` }));
vi.mock('../api/customers', () => ({ customerApi: { getById: vi.fn().mockResolvedValue({ data: null }), searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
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
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs(); tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/**
 * 🔴 A の査読 #416（Q-20260927-14）: 「新規」は同じタブ id を使い回し、SlipForm は key={tab.id} のまま再マウントしない ——
 * 前の客の受付（受け取り済み・伝票に結び付いた）が帯の状態に残る。小図の条件を「署名済み」へ広げたので、
 * それが次の客の顧客名の格に出た（本番で撞けば、次の客の前に前の客の証件が並ぶ）。
 * 受付が別の伝票に結び付いていれば出さない、を画面の層で固定する（純関数の試験では SlipForm の状態の残りを捕まえられない）。
 */
describe('顧客名の格の証明書小図 —— 「新規」の後に前の客の証明書を出さない', () => {
  it.each([
    ['PRINTED', 3], ['PRINTED', 5], ['PRINTED', 7],
    ['LEDGER_CONFIRMED', 3], ['LEDGER_CONFIRMED', 5], ['LEDGER_CONFIRMED', 7],
  ] as const)('%s（初期%s行）の写しは開けるが、顧客・明細・保存はロックしたまま', async (slipStatus, defaultRows) => {
    store().setDefaultItemRows(defaultRows);
    store().updateTabFields(tabId, { customerId: 1, customerName: '合成の客Ａ', plateNo: '1234', savedSlipId: 77, savedSlipNo: 77, slipStatus, isDirty: false });
    const { container } = render(<><style>{'.pointer-events-none { pointer-events: none; } .pointer-events-auto { pointer-events: auto; }'}</style><SlipForm tabId={tabId} products={[]} operators={[]} isActive /></>);
    const thumb = await screen.findByTestId('customer-id-thumb');
    const customerCard = container.querySelector('.entry-form__customer')!;
    expect(getComputedStyle(customerCard).pointerEvents).toBe('none');
    expect(getComputedStyle(thumb).pointerEvents).toBe('auto');
    expect(thumb).not.toHaveProperty('disabled', true);
    const customerName = screen.getByDisplayValue('合成の客Ａ');
    expect(customerName).toHaveProperty('disabled', true);
    // 第 10 版 L1: 取引区分・支払方法は客のカードの外（上の交易条）へ出た。守るのは同じ —— 全て disabled で、条ごと押せない
    const strip = container.querySelector('[data-testid="entry-trade-strip"]')!;
    expect(getComputedStyle(strip).pointerEvents).toBe('none');
    const financialChoices = Array.from(strip.querySelectorAll<HTMLButtonElement>('button[data-slip-type], button[data-payment-method]'));
    expect(financialChoices.length).toBeGreaterThan(2);
    expect(financialChoices.every(button => button.disabled)).toBe(true);
    // The continuation button is only offered at seven rows; absence is not an unlocked edit path.
    if (defaultRows === 7) expect(screen.getByTestId('slip-add-item-row')).toHaveProperty('disabled', true);
    else expect(screen.queryByTestId('slip-add-item-row')).toBeNull();
    // 卓上の初期行数は ☰ 菜単（方案 A）。手機の選択は見出しに残り、ロック中は押せない
    for (const count of [3, 5, 7]) expect(screen.getByTestId(`slip-default-rows-mobile-${count}`)).toHaveProperty('disabled', true);
    expect(store().getTab(tabId)?.items).toHaveLength(defaultRows);
    expect(container.querySelector('.entry-form__save')).toBeNull();
    const lockedItems = Array.from(container.querySelectorAll<HTMLInputElement>('input[data-row="0"]'));
    expect(lockedItems.length).toBeGreaterThan(0);
    expect(lockedItems.every(input => input.disabled)).toBe(true);
    fireEvent.click(thumb);
    await waitFor(() => expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe('data:image/png;base64,ID55'));
    expect(getComputedStyle(screen.getByRole('dialog').parentElement!).pointerEvents).toBe('auto');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('customer-id-large')).toBeNull();
    expect(customerName).toHaveProperty('disabled', true);
    expect(store().tabs.find(tab => tab.id === tabId)?.slipStatus).toBe(slipStatus);
  });

  it('🔴 前の客の受付（伝票 77 に結び付いた）: その伝票を開いている間は出す・「新規」の後は出さない', async () => {
    store().updateTabFields(tabId, { customerId: 1, customerName: '前の客Ａ', plateNo: '1234', savedSlipId: 77, savedSlipNo: 77, slipStatus: 'PRINTED', isDirty: false });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    expect(screen.queryByTestId('customer-id-thumb')?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,ID55');

    act(() => { store().resetTabToNew(tabId, '担当'); store().updateTabFields(tabId, { customerName: '次の客Ｂ' }); });
    await act(async () => { await new Promise(r => setTimeout(r, 2500)); });
    expect(screen.queryByTestId('customer-id-thumb')).toBeNull();
  });
});
