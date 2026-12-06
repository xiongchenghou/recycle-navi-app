// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
const getById = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', async orig => {
  const real = await orig<typeof import('../api/customers')>();
  return { ...real, customerApi: { ...real.customerApi, getById } };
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
vi.mock('./RemarkDropdown', () => ({ default: ({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) =>
  <input data-testid="remarks" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} /> }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
import SlipForm from './SlipForm';

/**
 * 外場へ戻したまま閉じるときの二問目は「PC で利用者が手を入れた」ときだけ（大王問答卡「PC 没手改就只问一次」）。
 * 本物の SlipForm を描いて何も押さない —— 入力者の自動補完・顧客カナ・登録番号の書き戻しで印が付かないこと（A #1117 RETURN の探針 S2/S3）。
 */
const store = () => useSlipTabStore.getState();
let seq = 0;
let tabId: string;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null, operatorName: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  getById.mockReset();
  store().closeAllTabs();
  seq++;
  tabId = store().openFieldWorkTab({ workId: `w${seq}`, shiftId: 's1', plate: { number: '8', region: null, class: null, kana: null } }).tabId;
  store().setActiveTab(tabId);
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** 外場から届いた形の中身（PC の action を通さず置く） */
function fieldContent(patch: Record<string, unknown> = {}) {
  act(() => {
    useSlipTabStore.setState(s => ({ tabs: s.tabs.map(t => (t.id !== tabId ? t : {
      ...t,
      items: t.items.map((it, i) => (i === 0 ? { ...it, productName: '鉄くず', grossWeight: '100', unitPrice: '30', amount: '3000' } : it)),
      fieldWork: { ...t.fieldWork!, returnedAt: 1000 },
      ...patch,
    })) }));
  });
}
const mark = () => store().getTab(tabId)?.fieldWork?.pcEditedAt;
async function settle() { for (let i = 0; i < 5; i++) await act(async () => { vi.advanceTimersByTime(50); await Promise.resolve(); }); }

describe('本物の SlipForm を描いて何も押さない（自動の書き戻しは手直しに数えない）', () => {
  it('描くだけ', async () => {
    fieldContent();
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await settle();
    expect(mark()).toBeUndefined();
  });

  it('🔴 S2: ログイン者と入力者が違う —— 入力者の自動補完で印を付けない', async () => {
    useAuthStore.setState({ operatorName: '佐藤' });
    fieldContent({ operatorName: '鈴木' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await settle();
    expect(store().getTab(tabId)?.operatorName).toBe('佐藤');   // 自動補完そのものは走った
    expect(mark()).toBeUndefined();
  });

  it('🔴 S3: 顧客に結び付きカナ・登録番号が未取得 —— 書き戻しで印を付けない', async () => {
    getById.mockResolvedValue({ data: { id: 5, nameKana: 'ヤマダ', invoiceRegistration: 'T1234567890123', address: '東京都' } });
    fieldContent({ customerId: 5, customerName: '山田', customerNameKana: undefined, customerInvoiceRegistration: undefined });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await settle();
    expect(store().getTab(tabId)?.customerNameKana).toBe('ヤマダ');
    expect(store().getTab(tabId)?.customerInvoiceRegistration).toBe('T1234567890123');
    expect(mark()).toBeUndefined();
  });

  it('陽性対照: 明細の欄を手で打てば印が付く', async () => {
    fieldContent({ fieldWork: { workId: `w${seq}`, shiftId: 's1', returnedAt: null } });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await settle();
    const cell = container.querySelector<HTMLInputElement>('input[data-row="0"][data-entry-field="grossWeight"]')!;
    fireEvent.change(cell, { target: { value: '120' } });
    await settle();
    expect(mark()).toEqual(expect.any(Number));
  });

  it('🔴 外場へ戻した後に PC で備考を打てば印が付く（閉じるときに二問目が出る側）', async () => {
    fieldContent();
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await settle();
    expect(store().getTab(tabId)?.fieldWork?.returnedAt).toBe(1000);
    expect(mark()).toBeUndefined();
    const remarks = container.querySelector<HTMLInputElement>('.entry-form__remarks [data-testid="remarks"]')!;
    expect(remarks.disabled).toBe(false);
    fireEvent.change(remarks, { target: { value: '外場へ戻した後の手直し' } });
    await settle();
    expect(store().getTab(tabId)?.remarks).toBe('外場へ戻した後の手直し');
    expect(mark()).toEqual(expect.any(Number));
  });
});
