import { describe, it, expect } from 'vitest';
import { buildLedgerDelta, buildTypicalDayDelta, type DailyMetricPoint } from './cashLedgerDelta';

describe('buildLedgerDelta', () => {
  it('増えていれば up、+記号つき', () => {
    const d = buildLedgerDelta(120, 100);
    expect(d.tone).toBe('up');
    expect(d.percent).toBe(20);
    expect(d.text).toBe('+20%');
  });

  it('減っていれば down、+記号なし', () => {
    const d = buildLedgerDelta(80, 100);
    expect(d.tone).toBe('down');
    expect(d.percent).toBe(-20);
    expect(d.text).toBe('-20%');
  });

  it('閾値未満の変化は flat', () => {
    const d = buildLedgerDelta(101, 100); // 1%
    expect(d.tone).toBe('flat');
  });

  it('閾値ちょうどは flat 側に含めない（未満だけ）', () => {
    const d = buildLedgerDelta(103, 100); // ちょうど3%、既定閾値3
    expect(d.tone).toBe('up');
  });

  /** ★0除算で +Infinity% を出さないための本丸 */
  it('previous が 0 で current が正なら tone=new、percent は null', () => {
    const d = buildLedgerDelta(500, 0);
    expect(d.tone).toBe('new');
    expect(d.percent).toBeNull();
    expect(d.text).not.toContain('Infinity');
  });

  it('current も previous も 0 なら flat（±0）', () => {
    const d = buildLedgerDelta(0, 0);
    expect(d.tone).toBe('flat');
    expect(d.text).toBe('±0');
  });

  it('current/previous が null/undefined なら tone=none', () => {
    expect(buildLedgerDelta(null, 100).tone).toBe('none');
    expect(buildLedgerDelta(100, undefined).tone).toBe('none');
    expect(buildLedgerDelta(null, null).tone).toBe('none');
  });

  it('flatThresholdPercent を上書きできる', () => {
    const d = buildLedgerDelta(105, 100, { flatThresholdPercent: 10 });
    expect(d.tone).toBe('flat');
  });
});

function pt(date: string, count: number, cashOut = 0, nonCashOut = 0, refill = 0): DailyMetricPoint {
  return { date, count, cashOut, nonCashOut, refill };
}

describe('buildTypicalDayDelta', () => {
  // 2026-08 の火曜日: 4, 11, 18, 25（today=18 を除くと 3 サンプル）
  const window: DailyMetricPoint[] = [
    pt('2026-08-04', 10, 1000000), // 火
    pt('2026-08-11', 10, 2000000), // 火
    pt('2026-08-18', 10, 3000000), // 火（today）
    pt('2026-08-25', 10, 2500000), // 火
    pt('2026-08-05', 10, 9999999), // 水（別曜日、混ぜてはいけない）
  ];

  it('同じ曜日のサンプルが3件以上あれば same-weekday を使う', () => {
    const today = pt('2026-08-18', 10, 3000000);
    const d = buildTypicalDayDelta(today, window, 'cashOut');
    expect(d.basis).toBe('same-weekday');
    // 火曜のうち today を除く = [1,000,000 / 2,000,000 / 2,500,000] の中央値 2,000,000
    expect(d.tone).toBe('up'); // 3,000,000 vs 2,000,000
  });

  it('today 自身は比較対象の window から除かれる（自己一致しない）', () => {
    const today = pt('2026-08-18', 10, 3000000);
    const small = [today]; // today しか無い
    const d = buildTypicalDayDelta(today, small, 'cashOut');
    expect(d.basis).toBe('none'); // today を除くと0件
  });

  it('平均でなく中央値を使う — 1件の外れ値に引っ張られない', () => {
    const skewed: DailyMetricPoint[] = [
      pt('2026-08-04', 1, 100000), // 火
      pt('2026-08-11', 1, 110000), // 火
      pt('2026-08-25', 1, 30000000), // 火・極端な外れ値
    ];
    const today = pt('2026-08-18', 1, 105000); // 火
    const d = buildTypicalDayDelta(today, skewed, 'cashOut');
    // 中央値 110,000 と比較すれば -4.5% ほどの小差で済む。
    // 平均（約 1,010 万）と比べれば -99% の「激減」判定になってしまうところ
    expect(d.basis).toBe('same-weekday');
    expect(d.percent).not.toBeNull();
    expect(Math.abs(d.percent as number)).toBeLessThan(20);
  });

  it('同曜日サンプルが2件以下なら全日の中央値へ退避する', () => {
    const thin: DailyMetricPoint[] = [
      pt('2026-08-04', 1, 100000), // 火 x1（今日を除くと同曜日1件のみ）
      pt('2026-08-05', 1, 200000), // 水
      pt('2026-08-06', 1, 300000), // 木
      pt('2026-08-07', 1, 400000), // 金
    ];
    const today = pt('2026-08-18', 1, 250000); // 火（thin内には同曜日が1件しか無い）
    const d = buildTypicalDayDelta(today, thin, 'cashOut');
    expect(d.basis).toBe('all-days');
  });

  /** ★2サンプルから「普段より340%多い」を言わせない下限 */
  it('全体でも3件未満なら basis=none で何も断定しない', () => {
    const tiny: DailyMetricPoint[] = [pt('2026-08-04', 1, 100000), pt('2026-08-05', 1, 200000)];
    const today = pt('2026-08-18', 1, 900000);
    const d = buildTypicalDayDelta(today, tiny, 'cashOut');
    expect(d.basis).toBe('none');
    expect(d.tone).toBe('none');
  });

  it('count / grossOut など metric を切り替えられる', () => {
    const w: DailyMetricPoint[] = [
      pt('2026-08-04', 5, 100, 50),
      pt('2026-08-11', 6, 100, 50),
      pt('2026-08-25', 7, 100, 50),
    ];
    const today = pt('2026-08-18', 20, 100, 50);
    const dCount = buildTypicalDayDelta(today, w, 'count');
    const dGross = buildTypicalDayDelta(today, w, 'grossOut');
    expect(dCount.tone).toBe('up'); // 20 vs 中央値6
    expect(dGross.tone).toBe('flat'); // 150 vs 150、差なし
  });
});
