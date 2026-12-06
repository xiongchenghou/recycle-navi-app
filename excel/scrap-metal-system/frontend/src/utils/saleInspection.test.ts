import { describe, expect, it } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../api/salesRecords';
import {
  baselineNet, computeLine, computeSlipTotals, deductionSuggestion, fromSlipItems, groupSlips, lastPrice,
  looksLikeFivePercent, parseNumberInput, saveBlock, setNet, slipState, statementMatch, tidy, toRequestLines, withDeduction,
  type DraftLine,
} from './saleInspection';

const item = (o: Partial<InspectionItem>): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5200, emptyWeight: 3000, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2180, unitPrice: 50, priceTaxMode: 'EXCL', amount: 109000,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const slip = (o: Partial<InspectionSlip>): InspectionSlip => ({
  slipId: 1, slipNo: 91201, transactionDate: '2026-10-14T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 10900, totalAmount: 119900, inSales: true,
  legacy: false, lock: null, checkedAt: null, checkedBy: null, baselineJson: null, items: [item({})], ...o,
});
const line = (o: Partial<DraftLine>): DraftLine => ({
  key: 'a', itemId: null, productId: null, name: '架空新断', gross: 5200, empty: 3000, w: null, dustRate: 0, ded: 20,
  price: 50, mode: 'EXCL', splitOf: null, ...o,
});

describe('計算は後端の検収訂正と同じ数になる（SaleInspectionIntegrationTest と同じ入力）', () => {
  it('印刷済の売りを直す: 正味 2210・金額 111605・税 11161・合計 122766', () => {
    const lines = [line({ gross: 5210, empty: 2980, ded: 20, price: 50.5 })];
    expect(computeLine(lines, lines[0])).toMatchObject({ net: 2210, amount: 111605 });
    expect(computeSlipTotals(lines, 10)).toEqual({ total: 122766, tax: 11161, net: 2210 });
  });

  it('うちの行: 抜いた 300kg が元の行の重量引へ足され、元の正味 1880・うちの正味 297', () => {
    const lines = [line({ key: 'p' }), line({ key: 'c', name: '架空ダライ粉', gross: null, empty: null, w: 300, ded: 3, price: 30, splitOf: 'p' })];
    expect(computeLine(lines, lines[0]).net).toBe(1880);
    expect(computeLine(lines, lines[1]).net).toBe(297);
    const req = toRequestLines(lines);
    expect(req[0]).toMatchObject({ grossWeight: 5200, emptyWeight: 3000, ownDeduction: 20, splitOf: null });
    expect(req[1]).toMatchObject({ grossWeight: 300, emptyWeight: 0, ownDeduction: 3, splitOf: 1 });
  });

  it('後端の明細から読み直すと、元の行の重量引からうちの公斤を引いてその行の引きに戻す（往復で変わらない）', () => {
    const lines = fromSlipItems([
      item({ id: 1, lineNo: 1, weightDeduction: 320 }),
      item({ id: 2, lineNo: 2, productName: '架空ダライ粉', grossWeight: 300, emptyWeight: 0, weightDeduction: 3, unitPrice: 30, splitOfLineNo: 1 }),
    ]);
    expect(lines[0]).toMatchObject({ ded: 20, splitOf: null, gross: 5200 });
    expect(lines[1]).toMatchObject({ w: 300, ded: 3, splitOf: lines[0].key });
    const req = toRequestLines(lines);
    expect(req.map(r => [r.itemId, r.ownDeduction, r.splitOf])).toEqual([[1, 20, null], [2, 3, 1]]);
  });

  it('保存の順は元の行のすぐ下にうちの行（splitOf は位置で送る）', () => {
    const lines = [line({ key: 'p1' }), line({ key: 'p2', name: 'B' }), line({ key: 'c', w: 100, gross: null, empty: null, splitOf: 'p1' })];
    expect(tidy(lines).map(l => l.key)).toEqual(['p1', 'c', 'p2']);
    expect(toRequestLines(lines).map(r => r.splitOf)).toEqual([null, 1, null]);
  });

  it('旧い内税の売り（税率 NULL）は金額の和がそのまま合計・税は和から逆算', () => {
    const lines = [line({ gross: 1100, empty: 0, ded: 0, price: 10 })];
    expect(computeSlipTotals(lines, null)).toEqual({ total: 11000, tax: 1000, net: 1100 });
  });

  it('税込の単価の行と税抜の行が混ざっても、外税は伝票で 1 回', () => {
    const lines = [line({ key: 'a', gross: 100, empty: 0, ded: 0, price: 15 }), line({ key: 'b', gross: 100, empty: 0, ded: 0, price: 11, mode: 'INCL' })];
    // 税抜 1500 → 税 150 / 税込 1100 → 内 100
    expect(computeSlipTotals(lines, 10)).toEqual({ total: 1500 + 150 + 1100, tax: 250, net: 200 });
  });

  it('旧い 5% のダスト率の行は、引きを打ち直すと率を捨ててその kg にする', () => {
    const l = line({ gross: 10000, empty: 0, dustRate: 5, ded: 0 });
    expect(computeLine([l], l).deduction).toBe(500);
    expect(looksLikeFivePercent([l], l)).toBe(true);
    const fixed = withDeduction(l, 100);
    expect(computeLine([fixed], fixed)).toMatchObject({ deduction: 100, net: 9900 });
    expect(toRequestLines([fixed])[0]).toMatchObject({ dustRate: 0, ownDeduction: 100 });
  });
});

describe('保存・確認の門', () => {
  it('品名なし・単価なし・正味マイナス・8 行は保存しない', () => {
    expect(saveBlock([line({ name: ' ' })])).toBe('noName');
    expect(saveBlock([line({ price: null })])).toBe('noPrice');
    expect(saveBlock([line({ gross: 100, empty: 200 })])).toBe('negative');
    expect(saveBlock(Array.from({ length: 8 }, (_, i) => line({ key: `k${i}` })))).toBe('tooMany');
    expect(saveBlock([])).toBe('empty');
    expect(saveBlock([line({})])).toBeNull();
  });

  it('状態: 旧い仕入名義・錠・確認済・売上に入っていない・正味マイナス・直せる', () => {
    const ok = [line({})];
    expect(slipState(slip({ legacy: true, lock: 'LEGACY' }), ok)).toBe('legacy');
    expect(slipState(slip({ lock: 'INVOICED' }), ok)).toBe('locked');
    expect(slipState(slip({ status: 'LEDGER_CONFIRMED' }), ok)).toBe('locked');
    expect(slipState(slip({ checkedAt: '2026-10-15T09:00:00' }), ok)).toBe('checked');
    expect(slipState(slip({ inSales: false }), ok)).toBe('unposted');
    expect(slipState(slip({}), [line({ gross: 1, empty: 2 })])).toBe('negative');
    expect(slipState(slip({}), ok)).toBe('open');
  });

  it('仕切書: 0 円差＝ok・10 円以内＝端数・それ以上＝ng・未入力＝none', () => {
    expect(statementMatch(null, 100)).toBe('none');
    expect(statementMatch(100, 100)).toBe('ok');
    expect(statementMatch(110, 100)).toBe('frac');
    expect(statementMatch(90, 100)).toBe('frac');
    expect(statementMatch(111, 100)).toBe('ng');
  });
});

describe('表示の補助', () => {
  it('組は日（新しい順）× 買主', () => {
    const g = groupSlips([
      slip({ slipId: 1, slipNo: 2, transactionDate: '2026-10-14T10:00:00' }),
      slip({ slipId: 2, slipNo: 1, transactionDate: '2026-10-14T09:00:00' }),
      slip({ slipId: 3, transactionDate: '2026-10-15T09:00:00' }),
      slip({ slipId: 4, transactionDate: '2026-10-14T09:00:00', customerId: 8, customerName: 'あ架空' }),
    ]);
    expect(g.map(x => [x.date, x.customerId, x.slips.map(s => s.slipId)])).toEqual([
      ['2026-10-15', 7, [3]], ['2026-10-14', 8, [4]], ['2026-10-14', 7, [2, 1]],
    ]);
  });

  it('当社の計量の写しが無ければ null（0 と言わない）', () => {
    expect(baselineNet(null)).toBeNull();
    expect(baselineNet('壊れた')).toBeNull();
    expect(baselineNet('[{"netWeight":2180},{"netWeight":"300.5"}]')).toBe(2480.5);
  });

  it('前回の単価: 同じ買主・同じ品名・同じ税区分で、この伝票より前の最後の一枚', () => {
    const cur = slip({ slipId: 9, slipNo: 91300, transactionDate: '2026-10-20T09:00:00' });
    const all = [
      slip({ slipId: 1, transactionDate: '2026-10-10T09:00:00', items: [item({ unitPrice: 48 })] }),
      slip({ slipId: 2, transactionDate: '2026-10-14T09:00:00', items: [item({ unitPrice: 50 })] }),
      slip({ slipId: 3, transactionDate: '2026-10-25T09:00:00', items: [item({ unitPrice: 99 })] }),
      slip({ slipId: 4, transactionDate: '2026-10-18T09:00:00', customerId: 8, items: [item({ unitPrice: 77 })] }),
      slip({ slipId: 5, transactionDate: '2026-10-19T09:00:00', items: [item({ unitPrice: 55, priceTaxMode: 'INCL' })] }),
      cur,
    ];
    expect(lastPrice(all, cur, '架空新断', 'EXCL')).toBe(50);
    expect(lastPrice(all, cur, '架空新断', 'INCL')).toBe(55);
    expect(lastPrice(all, cur, '無い品名', 'EXCL')).toBeNull();
  });

  it('売りの控除の候補は 1% を 10kg 単位（今の引きと同じなら出さない）', () => {
    const l = line({ gross: 12480, empty: 4120, ded: 20 });
    expect(deductionSuggestion([l], l, 1)).toBe(80);
    expect(deductionSuggestion([l], l, null)).toBeNull();
    const same = line({ gross: 12480, empty: 4120, ded: 80 });
    expect(deductionSuggestion([same], same, 1)).toBeNull();
  });

  it('数の欄: 全角・カンマ・式を読む。読めなければ undefined・空は null', () => {
    expect(parseNumberInput('１２，４８０')).toEqual({ value: 12480, expression: false });
    expect(parseNumberInput('5200-3000')).toEqual({ value: 2200, expression: true });
    expect(parseNumberInput('(100+50)×2')).toEqual({ value: 300, expression: true });
    expect(parseNumberInput('')).toEqual({ value: null, expression: false });
    expect(parseNumberInput('abc').value).toBeUndefined();
    expect(parseNumberInput('52円').value).toBe(52);
  });

  it('正味を打つ: 重量以下なら差を引きに（総重量・空車はそのまま）・超えたら重量を正味に', () => {
    const l = line({ gross: 5200, empty: 3000, ded: 20 });
    const a = setNet([l], l, 2150);
    expect(a.line).toMatchObject({ gross: 5200, empty: 3000, ded: 50, dustRate: 0 });
    expect(a.note).toEqual({ kind: 'deduction', kg: 50, weight: 2200 });
    const b = setNet([l], l, 2300);
    expect(b.line).toMatchObject({ gross: 2300, empty: 0, ded: 0 });
    expect(computeLine([b.line], b.line).net).toBe(2300);
    const c = line({ key: 'c', gross: null, empty: null, w: 300, ded: 0, splitOf: 'p' });
    const p = line({ key: 'p' });
    expect(setNet([p, c], c, 290).line).toMatchObject({ w: 300, ded: 10 });
    expect(setNet([p, c], c, 310).line).toMatchObject({ w: 310, ded: 0 });
  });
});
