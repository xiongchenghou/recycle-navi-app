import type { Customer } from '../types';
import { PLATE_REGIONS, validatePlateClass, validatePlateKana } from './plateValidation';

export type CustomerPlateFilter = Partial<Pick<Customer, 'plateNo' | 'plateRegion' | 'plateClass' | 'plateKana'>>;
const regions = new Set(PLATE_REGIONS.flatMap(group => group.regions));
const clean = (value: string | null | undefined) => value?.normalize('NFKC').trim() ?? '';
const knownRegion = (value: string) => regions.has(value);
// One/two classification characters can still be an unfinished three-character input.
const knownClass = (value: string) => value.length === 3 && validatePlateClass(value) === null;
const knownKana = (value: string) => value.length === 1 && validatePlateKana(value) === null;

export type PlateDetailStanding = 'match' | 'unknown' | 'mismatch';

/**
 * 🔴 車牌詳細（地名・分類番号・かな）で候補を 3 段に分ける（大王 2026-10-13 問答卡「照这个做」・草図 WVs79ovhrw3YKdA9xTKJEF）。
 * <ul>
 *   <li>match: 入れた項目のうち 1 つ以上が登録と一致し、食い違いが無い → 一番上</li>
 *   <li>unknown: 登録が無い（本番は 3 号の客 28 人中 27 人）→ 消さずに中段（元の並びのまま）</li>
 *   <li>mismatch: 登録があって食い違う（別の車）→ 畳む（押せば見える）</li>
 * </ul>
 * 比べる登録は、档案の車号がこの車号なら档案の詳細、違えば（この車号で伝票を切った客）その伝票の詳細。
 * 分類番号は 3 桁打ち終わるまで、かなは 1 字になるまで使わない（途中の入力で絞らない）。何も使える項目が無ければ全員 null。
 */
export function plateDetailStanding(customer: Customer, plate?: CustomerPlateFilter): PlateDetailStanding | null {
  if (!plate) return null;
  const no = clean(plate.plateNo);
  if (no === '0' || !/^[0-9]{1,4}$/.test(no)) return null;
  const entered = {
    region: knownRegion(clean(plate.plateRegion)) ? clean(plate.plateRegion) : '',
    cls: knownClass(clean(plate.plateClass).toUpperCase()) ? clean(plate.plateClass).toUpperCase() : '',
    kana: knownKana(clean(plate.plateKana)) ? clean(plate.plateKana) : '',
  };
  if (!entered.region && !entered.cls && !entered.kana) return null;
  const own = clean(customer.plateNo) === no;
  const fromSlip = !own && !!customer.slipPlateLastUsedAt;
  if (!own && !fromSlip) return 'unknown';
  // Legacy `region` is not plate evidence.
  const registered = {
    region: clean(own ? customer.plateRegion : customer.slipPlateRegion),
    cls: clean(own ? customer.plateClass : customer.slipPlateClass).toUpperCase(),
    kana: clean(own ? customer.plateKana : customer.slipPlateKana),
  };
  let matched = 0;
  const pairs: [string, string, (v: string) => boolean][] = [
    [entered.region, registered.region, knownRegion], [entered.cls, registered.cls, knownClass], [entered.kana, registered.kana, knownKana],
  ];
  for (const [want, have, known] of pairs) {
    if (!want || !known(have)) continue;
    if (want !== have) return 'mismatch';
    matched++;
  }
  return matched > 0 ? 'match' : 'unknown';
}

/** 一致 → 未登録 の順に並べ（各段は元の順のまま）、食い違いは別に返す（画面で畳む） */
export function partitionCustomerPlateDetails(customers: Customer[], plate?: CustomerPlateFilter):
  { ordered: Customer[]; mismatched: Customer[]; standing: Map<number, PlateDetailStanding> } {
  const standing = new Map<number, PlateDetailStanding>();
  const match: Customer[] = [];
  const rest: Customer[] = [];
  const mismatched: Customer[] = [];
  for (const c of customers) {
    const s = plateDetailStanding(c, plate);
    if (s) standing.set(c.id, s);
    if (s === 'match') match.push(c);
    else if (s === 'mismatch') mismatched.push(c);
    else rest.push(c);
  }
  return { ordered: [...match, ...rest], mismatched, standing };
}
