import { describe, expect, it } from 'vitest';
import { excludedOf, periodText, qtyText, selectedTotal, type HonninTotals } from './honninTotals';
import { totalsPrintHtml, totalsPrintTitle } from './honninTotalsPrint';
import type { SearchRow } from './honninSearch';

const slip = (slipId: number, reason?: string) => ({ slipId, reason }) as SearchRow;
const T: HonninTotals = {
  count: 2, amount: 1500, from: '2026-10-01', to: '2026-11-05',
  qty: [{ unit: 'kg', qty: 0.3 }, { unit: '本', qty: 4 }],
  products: [{ label: '<b>銅</b>', slips: 1, qty: [{ unit: 'kg', qty: 0.3 }], amount: 2000 }, { slips: 1, qty: [{ unit: '本', qty: 4 }], amount: 100 }],
  months: [{ label: '2026-11', slips: 2, qty: [{ unit: 'kg', qty: 0.3 }], amount: 1500 }],
  restSlips: 1, restAmount: -600,
  slips: [{ slipId: 1, qty: [{ unit: '本', qty: 4 }, { unit: 'kg', qty: 0.1 }], amount: 1000 }, { slipId: 2, qty: [{ unit: 'kg', qty: 0.2 }], amount: 500 }],
};

describe('合計の字', () => {
  it('kg は小数 1〜2 位、個数は整数のまま。単位は足さずに並べる', () => {
    expect(qtyText([{ unit: 'kg', qty: 1234 }, { unit: '本', qty: 4 }])).toBe('1,234.0 kg ＋ 4 本');
    expect(qtyText([{ unit: 'kg', qty: 21985.65 }])).toBe('21,985.65 kg');
    expect(qtyText([])).toBe('0 kg');
  });

  it('期間は 1 日だけならその日、記録が無ければ空', () => {
    expect(periodText(T)).toBe('2026/10/01 〜 2026/11/05');
    expect(periodText({ from: '2026-10-01', to: '2026-10-01' })).toBe('2026/10/01');
    expect(periodText({})).toBe('');
  });

  it('小計は出せる伝票だけ・0.1 + 0.2 の端数を残さない・kg が先', () => {
    expect(selectedTotal(T, [slip(1), slip(2)], new Set([1, 2]))).toEqual({ qty: [{ unit: 'kg', qty: 0.3 }, { unit: '本', qty: 4 }], amount: 1500 });
    expect(selectedTotal(T, [slip(1, 'VOID'), slip(2)], new Set([1, 2, 99]))).toEqual({ qty: [{ unit: 'kg', qty: 0.2 }], amount: 500 });
  });

  it('合計に入れない伝票を理由ごとに数える', () => {
    expect(excludedOf([slip(1), slip(2, 'VOID'), slip(3, 'VOID'), slip(4, 'SALE')])).toEqual({ voided: 2, sale: 1, unprinted: 0, deleted: 0, test: 0 });
  });
});

describe('合計表の紙', () => {
  const html = totalsPrintHtml(T, { name: '架空 <太郎>', birth: '1970-03-02' }, '2026/12/17 10:00', 't');
  it('🔴 客の名前と品名は字として出す（タグにしない）', () => {
    expect(html).toContain('架空 &lt;太郎&gt;');
    expect(html).toContain('&lt;b&gt;銅&lt;/b&gt;');
    expect(html).not.toContain('<b>銅</b>');
  });
  it('🔴 品目を足しても合計に届かない分は 1 行で出す（月別には出さない）', () => {
    expect(html.split('品目の明細に無い分')).toHaveLength(2);
    expect(html).toContain('¥-600');
    expect(totalsPrintHtml({ ...T, restSlips: 0 }, null, '', 't')).not.toContain('品目の明細に無い分');
  });
  it('人を選んでいなければ「全部の伝票」。ファイル名に使えない字は落とす', () => {
    expect(totalsPrintHtml(T, null, '', 't')).toContain('<p class="who">全部の伝票</p>');
    expect(totalsPrintTitle({ name: '架空 A/B' })).toBe('取引の合計_架空AB');
  });
});
