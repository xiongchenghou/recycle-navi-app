import { describe, expect, it } from 'vitest';
import { normalize, suggest, type Product } from './suggest';

const P: Product[] = [
  { id: 1, name: 'アルミサッシ', unitPrice: 400, dustRate: 0, sortOrder: 10 },
  { id: 2, name: 'アルミ雑品', unitPrice: 150, dustRate: 0, sortOrder: 11 },
  { id: 3, name: '雑線A', unitPrice: 660, dustRate: 0, sortOrder: 30 },
  { id: 4, name: 'ステンレス', unitPrice: 120, dustRate: 0, sortOrder: 5 },
  { id: 5, name: 'Ｈ鉄', unitPrice: 45, dustRate: 5, sortOrder: 1 },
];

describe('品名の候補', () => {
  it('ひらがなで打ってもカタカナの品名が出る', () => {
    expect(suggest(P, 'あるみ').map((p) => p.id)).toEqual([1, 2]);
  });
  it('前方一致が部分一致より先', () => {
    expect(suggest(P, '雑').map((p) => p.id)).toEqual([3, 2]);
  });
  it('表示順番号の完全一致がいちばん上', () => {
    expect(suggest(P, '5').map((p) => p.id)).toEqual([4]);
  });
  it('全角英字も半角で引ける', () => {
    expect(normalize('Ｈ鉄')).toBe('h鉄');
    expect(suggest(P, 'h')[0].id).toBe(5);
  });
  it('Web と同じ検索: ローマ字・拼音・漢字の読みでも引ける', () => {
    expect(suggest(P, 'arumi').map((p) => p.id)).toEqual(expect.arrayContaining([1, 2]));
    expect(suggest(P, 'zatsu').map((p) => p.id)).toContain(3);
    expect(suggest(P, 'すてん').map((p) => p.id)).toEqual([4]);
  });
  it('空なら候補なし・件数は上限まで', () => {
    expect(suggest(P, ' ')).toEqual([]);
    expect(suggest(P, 'ア', 1)).toHaveLength(1);
  });
});
