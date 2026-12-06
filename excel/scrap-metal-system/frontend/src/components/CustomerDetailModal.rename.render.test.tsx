// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';

const update = vi.hoisted(() => vi.fn());
const onCustomerUpdated = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', () => ({ customerApi: {
  getDetail: () => Promise.resolve({ data: {
    id: 42, name: '原', plateNo: '3300', region: '', features: '', photo: null,
    address: '神奈川県相模原市', birthDate: '1980-01-02', idDocumentNo: '123456789012',
    /* 🔴 郵便番号と電話は<b>空にしない</b>（V111・便6）。null で置くと「運ばれている」の
       断言が「どちらも null」で空転する（`fixture-equal-to-fallback-kills-assertion`）。
       受付で埋まったこの 2 欄が、住所を直しただけで消えないことを見る */
    postalCode: '252-0000', phone: '045-000-0000',
    invoiceRegistration: 'T1234567890123', totalTransactions: 1, totalAmount: 10500,
  } }),
  getTransactions: () => Promise.resolve({ data: { list: [], total: 0 } }), update,
} }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false }) }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
import CustomerDetailModal from './CustomerDetailModal';


beforeEach(() => {
  vi.clearAllMocks();
  update.mockReset().mockResolvedValue({ data: {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(cleanup);

async function open() {
  render(<CustomerDetailModal customerId={42} onClose={() => {}} onCustomerUpdated={onCustomerUpdated} layerToken="test:customer" />);
  return screen.findByTestId('customer-edit');
}

/** 「編集」→ 氏名欄。整块編集（大王 2026-10-25 客户页改版 ⑥）では改名は編集の一部 */
async function editName() {
  fireEvent.click(await open());
  return screen.getByRole('textbox', { name: '顧客名' }) as HTMLInputElement;
}

describe('顧客詳細の改名（「編集」の中・旧名は自動で残る）', () => {
  it('平時は名前が字で出て入力欄は無い。「編集」を押すと氏名の入力欄＋保存／キャンセルが出る', async () => {
    const btn = await open();
    expect(btn.textContent).toBe('編集');
    expect(screen.getByTestId('customer-detail-name').textContent).toContain('原');
    expect(screen.queryByRole('textbox', { name: '顧客名' })).toBeNull();
    fireEvent.click(btn);
    expect((screen.getByRole('textbox', { name: '顧客名' }) as HTMLInputElement).value).toBe('原');
    expect(screen.getByTestId('customer-edit-save').textContent).toBe('保存');
    expect(screen.getByTestId('customer-edit-cancel').textContent).toBe('キャンセル');
  });

  it('名前を変えたときだけ「旧名は自動で残る」の案内が出る', async () => {
    const input = await editName();
    const slot = screen.getByTestId('customer-edit-slot');
    expect(slot.textContent).not.toContain('旧名');
    fireEvent.change(input, { target: { value: '原 海斗' } });
    expect(slot.textContent).toContain('旧名');
  });

  it('新しい名前を入れて「保存」を押すと一度だけ送り、只読へ戻る', async () => {
    fireEvent.change(await editName(), { target: { value: '原 海斗' } });
    fireEvent.click(screen.getByTestId('customer-edit-save'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][0]).toBe(42);
    expect(update.mock.calls[0][1]).toEqual({ name: '原 海斗' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: '顧客名' })).toBeNull());
    expect(screen.getByTestId('customer-detail-name').textContent).toContain('原 海斗');
  });

  it('保存／キャンセル釦は mousedown を止める（入力欄の focus を奪わない）', async () => {
    await editName();
    for (const id of ['customer-edit-save', 'customer-edit-cancel']) {
      const notPrevented = fireEvent.mouseDown(screen.getByTestId(id));   // preventDefault されると false
      expect(notPrevented).toBe(false);
    }
  });

  it('何も変えずに「キャンセル」では送らず、確認も出さずに只読へ戻る', async () => {
    await editName();
    fireEvent.click(screen.getByTestId('customer-edit-cancel'));
    expect(update).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: '顧客名' })).toBeNull();
    expect(screen.getByTestId('customer-edit')).toBeTruthy();
  });

  it('名前を空にして保存しても送らず、編集のまま留める', async () => {
    const input = await editName();
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.click(screen.getByTestId('customer-edit-save'));
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: '顧客名' })).toBeTruthy();
  });
});
