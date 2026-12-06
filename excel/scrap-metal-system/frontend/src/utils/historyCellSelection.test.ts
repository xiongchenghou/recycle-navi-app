import { describe, expect, it } from 'vitest';
import {
  extendHistorySelection, historyCellRect, isSelectableHistoryCol, selectHistoryRange, summarizeHistoryCells,
  toggleHistoryCell, type HistoryCellSelection,
} from './historyCellSelection';

const ROWS = [11, 12, 13, 14, 15];
const COLS = ['slipNo', 'idDocument', 'customerName', 'plateNo', 'totalAmount', 'slipType', 'photos', 'actions'];
type S = { id: number; status: 'PRINTED' | 'VOID'; slipType: 'PURCHASE' | 'SALE'; totalAmount: number; customerName?: string; plateNo?: string };
const SLIPS: S[] = [
  { id: 11, status: 'PRINTED', slipType: 'PURCHASE', totalAmount: 58500, customerName: '山田金属', plateNo: '2468' },
  { id: 12, status: 'PRINTED', slipType: 'PURCHASE', totalAmount: 12330, customerName: '佐藤 一郎', plateNo: '' },
  { id: 13, status: 'PRINTED', slipType: 'SALE', totalAmount: 186400, customerName: '東和商事', plateNo: '8080' },
  { id: 14, status: 'VOID', slipType: 'PURCHASE', totalAmount: 58500, customerName: '高橋 次郎', plateNo: '7777' },
  { id: 15, status: 'PRINTED', slipType: 'PURCHASE', totalAmount: 108000, customerName: '鈴木 花子', plateNo: '4321' },
];
const amountCol = (ids: number[]): HistoryCellSelection => ({ cells: ids.map(slipId => ({ slipId, col: 'totalAmount' })), anchor: { slipId: ids[0], col: 'totalAmount' } });

describe('historyCellRect — 画面の並びで矩形', () => {
  it('行・列の順は画面の順（逆向きに囲んでも同じ）、囲めない列は飛ばす', () => {
    const a = historyCellRect({ slipId: 13, col: 'plateNo' }, { slipId: 12, col: 'slipNo' }, ROWS, COLS);
    expect(a.map(c => `${c.slipId}:${c.col}`)).toEqual([
      '12:slipNo', '12:customerName', '12:plateNo',
      '13:slipNo', '13:customerName', '13:plateNo',
    ]);
  });
  it('一覧に無い伝票・列なら空', () => {
    expect(historyCellRect({ slipId: 99, col: 'plateNo' }, { slipId: 12, col: 'plateNo' }, ROWS, COLS)).toEqual([]);
    expect(historyCellRect({ slipId: 11, col: 'nope' }, { slipId: 12, col: 'plateNo' }, ROWS, COLS)).toEqual([]);
  });
  it('証明書・写真・操作は囲めない', () => {
    expect(['idDocument', 'photos', 'actions'].map(isSelectableHistoryCol)).toEqual([false, false, false]);
    expect(isSelectableHistoryCol('totalAmount')).toBe(true);
  });
});

describe('手勢 — Shift／Ctrl', () => {
  it('Shift＋点: 選択が無ければそのセルだけ、有れば起点から矩形（起点は動かない）', () => {
    const first = extendHistorySelection(null, { slipId: 12, col: 'totalAmount' }, ROWS, COLS);
    expect(first?.cells).toEqual([{ slipId: 12, col: 'totalAmount' }]);
    const second = extendHistorySelection(first, { slipId: 15, col: 'totalAmount' }, ROWS, COLS);
    expect(second?.cells.map(c => c.slipId)).toEqual([12, 13, 14, 15]);
    expect(second?.anchor).toEqual({ slipId: 12, col: 'totalAmount' });
  });
  it('Ctrl＋点: 足す／外す、起点はそのセル。全部外れたら null', () => {
    const one = toggleHistoryCell(null, { slipId: 11, col: 'totalAmount' });
    const two = toggleHistoryCell(one, { slipId: 13, col: 'totalAmount' });
    expect(two?.cells.map(c => c.slipId)).toEqual([11, 13]);
    expect(two?.anchor).toEqual({ slipId: 13, col: 'totalAmount' });
    const back = toggleHistoryCell(two, { slipId: 11, col: 'totalAmount' });
    expect(back?.cells.map(c => c.slipId)).toEqual([13]);
    expect(toggleHistoryCell(back, { slipId: 13, col: 'totalAmount' })).toBeNull();
  });
  it('囲み: 起点と終点が同じでも 1 セル', () => {
    expect(selectHistoryRange({ slipId: 11, col: 'plateNo' }, { slipId: 11, col: 'plateNo' }, ROWS, COLS)?.cells).toHaveLength(1);
  });
});

describe('summarizeHistoryCells — 大王 10-20 の三問', () => {
  it('仕入だけ: 合計・平均・個数', () => {
    expect(summarizeHistoryCells(amountCol([11, 12, 15]), SLIPS)).toEqual({
      kind: 'amount', cellCount: 3, sum: 178830, avg: 59610, count: 3, voidExcluded: 0,
    });
  });
  it('作廃は数えず、除外した件数を返す（②）', () => {
    expect(summarizeHistoryCells(amountCol([11, 14, 15]), SLIPS)).toEqual({
      kind: 'amount', cellCount: 3, sum: 166500, avg: 83250, count: 2, voidExcluded: 1,
    });
  });
  it('仕入と売りが混ざれば分けて書く（③）・平均は持たない', () => {
    expect(summarizeHistoryCells(amountCol([11, 12, 13, 14]), SLIPS)).toEqual({
      kind: 'split', cellCount: 4,
      purchase: { sum: 70830, count: 2 }, sale: { sum: 186400, count: 1 }, voidExcluded: 1,
    });
  });
  it('売りだけでも 合計・平均・個数', () => {
    expect(summarizeHistoryCells(amountCol([13]), SLIPS)).toMatchObject({ kind: 'amount', sum: 186400, count: 1 });
  });
  it('平均が割り切れないときは円未満を四捨五入（開単頁の囲みと同じ Math.round。切り捨て・切り上げにしない）', () => {
    const odd: S[] = [
      { id: 21, status: 'PRINTED', slipType: 'PURCHASE', totalAmount: 100 },
      { id: 22, status: 'PRINTED', slipType: 'PURCHASE', totalAmount: 101 },
      { id: 23, status: 'PRINTED', slipType: 'PURCHASE', totalAmount: 100 },
    ];
    // 201 / 2 = 100.5 → 101（切り捨てなら 100）
    expect(summarizeHistoryCells(amountCol([21, 22]), odd)).toMatchObject({ kind: 'amount', sum: 201, avg: 101, count: 2 });
    // 301 / 3 = 100.33… → 100（切り上げなら 101）
    expect(summarizeHistoryCells(amountCol([21, 22, 23]), odd)).toMatchObject({ kind: 'amount', sum: 301, avg: 100, count: 3 });
  });
  it('作廃だけを囲んだら合計は出さない（0 円と書かない）', () => {
    expect(summarizeHistoryCells(amountCol([14]), SLIPS)).toEqual({
      kind: 'amount', cellCount: 1, sum: null, avg: null, count: 0, voidExcluded: 1,
    });
  });
  it('文字の列: 値の入っているセルの個数だけ（空の車番は数えない・作廃も数えない）', () => {
    const sel = selectHistoryRange({ slipId: 11, col: 'plateNo' }, { slipId: 15, col: 'plateNo' }, ROWS, COLS) as HistoryCellSelection;
    expect(summarizeHistoryCells(sel, SLIPS)).toEqual({ kind: 'count', cellCount: 5, count: 3, voidExcluded: 1 });
  });
  it('金額の列を含んでも列をまたげば個数だけ（円と字を足さない）', () => {
    const sel = selectHistoryRange({ slipId: 11, col: 'plateNo' }, { slipId: 12, col: 'totalAmount' }, ROWS, COLS) as HistoryCellSelection;
    expect(summarizeHistoryCells(sel, SLIPS)).toEqual({ kind: 'count', cellCount: 4, count: 3, voidExcluded: 0 });
  });
  it('一覧から消えた伝票のセルは数えない', () => {
    expect(summarizeHistoryCells(amountCol([11, 99]), SLIPS)).toMatchObject({ kind: 'amount', cellCount: 1, sum: 58500 });
  });
});
