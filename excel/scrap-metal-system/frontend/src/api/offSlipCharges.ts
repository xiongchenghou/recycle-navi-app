import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import type { OffSlipChargeLine, OffSlipChargeStatRow, OffSlipChargeType } from '../types';

/** 別収費用（ゴミ代・裁定 138／151〔仮番〕）。当日の一覧は全員、他の日・CSV・ゴミの単価は管理者だけ（後端で落実） */
export const offSlipChargeApi = {
  types: () => client.get<OffSlipChargeType[]>('/off-slip-charges/types'),
  /** ゴミの種類（1 種類・1 単価・裁定 151）。無ければ後端が kg・150 円で作って返す。開単でも使うので全員 */
  gomi: () => client.post<OffSlipChargeType>('/off-slip-charges/gomi'),
  /** ゴミの単価だけを直す（管理者） */
  updateGomiPrice: (defaultPrice: number) => client.put<OffSlipChargeType>('/off-slip-charges/gomi/price', { defaultPrice }),
  rows: (from: string, to: string) => client.get<OffSlipChargeStatRow[]>('/off-slip-charges', { params: { from, to } }),
  exportCsv: (from: string, to: string) =>
    client.get('/off-slip-charges/export.csv', { params: { from, to }, responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  /** 伝票の別収費用だけ（履歴・出納帳から印刷確認／記入の弹窗を開く前に読む） */
  forSlip: (slipId: number) => client.get<OffSlipChargeLine[]>(`/slips/${slipId}/off-slip-charges`),
};
