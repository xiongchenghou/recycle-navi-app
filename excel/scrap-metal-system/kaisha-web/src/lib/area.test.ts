import { describe, expect, it } from 'vitest';
import {
  PREFECTURES,
  PREFECTURE_GROUPS,
  apiArea,
  areaLabel,
  isDesignatedCity,
  municipalitiesOf,
  prefectureName,
  searchAreas,
  wardsOf,
} from './area';

/**
 * 地域（都道府県・市区町村）の選びやすさの核。
 *
 * 大王の要求（2026-09-16）:「都道府県だけでなく市・区まで、特別に選びやすく」。
 * 入力欄に「平塚」と打てば「神奈川県 平塚市」が出る、ひらがなでも当たる、
 * 政令指定都市は市でも区でも選べる —— を純関数で持つ。
 */
describe('area: 探す・並べる', () => {
  it('漢字の部分一致で市区町村が当たり、都道府県名つきで返る', () => {
    const hits = searchAreas('平塚');
    expect(hits[0]).toMatchObject({ code: '14203', name: '平塚市', prefCode: '14', prefName: '神奈川県' });
  });

  it('ひらがな・カタカナどちらでも当たる（ふりがなで照合）', () => {
    expect(searchAreas('ひらつか')[0]?.code).toBe('14203');
    expect(searchAreas('ヒラツカ')[0]?.code).toBe('14203');
  });

  it('都道府県名でも当たる（2 桁のコードで返る）', () => {
    const hits = searchAreas('神奈川');
    expect(hits[0]).toMatchObject({ code: '14', name: '神奈川県', kind: 'prefecture' });
  });

  it('政令指定都市: 市が先、その区が後に並ぶ', () => {
    const hits = searchAreas('横浜');
    expect(hits[0]).toMatchObject({ code: '14100', name: '横浜市' });
    const wards = hits.filter((h) => h.wardOf === '14100');
    expect(wards).toHaveLength(18);
    // 市の直後に 18 区が続き、青森県の横浜町（町・村）はその後ろ
    expect(hits.slice(1, 1 + wards.length).every((h) => h.wardOf === '14100')).toBe(true);
    expect(hits.some((h) => h.code === '14103')).toBe(true);
    expect(hits.findIndex((h) => h.name === '横浜町')).toBeGreaterThan(wards.length);
  });

  it('前方一致を部分一致より上に出す（「川崎」→ 川崎市が 神奈川県 より先）', () => {
    const hits = searchAreas('川崎');
    expect(hits[0]?.name).toBe('川崎市');
  });

  it('空・空白だけは何も返さない。結果は多くても 30 件', () => {
    expect(searchAreas('')).toEqual([]);
    expect(searchAreas('   ')).toEqual([]);
    expect(searchAreas('市').length).toBeLessThanOrEqual(30);
  });

  it('municipalitiesOf は都道府県の一覧（区を含む）、wardsOf は市の区だけ', () => {
    expect(municipalitiesOf('14').some((m) => m.code === '14203')).toBe(true);
    const wards = wardsOf('14100');
    expect(wards).toHaveLength(18);
    expect(wards.every((w) => w.wardOf === '14100')).toBe(true);
    expect(wardsOf('14203')).toEqual([]);
  });

  it('areaLabel: 2 桁なら都道府県名、5 桁なら「都道府県 市区町村」、知らない code は code のまま', () => {
    expect(areaLabel('14')).toBe('神奈川県');
    expect(areaLabel('14203')).toBe('神奈川県 平塚市');
    expect(areaLabel('14103')).toBe('神奈川県 横浜市西区');
    expect(areaLabel('')).toBe('');
    expect(areaLabel('99999')).toBe('99999');
    expect(prefectureName('13')).toBe('東京都');
  });


  /**
   * 🔴 2026-09-16 本番で実測: 国税庁の法人番号システムは所在地を<b>区</b>のコードで持つので、
   * 政令指定都市の<b>市</b>のコードでは 1 件も当たらない —— しかも 200 で「0 件」を返すので
   * 画面には「該当なし」と出て、<b>誰も故障だと気づけない</b>。
   *   14（神奈川県）→ 5 件 ／ **14100（横浜市）→ 0 件** ／ 14103（横浜市西区）→ 4 件
   * だから市のコードは国税庁へ渡さず、県で聞いて手元で市名で絞る。
   */
  it('isDesignatedCity: 区を持つ市だけが true（区・区の無い市・都道府県は false）', () => {
    expect(isDesignatedCity('14100')).toBe(true);   // 横浜市
    expect(isDesignatedCity('14130')).toBe(true);   // 川崎市
    expect(isDesignatedCity('14103')).toBe(false);  // 横浜市西区
    expect(isDesignatedCity('14203')).toBe(false);  // 平塚市（区なし）
    expect(isDesignatedCity('14')).toBe(false);
    expect(isDesignatedCity('')).toBe(false);
  });

  it('apiArea: 政令市は「県コード + 市名で絞る」、それ以外はそのまま渡す', () => {
    expect(apiArea('14100')).toEqual({ prefecture: '14', cityPrefix: '横浜市' });
    expect(apiArea('14103')).toEqual({ prefecture: '14103', cityPrefix: null });
    expect(apiArea('14203')).toEqual({ prefecture: '14203', cityPrefix: null });
    expect(apiArea('14')).toEqual({ prefecture: '14', cityPrefix: null });
    expect(apiArea('')).toEqual({ prefecture: '', cityPrefix: null });
  });

  it('不変条件: 区を持つ市の 5 桁コードは 1 つも国税庁へ渡らない（171 区 → 20 市ぶん）', () => {
    const cities = PREFECTURES.flatMap((p) => municipalitiesOf(p.code))
      .filter((m) => !m.wardOf && wardsOf(m.code).length > 0);
    expect(cities.length).toBeGreaterThanOrEqual(20);
    for (const c of cities) {
      const { prefecture, cityPrefix } = apiArea(c.code);
      expect(prefecture).toHaveLength(2);
      expect(cityPrefix).toBe(c.name);
    }
  });

  it('PREFECTURE_GROUPS は 47 都道府県をちょうど 1 回ずつ含む（地方ごとの並べ方）', () => {
    const codes = PREFECTURE_GROUPS.flatMap((g) => g.codes);
    expect(codes).toHaveLength(47);
    expect(new Set(codes).size).toBe(47);
    expect(new Set(codes)).toEqual(new Set(PREFECTURES.map((p) => p.code)));
    expect(PREFECTURE_GROUPS.find((g) => g.codes.includes('14'))?.key).toBe('kanto');
  });
});
