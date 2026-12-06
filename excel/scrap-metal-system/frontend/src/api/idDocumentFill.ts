import client from './client';

/** 証件補全老档（E・後端 `CustomerIdDocumentFillService`／`CustomerChangeHistoryService` の契約の写し） */
export type FillField = 'name' | 'address' | 'birthDate' | 'idDocumentNo';
export type FillState = 'BLANK_FILL' | 'DIFF' | 'SAME' | 'NO_DOCUMENT_VALUE' | 'BLOCKED_MY_NUMBER';

export interface FillFieldView {
  field: FillField;
  current: string | null;
  fromDocument: string | null;
  state: FillState;
}

export interface TextTake { take: boolean; value: string | null }
export interface DateTake { take: boolean; value: string | null }

export interface FillRequest {
  expectedName: string | null;
  expectedAddress: string | null;
  expectedBirthDate: string | null;
  expectedDocNo: string | null;
  name: TextTake;
  address: TextTake;
  birthDate: DateTake;
  docNo: TextTake;
  /** 客の同意を確認した（false なら後端が 400 CONSENT_REQUIRED） */
  customerConsent: boolean;
}

export interface FilledCustomer {
  id: number;
  name?: string | null;
  address?: string | null;
  postalCode?: string | null;
  birthDate?: string | null;
  idDocumentNo?: string | null;
}

export interface ChangeHistoryEntry {
  id: number;
  field: string;
  from: string;
  to: string;
  source: string;
  operatorName: string | null;
  createdAt: string | null;
}

export const idDocumentFillApi = {
  /** 逐栏の「いまの値／証件の読取り／状態」。読み取りだけ */
  preview: (customerId: number) => client.get<FillFieldView[]>(`/customers/${customerId}/id-document/fill-preview`),
  /** 書き込み。客の同意が無ければ 400。開いたときの値が変わっていれば 409 */
  fill: (customerId: number, body: FillRequest) => client.post<FilledCustomer>(`/customers/${customerId}/id-document/fill`, body),
};

export const customerChangeHistoryApi = {
  list: (customerId: number, limit?: number) =>
    client.get<ChangeHistoryEntry[]>(`/customers/${customerId}/change-history`, { params: limit ? { limit } : undefined }),
};
