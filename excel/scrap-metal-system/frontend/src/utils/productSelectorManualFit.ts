import type { CategoryOf, FitsFn, ManualLayout } from './productSelectorManualLayout';
import { runsOfColumns } from './productSelectorManualLayout';

/**
 * 手で並べた配置の「高さ」の計算（測った札の高さから純計算 — 描き直さない）。
 *
 * 札 1 つの高さは `max(段, natural)`、分類のひと続き（run）の枠は分類ごとに測った chrome、
 * 札どうしは `tileGap`、run どうしは `blockGap`。自動配置（utils/productSelectorLayout.ts）と
 * **同じ式**で、同じ測定値を使う — 二つの高さの見積もりが食い違うと、自動では収まるのに
 * 手動では溢れる（またはその逆）が起きる。
 */
export interface FitInputs {
  catOf: CategoryOf;
  /** 札の内容だけの高さ。測れていなければ undefined */
  naturalOf: (id: number) => number | undefined;
  /** 分類の見出し帯＋内側の余白（札を除いた分）。測れていなければ undefined */
  chromeOf: (catKey: string) => number | undefined;
  tileGap: number;
  blockGap: number;
}

/** 1 列（id の並び）の高さ。測定値が欠けていれば `null`（呼ぶ側は「測れていない」として扱う） */
export function columnHeightAt(col: readonly number[], tile: number, inputs: FitInputs): number | null {
  if (col.length === 0) return 0;
  const runs = runsOfColumns({ cols: [col.slice()] }, inputs.catOf)[0];
  let total = 0;
  for (let r = 0; r < runs.length; r++) {
    const chrome = inputs.chromeOf(runs[r].cat);
    if (chrome === undefined) return null;
    let items = 0;
    for (const id of runs[r].ids) {
      const n = inputs.naturalOf(id);
      if (n === undefined) return null;
      items += Math.max(tile, n);
    }
    total += chrome + items + inputs.tileGap * (runs[r].ids.length - 1);
    if (r > 0) total += inputs.blockGap;
  }
  return total;
}

/** その段で全部の列が `capacity` に入るか。測れていなければ false */
export function layoutFitsAt(layout: ManualLayout, tile: number, capacity: number, inputs: FitInputs): boolean {
  return layout.cols.every((c) => {
    const h = columnHeightAt(c, tile, inputs);
    return h !== null && h <= capacity;
  });
}

export interface ManualTilePlan {
  tile: number;
  /** いちばん小さい段でも入らない（呼ぶ側は縦に溢れるのを許すか、列を増やす） */
  overflowing: boolean;
  /** 測定値が足りず計算できなかった */
  unmeasured: boolean;
}

/** 入る中でいちばん大きい段（`steps` は大きい順）。どれも入らなければ最小の段で overflowing */
export function chooseManualTile(
  layout: ManualLayout, steps: readonly number[], capacity: number, inputs: FitInputs
): ManualTilePlan {
  for (const tile of steps) {
    if (layout.cols.some((c) => columnHeightAt(c, tile, inputs) === null)) {
      return { tile: steps[steps.length - 1], overflowing: false, unmeasured: true };
    }
    if (layoutFitsAt(layout, tile, capacity, inputs)) return { tile, overflowing: false, unmeasured: false };
  }
  return { tile: steps[steps.length - 1], overflowing: true, unmeasured: false };
}

/** 呼び出し側の高さ（`tile` 固定）から、列が入るかの判定関数を作る（移動の順送り用） */
export function makeFits(tile: number, capacity: number, inputs: FitInputs): FitsFn {
  return (col) => {
    const h = columnHeightAt(col, tile, inputs);
    return h !== null && h <= capacity;
  };
}
