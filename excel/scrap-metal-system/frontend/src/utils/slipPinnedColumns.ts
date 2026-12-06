/**
 * 明細表の右端に釘付けする列（大王 2026-11-08 問答卡「金额钉在右边（推荐）」）。
 *
 * <p>表が窓より広い（1366 幅で 24px・1100 幅で 153px）と横に巻く。巻いても<b>金額と行末の「消す」は
 * 右に見えたまま</b>にする —— 目で追うのは金額だから。位置は CSS の `position: sticky`、
 * ここは「右から何 px か」と「左の影を出すか」の判断だけを持つ（JSX に条件を書かない・並行窓口の作法⑦）。</p>
 *
 * <p>影は<b>下に隠れている物があるときだけ</b>出す。右端まで巻き切った（または巻く必要が無い）なら、
 * 金額は本来の位置に居て下に何も無い。影は box-shadow なので、出ても消えても他は 1px も動かない（裁定 111）。</p>
 */

/** 釘付けする列の id（予算書 `SLIP_ITEM_COLUMNS` の id と同じ）。右から並ぶ順の逆 */
export const PINNED_COLUMN_IDS = ['amount', 'clear'] as const;
export type PinnedColumnId = typeof PINNED_COLUMN_IDS[number];

/**
 * 右端からの距離（px）。行末の「消す」は 0、金額はその右隣の幅ぶん。
 * 幅は `scaledColumnWidths()` の値（消す列は字号で縮めない列）。
 */
export function pinnedRightPx(id: PinnedColumnId, widths: Readonly<Record<string, number>>): number {
  if (id === 'clear') return 0;
  const clear = widths.clear;
  // 描画の途中で投げると開単の画面ごと落ちる（営業を止めない）。幅が無ければ予算書の 32px で描く。
  // id の食い違い自体は slipPinnedColumns.test.ts が予算書と突き合わせて止める
  return Number.isFinite(clear) ? clear : 32;
}

/**
 * 金額の左に影を出すか。右に巻き残しがある（＝金額の下に別の列が潜っている）ときだけ true。
 * 小数の巻き位置（拡大率）で 1px 未満の誤差が出るので 1px の遊びを持つ。
 */
export function pinShadowVisible(scrollLeft: number, clientWidth: number, scrollWidth: number): boolean {
  return scrollLeft + clientWidth < scrollWidth - 1;
}
