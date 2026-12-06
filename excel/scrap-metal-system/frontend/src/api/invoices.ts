import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import type { Invoice, InvoiceGenerateResult, InvoiceShipment } from '../types';

export const invoiceApi = {
  getAll: (q?: string) =>
    client.get<Invoice[]>('/invoices', { params: q ? { q } : undefined }),

  getByCustomer: (customerId: number) =>
    client.get<Invoice[]>('/invoices/by-customer', { params: { customerId } }),

  /** 発行済みの請求書だけ（顧客詳細の番号メモは含まない）— ADMIN */
  listIssued: () => client.get<Invoice[]>('/invoices/issued'),

  /** 請求書に紐付く出荷の内訳 — ADMIN */
  shipments: (id: number) => client.get<InvoiceShipment[]>(`/invoices/${id}/shipments`),

  /** 月末一括発行（顧客ごとの成否リストが返る）— ADMIN */
  generateMonthEnd: (closingDate: string) =>
    client.post<InvoiceGenerateResult[]>('/invoices/generate', { closingDate }, { timeout: LONG_API_TIMEOUT_MS }),

  /** 単一顧客の発行 — ADMIN */
  generateForCustomer: (customerId: number, closingDate: string) =>
    client.post<Invoice>('/invoices/generate', { customerId, closingDate }, { timeout: LONG_API_TIMEOUT_MS }),

  /** 取消（出荷の紐付けを外して CANCELLED に）— ADMIN */
  cancel: (id: number) => client.post<Invoice>(`/invoices/${id}/cancel`),

  /** PDF は JWT が要るので blob で取る（素の <a href> では 401 になる） */
  pdf: (id: number) => client.get(`/invoices/${id}/pdf`, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),

  create: (data: Partial<Invoice>) =>
    client.post<Invoice>('/invoices', data),

  update: (id: number, data: Partial<Invoice>) =>
    client.put<Invoice>(`/invoices/${id}`, data),

  delete: (id: number) =>
    client.delete(`/invoices/${id}`),
};
