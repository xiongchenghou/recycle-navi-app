import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { clampSelection, EMPTY_SELECTION, selectRow, summarizeRowSelection } from './slipRowSelection';

const row = (p: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), ...p });
const products = [{ name: '雑品（個）', unit: '個' }];

describe('行の選び方（Excel と同じ）', () => {
  it('素の押下は 1 行だけ・同じ行をもう一度押すと解除', () => {
    const a = selectRow(EMPTY_SELECTION, 2, 'single');
    expect(a).toEqual({ rows: [2], anchor: 2 });
    expect(selectRow(a, 4, 'single')).toEqual({ rows: [4], anchor: 4 });
    expect(selectRow(a, 2, 'single')).toEqual(EMPTY_SELECTION);
  });
  it('Shift は起点から連続範囲（起点は動かない・逆向きも）', () => {
    const a = selectRow(EMPTY_SELECTION, 1, 'single');
    const b = selectRow(a, 4, 'range');
    expect(b.rows).toEqual([1, 2, 3, 4]);
    expect(selectRow(b, 0, 'range').rows).toEqual([0, 1]);
  });
  it('Ctrl は任意の行を足す・外す（昇順で保つ）', () => {
    let s = selectRow(EMPTY_SELECTION, 5, 'toggle');
    s = selectRow(s, 1, 'toggle');
    s = selectRow(s, 3, 'toggle');
    expect(s.rows).toEqual([1, 3, 5]);
    expect(selectRow(s, 3, 'toggle').rows).toEqual([1, 5]);
  });
  it('行が減ったら範囲外の選択を落とす（変わらなければ同じ参照）', () => {
    const s = { rows: [1, 5, 6], anchor: 6 };
    expect(clampSelection(s, 8)).toBe(s);
    expect(clampSelection(s, 5).rows).toEqual([1]);
    expect(clampSelection(s, 1)).toEqual(EMPTY_SELECTION);
  });
});

describe('選んだ行の合計', () => {
  const items = [
    row({ productName: '鉄くず', grossWeight: '70.9', netWeight: '67.35', amount: '3300' }),
    row({ productName: '銅', grossWeight: '12.4', netWeight: '12.4', amount: '14630' }),
    row({ productName: '真鍮', grossWeight: '8.6', netWeight: '8.6', amount: '5500' }),
    row({}),
  ];
  it('不連続の 2 行: 金額・正味・総重量を足す（小数の誤差を出さない）', () => {
    const s = summarizeRowSelection(items, [0, 2], products);
    expect(s).toEqual({ rowCount: 2, amount: 8800, net: [{ unit: 'kg', quantity: 75.95 }], gross: 79.5 });
  });
  it('0.1 + 0.2 のような和でも 0.30000000000000004 にならない', () => {
    const list = [row({ netWeight: '0.1', grossWeight: '0.1', amount: '1' }), row({ netWeight: '0.2', grossWeight: '0.2', amount: '2' })];
    const s = summarizeRowSelection(list, [0, 1], products);
    expect(s.net[0].quantity).toBe(0.3);
    expect(s.gross).toBe(0.3);
  });
  it('🔴 単位が混ざる: 違う単位は足さず分けて出し、総重量は出さない', () => {
    const mixed = [
      row({ productName: '鉄くず', grossWeight: '10', netWeight: '10', amount: '490' }),
      row({ productName: '雑品（個）', grossWeight: '3', netWeight: '3', amount: '900' }),
    ];
    const s = summarizeRowSelection(mixed, [0, 1], products);
    expect(s.amount).toBe(1390);
    expect(s.net).toEqual([{ unit: 'kg', quantity: 10 }, { unit: '個', quantity: 3 }]);
    expect(s.gross).toBeNull();
  });
  it('空の行・値引き行（負の金額）・範囲外の添字でも壊れない', () => {
    const list = [row({ netWeight: '5', grossWeight: '5', amount: '1000' }), row({ netWeight: '', amount: '-200' }), row({})];
    const s = summarizeRowSelection(list, [0, 1, 2, 9], products);
    expect(s.rowCount).toBe(3);
    expect(s.amount).toBe(800);
    expect(s.net).toEqual([{ unit: 'kg', quantity: 5 }]);
  });
  it('🔴 正味だけを直接入れた行（総重量 0・空）では総重量を出さない（0.0 kg の無意味な表示）', () => {
    const netOnly = [row({ netWeight: '12.5', amount: '1000' }), row({ netWeight: '7', grossWeight: '0', amount: '500' })];
    const s = summarizeRowSelection(netOnly, [0, 1], products);
    expect(s.net).toEqual([{ unit: 'kg', quantity: 19.5 }]);
    expect(s.gross).toBeNull();
    // 1 行でも総重量が入っていれば、その合計を出す
    const some = [row({ netWeight: '12.5', amount: '1000' }), row({ netWeight: '7', grossWeight: '8', amount: '500' })];
    expect(summarizeRowSelection(some, [0, 1], products).gross).toBe(8);
  });
  it('入力データを書き換えない（純粋）', () => {
    const before = JSON.stringify(items);
    summarizeRowSelection(items, [0, 1, 2], products);
    expect(JSON.stringify(items)).toBe(before);
  });
});
