/**
 * 7 行を超えた取引の続き伝票 —— 何枚に・何行ずつに切るか（統括窗裁定: Web と同じ、大王 2026-09-23 の切り方）。
 * 正本は後端 util/SlipContinuationPlan.split。面板は断網でも同じ切り方で台帳・印刷表を分けるので同じ計算を持ち、
 * 後端のテスト表（SlipContinuationPlanTest の 1〜30 行）を直接読んで一致を縛る（continuation.test.ts）。
 *   枚数 p = ceil(n/7)。n < 5p なら前の各枚 5・最後に残り。n ≥ 5p なら各枚 5 に余りを 1 枚目から 7 まで足す
 */
export const ROWS_PER_SLIP = 7;
const PREFERRED_MIN_ROWS = 5;

export function continuationSizes(rows: number): number[] {
  if (rows <= 0) return [];
  const sheets = Math.ceil(rows / ROWS_PER_SLIP);
  if (rows < PREFERRED_MIN_ROWS * sheets) {
    return [...Array(sheets - 1).fill(PREFERRED_MIN_ROWS), rows - PREFERRED_MIN_ROWS * (sheets - 1)];
  }
  const sizes: number[] = Array(sheets).fill(PREFERRED_MIN_ROWS);
  let extra = rows - PREFERRED_MIN_ROWS * sheets;
  for (let i = 0; extra > 0; i++) {
    const add = Math.min(ROWS_PER_SLIP - PREFERRED_MIN_ROWS, extra);
    sizes[i] += add;
    extra -= add;
  }
  return sizes;
}

/** 保存前の一言（7 行までは空） */
export function splitNote(rows: number): string {
  const s = continuationSizes(rows);
  return s.length > 1 ? `${rows} 行あるので ${s.length} 枚に分けて保存します（${s.join('＋')} 行）` : '';
}
