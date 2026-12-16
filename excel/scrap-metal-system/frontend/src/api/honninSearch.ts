import type { AxiosProgressEvent } from 'axios';
import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import { HONNIN_BULK_DAY_TIMEOUT_MS } from './honninBulk';
import type { BulkFormat } from '../utils/honninBulk';
import type { SearchCriteria, SearchResult } from '../utils/honninSearch';
import type { HonninTotals } from '../utils/honninTotals';

/**
 * 本人確認書「探して選ぶ」（大王 2026-11-21）。全エンドポイント <b>ADMIN のみ</b>
 * （後端 `HonninKakuninSearchController`・入口は法定台帳の頁）。
 *
 * <p>探すたびに「誰が・いつ・どの種類の条件で・何件」を後端が記録する（値は記録しない・裁定 210）。
 * 条件に電話・生年月日が入るので、GET の URL に載せず POST の本文で送る（アクセスログに個人情報を残さない）。</p>
 */
export interface SearchFileRequest {
  slipIds: number[];
  format: BulkFormat;
  /** 1 回の「ダウンロード」ごとの UUID。分けたファイルは全部同じ値（記録が 1 行にまとまる） */
  batchId: string;
  part: number;
  parts: number;
}

export const honninSearchApi = {
  search: (criteria: SearchCriteria) =>
    client.post<SearchResult>('/legal-ledger/honnin-search', criteria, { timeout: LONG_API_TIMEOUT_MS }),

  /** 作るたびに 1 枚ごとの監査が残る */
  file: (req: SearchFileRequest, onDownloadProgress?: (e: AxiosProgressEvent) => void) =>
    client.post<Blob>('/legal-ledger/honnin-search/file', req, {
      responseType: 'blob', timeout: HONNIN_BULK_DAY_TIMEOUT_MS, onDownloadProgress,
    }),

  /** その伝票の合計（回数・重量・金額・品目別・月別）。出せない伝票は後端が数えない */
  totals: (slipIds: number[]) =>
    client.post<HonninTotals>('/legal-ledger/honnin-search/totals', { slipIds }, { timeout: LONG_API_TIMEOUT_MS }),

  /** 同じ合計の Excel。落とすたびに誰が・何件かが残る */
  totalsFile: (slipIds: number[], name?: string | null) =>
    client.post<Blob>('/legal-ledger/honnin-search/totals/file', { slipIds, name }, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
};
