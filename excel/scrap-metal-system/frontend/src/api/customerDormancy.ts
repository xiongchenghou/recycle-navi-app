import client from './client';

/** 老客の休眠（V149・ADMIN 専用）。後端 `CustomerDormancyService` の契約の写し（改めるときは両方） */
export interface DormancyCandidate {
  id: number;
  name: string;
  plateNo: string | null;
  lastActivity: string | null;
  transactions: number;
  defaultPaymentMethod: string | null;
  payableRemaining: number | null;
}

export interface DormancyPlan {
  asOf: string;
  cutoff: string;
  eligible: number;
  outstandingReview: DormancyCandidate[];
}

export interface DormancyBatch {
  id: number;
  createdAt: string;
  createdBy: string | null;
  rule: string;
  customerCount: number;
  backupTable: string;
  restoredAt: string | null;
  restoredBy: string | null;
  stillDormant: number;
}

export interface DormancyExecuteResult { batchId: number; backupTable: string; dormantCount: number; at: string }
export interface DormancyRestoreResult { batchId: number; restored: number; alreadyAwake: number }

export const customerDormancyApi = {
  plan: (signal?: AbortSignal) => client.get<DormancyPlan>('/customers/dormancy/plan', { signal, timeout: 120_000 }),
  batches: () => client.get<DormancyBatch[]>('/customers/dormancy/batches'),
  execute: () => client.post<DormancyExecuteResult>('/customers/dormancy/execute', {}, { timeout: 600_000 }),
  restore: (batchId: number) => client.post<DormancyRestoreResult>(`/customers/dormancy/restore/${batchId}`, {}, { timeout: 600_000 }),
};
