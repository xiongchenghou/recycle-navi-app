import { describe, expect, it } from 'vitest';
import {
  OVERVIEW_ITEM_LIMIT,
  WIDE_TREND_QUERY,
  overviewItems,
  leaveTrendPage,
  stageFit,
  stageKeyAction,
  endLabelBase,
  TREND_GROUPS,
  TREND_PERIODS,
  chartGeometry,
  dayNumber,
  endsToday,
  formatMd,
  formatYmd,
  followsOtherMarket,
  initialTrendLocale,
  itemChangeDir,
  itemName,
  labelWidth,
  midTickIndex,
  nearestIndex,
  refLabelSpot,
  niceTicks,
  parseTrend,
  signedPercent,
  signedYen,
  slicePeriod,
  summarize,
  tablePoints,
  todayJst,
  yen,
  type TrendPoint,
} from './metalTrend';
import { LINK_KEY } from '../pages/metalTrendLabels';

/** 連続した日の点を作る（最後の日 = end） */
function daily(end: string, values: number[]): TrendPoint[] {
  const last = dayNumber(end)!;
  return values.map((v, i) => {
    const day = last - (values.length - 1 - i);
    return { d: new Date(day * 86400000).toISOString().slice(0, 10), v, day };
  });
}

describe('parseTrend 応答の消毒', () => {
  it('壊れた応答・空の応答でも 5 つの組は必ず在る（画面の形を崩さない）', () => {
    for (const raw of [null, undefined, 'x', 42, {}, { groups: 'x', metals: [] }]) {
      const t = parseTrend(raw);
      expect(t.asOf).toBeNull();
      expect(t.groups.map(g => g.id)).toEqual(['copper', 'brass', 'aluminum', 'stainless', 'wire']);
      expect(t.groups.every(g => g.products.length === 0)).toBe(true);
      expect(t.metals.COPPER).toEqual([]);
      expect(t.metals.ALUMINUM).toEqual([]);
      expect(t.metals.NICKEL).toEqual([]);
    }
  });

  it('組と相場の対応（真鍮・電線は銅、ステンレスはニッケル）', () => {
    expect(TREND_GROUPS.map(g => [g.id, g.metal])).toEqual([
      ['copper', 'COPPER'], ['brass', 'COPPER'], ['aluminum', 'ALUMINUM'], ['stainless', 'NICKEL'], ['wire', 'COPPER'],
    ]);
  });

  it('🔴 自分の相場を持たない種類（頭に当店価格を出す・大王 11-22）は真鍮・ステンレス・電線だけ', () => {
    expect(TREND_GROUPS.filter(g => followsOtherMarket(g.id)).map(g => g.id)).toEqual(['brass', 'stainless', 'wire']);
    // 「連動します」の一言を持つ種類と同じ集合（片方だけ増やすと、一言は出るのに頭が銅のまま等に割れる）
    expect(TREND_GROUPS.filter(g => followsOtherMarket(g.id)).map(g => g.id).sort()).toEqual(Object.keys(LINK_KEY).sort());
  });

  it('点は日付順に並べ、同じ日は後の値・壊れた点は捨てる', () => {
    const t = parseTrend({
      asOf: '2026-11-19',
      metals: {
        COPPER: [
          { d: '2026-11-19', v: 2020 },
          { d: '2026-11-17', v: 2000 },
          { d: '2026-11-17', v: 2010 },
          { d: 'x', v: 1 },
          { d: '2026-11-18', v: 0 },
          { d: '2026-11-18', v: 'abc' },
          { d: '2026-02-31', v: 5 },
          null,
        ],
        GOLD: [{ d: '2026-11-19', v: 1 }],
      },
    });
    expect(t.asOf).toBe('2026-11-19');
    expect(t.metals.COPPER.map(p => [p.d, p.v])).toEqual([['2026-11-17', 2010], ['2026-11-19', 2020]]);
    expect(Object.keys(t.metals).sort()).toEqual(['ALUMINUM', 'COPPER', 'NICKEL']);
  });

  it('数字が文字列で来ても読む（BigDecimal の出し方が変わっても落ちない）', () => {
    const t = parseTrend({ metals: { NICKEL: [{ d: '2026-11-18', v: '2400.5' }, { d: '2026-11-19', v: '2410' }] } });
    expect(t.metals.NICKEL.map(p => p.v)).toEqual([2400.5, 2410]);
  });

  it('品目: 単価・最高・幅・店頭での 4 通り。値が足りない品目は「店頭で」へ倒す（0 円や NaN を出さない）', () => {
    const t = parseTrend({
      groups: [
        {
          id: 'wire', metal: 'COPPER', products: [
            { name: 'ピカ線', nameZh: '光亮铜', nameEn: 'Bare bright', unit: 'kg', mode: 'price', price: 1700, changeDiff: -60, changeDate: '2026-11-17' },
            { name: '雑線', mode: 'range', priceLow: 300, priceHigh: 600 },
            { name: '被覆線', mode: 'ask' },
            { name: '上銅', mode: 'highest', price: 1800, changeDiff: 20, changeDate: '2026-11-16' },
            { name: '上限なし', mode: 'highest' },
            { name: '値なし', mode: 'price' },
            { name: '幅が片方', mode: 'range', priceLow: 300 },
            { name: '知らない出し方', mode: 'secret', price: 9 },
            { name: '  ', mode: 'price', price: 1 },
            { mode: 'price', price: 1 },
          ],
        },
        { id: 'unknown', products: [{ name: 'x', mode: 'price', price: 1 }] },
      ],
    });
    const wire = t.groups.find(g => g.id === 'wire')!;
    expect(wire.products.map(p => [p.name, p.mode])).toEqual([
      ['ピカ線', 'price'], ['雑線', 'range'], ['被覆線', 'ask'], ['上銅', 'highest'], ['上限なし', 'ask'],
      ['値なし', 'ask'], ['幅が片方', 'ask'], ['知らない出し方', 'ask'],
    ]);
    // 「最高」は上限の値。ただの単価（price）に化けさせない（官网は「最高 ¥X」・Codex P2 #1758）
    expect(wire.products[3]).toMatchObject({ mode: 'highest', price: 1800, changeDiff: 20, changeDate: '2026-11-16' });
    expect(wire.products[0]).toMatchObject({ price: 1700, changeDiff: -60, changeDate: '2026-11-17', unit: 'kg' });
    expect(wire.products[1]).toMatchObject({ priceLow: 300, priceHigh: 600 });
    // 「店頭で」の品目に値段を残さない
    expect(wire.products[7].price).toBeUndefined();
    expect(t.groups.find(g => g.id === 'copper')!.products).toEqual([]);
  });

  it('前回よりの差額は「差額と日付が両方ある」ときだけ（片方だけなら出さない）', () => {
    const t = parseTrend({
      groups: [{ id: 'copper', products: [
        { name: 'a', mode: 'price', price: 100, changeDiff: 10 },
        { name: 'b', mode: 'price', price: 100, changeDate: '2026-11-17' },
        { name: 'c', mode: 'price', price: 100, changeDiff: 0, changeDate: '2026-11-17' },
      ] }],
    });
    for (const p of t.groups[0].products) {
      expect(p.changeDiff).toBeUndefined();
      expect(p.changeDate).toBeUndefined();
    }
  });
});

describe('slicePeriod 期間の切り出し', () => {
  const year = daily('2026-11-19', Array.from({ length: 400 }, (_, i) => 1000 + i));

  it('期間は 1週間・1か月・3か月・1年', () => {
    expect(TREND_PERIODS.map(p => [p.id, p.days])).toEqual([['w1', 7], ['m1', 30], ['m3', 91], ['y1', 365]]);
  });

  it('最後の点から N 日前の点が始まり', () => {
    const s = slicePeriod(year, 7);
    expect(s.short).toBe(false);
    expect(s.points[0].d).toBe('2026-11-12');
    expect(s.points[s.points.length - 1].d).toBe('2026-11-19');
    expect(s.points).toHaveLength(8);
  });

  it('N 日前ちょうどに点が無ければ、その直前の値を N 日前の値として使う（土日・祝日）', () => {
    const pts = year.filter(p => p.d !== '2026-11-12' && p.d !== '2026-11-11');
    const s = slicePeriod(pts, 7);
    expect(s.short).toBe(false);
    expect(s.points[0]).toMatchObject({ d: '2026-11-12', v: pts.find(p => p.d === '2026-11-10')!.v });
    expect(s.points[1].d).toBe('2026-11-13');
  });

  it('🔴 記録が期間より短いときは在るだけを出し short を立てる（「1年前」と言わない）', () => {
    const s = slicePeriod(daily('2026-11-19', [100, 101, 102]), 365);
    expect(s.short).toBe(true);
    expect(s.points.map(p => p.d)).toEqual(['2026-11-17', '2026-11-18', '2026-11-19']);
  });

  it('🔴 N 日前より 10 日を超えて古い点しか無いときも short（古い値を「1か月前の値」にしない）', () => {
    const old = { d: '2026-01-01', v: 500, day: dayNumber('2026-01-01')! };
    const s = slicePeriod([old, ...daily('2026-11-19', [100, 101, 102])], 30);
    expect(s.short).toBe(true);
    expect(s.points[0].d).toBe('2026-11-17');
  });

  it('点が無ければ空', () => {
    expect(slicePeriod([], 7)).toEqual({ points: [], short: false });
  });
});

describe('summarize 一言の結論', () => {
  it('値下がり: 差額は画面に出す 2 つの数字の差と一致する', () => {
    const s = summarize(daily('2026-11-19', [1900.4, 1880, 1867.6]))!;
    expect(s).toMatchObject({ from: 1900, to: 1868, diff: -32, dir: 'down', fromDate: '2026-11-17', toDate: '2026-11-19' });
    expect(s.pct).toBeCloseTo(-1.684, 2);
  });

  it('値上がり', () => {
    expect(summarize(daily('2026-11-19', [400, 410]))).toMatchObject({ diff: 10, dir: 'up' });
  });

  it('🔴 0.5% 未満の動きは「ほぼ横ばい」（¥2000 が ¥2009 でも値上がりと言わない）', () => {
    expect(summarize(daily('2026-11-19', [2000, 2009]))!.dir).toBe('flat');
    expect(summarize(daily('2026-11-19', [2000, 1991]))!.dir).toBe('flat');
    expect(summarize(daily('2026-11-19', [2000, 2010]))!.dir).toBe('up');
    expect(summarize(daily('2026-11-19', [2000, 1990]))!.dir).toBe('down');
  });

  it('点が 2 つ無ければ結論を出さない', () => {
    expect(summarize([])).toBeNull();
    expect(summarize(daily('2026-11-19', [1]))).toBeNull();
  });
});

describe('図の形', () => {
  const box = { width: 400, height: 230, left: 46, right: 16, top: 24, bottom: 26 };

  it('横は日付に比例する（点の間が空いていれば線も空ける）', () => {
    const pts = [
      { d: '2026-11-09', v: 100, day: dayNumber('2026-11-09')! },
      { d: '2026-11-10', v: 110, day: dayNumber('2026-11-10')! },
      { d: '2026-11-19', v: 120, day: dayNumber('2026-11-19')! },
    ];
    const g = chartGeometry(pts, box)!;
    expect(g.xs[0]).toBe(46);
    expect(g.xs[2]).toBe(384);
    expect(g.xs[1]).toBeCloseTo(46 + 338 / 10, 5);
    // 高い値ほど上（y が小さい）で、枠の中に収まる
    expect(g.ys[2]).toBeLessThan(g.ys[0]);
    for (const y of g.ys) {
      expect(y).toBeGreaterThanOrEqual(box.top);
      expect(y).toBeLessThanOrEqual(box.height - box.bottom);
    }
    expect(g.line.startsWith('M46.0,')).toBe(true);
    expect(g.area.endsWith('Z')).toBe(true);
    expect(g.ticks.length).toBeGreaterThanOrEqual(2);
  });

  it('値が全部同じでも割り算で落ちない（線は枠の中）', () => {
    const g = chartGeometry(daily('2026-11-19', [2000, 2000, 2000]), box)!;
    for (const y of g.ys) expect(Number.isFinite(y)).toBe(true);
    expect(g.ys[0]).toBeGreaterThan(box.top);
    expect(g.ys[0]).toBeLessThan(box.height - box.bottom);
  });

  it('点が 2 つ無ければ図を作らない', () => {
    expect(chartGeometry(daily('2026-11-19', [1]), box)).toBeNull();
  });

  it('目盛りは切りのよい数', () => {
    expect(niceTicks(1812, 1935, 4)).toEqual([1850, 1900]);
    expect(niceTicks(1812, 1872, 4)).toEqual([1820, 1840, 1860]);
    expect(niceTicks(395, 412, 4)).toEqual([395, 400, 405, 410]);
    expect(niceTicks(5, 5, 4)).toEqual([]);
  });

  it('指の位置にいちばん近い点', () => {
    const xs = [46, 100, 200, 384];
    expect(nearestIndex(xs, -50)).toBe(0);
    expect(nearestIndex(xs, 72)).toBe(0);
    expect(nearestIndex(xs, 74)).toBe(1);
    expect(nearestIndex(xs, 300)).toBe(3);
    expect(nearestIndex(xs, 9999)).toBe(3);
    expect(nearestIndex([], 10)).toBe(-1);
  });

  it('数字の表は新しい日が上・多くても 8 行・最初と最後の日を必ず含む', () => {
    const pts = daily('2026-11-19', Array.from({ length: 92 }, (_, i) => i + 1));
    const rows = tablePoints(pts);
    expect(rows.length).toBeLessThanOrEqual(8);
    expect(rows[0].d).toBe('2026-11-19');
    expect(rows[rows.length - 1].d).toBe(pts[0].d);
    expect(tablePoints(daily('2026-11-19', [1, 2, 3])).map(p => p.v)).toEqual([3, 2, 1]);
  });
});

describe('表示の書式', () => {
  it('円は四捨五入して 3 桁区切り', () => {
    expect(yen(1867.6)).toBe('¥1,868');
    expect(yen(0)).toBe('¥0');
    // 向きは矢印と言葉が言う。金額そのものには負号を付けない（「前回より ▼ ¥40」）
    expect(yen(-40)).toBe('¥40');
  });

  it('差額は符号つき（＋・−・±）', () => {
    expect(signedYen(60)).toBe('+¥60');
    expect(signedYen(-1250)).toBe('−¥1,250');
    expect(signedYen(0)).toBe('±¥0');
  });

  it('割合は小数 1 桁・符号つき', () => {
    expect(signedPercent(1.684)).toBe('+1.7%');
    expect(signedPercent(-1.684)).toBe('−1.7%');
    expect(signedPercent(0)).toBe('0.0%');
  });

  it('日付', () => {
    expect(formatMd('2026-11-09')).toBe('11/9');
    expect(formatYmd('2026-01-05')).toBe('2026/1/5');
    expect(formatMd('x')).toBe('');
    expect(dayNumber('2026-02-31')).toBeNull();
  });

  it('🔴 「今日」は日本時間で決める（UTC の夜 = 日本の翌朝）', () => {
    expect(todayJst(Date.UTC(2026, 10, 18, 14, 59))).toBe('2026-11-18');
    expect(todayJst(Date.UTC(2026, 10, 18, 15, 0))).toBe('2026-11-19');
  });

  it('線の終わりが今日のときだけ「今日」と書く', () => {
    const now = Date.UTC(2026, 10, 19, 1, 0);
    expect(endsToday('2026-11-19', now)).toBe(true);
    expect(endsToday('2026-11-18', now)).toBe(false);
  });

  it('品目の差額の向き', () => {
    expect(itemChangeDir(10)).toBe('up');
    expect(itemChangeDir(-10)).toBe('down');
    expect(itemChangeDir(undefined)).toBe('flat');
  });
});

describe('言語', () => {
  it('保存してあればそれ・無ければ端末の言語（中国語/英語以外は日本語）', () => {
    expect(initialTrendLocale('en-US', 'ja-JP')).toBe('en-US');
    expect(initialTrendLocale(null, 'zh-CN')).toBe('zh-CN');
    expect(initialTrendLocale(null, 'zh-TW')).toBe('zh-CN');
    expect(initialTrendLocale(null, 'en-GB')).toBe('en-US');
    expect(initialTrendLocale(null, 'ja')).toBe('ja-JP');
    expect(initialTrendLocale(null, 'vi-VN')).toBe('ja-JP');
    expect(initialTrendLocale('xx', undefined)).toBe('ja-JP');
  });

  it('品名はその言語の名前が在ればそれ・無ければ日本語の名前', () => {
    const item = { name: 'ピカ線', nameZh: '光亮铜', nameEn: 'Bare bright', mode: 'ask' as const };
    expect(itemName(item, 'ja-JP')).toBe('ピカ線');
    expect(itemName(item, 'zh-CN')).toBe('光亮铜');
    expect(itemName(item, 'en-US')).toBe('Bare bright');
    expect(itemName({ name: 'ピカ線', mode: 'ask' }, 'zh-CN')).toBe('ピカ線');
  });
});

describe('図の札の置き場所（本番の写しで実際に重なった 2 件・2026-11-19）', () => {
  it('🔴 横軸の真ん中の日付は「時間の真ん中」にいちばん近い点（点の数の真ん中ではない）', () => {
    // 建値は点の間隔が不揃い: 前半に点が固まり、最後の 13 日は 1 本の横線。数の真ん中（3 番）は左端のすぐ隣で、左の札と並んで読めない
    const xs = [46, 60, 75, 90, 105, 190, 359];
    expect(midTickIndex(xs)).toBe(5);
  });

  it('真ん中の近くに点が無ければ出さない（端の札の隣へ置かない）', () => {
    expect(midTickIndex([46, 60, 359])).toBe(-1);
    expect(midTickIndex([46, 345, 359])).toBe(-1);
    expect(midTickIndex([46, 359])).toBe(-1);
    expect(midTickIndex([])).toBe(-1);
  });

  // 期首の値の札。箱: 右は x=[xe-10-幅, xe-10]・左は x=[xs[0]+6, xs[0]+6+幅]。
  // 縦は期首の線の外側（終わりの点と逆の側）: 上なら基線＝期首−8（字は −19〜−5）、下なら基線＝期首+16（+5〜+19）
  const BOUNDS = [12, 250] as const;

  it('🔴 期首の値の札は右（線の終わりの手前）へ置く —— 左は線がそこから始まるので、最初の動きで札を横切る', () => {
    expect(refLabelSpot([46, 120, 200, 359], [100, 60, 150, 170], 80, ...BOUNDS)).toEqual({ side: 'right', base: 92 });
  });

  it('🔴 右の箱を線が横切るなら左へ（本番の写し: 銅・9/1 から。右端の手前で線が期首の高さを上へ越えた）', () => {
    // x=300 で 80 まで上がる山が右の箱（x 269〜349・y 81〜95）を通る。左の箱は線が下に居るので空いている
    expect(refLabelSpot([46, 150, 280, 300, 320, 359], [100, 140, 130, 80, 130, 150], 80, ...BOUNDS)).toEqual({ side: 'left', base: 92 });
    // 箱の中に頂点が無くても、またぐ線分が通れば横切ったとみなす
    expect(refLabelSpot([46, 140, 250, 359], [100, 130, 40, 150], 80, ...BOUNDS)).toEqual({ side: 'left', base: 92 });
  });

  it('🔴 左右とも塞がっていれば、期首の線から 8px ずつ離して空きを探す（本番の写し: ニッケル・1か月）', () => {
    // 基線 92・84 は左右とも線が通る（左は始まってすぐ 85 へ、右は 85 の山）。76（字は 65〜79）で右が空く
    expect(refLabelSpot([46, 80, 150, 300, 359], [100, 85, 140, 85, 150], 80, ...BOUNDS)).toEqual({ side: 'right', base: 76 });
  });

  it('図の外へは出さない・どこも空いていなければ元の場所（右・線のすぐ外）', () => {
    // 上の限りを 80 にすると 76 は使えない
    expect(refLabelSpot([46, 80, 150, 300, 359], [100, 85, 140, 85, 150], 80, 80, 250)).toEqual({ side: 'right', base: 92 });
    // 左右に縦の線が通り、3 段とも塞がる
    expect(refLabelSpot([46, 60, 100, 300, 330, 359], [100, 20, 100, 100, 20, 150], 80, ...BOUNDS)).toEqual({ side: 'right', base: 92 });
  });

  it('終わりが期首より上なら札は線の下側で同じ判定をする', () => {
    expect(refLabelSpot([46, 200, 300, 359], [100, 60, 110, 40], 80, ...BOUNDS)).toEqual({ side: 'left', base: 116 });
    expect(refLabelSpot([46, 200, 300, 359], [100, 60, 50, 40], 80, ...BOUNDS)).toEqual({ side: 'right', base: 116 });
  });

  it('札の幅の見積り: 全角 12px・半角 7px（「1か月前 ¥2,380」）・太字 13px は 13/8', () => {
    expect(labelWidth('1か月前 ¥2,380')).toBe(7 + 12 * 3 + 7 + 7 * 6);
    expect(labelWidth('11/8 ¥485', 13, 8)).toBe(8 * 9);
    expect(labelWidth('')).toBe(0);
  });

  // 終わりの値の札。箱は x=[xe-10-幅, xe-10]。点の下なら基線＝終わり+20（字は +8〜+23）、上なら −11（−23〜−8）
  it('終わりの値の札は、ふだんは期首の線と逆の側（下がって終わったなら点の下）', () => {
    expect(endLabelBase([46, 200, 359], [100, 120, 170], 80, ...BOUNDS)).toBe(190);
    expect(endLabelBase([46, 200, 359], [170, 120, 100], 80, ...BOUNDS)).toBe(89);
    expect(endLabelBase([46, 359], [100, 100], 80, ...BOUNDS)).toBe(89);
  });

  it('🔴 その側を線が横切るなら反対側へ（終わりの手前の谷が札を通る）', () => {
    // 下がって終わる（期首 60 → 終わり 150）。手前で 190 まで下がる谷が点の下の箱を通る。上の箱（127〜142）は空いている
    expect(endLabelBase([46, 250, 320, 359], [60, 150, 190, 150], 80, ...BOUNDS)).toBe(139);
    // 上がって終わる側も同じ
    expect(endLabelBase([46, 250, 320, 359], [150, 60, 30, 60], 80, ...BOUNDS)).toBe(80);
  });

  it('🔴 両側とも塞がっていれば、点から 8px ずつ離して空きを探す（本番の写し: アルミ・9/1 から。終わりの手前が細かく上下する）', () => {
    // 下は谷（190）・上は山（120）が通る。+20/−11、+28/−19、+36/−27、+44 は塞がり、−35（字は 103〜118）で空く
    expect(endLabelBase([46, 250, 300, 330, 359], [60, 150, 190, 120, 150], 80, ...BOUNDS)).toBe(115);
  });

  it('期首の点線を越える側へは置かない・図の外へ出さない・どこも空いていなければ元の場所', () => {
    // 期首 130・終わり 150: 上側は点線に掛かるので使えない。下は 4 段とも谷が通る → 元の場所（点のすぐ下）
    expect(endLabelBase([46, 250, 320, 359], [130, 150, 190, 150], 80, ...BOUNDS)).toBe(170);
    // 点の下が図の外（下の限り 180）: 横軸の日付と重なるので上へ
    expect(endLabelBase([46, 200, 359], [100, 160, 170], 80, 12, 180)).toBe(159);
  });
});

describe('全画面（柜台の横長の画面・大王 2026-11-21）', () => {
  it('舞台は縦横比を保って画面に収め、余りは両側へ均等に空ける', () => {
    expect(stageFit(1600, 900)).toEqual({ scale: 1, x: 0, y: 0 });
    // 27 寸（1920×1080 の窓）: 1.2 倍・余りなし
    expect(stageFit(1920, 1080)).toEqual({ scale: 1.2, x: 0, y: 0 });
    // iPad 横（1024×768）: 幅で決まり、上下に空き
    const ipad = stageFit(1024, 768);
    expect(ipad.scale).toBeCloseTo(0.64);
    expect(ipad.x).toBe(0);
    expect(ipad.y).toBeCloseTo((768 - 900 * 0.64) / 2);
    // 横長すぎる窓: 高さで決まり、左右に空き
    const wide = stageFit(2400, 900);
    expect(wide.scale).toBe(1);
    expect(wide.x).toBe(400);
    // 寸法が取れない間（0）は等倍のまま —— NaN で舞台を消さない
    expect(stageFit(0, 0)).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('一覧の札には買取価格を 2 品目まで・残りは数だけ', () => {
    expect(overviewItems(['a', 'b', 'c', 'd'])).toEqual({ shown: ['a', 'b'], rest: 2 });
    expect(overviewItems(['a', 'b'])).toEqual({ shown: ['a', 'b'], rest: 0 });
    expect(overviewItems(['a'])).toEqual({ shown: ['a'], rest: 0 });
    expect(overviewItems([])).toEqual({ shown: [], rest: 0 });
    expect(OVERVIEW_ITEM_LIMIT).toBe(2);
  });

  it('キー: Esc＝一覧へ・1〜5＝その品目・修飾キーつきは奪わない', () => {
    expect(stageKeyAction('Escape', {}, 5)).toEqual({ kind: 'back' });
    expect(stageKeyAction('1', {}, 5)).toEqual({ kind: 'open', index: 0 });
    expect(stageKeyAction('5', {}, 5)).toEqual({ kind: 'open', index: 4 });
    expect(stageKeyAction('6', {}, 5)).toBeNull();
    expect(stageKeyAction('0', {}, 5)).toBeNull();
    expect(stageKeyAction('a', {}, 5)).toBeNull();
    expect(stageKeyAction('1', { ctrlKey: true }, 5)).toBeNull();
    expect(stageKeyAction('2', { metaKey: true }, 5)).toBeNull();
    expect(stageKeyAction('Escape', { altKey: true }, 5)).toBeNull();
  });

  it('全画面版にする条件は横長・幅 1024 以上', () => {
    expect(WIDE_TREND_QUERY).toBe('(min-width: 1024px) and (orientation: landscape)');
  });
});

describe('leaveTrendPage（戻る・大王 11-24）', () => {
  function fakeWin(closes: boolean) {
    const timers: (() => void)[] = [];
    const assigned: string[] = [];
    const win = {
      closed: false,
      close() { if (closes) win.closed = true; },
      location: { assign: (u: string) => { assigned.push(u); } },
      setTimeout: (fn: () => void) => { timers.push(fn); return 0; },
    };
    return { win, timers, assigned };
  }

  it('メニューから開いたタブは閉じる（首页へは送らない）', () => {
    const { win, timers, assigned } = fakeWin(true);
    leaveTrendPage(win);
    timers.forEach(fn => fn());
    expect(win.closed).toBe(true);
    expect(assigned).toEqual([]);
  });

  it('閉じられないタブ（直接開いた・LINE 等）は同じタブで首页へ', () => {
    const { win, timers, assigned } = fakeWin(false);
    leaveTrendPage(win);
    expect(assigned).toEqual([]); // 待つ前に送らない（閉じる途中で首页を読み込まない）
    timers.forEach(fn => fn());
    expect(assigned).toEqual(['/']);
  });
});
