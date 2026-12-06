// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
import { jaJP as jaJP } from '../i18n/locales/ja-JP';

const store = () => useSlipTabStore.getState();
let tabId: string;
function patchTab(patch: Partial<SlipTabState>) {
  useSlipTabStore.setState({ tabs: store().tabs.map(tab => tab.id === tabId ? { ...tab, ...patch } : tab) });
}
const trigger = () => document.querySelector<HTMLButtonElement>('button.entry-plate-detail-trigger')!;
const confirmButton = () => [...document.querySelectorAll<HTMLButtonElement>('button.plate-quick-entry__confirm')].find(b => b.textContent === '完了')!;
const ja = (key: string) => (jaJP as Record<string, string>)[key];
const A = { id: 77, name: '架空 太郎', plateNo: '1234', plateRegion: '相模', plateClass: '480', plateKana: 'た', paymentDefaultConfirmed: true };
const B = { id: 88, name: '架空 商店', plateNo: '5678', plateRegion: '湘南', plateClass: '100', plateKana: 'あ', paymentDefaultConfirmed: true };
const live = () => store().getTab(tabId)!;
const plateInput = () => document.querySelector<HTMLInputElement>('input[data-tour="plate-no"]')!;
const notice = () => screen.queryByTestId('manual-plate-notice');
const typePlate = (value: string) => fireEvent.change(plateInput(), { target: { value } });
const pick = async (c: unknown, intent: unknown = { chosenCar: true }) => {
  await act(async () => { dropdown.onSelect!(c, intent); await vi.advanceTimersByTimeAsync(50); });
};
function renderWithA(extra: Partial<SlipTabState> = {}) {
  patchTab({ customerId: A.id, customerName: A.name, plateNo: A.plateNo, slipType: 'PURCHASE', paymentMethod: 'MONTHLY', paymentMethodPicked: true,
    pendingPlateRegion: A.plateRegion, pendingPlateClass: A.plateClass, pendingPlateKana: A.plateKana, region: A.plateRegion,
    items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', netWeight: '100', unitPrice: '30', amount: '3000' }], ...extra });
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().addTab();
  tabId = store().activeTabId;
  customerApi.updatePlateDetails.mockClear();
  customerApi.getById.mockResolvedValue({ data: A });
  vi.mocked(toast.info).mockClear(); vi.mocked(toast.success).mockClear(); vi.mocked(toast.error).mockClear();
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('候補の行の「＋ 車を追加」で選んだとき（大王 2026-11-06 草稿 v2）', () => {
  const NEW = { ...A, plateNo: '444', plateRegion: '', plateClass: '', plateKana: '' };
  const intent = { chosenCar: true, historyCar: true, newCarFrom: { plateNo: '1234', plateRegion: '相模', plateClass: '480', plateKana: 'た' } };
  async function chooseNewCar() {
    patchTab({ slipType: 'PURCHASE', items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', netWeight: '100', unitPrice: '30', amount: '3000' }] });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await pick(NEW, intent);
  }
  it('🔴 客・本単の車号が入り、橙の一行は 元→新。档案へ何も書かない', async () => {
    await chooseNewCar();
    expect(live()).toMatchObject({ customerId: A.id, customerName: A.name, plateNo: '444', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
    expect(notice()?.textContent).toContain('1234→444');
    expect(customerApi.update).not.toHaveBeenCalled();
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
  });
  it('🔴 もとの番号へ打ち戻すと元の車の詳細が戻り、一行は消える', async () => {
    await chooseNewCar();
    typePlate('1234');
    expect(live()).toMatchObject({ customerId: A.id, plateNo: '1234', pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た' });
    expect(notice()).toBeNull();
  });
  it('🔴 「この客の下で直した」の印が付く（別の客へ替えても月結を持ち込まない・裁定 219 の材料）', async () => {
    await chooseNewCar();
    expect(live().plateEditedUnderCustomerId).toBe(A.id);
  });
  it('普通に車を押したときは一行を出さない（印が付かない）', async () => {
    patchTab({ slipType: 'PURCHASE' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await pick({ ...A, plateNo: '444', plateRegion: '', plateClass: '', plateKana: '' }, { chosenCar: true, historyCar: true });
    expect(live()).toMatchObject({ customerId: A.id, plateNo: '444' });
    expect(live().manualPlateEdit).toBeUndefined();
    expect(notice()).toBeNull();
  });
});

describe('車号を手で直しても客は残る（大王 2026-11-06 問答卡 A「客户留着，只改本单」）', () => {
  it('🔴 老客: 客も月結も残り、車牌詳細は空・橙の一行が出る。档案へ何も書かない', async () => {
    renderWithA();
    expect(notice()).toBeNull();
    typePlate('5678');
    expect(live()).toMatchObject({ customerId: A.id, customerName: A.name, plateNo: '5678', paymentMethod: 'MONTHLY',
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
    expect(notice()?.textContent).toContain('1234→5678');
    expect(notice()?.getAttribute('data-no-jump')).toBe('replace');
    expect(toast.info).not.toHaveBeenCalled();
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
  });

  it('🔴 橙の一行は見出しの中身と入れ替わるだけ（予約枠・裁定 111）', () => {
    renderWithA();
    const label = document.querySelector('.entry-form__plate-detail > label')!;
    expect(label.textContent).toContain('車牌詳細');
    typePlate('5678');
    expect(notice()!.parentElement).toBe(label);
    expect(label.children.length).toBe(1);
  });

  it('🔴 もとの番号へ戻すと詳細が戻り、一行も「未保存」も出ない', () => {
    renderWithA();
    typePlate('5678');
    typePlate('1234');
    expect(live()).toMatchObject({ customerId: A.id, plateNo: '1234', pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た' });
    expect(live().manualPlateEdit).toBeUndefined();
    expect(notice()).toBeNull();
    expect(screen.queryByText(ja('plateQuick.pending'))).toBeNull();
  });

  it('✕ は車号だけ消し、客も詳細も残る。続けて打つと一行が出る（裁定 133）', () => {
    renderWithA();
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-testid="slip-plate-no-clear"]')!);
    expect(live()).toMatchObject({ customerId: A.id, plateNo: '', pendingPlateRegion: '相模', pendingPlateKana: 'た' });
    expect(notice()).toBeNull();
    typePlate('5678');
    expect(notice()?.textContent).toContain('1234→5678');
    expect(live()).toMatchObject({ customerId: A.id, pendingPlateRegion: '', pendingPlateKana: '' });
  });

  it('🔴 候補で別の客へ移ると、前の客の月結を持ち込まず現金へ戻して一言出す。印も消える（裁定 17・213②）', async () => {
    renderWithA();
    typePlate('5678');
    customerApi.getById.mockResolvedValue({ data: B });
    await pick(B);
    expect(live()).toMatchObject({ customerId: B.id, customerName: B.name, paymentMethod: 'CASH' });
    expect(live().manualPlateEdit).toBeUndefined();
    expect(live().plateEditedUnderCustomerId).toBeUndefined();
    expect(notice()).toBeNull();
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(ja('slip.plate.switchPaymentReset'));
  });

  it('現金のまま別の客へ移るなら一言も出さない', async () => {
    renderWithA({ paymentMethod: 'CASH', paymentMethodPicked: false });
    typePlate('5678');
    await pick(B);
    expect(live()).toMatchObject({ customerId: B.id, paymentMethod: 'CASH' });
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('同じ客を押し直しても月結は変えない', async () => {
    renderWithA();
    typePlate('5678');
    await pick(A);
    expect(live()).toMatchObject({ customerId: A.id, paymentMethod: 'MONTHLY' });
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('車号に触らず客を選び直す経路は従来どおり（操作員が押した支払方法を守る）', async () => {
    renderWithA();
    await pick(B);
    expect(live()).toMatchObject({ customerId: B.id, paymentMethod: 'MONTHLY' });
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('🔴 直した車で車牌詳細の「完了」を押しても档案へ書かない（この伝票だけ）', async () => {
    renderWithA({ paymentMethod: 'CASH', paymentMethodPicked: false });
    typePlate('5678');
    await act(async () => { trigger().click(); await vi.advanceTimersByTimeAsync(50); });
    act(() => patchTab({ pendingPlateRegion: '横浜', pendingPlateClass: '330', pendingPlateKana: 'い' }));
    await act(async () => { confirmButton().click(); await vi.advanceTimersByTimeAsync(50); });
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
    expect(live()).toMatchObject({ customerId: A.id, plateNo: '5678', pendingPlateRegion: '横浜' });
  });

  it('🔴 档案に車号が無い老客へ初めて打つ: 一行は出さず、先に入れた詳細も消さない', () => {
    customerApi.getById.mockResolvedValue({ data: { ...A, plateNo: '' } });
    renderWithA({ plateNo: '', paymentMethod: 'CASH', paymentMethodPicked: false });
    typePlate('5678');
    expect(notice()).toBeNull();
    expect(live()).toMatchObject({ customerId: A.id, plateNo: '5678', pendingPlateRegion: '相模', pendingPlateKana: 'た' });
    expect(live().manualPlateEdit).toMatchObject({ customerId: A.id, plateNo: '' });   // 空から打った印（手直しではない）
  });

  it('🔴 档案に車号が無い老客へ 1 字ずつ打つ: 2 字目以降も詳細は消えず、一行も出ない', () => {
    renderWithA({ plateNo: '' });
    for (const typed of ['5', '56', '567', '5678']) {
      typePlate(typed);
      expect(live().plateNo).toBe(typed);
      expect(live().pendingPlateRegion).toBe('相模');
      expect(live().pendingPlateKana).toBe('た');
      expect(notice()).toBeNull();
    }
    expect(live().customerId).toBe(77);
  });

  it('🔴 客を選んでいない（名前だけ・新規）: 今までと同じ。客は生まれず、一行も出ない', () => {
    renderWithA({ customerId: undefined, customerName: '名前だけ', plateNo: '', paymentMethod: 'CASH', paymentMethodPicked: false,
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', region: '' });
    typePlate('5678');
    expect(live()).toMatchObject({ customerName: '名前だけ', plateNo: '5678' });
    expect(live().customerId).toBeUndefined();
    expect(live().plateEditedUnderCustomerId).toBeUndefined();
    expect(notice()).toBeNull();
  });

  it('手機は見出し行が隠れるので、出た瞬間に一度だけ toast で知らせる', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    renderWithA({ paymentMethod: 'CASH', paymentMethodPicked: false });
    typePlate('5678');
    typePlate('56789'.slice(0, 3));
    const shown = vi.mocked(toast.info).mock.calls.filter(c => String(c[0]).includes('1234→'));
    expect(shown).toHaveLength(1);
    expect(String(shown[0][0])).toContain('1234→5678');
  });

  it('PC は toast を出さない（予約枠の一行だけ）', () => {
    renderWithA({ paymentMethod: 'CASH', paymentMethodPicked: false });
    typePlate('5678');
    expect(toast.info).not.toHaveBeenCalled();
  });
});
