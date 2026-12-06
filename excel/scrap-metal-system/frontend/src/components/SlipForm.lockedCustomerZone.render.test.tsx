// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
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
import SlipForm from './SlipForm';
import { customerApi } from '../api/customers';
const store = () => useSlipTabStore.getState();
let tabId: string;
const rows = () => store().getTab(tabId)!.items.length;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

import { emptySlipFormItem } from '../types';

const blanks = (n: number) => Array.from({ length: n }, () => emptySlipFormItem());
function lockedTab(fields: Record<string, unknown> = {}, filled = [0]) {
  const items = blanks(3).map((it, i) => (filled.includes(i) ? { ...it, productName: `鉄${i}`, grossWeight: '100', unitPrice: '30' } : it));
  store().updateTabFields(tabId, {
    items, slipStatus: 'PRINTED' as never, savedSlipId: 1, plateNo: '727', customerName: '上ケ島 ファビオ', customerNameKana: 'ウエガシマ',
    pendingPlateRegion: '湘南', pendingPlateClass: '130', pendingPlateKana: 'も', transactionAddress: '神奈川県平塚市東中原1-17-26', operatorName: 'makoto',
    ...fields,
  } as never);
  return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}

describe('記入済み（閲覧モード）の客区の見た目（D 草稿 v2・見た目だけ）', () => {
  it('三区（車両・客・状態）の部品が出る: 日本の車牌・名牌・住所・丸い印。値は伝票タブのまま', () => {
    const { container, getByTestId } = lockedTab();
    expect(container.querySelector('.entry-form__customer')?.className).toContain('entry-form__customer--locked');
    const plate = getByTestId('locked-plate').textContent ?? '';
    expect(plate).toContain('湘南');
    expect(plate).toContain('130');
    expect(plate).toContain('も');
    expect(plate).toContain('・7-27');
    expect(getByTestId('locked-nameplate').textContent).toContain('上ケ島 ファビオ');
    expect(getByTestId('locked-nameplate').textContent).toContain('ウエガシマ');
    expect(getByTestId('locked-address').textContent).toContain('神奈川県平塚市東中原1-17-26');
    expect(getByTestId('locked-seal').textContent).toContain('印刷済');
    expect(getByTestId('locked-seal').textContent).toContain('makoto');
    expect(['vehicle', 'customer', 'status'].map((k) => !!container.querySelector(`[data-testid="locked-sec-${k}"]`))).toEqual([true, true, true]);
  });

  it('車牌詳細も住所も無い伝票は淡い「未登録」を出す（空の入力欄を見せない）。車号は「・・11」の書き方', () => {
    const { getByTestId } = lockedTab({ plateNo: '11', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', transactionAddress: undefined, customerName: '森 大樹', customerNameKana: '' });
    expect(getByTestId('locked-plate').textContent).toContain('・・11');
    expect(getByTestId('locked-plate').textContent).toMatch(/无记录|記録なし|No region/i);
    expect(getByTestId('locked-address').className).toContain('lc-address--none');
    // 🔴 「未登録」とは言わない: 伝票の控えが空でも顧客マスタには在るかもしれない（言うのは「この伝票に記録なし」だけ）
    expect(getByTestId('locked-address').textContent).not.toMatch(/未登/);
    expect(getByTestId('locked-plate').textContent).not.toMatch(/未登/);
  });

  it('🔴 伝票に住所の控えが無く顧客マスタに在れば、マスタの住所＋「档案住址」を出す（2026-10-13 大王: 証明書を読んだ新規客に「记录なし」と出ていた）', () => {
    const { getByTestId } = lockedTab({ transactionAddress: undefined, customerAddress: '東京都千代田区1-1' });
    expect(getByTestId('locked-address').textContent).not.toMatch(/未登/);
    expect(getByTestId('locked-address').textContent).not.toMatch(/この伝票|这张单据|this slip/);
    expect(getByTestId('locked-address').textContent).toMatch(/^東京都千代田区1-1(（档案住址）|（登録住所）|\(registered address\))$/);
  });

  it('🔴 客は付いているのに画面の主档住所の控えが空のまま残っても、主档を読み直して住所を出す（本番 2026-12-05 No.104681）', async () => {
    const getById = vi.spyOn(customerApi, 'getById').mockResolvedValue({ data: { id: 46858, name: '荻野 博文', address: '神奈川県厚木市岡田2-14-5-203' } } as never);
    const { getByTestId } = lockedTab({ customerId: 46858, customerAddress: null, customerInvoiceRegistration: '', customerNameKana: 'オギノ', transactionAddress: undefined, isDirty: false });
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    expect(getById).toHaveBeenCalledWith(46858);
    expect(getByTestId('locked-address').textContent).toContain('神奈川県厚木市岡田2-14-5-203');
    expect(getByTestId('locked-address').className).not.toContain('lc-address--none');
    expect(store().getTab(tabId)!.isDirty).toBe(false);
  });

  it('🔴 主档の読み直しが返る前に客を替えたら、前の客の住所を書かない（#1925 A 審 nit）', async () => {
    // 46858 を読む呼び出しは他の効果からも来るので、全部同じ 1 つの応答を待たせる
    let resolveOld: (v: unknown) => void = () => {};
    const oldResponse = new Promise((r) => { resolveOld = r; });
    const getById = vi.spyOn(customerApi, 'getById').mockImplementation(((id: number) => (id === 46858
      ? oldResponse
      : new Promise(() => {}))) as never);
    const { getByTestId } = lockedTab({ customerId: 46858, customerAddress: null, customerInvoiceRegistration: '', customerNameKana: 'オギノ', transactionAddress: undefined, isDirty: false });
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    expect(getById).toHaveBeenCalledWith(46858);

    // 応答の前に別の客（同じく主档住所の控えが空）へ替わる
    act(() => { store().updateTabFields(tabId, { customerId: 777, customerName: '別人 太郎', customerAddress: null } as never); });
    await act(async () => {
      resolveOld({ data: { id: 46858, name: '荻野 博文', address: '神奈川県厚木市岡田2-14-5-203' } });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(store().getTab(tabId)!.customerAddress ?? null).toBeNull();
    expect(getByTestId('locked-address').textContent).not.toContain('神奈川県厚木市岡田');
  });

  it('A 版「名片式」: 車牌の横の「车号 727」は出さない（車牌が番号を示す）。車牌詳細の有無は右端の 2 行へ移った', () => {
    const { getByTestId, container } = lockedTab();
    const vehicle = getByTestId('locked-vehicle');
    expect(vehicle.textContent).toBe(getByTestId('locked-plate').textContent);
    expect(vehicle.textContent).not.toMatch(/车号|車号|Plate no/);
    expect(vehicle.textContent).not.toContain('727');
    expect(container.querySelector('.lc-vmeta')).toBeNull();
    expect(getByTestId('locked-meta').textContent).toMatch(/车牌详情.*有记录/);
  });

  it('A 版: 丸い印に状態と取引日。色は大印章と同じ状態色（印刷済＝藍）', () => {
    const { getByTestId } = lockedTab({ transactionDate: '2026-10-11' });
    const mark = getByTestId('locked-seal-mark');
    expect(mark.textContent).toContain('印刷済');
    expect(mark.textContent).toContain('2026.10.11');
    expect(mark.style.getPropertyValue('--lc-seal')).toBe('#4f46e5');
  });

  it('A 版: 本人確認・発票の札と住所の札は名刺（氏名の行）と同じ区に在り、元の鍵と「更多」の作用はそのまま', () => {
    // 個人で番号が無ければ発票の札は出ない（大王 2026-10-26）—— 札の置き場を見るため番号の在る客にする
    const { container, getByTestId } = lockedTab({ pendingInvoiceRegistration: 'T1234567890123' });
    const nameBlock = container.querySelector('.entry-form__customer--locked .entry-form__name')!;
    expect(nameBlock.querySelector('.entry-form__name-row [data-testid="locked-nameplate"]')).not.toBeNull();
    expect(nameBlock.querySelector('.entry-form__identity-actions')?.textContent).toMatch(/发票/);
    expect(nameBlock.contains(getByTestId('locked-address'))).toBe(true);
    for (const id of ['locked-vehicle', 'locked-plate', 'locked-nameplate', 'locked-address', 'locked-seal', 'entry-zone-c', 'entry-zone-more', 'entry-zone-more-btn']) {
      expect(container.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    }
    const more = getByTestId('entry-zone-more');
    expect(more.getAttribute('data-open')).toBe('false');
    fireEvent.click(getByTestId('entry-zone-more-btn'));
    expect(more.getAttribute('data-open')).toBe('true');
  });

  it('明細の空行は data-locked-empty が付き（留白）、入力済みの行には付かない', () => {
    const { container } = lockedTab({}, [0]);
    const rows = Array.from(container.querySelectorAll('tbody tr[data-locked-empty]'));
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.getAttribute('data-locked-empty') === 'true')).toBe(true);
    const filledRow = container.querySelector('tbody input[data-row="0"]')?.closest('tr');
    expect(filledRow?.hasAttribute('data-locked-empty')).toBe(false);
  });

  it('済んだ伝票では灰色で何もしない「交给 OCR」を出さない', () => {
    const { container } = lockedTab();
    expect(container.querySelector('[data-testid="counter-handoff"]')).toBeNull();
  });

  it('編集中の伝票には閲覧モードの部品も修飾クラスも付かない（編集の描き方は変えない）', () => {
    // 前のテストの閲覧タブが残らないよう、保存済みの印を外した編集中の状態にする
    store().updateTabFields(tabId, { savedSlipId: null, slipStatus: undefined, savedSlipNo: null } as never);
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(container.querySelector('.entry-form__customer--locked')).toBeNull();
    expect(container.querySelector('[data-testid="locked-plate"]')).toBeNull();
    expect(container.querySelector('[data-testid="locked-nameplate"]')).toBeNull();
    expect(container.querySelector('[data-testid="counter-handoff"]')).not.toBeNull();
  });
});
