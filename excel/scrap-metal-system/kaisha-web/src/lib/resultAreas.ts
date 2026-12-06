import type { CorporationHit } from '../api/lookup';

/**
 * 出てきた候補から「地域のボタン」を作る。
 *
 * <p>🔴 大王の裁定 2026-09-16（本番を手機で触ってすぐ）: <b>先に地域を手で打たせない</b>。
 * 会社名だけで調べて、<b>返ってきた候補の中に実際にある地域</b>だけをボタンにして押させる。
 * 打ち込みの箱は既定の画面から消し、候補が 50 件で切れたときにだけ都道府県を選ばせる。</p>
 *
 * <p>ここは <b>手元の絞り込み</b>なので国税庁へは 1 回も行かない —— 押しても配額を食わない。</p>
 */
export interface AreaBucket {
  /** 絞り込みに使う値。都道府県名 or 市区町村名。空文字は「すべて」 */
  key: string;
  label: string;
  count: number;
}

/** 候補に実際に出てくる都道府県（多い順 → 同数なら名前順）。空の県名は「不明」に寄せず捨てる */
export function prefectureBuckets(hits: readonly CorporationHit[]): AreaBucket[] {
  return countBy(hits, (h) => h.prefectureName ?? '');
}

/** ある都道府県の中の市区町村。政令市は区の単位で出る（国税庁がそう持っているため） */
export function cityBuckets(hits: readonly CorporationHit[], prefName: string): AreaBucket[] {
  if (!prefName) return [];
  return countBy(
    hits.filter((h) => (h.prefectureName ?? '') === prefName),
    (h) => h.cityName ?? '',
  );
}

/** 選んだ地域で候補を絞る。空なら素通し */
export function filterByArea(
  hits: readonly CorporationHit[],
  prefName: string,
  cityName: string,
): CorporationHit[] {
  return hits.filter(
    (h) =>
      (!prefName || (h.prefectureName ?? '') === prefName) &&
      (!cityName || (h.cityName ?? '') === cityName),
  );
}

function countBy(hits: readonly CorporationHit[], of: (h: CorporationHit) => string): AreaBucket[] {
  const counts = new Map<string, number>();
  for (const h of hits) {
    const k = of(h);
    if (k === '') continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, label: key, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ja'));
}
