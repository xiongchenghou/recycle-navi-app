import client from './client';
import type { BillingRule } from '../types';

export const billingRuleApi = {
  getByCustomer: (customerId: number) =>
    client.get<BillingRule[]>('/billing-rules', { params: { customerId } }),

  create: (data: Partial<BillingRule>) =>
    client.post<BillingRule>('/billing-rules', data),

  update: (id: number, data: Partial<BillingRule>) =>
    client.put<BillingRule>(`/billing-rules/${id}`, data),

  delete: (id: number) =>
    client.delete(`/billing-rules/${id}`),
};
