import { enUS } from './locales/en-US';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';
import type { Locale, Messages } from './types';

/** テスト専用（vite.config.ts の test.alias）: 3 語とも最初から持つ。本番は localeSource.ts（中・英は遅延） */
export const PRELOADED: Partial<Record<Locale, Messages>> = { 'ja-JP': jaJP, 'zh-CN': zhCN, 'en-US': enUS };

export const LOADERS: Partial<Record<Locale, () => Promise<Messages>>> = {};
