import type { jaJP } from './locales/ja-JP';

/**
 * 対応言語。<b>有限の型</b>にしてあるので、増やすときは必ずここを通る
 * （文字列のまま散らすと「en」「en_US」「English」が混ざって二度と揃わない）。
 */
export type Locale = 'zh-CN' | 'ja-JP' | 'en-US';

/** 画面の言語選択に出す順。中文を先頭に置くのは既定が中文だから */
export const LOCALES: readonly Locale[] = ['zh-CN', 'ja-JP', 'en-US'] as const;

/**
 * 既定は<b>中文</b>（大王の指示 2026-09-01）。
 * 初回利用・値が壊れているとき・未知の値のときは、すべてここへ倒す。
 */
export const DEFAULT_LOCALE: Locale = 'zh-CN';

/**
 * <code>&lt;html lang&gt;</code> に入れる値。<b>書体の切替はこれ一本で決まる</b>
 * （`styles/index.css` の `--font-sans` が `html[lang^="ja"]` 等で分岐する）。
 *
 * <p>ロケール名をそのまま入れないのは、CSS を `ja-JP` と `ja` の両方に
 * 備えさせないため。入口を 1 か所に絞っておく。</p>
 *
 * <p>⚠️ <b>index.html のインライン script にも同じ対応表がある</b> ——
 * React が起動する前の初回描画で字形がちらつかないように、そちらが先に書く。
 * 言語を増やすときは<b>両方</b>直すこと（守衛 `i18n.guard.test.ts`）。</p>
 */
export const HTML_LANG: Record<Locale, string> = {
  'zh-CN': 'zh-CN',
  'ja-JP': 'ja',
  'en-US': 'en',
};

/**
 * 文言が欠けたときの<b>最後の受け皿</b>。
 *
 * <p>日本語へ倒すのは、この業務そのものが日本語で回っているから —
 * 訳が抜けた画面に空欄やキー名（<code>ledger.kpi.count</code>）が出るより、
 * 元の業務用語が出るほうが実害が小さい。</p>
 */
export const FALLBACK_LOCALE: Locale = 'ja-JP';

/** キー集合は日本語ファイルが決める（SSOT）。他言語はこの形に縛られる */
export type TranslationKey = keyof typeof jaJP;

/** 全キーが揃っていることを<b>コンパイル時に</b>要求する。欠けたら tsc が落ちる */
export type Messages = Record<TranslationKey, string>;
