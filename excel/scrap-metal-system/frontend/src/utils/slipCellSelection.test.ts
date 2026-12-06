import { describe, expect, it } from 'vitest';
import type { SlipFormItem } from '../types';
import {
  CELL_COLS, clampCellSelection, clearIfEdited, extendByKey, extendCellRange, moveFocus, selectCellRange, selectedCells,
  summarizeCellSelection, toggleCell,
} from './slipCellSelection';

const item = (over: Partial<SlipFormItem> = {}): SlipFormItem => ({
  amount: '', dustDeduction: '', dustRate: '', emptyWeight: '', grossWeight: '', netWeight: '', priceTaxMode: 'EXCL',
  productName: '', unitPrice: '', weightDeduction: '', ...over,
} as SlipFormItem);
const products = [{ name: '鉄', unit: 'kg' }, { name: '缶', unit: '個' }];

describe('列内セル選択の統計（見るだけ・store/保存/金額計算には触れない）', () => {
  const items = [item({ grossWeight: '100.5', unitPrice: '30' }), item({ grossWeight: '200', unitPrice: '34' }), item({ grossWeight: '', unitPrice: '40' }), item({ grossWeight: '49.5' })];

  it('同じ列は 合計・平均・個数。空のセルは個数に数えない（0.1+0.2 の浮動誤差も出さない）', () => {
    const sel = selectCellRange({ row: 0, col: 1 }, { row: 3, col: 1 });
    const s = summarizeCellSelection(items, sel, products);
    expect(s).toMatchObject({ cellCount: 4, numericCount: 3, sum: 350, avg: 116.67, unit: 'kg', countOnly: false });
    expect(summarizeCellSelection([item({ grossWeight: '0.1' }), item({ grossWeight: '0.2' })], selectCellRange({ row: 0, col: 1 }, { row: 1, col: 1 }), products).sum).toBe(0.3);
  });
  it('🔴 列をまたぐと個数だけ（単位が違うものを足さない）', () => {
    const s = summarizeCellSelection(items, selectCellRange({ row: 0, col: 1 }, { row: 1, col: 5 }), products);
    expect(s.countOnly).toBe(true);
    expect(s.sum).toBeNull();
    expect(s.numericCount).toBe(4);   // 総重量 2 + 単価 2
  });
  it('総重量の列で行の単位が混ざる（kg と 個）と個数だけ', () => {
    const mixed = [item({ productName: '鉄', grossWeight: '10' }), item({ productName: '缶', grossWeight: '3' })];
    const s = summarizeCellSelection(mixed, selectCellRange({ row: 0, col: 1 }, { row: 1, col: 1 }), products);
    expect(s.countOnly).toBe(true);
  });
  it('単価・金額の列の単位は 円、ダスト率は %', () => {
    expect(summarizeCellSelection(items, selectCellRange({ row: 0, col: 5 }, { row: 2, col: 5 }), products)).toMatchObject({ sum: 104, unit: '円' });
    expect(summarizeCellSelection([item({ dustRate: '5' }), item({ dustRate: '3' })], selectCellRange({ row: 0, col: 3 }, { row: 1, col: 3 }), products)).toMatchObject({ sum: 8, unit: '%' });
  });
  it('範囲は行・列とも逆向きでも同じ。範囲外の行は落とす', () => {
    const a = summarizeCellSelection(items, selectCellRange({ row: 3, col: 1 }, { row: 0, col: 1 }), products);
    expect(a.sum).toBe(350);
    expect(summarizeCellSelection(items, selectCellRange({ row: 0, col: 1 }, { row: 99, col: 1 }), products).cellCount).toBe(4);
  });
  it('🔴 正味（表示だけのセル）も選べて、合計・平均が出る。総重量との組み合わせは個数だけ', () => {
    const rows = [item({ grossWeight: '110', netWeight: '100.5' }), item({ grossWeight: '210', netWeight: '200' }), item({ netWeight: '49.5' })];
    expect(summarizeCellSelection(rows, selectCellRange({ row: 0, col: 4.5 }, { row: 2, col: 4.5 }), products)).toMatchObject({ sum: 350, avg: 116.67, numericCount: 3, unit: 'kg', countOnly: false });
    expect(summarizeCellSelection(rows, selectCellRange({ row: 0, col: 1 }, { row: 1, col: 4.5 }), products).countOnly).toBe(true);
  });
  it('選べる列の並びは 総重量・皮重・ダスト率・重量引き・正味・単価・金額（品名は選ばない）', () => {
    expect(CELL_COLS.map(c => c.col)).toEqual([1, 2, 3, 4, 4.5, 5, 6]);   // 4.5 ＝ 正味（重量引きと単価の間にある表示だけのセル）
  });
});

describe('キーボードで伸ばす（Shift+↑↓）', () => {
  it('起点は動かさず、終点を 1 行ずつ。端で止まる。初回は「いまのセル」から始まる', () => {
    let sel = extendByKey(null, { row: 1, col: 1 }, 1, 4);
    expect(sel).toMatchObject({ anchor: { row: 1, col: 1 }, focus: { row: 2, col: 1 } });
    sel = extendByKey(sel, { row: 1, col: 1 }, 1, 4);
    expect(sel?.focus.row).toBe(3);
    sel = extendByKey(sel, { row: 1, col: 1 }, 1, 4);
    expect(sel?.focus.row).toBe(3);           // 下の端
    sel = extendByKey(sel, { row: 1, col: 1 }, -1, 4);
    expect(sel?.focus.row).toBe(2);           // 縮む
    expect(extendByKey(null, { row: 0, col: 1 }, -1, 4)?.focus.row).toBe(0);  // 上の端
  });
  it('moveFocus: 範囲内に収める', () => {
    expect(moveFocus({ row: 0, col: 1 }, 5, 3)).toEqual({ row: 2, col: 1 });
  });
});

describe('入力したら解除', () => {
  it('文字・Backspace/Delete・貼り付けは解除、矢印・Tab・Shift だけは解除しない', () => {
    expect(clearIfEdited('a', false)).toBe(true);
    expect(clearIfEdited('Backspace', false)).toBe(true);
    expect(clearIfEdited('Delete', false)).toBe(true);
    expect(clearIfEdited('v', true)).toBe(true);        // Ctrl/⌘+V
    expect(clearIfEdited('c', true)).toBe(false);       // コピーは編集ではない
    expect(clearIfEdited('ArrowDown', false)).toBe(false);
    expect(clearIfEdited('Tab', false)).toBe(false);
    expect(clearIfEdited('Shift', false)).toBe(false);
  });
});

describe('Ctrl/⌘＋セル（飛び飛び・大王 2026-10-26）', () => {
  const items = [item({ grossWeight: '100.5', unitPrice: '30' }), item({ grossWeight: '200' }), item({ grossWeight: '49.5' }), item({ grossWeight: '7' })];
  const c = (row: number, col = 1) => ({ row, col });

  it('🔴 初回は焦点のセルと一緒に選び、飛ばした行は数えない', () => {
    const sel = toggleCell(null, c(0), c(2))!;
    expect(selectedCells(sel)).toEqual([c(0), c(2)]);
    expect(summarizeCellSelection(items, sel, products)).toMatchObject({ cellCount: 2, numericCount: 2, sum: 150, avg: 75, countOnly: false });
  });
  it('焦点が無い・焦点のセル自身を押したら、そのセルだけ', () => {
    expect(selectedCells(toggleCell(null, null, c(1))!)).toEqual([c(1)]);
    expect(selectedCells(toggleCell(null, c(1), c(1))!)).toEqual([c(1)]);
  });
  it('🔴 選んであるセルをもう一度押すと外れ、全部外れたら null', () => {
    const two = toggleCell(null, c(0), c(2))!;
    const one = toggleCell(two, c(0), c(2))!;
    expect(selectedCells(one)).toEqual([c(0)]);
    expect(toggleCell(one, c(0), c(0))).toBeNull();
  });
  it('🔴 矩形の中の 1 つを外せる（Shift で囲んでから Ctrl で抜く）', () => {
    const rect = selectCellRange(c(0), c(3));
    expect(selectedCells(toggleCell(rect, c(0), c(1))!)).toEqual([c(0), c(2), c(3)]);
  });
  it('🔴 Ctrl で足したあとの Shift は矩形だけを広げ、足したセルは残す（Excel と同じ）', () => {
    const sel = extendCellRange(toggleCell(null, c(0), c(2)), c(0), c(3));
    expect(selectedCells(sel)).toEqual([c(0), c(2), c(3)]);
    expect(summarizeCellSelection(items, sel, products).sum).toBe(157);
    const key = extendByKey(toggleCell(null, c(0), c(2)), c(0), 1, items.length)!;
    expect(selectedCells(key)).toEqual([c(0), c(2), c(3)]);
  });
  it('列をまたいで足すと個数だけ（合計条の形はそのまま）', () => {
    const s = summarizeCellSelection(items, toggleCell(null, c(0), c(0, 5))!, products);
    expect(s).toMatchObject({ cellCount: 2, countOnly: true, sum: null });
  });
  it('行が減ったら、範囲外の足したセルも落とす。矩形が消えても足したセルが残れば選択は続く', () => {
    const sel = { anchor: c(3), focus: c(3), base: [c(0), c(2)] };
    expect(selectedCells(clampCellSelection(sel, 3)!)).toEqual([c(0), c(2)]);
    expect(selectedCells(clampCellSelection(sel, 1)!)).toEqual([c(0)]);
    expect(clampCellSelection({ anchor: c(3), focus: c(3), base: [c(2)] }, 2)).toBeNull();
  });
});
