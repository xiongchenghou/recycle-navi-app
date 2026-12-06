/**
 * 外場の明細の 3 列（皮重・ダスト・重量引。大王 11-07 問答卡「照这版做」・草稿 5VzsJeSzRY3JqpDN3tJqqi・163 の「調整」1 格を覆す）。
 * 判断はここに置く（JSX に埋めない）。0 は書かない（空の枠）—— 入っているように見せない。
 */
import { formatKg, type FieldRow } from './fieldModel';
import { isKgDustRate } from './fieldWeightPad';

export interface FieldDustCell {
  /** 上の段 26 字。率「5%」／重さ「59.0」 */
  top: string;
  /** 下の段 14 字。率なら引く kg「−59.0」、重さなら「kg」（下の字で見分ける） */
  sub: string | null;
}

/** ダストの格。何も引いていなければ null。dustKgMode: 鍵盤を kg で打っている間（率の桁に関わらず kg だけ見せる） */
export function fieldDustCell(row: Pick<FieldRow, 'dustRate'>, dustKg: number, dustKgMode: boolean | null): FieldDustCell | null {
  const rate = row.dustRate.trim();
  const hasRate = rate !== '' && Number.isFinite(Number(rate)) && Number(rate) !== 0;
  if (!hasRate && !(dustKg > 0)) return null;
  if (dustKgMode ?? isKgDustRate(row.dustRate)) return { top: formatKg(dustKg), sub: 'kg' };
  return { top: `${rate}%`, sub: dustKg > 0 ? `−${formatKg(dustKg)}` : null };
}

/**
 * 「▸ 引く」の格（手套版: 皮重・ダスト・重量引を 1 格に畳む・D 草稿 KhBhxsTwDTxJV5ApcJZmxm）。引いた合計 kg —— 何も引いていなければ null（0 は書かない）。
 * dustKg は行の計算（rowWeights）の値を渡す。小数は 2 桁へ丸める（足し算の誤差を見せない）
 */
export function fieldDeductKg(row: Pick<FieldRow, 'tare' | 'deduction'>, dustKg: number): number | null {
  const n = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
  const total = Math.round((n(row.tare) + (dustKg > 0 ? dustKg : 0) + n(row.deduction)) * 100) / 100;
  return total > 0 ? total : null;
}
