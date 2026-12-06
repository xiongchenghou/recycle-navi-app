import { describe, expect, it } from 'vitest';
import type { CorporationHit } from '../api/lookup';
import { cityBuckets, filterByArea, prefectureBuckets } from './resultAreas';

function hit(prefectureName: string | null, cityName: string | null, name = '会社'): CorporationHit {
  return {
    corporateNumber: '1000000000000', registrationNumber: 'T1000000000000', name,
    furigana: null, kind: '301', kindLabel: '株式会社',
    prefectureName, cityName, streetNumber: null, postCode: null,
    closed: false, closeDate: null, updateDate: '2026-08-01',
  };
}

const HITS = [
  hit('神奈川県', '平塚市', 'A'),
  hit('神奈川県', '平塚市', 'B'),
  hit('神奈川県', '横浜市西区', 'C'),
  hit('東京都', '大田区', 'D'),
  hit(null, null, 'E'),
];

describe('resultAreas: 出た候補から地域ボタンを作る（打ち込みゼロ）', () => {
  it('都道府県は多い順、同数なら名前順。県名が空の候補はボタンにしない', () => {
    expect(prefectureBuckets(HITS)).toEqual([
      { key: '神奈川県', label: '神奈川県', count: 3 },
      { key: '東京都', label: '東京都', count: 1 },
    ]);
  });

  it('市区町村は選んだ県の中だけ（政令市は区の単位で出る）', () => {
    expect(cityBuckets(HITS, '神奈川県')).toEqual([
      { key: '平塚市', label: '平塚市', count: 2 },
      { key: '横浜市西区', label: '横浜市西区', count: 1 },
    ]);
    expect(cityBuckets(HITS, '')).toEqual([]);
  });

  it('絞り込みは県だけ・県+市・どちらも空（すべて）の 3 通り', () => {
    expect(filterByArea(HITS, '', '').length).toBe(5);
    expect(filterByArea(HITS, '神奈川県', '').map((h) => h.name)).toEqual(['A', 'B', 'C']);
    expect(filterByArea(HITS, '神奈川県', '平塚市').map((h) => h.name)).toEqual(['A', 'B']);
    expect(filterByArea(HITS, '東京都', '大田区').map((h) => h.name)).toEqual(['D']);
  });

  it('県名を持たない候補は、県で絞ると消えるが「すべて」では残る（黙って捨てない）', () => {
    expect(filterByArea(HITS, '', '').some((h) => h.name === 'E')).toBe(true);
    expect(filterByArea(HITS, '神奈川県', '').some((h) => h.name === 'E')).toBe(false);
  });
});
