import { useEffect, useSyncExternalStore } from 'react';
import { loadLocale, localesVersion, subscribeLocales, type Locale } from './index';

/**
 * その言語の表を読ませ、読み終わったら描き直させる（B6）。戻り値は表の世代 —— memo の依存に入れる。
 * 読み終わるまで translate は日本語へ倒れる（index.ts）。最初の画面は main.tsx が読み終わってから描くので、
 * ここで待つのは「途中で言語を切り替えた・固定の別言語を出す」ときだけ。
 */
export function useLocaleTable(locale: Locale): number {
  const version = useSyncExternalStore(subscribeLocales, localesVersion, localesVersion);
  useEffect(() => { void loadLocale(locale); }, [locale]);
  return version;
}
