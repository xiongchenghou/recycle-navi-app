import { useContext, useMemo } from 'react';
import { useLayoutStore } from '../stores/useLayoutStore';
import { I18nContext, type I18nContextValue } from './LanguageProvider';
import { resolveLocale, translate, type TranslateParams, type TranslationKey } from './index';
import { useLocaleTable } from './useLocaleTable';

/**
 * 画面から文言を引くための唯一の入口。
 *
 * <p><b>Provider が無くても store から読む。</b> 言語の正本は zustand
 * （{@link useLayoutStore}）にあり、あれは元からアプリ全体で 1 つなので、
 * Context が無い＝既定言語で固定、にしてはいけない。
 * 実際、部品だけを描画する既存のテスト群は Provider を包んでいない —— そこで
 * 言語が固定されると「日本語に切り替えて確かめる」ことすらできなくなる。</p>
 *
 * <p>{@link I18nContext} を先に見るのは、将来<b>一部分だけ言語を固定したい</b>
 * 場面（印刷プレビューを常に日本語で出す等）に備えた上書き口として残すため。
 * 通常の画面では Context も store と同じ値を配っている。</p>
 */
export function useI18n(): I18nContextValue {
  const override = useContext(I18nContext);
  const rawLocale = useLayoutStore((s) => s.locale);
  const setLocale = useLayoutStore((s) => s.setLocale);
  // B6: 表が後から届いたら描き直す（世代を memo の依存に入れる）
  const tableVersion = useLocaleTable(resolveLocale(rawLocale));

  const fromStore = useMemo<I18nContextValue>(() => {
    void tableVersion;
    const locale = resolveLocale(rawLocale);
    return {
      locale,
      setLocale,
      t: (key: TranslationKey, params?: TranslateParams) => translate(locale, key, params),
    };
  }, [rawLocale, setLocale, tableVersion]);

  return override ?? fromStore;
}
