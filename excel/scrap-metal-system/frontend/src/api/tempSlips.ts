import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';

/**
 * 一時計量票（正式な伝票ではない計量の紙・大王 2026-10-05）。
 *
 * <p>後端 {@code TempWeighSlipController}（{@code /temp-slips}）の契約の写し。<b>正式伝票・現金・台帳・正式番号には触れない</b>。
 * 正味・金額・税額・合計は<b>サーバーが正式伝票と同じ計算で出す</b>（ここでは受け取った値を表示するだけ。
 * 金額・正味・行ごとの税区分は送っても捨てられる）。</p>
 *
 * <p>⚠️ Jackson は {@code null} の項目を書き出さない。<b>「単価が無い」は項目ごと無い</b>ので、型はすべて任意（{@code ?}）。
 * 単価 {@code 0} は有効な値（項目が在って値が 0）で、空とは別物。</p>
 */

export type TempSlipType = 'PURCHASE' | 'SALE';
export type TempSlipStatus = 'ISSUED' | 'CONVERTED' | 'VOID';

/** 発行リクエストの 1 行。単価が空なら {@code unitPrice} を付けない（0 を送ると「単価 0」になる） */
export interface TempSlipRequestItem {
  productName: string;
  grossWeight: number;
  emptyWeight?: number;
  dustRate?: number;
  weightDeduction?: number;
  unitPrice?: number;
  unit?: string;
}

export interface TempSlipRequest {
  /** 1 回の押下ごとの鍵。同じ鍵・同じ内容の再送は元の番号を返す */
  clientRequestId: string;
  slipType: TempSlipType;
  customerName?: string;
  plateNo?: string;
  /** 販売のみ（整単の税区分）。仕入では送らない */
  salePriceTaxMode?: 'EXCL' | 'INCL';
  /** 販売のみ（%）。仕入では送らない */
  taxRate?: number;
}

export interface TempSlipRequestBody extends TempSlipRequest {
  items: TempSlipRequestItem[];
}

export interface TempSlipIssued {
  id: number;
  tempNo: number;
  /** 「仮No. 0042」 */
  tempNoLabel: string;
  /** 同じ鍵の再送（新しい番号は取っていない） */
  replay: boolean;
}

/** 詳細にだけ入る冻結済みの 1 行 */
export interface TempSlipItem {
  productName: string;
  grossWeight: number;
  emptyWeight?: number;
  dustRate?: number;
  dustDeduction?: number;
  weightDeduction?: number;
  netWeight: number;
  /** 無ければ「単価が空」（0 は有効な単価） */
  unitPrice?: number;
  amount?: number;
  unit?: string;
}

export interface TempSlipView {
  id: number;
  tempNo: number;
  tempNoLabel: string;
  status: TempSlipStatus;
  slipType: TempSlipType;
  itemSummary: string;
  /** 正味の合計（kg） */
  totalWeight: number;
  /** 全行に単価があるときだけ入る */
  totalAmount?: number;
  taxAmount?: number;
  priceComplete: boolean;
  salePriceTaxMode?: 'EXCL' | 'INCL';
  taxRate?: number;
  customerName?: string;
  plateNo?: string;
  operatorName?: string;
  /** "2026-10-05T14:32:00" */
  issuedAt: string;
  printCount: number;
  convertedSlipId?: number;
  /** 転記先の正式伝票の番号（一覧にも出る。引けなければ無い） */
  convertedSlipNo?: number;
  /** "2026-10-06T09:12:00" */
  convertedAt?: string;
  /** AUTO_LINK＝開単の保存後に自動／MANUAL＝手で転記済みにした */
  convertSource?: 'AUTO_LINK' | 'MANUAL';
  /** 詳細（GET /temp-slips/{id}）のときだけ */
  items?: TempSlipItem[];
}

export interface TempSlipPage {
  items: TempSlipView[];
  total: number;
  page: number;
  size: number;
}

export const tempSlipApi = {
  /** 発行（201）。同じ鍵の再送は 200 で元の番号 */
  issue: (body: TempSlipRequestBody) => client.post<TempSlipIssued>('/temp-slips', body),

  list: (status: TempSlipStatus = 'ISSUED', page = 1, size = 50) =>
    client.get<TempSlipPage>('/temp-slips', { params: { status, page, size } }),

  get: (id: number) => client.get<TempSlipView>(`/temp-slips/${id}`),

  /** 印刷用 PDF。ここで初めて印刷回数が増える */
  print: (id: number) => client.post<Blob>(`/temp-slips/${id}/print`, null, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),

  /** 正式な開単が保存できた後の関連づけ（冪等）。manual=true は手での転記済み */
  link: (id: number, slipId: number, manual = false) =>
    client.post<TempSlipView>(`/temp-slips/${id}/link`, { slipId, manual }),

  voidSlip: (id: number, reason: string) =>
    client.post<TempSlipView>(`/temp-slips/${id}/void`, { reason }),
};
