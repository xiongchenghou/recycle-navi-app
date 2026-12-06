import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Customer, SlipTabState } from '../types';
import { isCurrentCustomerRegistration, recoverSlipCustomer, SlipCustomerResolutionError } from './resolveSlipCustomer';

const search = vi.hoisted(() => vi.fn());
const detail = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', () => ({ customerApi: { searchByPlateExact: search, getById: detail } }));
const tab = { customerName: '同名工業', plateNo: '1234', pendingPlateRegion: '横浜',
  pendingPlateClass: '300', pendingPlateKana: 'あ', pendingInvoiceRegistration: '' } as SlipTabState;
const customer = { id: 42, name: '同名工業', plateNo: '1234', plateRegion: '横浜',
  plateClass: '300', plateKana: 'あ' } as Customer;
beforeEach(() => { vi.resetAllMocks(); });

describe('customer recovery after an uncertain registration', () => {
  it('ignores candidate order and matches the full plate, not only name', async () => {
    search.mockResolvedValue({ data: [{ ...customer, id: 1, plateRegion: '品川' }, customer] });
    expect((await recoverSlipCustomer(tab, new Error('uncertain'), 'blocked')).id).toBe(42);
  });
  it.each([{ candidates: [] }, { candidates: [{ ...customer, id: 1 }, customer] }, { candidates: [{ ...customer, plateKana: 'い' }] }])('rejects missing or ambiguous identity: %j', async ({ candidates }) => {
    search.mockResolvedValue({ data: candidates });
    await expect(recoverSlipCustomer(tab, new Error('conflict'), 'blocked')).rejects.toBeInstanceOf(SlipCustomerResolutionError);
  });
  it.each([undefined, 'T9999999999999'])('does not lose a pending number when the existing record has %s', async invoiceRegistration => {
    search.mockResolvedValue({ data: [customer] });
    detail.mockResolvedValue({ data: { ...customer, invoiceRegistration } });
    await expect(recoverSlipCustomer({ ...tab, pendingInvoiceRegistration: 'T1234567890123' }, {}, 'blocked')).rejects.toThrow('blocked');
    expect(detail).toHaveBeenCalledWith(42);
  });
  it('recovers a server-confirmed matching number without editing the customer', async () => {
    search.mockResolvedValue({ data: [customer] });
    detail.mockResolvedValue({ data: { ...customer, invoiceRegistration: 'T1234567890123' } });
    expect((await recoverSlipCustomer({ ...tab, pendingInvoiceRegistration: '１２３４５６７８９０１２３' }, {}, 'blocked')).id).toBe(42);
  });
  it.each([400, 401, 403, 422])('preserves an explicit HTTP %s refusal without trying to recover', async status => {
    const refusal = { response: { status } };
    await expect(recoverSlipCustomer(tab, refusal, 'blocked')).rejects.toBe(refusal);
    expect(search).not.toHaveBeenCalled();
  });
  it('blocks a failed lookup rather than continuing without a customer', async () => {
    search.mockRejectedValue(new Error('offline'));
    await expect(recoverSlipCustomer(tab, {}, 'blocked')).rejects.toThrow('blocked');
  });
  it('guards registration intent but allows unrelated remarks and quantity edits', () => {
    expect(isCurrentCustomerRegistration({ ...tab, remarks: 'changed' }, tab)).toBe(true);
    expect(isCurrentCustomerRegistration({ ...tab, pendingPlateKana: 'い' }, tab)).toBe(false);
    expect(isCurrentCustomerRegistration({ ...tab, pendingInvoiceRegistration: 'T1234567890123' }, tab)).toBe(false);
    expect(isCurrentCustomerRegistration(undefined, tab)).toBe(false);
  });
});
