import client from './client';
import type { CommonRemark } from '../types';

export const remarkApi = {
  getAll: () => client.get<CommonRemark[]>('/remarks'),
  getTop: (limit = 5) => client.get<CommonRemark[]>('/remarks/top', { params: { limit } }),
  create: (text: string) => client.post<CommonRemark>('/remarks', { text }),
  update: (id: number, text: string) => client.put<CommonRemark>(`/remarks/${id}`, { text }),
  delete: (id: number) => client.delete(`/remarks/${id}`),
  recordUse: (id: number) => client.post<CommonRemark>(`/remarks/${id}/use`),
};
