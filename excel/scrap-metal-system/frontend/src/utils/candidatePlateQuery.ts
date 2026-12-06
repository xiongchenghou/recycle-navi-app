import { PLATE_REGIONS, validatePlateClass, validatePlateKana } from './plateValidation';
import { candidateTextTokens } from './candidateTextFilter';

/**
 * 🔴 候補の絞り込み欄に打った車牌（地名・分類番号・かな）を読み取る（大王 2026-11-08 問答卡「照推荐全做」・D 稿 Mrdgkf9Pt9vsWNMXwdNwzR）。
 * <ul>
 *   <li>1 語が丸ごと「地名? 分類番号 3 桁? かな 1 字?」と読めたら車牌の語。続けて書いてよい（湘南330す・330す・湘南）</li>
 *   <li>車牌の語は<b>人を消さない</b>（並べるだけ・10-13 の 3 段）。名前・電話・住所の語は従来どおり消す</li>
 *   <li>分類番号は 3 桁ちょうど・0 始まりは無い（4 桁の「6137」・電話の頭「090」は文字で探す）</li>
 *   <li>かな 1 字だけの語も車牌として並べるだけ（名前の頭の 1 字かもしれないので消さない・次の字で名前に戻る）</li>
 *   <li>地名だけの語（足立・品川・横浜など名字や住所にもある）は、候補の名前・住所に含まれるなら文字として探す〔実装判断〕</li>
 *   <li>読み切れない語（湘南台）は文字のまま</li>
 * </ul>
 */
export interface PlateQueryParts {
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
}

const REGIONS_LONGEST_FIRST = [...new Set(PLATE_REGIONS.flatMap((g) => g.regions))]
  .map((r) => ({ raw: r, key: r.normalize('NFKC') }))
  .sort((a, b) => b.key.length - a.key.length);

export function parsePlateToken(token: string): PlateQueryParts | null {
  let rest = token.normalize('NFKC').replace(/[\s\u3000]+/gu, '');
  if (!rest) return null;
  const out: PlateQueryParts = {};
  const region = REGIONS_LONGEST_FIRST.find((r) => rest.startsWith(r.key));
  if (region) {
    out.plateRegion = region.raw;
    rest = rest.slice(region.key.length);
  }
  const cls = rest.slice(0, 3).toUpperCase();
  if (cls.length === 3 && !cls.startsWith('0') && validatePlateClass(cls) === null) {
    out.plateClass = cls;
    rest = rest.slice(3);
  }
  if (rest.length === 1 && validatePlateKana(rest) === null) {
    out.plateKana = rest;
    rest = '';
  }
  if (rest || (!out.plateRegion && !out.plateClass && !out.plateKana)) return null;
  return out;
}

export interface SplitCandidateQuery {
  /** 打っている途中の車牌（後の語が前の語を上書きする） */
  plate: PlateQueryParts;
  /** 車牌として読んだ語（確定したら欄から外す） */
  plateTokens: string[];
  /** 人を消す文字の語 */
  textTokens: string[];
}

export function splitCandidateQuery(
  query: string | null | undefined,
  opts: { nameContains?: (token: string) => boolean } = {},
): SplitCandidateQuery {
  const plate: PlateQueryParts = {};
  const plateTokens: string[] = [];
  const textTokens: string[] = [];
  for (const token of candidateTextTokens(query)) {
    const parsed = parsePlateToken(token);
    const regionOnly = !!parsed && !!parsed.plateRegion && !parsed.plateClass && !parsed.plateKana;
    if (!parsed || (regionOnly && opts.nameContains?.(token))) {
      textTokens.push(token);
      continue;
    }
    plateTokens.push(token);
    Object.assign(plate, parsed);
  }
  return { plate, plateTokens, textTokens };
}

/** 車牌の語を欄から外した残り（文字の語は打った順のまま・最後の空白は残す） */
export function stripPlateTokens(query: string, plateTokens: readonly string[]): string {
  if (plateTokens.length === 0) return query;
  const drop = new Set(plateTokens);
  const rest = candidateTextTokens(query).filter((t) => !drop.has(t));
  return rest.length > 0 ? `${rest.join(' ')} ` : '';
}

/** 本単の車牌詳細と違う項目だけ（無ければ null）。✕ で消した欄を打っていない項目で戻さない */
export function platePatchFrom(
  typed: PlateQueryParts,
  current: { plateRegion?: string | null; plateClass?: string | null; plateKana?: string | null },
): PlateQueryParts | null {
  const patch: PlateQueryParts = {};
  if (typed.plateRegion && typed.plateRegion !== (current.plateRegion ?? '')) patch.plateRegion = typed.plateRegion;
  if (typed.plateClass && typed.plateClass !== (current.plateClass ?? '')) patch.plateClass = typed.plateClass;
  if (typed.plateKana && typed.plateKana !== (current.plateKana ?? '')) patch.plateKana = typed.plateKana;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** 並べる条件 = 本単の車牌詳細の上に打っている途中の車牌を重ねたもの */
export function effectivePlateFilter<T extends { plateRegion?: string; plateClass?: string; plateKana?: string }>(
  slip: T | undefined,
  typed: PlateQueryParts,
): T | undefined {
  if (!slip) return slip;
  return {
    ...slip,
    ...(typed.plateRegion ? { plateRegion: typed.plateRegion } : {}),
    ...(typed.plateClass ? { plateClass: typed.plateClass } : {}),
    ...(typed.plateKana ? { plateKana: typed.plateKana } : {}),
  };
}
