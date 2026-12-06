import { LOADERS, PRELOADED } from './localeSource';
import {
  DEFAULT_LOCALE,
  FALLBACK_LOCALE,
  HTML_LANG,
  LOCALES,
  type Locale,
  type Messages,
  type TranslationKey,
} from './types';

export {
  DEFAULT_LOCALE,
  FALLBACK_LOCALE,
  HTML_LANG,
  LOCALES,
  type Locale,
  type Messages,
  type TranslationKey,
};

/**
 * 読み終わった言語表（B6 2026-11-18 から言語ごとに遅延読込）。日本語は常にある（localeSource.ts）。
 * まだ無い言語の文言は translate が日本語へ倒す —— 画面が空になったり key 名が出たりはしない。
 */
export const MESSAGES: Partial<Record<Locale, Messages>> = { ...PRELOADED };

const inflight = new Map<Locale, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;

export function isLocaleLoaded(locale: Locale): boolean {
  return MESSAGES[locale] !== undefined;
}

/**
 * 言語表を読む。読み済み・読込中なら同じ約束を返す。
 * 🔴 失敗しても投げない（警告だけ・次に呼ばれたら読み直す）—— 訳が読めないだけで画面や営業を止めない。
 */
export function loadLocale(locale: Locale): Promise<void> {
  if (isLocaleLoaded(locale)) return Promise.resolve();
  const load = LOADERS[locale];
  if (!load) return Promise.resolve();
  const running = inflight.get(locale);
  if (running) return running;
  // 🔴 決して reject しない（起動と切替が待っている）。load が同期で投げても .catch に落とす
  const p = Promise.resolve()
    .then(load)
    .then(table => {
      MESSAGES[locale] = table;
      version += 1;
      listeners.forEach(fn => fn());
    })
    .catch(err => { console.warn(`[i18n] ${locale} の言語表を読めませんでした（日本語で表示します）`, err); })
    .finally(() => { inflight.delete(locale); });
  inflight.set(locale, p);
  return p;
}

/** 言語表が増えたら呼ばれる（useSyncExternalStore 用） */
export function subscribeLocales(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 読み終わった表が増えるたびに 1 つ進む世代 */
export function localesVersion(): number {
  return version;
}

/**
 * 保存されている言語の<b>消毒</b>。
 *
 * <p>この画面群の既定作法（{@link ../stores/useLayoutStore}）にならい、
 * <b>生値のまま持ち、読み出し側で消毒する</b>。localStorage は人が書き換えられるし、
 * 版を跨ぐと古い形が残る —— 未知の値・壊れた値は<b>黙って既定（中文）へ倒す</b>。
 * ここで例外を投げると、言語設定が壊れているだけで画面全体が出なくなる。</p>
 */
export function resolveLocale(raw: unknown): Locale {
  return typeof raw === 'string' && (LOCALES as readonly string[]).includes(raw)
    ? (raw as Locale)
    : DEFAULT_LOCALE;
}

/**
 * 1 つの文言を引く。
 *
 * <p><b>存在判定は <code>key in table</code> で行う（真偽値で見ない）。</b>
 * 空文字列を<b>意図して</b>入れている場所があるため —— 例えば英語の
 * <code>ledger.kpi.countUnit</code> は空（"12 entries" に助数詞は要らない）。
 * <code>table[key] || fallback</code> と書くと、この空文字列が「訳が無い」と
 * 誤判定されて日本語の「件」が英語画面に出る。</p>
 *
 * <p>倒れる順は <b>指定言語 → 日本語 → キー名</b>。最後のキー名へは
 * 型（{@link Messages}）と守衛テストの二重で到達しないようにしてあるが、
 * 実行時に <code>undefined</code> を画面へ出さないための最後の砦として残す。</p>
 */
export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslateParams
): string {
  const table = MESSAGES[locale];
  const fallback = MESSAGES[FALLBACK_LOCALE];
  const raw = table && key in table ? table[key] : fallback && key in fallback ? fallback[key] : key;
  return params ? interpolate(raw, params) : raw;
}

/** 差し込みの値。金額・重量は<b>整形済みの文字列</b>を渡す（ここで数値を触らない） */
export type TranslateParams = Record<string, string | number>;

/**
 * <code>{name}</code> 形式の差し込み。
 *
 * <p>語順は言語で変わる（「3日ぶん」/「共 3 天」/「3 days」）ので、
 * 文を千切って結合してはいけない —— 1 本の文にしておいて、ここで埋める。</p>
 *
 * <p>⚠️ 渡し忘れた差し込みは<b>プレースホルダのまま残す</b>。
 * <code>undefined</code> を画面へ出すより、<code>{count}</code> がそのまま見えるほうが
 * 「訳の穴」として気づける（空にすると数字が消えたことに誰も気づかない）。</p>
 */
function interpolate(template: string, params: TranslateParams): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole
  );
}
