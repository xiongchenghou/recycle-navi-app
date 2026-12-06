import client from './client';
import type { SyncHealth, SyncHealthRangeRow, SyncHealthSummary } from '../types';

/**
 * F5 同期健全性（Excel → Web の取りこぼし検知）。
 * 全エンドポイント ADMIN + OPERATOR。後端未デプロイ時は 404 が返るため、
 * 呼び出し側はエラーバナーではなく「まだ利用できません」の空表示に落とすこと。
 */
export const syncHealthApi = {
  /** 指定日の健全性（date 省略 = 当日） */
  getByDate: (date?: string) =>
    client.get<SyncHealth>('/sync-health', { params: date ? { date } : undefined }),

  /**
   * 期間の推移。後端は 62 日超のレンジを 400 で拒否するため、
   * 呼ぶ前に utils/syncHealth.ts の clampRange() を通すこと。
   */
  getRange: (from: string, to: string) =>
    client.get<SyncHealthRangeRow[]>('/sync-health/range', { params: { from, to } }),

  /** 再計算して永続化（date 省略 = 当日）。戻りは GET と同じ形 */
  snapshot: (date?: string) =>
    client.post<SyncHealth>('/sync-health/snapshot', date ? { date } : {}),

  /** ダッシュボードのバナー用サマリー */
  getSummary: () => client.get<SyncHealthSummary>('/sync-health/summary'),
};
