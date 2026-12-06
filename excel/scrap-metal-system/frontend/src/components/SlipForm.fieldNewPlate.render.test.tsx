// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { emptySlipFormItem, type SlipTabState } from '../types';

// 「外場新建」橙標を本物の SlipForm で描く（大王 11-08 卡答・D 稿 QRctRcYn・大王 11-12「照这版做」）
vi.mock('../api/slips', () => ({ slipApi: { update: vi.fn(), create: vi.fn(), executeActions: vi.fn(), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
const customerApi = vi.hoisted(() => ({
  getById: vi.fn().mockResolvedValue({ data: null }), search: vi.fn().mockResolvedValue({ data: [] }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }), create: vi.fn(), update: vi.fn(),
  updatePlateDetails: vi.fn(), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }),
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
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const PLATE = { number: '2468', region: '尾張小牧', class: '100', kana: 'あ' };
function renderTab(extra: Partial<SlipTabState> = {}, isNew = true) {
  useSlipTabStore.setState({ tabs: store().tabs.map((t) => t.id !== tabId ? t : {
    ...t, slipType: 'PURCHASE', plateNo: PLATE.number,
    pendingPlateRegion: PLATE.region, pendingPlateClass: PLATE.class, pendingPlateKana: PLATE.kana,
    items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', netWeight: '100', unitPrice: '30', amount: '3000' }],
    fieldWork: { workId: 'W1', shiftId: 'S1', callNumber: 3, newPlate: { ...PLATE, isNew } },
    ...extra,
  }) });
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}
const chip = () => screen.queryByTestId('plate-field-new');
const header = () => document.querySelector('.entry-form__plate-detail > label')!;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().addTab();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('「外場新建」橙標', () => {
  it('🔴 外場が新しく入れた車牌: 「車牌詳細」の見出しの行に橙標・説明は title・釦の中には PC 用を置かない', () => {
    renderTab();
    expect(chip()).not.toBeNull();
    expect(chip()!.textContent).toBe('外場新建');
    expect(chip()!.getAttribute('title')).toBe('外場で新しく入った車牌（システムに無かった）');
    expect(chip()!.parentElement).toBe(header());   // 見出しの行（26px の固定枠）の中
    expect(document.querySelector('button.entry-plate-detail-trigger [data-testid="plate-field-new"]')).toBeNull();
    // 手機は見出しの行を出さないので釦の中に md:hidden で持つ
    const mobile = document.querySelector('button.entry-plate-detail-trigger [data-testid="plate-field-new-mobile"]');
    expect(mobile?.className).toContain('md:hidden');
    // 🔴 md:hidden は橙標そのものに付けない（橙標の class の display に負けて PC で地名を潰した・1920px 実測）
    expect(mobile?.querySelector('.field-new-plate-chip')?.className).not.toContain('md:hidden');
    expect(mobile?.className).not.toContain('field-new-plate-chip');
    expect(screen.queryByTestId('plate-from-master')).toBeNull();   // 「台帳」と同じ席・両方は出ない
    expect(screen.getByTestId('plate-region').textContent).toBe('尾張小牧');   // 一番長い地名でも車牌は出る
  });

  it('系統に在った車牌（老車）・読んでいない来場は出さない', () => {
    renderTab({}, false);
    expect(chip()).toBeNull();
    cleanup();
    renderTab({ fieldWork: { workId: 'W1', shiftId: 'S1' } });
    expect(chip()).toBeNull();
  });

  it('🔴 操作員が ✕ で車牌詳細を消すと橙標も消える（車牌の格は何も押し下げない）', async () => {
    renderTab();
    expect(chip()).not.toBeNull();
    await act(async () => { fireEvent.click(screen.getByTestId('slip-plate-detail-clear')); await vi.advanceTimersByTimeAsync(10); });
    expect(store().getTab(tabId)!.pendingPlateRegion ?? '').toBe('');
    expect(chip()).toBeNull();
  });

  it('🔴 操作員が車牌詳細を直した（読んだ車牌と違う）なら出さない', () => {
    renderTab({ pendingPlateKana: 'い' });
    expect(chip()).toBeNull();
  });

  it('🔴 手で車号を変えたときは見出しの行が手改の橙字に替わり、橙標は出さない', () => {
    renderTab({ customerId: 77, customerName: '架空 太郎', manualPlateEdit: { customerId: 77, plateNo: '1357', region: '', plateClass: '', kana: '' } });
    expect(screen.queryByTestId('manual-plate-notice')).not.toBeNull();   // 前提: 手改の橙字が出ている
    expect(chip()).toBeNull();
    // 🔴 手機幅の釦の中の札も出さない（見出しの行が替わる PC と違い、釦は手改でも残る）
    expect(document.querySelector('button.entry-plate-detail-trigger')).not.toBeNull();
    expect(screen.queryByTestId('plate-field-new-mobile')).toBeNull();
  });
});
