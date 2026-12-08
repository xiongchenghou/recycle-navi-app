import { describe, expect, it } from 'vitest';
import { recentRows, recentView } from './recent';

const s = (o: object) => ({ transactionDate: '2026-11-18T10:00:00', status: 'PRINTED', slipType: 'PURCHASE', totalAmount: 12345, totalNetWeight: 210.4, items: [{ productName: 'ピカ線' }], ...o });

describe('このお客様の最近（表示だけ）', () => {
  it('下書き・状態なし・作廃は出さない（後端の集計と同じ口径）', () => {
    const rows = recentRows([s({ status: 'SAVED' }), s({ status: null }), s({ status: 'VOID' }), s({ status: 'COMPLETED', totalAmount: 1 })]);
    expect(rows.map((r) => r.amount)).toEqual(['¥1']);
  });
  it('多くても 5 件・品名は 2 つまで＋ほか', () => {
    const rows = recentRows(Array.from({ length: 8 }, () => s({ items: [{ productName: 'A' }, { productName: 'B' }, { productName: 'C' }, { productName: 'A' }] })));
    expect(rows).toHaveLength(5);
    expect(rows[0].products).toBe('A・B ほか1');
    expect(rows[0].weight).toBe('210kg');
    expect(rows[0].date).toBe('11/18');
  });
  it('読めないときは「0 件」と言わない', () => {
    const v = recentView({ customerId: 1, loading: false, error: true, slips: null });
    expect(v.kind).toBe('error');
    expect(v.note).toMatch(/読めませんでした/);
    expect(v.note).not.toMatch(/記録はまだありません/);
    expect(v.note).toMatch(/無いという意味ではありません/);
  });
  it('前に読めた分があれば失敗しても消さない', () => {
    const v = recentView({ customerId: 1, loading: false, error: true, slips: [s({})] });
    expect(v.kind === 'error' && v.rows.length).toBe(1);
  });
  it('お客様未選択・本当に 0 件・読み込み中を言い分ける', () => {
    expect(recentView({ loading: false, error: false, slips: null }).kind).toBe('noCustomer');
    expect(recentView({ customerId: 1, loading: false, error: false, slips: [s({ status: 'SAVED' })] }).kind).toBe('empty');
    expect(recentView({ customerId: 1, loading: true, error: false, slips: null }).kind).toBe('loading');
  });
});
