import { describe, expect, it } from 'vitest';
import { groupTaxNotice, taxAckKey, taxAckTargets, taxMadeOn } from './saleLedgerTaxNotice';

const reports = { '2026-10': { yearMonth: '2026-10', version: 2, generatedAt: '2026-11-11T09:05:00.123456' } };
const group = (slips: { slipId: number; taxNotice?: { acked: boolean; touched: boolean } | null }[], date = '2026-10-20') =>
  ({ key: `${date}|7`, date, slips });
const none = new Set<string>();

describe('groupTaxNotice（税理士資料を作った月の注意）', () => {
  it('印の無い伝票だけの仕切は何も言わない', () => {
    expect(groupTaxNotice(group([{ slipId: 1 }, { slipId: 2, taxNotice: null }]), reports, none)).toEqual({ kind: 'none' });
  });

  it('まだ聞いていない仕切は ask（月・作った日・版を言える）', () => {
    expect(groupTaxNotice(group([{ slipId: 1, taxNotice: { acked: false, touched: false } }]), reports, none))
      .toEqual({ kind: 'ask', yearMonth: '2026-10', month: 10, madeOn: '11/11', version: 2, ackKey: '2026-10-20|7@2' });
  });

  it('1 枚でも押してあれば聞き直さない', () => {
    const g = group([{ slipId: 1, taxNotice: { acked: false, touched: false } }, { slipId: 2, taxNotice: { acked: true, touched: false } }]);
    expect(groupTaxNotice(g, reports, none).kind).toBe('known');
  });

  it('押していなくても、もう直してある仕切は聞き直さない（別の画面で直した・記録の送信に失敗した後で直した）', () => {
    expect(groupTaxNotice(group([{ slipId: 1, taxNotice: { acked: false, touched: true } }]), reports, none).kind).toBe('known');
  });

  it('この画面で押した印は、その版にだけ効く（作り直したらもう一度聞く）', () => {
    const g = group([{ slipId: 1, taxNotice: { acked: false, touched: false } }]);
    expect(groupTaxNotice(g, reports, new Set([taxAckKey(g.key, 2)])).kind).toBe('known');
    expect(groupTaxNotice(g, reports, new Set([taxAckKey(g.key, 1)])).kind).toBe('ask');
    expect(groupTaxNotice(g, reports, new Set([taxAckKey('2026-10-21|7', 2)])).kind).toBe('ask');
  });

  it('版が読めないとき（旧い後端・月の食い違い）は聞かない', () => {
    const g = group([{ slipId: 1, taxNotice: { acked: false, touched: false } }]);
    expect(groupTaxNotice(g, undefined, none)).toEqual({ kind: 'none' });
    expect(groupTaxNotice(g, { '2026-09': reports['2026-10'] }, none)).toEqual({ kind: 'none' });
  });
});

describe('taxMadeOn', () => {
  it('JST の壁時計の文字列を、文字のまま月/日にする（0 は付けない）', () => {
    expect(taxMadeOn('2026-11-01T00:30:00')).toBe('11/1');
    expect(taxMadeOn('2026-03-09T23:59:59.999')).toBe('3/9');
  });
  it('読めない値は空（「NaN/NaN」と書かない）', () => {
    expect(taxMadeOn('')).toBe('');
    expect(taxMadeOn('きのう')).toBe('');
  });
});

describe('taxAckTargets', () => {
  it('版が効いていて、まだ押していない伝票だけ', () => {
    expect(taxAckTargets([
      { slipId: 1 }, { slipId: 2, taxNotice: { acked: true, touched: false } },
      { slipId: 3, taxNotice: { acked: false, touched: true } }, { slipId: 4, taxNotice: { acked: false, touched: false } },
    ])).toEqual([3, 4]);
  });
});
