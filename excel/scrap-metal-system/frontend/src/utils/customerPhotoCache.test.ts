import { describe, it, expect, beforeEach } from 'vitest';
import {
  idsToFetch, putThumbs, getThumb, photoSrc, invalidateCustomerPhoto,
  __resetCustomerPhotoCache, PHOTO_CACHE_LIMIT,
} from './customerPhotoCache';

describe('顧客写真サムネの控え', () => {
  beforeEach(() => __resetCustomerPhotoCache());

  it('写真を持つ顧客だけ問い合わせる（大多数は持たない）', () => {
    expect(idsToFetch([
      { customerId: 1, customerHasPhoto: true },
      { customerId: 2, customerHasPhoto: false },
      { customerId: 3 },                              // 材料が届いていない
      { customerId: null, customerHasPhoto: true },   // 紐付いていない
    ])).toEqual([1]);
  });

  it('同じ客が何行あっても 1 回だけ', () => {
    expect(idsToFetch([
      { customerId: 5, customerHasPhoto: true },
      { customerId: 5, customerHasPhoto: true },
      { customerId: 6, customerHasPhoto: true },
    ])).toEqual([5, 6]);
  });

  it('控えに在る顧客は問い合わせない（ページを送っても引き直さない）', () => {
    putThumbs([{ customerId: 5, count: 1, thumbBase64: 'AAA' }]);
    expect(idsToFetch([{ customerId: 5, customerHasPhoto: true }])).toEqual([]);
  });

  it('後端の上限（100）で切る。切られた分は次の呼びで拾える', () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({ customerId: i + 1, customerHasPhoto: true }));
    const first = idsToFetch(rows);
    expect(first).toHaveLength(100);
    putThumbs(first.map((id) => ({ customerId: id, count: 1, thumbBase64: 'AAA' })));
    expect(idsToFetch(rows)).toHaveLength(50);
  });

  it('絵が作れなかった行も控える（毎ページ同じ空振りを繰り返さない）', () => {
    putThumbs([{ customerId: 9, count: 2, thumbBase64: null }]);
    expect(getThumb(9)).toEqual({ src: null, count: 2 });
    expect(idsToFetch([{ customerId: 9, customerHasPhoto: true }])).toEqual([]);
    expect(photoSrc(9)).toBeNull();
  });

  it('data URL でも裸の base64 でも <img> に入る形にする', () => {
    putThumbs([{ customerId: 1, count: 1, thumbBase64: 'AAA' }]);
    expect(photoSrc(1)).toBe('data:image/jpeg;base64,AAA');
    putThumbs([{ customerId: 2, count: 1, thumbBase64: 'data:image/png;base64,BBB' }]);
    expect(photoSrc(2)).toBe('data:image/png;base64,BBB');
  });

  it('🔴 差し替えたら控えを捨てる — 捨てないと足した写真が同じ画面に出ない', () => {
    putThumbs([{ customerId: 3, count: 1, thumbBase64: 'OLD' }]);
    invalidateCustomerPhoto(3);
    expect(getThumb(3)).toBeUndefined();
    expect(idsToFetch([{ customerId: 3, customerHasPhoto: true }])).toEqual([3]);
  });

  it('上限を超えたら古い方から落ちる', () => {
    putThumbs(Array.from({ length: PHOTO_CACHE_LIMIT + 10 }, (_, i) => ({
      customerId: i + 1, count: 1, thumbBase64: 'X',
    })));
    expect(getThumb(1)).toBeUndefined();                       // 最古は落ちた
    expect(getThumb(PHOTO_CACHE_LIMIT + 10)).toBeDefined();    // 最新は残る
  });
});
