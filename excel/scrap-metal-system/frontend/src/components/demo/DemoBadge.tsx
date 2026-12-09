import { useDemoMode } from '../../hooks/useDemoMode';
import { useI18n } from '../../i18n/useI18n';

/**
 * 「デモ環境」の札（演示套件・D 稿 W7jy4cGxEdVVxrA6zcHrua）。右上に浮かぶ（fixed）ので流れに 1px も影響しない（裁定 111）。
 * 押せない（pointer-events: none）—— 下にある釦の邪魔をしない。本番は何も描かない。
 */
export default function DemoBadge({ short = false }: { short?: boolean }) {
  const demo = useDemoMode();
  const { t } = useI18n();
  if (!demo) return null;
  return (
    <span data-testid="demo-badge" aria-label={t('demo.badge')}
      className="pointer-events-none fixed right-2 top-1 z-[9999] inline-flex select-none items-center gap-1.5 rounded-full border border-[#ffd8a8] bg-[#fff4e5] px-2.5 py-0.5 text-xs font-semibold text-[#8a4b00] shadow-sm dark:border-[#6b4a1c] dark:bg-[#3a2a12] dark:text-[#ffc680]">
      <i className="inline-block h-2 w-2 rounded-full bg-[#ff8a00]" aria-hidden="true" />
      {short ? t('demo.badgeShort') : t('demo.badge')}
    </span>
  );
}
