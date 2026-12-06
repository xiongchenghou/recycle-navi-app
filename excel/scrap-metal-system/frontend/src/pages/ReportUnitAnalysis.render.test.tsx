// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { CopperCorrelationPoint, CustomerContribution, ProductMargin } from '../api/statistics';
const api = vi.hoisted(() => ({ getDashboardV2: vi.fn(), getDailyStats: vi.fn(), getMonthlyStats: vi.fn(), getCustomerContribution: vi.fn(), getProductMargin: vi.fn(), getCopperCorrelation: vi.fn() }));
const captured = vi.hoisted(() => ({ bar: [] as Record<string, unknown>[], composed: [] as Record<string, unknown>[] }));
vi.mock('../api/statistics', () => ({ statsApi: api }));
vi.mock('recharts', () => {
  const passthrough = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return { ...Object.fromEntries(['AreaChart','Area','Bar','Line','PieChart','Pie','Cell','Label','XAxis','YAxis','CartesianGrid','ReferenceLine','Tooltip','Legend','ResponsiveContainer'].map(name => [name, passthrough])),
    BarChart: ({ data, children }: { data: Record<string, unknown>[]; children?: ReactNode }) => { captured.bar = data; return createElement('div', null, children); },
    ComposedChart: ({ data, children }: { data: Record<string, unknown>[]; children?: ReactNode }) => { captured.composed = data; return createElement('div', null, children); },
  };
});
import Reports from './Reports';
import '../components/ui/selectFieldTesting';
const q = (kg = 100, count = 2, unknown = 0) => ({ quantities: [{ unit: 'kg', quantity: kg }, { unit: '本', quantity: count }], unknownUnitRows: unknown, missingDetailSlips: 0 });
const excluded = { zeroQuantityAmount: -500, unknownUnitAmount: 700 };
const customer = (id = 11): CustomerContribution => ({ customerId: id, customerName: '同名資源株式会社', plateNo: String(id), slipCount: 2, totalAmount: 10700, totalWeight: 777, avgUnitPrice: 9999, sharePercent: 50, quantityBreakdown: q(100, 2, 1), unitAverages: [{ unit: 'kg', quantity: 100, amountWithQuantity: 10000, avgUnitPrice: 100 }, { unit: '本', quantity: 2, amountWithQuantity: 500, avgUnitPrice: 250 }], excludedAmounts: excluded });
const margin = (): ProductMargin => ({ productName: 'タイヤ大（16インチ以上）・長い検証品目名', purchaseWeight: 777, purchaseAmount: 10000, purchaseAvgPrice: 9999, saleWeight: 888, saleAmount: 12000, saleAvgPrice: 8888, margin: 6666, purchaseQuantityBreakdown: q(), saleQuantityBreakdown: q(50, 3), purchaseExcludedAmounts: excluded, saleExcludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 }, unitMargins: [{ unit: 'kg', purchaseQuantity: 100, purchaseAmountWithQuantity: 10000, purchaseAvgPrice: 100, saleQuantity: 50, saleAmountWithQuantity: 6000, saleAvgPrice: 120, margin: 20 }, { unit: '本', purchaseQuantity: 2, purchaseAmountWithQuantity: 600, purchaseAvgPrice: 300, saleQuantity: 3, saleAmountWithQuantity: 750, saleAvgPrice: 250, margin: -50 }] });
const copper = (): CopperCorrelationPoint[] => [{ date: '2026-09-01', copperPrice: 1500, purchaseWeight: 777, purchaseAmount: 12000, quantityBreakdown: q(100, 2, 1), excludedAmounts: excluded }, { date: '2026-09-02', copperPrice: null, purchaseWeight: 888, purchaseAmount: 500, quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 2 }, excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } }];
const show = () => render(createElement(MemoryRouter, null, createElement(Reports)));
const openMode = async (mode: 'customer'|'margin'|'copper') => { fireEvent.click(screen.getByRole('button', { name: {customer:'顧客貢献',margin:'品目マージン',copper:'銅価連動'}[mode] })); return screen.findByTestId(`report-${mode}-analysis`); };
const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (reason: Error) => void; const promise = new Promise<T>((yes,no) => { resolve=yes; reject=no; }); return { promise, resolve, reject }; };
// 10/1開始→9/1終了の逆期間桩は9月の現在日に固定する。タイマーは偽装しない。
beforeEach(() => { vi.setSystemTime(new Date('2026-09-15T12:00:00+09:00')); vi.clearAllMocks(); useLayoutStore.setState({ locale:'ja-JP' }); captured.bar=[]; captured.composed=[]; api.getDailyStats.mockResolvedValue({ data:[] }); api.getMonthlyStats.mockResolvedValue({ data:[] }); api.getDashboardV2.mockResolvedValue({ data:null }); api.getCustomerContribution.mockResolvedValue({ data:[customer()] }); api.getProductMargin.mockResolvedValue({ data:[margin()] }); api.getCopperCorrelation.mockResolvedValue({ data:copper() }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe('range report recorded-unit analysis', () => {
  it.each(['customer','margin','copper'] as const)('%s loads its own API and never shows legacy mixed kg averages', async mode => {
    show(); const section = await openMode(mode); expect(section.textContent).not.toContain('777'); expect(section.textContent).not.toContain('9,999'); expect(section.textContent).not.toContain('6,666');
    const call = {customer:api.getCustomerContribution,margin:api.getProductMargin,copper:api.getCopperCorrelation}[mode]; expect(call).toHaveBeenCalledTimes(1); const [from,to] = call.mock.calls[0]; expect(from).toMatch(/^\d{4}-\d{2}-01$/); expect(to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('preserves separate same-name customers, original header totals and unit line averages', async () => {
    api.getCustomerContribution.mockResolvedValue({ data:[customer(11), {...customer(12), totalAmount:20700}] }); show(); const section = await openMode('customer');
    expect(section.textContent).toContain('11'); expect(section.textContent).toContain('12'); expect(section.textContent).toContain('10,700'); expect(section.textContent).toContain('20,700'); expect(section.textContent).toContain('100 kg'); expect(section.textContent).toContain('2 本'); expect(section.textContent).toContain('700'); expect(section.textContent).toContain('500'); expect(captured.bar).toHaveLength(2);
  });
  it('keeps the margin chart on one selected unit and does not mix ¥/kg and ¥/本', async () => {
    // 首页改版 P3: 単位が 5 つまでは一押しの分段（D 稿「品目差額の下拉を分段按钮に」）。下拉は出さない
    show(); const section = await openMode('margin'); const selector = within(section).getByRole('radiogroup',{name:'比較する単位'}); expect(captured.bar.map(r=>r.margin)).toEqual([20]);
    expect(within(section).queryByRole('combobox',{name:'比較する単位'})).toBeNull();
    expect(within(selector).getAllByRole('radio').map(r => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['kg','true'],['本','false']]);
    fireEvent.click(within(selector).getByRole('radio',{name:'本'})); expect(captured.bar.map(r=>r.margin)).toEqual([-50]); expect(section.textContent).toContain('12,000'); expect(section.textContent).toContain('10,000');
    expect(within(selector).getByRole('radio',{name:'本'}).getAttribute('aria-checked')).toBe('true');
    expect(section.textContent).toContain('単価差（¥/本）');
  });
  it('keeps the menu only when there are more than 5 units (the segmented control would overflow)', async () => {
    const units = ['kg','本','個','台','枚','箱'];
    const row = margin(); row.unitMargins = units.map((unit, i) => ({ unit, purchaseQuantity: 1, purchaseAmountWithQuantity: 100, purchaseAvgPrice: 100, saleQuantity: 1, saleAmountWithQuantity: 100 + i, saleAvgPrice: 100 + i, margin: i }));
    api.getProductMargin.mockResolvedValue({ data: [row] }); show(); const section = await openMode('margin');
    expect(within(section).queryByRole('radiogroup',{name:'比較する単位'})).toBeNull();
    expect(within(section).getByRole('combobox',{name:'比較する単位'})).toBeTruthy();
  });
  // 変異検査 11-18: 下拉の onChange を空にしても・分段へ touch を渡さなくても、上の例は緑のままだった
  it('🔴 the menu (6+ units) actually switches the charted unit', async () => {
    const units = ['kg','本','個','台','枚','箱'];
    const row = margin(); row.unitMargins = units.map((unit, i) => ({ unit, purchaseQuantity: 1, purchaseAmountWithQuantity: 100, purchaseAvgPrice: 100, saleQuantity: 1, saleAmountWithQuantity: 100 + i, saleAvgPrice: 100 + i, margin: i }));
    api.getProductMargin.mockResolvedValue({ data: [row] }); show(); const section = await openMode('margin');
    expect(captured.bar.map(r=>r.margin)).toEqual([0]);
    fireEvent.change(within(section).getByRole('combobox',{name:'比較する単位'}), { target: { value: '枚' } });
    expect(captured.bar.map(r=>r.margin)).toEqual([4]);
    expect(section.textContent).toContain('単価差（¥/枚）');
  });
  it('🔴 the segmented unit buttons get the 48px touch target on phones (PC unchanged)', async () => {
    show(); const section = await openMode('margin');
    const radios = within(within(section).getByRole('radiogroup',{name:'比較する単位'})).getAllByRole('radio');
    expect(radios.length).toBe(2);
    for (const r of radios) { expect(r.className).toContain('max-md:min-h-touch'); expect(r.className).toContain('max-md:min-w-touch'); }
  });
  it('does not invent a margin when the same unit is absent on one side', async () => {
    const row=margin(); row.unitMargins=[{unit:'kg',purchaseQuantity:100,purchaseAmountWithQuantity:10000,purchaseAvgPrice:100},{unit:'本',saleQuantity:2,saleAmountWithQuantity:500,saleAvgPrice:250}]; api.getProductMargin.mockResolvedValue({data:[row]}); show(); const section=await openMode('margin'); expect(section.textContent).toContain('—'); expect(captured.bar).toHaveLength(0);
  });
  it('charts only kg while retaining detail-less days and all amounts', async () => {
    show(); const section = await openMode('copper'); expect(section.textContent).toContain('12,500'); expect(section.textContent).toContain('2 本'); expect(section.textContent).not.toContain('単位未記録'); expect(captured.composed).toHaveLength(2);
    expect(captured.composed.map(r=>r.recordedKg)).toEqual([100,null]); expect(captured.composed.map(r=>r.copperPrice)).toEqual([1500,null]);
  });
  it('keeps non-kg transactions visible even when no market price or kg is present', async () => {
    api.getCopperCorrelation.mockResolvedValue({data:[{...copper()[0],copperPrice:null,purchaseAmount:500,quantityBreakdown:{quantities:[{unit:'本',quantity:2}],unknownUnitRows:0,missingDetailSlips:0}}]}); show(); const section=await openMode('copper'); expect(section.textContent).toContain('2 本'); expect(section.textContent).toContain('500');
  });
  it.each(['customer','margin','copper'] as const)('%s gracefully degrades when the new contract is absent', async mode => {
    api.getCustomerContribution.mockResolvedValue({data:[{...customer(),quantityBreakdown:undefined,unitAverages:undefined,excludedAmounts:undefined}]}); api.getProductMargin.mockResolvedValue({data:[{...margin(),purchaseQuantityBreakdown:undefined,saleQuantityBreakdown:undefined,unitMargins:undefined}]}); api.getCopperCorrelation.mockResolvedValue({data:copper().map(r=>({...r,quantityBreakdown:undefined}))});
    show(); const section=await openMode(mode); expect(section.textContent).toContain('確認'); expect(section.textContent).not.toContain('777'); expect(section.textContent).not.toContain('9,999');
  });
  it.each(['customer','margin','copper'] as const)('%s shows retrieval failure and can retry', async mode => {
    const call={customer:api.getCustomerContribution,margin:api.getProductMargin,copper:api.getCopperCorrelation}[mode]; call.mockRejectedValueOnce(new Error('検証用読み取り失敗')); show(); fireEvent.click(screen.getByRole('button',{name:{customer:'顧客貢献',margin:'品目マージン',copper:'銅価連動'}[mode]})); await screen.findByRole('alert'); fireEvent.click(screen.getByRole('button',{name:'再試行'})); await screen.findByTestId(`report-${mode}-analysis`); expect(call).toHaveBeenCalledTimes(2);
  });
  it('does not request a cleared period, connects the error to the fields, and a typed reversal pushes the other end (裁定 199②)', async () => {
    show(); await openMode('customer'); const start=screen.getByLabelText('開始日'); const end=screen.getByLabelText('終了日'); fireEvent.change(start,{target:{value:''}}); expect(await screen.findByRole('alert')).toBeTruthy(); expect(start.getAttribute('aria-invalid')).toBe('true'); expect(api.getCustomerContribution).toHaveBeenCalledTimes(1);
    // 開始日を空に保ったまま終了日を先に変え、途中で有効な期間を作らない。
    fireEvent.change(end,{target:{value:'2026-09-01'}}); expect(api.getCustomerContribution).toHaveBeenCalledTimes(1);
    // 陽性対照: 有効な期間へ直したら、通常の問い合わせは止めない。
    fireEvent.change(start,{target:{value:'2026-08-01'}});
    expect(api.getCustomerContribution).toHaveBeenCalledTimes(2);
    expect(api.getCustomerContribution).toHaveBeenLastCalledWith('2026-08-01','2026-09-01',20);
    // 逆転は日付欄が作らせない（打った端に合わせて他方を同じ日へ押す）。逆順の問い合わせは飛ばない。逆順の文言は reportRangeError の単体試験が守る
    fireEvent.change(start,{target:{value:'2026-10-01'}});
    expect(api.getCustomerContribution).toHaveBeenLastCalledWith('2026-10-01','2026-10-01',20);
  });
  it('ignores late success from another report mode', async () => {
    const old=deferred<{data:CustomerContribution[]}>(); api.getCustomerContribution.mockReturnValueOnce(old.promise); show(); fireEvent.click(screen.getByRole('button',{name:'顧客貢献'})); await openMode('margin'); await act(async()=>old.resolve({data:[{...customer(),customerName:'遅れて届く顧客'}]})); expect(screen.queryByText('遅れて届く顧客')).toBeNull(); expect(screen.getByTestId('report-margin-analysis')).toBeTruthy();
  });
  it('ignores late failure after switching to the copper report', async () => {
    const old=deferred<{data:ProductMargin[]}>(); api.getProductMargin.mockReturnValueOnce(old.promise); show(); fireEvent.click(screen.getByRole('button',{name:'品目マージン'})); await openMode('copper'); await act(async()=>old.reject(new Error('古いリクエストの失敗'))); expect(screen.queryByRole('alert')).toBeNull(); expect(screen.getByTestId('report-copper-analysis')).toBeTruthy();
  });
  it('does not let an old range overwrite a newer range in the same mode', async () => {
    const old=deferred<{data:CustomerContribution[]}>(); api.getCustomerContribution.mockReturnValueOnce(old.promise); show(); fireEvent.click(screen.getByRole('button',{name:'顧客貢献'})); fireEvent.change(screen.getByLabelText('開始日'),{target:{value:'2026-08-01'}}); await screen.findByTestId('report-customer-analysis'); await act(async()=>old.resolve({data:[{...customer(),customerName:'古い期間の顧客'}]})); expect(screen.queryByText('古い期間の顧客')).toBeNull();
  });
  it.each(['resolve', 'reject'] as const)('keeps a cleared date invalid when an earlier request later %s', async outcome => {
    const pending = deferred<{data:CustomerContribution[]}>();
    api.getCustomerContribution.mockReturnValueOnce(pending.promise);
    show();
    fireEvent.click(screen.getByRole('button', {name:'顧客貢献'}));
    const start = screen.getByLabelText('開始日');
    fireEvent.change(start, {target:{value:''}});
    await act(async () => {
      if (outcome === 'resolve') pending.resolve({data:[customer()]});
      else pending.reject(new Error('遅れた失敗'));
    });
    expect(screen.getByRole('alert').textContent).toContain('開始日と終了日');
    expect(screen.queryByTestId('report-customer-analysis')).toBeNull();
    expect(screen.queryByRole('button', {name:'再試行'})).toBeNull();
    expect(api.getCustomerContribution).toHaveBeenCalledTimes(1);
    fireEvent.change(start, {target:{value:'2026-08-01'}});
    await screen.findByTestId('report-customer-analysis');
    expect(api.getCustomerContribution).toHaveBeenCalledTimes(2);
  });
});
