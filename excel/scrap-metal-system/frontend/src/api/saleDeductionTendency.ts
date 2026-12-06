import client from './client';

/** 売鉄 G「買主の引き方」（裁定 282〔仮番〕）の 1 品名。count が 0 なら median・max は null */
export interface DeductionTendencyProduct {
  name: string;
  count: number;
  median: number | null;
  max: number | null;
  /** 20% を超える（またはマイナスの）ので数えなかった行 */
  excluded: number;
}

export interface DeductionTendencyResult {
  /** この買主の行が 1 つでもあるか（品名を問わず）。false なら「この買主の記録はまだありません」 */
  buyerKnown: boolean;
  /** 聞いた品名の順 */
  products: DeductionTendencyProduct[];
  excelRows: number;
  systemRows: number;
}

export interface DeductionTendencyQuery {
  customerId: number | null;
  /** customerId の無い組だけ使う */
  buyer: string;
  /** この日（YYYY-MM-DD）より前だけを数える */
  before: string;
  products: string[];
}

/** 買主の札の下 2 行（草稿 G）。products は回数の多い順に最大 2 品（数えた回が 1 回以上だけ）・name は一番多い書き方 */
export interface BuyerDeductionTendency {
  customerId: number;
  buyerKnown: boolean;
  products: DeductionTendencyProduct[];
}

/** 後端が一度に受ける買主の数（{@code SaleDeductionTendencyService.MAX_BUYERS}） */
export const MAX_TENDENCY_BUYERS = 200;

export const saleDeductionTendencyApi = {
  get: (q: DeductionTendencyQuery) => {
    // 品名は 1 つずつ同じ名前の引数で送る（axios の既定 products[]= は後端が読めない）
    const params = new URLSearchParams();
    if (q.customerId != null) params.set('customerId', String(q.customerId));
    else params.set('buyer', q.buyer);
    params.set('before', q.before);
    for (const p of q.products) params.append('products', p);
    return client.get<DeductionTendencyResult>('/sales-records/inspection/deduction-tendency', { params });
  },
  buyers: (customerIds: number[], before: string) => {
    const params = new URLSearchParams();
    for (const id of customerIds) params.append('customerIds', String(id));
    params.set('before', before);
    return client.get<BuyerDeductionTendency[]>('/sales-records/inspection/deduction-tendency/buyers', { params });
  },
};
