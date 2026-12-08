import { bookPrefix } from './pickerStorage';

/**
 * 画面の言語: Excel は日本語だけ（大王 11-19 問答卡「删掉按钮，Excel 只用日文」）。面板・大窓・大秤・確認の箱すべて。
 * 面板の言語ボタンは無くした。Web の既定（中文）と Web の切り替えは変えない。
 * 選品窓（iframe）は Web の部品なので Web の zustand persist「layout-settings」の state.locale を読む →
 * Web の store を読み込む前（picker/authShim.ts）に毎回日本語へ固定する。前にボタンで中文・EN を選んだ本機も戻る。
 * ブックごとの前置き（xl.wb.<id>:）は選品窓の本機と同じ規則。紙（印刷シート・PDF）も日本語。
 */
export const LAYOUT_KEY = 'layout-settings';
export const EXCEL_LOCALE = 'ja-JP' as const;

export function pinExcelLocale(ls: Storage, book: string): void {
  const key = bookPrefix(book) + LAYOUT_KEY;
  let cur: { state: Record<string, unknown>; version?: number } = { state: {}, version: 1 };
  try {
    const j = JSON.parse(ls.getItem(key) ?? 'null');
    if (j && typeof j === 'object' && j.state && typeof j.state === 'object') cur = j;
  } catch { /* 壊れた値は作り直す */ }
  try {
    if (cur.state.locale !== EXCEL_LOCALE) ls.setItem(key, JSON.stringify({ ...cur, state: { ...cur.state, locale: EXCEL_LOCALE } }));
    ls.removeItem(bookPrefix(book) + 'xl.pickerLocaleInit'); // 第 1 批の印（もう使わない）
  } catch { /* 書けない本機。Web の store は自分の既定で出る */ }
}
