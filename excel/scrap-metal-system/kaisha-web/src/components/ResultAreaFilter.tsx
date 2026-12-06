import { useI18n } from '../i18n/useI18n';
import type { CorporationHit } from '../api/lookup';
import { cityBuckets, prefectureBuckets } from '../lib/resultAreas';

/**
 * 出てきた候補の上に並ぶ「地域の釦」。
 *
 * <p>🔴 大王の裁定 2026-09-16（本番を手機で触った直後）—— <b>先に地域を手で打たせない</b>。
 * 既定の画面から打ち込みの箱を消し、<b>調べたあとに、実際に出てきた地域だけ</b>を押せるようにした。
 * 国税庁へは 1 回も行かない（手元の絞り込み）ので、何度押しても配額を食わない。</p>
 *
 * <p>釦が 1 つしか作れない（＝全部同じ県）ときは<b>出さない</b> —— 押しても何も変わらない釦は邪魔なだけ。</p>
 */
export interface ResultAreaFilterProps {
  hits: readonly CorporationHit[];
  pref: string;
  city: string;
  onChange: (pref: string, city: string) => void;
}

export default function ResultAreaFilter({ hits, pref, city, onChange }: ResultAreaFilterProps) {
  const { t } = useI18n();
  const prefs = prefectureBuckets(hits);
  const cities = pref ? cityBuckets(hits, pref) : [];
  if (prefs.length < 2 && cities.length < 2) return null;

  const chip = (active: boolean) =>
    `max-md:min-h-touch px-3 py-1.5 rounded-full border text-sm ${
      active ? 'bg-accent text-accent-ink border-accent font-bold' : 'bg-surface-card text-content border-line-strong'
    }`;

  return (
    <div className="space-y-2" data-testid="result-area-filter">
      {prefs.length >= 2 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm text-content-secondary">{t('result.area.label')}</span>
          <button type="button" className={chip(pref === '')} onClick={() => onChange('', '')}>
            {t('result.area.all', { count: hits.length })}
          </button>
          {prefs.map((b) => (
            <button key={b.key} type="button" className={chip(pref === b.key)} onClick={() => onChange(b.key, '')}>
              {b.label} {b.count}
            </button>
          ))}
        </div>
      )}
      {cities.length >= 2 && (
        <div className="flex flex-wrap items-center gap-1.5 pl-1">
          <button type="button" className={chip(city === '')} onClick={() => onChange(pref, '')}>
            {t('result.area.wholePref', { pref })}
          </button>
          {cities.map((b) => (
            <button key={b.key} type="button" className={chip(city === b.key)} onClick={() => onChange(pref, b.key)}>
              {b.label} {b.count}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
