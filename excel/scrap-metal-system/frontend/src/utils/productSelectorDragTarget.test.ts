import { describe, expect, it } from 'vitest';
import { insertIndexAt, isCategoryChangeTarget, isOutside, nearestBoundary, nearestColumn, resolveHeaderDrop } from './productSelectorDragTarget';

const cols = [{ left: 0, right: 100 }, { left: 110, right: 210 }, { left: 220, right: 320 }];
const items = [{ id: 1, top: 0, bottom: 40 }, { id: 2, top: 46, bottom: 86 }, { id: 3, top: 92, bottom: 132 }];

describe('どの列へ', () => {
  it('範囲内の列。隙間・外側は中心が近い列', () => {
    expect(nearestColumn(50, cols)).toBe(0);
    expect(nearestColumn(215, cols)).toBe(1); // 隙間 → 中心 160 と 270 の近いほう
    expect(nearestColumn(900, cols)).toBe(2);
    expect(nearestColumn(-50, cols)).toBe(0);
    expect(nearestColumn(10, [])).toBe(-1);
  });
});

describe('列の中のどこへ', () => {
  it('中心より上なら手前・下なら奥。末尾へも置ける', () => {
    expect(insertIndexAt(5, items, null)).toBe(0);
    expect(insertIndexAt(25, items, null)).toBe(1); // 1 番目の中心(20)より下
    expect(insertIndexAt(70, items, null)).toBe(2);
    expect(insertIndexAt(500, items, null)).toBe(3);
  });
  it('🔴 掴んでいる物は数えない（同じ列で下へ動かしても 1 つずれない）', () => {
    // 1 を掴んで 3 の下へ → 残りは [2,3]、末尾 = 2
    expect(insertIndexAt(500, items, 1)).toBe(2);
    // 2 を掴んで 1 と 3 の間 → 残り [1,3]、y=60 は 3 の中心(112)より上 = 1
    expect(insertIndexAt(60, items, 2)).toBe(1);
  });
});

describe('大分類の落とし先', () => {
  it('指に最も近い境目', () => {
    const b = [{ idx: 0, y: 0 }, { idx: 2, y: 90 }, { idx: 5, y: 240 }];
    expect(nearestBoundary(80, b)).toBe(2);
    expect(nearestBoundary(200, b)).toBe(5);
    expect(nearestBoundary(-10, b)).toBe(0);
    expect(nearestBoundary(10, [])).toBe(0);
  });
});

describe('看板の外', () => {
  it('外で離す＝取り消し', () => {
    const box = { left: 0, right: 100, top: 0, bottom: 100 };
    expect(isOutside(50, 50, box)).toBe(false);
    expect(isOutside(101, 50, box)).toBe(true);
    expect(isOutside(50, -1, box)).toBe(true);
  });
});

describe('見出しの上で離したとき（分類変更の落点・D v6）', () => {
  const base = { dragCat: '鉄類', headerCat: '銅類', isGroup: false };
  it('🔴 別の分類の見出し: 止めずに離す＝誤放、0.3 秒止めて離す＝確認へ', () => {
    expect(resolveHeaderDrop({ ...base, armed: false })).toBe('misdrop');
    expect(resolveHeaderDrop({ ...base, armed: true })).toBe('pending');
  });
  it('🔴 自分の分類の見出し・整块拖・見出しでない所は落点にならない（排版のまま）', () => {
    expect(resolveHeaderDrop({ ...base, headerCat: '鉄類', armed: true })).toBe('none');
    expect(resolveHeaderDrop({ ...base, isGroup: true, armed: true })).toBe('none');
    expect(resolveHeaderDrop({ ...base, headerCat: null, armed: true })).toBe('none');
    expect(resolveHeaderDrop({ ...base, dragCat: undefined, armed: true })).toBe('none');
    expect(isCategoryChangeTarget(base)).toBe(true);
    expect(isCategoryChangeTarget({ ...base, headerCat: '★お気に入り' })).toBe(false);
    expect(resolveHeaderDrop({ ...base, headerCat: '★お気に入り', armed: true })).toBe('none');
    expect(isCategoryChangeTarget({ ...base, dragCat: '★お気に入り' })).toBe(true);
  });
});
