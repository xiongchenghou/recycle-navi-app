// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';

const mocks = vi.hoisted(() => ({ getById: vi.fn(), copy: vi.fn(), onClose: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: {
  getDetail: () => Promise.resolve({ data: { id: 42, name: '検証顧客', photo: null, features: '', plateNo: '42', totalWeight: 9876, totalAmount: 43210, totalTransactions: 1 } }),
  getTransactions: () => Promise.resolve({ data: { list: [{ id: 99, slipNo: 1001, totalNetWeight: 999, totalAmount: 9000, transactionDate: '2026-09-06T12:00:00', remarks: '', operatorName: '検証担当' }], total: 1 } }),
} }));
vi.mock('../api/slips', () => ({ slipApi: { getById: (...args: unknown[]) => mocks.getById(...args) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn(), apply: vi.fn() }) }));
vi.mock('../stores/useSlipTabStore', () => ({ useSlipTabStore: () => mocks.copy }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import CustomerDetailModal from './CustomerDetailModal';

const slip = { id: 99, slipNo: 1001, transactionDate: '2026-09-06T12:00:00', operatorName: '検証担当', totalNetWeight: 999, totalAmount: 9000, taxAmount: 818, remarks: '', items: [
  { id: 1, productName: 'タイヤ大（16インチ以上）', unit: '本', netWeight: 3, grossWeight: 3, emptyWeight: 0, dustRate: 0, dustDeduction: 0, weightDeduction: 0, unitPrice: 3000, amount: 9000 },
] };
beforeAll(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); mocks.getById.mockResolvedValue({ data: slip }); });
afterEach(cleanup);

async function openSlip() {
  render(<CustomerDetailModal customerId={42} layerToken="quantity-test" onClose={mocks.onClose} />);
  fireEvent.click(await screen.findByText('No.1001'));
  return screen.findByTestId('customer-selected-slip-detail');
}
describe('customer history to selected slip quantity carry-over', () => {
  it('replaces only the selected-slip quantity, keeps tax and copy-to-new-slip behavior', async () => {
    const detail = await openSlip();
    expect(mocks.getById).toHaveBeenCalledWith(99);
    expect(detail.textContent).toContain('3 本'); expect(detail.textContent).not.toContain('999 kg'); expect(detail.textContent).toContain('¥818');
    expect(screen.queryByText('9,876 kg')).toBeNull();
    expect(screen.getByTestId('customer-cumulative-quantity').textContent).toContain('数量の単位を確認できません');
    fireEvent.click(within(detail).getByRole('button', { name: 'この内容で新規伝票作成' }));
    expect(mocks.copy).toHaveBeenCalledWith(slip); expect(mocks.onClose).toHaveBeenCalledOnce();
  });
  it('counts an empty unit as kg after choosing an existing historical slip (no unknown class)', async () => {
    mocks.getById.mockResolvedValue({ data: { ...slip, items: [{ ...slip.items[0], unit: null }] } });
    const detail = await openSlip();
    expect(detail.textContent).not.toContain('単位未記録'); expect(detail.textContent).toContain('3 本'); // 品名がタイヤなので空の単位は 本
  });
});
