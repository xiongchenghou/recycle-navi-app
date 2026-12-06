import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';

/**
 * 本人確認書（A4 1 枚）の PDF。刷るたびに後端が監査を残す（誰が・いつ・どの伝票）。
 * 権限は ADMIN と OPERATOR（大王 2026-09-26 12:1x）。
 */
export const honninKakuninApi = {
  pdf: (slipId: number) =>
    client.get<Blob>(`/honnin-kakunin/slips/${slipId}/pdf`, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
};
