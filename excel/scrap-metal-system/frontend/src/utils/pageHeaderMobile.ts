import type { ReactNode } from 'react';

/**
 * 手機（<768px）で PageHeader の副題をどう出すか。
 *
 * 2026-11-19 大王 問答卡（草稿 GAGaCo2wTVo8HTGne1nugU・4 問とも推荐）:
 * 手機では見出しを **1 行 56px** に収める。副題は
 * - `inline` … 見出しの下・同じ塊に 12px 1 行（件数・日付・金額など短いもの）
 * - `info`   … 見出しの横の「ⓘ」を押すと浮き層で全文（長い説明文）。文字は 1 字も削らない
 *
 * 判定を JSX に埋めない（並行窓口の作法 6）。PC は常に従来どおり横に添える＝この関数を見ない。
 */
export type MobileSubtitleMode = 'none' | 'inline' | 'info';

/** これより長い文字列の副題は手機で ⓘ に入れる（1 行 12px で 390 幅から見出し・釦を引くと約 16 字しか入らない） */
export const MOBILE_SUBTITLE_INLINE_MAX = 16;

export function mobileSubtitleMode(subtitle: ReactNode, override?: 'inline' | 'info'): MobileSubtitleMode {
  if (subtitle === null || subtitle === undefined || subtitle === false || subtitle === '') return 'none';
  if (override) return override;
  if (typeof subtitle === 'string' || typeof subtitle === 'number') {
    return String(subtitle).length > MOBILE_SUBTITLE_INLINE_MAX ? 'info' : 'inline';
  }
  // 要素（金額の span 等）は動的で短いものが大半。長い説明を要素で渡す画面は override で 'info' を指定する
  return 'inline';
}
