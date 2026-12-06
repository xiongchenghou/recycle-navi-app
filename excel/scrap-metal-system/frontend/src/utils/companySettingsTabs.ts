/**
 * 会社設定の頁签（大王 2026-10-19 草稿 v1「設定 › 会社設定 › OCR・受付」）。
 * 「通知」は別の画面（/settings/notifications）へ飛ぶだけなので、ここで持つのは 3 つ。
 */
export type CompanySettingsTab = 'basic' | 'print' | 'ocr';

export const COMPANY_SETTINGS_TABS: readonly CompanySettingsTab[] = ['basic', 'print', 'ocr'];

/** 頁签ごとの錨。OCR の 2 つは既存の導線（録画の容量の横幅など）から飛んで来る */
const ANCHORS: Record<string, CompanySettingsTab> = {
  basic: 'basic',
  print: 'print',
  ocr: 'ocr',
  'counter-screen-recording': 'ocr',
  'ocr-voice-cues': 'ocr',
};

/** URL の #… からどの頁签を開くか。知らない錨・空は「基本情報」 */
export function tabFromHash(hash: string | null | undefined): CompanySettingsTab {
  const key = String(hash ?? '').replace(/^#/, '');
  return ANCHORS[key] ?? 'basic';
}
