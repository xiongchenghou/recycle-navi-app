import { useI18n } from '../i18n/useI18n';
import type { Locale } from '../i18n/types';

/**
 * 語言の熱切替（大王 2026-10-12「全系统全页面都要增加…语言热切换功能」）。
 *
 * <p>ログイン後のどの画面からでも、押した瞬間に画面の言語が変わる。設定画面へ行かせない。
 * 置き場所は導航の主題キーの隣（大王の問答卡: 左栏底部主题键旁）。状態は既存の
 * {@code useLayoutStore.locale}（persist 済み）をそのまま使う —— 伝票印刷・CSV・API の値は
 * LanguageProvider を通らないので、言語を変えても動かない。</p>
 *
 * <p>名札は各言語の自称（ログイン画面の切替と同じ）。一屏一言語の守衛は i18n の値を見るもので、
 * ここの自称は対象外。</p>
 */
export const QUICK_LOCALES: readonly { code: Locale; label: string; short: string }[] = [
  { code: 'zh-CN', label: '中文', short: '中' },
  { code: 'ja-JP', label: '日本語', short: '日' },
  { code: 'en-US', label: 'EN', short: 'EN' },
];

/** 細い導航（畳んだ縦の栏など）用：押すたびに次の言語へ。末尾の次は先頭。 */
export function nextQuickLocale(current: Locale): Locale {
  const i = QUICK_LOCALES.findIndex((l) => l.code === current);
  return QUICK_LOCALES[(i + 1) % QUICK_LOCALES.length].code;
}

export default function LanguageQuickSwitch({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  const { t, locale, setLocale } = useI18n();

  if (compact) {
    const cur = QUICK_LOCALES.find((l) => l.code === locale) ?? QUICK_LOCALES[0];
    return (
      <button
        type="button"
        data-language-quick-switch="compact"
        onClick={() => setLocale(nextQuickLocale(locale))}
        title={`${t('auth.shell.language')}${t('common.colon')}${QUICK_LOCALES.map((l) => l.label).join(' / ')}`}
        aria-label={t('auth.shell.language')}
        className={`w-8 h-8 flex items-center justify-center rounded-lg text-xs font-bold text-content-secondary hover:bg-surface-hover transition-all ${className}`}
      >
        {cur.short}
      </button>
    );
  }

  return (
    <div
      role="group"
      data-language-quick-switch="row"
      aria-label={t('auth.shell.language')}
      className={`flex items-center gap-0.5 rounded-lg bg-surface-alt p-0.5 ${className}`}
    >
      {QUICK_LOCALES.map(({ code, label }) => (
        <button
          key={code}
          type="button"
          aria-pressed={locale === code}
          onClick={() => setLocale(code)}
          className={`flex-1 px-2 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-all max-md:min-h-touch ${
            locale === code ? 'bg-surface-card text-content shadow-sm' : 'text-content-tertiary hover:bg-surface-hover'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
