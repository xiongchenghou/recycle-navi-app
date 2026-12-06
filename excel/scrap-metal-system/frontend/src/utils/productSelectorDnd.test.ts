import { describe, it, expect } from 'vitest';
import { resolveDragIntent, type DndCategory } from './productSelectorDnd';

// 本番と同じ形を小さく写す（分類名が key、品目は id だけ在ればよい）
const CATS: DndCategory[] = [
  { key: '線類', items: [{ id: 1 }, { id: 2 }, { id: 3 }] },
  { key: '鉄類', items: [{ id: 10 }, { id: 11 }] },
  { key: '銅類', items: [{ id: 20 }] },
];

describe('resolveDragIntent', () => {
  it('同じ分類の中で品目を落とすと、並べ替えになる', () => {
    expect(resolveDragIntent('prod-1', 'prod-3', CATS)).toEqual({
      kind: 'reorder-product', catKey: '線類', fromIndex: 0, toIndex: 2,
    });
  });

  it('🔴 別の分類の品目／見出しへ落としても、ここでは何も起きない（付け替えは確認バー経由の一本道）', () => {
    expect(resolveDragIntent('prod-1', 'prod-10', CATS)).toEqual({ kind: 'none' });
    expect(resolveDragIntent('prod-1', '銅類', CATS)).toEqual({ kind: 'none' });
  });

  it('自分が居る分類の見出しへ落としたら何もしない（移動ではない）', () => {
    expect(resolveDragIntent('prod-1', '線類', CATS)).toEqual({ kind: 'none' });
  });

  it('分類ブロックを別の分類の上へ落とすと、分類の並べ替えになる', () => {
    expect(resolveDragIntent('線類', '銅類', CATS)).toEqual({
      kind: 'reorder-category', fromIndex: 0, toIndex: 2,
    });
  });

  it('分類ブロックを「別分類の品目」の上へ落としても、その品目の分類の位置へ動く', () => {
    expect(resolveDragIntent('線類', 'prod-20', CATS)).toEqual({
      kind: 'reorder-category', fromIndex: 0, toIndex: 2,
    });
  });

  it('同じものの上へ落としたら何もしない', () => {
    expect(resolveDragIntent('prod-1', 'prod-1', CATS)).toEqual({ kind: 'none' });
    expect(resolveDragIntent('線類', '線類', CATS)).toEqual({ kind: 'none' });
  });

  it('🔴 ★列から右側へ落としても**何も起きない** —— ★列と右側には同じ品目が並ぶので、'
    + 'ここで分類の付け替えを起こすと「並べ替えたつもりが主档が変わった」になる', () => {
    expect(resolveDragIntent('pin-1', 'prod-10', CATS, [1, 2, 3])).toEqual({ kind: 'none' });
  });

  it('★列の品目が落とし先に現れても、右側の分類として解決されない（id 空間が別）', () => {
    expect(resolveDragIntent('prod-1', 'pin-10', CATS)).toEqual({ kind: 'none' });
  });
});

describe('resolveDragIntent — ★列の並べ替え', () => {
  const FAVS = [10, 3, 7, 1]; // ★列にこの順で並んでいる

  it('🔴 ★列の中で落とすと並べ替えになる（毎日最初に見る列を自分の順で持てる）', () => {
    expect(resolveDragIntent('pin-10', 'pin-7', CATS, FAVS)).toEqual({
      kind: 'reorder-favorite', fromIndex: 0, toIndex: 2,
    });
  });

  it('後ろから前へも動く', () => {
    expect(resolveDragIntent('pin-1', 'pin-3', CATS, FAVS)).toEqual({
      kind: 'reorder-favorite', fromIndex: 3, toIndex: 1,
    });
  });

  it('★列に居ない品目は動かない（消えた直後などの取りこぼし）', () => {
    expect(resolveDragIntent('pin-999', 'pin-3', CATS, FAVS)).toEqual({ kind: 'none' });
    expect(resolveDragIntent('pin-10', 'pin-999', CATS, FAVS)).toEqual({ kind: 'none' });
  });

  it('★列の並びを渡さなければ何も起きない（渡し忘れが静かに壊さない）', () => {
    expect(resolveDragIntent('pin-10', 'pin-7', CATS)).toEqual({ kind: 'none' });
  });

  it('自分自身の上へ落としたら何もしない', () => {
    expect(resolveDragIntent('pin-10', 'pin-10', CATS, FAVS)).toEqual({ kind: 'none' });
  });

  it('知らない id は何もしない（空・未知の分類名）', () => {
    expect(resolveDragIntent('', 'prod-1', CATS)).toEqual({ kind: 'none' });
    expect(resolveDragIntent('prod-999', 'prod-1', CATS)).toEqual({ kind: 'none' });
    expect(resolveDragIntent('存在しない分類', 'prod-1', CATS)).toEqual({ kind: 'none' });
  });
});
