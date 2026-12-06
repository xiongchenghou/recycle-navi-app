import client from './client';
import type { UxStats, UxVersionSeen } from '../utils/counterUxStats';

/**
 * OCR 利用統計（ADMIN）。後端 `CounterUxStatsController`。
 * 集計は呼ぶたびに後端がその場で数える（前日分の確定・定時の締めは無い）。
 */
export const counterUxStatsApi = {
  /** 期間（JST の日・両端を含む）の頁・控件・日／週の推移・期間全体 */
  stats: (from: string, to: string, includeTest: boolean) =>
    client.get<UxStats>('/counter/ux-stats', { params: { from, to, includeTest } }),

  /** 端末から見えた版（新しい順）。更新の前後比較と推移の縦線に使う */
  versions: () => client.get<UxVersionSeen[]>('/counter/ux-stats/versions'),
};
