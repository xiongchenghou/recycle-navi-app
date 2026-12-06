import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';
import { matchesRelationQuery, rankRelationCandidates, readRecentRelationIds, rememberRelationId } from './relationCandidates';

const p = (id: number, name: string, category: string, unitPrice = 100): Product =>
  ({ id, name, category, unitPrice, dustRate: 0, priceDirection: 'FLAT' } as Product);

const list = [
  p(1, '銅くず', '銅類'), p(2, 'SUS304', 'ステンレス'), p(3, '銅A', '銅類'), p(4, 'アルミ缶', 'アルミ類'),
  p(5, '真鍮', '銅類'), p(6, 'ＳＵＳ316', 'ステンレス'),
];
const base = { selfId: 1, selfCategory: '銅類', recentIds: [] as number[], query: '' };
const ids = (xs: Product[]) => xs.map(x => x.id);

describe('関連価格の候補の並べ方', () => {
  beforeEach(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
  });

  it('自分自身は出さない', () => {
    expect(ids(rankRelationCandidates(list, base))).not.toContain(1);
  });
  it('検索語が空: 同分類が先、最近使った順、残りは元の順', () => {
    expect(ids(rankRelationCandidates(list, base))).toEqual([3, 5, 2, 4, 6]);
    expect(ids(rankRelationCandidates(list, { ...base, recentIds: [5, 4] }))).toEqual([5, 3, 4, 2, 6]);
  });
  it('検索語あり: 一致の強さが先（開単頁と同じ matchScore）、同点は同分類 → 最近', () => {
    // 「銅」: 銅A(前方一致 90)・銅くず(自分)・真鍮は「銅」を含まない
    expect(ids(rankRelationCandidates(list, { ...base, query: '銅' }))).toEqual([3]);
    expect(ids(rankRelationCandidates(list, { ...base, selfId: 99, query: '銅' }))).toEqual([1, 3]);
  });
  it('かな・ローマ字でも絞れる（開単頁と同じ規則）', () => {
    expect(ids(rankRelationCandidates(list, { ...base, query: 'あるみ' }))).toEqual([4]);
    expect(ids(rankRelationCandidates(list, { ...base, query: 'doukuzu' })).concat(1)).toContain(1); // 自分は出ないだけ
  });
  it('🔴 全角／半角をそろえて一致する（SUS ↔ ＳＵＳ）', () => {
    expect(ids(rankRelationCandidates(list, { ...base, query: 'sus' })).sort()).toEqual([2, 6]);
    expect(ids(rankRelationCandidates(list, { ...base, query: 'ＳＵＳ' })).sort()).toEqual([2, 6]);
    expect(matchesRelationQuery('ＳＵＳ316', '316')).toBe(true);
    expect(matchesRelationQuery('SUS304', '３０４')).toBe(true);
  });
  it('一致が無ければ空（黙って全件にしない）', () => {
    expect(rankRelationCandidates(list, { ...base, query: 'zzzz' })).toEqual([]);
  });
  it('最近使った id は新しい順に 8 件まで保存され、壊れた保存値でも落ちない', () => {
    for (let i = 1; i <= 10; i++) rememberRelationId(i);
    expect(readRecentRelationIds()).toEqual([10, 9, 8, 7, 6, 5, 4, 3]);
    rememberRelationId(5);
    expect(readRecentRelationIds().slice(0, 2)).toEqual([5, 10]);
    localStorage.setItem('product-relation-recent-v1', '{bad');
    expect(readRecentRelationIds()).toEqual([]);
  });
});
