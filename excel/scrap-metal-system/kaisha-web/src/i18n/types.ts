import type { jaJP } from './locales/ja-JP';

/** 対応言語。老板娘は日本語、大王は中文（大王裁定 2026-09-16: 日文 + 中文可切换） */
export type Locale = 'ja-JP' | 'zh-CN';

export const LOCALES: readonly Locale[] = ['ja-JP', 'zh-CN'] as const;

/** 既定は日本語（この画面の主な使い手が老板娘だから。注文システムの既定=中文とは逆） */
export const DEFAULT_LOCALE: Locale = 'ja-JP';

/** キー集合は日本語ファイルが決める（SSOT）。中文はこの形に縛られる */
export type TranslationKey = keyof typeof jaJP;

export type Messages = Record<TranslationKey, string>;
