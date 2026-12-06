import { describe, expect, it } from 'vitest';
import { enterRoute, rowHasAnyInput, tabAddsRow } from './entryEnterRoute';

const at = (row: number, col: number, extra: Partial<Parameters<typeof enterRoute>[0]> = {}) =>
  enterRoute({ row, col, shift: false, rowCount: 7, rowHasInput: true, ...extra });

describe('開単頁の Enter の行き先', () => {
  it('🔴 総重量で Enter → 次の行の総重量（Q-20260927-02・↓キーではなく Enter）', () => {
    expect(at(2, 1)).toEqual({ kind: 'cell', row: 3, col: 1 });
  });

  it('単価・金額の Enter は従来どおり次の行の品名、品名は同じ行の総重量', () => {
    expect(at(2, 5)).toEqual({ kind: 'cell', row: 3, col: 0 });
    expect(at(2, 6)).toEqual({ kind: 'cell', row: 3, col: 0 });
    expect(at(2, 0)).toEqual({ kind: 'cell', row: 2, col: 1 });
    expect(at(2, 2)).toEqual({ kind: 'cell', row: 2, col: 3 });
    expect(at(2, 4)).toEqual({ kind: 'cell', row: 2, col: 5 });
  });

  it('🔴 最後の行（7 行目）から出るとき、入力が在れば行を足してそこへ（8 行目からは続きの伝票）', () => {
    expect(at(6, 1)).toEqual({ kind: 'addRow', col: 1 });
    expect(at(6, 5)).toEqual({ kind: 'addRow', col: 0 });
    // 8 行目以降でも同じ（15 行でも続けられる）
    expect(at(9, 1, { rowCount: 10 })).toEqual({ kind: 'addRow', col: 1 });
  });

  it('空の最後の行では足さない（Enter を押し続けて空行が増えない）', () => {
    expect(at(6, 1, { rowHasInput: false })).toEqual({ kind: 'stay' });
  });

  it('Shift+Enter は従来の逆方向（総重量 → 同じ行の品名、1 行目の品名 → 顧客名）', () => {
    expect(at(2, 1, { shift: true })).toEqual({ kind: 'cell', row: 2, col: 0 });
    expect(at(0, 0, { shift: true })).toEqual({ kind: 'customer' });
  });

  it('🔴 行に何か入っていれば「入力が在る」（品名だけでも・重量が無くても）', () => {
    expect(rowHasAnyInput({ productName: '鉄くず', grossWeight: '' })).toBe(true);
    expect(rowHasAnyInput({ productName: '', grossWeight: '12' })).toBe(true);
    expect(rowHasAnyInput({ productName: ' ', grossWeight: '', unitPrice: '', amount: '' })).toBe(false);
    expect(rowHasAnyInput(undefined)).toBe(false);
  });

  it('最後の行の金額から Tab で出ると行を足す（入力が在る行・Shift+Tab は足さない）', () => {
    const base = { row: 6, col: 6, shift: false, rowCount: 7, rowHasInput: true };
    expect(tabAddsRow(base)).toBe(true);
    expect(tabAddsRow({ ...base, shift: true })).toBe(false);
    expect(tabAddsRow({ ...base, col: 5 })).toBe(false);
    expect(tabAddsRow({ ...base, row: 5 })).toBe(false);
    expect(tabAddsRow({ ...base, rowHasInput: false })).toBe(false);
  });
});
