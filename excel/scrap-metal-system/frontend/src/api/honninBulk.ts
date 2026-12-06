import axios from 'axios';
import client, { getApiErrorMessage } from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import type { BulkFormat, BulkHistoryRow, BulkPlan } from '../utils/honninBulk';

/**
 * 本人確認書をまとめて落とす（大王 2026-11-18）。全エンドポイント <b>ADMIN のみ</b>
 * （後端 `HonninKakuninBulkController`・入口は法定台帳の頁）。
 *
 * <p>1 日分のファイルは 40MB 前後になり得る。作るのに十数秒、落とすのは回線しだいなので、
 * 待ちの上限は書き出し用の 60 秒では足りない（途中で切ると、監査は残ったのにファイルが手元に無い、になる）。</p>
 */
export const HONNIN_BULK_DAY_TIMEOUT_MS = 300_000;

export interface BulkDayRequest {
  /** YYYY-MM-DD */
  date: string;
  format: BulkFormat;
  /** 1 回のまとめ落としごとの UUID。やり直し・残りの日も同じ値（記録が 1 行にまとまる） */
  batchId: string;
  /** その回の期間と予定ファイル数（記録に出すためだけ） */
  from: string;
  to: string;
  files: number;
}

export const honninBulkApi = {
  plan: (from: string, to: string) =>
    client.get<BulkPlan>('/legal-ledger/honnin-bulk/plan', { params: { from, to }, timeout: LONG_API_TIMEOUT_MS }),

  /** 作るたびに 1 枚ごとの監査が残るので POST（先読み・再送で監査を増やさない） */
  day: (req: BulkDayRequest) =>
    client.post<Blob>('/legal-ledger/honnin-bulk/day', null, {
      params: req, responseType: 'blob', timeout: HONNIN_BULK_DAY_TIMEOUT_MS,
    }),

  history: () => client.get<BulkHistoryRow[]>('/legal-ledger/honnin-bulk/history'),
};

/**
 * `responseType: 'blob'` の要求が断られると、後端の `{message}` も Blob で届く。
 * そのままでは {@link getApiErrorMessage} が読めず「競合しました」のような一般句になるので、
 * 先に中身を読んで本当の理由（「いま別のまとめ落としが動いています」等）を出す。
 */
export async function bulkErrorMessage(err: unknown, fallback: string): Promise<string> {
  if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
    try {
      const body = JSON.parse(await err.response.data.text()) as { message?: unknown };
      if (typeof body.message === 'string' && body.message.trim() !== '') return body.message;
    } catch {
      // JSON でない本文（nginx の 502 など）は下の一般の読み方へ
    }
    return getApiErrorMessage({ ...err, response: { ...err.response, data: undefined }, isAxiosError: true }, fallback);
  }
  return getApiErrorMessage(err, fallback);
}
