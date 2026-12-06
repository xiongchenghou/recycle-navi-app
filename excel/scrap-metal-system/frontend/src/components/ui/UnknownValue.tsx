import { useI18n } from '../../i18n/useI18n';

/**
 * 読めなかった件数・金額（稿 E ②）。0 と見分けが付くよう灰色の「— 件」「¥—」にし、
 * 読めたときと同じ場所で同じくらいの幅（5.5em）を取る。悬停で「読めませんでした」。
 * `null` を 0 として描かないために使う。
 */
export default function UnknownValue({ prefix = '', unit = '', className = '' }: {
  prefix?: string;
  unit?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const label = t('ui.unknown.title');
  return (
    <span title={label} aria-label={label} data-unknown-value=""
      className={`inline-block min-w-[5.5em] whitespace-nowrap text-content-tertiary ${className}`}>
      {prefix}—{unit && ` ${unit}`}
    </span>
  );
}
