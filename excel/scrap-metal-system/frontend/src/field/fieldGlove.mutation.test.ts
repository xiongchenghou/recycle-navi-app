// 11-18 変異検査（手套版 #1508・#1557・#1566）: 明細の ▲▼ と「引く」の格で誰も赤くならなかった判断を釘留めする（口径は変えない）
import { describe, expect, it } from 'vitest';
import { GLOVE_STEP, gloveScrollTop, gloveScrollView, gloveTileFontPx } from './fieldGlove';
import { fieldDeductKg, fieldDustCell } from './fieldColumns';

describe('明細の ▲▼（1 段 = GLOVE_STEP）', () => {
  it('前提: 1 段は 126px', () => { expect(GLOVE_STEP).toBe(126); });
  it('測った下端が負（行が画面より少ない）でも 0 より上へは送らない（変異 G1）', () => {
    expect(gloveScrollTop(0, 1, 5, 3, -40)).toBe(0);
    expect(gloveScrollView(0, 5, 5, 3, -40)).toMatchObject({ canUp: false, canDown: false });
  });
  it('0.5px 未満の端数では ▲▼ を点けない（指で触っただけの端数・変異 G5）', () => {
    expect(gloveScrollView(0.3, 6, 6, 3).canUp).toBe(false);
    expect(gloveScrollView(3 * GLOVE_STEP - 0.3, 6, 6, 3).canDown).toBe(false);
  });
  it('▼: 段の頭の手前 0.5px 以内に居るなら次の段へ（同じ段に留まらない・変異 G6）', () => {
    expect(gloveScrollTop(GLOVE_STEP - 0.2, 1, 6, 3)).toBe(2 * GLOVE_STEP);
  });
  it('▲: 段の途中からはすぐ上の段の頭へ（一番上まで飛ばない・変異 G7）', () => {
    expect(gloveScrollTop(2 * GLOVE_STEP + 48, -1, 6, 3)).toBe(2 * GLOVE_STEP);
  });
});

describe('品名の枡の字', () => {
  it('字の数は文字で数える（サロゲートの漢字 14 字は 34px のまま・変異 G11）', () => {
    expect(gloveTileFontPx('𠮷'.repeat(14))).toBe(34);
    expect(gloveTileFontPx('𠮷'.repeat(15))).toBe(26);
  });
});

describe('「引く」の格', () => {
  it('率が空でも kg で引いていれば kg の格を出す（変異 L2）', () => {
    expect(fieldDustCell({ dustRate: '' }, 3, true)).toEqual({ top: '3.0', sub: 'kg' });
  });
  it('kg 表示を明示的に切ったら、小数 3 桁の率でも % で見せる（変異 L6）', () => {
    expect(fieldDustCell({ dustRate: '2.345' }, 5, false)?.top).toBe('2.345%');
  });
  it('ダスト kg が負（皮重が総重量より重い途中）なら合計に入れない（変異 L4）', () => {
    expect(fieldDeductKg({ tare: '0', deduction: '5' }, -2)).toBe(5);
  });
});
