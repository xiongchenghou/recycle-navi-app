import { describe, expect, it } from 'vitest';
import type { CompanyCandidate, CorporationHit } from '../api/nta';
import { filterAndRank, hitToCandidate, mergeFullList, placeCounts } from './invoicePickerPlaces';

const cand = (corporateNumber: string, name: string, prefectureName: string | null, invoiceRegistered: boolean | null = null): CompanyCandidate => ({
  corporateNumber, registrationNumber: `T${corporateNumber}`, name, furigana: null, prefectureName, cityName: '市', streetNumber: '1', postCode: null,
  closed: false, invoiceRegistered, score: 1, reasons: [],
});
const hit = (corporateNumber: string, name: string, prefectureName: string | null): CorporationHit => ({
  corporateNumber, registrationNumber: `T${corporateNumber}`, name, furigana: null, kind: '301', kindLabel: '株式会社', prefectureName, cityName: '市',
  streetNumber: '1', postCode: null, closed: false, closeDate: null, updateDate: '2026-01-01',
});

// 独立站で GUBA を引いた 6 件（候補は上位 5 件だけ・「合同会社EMI JINGU BALLOON LABO」が漏れていた）
const ALL = [
  hit('5012403006758', '合同会社EMI JINGU BALLOON LABO', '東京都'), hit('1010003037302', '合同会社GU bank', '東京都'),
  hit('8140001122929', '株式会社GUBA', '兵庫県'), hit('5010001264134', '株式会社Suguba', '東京都'),
  hit('5320001015902', '株式会社Tsunaguba', '大分県'), hit('4021001012345', 'GUBA合同会社', '神奈川県'),
];

describe('候補（上限 5）と国税庁の全件をまとめる', () => {
  it('🔴 上限で落ちた 1 件が復活する（6 件ぜんぶ）。候補の並びと登録状況は先頭に残る', () => {
    const ranked = [cand('8140001122929', '株式会社GUBA', '兵庫県', true), cand('4021001012345', 'GUBA合同会社', '神奈川県', false),
      cand('1010003037302', '合同会社GU bank', '東京都', true), cand('5010001264134', '株式会社Suguba', '東京都', true), cand('5320001015902', '株式会社Tsunaguba', '大分県', true)];
    const merged = mergeFullList(ranked, ALL);
    expect(merged).toHaveLength(6);
    expect(merged.map(c => c.name).slice(0, 5)).toEqual(ranked.map(c => c.name));
    expect(merged[5].name).toBe('合同会社EMI JINGU BALLOON LABO');
    expect(merged[0].invoiceRegistered).toBe(true);        // 候補側の登録状況を保つ
    expect(merged[5].invoiceRegistered).toBeNull();        // 未照会は「不明」のまま
  });
  it('同じ法人は 1 件（候補側を採る）／候補が空なら国税庁の並びのまま', () => {
    expect(mergeFullList([cand('8140001122929', 'x', '兵庫県')], [ALL[2]])).toHaveLength(1);
    expect(mergeFullList([], ALL).map(c => c.corporateNumber)).toEqual(ALL.map(h => h.corporateNumber));
  });
  it('国税庁の生の 1 件 → 候補の形（番号は T＋法人番号・登録状況は null）', () => {
    expect(hitToCandidate(ALL[0])).toMatchObject({ corporateNumber: '5012403006758', registrationNumber: 'T5012403006758', invoiceRegistered: null, score: 0 });
  });
});

describe('県別の件数と絞り込み', () => {
  const rows = ALL.map(hitToCandidate);
  it('件数: お客様の県が先頭（★）、あとは件数の多い順', () => {
    expect(placeCounts(rows, '神奈川県')).toEqual([
      { name: '神奈川県', count: 1, home: true }, { name: '東京都', count: 3, home: false },
      { name: '兵庫県', count: 1, home: false }, { name: '大分県', count: 1, home: false },
    ]);
  });
  it('お客様の県が不明なら件数順だけ（★なし）／県名の無い行は数えない', () => {
    const counts = placeCounts([...rows, { ...rows[0], corporateNumber: '1', prefectureName: null }], null);
    expect(counts[0]).toEqual({ name: '東京都', count: 3, home: false });
    expect(counts.some(c => c.home)).toBe(false);
    expect(counts.reduce((s, c) => s + c.count, 0)).toBe(6);
  });
  it('お客様の県に 0 件なら、その県のボタンは出さない', () => {
    expect(placeCounts(rows, '北海道').some(c => c.name === '北海道')).toBe(false);
  });
  it('県で絞る（空＝すべて）。お客様の県の行を先頭へ・他は元の並びのまま', () => {
    expect(filterAndRank(rows, '東京都', null).map(c => c.name)).toEqual(['合同会社EMI JINGU BALLOON LABO', '合同会社GU bank', '株式会社Suguba']);
    expect(filterAndRank(rows, '', '神奈川県').map(c => c.name)[0]).toBe('GUBA合同会社');
    expect(filterAndRank(rows, '', '神奈川県').map(c => c.name).slice(1)).toEqual(rows.filter(r => r.prefectureName !== '神奈川県').map(c => c.name));
    expect(filterAndRank(rows, '', null)).toEqual(rows);
    expect(filterAndRank(rows, '沖縄県', null)).toEqual([]);
  });
});
