import client from './client';
import type { PrintTask } from '../types';

export const printTaskApi = {
  /** 印刷失敗タスク一覧（古い順） */
  listFailed: () => client.get<PrintTask[]>('/print-tasks', { params: { status: 'FAILED' } }),

  /** 印刷失敗タスク件数（Dashboard バナー / 現場計量ページのバッジ用） */
  countFailed: () =>
    client.get<{ count: number }>('/print-tasks/count', { params: { status: 'FAILED' } }),

  /** タスクを手動クローズ（理由必須） */
  close: (id: number, reason: string) =>
    client.post(`/print-tasks/${id}/close`, { reason }),
};
