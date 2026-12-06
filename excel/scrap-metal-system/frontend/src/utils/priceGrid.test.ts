import { describe, expect, it } from 'vitest';
import {
  allTyposAcked, applyEntries, bulkEntries, cellTone, commitCellInput, deltaText, editableOrder, gridChanges, gridKey,
  groupChecked, linkedPreview, nextKey, pasteColumn, priceGridLayout, rebaseline, toggleGroup, type GridKey, type GridRow,
} from './priceGrid';

// 草稿 XxEAFyLwKjwamDkekdNYAV の試し画面と同じ並び（込銅（下）は込銅（上）−50 の連動）
const ROWS: GridRow[] = [
  { id: 1, buy: 1420, sale: 1480, linked: false },
  { id: 2, buy: 1280, sale: 1340, linked: false },
  { id: 3, buy: 1230, sale: null, linked: true },
  { id: 4, buy: 1250, sale: null, linked: false },
  { id: 9, buy: 165, sale: 180, linked: false },
];
const base = () => rebaseline(ROWS, null, new Map());

describe('価格表: 格に打つ字（細則 3）', () => {
  it('全角数字・カンマを受け、元と同じなら青を外す', () => {
    expect(commitCellInput('１，３００', 1280)).toEqual({ kind: 'set', value: 1300 });
    expect(commitCellInput('1280', 1280)).toEqual({ kind: 'revert' });
    expect(commitCellInput('38.5', 38)).toEqual({ kind: 'set', value: 38.5 });
  });
  it('数字でない・負・小数 3 桁は受けない', () => {
    expect(commitCellInput('abc', 100).kind).toBe('invalid');
    expect(commitCellInput('-5', 100).kind).toBe('invalid');
    expect(commitCellInput('1.234', 100).kind).toBe('invalid');
  });
  it('空は「元から空の売値」だけ青を外す。埋まっている値を表で消さない', () => {
    expect(commitCellInput('  ', null)).toEqual({ kind: 'revert' });
    expect(commitCellInput('', 1340).kind).toBe('invalid');
  });
});

describe('価格表: 送る格と黄色', () => {
  it('隠れた行も数え、±30%・桁の黄色を付ける（元が空なら付けない）', () => {
    const edits = new Map<GridKey, number>([[gridKey(2, 'BUY'), 1300], [gridKey(9, 'BUY'), 1650], [gridKey(4, 'SALE'), 1300]]);
    const changes = gridChanges(edits, base());
    expect(changes.map(c => [c.key, c.expected, c.value, c.typo])).toEqual([
      ['2:BUY', 1280, 1300, null], ['9:BUY', 165, 1650, 'digits'], ['4:SALE', null, 1300, null],
    ]);
    expect(allTyposAcked(changes, new Set())).toBe(false);
    expect(allTyposAcked(changes, new Set<GridKey>(['9:BUY']))).toBe(true);
  });
  it('「変化」の字', () => {
    expect(deltaText(1280, 1300)).toBe('+20（+1.6%）');
    expect(deltaText(52, 46.8)).toBe('−5.2（−10%）');
    expect(deltaText(0, 30)).toBe('+30');
  });
});

describe('価格表: 開表時の値', () => {
  it('直していない格は今の値へ寄せ、直した格は開表時の値のまま（衝突を後端で拾える）', () => {
    const edits = new Map<GridKey, number>([[gridKey(1, 'BUY'), 1500]]);
    const moved = ROWS.map(r => (r.id === 1 ? { ...r, buy: 1430 } : r.id === 2 ? { ...r, buy: 1290 } : r));
    const next = rebaseline(moved, base(), edits);
    expect(next.get(gridKey(1, 'BUY'))).toBe(1420);
    expect(next.get(gridKey(2, 'BUY'))).toBe(1290);
  });
});

describe('価格表: キーボード', () => {
  const order = editableOrder(ROWS);
  it('連動の買値は打てる順に入らない（売値は入る）', () => {
    expect(order).toEqual(['1:BUY', '1:SALE', '2:BUY', '2:SALE', '3:SALE', '4:BUY', '4:SALE', '9:BUY', '9:SALE']);
  });
  it('Enter は同じ列の下（連動を飛ばす）・Tab は右・端はその場', () => {
    expect(nextKey(order, '2:BUY', 'down')).toBe('4:BUY');
    expect(nextKey(order, '1:BUY', 'right')).toBe('1:SALE');
    expect(nextKey(order, '1:SALE', 'right')).toBe('2:BUY');
    expect(nextKey(order, '9:SALE', 'down')).toBe('9:SALE');
  });
});

describe('価格表: Excel から 1 列を貼る（細則 1）', () => {
  it('下へ順に入れ、連動の買値は飛ばして数え、余った数は入れない', () => {
    const r = pasteColumn(ROWS, 1, 'BUY', '1440\r\n1300\r\n1270\r\n170\r\n999\r\n', base())!;
    expect(r.entries).toEqual([['1:BUY', 1440], ['2:BUY', 1300], ['4:BUY', 1270], ['9:BUY', 170]]);
    expect(r).toMatchObject({ filled: 4, skippedLinked: 1, invalid: 0, overflow: 1, lastKey: '9:BUY' });
  });
  it('Excel の複数列は 1 列目だけ・数字でない字は入れずに数える・元と同じは青を外す', () => {
    const r = pasteColumn(ROWS, 2, 'SALE', '1340\tx\nabc\n1300\n', base())!;
    expect(r.entries).toEqual([['2:SALE', null], ['4:SALE', 1300]]);
    expect(r).toMatchObject({ filled: 2, invalid: 1, skippedLinked: 0, overflow: 0 });
  });
  it('1 行だけならふつうの貼り付け（null）', () => {
    expect(pasteColumn(ROWS, 1, 'BUY', '1500', base())).toBeNull();
  });
});

describe('価格表: 一括（細則 4）', () => {
  it('勾した行の買値へ ±円・±%（連動は飛ばす・0 未満は 0）', () => {
    const sel = new Set([1, 3, 9]);
    expect(bulkEntries(ROWS, sel, 'BUY', '+YEN', 2, base())).toEqual([['1:BUY', 1422], ['9:BUY', 167]]);
    expect(bulkEntries(ROWS, sel, 'BUY', '-PCT', 10, base())).toEqual([['1:BUY', 1278], ['9:BUY', 148.5]]);
    expect(bulkEntries(ROWS, new Set([9]), 'BUY', '-YEN', 999, base())).toEqual([['9:BUY', 0]]);
  });
  it('売値へも入れられる（空の売値は飛ばす）・0 や数字でない量は何もしない', () => {
    expect(bulkEntries(ROWS, new Set([2, 4]), 'SALE', '+PCT', 10, base())).toEqual([['2:SALE', 1474]]);
    expect(bulkEntries(ROWS, new Set([2]), 'SALE', '+YEN', 0, base())).toEqual([]);
    expect(bulkEntries(ROWS, new Set([2]), 'SALE', '+YEN', Number.NaN, base())).toEqual([]);
  });
  it('applyEntries は null で青を外す', () => {
    const e = applyEntries(new Map<GridKey, number>([['1:BUY', 1500]]), [['1:BUY', null], ['2:BUY', 1300]]);
    expect([...e]).toEqual([['2:BUY', 1300]]);
  });
  it('分類の ✓ は連動を除いて全部か（連動だけの組は ✓ にならない）', () => {
    expect(groupChecked(ROWS.slice(0, 3), new Set([1, 2]))).toBe(true);
    expect(groupChecked([ROWS[2]], new Set())).toBe(false);
    expect([...toggleGroup(ROWS.slice(0, 3), new Set())]).toEqual([1, 2]);
    expect([...toggleGroup(ROWS.slice(0, 3), new Set([1, 2, 9]))]).toEqual([9]);
  });
});

describe('価格表: 連動の見込み', () => {
  it('基準の格に打った値でその場で動く', () => {
    const edits = new Map<GridKey, number>([['2:BUY', 1300]]);
    expect(linkedPreview(2, -50, 3, edits, base())).toEqual({ value: 1250, moved: true });
    expect(linkedPreview(2, -50, 3, new Map(), base())).toEqual({ value: 1230, moved: false });
  });
});

describe('価格表: 格の色', () => {
  it('青・黄・赤（打ち直すまで）・空', () => {
    const edits = new Map<GridKey, number>([['2:BUY', 1300], ['9:BUY', 1650], ['1:BUY', 1500]]);
    const conflicts = new Map([['1:BUY' as GridKey, { current: 1430, changedBy: '佐藤', changedAt: null }], ['2:SALE' as GridKey, { current: 1350, changedBy: null, changedAt: null }]]);
    const b = base();
    expect(cellTone('2:BUY', b, edits, conflicts)).toEqual({ tone: 'edited', value: 1300 });
    expect(cellTone('9:BUY', b, edits, conflicts)).toEqual({ tone: 'typo', value: 1650 });
    expect(cellTone('1:BUY', b, edits, conflicts).tone).toBe('edited');
    expect(cellTone('2:SALE', b, edits, conflicts)).toEqual({ tone: 'conflict', value: 1340 });
    expect(cellTone('4:SALE', b, edits, conflicts)).toEqual({ tone: 'empty', value: null });
    expect(cellTone('4:BUY', b, edits, conflicts)).toEqual({ tone: 'plain', value: 1250 });
  });
});

describe('priceGridLayout（11-19 大王紧急：手機で品名の列が 0 幅になり、どの行がどの商品か分からなかった）', () => {
  const px = (w: string) => (w === 'auto' ? 0 : Number(w.replace('px', '')));
  for (const tier of ['phone', 'narrow'] as const) {
    it(`${tier}: 表の最小幅は 固定列の合計＋品名の最低幅（品名＝auto が 0 に潰れない）`, () => {
      const { cols, minWidth, nameMin } = priceGridLayout(tier);
      expect(cols[1]).toBe('auto');
      const fixed = cols.reduce((s, w) => s + px(w), 0);
      expect(nameMin).toBeGreaterThanOrEqual(120);
      expect(minWidth).toBe(fixed + nameMin);
    });
  }
  it('phone: 勾選＋品名＋分類＋買値 が 390pt の画面に収まる（横に流さなくても買値が見える）', () => {
    const { cols, nameMin } = priceGridLayout('phone');
    const firstFour = px(cols[0]) + nameMin + px(cols[2]) + px(cols[3]);
    expect(firstFour).toBeLessThanOrEqual(375 - 16);
  });
  it('wide: 1500 以上の列幅は今のまま', () => {
    expect(priceGridLayout('wide').cols).toEqual(['44px', '300px', '110px', '250px', '190px', '200px', '190px', 'auto']);
  });
});
