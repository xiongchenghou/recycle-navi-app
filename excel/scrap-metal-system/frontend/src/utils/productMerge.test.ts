import { describe, expect, it } from 'vitest';
import type { ProductMergeRecord } from '../api/products';
import { mergeRowAction, nameSimilarity, normalizeForMerge, productActionReason, rankMergeCandidates } from './productMerge';

const p = (id: number, name: string, category = '真鍮・砲金', isActive = true) => ({ id, name, category, isActive });

describe('normalizeForMerge / nameSimilarity', () => {
  it('全角半角・括弧・空白の違いは同じとみなす', () => {
    expect(normalizeForMerge('真鍮Ａ（付物無）')).toBe(normalizeForMerge('真鍮A (付物無)'));
    expect(nameSimilarity('真鍮A（付物無）', '真鍮Ａ(付物無)')).toBe(1);
  });
  it('短い名前が中に含まれていれば、字の並びが似ていなくても近いと見る（「銅」→「込銅」・変異検査 #1686）', () => {
    expect(nameSimilarity('銅', '込銅')).toBeGreaterThan(nameSimilarity('銅', '真鍮'));
    expect(nameSimilarity('銅', '込銅')).toBeGreaterThan(0);
  });
  it('近い名前ほど高い', () => {
    expect(nameSimilarity('真鍮', '真鍮A（付物無）')).toBeGreaterThan(nameSimilarity('真鍮', 'アルミサッシ'));
    expect(nameSimilarity('', '真鍮')).toBe(0);
  });
});

describe('rankMergeCandidates', () => {
  const source = { id: 1, name: '真鍮', category: '真鍮・砲金' };
  const products = [
    p(1, '真鍮'),
    p(2, 'アルミサッシ', 'アルミ'),
    p(3, '真鍮B（付物有）'),
    p(4, '真鍮A（付物無）'),
    p(5, '真鍮C', '真鍮・砲金', false),
    p(6, '砲金'),
  ];

  it('自分と停止中は出さない・名前の近い順', () => {
    const ranked = rankMergeCandidates(source, products).map(x => x.id);
    expect(ranked).not.toContain(1);
    expect(ranked).not.toContain(5);
    expect(ranked.slice(0, 2).sort()).toEqual([3, 4]);
    expect(ranked.at(-1)).toBe(2);
  });

  it('同じ分類は少し前へ', () => {
    const a = rankMergeCandidates({ id: 9, name: 'X銅', category: '銅' }, [p(10, 'X銅線', '雑品'), p(11, 'X銅線', '銅')]);
    expect(a[0].id).toBe(11);
  });

  it('近さが同じなら名前の順（毎回同じ並び・変異検査 #1686）', () => {
    const tie = rankMergeCandidates({ id: 9, name: 'X', category: '銅' }, [p(20, 'Yい', '銅'), p(21, 'Yあ', '銅')]);
    expect(tie.map(x => x.id)).toEqual([21, 20]);
  });

  it('検索語は正規化して含むものだけ', () => {
    expect(rankMergeCandidates(source, products, 'ａ（付').map(x => x.id)).toEqual([4]);
    expect(rankMergeCandidates(source, products, 'zzz')).toEqual([]);
  });
});

describe('productActionReason', () => {
  it('使った商品・管理者 → 統合を案内', () => {
    expect(productActionReason({ ok: false, reason: 'used', slips: 3 }, true)).toEqual({ key: 'productBoard.delNoMerge', slips: 3 });
  });
  it('操作員は使ったかどうかにかかわらず「管理者だけ」', () => {
    expect(productActionReason({ ok: false, reason: 'used', slips: 3 }, false)).toEqual({ key: 'productBoard.delAdmin' });
    expect(productActionReason({ ok: false, reason: 'admin' }, false)).toEqual({ key: 'productBoard.delAdmin' });
  });
  it('件数が取れない／削除できる', () => {
    expect(productActionReason({ ok: false, reason: 'unknown' }, true)).toEqual({ key: 'productBoard.delUnknown' });
    expect(productActionReason({ ok: true }, true)).toBeNull();
  });
});

describe('mergeRowAction', () => {
  const merge = (historyId: number, restoredAt: string | null = null): ProductMergeRecord => ({
    id: 7, sourceProductId: 1, sourceName: '真鍮', targetProductId: 4, targetName: '真鍮A', slipCount: 1, itemCount: 1,
    historyId, mergedBy: 'kuma', mergedAt: '2026-11-16T10:00:00', restoredBy: restoredAt ? 'kuma' : null, restoredAt,
  });

  it('MERGE 行で記録が在り、管理者なら「元に戻す」', () => {
    expect(mergeRowAction({ id: 50, changeType: 'MERGE' }, [merge(50)], true)).toEqual({ kind: 'restore', merge: merge(50) });
  });
  it('戻した後は「元に戻し済み」（操作員にも見せる）', () => {
    expect(mergeRowAction({ id: 50, changeType: 'MERGE' }, [merge(50, '2026-11-16T11:00:00')], false)?.kind).toBe('restored');
  });
  it('操作員・別の種類・記録が無い・まだ読めていない → 何も付けない', () => {
    expect(mergeRowAction({ id: 50, changeType: 'MERGE' }, [merge(50)], false)).toBeNull();
    expect(mergeRowAction({ id: 50, changeType: 'MANUAL' }, [merge(50)], true)).toBeNull();
    expect(mergeRowAction({ id: 51, changeType: 'MERGE' }, [merge(50)], true)).toBeNull();
    expect(mergeRowAction({ id: 50, changeType: 'MERGE' }, null, true)).toBeNull();
  });
});
