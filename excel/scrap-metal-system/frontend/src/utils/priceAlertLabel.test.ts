import { describe, it, expect } from 'vitest';
import { buildAlertLabel, dedupeAlerts, foldDailyRoundTrips, splitActionable, type FoldedAlert } from './priceAlertLabel';

/**
 * 本番のダッシュボードにはこう並んでいた:
 *   COMPETITOR ¥1,750 → ¥1,260  -490 (-28.0%)
 *   COMPETITOR ¥1,260 → ¥1,750  +490 (+38.9%)
 *   COMPETITOR ¥1,750 → ¥1,260  -490 (-28.0%)   ← 同じ行が二度
 * 何の値段がどこで動いたのか分からず、仕入値の判断に使えなかった。
 */

describe('見出し', () => {
  it('品目と店が揃っていれば「鉄くず / 新栄通商」と出す', () => {
    const l = buildAlertLabel({ metalType: 'COMPETITOR', productName: '鉄くず', sourceName: '新栄通商' });
    expect(l).toEqual({ title: '鉄くず', source: '新栄通商', legacy: false });
  });

  it('自社建値（COPPER 等）は metalType が品目そのもの', () => {
    expect(buildAlertLabel({ metalType: 'COPPER', productName: null, sourceName: null }))
      .toEqual({ title: '銅', source: '自社建値', legacy: false });
    expect(buildAlertLabel({ metalType: 'ALUMINUM', productName: null, sourceName: null }).title)
      .toBe('アルミ');
  });

  it('V24 以前の行は復元できない — 「COMPETITOR」ではなく「品目不明」と名乗る', () => {
    const l = buildAlertLabel({ metalType: 'COMPETITOR', productName: null, sourceName: null });
    expect(l.title).toBe('品目不明');
    expect(l.title).not.toBe('COMPETITOR');
    expect(l.legacy).toBe(true);
  });

  it('空文字は未設定として扱う（後端が "" を返しても崩れない）', () => {
    expect(buildAlertLabel({ metalType: 'COMPETITOR', productName: '  ', sourceName: '' }).legacy).toBe(true);
  });

  it('品目があれば店が無くても出せる', () => {
    const l = buildAlertLabel({ metalType: 'COMPETITOR', productName: 'ピカ銅', sourceName: null });
    expect(l).toEqual({ title: 'ピカ銅', source: null, legacy: false });
  });
});

describe('重複畳み', () => {
  const a = (o: Record<string, unknown>) => ({
    metalType: 'COMPETITOR', productName: '鉄くず', sourceName: '新栄通商',
    oldPrice: 1750, newPrice: 1260, alertDate: '2026-08-03', ...o,
  });

  it('同じ日・店・品目・値動きは1行に畳む — スクレイパが1日に複数回走ると積まれる', () => {
    expect(dedupeAlerts([a({}), a({}), a({})])).toHaveLength(1);
  });

  it('逆向きの変動は別物として残す（別の日に戻した記録かもしれない）', () => {
    const r = dedupeAlerts([a({}), a({ oldPrice: 1260, newPrice: 1750 })]);
    expect(r).toHaveLength(2);
  });

  it('店が違えば別行（2社が同じ品目を別の値で出すのは普通）', () => {
    expect(dedupeAlerts([a({}), a({ sourceName: '大畑' })])).toHaveLength(2);
  });

  it('日が違えば別行', () => {
    expect(dedupeAlerts([a({}), a({ alertDate: '2026-08-02' })])).toHaveLength(2);
  });

  it('先に来たものを残す（並び順を壊さない）', () => {
    const r = dedupeAlerts([a({ productName: '鉄くず' }), a({ productName: 'ピカ銅' }), a({ productName: '鉄くず' })]);
    expect(r.map(x => x.productName)).toEqual(['鉄くず', 'ピカ銅']);
  });
});

/**
 * 取得は 1 日 2 回走るので、同じ日に「1,750 → 1,260」と「1,260 → 1,750」が対で並ぶ。
 * 画面はその往復で埋まり、本当の変動が埋もれていた（本番相当データで 11 行中 10 行が往復）。
 */
describe('同日往復の畳み込み', () => {
  // 後端は新しい順（alert_date DESC, id DESC）で返す
  const f = (id: number, o: Record<string, unknown>) => ({
    id, metalType: 'COMPETITOR', productName: '黄銅', sourceName: '大畑商事',
    oldPrice: 1750, newPrice: 1260, alertDate: '2026-08-04', ...o,
  });

  it('行って戻った日は出さない（その日として見れば動いていない）', () => {
    const r = foldDailyRoundTrips([
      f(84, { oldPrice: 1750, newPrice: 1260 }),   // 新しい方
      f(83, { oldPrice: 1260, newPrice: 1750 }),   // 古い方
    ]);
    expect(r).toHaveLength(0);
  });

  it('片道だけの日はそのまま残す', () => {
    const r = foldDailyRoundTrips([f(74, { metalType: 'COPPER', productName: null, oldPrice: 2360, newPrice: 2280 })]);
    expect(r).toHaveLength(1);
    expect(r[0].oldPrice).toBe(2360);
    expect(r[0].newPrice).toBe(2280);
    expect(r[0].changeAmount).toBe(-80);
    expect(r[0].changePercent).toBeCloseTo(-3.39, 1);
  });

  it('3回動いた日は「最初 → 最後」の正味にする', () => {
    const r = foldDailyRoundTrips([
      f(3, { oldPrice: 1500, newPrice: 1600 }),   // 最新
      f(2, { oldPrice: 1400, newPrice: 1500 }),
      f(1, { oldPrice: 1000, newPrice: 1400 }),   // 最古
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].oldPrice).toBe(1000);
    expect(r[0].newPrice).toBe(1600);
    expect(r[0].hops).toBe(3);
  });

  it('日が違えば畳まない（本当に値を戻した記録は残す）', () => {
    const r = foldDailyRoundTrips([
      f(2, { alertDate: '2026-08-04', oldPrice: 1260, newPrice: 1750 }),
      f(1, { alertDate: '2026-08-03', oldPrice: 1750, newPrice: 1260 }),
    ]);
    expect(r).toHaveLength(2);
  });

  it('店が違えば別勘定（2社が同じ品目を別の値で出すのは普通）', () => {
    const r = foldDailyRoundTrips([
      f(2, { sourceName: '大畑商事', oldPrice: 1750, newPrice: 1260 }),
      f(1, { sourceName: '新栄通商', oldPrice: 1260, newPrice: 1750 }),
    ]);
    expect(r).toHaveLength(2);
  });

  it('同じ日なら動きの大きい順に読ませる', () => {
    const r = foldDailyRoundTrips([
      f(2, { productName: '小動き', oldPrice: 1000, newPrice: 990 }),    // -1%
      f(1, { productName: '大動き', oldPrice: 1000, newPrice: 700 }),    // -30%
    ]);
    expect(r.map(x => x.productName)).toEqual(['大動き', '小動き']);
  });

  it('日付は新しい順が優先', () => {
    const r = foldDailyRoundTrips([
      f(2, { alertDate: '2026-08-03', productName: '大動き', oldPrice: 1000, newPrice: 700 }),
      f(1, { alertDate: '2026-08-04', productName: '小動き', oldPrice: 1000, newPrice: 990 }),
    ]);
    expect(r.map(x => x.alertDate)).toEqual(['2026-08-04', '2026-08-03']);
  });

  it('本番相当の 11 行 → 本当の変動 1 行だけが残る', () => {
    const r = foldDailyRoundTrips([
      f(84, { alertDate: '2026-08-04', oldPrice: 1750, newPrice: 1260 }),
      f(83, { alertDate: '2026-08-04', oldPrice: 1260, newPrice: 1750 }),
      f(82, { alertDate: '2026-08-04', metalType: 'COPPER', productName: null, sourceName: null, oldPrice: 2068.6, newPrice: 2280 }),
      f(81, { alertDate: '2026-08-04', metalType: 'COPPER', productName: null, sourceName: null, oldPrice: 2280, newPrice: 2068.6 }),
      f(78, { alertDate: '2026-08-03', oldPrice: 1750, newPrice: 1260 }),
      f(77, { alertDate: '2026-08-03', oldPrice: 1260, newPrice: 1750 }),
      f(76, { alertDate: '2026-08-03', metalType: 'COPPER', productName: null, sourceName: null, oldPrice: 2053.64, newPrice: 2280 }),
      f(75, { alertDate: '2026-08-03', metalType: 'COPPER', productName: null, sourceName: null, oldPrice: 2280, newPrice: 2053.64 }),
      f(73, { alertDate: '2026-08-03', productName: null, sourceName: null, oldPrice: 1750, newPrice: 1260 }),
      f(72, { alertDate: '2026-08-03', productName: null, sourceName: null, oldPrice: 1260, newPrice: 1750 }),
      f(74, { alertDate: '2026-08-03', metalType: 'COPPER_SELF', productName: null, sourceName: null, oldPrice: 2360, newPrice: 2280 }),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].oldPrice).toBe(2360);
    expect(r[0].newPrice).toBe(2280);
  });
});

/**
 * 往復を畳んでも「品目不明」は残る。V24 以前の行は品目も店も持っていないうえ、
 * 当時は別々の品目が同じ欠片キーに潰れていたので、そこに出ている変動幅自体が別品目同士の差。
 * 「-53.3%」と大書きされても何をどうする話なのか分からない — 主列から外す。
 */
describe('品目不明の切り分け', () => {
  const fold = (o: Partial<FoldedAlert>): FoldedAlert => ({
    id: 1, alertDate: '2026-08-03', metalType: 'COPPER', productName: null, sourceName: null,
    oldPrice: 2360, newPrice: 2280, changeAmount: -80, changePercent: -3.39, hops: 1, ...o,
  });

  it('品目が読める行だけを主列に残し、残りは件数で返す', () => {
    const r = splitActionable([
      fold({ id: 1, metalType: 'COPPER' }),                                  // 銅 / 自社建値
      fold({ id: 2, metalType: 'COMPETITOR', productName: '黄銅', sourceName: '大畑商事' }),
      fold({ id: 3, metalType: 'COMPETITOR' }),                              // 品目不明
      fold({ id: 4, metalType: 'COMPETITOR' }),                              // 品目不明
    ]);
    expect(r.actionable.map(a => a.id)).toEqual([1, 2]);
    expect(r.unidentified).toBe(2);
  });

  it('本番の「品目不明 ¥2,700 → ¥1,260（-53.3%）」は主列に出さない', () => {
    const r = splitActionable([
      fold({ metalType: 'COMPETITOR', oldPrice: 2700, newPrice: 1260, changePercent: -53.3, hops: 2 }),
    ]);
    expect(r.actionable).toHaveLength(0);
    expect(r.unidentified).toBe(1);
  });

  it('全部読める日は 1 件も落とさない（隠しすぎないこと)', () => {
    const r = splitActionable([fold({ id: 1 }), fold({ id: 2, metalType: 'ALUMINUM' })]);
    expect(r.actionable).toHaveLength(2);
    expect(r.unidentified).toBe(0);
  });
});

/**
 * 同じ「銅」に 2 系列が並んでいる — 自社建値（JX金属・手入力）と
 * 市場参考価格（metals-api(LME)）。後端は出どころを見ずに「最新1行」を前回値に
 * していたため、互いを自分の前回値と誤認して毎日 2 対の往復を吐いていた。
 * 後端を出どころ単位に直したので、画面側もその 2 系列を混ぜてはいけない。
 */
describe('相場の系列（出どころ）', () => {
  const c = (o: Record<string, unknown>) => ({
    id: 1, metalType: 'COPPER', productName: null, sourceName: 'JX金属',
    oldPrice: 2280, newPrice: 2360, alertDate: '2026-08-04', ...o,
  });

  it('出どころが違えば別系列 — 自社建値と市場参考を往復として畳まない', () => {
    const r = foldDailyRoundTrips([
      c({ id: 2, sourceName: 'JX金属', oldPrice: 2280, newPrice: 2360 }),
      c({ id: 1, sourceName: 'metals-api(LME)', oldPrice: 2360, newPrice: 2280 }),
    ]);
    expect(r).toHaveLength(2);
  });

  it('見出しは出どころをそのまま名乗る（市場参考を「自社建値」と偽らない）', () => {
    expect(buildAlertLabel({ metalType: 'COPPER', productName: null, sourceName: 'metals-api(LME)' }))
      .toEqual({ title: '銅', source: 'metals-api(LME)', legacy: false });
    expect(buildAlertLabel({ metalType: 'COPPER', productName: null, sourceName: 'JX金属' }).source)
      .toBe('JX金属');
  });

  it('出どころが無い V24 以前の行だけ「自社建値」に倒す（当時は1系列しか無かった）', () => {
    expect(buildAlertLabel({ metalType: 'COPPER', productName: null, sourceName: null }).source)
      .toBe('自社建値');
  });

  it('同じ出どころ内の往復はこれまでどおり畳む', () => {
    const r = foldDailyRoundTrips([
      c({ id: 2, oldPrice: 2280, newPrice: 2360 }),
      c({ id: 1, oldPrice: 2360, newPrice: 2280 }),
    ]);
    expect(r).toHaveLength(0);
  });
});
