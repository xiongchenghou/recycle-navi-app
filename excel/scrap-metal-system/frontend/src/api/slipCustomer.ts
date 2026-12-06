import client from './client';
import type { Customer, CustomerContact } from '../types';

/**
 * 開単の客区（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN）。後端 `SlipCustomerCorrectionService` の契約の写し。
 * null の項目は応答から消える（non_null）ので全部 optional。
 */
export interface SlipCustomerCorrectionPreview {
  customerId: number;
  corporate?: boolean;
  hasDocument?: boolean;
  /** 証件の読み取り原文（只読） */
  docName?: string | null;
  docAddress?: string | null;
  name?: string | null;
  address?: string | null;
  phone?: string | null;
}

export interface SlipCustomerCorrectionRequest {
  slipId?: number | null;
  counterSessionId?: string | null;
  expectedName: string | null;
  expectedAddress: string | null;
  expectedPhone: string | null;
  /** null = 勾選していない欄（触らない） */
  name: string | null;
  address: string | null;
  phone: string | null;
}

export interface SlipCustomerCorrectionResult {
  customer: Customer;
  changed?: Array<'name' | 'address' | 'phone'>;
  oldName?: string | null;
  at?: string;
}

export interface PlateOwner { customerId: number; name: string }

export const slipCustomerApi = {
  getCorrection: (customerId: number) =>
    client.get<SlipCustomerCorrectionPreview>(`/slip-customer/${customerId}/correction`),
  postCorrection: (customerId: number, body: SlipCustomerCorrectionRequest) =>
    client.post<SlipCustomerCorrectionResult>(`/slip-customer/${customerId}/correction`, body),
  /** 204 → null（該当なし・2 社以上・詳細が欠ける） */
  getPlateOwner: async (q: { plateNo: string; region: string; plateClass: string; kana: string }, signal?: AbortSignal): Promise<PlateOwner | null> => {
    const res = await client.get<PlateOwner | ''>('/slip-customer/plate-owner', { params: q, signal, timeout: 8000 });
    return res.status === 204 || !res.data ? null : (res.data as PlateOwner);
  },
  attachDriver: (companyId: number, driverName: string) =>
    client.post<CustomerContact>('/slip-customer/attach-driver', { companyId, driverName }),
};
