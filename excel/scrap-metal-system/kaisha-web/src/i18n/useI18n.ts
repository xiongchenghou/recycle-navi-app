import { useCallback, useSyncExternalStore } from 'react';
import { resolveLocale, translate, type Locale, type TranslateParams, type TranslationKey } from './index';

/**
 * 言語の置き場。localStorage に 1 つ（端末ごとに覚える。老板娘の端末は日本語、大王が開けば中文に切り替えて残る）。
 * zustand を持ち込まないのは、この画面群の状態がこれと数個しか無いから。
 */
const STORAGE_KEY = 'kaisha.locale';
const listeners = new Set<() => void>();

function read(): Locale {
  try {
    return resolveLocale(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return resolveLocale(undefined);
  }
}

let current: Locale = typeof window === 'undefined' ? 'ja-JP' : read();

export function setLocale(next: Locale): void {
  current = resolveLocale(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, current);
  } catch {
    // 保存できなくても画面は切り替わる（プライベートブラウズ等）
  }
  document.documentElement.lang = current === 'zh-CN' ? 'zh-CN' : 'ja';
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useI18n(): {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey, params?: TranslateParams) => string;
} {
  const locale = useSyncExternalStore(subscribe, () => current, () => 'ja-JP' as Locale);
  const t = useCallback((key: TranslationKey, params?: TranslateParams) => translate(locale, key, params), [locale]);
  return { locale, setLocale, t };
}
