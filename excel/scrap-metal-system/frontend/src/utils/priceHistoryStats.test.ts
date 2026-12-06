import { describe, expect, it } from 'vitest';
import type { PriceHistory } from '../types';
import {
  changeVia, jstToday, presetPeriod, sideValues, summarizeByDay, summarizeByProduct, summarizePriceHistory,
} from './priceHistoryStats';

let seq = 0;
const row = (createdAt: string, changeType: PriceHistory['changeType'], oldPrice: number, newPrice: number,
  extra: Partial<PriceHistory> = {}): PriceHistory => ({
  id: ++seq, productId: 1, productName: '砲金', oldPrice, newPrice, changeType, createdAt, ...extra,
});

describe('調価履歴の数え方（D 稿 DdU9utkGeoVAS3aqJKKsxz「怎么数」）', () => {
  it('値が本当に変わった行だけ数え、監査行と同値の行は数えない', () => {
    const rows = [
      row('2026-11-01T09:00:00', 'MANUAL', 1200, 1250),
      row('2026-11-01T09:05:00', 'RENAME', 1250, 1250, { changeReason: '名称変更: 砲金 → 砲金A' }),
      row('2026-11-02T09:00:00', 'MANUAL', 1250, 1250, { changeReason: 'ダスト率だけ' }),
      row('2026-11-03T09:00:00', 'CATEGORY', 1250, 1250),
      row('2026-11-04T09:00:00', 'MANUAL', 1250, 1240),
    ];
    const s = summarizePriceHistory(rows, 'buy', { from: '2026-11-01', to: '2026-11-30' });
    expect(s.count).toBe(2);
    expect(s.adjustDays).toBe(2);
    expect(s.entries).toHaveLength(5);
    expect(s.entries.filter(e => e.metadata).map(e => e.row.changeType)).toEqual(['CATEGORY', 'RENAME']);
    expect(s.start).toBe(1200);
    expect(s.end).toBe(1240);
    expect(s.diff).toBe(40);
    expect(s.pct).toBeCloseTo(40 / 1200 * 100);
    expect(s.high).toBe(1250);
    expect(s.low).toBe(1200);
  });

  it('期初は期間より前の最後の新値（無ければ期間内の最初の旧値）', () => {
    const rows = [
      row('2026-10-20T10:00:00', 'MANUAL', 1000, 1100),
      row('2026-10-25T10:00:00', 'MANUAL', 1100, 1150),
      row('2026-11-05T10:00:00', 'MANUAL', 1150, 1120),
    ];
    const s = summarizePriceHistory(rows, 'buy', { from: '2026-11-01', to: '2026-11-30' });
    expect(s.start).toBe(1150);
    expect(s.count).toBe(1);
    expect(s.series).toEqual([{ at: '2026-11-01T00:00:00', value: 1150 }, { at: '2026-11-05T10:00:00', value: 1120 }]);
    expect(summarizePriceHistory(rows, 'buy', {}).start).toBe(1000);
  });

  it('期間に動きが無ければ 0 回・差 0・期初＝期末＝前の値', () => {
    const rows = [row('2026-10-20T10:00:00', 'MANUAL', 1000, 1100)];
    const s = summarizePriceHistory(rows, 'buy', { from: '2026-11-01', to: '2026-11-30' });
    expect(s).toMatchObject({ count: 0, adjustDays: 0, start: 1100, end: 1100, diff: 0, pct: null });
    expect(summarizePriceHistory([], 'buy', { from: '2026-11-01' })).toMatchObject({ count: 0, start: null, diff: null });
    expect(summarizePriceHistory([], 'buy', { from: '2026-11-01' }, 1240)).toMatchObject({ count: 0, start: 1240, end: 1240, diff: 0 });
    // 期間より後にだけ動いた：期間中の値はその最初の旧値（今の値ではない）
    const later = [row('2026-12-05T10:00:00', 'MANUAL', 900, 950)];
    expect(summarizePriceHistory(later, 'buy', { from: '2026-11-01', to: '2026-11-30' }, 950)).toMatchObject({ count: 0, start: 900, end: 900 });
  });

  it('期間は JST の日付で両端を含む', () => {
    const rows = [
      row('2026-10-31T23:59:59', 'MANUAL', 1, 2),
      row('2026-11-01T00:00:00', 'MANUAL', 2, 3),
      row('2026-11-30T23:59:59', 'MANUAL', 3, 4),
      row('2026-12-01T00:00:00', 'MANUAL', 4, 5),
    ];
    expect(summarizePriceHistory(rows, 'buy', { from: '2026-11-01', to: '2026-11-30' }).count).toBe(2);
  });

  it('関連価格の追従（RELATION）は自分の履歴に数え、「联动」と出す', () => {
    const s = summarizePriceHistory([row('2026-11-02T10:00:00', 'RELATION', 1100, 1140, { changeReason: '関連価格: 「砲金」¥1200 −60' })], 'buy');
    expect(s.count).toBe(1);
    expect(s.entries[0].via).toBe('relation');
  });

  it('8 秒の取り消しの一対は数えず、両方に「已撤销」', () => {
    const rows = [
      row('2026-11-10T10:00:00', 'MANUAL', 1200, 1250, { changeSource: 'BOARD' }),
      row('2026-11-10T10:00:06', 'MANUAL', 1250, 1200, { changeSource: 'UNDO' }),
      row('2026-11-10T11:00:00', 'MANUAL', 1200, 1210, { changeSource: 'BOARD' }),
    ];
    const s = summarizePriceHistory(rows, 'buy');
    expect(s.count).toBe(1);
    expect(s.entries.map(e => [e.undone, e.counted])).toEqual([[false, true], [true, false], [true, false]]);
    expect(s.start).toBe(1200);
    expect(s.end).toBe(1210);
  });

  it('基の商品を取り消すと連動先にも RELATION が 2 行（source 無し）→ 値が戻る一対なら連動先でも数えない（Codex P2 #1777）', () => {
    const rows = [
      row('2026-11-10T10:00:00', 'RELATION', 1140, 1190, { changeReason: '関連価格: 「砲金」¥1250 −60' }),
      row('2026-11-10T10:00:05', 'RELATION', 1190, 1140, { changeReason: '関連価格: 「砲金」¥1200 −60' }),
    ];
    const s = summarizePriceHistory(rows, 'buy');
    expect(s.count).toBe(0);
    expect(s.entries.every(e => e.undone && !e.counted)).toBe(true);
    // 間が長い・値が戻っていない連動は本当の 2 回
    expect(summarizePriceHistory([
      row('2026-11-10T10:00:00', 'RELATION', 1140, 1190),
      row('2026-11-10T10:05:00', 'RELATION', 1190, 1140),
    ], 'buy').count).toBe(2);
    expect(summarizePriceHistory([
      row('2026-11-10T10:00:00', 'RELATION', 1140, 1190),
      row('2026-11-10T10:00:05', 'RELATION', 1190, 1150),
    ], 'buy').count).toBe(2);
  });

  it('11-20 より前の取り消し（source 無し）は 3 言語の理由の文で見分ける。値が戻っていない・間が長いものは取り消しではない', () => {
    const legacy = [
      row('2026-11-01T10:00:00', 'MANUAL', 100, 110),
      row('2026-11-01T10:00:05', 'MANUAL', 110, 100, { changeReason: '撤销刚才的修改' }),
    ];
    expect(summarizePriceHistory(legacy, 'buy').count).toBe(0);
    const notPair = [
      row('2026-11-01T10:00:00', 'MANUAL', 100, 110),
      row('2026-11-01T10:05:00', 'MANUAL', 110, 100, { changeSource: 'UNDO' }),
      row('2026-11-01T10:06:00', 'MANUAL', 100, 120),
      row('2026-11-01T10:06:05', 'MANUAL', 120, 105, { changeSource: 'UNDO' }),
    ];
    expect(summarizePriceHistory(notPair, 'buy').count).toBe(4);
  });

  it('売値は SALE_PRICE 行の数値列で数える。未設定は null・読めない旧い行は数えない', () => {
    const rows = [
      row('2026-11-01T10:00:00', 'SALE_PRICE', 1000, 1000, { oldSalePrice: null, newSalePrice: 1300 }),
      row('2026-11-02T10:00:00', 'MANUAL', 1000, 1050),
      row('2026-11-03T10:00:00', 'SALE_PRICE', 1050, 1050, { oldSalePrice: 1300, newSalePrice: 1350 }),
      row('2026-11-04T10:00:00', 'SALE_PRICE', 1050, 1050, { changeReason: '売値を手で直した' }),
    ];
    const sale = summarizePriceHistory(rows, 'sale');
    expect(sale.count).toBe(2);
    expect(sale.start).toBeNull();
    expect(sale.end).toBe(1350);
    expect(sale.diff).toBeNull();
    expect(sale.high).toBe(1350);
    expect(sale.low).toBe(1300);
    expect(sale.entries.map(e => e.diff)).toEqual([null, 50, null, null]);
    const buy = summarizePriceHistory(rows, 'buy');
    expect(buy.count).toBe(1);
    expect(sideValues(rows[3], 'sale')).toBeNull();
    expect(sideValues(rows[0], 'buy')).toBeNull();
  });

  it('0 円・処分費（負）からの % は出さない', () => {
    const s = summarizePriceHistory([row('2026-11-01T10:00:00', 'MANUAL', 0, 10), row('2026-11-02T10:00:00', 'MANUAL', -5, 3)], 'buy');
    expect(s.entries.map(e => e.pct)).toEqual([null, null]);
    expect(s.pct).toBeNull();
  });

  it('方式：source を優先し、無ければ種別・理由の文から', () => {
    expect(changeVia(row('x', 'MANUAL', 1, 2, { changeSource: 'SELECTOR' }))).toBe('selector');
    expect(changeVia(row('x', 'MANUAL', 1, 2, { changeSource: 'grid' }))).toBe('grid');
    expect(changeVia(row('x', 'MANUAL', 1, 2, { changeReason: '価格表でまとめて保存' }))).toBe('grid');
    expect(changeVia(row('x', 'MANUAL', 1, 2, { changeReason: '官网価格中心' }))).toBe('center');
    expect(changeVia(row('x', 'BATCH', 1, 2))).toBe('batch');
    expect(changeVia(row('x', 'RELATION', 1, 2))).toBe('relation');
    expect(changeVia(row('x', 'MANUAL', 1, 2))).toBe('manual');
  });
});

describe('期間の札', () => {
  it('30 天＝今日を含めて 30 日・全部は端なし', () => {
    expect(presetPeriod('30', '2026-11-20')).toEqual({ from: '2026-10-22', to: '2026-11-20' });
    expect(presetPeriod('365', '2026-03-01')).toEqual({ from: '2025-03-02', to: '2026-03-01' });
    expect(presetPeriod('all', '2026-11-20')).toEqual({ to: '2026-11-20' });
  });
  it('JST の今日は端末の時区に依らない', () => {
    expect(jstToday(new Date('2026-11-19T15:30:00Z'))).toBe('2026-11-20');
    expect(jstToday(new Date('2026-11-19T14:59:59Z'))).toBe('2026-11-19');
  });
});

describe('調価履歴ページの見方', () => {
  const rows = [
    row('2026-11-01T09:00:00', 'MANUAL', 1200, 1250, { productId: 1, operatorName: '熊' }),
    row('2026-11-01T09:30:00', 'MANUAL', 500, 480, { productId: 2, productName: '黄銅', operatorName: '佐藤' }),
    row('2026-11-01T10:00:00', 'RENAME', 480, 480, { productId: 2, productName: '真鍮' }),
    row('2026-11-03T09:00:00', 'MANUAL', 1250, 1260, { productId: 1, operatorName: '熊' }),
    row('2026-11-05T09:00:00', 'MANUAL', 70, 70, { productId: 3, productName: '鉄' }),
  ];
  it('按商品：動いた商品だけ・名前は最新の行から', () => {
    const list = summarizeByProduct(rows, 'buy', { from: '2026-11-01', to: '2026-11-30' });
    expect(list.map(r => [r.productId, r.productName, r.summary.count])).toEqual([[1, '砲金', 2], [2, '真鍮', 1]]);
    expect(list[0].lastAt).toBe('2026-11-03T09:00:00');
  });
  it('按调价日：日ごとの時間範囲・商品数・上げ下げ・誰（新しい日から）', () => {
    const days = summarizeByDay(rows, 'buy', { from: '2026-11-01', to: '2026-11-30' });
    expect(days.map(d => d.day)).toEqual(['2026-11-03', '2026-11-01']);
    expect(days[1]).toMatchObject({ firstAt: '2026-11-01T09:00:00', lastAt: '2026-11-01T09:30:00', products: 2, ups: 1, downs: 1, operators: ['熊', '佐藤'] });
    expect(days[1].entries.map(e => e.productId)).toEqual([2, 1]);
  });
});
