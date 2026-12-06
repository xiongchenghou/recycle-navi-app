import { describe, expect, it } from 'vitest';
import { chooseManualTile, columnHeightAt, layoutFitsAt, makeFits, type FitInputs } from './productSelectorManualFit';
import { moveItem } from './productSelectorManualLayout';

const CAT: Record<number, string> = { 1: 'A', 2: 'A', 3: 'B', 4: 'B', 5: 'A' };
const inputs: FitInputs = {
  catOf: (id) => CAT[id],
  naturalOf: (id) => (id === 2 ? 50 : 30), // 2 だけ内容が高い（折り返し）
  chromeOf: () => 20,
  tileGap: 6,
  blockGap: 10,
};

describe('列の高さ（自動配置と同じ式）', () => {
  it('run ごとに chrome＋Σmax(段,natural)＋札間の隙間、run 間は blockGap', () => {
    // A(1,2) | B(3)  at tile 40: A = 20 + max(40,30)+max(40,50) + 6 = 116 ／ B = 20 + 40 = 60 ／ + 10
    expect(columnHeightAt([1, 2, 3], 40, inputs)).toBe(116 + 10 + 60);
    expect(columnHeightAt([], 40, inputs)).toBe(0);
  });
  it('同じ分類が離れて 2 度出たら run は 2 つ（chrome も 2 回）', () => {
    expect(columnHeightAt([1, 3, 5], 40, inputs)).toBe((20 + 40) + 10 + (20 + 40) + 10 + (20 + 40));
  });
  it('測れていない札・分類があれば null（知らない高さで「入る」と言わない）', () => {
    expect(columnHeightAt([1], 40, { ...inputs, naturalOf: () => undefined })).toBeNull();
    expect(columnHeightAt([1], 40, { ...inputs, chromeOf: () => undefined })).toBeNull();
  });
});

describe('段の選び（入る中でいちばん大きい）', () => {
  const layout = { cols: [[1, 2], [3, 4, 5]] };
  it('大きい段から試し、入った最初を採る', () => {
    const plan = chooseManualTile(layout, [100, 60, 40], 250, inputs);
    expect(plan).toEqual({ tile: 60, overflowing: false, unmeasured: false }); // 列 1 は 60 で 236、100 では 356
    expect(layoutFitsAt(layout, 60, 250, inputs)).toBe(true);
    expect(layoutFitsAt(layout, 100, 250, inputs)).toBe(false);
  });
  it('🔴 最小の段でも入らなければ overflowing（最小の段を返す）', () => {
    expect(chooseManualTile(layout, [100, 60, 40], 90, inputs)).toEqual({ tile: 40, overflowing: true, unmeasured: false });
  });
  it('測定値が無ければ unmeasured（段は決めない）', () => {
    expect(chooseManualTile(layout, [100, 40], 500, { ...inputs, naturalOf: () => undefined }).unmeasured).toBe(true);
  });
});

describe('移動の「入るか」判定', () => {
  it('🔴 固定した段・容量で満杯の列へ入れると、順送りされる', () => {
    const fits = makeFits(40, 130, inputs); // 1 列に A(1,2)=116 までしか入らない
    const r = moveItem({ cols: [[1, 2], [3], []] }, 5, 0, 0, fits);
    // 列 0 は [5,1] までしか入らず 2 が列 1 へ → 列 1 が [2,3] で溢れ 3 が列 2 へ（連鎖）
    expect(r!.cols).toEqual([[5, 1], [2], [3]]);
    expect(moveItem({ cols: [[1, 2], [3, 4]] }, 5, 0, 0, fits)).toBeNull(); // 最後の列に入らない
  });
});
