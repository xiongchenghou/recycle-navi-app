/**
 * 車号の候補（大窓）。大王 11-19「哪怕只有一个，你也得先让我确定点这一个」:
 * 1 人でも候補を出し、最初はだれも光らせない。↓/↑ で光らせて Enter か、クリックで選ぶ（Web の CustomerSearchDropdown と同じ:
 * highlightIdx の初期値は null・selectHighlighted は null なら何もしない）。
 */
export type Dir = 'down' | 'up';

/** 照会の結果をどう見せるか（0 件は候補を出さない＝新客として名前を打つ） */
export function plateOutcome(hits: number): 'cands' | 'none' {
  return hits > 0 ? 'cands' : 'none';
}

/** ↓↑ の後に光る行。n＝行数（客＋「新しいお客様」行）。光っていなければ ↓＝先頭・↑＝末尾 */
export function candMove(idx: number | null, dir: Dir, n: number): number {
  if (idx === null) return dir === 'down' ? 0 : n - 1;
  return (idx + (dir === 'down' ? 1 : n - 1)) % n;
}

/** Enter で選ぶ行（光っていなければ null＝何もしない） */
export function candEnter(idx: number | null): number | null {
  return idx;
}

export const PLATE_CANDS_HINT = (n: number) => `${n} 人該当・クリックか ↓ で選んで Enter`;
