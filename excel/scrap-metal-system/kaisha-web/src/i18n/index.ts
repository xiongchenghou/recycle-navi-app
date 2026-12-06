import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';
import { DEFAULT_LOCALE, LOCALES, type Locale, type Messages, type TranslationKey } from './types';

export { DEFAULT_LOCALE, LOCALES, type Locale, type Messages, type TranslationKey };

export const MESSAGES: Record<Locale, Messages> = {
  'ja-JP': jaJP,
  'zh-CN': zhCN,
};

/** 保存されている言語の消毒。未知・壊れた値は黙って既定（日本語）へ */
export function resolveLocale(raw: unknown): Locale {
  return typeof raw === 'string' && (LOCALES as readonly string[]).includes(raw) ? (raw as Locale) : DEFAULT_LOCALE;
}

export type TranslateParams = Record<string, string | number>;

/** 倒れる順: 指定言語 → 日本語 → キー名（undefined を画面へ出さない最後の砦） */
export function translate(locale: Locale, key: TranslationKey, params?: TranslateParams): string {
  const table = MESSAGES[locale];
  const raw = key in table ? table[key] : key in jaJP ? jaJP[key] : key;
  return params ? interpolate(raw, params) : raw;
}

/** {name} 形式の差し込み。渡し忘れはプレースホルダのまま残す（訳の穴として気づけるように） */
function interpolate(template: string, params: TranslateParams): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}
