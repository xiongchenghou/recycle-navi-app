/** 外場の画面の言語（端末ごとに覚える）。接続コード画面と開単画面で同じキーを使う */
import { useEffect } from 'react';
import { FIELD_LANGS, type FieldLang } from './fieldCopy';

const LANG_KEY = 'field-lang';

export function loadFieldLang(): FieldLang {
  try {
    const v = window.localStorage.getItem(LANG_KEY);
    return FIELD_LANGS.includes(v as FieldLang) ? (v as FieldLang) : 'ja';
  } catch {
    return 'ja';
  }
}

export function saveFieldLang(l: FieldLang): void {
  try { window.localStorage.setItem(LANG_KEY, l); } catch { /* この頁の間だけ */ }
}

/** 外場の言語 → `<html lang>`。PC 側の言語（既定 zh-CN）のままだと日本語の画面が「簡体中文」と名乗り、
 *  DT3 の Chrome が翻訳を勧め、日本語フォントの無い端末では漢字が中文の字形になる（10-21 DT3 実機） */
export const FIELD_HTML_LANG: Record<FieldLang, string> = { ja: 'ja', zh: 'zh-CN', en: 'en', vi: 'vi' };

export function useFieldHtmlLang(lang: FieldLang): void {
  useEffect(() => {
    document.documentElement.lang = FIELD_HTML_LANG[lang];
    // 外場は自前で訳す —— ブラウザの自動翻訳に画面を訳させない（10-22 DT3: 日→day・接続→Receive）。最初の描画は index.html が付ける
    document.documentElement.setAttribute('translate', 'no');
  }, [lang]);
}
