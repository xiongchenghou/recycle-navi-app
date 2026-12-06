import { resolveLocale, translate, type Locale, type TranslateParams, type TranslationKey } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';

/** 全体の store を使わず自分の言語を持つ画面（受付 iPad）の言語。null＝その画面に居ない */
let pageLocale: Locale | null = null;

/**
 * 全体の store を触らない画面が、開いている間だけ自分の言語を届ける口。
 * 受付 iPad は客が選ぶ言語を画面の state に持ち（`ja-JP` から始める）、store は既定の中文のまま。
 * これが無いと、客の画面に中文のエラーが出る。閉じるときは必ず null へ戻す。
 */
export function setTNowPageLocale(locale: Locale | null): void {
  pageLocale = locale;
}

/**
 * 画面の言語で文言を引く。React の外（API の共通処理・store・純関数）は hook を使えないので、
 * 自分の言語を持つ画面に居ればその言語、それ以外は store を直読する（useI18n と同じ出どころ）。
 * ⚠️ 紙・CSV・金額の経路では使わない（`i18n/businessOutputIsolation.guard.test.ts`）。
 */
export function tNow(key: TranslationKey, params?: TranslateParams): string {
  return translate(pageLocale ?? resolveLocale(useLayoutStore.getState().locale), key, params);
}
