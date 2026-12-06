/** ナンバープレート一連番号の桁数 */
export const PLATE_FULL_LENGTH = 4;

export type PlateSearchMode = 'exact' | 'prefix';

/**
 * 車号検索の口径を決める。
 *
 * exactOnly（伝票入力）は桁数によらず常に完全一致 —
 * 打った番号の客だけを出す。
 *
 * ⚠️ かつてここは「4桁未満は完全一致が必ず空になるので前方一致」という
 * 前提で書かれていたが、本番実測でこの前提は誤りだった：
 * 顧客 7245 件のうち 1812 件（25%）は車号が4桁未満（1桁だけで442件、
 * 2桁384件、3桁986件）。前方一致は LIMIT 20 を取引回数順で切るので、
 * 「車号がちょうどその番号」の客がむしろ候補から埋もれて出てこない。
 *
 * 前方一致は顧客の名寄せウィザード（重複客を探す画面）でのみ使う。
 */
export function resolvePlateSearchMode(sanitized: string, exactOnly: boolean): PlateSearchMode {
  if (exactOnly) return 'exact';
  return sanitized.length < PLATE_FULL_LENGTH ? 'prefix' : 'exact';
}
