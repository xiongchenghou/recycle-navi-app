import { useI18n } from '../i18n/useI18n';
import type { SlipItem } from '../types';
import { savedScaleTag, savedScaleTagFace } from '../utils/scaleSource';

/**
 * 取引履歴の明細の重量の後ろに付ける大秤の出所の小標（第 3 条〔仮番〕・PC の画面だけ。紙・PDF・iPad には出さない）。
 * 出所の無い明細は何も描かない。判断と字は utils/scaleSource（ここは描くだけ）
 */
export function SavedScaleTagChip({ item }: { item: SlipItem }) {
  const { t } = useI18n();
  const tag = savedScaleTag(item);
  if (!tag) return null;
  const face = savedScaleTagFace(tag, t);
  const tone = face.tone === 'scale'
    ? 'bg-[rgb(0_113_227/.10)] text-[#0062c4] dark:bg-[rgb(10_132_255/.20)] dark:text-[#64b0ff]'
    : 'bg-[rgb(110_110_115/.12)] text-[#6e6e73] dark:bg-[rgb(152_152_157/.20)] dark:text-[#aeaeb2]';
  return (
    <span
      title={face.title}
      aria-label={`${face.label}（${face.title.replace(/\n/g, '・')}）`}
      data-testid="saved-scale-tag"
      className={`ml-1 inline-block align-middle whitespace-nowrap rounded-full px-1.5 text-[11px] font-semibold leading-[17px] ${tone}`}
    >
      {face.label}
    </span>
  );
}
