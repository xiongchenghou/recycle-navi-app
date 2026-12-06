import client from './client';

/**
 * 出荷（AR 台帳）の API。
 * いまは売掛金ワークベンチが使う期日変更だけを持つ — 出荷の検索・詳細は
 * 目的別に api/payments.ts（未収一覧）側が持っている。
 */
export const shipmentApi = {
  /**
   * 入金予定日の単筆変更（PATCH。触るのは期日だけ）。
   * `null` を渡すと後端が自動計算をやり直して保存する（NULL 保存ではない）。
   */
  patchDueDate: (id: number, paymentDueDate: string | null) =>
    client.patch<{ id: number; paymentDueDate?: string | null }>(
      `/shipments/${id}/due-date`,
      { paymentDueDate }
    ),
};
