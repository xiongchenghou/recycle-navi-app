import type { YardLocation } from '../../api/yardArrivals';
import { useI18n } from '../../i18n/useI18n';

/** どこで写ったか（D 稿 KiDWLsH5「位置の札」）。大秤の上だけ濃く、入口・小秤付近は灰。場所の分からないカメラは何も出さない */
export default function YardLocationChip({ location }: { location?: YardLocation | null }) {
  const { t } = useI18n();
  if (location !== 'SCALE' && location !== 'GATE' && location !== 'SMALL') return null;
  return (
    <span data-testid="yard-location-chip" data-location={location}
      className={`inline-flex h-4 shrink-0 items-center rounded px-1 text-[10px] font-semibold leading-none ${
        location === 'SCALE' ? 'bg-[#1d1d1f] text-white dark:bg-white dark:text-[#1d1d1f]' : 'bg-surface-hover text-content-secondary'}`}>
      {t(`ui.yard.loc.${location}`)}
    </span>
  );
}
