import { jaJP } from './locales/ja-JP';
import type { Locale, Messages } from './types';

/**
 * 言語表の出どころ（2026-11-18 B6・言語ごとの遅延読込）。
 *
 * <p><b>日本語だけは最初から持つ。</b>訳の倒れ先（FALLBACK_LOCALE）であり、紙・印刷・柜台の固定日本語
 * （PurchaseMatrixPrint・CounterJoinFace など）が言語設定に関わらず引くため。
 * 中文・英語は使うときに別の塊として読む —— 3 語を全部最初の JS に入れると約 2.5MB の原稿を毎回解析する。</p>
 *
 * <p>⚠️ テスト（vitest）は <code>localeSource.eager.ts</code> に差し替わる（vite.config.ts の test.alias）。
 * 既存の数千のテストは「言語を切り替えたらその場で訳が出る」前提のまま。</p>
 */
export const PRELOADED: Partial<Record<Locale, Messages>> = { 'ja-JP': jaJP };

export const LOADERS: Partial<Record<Locale, () => Promise<Messages>>> = {
  'zh-CN': () => import('./locales/zh-CN').then(m => m.zhCN),
  'en-US': () => import('./locales/en-US').then(m => m.enUS),
};
