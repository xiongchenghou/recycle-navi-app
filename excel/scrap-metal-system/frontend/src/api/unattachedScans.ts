import client from './client';

/** 扫过证件却没挂到客户名下的受付（大王 2026-10-12）。後端 UnattachedScanService.Row と同じ形 */
export interface UnattachedScan {
  intakeId: number;
  sessionId: string;
  receivedAt: string | null;
  customerId: number;
  masterName: string | null;
  idName: string | null;
  slipNos: string | null;
  reason: 'SURNAME_ONLY' | 'NAME_DIFFERS' | 'DUPLICATE_NAME' | 'SAME_NAME';
}

export const unattachedScansApi = {
  list: () => client.get<UnattachedScan[]>('/sync-health/unattached-scans'),
  attach: (intakeId: number) => client.post<UnattachedScan>(`/sync-health/unattached-scans/${intakeId}/attach`),
  dismiss: (intakeId: number) => client.post<void>(`/sync-health/unattached-scans/${intakeId}/dismiss`),
};
