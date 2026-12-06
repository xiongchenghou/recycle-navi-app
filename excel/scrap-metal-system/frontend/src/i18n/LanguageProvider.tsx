import { createContext, useEffect, useMemo, type ReactNode } from 'react';
import { useLayoutStore } from '../stores/useLayoutStore';
import { HTML_LANG, resolveLocale, translate, type Locale, type TranslateParams, type TranslationKey } from './index';
import { useLocaleTable } from './useLocaleTable';

export interface I18nContextValue {
  /** 消毒済みの現在の言語。生値は store 側にある */
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey, params?: TranslateParams) => string;
}

export const I18nContext = createContext<I18nContextValue | null>(null);

/**
 * 言語の供給元。<b>状態は {@link useLayoutStore} が持つ</b>（テーマ・ナビ並びと同じ場所）。
 *
 * <p>新しい store を作らないのは、あちらが既に persist と「壊れた値は安全側へ倒す」
 * 作法を持っているから。言語だけ別の箱に入れると、消毒の作法が二本に増える。</p>
 *
 * <p>⚠️ ここが供給するのは<b>画面の文言だけ</b>。API へ送る値・伝票印刷・CSV は
 * この Provider を一切通らない（通してはいけない）。</p>
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const rawLocale = useLayoutStore((s) => s.locale);
  const setLocaleRaw = useLayoutStore((s) => s.setLocale);
  const tableVersion = useLocaleTable(resolveLocale(rawLocale));

  const value = useMemo<I18nContextValue>(() => {
    void tableVersion;
    const locale = resolveLocale(rawLocale);
    return {
      locale,
      setLocale: setLocaleRaw,
      t: (key: TranslationKey, params?: TranslateParams) => translate(locale, key, params),
    };
  }, [rawLocale, setLocaleRaw, tableVersion]);

  /**
   * <code>&lt;html lang&gt;</code> を画面の言語に合わせる。
   *
   * <p><b>書体がこれで決まる</b>（`styles/index.css` の `--font-sans`）。中日は同じ Unicode の
   * 漢字を共有するが字形が違い、日本語フォントには簡体字が無い —— 揃えないと中文画面の
   * 68% の字が「日本語字形」か「別フォントへの脱落」になる（2026-09-17 実測）。</p>
   *
   * <p>読み上げソフトと翻訳機能もこの属性を読む。ここが `ja` に固定されていると、
   * 中文の画面を日本語だと言い張ることになる。</p>
   *
   * <p>⚠️ 初回描画に間に合わせる分は <b>index.html のインライン script</b> が先に書く。
   * ここは<b>言語を切り替えたとき</b>のための追随。両方に同じ対応表がある。</p>
   */
  useEffect(() => {
    document.documentElement.lang = HTML_LANG[value.locale];
  }, [value.locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
