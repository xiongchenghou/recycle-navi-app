// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomerDetail, CustomerTransactionItem, ProductStatItem, QuantityBreakdown } from '../../types';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { CustomerQuantitySummary, CustomerStatistics, CustomerTransactionRows } from './CustomerQuantityViews';
const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: () => viewport.mobile }));
const qb = (unit: string, quantity: number): QuantityBreakdown => ({ quantities: [{ unit, quantity }], unknownUnitRows: 0, missingDetailSlips: 0 });
const mixed: QuantityBreakdown = { ...qb('kg', 160), quantities: [{ unit: 'kg', quantity: 160 }, { unit: '本', quantity: 2 }] };
const base = { id: 42, totalWeight: 987654, totalTransactions: 22, totalAmount: 987654321, quantityBreakdown: mixed, archivedTransactions: 10, topProducts: [], productComposition: [], monthlyTrend: [] } as unknown as CustomerDetail;
const product: ProductStatItem = { productName: 'タイヤ大（16インチ以上・大型トラック用の長い品名）', txCount: 7, totalAmount: -3200, totalWeight: 888,
  quantityBreakdown: qb('本', 3), taxBasisGroups: [
    { taxBasis: 'EXCLUSIVE', unitAverages: [{ unit: '本', quantity: 1, amountWithQuantity: 1000, avgUnitPrice: 1000 }], excludedAmounts: { zeroQuantityAmount: -200, unknownUnitAmount: 0 } },
    { taxBasis: 'INCLUSIVE', unitAverages: [{ unit: '本', quantity: 2, amountWithQuantity: 2200, avgUnitPrice: 1100 }], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: -500 } },
  ] };
beforeEach(() => { viewport.mobile = false; useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('customer quantity coverage and statistics', () => {
  it('shows known units separately and explicitly incomplete archive coverage without adding its scalar', () => {
    render(<CustomerQuantitySummary detail={{ ...base, archivedQuantityCoverage: { baselineTransactions: 10, matchedTransactions: 8, legacyTotalQuantity: 7654321, complete: false } }} />);
    const view = screen.getByTestId('customer-cumulative-quantity');
    expect(view.textContent).toContain('160 kg'); expect(view.textContent).toContain('2 本');
    expect(view.textContent).toContain('8/10'); expect(view.textContent).toContain('累計数量は一部未確認');
    fireEvent.click(screen.getByText('移行前の参考値を見る'));
    expect(view.textContent).toContain('7,654,321（単位を分類できない参考値）');
    expect(view.textContent).not.toContain('7,654,321 kg'); expect(view.textContent).not.toContain('987,654');
  });
  it('does not equate complete archive header coverage with known units or detail availability', () => {
    render(<CustomerQuantitySummary detail={{ ...base, quantityBreakdown: { ...mixed, unknownUnitRows: 0, missingDetailSlips: 1 }, archivedQuantityCoverage: { baselineTransactions: 10, matchedTransactions: 10, legacyTotalQuantity: 999, complete: true } }} />);
    const text = screen.getByTestId('customer-cumulative-quantity').textContent;
    expect(text).toContain('10/10'); expect(text).not.toContain('単位未記録'); expect(text).toContain('明細不足');
    expect(text).not.toContain('999 kg');
  });
  it('treats an old aggregate contract as unavailable, never a kg total', () => {
    render(<CustomerQuantitySummary detail={{ ...base, quantityBreakdown: undefined }} />);
    expect(screen.getByText('数量の単位を確認できません')).toBeTruthy();
    expect(screen.getByText(/移行前の数量を照合できない/)).toBeTruthy();
    expect(screen.getByTestId('customer-cumulative-quantity').textContent).not.toContain('kg');
  });
  it('does not claim missing archives for a customer with no archived transactions', () => {
    render(<CustomerQuantitySummary detail={{ ...base, archivedTransactions: 0 }} />);
    expect(screen.queryByTestId('customer-archive-quantity-coverage')).toBeNull();
  });
  it.each([false, true])('renders product quantities and different tax bases without recomputing or merging rows (mobile=%s)', mobile => {
    viewport.mobile = mobile;
    const { container } = render(<CustomerStatistics detail={{ ...base, productComposition: [product, { ...product, productName: 'null', totalAmount: 15000 }, { ...product, productName: 'null', quantityBreakdown: qb('kg', 15), totalAmount: 2000 }] }} />);
    const rows = [...container.querySelectorAll<HTMLElement>('[data-customer-product-row]')];
    expect(rows).toHaveLength(3); expect(rows[0].textContent).toContain(product.productName);
    expect(rows[0].textContent).toContain('3 本'); expect(rows[0].textContent).toContain('¥1,000/本'); expect(rows[0].textContent).toContain('¥1,100/本');
    expect(rows[0].textContent).toContain('税抜明細'); expect(rows[0].textContent).toContain('税込明細');
    expect(rows[0].textContent).not.toContain('888'); expect(rows[0].textContent).not.toContain('/kg');
    expect(rows[1].textContent).toContain('3 本'); expect(rows[2].textContent).toContain('15 kg');
    expect(container.querySelector('table') === null).toBe(mobile);
  });
  it('keeps all twelve month amounts/counts and recorded quantities, including negatives and missing contracts', () => {
    const months = Array.from({ length: 13 }, (_, i) => ({ month: `2025-${String(i + 1).padStart(2, '0')}`, totalAmount: i === 12 ? -987654321 : 1000, txCount: i + 1, totalWeight: 999999, quantityBreakdown: i === 12 ? undefined : mixed }));
    const { container } = render(<CustomerStatistics detail={{ ...base, monthlyTrend: months }} />);
    expect(container.querySelectorAll('[data-customer-month]')).toHaveLength(12);
    expect(screen.queryByText('2025-01')).toBeNull(); expect(screen.getByText('2025-13')).toBeTruthy();
    expect(container.textContent).toContain('987,654,321'); expect(container.textContent).toContain('13 件');
    expect(container.textContent).not.toContain('999,999'); expect(container.textContent).toContain('数量の単位を確認できません');
    expect(screen.getByText(/月別・品目の集計は移行後/)).toBeTruthy();
  });
  it('shows top-five names and quantities without name truncation or reaggregation', () => {
    render(<CustomerStatistics detail={{ ...base, topProducts: [product] }} />);
    expect(screen.getByRole('heading', { name: `#1${product.productName}` })).toBeTruthy();
    expect(screen.getByTestId('customer-quantity-statistics').textContent).toContain('3 本');
  });
  it.each(['zh-CN', 'en-US'] as const)('uses %s labels while keeping product names and units verbatim', locale => {
    useLayoutStore.setState({ locale });
    render(<CustomerStatistics detail={{ ...base, productComposition: [product] }} />);
    expect(screen.getByText(product.productName!)).toBeTruthy();
    expect(screen.getByTestId('customer-quantity-statistics').textContent).not.toContain('税抜明細の平均単価');
  });
});

describe('customer transaction list presentation', () => {
  it.each([false, true])('retains every slip and opens its exact ID with a keyboard button (mobile=%s)', mobile => {
    viewport.mobile = mobile; const select = vi.fn();
    const rows = Array.from({ length: 7 }, (_, index) => ({ id: index + 1, slipNo: 1000 + index, transactionDate: '2026-09-06T12:00:00', operatorName: '長い入力担当者名', totalAmount: index === 0 ? -9876543210 : 1000, totalNetWeight: 999999, quantityBreakdown: index === 6 ? undefined : mixed, remarks: '長い備考・改行\n確認内容を省略しない' } as CustomerTransactionItem));
    render(<CustomerTransactionRows rows={rows} onSelect={select} />);
    const view = screen.getByTestId(`customer-transactions-${mobile ? 'mobile' : 'desktop'}`);
    expect(within(view).getAllByRole('button')).toHaveLength(7);
    expect(view.textContent).toContain('9,876,543,210'); expect(view.textContent).toContain('2 本'); expect(view.textContent).not.toContain('999,999');
    expect(view.textContent).toContain('数量の単位を確認できません');
    fireEvent.click(within(view).getByRole('button', { name: 'No.1006' })); expect(select).toHaveBeenCalledWith(rows[6]);
  });
});
