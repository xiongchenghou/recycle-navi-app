import { useI18n } from '../i18n/useI18n';

/**
 * テストの回で作った伝票・顧客の印（V123・BOARD #66・草稿 G 画面 3）。
 * 🔴 印の判断は後端の {@code isTest} だけ（前端で推測しない）。出さない物には何も描かない
 */
export default function TestMarkBadge({ isTest }: { isTest?: boolean | null }) {
  const { t } = useI18n();
  if (isTest !== true) return null;
  return (
    <span
      className="ml-1.5 inline-flex items-center rounded-full border border-orange-500 bg-orange-500/10 px-1.5 text-[11px] font-bold leading-4 text-orange-700 dark:text-orange-300"
      data-testid="test-mark-badge"
    >
      {t('counter.testBadge')}
    </span>
  );
}
