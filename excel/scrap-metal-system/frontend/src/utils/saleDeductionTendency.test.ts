import { describe, expect, it } from 'vitest';
import { buyerTendencyLines, dayAfter, lineRatePercent, MIN_ROUNDS, tendencyHint, tendencyMessage, tendencyProducts, type BuyerTendencyLoad, type TendencyLoad } from './saleDeductionTendency';
import type { BuyerDeductionTendency } from '../api/saleDeductionTendency';
import type { DraftLine } from './saleInspection';

const line = (o: Partial<DraftLine> = {}): DraftLine => ({
  key: 'a', itemId: 1, productId: 1, name: '架空鉄くず', gross: 3000, empty: 1000, w: null, dustRate: 0, ded: 20, price: 50, mode: 'EXCL', splitOf: null, ...o,
});
const ok = (products: { name: string; count: number; median: number | null; max: number | null; excluded?: number }[], buyerKnown = true): TendencyLoad =>
  ({ status: 'ok', data: { buyerKnown, excelRows: 1, systemRows: 0, products: products.map(p => ({ excluded: 0, ...p })) } });

describe('売鉄 G 買主の引き方（裁定 282〔仮番〕）', () => {
  it('今回の率＝重量引÷その行の重量。うちで抜いた公斤は引きに入れない・重量が 0 なら出さない', () => {
    expect(lineRatePercent([line()], line())).toBe(1);
    // ダスト引も引きに入る（2000 × 5% ＝ 100 ＋ 20 → 6%）
    expect(lineRatePercent([line({ dustRate: 5 })], line({ dustRate: 5 }))).toBe(6);
    const parent = line({ key: 'p', gross: 5200, empty: 3000, ded: 20 });
    const child = line({ key: 'c', name: '架空ダライ粉', gross: null, empty: null, w: 500, ded: 5, splitOf: 'p' });
    // 元の行: 重量 5200−3000−500＝1700・引き 20 → 1.176%
    expect(lineRatePercent([parent, child], parent)).toBeCloseTo(1.176, 3);
    expect(lineRatePercent([parent, child], child)).toBe(1);
    expect(lineRatePercent([line({ gross: 1000, empty: 1000 })], line({ gross: 1000, empty: 1000 }))).toBeNull();
  });

  it('聞く品名は空を除き・重ねず・並べ替える（並びが変わっただけでは読み直さない）', () => {
    expect(tendencyProducts([[line({ name: ' B ' }), line({ name: '' })], [line({ name: 'A' }), line({ name: 'B' })]])).toEqual(['A', 'B']);
  });

  it('3 回以上: 「いつも」と最大と回数。最大を 0.05 より多く超えたら黄色、ちょうど・わずかなら黄色にしない', () => {
    const load = ok([{ name: '架空鉄くず', count: 48, median: 1, max: 2, excluded: 3 }]);
    const usual = tendencyHint(load, '架空鉄くず', 2.05);
    expect(usual).toMatchObject({ kind: 'usual', count: 48, median: 1, max: 2, excluded: 3 });
    expect(tendencyMessage(usual)).toMatchObject({ key: 'salesInspection.tendency.usual', params: { name: '架空鉄くず', median: '1.0', count: 48, max: '2.0' }, warn: false, excluded: 3 });
    const over = tendencyHint(load, '架空鉄くず', 2.06);
    expect(over.kind).toBe('over');
    expect(tendencyMessage(over)).toMatchObject({ key: 'salesInspection.tendency.over', params: { rate: '2.1', median: '1.0' }, warn: true,
      detail: { key: 'salesInspection.tendency.usual' } });
    // 率が出ない行（重量 0）は黄色にしない
    expect(tendencyHint(load, '架空鉄くず', null).kind).toBe('usual');
  });

  it('1〜2 回は数字を出さず、黄色にもしない', () => {
    const load = ok([{ name: '架空鉄くず', count: 2, median: 0.5, max: 1 }]);
    const h = tendencyHint(load, '架空鉄くず', 30);
    expect(h).toEqual({ kind: 'few', name: '架空鉄くず', count: 2 });
    expect(tendencyMessage(h)?.warn).toBe(false);
  });

  it('記録の無い品名は「記録なし」・記録の無い買主は「この買主の記録はまだありません」', () => {
    expect(tendencyHint(ok([{ name: '架空銅', count: 0, median: null, max: null }]), '架空銅', 5)).toEqual({ kind: 'none', name: '架空銅' });
    expect(tendencyHint(ok([{ name: '架空銅', count: 0, median: null, max: null }], false), '架空銅', 5)).toEqual({ kind: 'newBuyer' });
  });

  it('読めなかった時は「0 回」「記録なし」と書かない（error だけ）・読み込み中と空の品名は席だけ', () => {
    expect(tendencyHint({ status: 'error' }, '架空鉄くず', 1)).toEqual({ kind: 'error' });
    expect(tendencyMessage({ kind: 'error' })?.key).toBe('salesInspection.tendency.error');
    expect(tendencyHint({ status: 'loading' }, '架空鉄くず', 1)).toEqual({ kind: 'blank' });
    expect(tendencyHint(null, '架空鉄くず', 1)).toEqual({ kind: 'blank' });
    expect(tendencyHint(ok([]), '  ', 1)).toEqual({ kind: 'blank' });
    expect(tendencyMessage({ kind: 'blank' })).toBeNull();
    // 足したばかりの品名（まだ聞いていない）も、読み直しが返るまでは席だけ
    expect(tendencyHint(ok([{ name: '架空鉄くず', count: 5, median: 1, max: 2 }]), '架空アルミ', 1)).toEqual({ kind: 'blank' });
  });
});

describe('buyerTendencyLines（買主の札の下 2 行・草稿 G）', () => {
  const ok = (rows: BuyerDeductionTendency[]): BuyerTendencyLoad => ({ status: 'ok', data: rows });
  const p = (name: string, count: number, median = 1, max = 2) => ({ name, count, median, max, excluded: 0 });

  it('読み込み中・まだ無い買主は 2 行とも空（席だけ）', () => {
    expect(buyerTendencyLines(null, 7)).toEqual({ lines: [null, null], error: false });
    expect(buyerTendencyLines({ status: 'loading' }, 7)).toEqual({ lines: [null, null], error: false });
    expect(buyerTendencyLines(ok([]), 7)).toEqual({ lines: [null, null], error: false });
  });

  it('読めなければ 1 行目に「読み込めませんでした」（「記録なし」と書かない）', () => {
    const r = buyerTendencyLines({ status: 'error' }, 7);
    expect(r.error).toBe(true);
    expect(r.lines[0]?.key).toBe('salesInspection.tendency.card.error');
    expect(r.lines[1]).toBeNull();
  });

  it('記録の無い買主・数えた品が無い買主は「引き方の記録はまだありません」1 行', () => {
    for (const row of [{ customerId: 7, buyerKnown: false, products: [] }, { customerId: 7, buyerKnown: true, products: [] }]) {
      const r = buyerTendencyLines(ok([row]), 7);
      expect(r.lines[0]?.key).toBe('salesInspection.tendency.card.newBuyer');
      expect(r.lines[1]).toBeNull();
    }
  });

  it(`${MIN_ROUNDS} 回以上は「いつも x%（n 回）」・それ未満は「記録が少ない」・2 品まで・名前は品名の字のまま`, () => {
    const r = buyerTendencyLines(ok([{ customerId: 7, buyerKnown: true, products: [p('架空鉄くず', 48, 1, 2), p('架空アルミ缶', 2, 6.8, 8)] }]), 7);
    expect(r.error).toBe(false);
    expect(r.lines[0]).toEqual({ name: '架空鉄くず', key: 'salesInspection.tendency.card.usual', params: { median: '1.0', count: 48 },
      title: { key: 'salesInspection.tendency.usual', params: { name: '架空鉄くず', median: '1.0', count: 48, max: '2.0' } } });
    expect(r.lines[1]).toMatchObject({ name: '架空アルミ缶', key: 'salesInspection.tendency.card.few', params: { count: 2 } });
    expect(buyerTendencyLines(ok([{ customerId: 7, buyerKnown: true, products: [p('架空鉄くず', MIN_ROUNDS)] }]), 7).lines[0]?.key)
      .toBe('salesInspection.tendency.card.usual');
  });

  it('dayAfter: 次の日（月・年をまたぐ）', () => {
    expect(dayAfter('2026-11-19')).toBe('2026-11-20');
    expect(dayAfter('2026-11-30')).toBe('2026-12-01');
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
  });
});
