import { describe, expect, it } from 'vitest';
import { rankProductMatches, matchHighlightRange } from './productSearch';

const p = (id: number, name: string) => ({ id, name });
const list = [p(1, '銅 1号'), p(2, 'アルミ缶'), p(3, 'アルミサッシ'), p(4, 'ピカ線'), p(5, '雑線')];

describe('rankProductMatches — 入力欄の候補と弾窓が共用する順位', () => {
  it('🔴 ひらがなで打ってもカタカナ名に当たる（`.includes` だと 0 件）', () => {
    expect(rankProductMatches(list, 'あるみ').map((x) => x.id).sort()).toEqual([2, 3]);
  });
  it('ローマ字でも当たる', () => {
    expect(rankProductMatches(list, 'pika').map((x) => x.id)).toEqual([4]);
  });
  it('得点順: 前方一致が部分一致より上', () => {
    const r = rankProductMatches([p(9, 'くずアルミ'), p(2, 'アルミ缶')], 'アルミ');
    expect(r.map((x) => x.id)).toEqual([2, 9]);
  });
  it('同点なら★お気に入り → 使用回数の多い順 → 五十音', () => {
        // 五十音だけなら「アルミサッシ(3)」が「アルミ缶(2)」より先。★を付けると缶を先頭に押し上げられることで加点の効きを確かめる
    expect(rankProductMatches(list, 'アルミ').map((x) => x.id)).toEqual([3, 2]);
    const favCan = { ids: new Set([2]), useCount: new Map([[2, 4]]) };
    expect(rankProductMatches(list, 'アルミ', favCan).map((x) => x.id)).toEqual([2, 3]);
  });
  it('excludeExact は入力欄用（打ち終えた名前そのものを出さない）。既定は出す', () => {
    expect(rankProductMatches(list, 'ピカ線').map((x) => x.id)).toEqual([4]);
    expect(rankProductMatches(list, 'ピカ線', undefined, { excludeExact: true })).toEqual([]);
  });
  it('空入力は 0 件、limit が効く', () => {
    expect(rankProductMatches(list, '  ')).toEqual([]);
    expect(rankProductMatches(list, '線', undefined, { limit: 1 })).toHaveLength(1);
  });
});

describe('matchHighlightRange', () => {
  it('そのまま当たった範囲だけ返す（大小文字無視）', () => {
    expect(matchHighlightRange('SUS304', 'sus')).toEqual([0, 3]);
    expect(matchHighlightRange('アルミ缶', 'ミ')).toEqual([2, 3]);
  });
  it('かな経由の一致・空入力は null', () => {
    expect(matchHighlightRange('アルミ缶', 'あるみ')).toBeNull();
    expect(matchHighlightRange('アルミ缶', '')).toBeNull();
  });
});
