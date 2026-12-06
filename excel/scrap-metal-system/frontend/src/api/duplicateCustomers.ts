import client from './client';

/** 重複客户工作台（ADMIN 専用）。後端 `DuplicateCustomerWorkbenchService` の契約の写し（改めるときは両方） */
export type DuplicateKind = 'PLATE_SURNAME' | 'SAME_DOCUMENT' | 'SAME_INVOICE' | 'SAME_NAME_PLATE';
export type DuplicateConfidence = 'HIGH' | 'MANUAL';
export type DuplicateOutcome = 'MERGED' | 'NEEDS_REVIEW' | 'SKIPPED' | 'FAILED';

export interface DuplicateMember {
  id: number;
  name: string;
  nameKana: string | null;
  plateNo: string | null;
  plateRegion: string | null;
  plateClass: string | null;
  plateKana: string | null;
  phone: string | null;
  address: string | null;
  invoiceRegistration: string | null;
  customerKind: string | null;
  birthDate: string | null;
  liveSlips: number;
  lastTransactionDate: string | null;
  idDocuments: number;
  contacts: number;
  createdAt: string | null;
  defaultPaymentMethod: string | null;
  closingDay: number | null;
  paymentDay: number | null;
  prepaidBalance: number | null;
  openPayables: number;
}

export interface DuplicateGroup {
  groupKey: string;
  kind: DuplicateKind;
  confidence: DuplicateConfidence;
  reason: string;
  defaultTargetId: number;
  members: DuplicateMember[];
  documentsStayingBehind: number;
  /** SAME_NAME_PLATE だけ: 合併後に残す档案へ付ける統一名（証件OCR名→空白つきの写法→残す档案の名前） */
  unifiedName?: string | null;
}

export interface DuplicateReadOnlyGroup {
  kind: DuplicateKind;
  reason: string;
  members: DuplicateMember[];
}

export interface DuplicatePlan {
  groups: DuplicateGroup[];
  readOnly: DuplicateReadOnlyGroup[];
  scannedCustomers: number;
}

export interface DuplicateApproval {
  groupKey: string;
  targetId: number;
  /** 項目名 → 値の出どころの統合元の客番号（勾選した項目だけ） */
  picks: Record<string, number>;
}

export interface DuplicateReadback {
  name: string;
  activeMembers: number;
  slipsAfter: number;
  slipsExpected: number;
  sourcesNotMerged: number[];
  documentsOnTarget: number;
  documentsLeftOnSources: number;
  formerIdentities: number;
  ok: boolean;
}

export interface DuplicateGroupResult {
  groupKey: string;
  kind: DuplicateKind | null;
  targetId: number;
  sourceIds: number[];
  merged: boolean;
  note: string;
  readback: DuplicateReadback | null;
  outcome: DuplicateOutcome;
}

export interface DuplicateExecuteResult {
  batchId: number | null;
  backupSuffix: string;
  requested: number;
  merged: number;
  skipped: number;
  failed: number;
  results: DuplicateGroupResult[];
}

export const duplicateCustomerApi = {
  /** 読み取りだけ。三種類の重複を数え直して返す（数十秒かかることがある） */
  plan: (signal?: AbortSignal) => client.get<DuplicatePlan>('/customers/duplicates/plan', { signal, timeout: 120_000 }),
  /** 承認した組だけを実行する（取り消せない）。サーバーが数え直し、groupKey が変わった組は跳ばす */
  execute: (approvals: DuplicateApproval[]) =>
    client.post<DuplicateExecuteResult>('/customers/duplicates/execute', { approvals }, { timeout: 600_000 }),
};
