import { describe, expect, it } from 'vitest';
import { PREFECTURES, prefectureCodeOf, prefectureFromAddress } from './prefecture';

describe('都道府県の表', () => {
  it('47 件・コードは 01〜47 の連番・名前に重複なし', () => {
    expect(PREFECTURES).toHaveLength(47);
    expect(PREFECTURES.map(p => p.code)).toEqual(Array.from({ length: 47 }, (_, i) => String(i + 1).padStart(2, '0')));
    expect(new Set(PREFECTURES.map(p => p.name)).size).toBe(47);
  });
  it('名前 → コード（国税庁へ送るのはコード）', () => {
    expect(prefectureCodeOf('東京都')).toBe('13');
    expect(prefectureCodeOf('神奈川県')).toBe('14');
    expect(prefectureCodeOf('北海道')).toBe('01');
    expect(prefectureCodeOf('沖縄県')).toBe('47');
    expect(prefectureCodeOf('火星県')).toBeNull();
    expect(prefectureCodeOf(null)).toBeNull();
  });
});

describe('住所から県を読む', () => {
  it('先頭の県名（郵便番号・空白は読み飛ばす）', () => {
    expect(prefectureFromAddress('神奈川県平塚市田村7丁目7番5号')).toBe('神奈川県');
    expect(prefectureFromAddress('〒254-0001 神奈川県平塚市田村')).toBe('神奈川県');
    expect(prefectureFromAddress('  北海道札幌市中央区')).toBe('北海道');
  });
  it('🔴 「東京都」を「京都府」と読まない（先頭一致だけ）', () => {
    expect(prefectureFromAddress('東京都千代田区神田')).toBe('東京都');
    expect(prefectureFromAddress('京都府京都市中京区')).toBe('京都府');
  });
  it('県名が無い・空・null は null（推し量らない）', () => {
    expect(prefectureFromAddress('平塚市田村7丁目')).toBeNull();
    expect(prefectureFromAddress('')).toBeNull();
    expect(prefectureFromAddress(null)).toBeNull();
    expect(prefectureFromAddress('神奈川')).toBeNull();
  });
});
