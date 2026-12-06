// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SalesRecordRow } from '../api/salesRecords';
import { useLayoutStore } from '../stores/useLayoutStore';
const layout = vi.hoisted(() => ({ mobile: false }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => layout.mobile }));
import { SalesRecordRows } from './SalesRecordViews';
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);
const row = (patch: Partial<SalesRecordRow> = {}): SalesRecordRow => ({ slipId: 1, slipNo: 100001,
  transactionDate: '2026-09-30T10:00:00+09:00', customerId: 1, customerName: '販売テスト', lineNo: 1,
  productName: '鉄', category: '鉄', grossWeight: 1, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
  weightDeduction: 0, netWeight: 1, unitPrice: 550, amount: 550, taxRate: 10, explicitSale: true,
  recordedUnit: 'kg', priceTaxMode: 'INCL', ...patch });
describe('販売明細表示の入力税区分', () => {
  it.each([false, true])('税込550の記録を税抜500／税込550と正しく表示する mobile=%s', mobile => {
    layout.mobile = mobile;
    render(<SalesRecordRows rows={[row()]} onVoid={vi.fn()} />);
    expect(screen.getByText('¥500.00/kg')).toBeTruthy();
    expect(screen.getByText('¥550.00/kg')).toBeTruthy();
    expect(screen.queryByText('¥605.00/kg')).toBeNull();
    expect(screen.getByText('税込')).toBeTruthy();
  });
  it('旧内税は税込原価のままで、税抜値を作らない', () => {
    layout.mobile = false;
    render(<SalesRecordRows rows={[row({ taxRate: null, priceTaxMode: null })]} onVoid={vi.fn()} />);
    expect(screen.getByText('¥550.00/kg')).toBeTruthy();
    expect(screen.queryByText('¥500.00/kg')).toBeNull();
  });
});
