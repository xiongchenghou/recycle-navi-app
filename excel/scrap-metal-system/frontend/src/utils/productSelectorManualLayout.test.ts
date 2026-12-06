import { describe, expect, it } from 'vitest';
import {
  boundariesOf, isCompleteLayout, layoutFromColumns, moveBlock, moveItem, placeAtCategoryHead, reconcileLayout,
  restoreNear, runsOfColumns, snapToBoundary, withCats, type CategoryOf, type FitsFn, type ManualLayout,
} from './productSelectorManualLayout';

// 1〜3＝鉄、4〜5＝銅、6〜9＝アルミ
const CAT: Record<number, string> = { 1: '鉄', 2: '鉄', 3: '鉄', 4: '銅', 5: '銅', 6: 'ア', 7: 'ア', 8: 'ア', 9: 'ア' };
const catOf: CategoryOf = (id) => CAT[id];
/** 1 列に最大 n 個まで入る */
const cap = (n: number): FitsFn => (col) => col.length <= n;
const L = (...cols: number[][]): ManualLayout => ({ cols });

describe('layoutFromColumns — 自動配置を出発点へ', () => {
  it('段（from/to）を id の列へ起こす。割れた分類も同じ並びのまま', () => {
    const items = { 鉄: [{ id: 1 }, { id: 2 }, { id: 3 }], 銅: [{ id: 4 }, { id: 5 }] };
    const l = layoutFromColumns(
      [[{ key: '鉄', from: 0, to: 2 }], [{ key: '鉄', from: 2, to: 3 }, { key: '銅', from: 0, to: 2 }]],
      (k) => items[k as '鉄' | '銅']
    );
    expect(l.cols).toEqual([[1, 2], [3, 4, 5]]);
  });
});

describe('reconcileLayout — 新しい品目は最短の列の末尾へ', () => {
  it('🔴 載っていない品目は最短の列へ（同数なら左）。居なくなった品目と重複は除く', () => {
    const l = reconcileLayout(L([1, 2, 3], [4], [5, 6]), [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(l.cols).toEqual([[1, 2, 3], [4, 7, 8], [5, 6]]); // 7→最短（列 2・1 個）、8→列 2 が 2 個＝列 3 と同数で左
    const gone = reconcileLayout(L([1, 99], [2, 2]), [1, 2]);
    expect(gone.cols).toEqual([[1], [2]]);
    expect(isCompleteLayout(l, [1, 2, 3, 4, 5, 6, 7, 8])).toBe(true);
  });
  it('列が 0 本なら 1 本に全部', () => {
    expect(reconcileLayout(L(), [1, 2]).cols).toEqual([[1, 2]]);
  });
});

describe('runsOfColumns — 見出しは並びから算出（保存しない）', () => {
  it('列頭の分類・同じ分類の再登場は「続き」。左の列に出た分類が次の列の頭でも続き', () => {
    const runs = runsOfColumns(L([1, 2, 4, 1 + 100], [3, 4 + 0, 6]), (id) => (id === 101 ? '鉄' : CAT[id]));
    // 列 0: 鉄(1,2) 銅(4) 鉄(101)=続き ／ 列 1: 鉄(3)=続き 銅(4)=続き ア(6)
    expect(runs[0].map((r) => [r.cat, r.ids, r.continued])).toEqual([['鉄', [1, 2], false], ['銅', [4], false], ['鉄', [101], true]]);
    expect(runs[1].map((r) => [r.cat, r.continued])).toEqual([['鉄', true], ['銅', true], ['ア', false]]);
  });
});

describe('moveItem', () => {
  it('同じ列の中・別の列へ動かせる（空きがあるとき）', () => {
    const base = L([1, 2, 3], [4, 5], [6, 7]);
    expect(moveItem(base, 3, 0, 0, cap(4))!.cols).toEqual([[3, 1, 2], [4, 5], [6, 7]]);
    expect(moveItem(base, 1, 1, 1, cap(4))!.cols).toEqual([[2, 3], [4, 1, 5], [6, 7]]);
  });
  it('🔴 満杯の列へ入れると最後の 1 つが次の列の頭へ順送り（連鎖）', () => {
    const base = L([1, 2, 3], [4, 5, 6], [7, 8]);
    const r = moveItem(base, 9, 0, 0, cap(3)); // 9 は載っていないが入れる扱い（＝新規）
    expect(r!.cols).toEqual([[9, 1, 2], [3, 4, 5], [6, 7, 8]]);
  });
  it('🔴 最後の列でも入らなければ null（飛び戻し）', () => {
    const full = L([1, 2], [3, 4], [5, 6]);
    expect(moveItem(full, 7, 0, 0, cap(2))).toBeNull();
  });
  it('入るところなら元の列から抜く（順送りの対象にならない）。品目は増減しない', () => {
    const base = L([1, 2, 3], [4, 5, 6]);
    const r = moveItem(base, 6, 0, 3, cap(3))!;
    // 6 を列 0 の末尾へ → 溢れた 6 が次の列の頭へ戻ってくる（元の列から抜いたあとに数える）
    expect(r.cols).toEqual([[1, 2, 3], [6, 4, 5]]);
    expect(isCompleteLayout(r, [1, 2, 3, 4, 5, 6])).toBe(true);
  });
  it('範囲外の列は null', () => {
    expect(moveItem(L([1]), 1, 3, 0, cap(9))).toBeNull();
  });
});

describe('moveBlock — 大分類を丸ごと（列をまたいだ続きも一緒）', () => {
  it('鉄の全品目（2 つの列に割れていても）を境目へ集める', () => {
    const base = L([1, 2, 4], [3, 5, 6, 7]); // 鉄が列 0 と列 1 に割れている
    const r = moveBlock(base, '鉄', 1, 0, catOf, cap(6))!;
    expect(r.cols).toEqual([[4], [1, 2, 3, 5, 6, 7]]);
    expect(isCompleteLayout(r, [1, 2, 3, 4, 5, 6, 7])).toBe(true);
  });
  it('🔴 落とし先は分類と分類の境目だけ。品目の途中なら近い境目へ寄る', () => {
    const base = L([4, 5, 6, 7, 8]); // 銅(4,5) ア(6,7,8)
    expect(boundariesOf([4, 5, 6, 7, 8], catOf)).toEqual([0, 2, 5]);
    expect(snapToBoundary([4, 5, 6, 7, 8], 3, catOf)).toBe(2); // 3 は 2 と 5 の間 → 近い 2（同距離は手前）
    const r = moveBlock(L([4, 5, 6, 7, 8], [1]), '鉄', 0, 3, catOf, cap(9))!;
    expect(r.cols[0]).toEqual([4, 5, 1, 6, 7, 8]); // 4,5 | 1 | 6,7,8 — 3 の位置（ア の途中）ではなく境目 2 へ
    void base;
  });
  it('満杯なら順送り・入らなければ null。存在しない分類も null', () => {
    const base = L([1, 2, 3], [4, 5]);
    const r = moveBlock(base, '銅', 0, 0, catOf, cap(3))!;
    expect(r.cols).toEqual([[4, 5, 1], [2, 3]]);
    expect(moveBlock(L([1, 2], [3]), '銅', 0, 0, catOf, cap(3))).toBeNull(); // 銅が居ない
    expect(moveBlock(L([4, 5, 6], [7, 8, 9]), 'ア', 0, 0, catOf, cap(2))).toBeNull(); // 6 個が 2+2 に入らない
  });
});

describe('右の列へ動かす（穴を左へ詰めてから入れ直す）', () => {
  // 一画面いっぱいに平均分された配置: 各列ちょうど 3 個で満杯
  const tight = L([1, 2, 3], [4, 5, 6], [7, 8, 9]);
  it('🔴 満杯の配置でも、右の列へ動かせる（以前は順送りが最後の列で溢れて拒否された）', () => {
    const r = moveItem(tight, 1, 2, 0, cap(3));
    expect(r).not.toBeNull();
    expect(r!.cols.map((c) => c.length)).toEqual([3, 3, 3]); // 個数は変わらない
    expect(r!.cols[2][0]).toBe(1); // 狙った位置に入る
    expect(r!.cols.flat().sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(r!.cols[0]).toEqual([2, 3, 4]); // 穴へ右の列の先頭が詰まる（読む順序は保たれる）
  });
  it('左へ動かすのは従来どおり（元の列の穴が受け止める）', () => {
    const r = moveItem(tight, 9, 0, 0, cap(3))!;
    expect(r.cols).toEqual([[9, 1, 2], [3, 4, 5], [6, 7, 8]]);
  });
  it('それでも入らないときは null（本当に余白が無い）', () => {
    expect(moveItem(tight, 1, 2, 0, cap(2))).toBeNull();
  });
  it('🔴 大分類も右の列へ動かせる（分類ぶんの穴を詰める）', () => {
    // 鉄(1,2,3) | 銅(4,5)+ア(6) | ア(7,8,9)  — 各列 3 で満杯
    const base = L([1, 2, 3], [4, 5, 6], [7, 8, 9]);
    const r = moveBlock(base, '鉄', 2, 3, catOf, cap(3));
    expect(r).not.toBeNull();
    expect(r!.cols.flat().sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(r!.cols.map((c) => c.length)).toEqual([3, 3, 3]);
    expect(r!.cols[2].slice(-3)).toEqual([1, 2, 3]); // 鉄は丸ごと・連続で最後尾の境目へ
  });
});

describe('分類が変わったあと（保存した配置・D v6）', () => {
  it('🔴 保存後に分類が変わった品目は、古い位置に残さず新しい分類の最後の品目の直後へ移る', () => {
    // 保存時: 鉄(1,2,3) | 銅(4,5) | ア(6,7)。そのあと 2 の分類が 鉄→銅 に変わった
    const saved = withCats(L([1, 2, 3], [4, 5], [6, 7]), catOf);
    const now: CategoryOf = (id) => (id === 2 ? '銅' : CAT[id]);
    const r = reconcileLayout(saved, [1, 2, 3, 4, 5, 6, 7], now);
    expect(r.cols).toEqual([[1, 3], [4, 5, 2], [6, 7]]); // 2 は銅の最後(5)の直後
    expect(runsOfColumns(r, now)[0].map((x) => x.cat)).toEqual(['鉄']); // 古い列に孤立した見出しが残らない
  });
  it('新しい分類が配置に無ければ最短の列の末尾。分類が変わっていなければ何も動かさない', () => {
    const saved = withCats(L([1, 2, 3], [4, 5], [6, 7]), catOf);
    const now: CategoryOf = (id) => (id === 2 ? '新' : CAT[id]);
    expect(reconcileLayout(saved, [1, 2, 3, 4, 5, 6, 7], now).cols).toEqual([[1, 3, 2], [4, 5], [6, 7]]); // 抜いたあとの最短（同数は左）
    expect(reconcileLayout(saved, [1, 2, 3, 4, 5, 6, 7], catOf).cols).toEqual(saved.cols);
  });
  it('cats が無い古い保存は判定しない（動かさない）', () => {
    const old = L([1, 2, 3], [4, 5], [6, 7]);
    const now: CategoryOf = (id) => (id === 2 ? '銅' : CAT[id]);
    expect(reconcileLayout(old, [1, 2, 3, 4, 5, 6, 7], now).cols).toEqual(old.cols);
  });
  it('移動しても cats は引き継がれる', () => {
    const saved = withCats(L([1, 2, 3], [4, 5], [6, 7]), catOf);
    expect(moveItem(saved, 7, 0, 0, cap(9))!.cats).toEqual(saved.cats);
  });
});

describe('placeAtCategoryHead / restoreNear — 「未確定」の置き場所と元に戻す', () => {
  const base = L([1, 2], [4, 5], [6, 7]);
  it('🔴 指定の分類の先頭へ置く（確認中の未確定）。品目は増減しない', () => {
    const r = placeAtCategoryHead(base, 1, '銅', catOf, cap(9))!;
    expect(r.cols).toEqual([[2], [1, 4, 5], [6, 7]]);
    expect(isCompleteLayout(r, [1, 2, 4, 5, 6, 7])).toBe(true);
  });
  it('その分類が配置に無ければ最短の列の末尾。入らなければ null', () => {
    expect(placeAtCategoryHead(base, 1, '新', catOf, cap(9))!.cols.flat()).toContain(1);
    expect(placeAtCategoryHead(L([1, 2], [4, 5]), 1, '銅', catOf, () => false)).toBeNull();
  });
  it('🔴 平均分で満杯でも、右の列の分類へ付け替えられる（元の列の穴を右の先頭で詰める・2026-10-10 実測で確認すら出なかった）', () => {
    const r = placeAtCategoryHead(L([1, 2], [4, 5]), 1, '銅', catOf, cap(2));
    expect(r).not.toBeNull();
    expect(r!.cols.map((c) => c.length)).toEqual([2, 2]);
    expect(r!.cols.flat().sort()).toEqual([1, 2, 4, 5]);
    expect(r!.cols[1][0]).toBe(1); // 銅の先頭へ
  });
  it('🔴 元に戻す: 元の「次の隣」の手前へ。次が居なければ「前の隣」の後ろへ。どちらも居なければ最短の列', () => {
    const moved = L([2], [1, 4, 5], [6, 7]);
    expect(restoreNear(moved, 1, { prev: null, next: 2 }, cap(9))!.cols).toEqual([[1, 2], [4, 5], [6, 7]]);
    expect(restoreNear(moved, 1, { prev: 2, next: 99 }, cap(9))!.cols).toEqual([[2, 1], [4, 5], [6, 7]]);
    expect(restoreNear(moved, 1, {}, cap(9))!.cols.flat().sort()).toEqual([1, 2, 4, 5, 6, 7]);
  });
});
