import { useI18n } from '../i18n/useI18n';
import type { Locale } from '../i18n/types';

/** 右上の言語切替。押した値は端末に残る（老板娘の端末は日本語のまま、大王が開けば中文に） */
export default function LanguageToggle() {
  const { locale, setLocale, t } = useI18n();
  const item = (value: Locale, label: string) => (
    <button
      type="button"
      onClick={() => setLocale(value)}
      aria-pressed={locale === value}
      className={`max-md:min-h-touch px-3 py-1 text-sm ${
        locale === value ? 'bg-content text-surface-card font-bold' : 'text-content-secondary'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="inline-flex rounded-lg border border-line-strong overflow-hidden" role="group" aria-label="language">
      {item('ja-JP', t('lang.ja'))}
      {item('zh-CN', t('lang.zh'))}
    </div>
  );
}
