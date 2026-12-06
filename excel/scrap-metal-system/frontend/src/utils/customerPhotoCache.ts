import type { CustomerPhotoThumb } from '../types';

/**
 * 顧客の顔写真サムネの控え（このタブが生きている間だけ）。
 *
 * <h3>なぜ控えるのか</h3>
 * <p>取引履歴は同じ客の伝票が何枚も並ぶ画面で、ページを送っても同じ客がまた出てくる。
 * 素直に毎回引くと、1 人の写真を 1 日に何十回も往復させることになる。</p>
 *
 * <p>控えは<b>タブを閉じれば消える</b>（localStorage を使わない）。写真は顧客マスタの
 * 現在の姿で、別の端末で差し替えられうる —— 端末に残すと、差し替えたのに古い顔が
 * 出続ける事故になる。1 回の閲覧のあいだ速ければ目的は足りる。</p>
 */

/** 控えの上限。1 件 ≈ 6KB なので 500 件でも 3MB 程度 */
export const PHOTO_CACHE_LIMIT = 500;

export interface CachedPhoto {
  /** 裸の base64（data URL ではない）。null = 写真は在るが絵が作れなかった */
  src: string | null;
  count: number;
}

const cache = new Map<number, CachedPhoto>();

/**
 * まだ控えに無い顧客 id を返す。
 *
 * <p>⚠️ <b>「写真が在る」と後端が言った顧客だけ</b>を対象にする。持たない顧客まで
 * 問い合わせると、本番では大多数がそれなので、毎ページほぼ空振りの往復が増える。</p>
 *
 * <p>⚠️ 重複を畳み、上限で切る（後端も 100 件で断る）。切られた分は次の呼びで拾う
 * —— 1 ページは最大 100 行なので、実際に切れるのは同じページに 100 人以上
 * 写真持ちが居るときだけ。</p>
 */
export function idsToFetch(
  rows: ReadonlyArray<{ customerId?: number | null; customerHasPhoto?: boolean | null }>,
  limit = 100,
): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const id = row.customerId;
    if (id == null || row.customerHasPhoto !== true) continue;
    if (seen.has(id) || cache.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

/** 応答を控えへ。絵が作れなかった行も控える（毎ページ同じ空振りを繰り返さない） */
export function putThumbs(thumbs: ReadonlyArray<CustomerPhotoThumb>): void {
  for (const t of thumbs) {
    if (t.customerId == null) continue;
    cache.set(t.customerId, { src: t.thumbBase64 ?? null, count: t.count ?? 0 });
    if (cache.size > PHOTO_CACHE_LIMIT) {
      // Map は挿入順を保つので、いちばん古い鍵を落とす
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
  }
}

export function getThumb(customerId: number | null | undefined): CachedPhoto | undefined {
  return customerId == null ? undefined : cache.get(customerId);
}

/**
 * その顧客の控えを捨てる。<b>写真を差し替えた直後に必ず呼ぶ</b> ——
 * 呼ばないと、足したばかりの写真が同じ画面に出ない（「保存したのに変わらない」に見える）。
 */
export function invalidateCustomerPhoto(customerId: number): void {
  cache.delete(customerId);
}

/** テスト用。本番の経路からは呼ばない */
export function __resetCustomerPhotoCache(): void {
  cache.clear();
}

/** `<img src>` に入れる形へ。控えが無い／絵が無いときは null */
export function photoSrc(customerId: number | null | undefined): string | null {
  const hit = getThumb(customerId);
  if (!hit || !hit.src) return null;
  return hit.src.startsWith('data:') ? hit.src : `data:image/jpeg;base64,${hit.src}`;
}
