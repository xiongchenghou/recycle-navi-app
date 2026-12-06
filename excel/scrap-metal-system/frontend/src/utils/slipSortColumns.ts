/**
 * 取引履歴で**サーバ側に並べ替えを頼める**列。
 *
 * <h3>⚠️ 後端と 1 対 1 で対応させること</h3>
 * 対になるのは `SlipService.applySlipSortOrder`（backend）のホワイトリスト。
 * **片方だけに足すと「押しても並ばない矢印」になる** — 後端は未知のキーを
 * 既定（取引日時 降順）へ黙って落とすので、画面は矢印を出すのに順序が変わらない。
 * 取引区分の列を足したときに実際にそうなった。
 *
 * <h3>なぜサーバ側で並べるのか</h3>
 * ページングがサーバ側なので、取得後に画面で並べ替えると**「切片の並び替え」**になり
 * 「並び替えの切片」にならない。全期間 35,945 件で金額降順にしても
 * 先頭が ¥127,912 だった（全体の最大は ¥314,996,500）。大王の指摘 2026-08-11。
 *
 * <h3>ここに入れない 2 列</h3>
 * - **取引回数**（`customerSeq`）… `slips` の列ではなく、ページ取得後に
 *   後端が `enrichSequences` で後置充填する派生値
 * - **顧客区分**（`customerCategory`）… 同じく後置充填（`enrichCustomerCategory`）。
 *   元は顧客マスタの社名・登録番号だが、判定は `CustomerCategoryResolver` に
 *   一本化されているので、SQL 側に同じ推定をもう一度書くと必ず食い違う
 *
 * どちらも並べ替えより絞り込み向きの軸。大王の裁定（2026-08-14）で対象外にした。
 */
export type SlipSortKey =
  | 'slipNo'
  | 'transactionDate'
  | 'plateNo'
  | 'customerName'
  | 'slipType'
  | 'operatorName'
  | 'totalAmount'
  | 'status';

export const SLIP_SORTABLE_KEYS: ReadonlySet<string> = new Set<SlipSortKey>([
  'slipNo',
  'transactionDate',
  'plateNo',
  'customerName',
  'slipType',
  'operatorName',
  'totalAmount',
  'status',
]);

/** その列を押したとき最初に向く方向。金額だけは「大きい順から見たい」が既定 */
export function initialSortDir(key: string): 'asc' | 'desc' {
  return key === 'totalAmount' ? 'desc' : 'asc';
}
