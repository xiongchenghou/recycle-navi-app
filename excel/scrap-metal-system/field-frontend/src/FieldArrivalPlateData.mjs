// Plate choices and validation have one source: the PC order form. FIELD only
// adapts those exports for its presentation; it does not maintain a second list.
// Sources checked 2026-10-11, following Claude 2.2's 20:08:01 T4 decision:
// - plateValidation.ts owns the region set, frequent regions and valid class letters.
// - kanaTable.ts derives the PC row layout from that same valid-kana set.
// - plateSearch.ts owns search and the common fallback classes (source dated
//   2026-09-26 there); PC usePlateSuggestions uses these same fallbacks before /
//   after an unavailable /customers/plate-suggestions response.
// Batch 1 supplies no FIELD-qualified statistics fetcher, so absent parent
// plateSuggestions uses the shared PC constants, not current usage rankings or a
// copied FIELD list. Batch 2 still needs a qualified FIELD read contract for live
// shop-wide suggestions; do not reuse PC customer or counter-agent credentials.
import { PLATE_REGIONS, VALID_PLATE_CLASS_LETTERS, filterPlateClass } from './pcShared/plateValidation.ts';
import { KANA_ROWS } from './pcShared/kanaTable.ts';
import { searchRegions, rankPlateSuggestions, PLATE_ENTRY_SUGGESTION_LIMITS } from './pcShared/plateSearch.ts';
export { KANA_ROWS as plateKanaRows, VALID_PLATE_CLASS_LETTERS, filterPlateClass, searchRegions, rankPlateSuggestions, PLATE_ENTRY_SUGGESTION_LIMITS };
export const allPlateRegions = [...new Set(PLATE_REGIONS.flatMap(group => group.regions))];
export function appendPlateClass(current, key) {
  const value = String(current || '');
  if (value.length >= 3 || (!value && !/^[0-9]$/.test(key))) return value;
  return filterPlateClass(value + key);
}
// 分類番号「よく使う」 on the FIELD plate page: the fixed list 大王 chose on 2026-10-11 (D window, v19), ascending,
// shown 5 × 5 in both orientations. This constant is the only place it is written; anything else is typed on the keypad.
// (Not a usage ranking and not the PC's 12/18 fallback.)
export const T4_PLATE_CLASSES = Object.freeze(['100','130','300','301','302','330','400','401','403','405','430','431','432','433','480','481','483','484','502','503','530','580','581','583','584']);
