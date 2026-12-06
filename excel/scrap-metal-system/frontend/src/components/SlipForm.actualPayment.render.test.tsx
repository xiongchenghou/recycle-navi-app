// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { SlipTabState } from '../types';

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
// 続き伝票の束を作るには 8 行以上と後端の切り方が要るので、束の金額だけ差し替える（他は本物のまま）
const cont = vi.hoisted(() => ({ segmentAmounts: null as number[] | null }));
vi.mock('../hooks/useContinuationLayout', async importOriginal => {
  const m = await importOriginal<typeof import('../hooks/useContinuationLayout')>();
  return { ...m, useContinuationLayout: (tab: Parameters<typeof m.useContinuationLayout>[0]) => {
    const r = m.useContinuationLayout(tab);
    return cont.segmentAmounts ? { ...r, segmentAmounts: cont.segmentAmounts } : r;
  } };
});
import SlipForm from './SlipForm';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;
function patchTab(patch: Partial<SlipTabState>) {
  useSlipTabStore.setState({ tabs: store().tabs.map(tab => tab.id === tabId ? { ...tab, ...patch } : tab) });
}

beforeEach(() => {
  vi.useFakeTimers();
  cont.segmentAmounts = null;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  patchTab({ customerName: '見本 太郎', plateNo: '2422', slipType: 'PURCHASE', slipStatus: 'SAVED',
    isDirty: false, totalAmount: 152000, taxAmount: 13818, offSlipCharges: undefined });
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/**
 * 開単の合計欄（裁定 182〔仮番〕・大王 11-02「C＋F」・D 草稿 6DCRKUGnRMC2ojXcZaYSmT 方案 C）。
 * 🔴 買取の底部で大きな数は「お渡しする現金」の 1 つだけ（152 の大きさを PC 開単だけ覆す）。
 * 伝票合計は破線の小格「お客様へ告げる額」。2 つの格は常に在り、中身だけ替わる（111）。
 */
describe('開単の合計欄 —— お渡しする現金が唯一の大きな数', () => {
  const bar = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-tour="total-amount"]')!;
  const gomi = (quantity: number) => [{ chargeTypeId: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity, unitPrice: 150, defaultPrice: 150 }];
  const parts = (b: HTMLElement) => ({
    say: within(b).getByTestId('slip-total-big').textContent,
    detail: within(b).getByTestId('slip-pay-breakdown').textContent,
    kind: within(b).getByTestId('slip-handover').getAttribute('data-kind'),
    label: within(b).getByTestId('slip-handover').firstElementChild!.textContent,
    give: within(b).getByTestId('slip-handover-amount').textContent,
  });

  it('① 現金・印紙＋ゴミ: 緑の格「お渡しする現金 ¥145,800」・小格は合計 ¥152,000 と差し引きの明細', () => {
    patchTab({ paymentMethod: 'CASH', offSlipCharges: gomi(40) } as Partial<SlipTabState>);
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const b = bar(container);
    expect(parts(b)).toEqual({ say: '¥152,000', detail: '印紙税 −¥200・ゴミ −¥6,000', kind: 'give', label: 'お渡しする現金', give: '¥145,800' });
    expect(b.textContent).toContain('お客様へ告げる額（伝票合計）');
    expect(b.querySelectorAll('[class*="--slip-total-font"]')).toHaveLength(0);
  });

  it('② 現金・差し引きなし: 「お渡しする現金（差し引きなし）¥30,000」・小格の明細は「差し引きなし」', () => {
    patchTab({ paymentMethod: 'CASH', totalAmount: 30000, taxAmount: 2727 });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(parts(bar(container))).toEqual({ say: '¥30,000', detail: '差し引きなし', kind: 'give', label: 'お渡しする現金（差し引きなし）', give: '¥30,000' });
  });

  it('③ 🔴 月結: 破線の格「現金の受け渡しなし（月結）」・印紙代は出さない（167）', () => {
    patchTab({ paymentMethod: 'MONTHLY', customerId: 9 });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const b = bar(container);
    expect(parts(b)).toEqual({ say: '¥152,000', detail: '差し引きなし', kind: 'none', label: 'お渡しする現金', give: '現金の受け渡しなし（月結）' });
    expect(b.textContent).not.toContain('印紙');
  });

  it('④ ゴミが合計を上回る（¥30,000・ゴミ ¥45,000）: 赤の格「お客様から いただく現金 ¥15,000」', () => {
    patchTab({ paymentMethod: 'CASH', totalAmount: 30000, taxAmount: 2727, offSlipCharges: gomi(300) } as Partial<SlipTabState>);
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(parts(bar(container))).toEqual({ say: '¥30,000', detail: 'ゴミ −¥45,000', kind: 'collect', label: 'お客様から いただく現金', give: '¥15,000' });
  });

  it('⑤ 続き伝票の束（¥30,000＋¥15,000）・差し引きなし: 緑は束の ¥45,000 で「束の合計」と添え、小格は本票 ¥30,000 と束の合計（A 審査 #1283 ②）', () => {
    cont.segmentAmounts = [30000, 15000];
    patchTab({ paymentMethod: 'CASH', totalAmount: 30000, taxAmount: 2727 });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(parts(bar(container))).toEqual({ say: '¥30,000', detail: '束の合計 ¥45,000', kind: 'give', label: 'お渡しする現金（束の合計）', give: '¥45,000' });
  });

  it('⑥ 続き伝票の束（¥40,000＋¥40,000）・印紙あり: 緑も「束の合計」・小格の明細は束の合計から始まる', () => {
    cont.segmentAmounts = [40000, 40000];
    patchTab({ paymentMethod: 'CASH', totalAmount: 40000, taxAmount: 3636 });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(parts(bar(container))).toEqual({ say: '¥40,000', detail: '束の合計 ¥80,000：印紙税 −¥200', kind: 'give', label: 'お渡しする現金（束の合計）', give: '¥79,800' });
  });

  it('作廃の買取は交付の格を出さず、今までの大きな伝票合計 1 つへ戻る（A 審査 #1283 ①）', () => {
    patchTab({ paymentMethod: 'CASH', slipStatus: 'VOID' });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const b = bar(container);
    expect(within(b).queryByTestId('slip-handover')).toBeNull();
    expect(b.querySelectorAll('[class*="--slip-total-font"]')).toHaveLength(1);
    expect(b.className).not.toContain('entry-form__amounts--handover');
  });

  it('販売は今までどおり（大きな伝票合計 1 つ・交付の格なし）', () => {
    patchTab({ slipType: 'SALE', paymentMethod: 'TRANSFER' });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const b = bar(container);
    expect(within(b).queryByTestId('slip-handover')).toBeNull();
    expect(b.querySelectorAll('[class*="--slip-total-font"]')).toHaveLength(1);
  });
});
