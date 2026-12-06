import { useEffect, useState } from 'react';
import type { YardArrival } from '../../api/yardArrivals';
import { yardArrivalApi } from '../../api/yardArrivals';
import { useI18n } from '../../i18n/useI18n';
import { plateWriteOf } from '../../utils/yardArrival';

/**
 * 来車のナンバーの小図（後端に残るのは車牌の小図と縮略図だけ・7 日・裁定 255・319）。JWT が要るので blob で取り、
 * この画面の間だけ object URL で持つ（同じ読みを何度も取りに行かない）。小図が無い・取れないときは
 * 読んだ文字で描いた札を出す。🔴 箱の大きさは固定（取れる前後で周りを動かさない・裁定 111）。
 */

const MAX_CACHED = 40;
const cache = new Map<number, Promise<string | null>>();

function loadPlateImage(eventId: number): Promise<string | null> {
  const hit = cache.get(eventId);
  if (hit) return hit;
  const p = yardArrivalApi.plateImage(eventId)
    .then((blob) => URL.createObjectURL(blob))
    .catch(() => { cache.delete(eventId); return null; });
  cache.set(eventId, p);
  if (cache.size > MAX_CACHED) {
    const [oldest, oldUrl] = cache.entries().next().value as [number, Promise<string | null>];
    cache.delete(oldest);
    void oldUrl.then((u) => { if (u) URL.revokeObjectURL(u); });
  }
  return p;
}

function usePlateImage(eventId: number | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (eventId == null) return;
    let live = true;
    void loadPlateImage(eventId).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [eventId]);
  return url;
}

/** 読んだ文字で描いたナンバー（上段＝地名・分類番号・かな、下段＝一連番号） */
export function YardPlateBadge({ arrival, small = false }: { arrival: YardArrival; small?: boolean }) {
  const { t } = useI18n();
  const w = plateWriteOf(arrival);
  const top = w.region ? `${w.region} ${w.classNo} ${w.kana}` : t('ui.yard.serialOnly');
  const no = w.plateNo.padStart(4, '・');
  return (
    <span data-testid="yard-plate-badge"
      className={`inline-flex shrink-0 flex-col items-center justify-center overflow-hidden rounded border border-emerald-700/50 bg-white leading-none text-emerald-800 ${small ? 'h-7 w-[60px]' : 'h-12 w-24'}`}>
      <span className={`max-w-full truncate px-1 ${small ? 'text-[8px]' : 'text-[10px]'}`}>{top}</span>
      <span className={`font-bold tabular-nums ${small ? 'text-[12px]' : 'text-xl'}`}>{`${no.slice(0, 2)}-${no.slice(2)}`}</span>
    </span>
  );
}

/** 小図があればそれ、無ければ文字の札。外寸は札と同じ */
export function YardPlateImage({ arrival, small = false }: { arrival: YardArrival; small?: boolean }) {
  const { t } = useI18n();
  const url = usePlateImage(arrival.imageEventId);
  if (!url) return <YardPlateBadge arrival={arrival} small={small} />;
  return (
    <img src={url} alt={t('ui.yard.imageAlt')} data-testid="yard-plate-image"
      className={`shrink-0 rounded border border-line bg-black object-contain ${small ? 'h-7 w-[60px]' : 'h-12 w-24'}`} />
  );
}

/** 読みの文字（「湘南 330 す 55-55」／「車号 2468（詳細なし）」） */
export function useYardReading() {
  const { t } = useI18n();
  return (arrival: YardArrival) => {
    const w = plateWriteOf(arrival);
    const no = w.plateNo.padStart(4, '・');
    return w.region ? `${w.region} ${w.classNo} ${w.kana} ${no.slice(0, 2)}-${no.slice(2)}` : t('ui.yard.readingSerial', { no: w.plateNo });
  };
}
