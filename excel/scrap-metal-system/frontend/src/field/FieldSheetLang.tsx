// 層（全屏の sheet・確認框）の見出しに置く言語釦（大王 2026-11-08 卡答「保留四种弹出选择，但所有画面都能点到」）。
// 層は上の帯の言語釦を覆うので、層ごとに同じ見た目の釦を見出しの右端に持つ。押すと FieldPage の同じ 4 つの選択肢が層の上に出る。
// 釦は層を開いた時から在る（後から出入りしない・裁定 111）。FieldPage の外（層だけの単体描画）では何も出さない。
import { createContext, useContext } from 'react';
import { FIELD_LANG_NAME, type FieldLang } from './fieldCopy';

export type FieldLangMenuApi = { lang: FieldLang; label: string; open: boolean; toggle: (anchor: HTMLElement) => void };

export const FieldLangMenuContext = createContext<FieldLangMenuApi | null>(null);

export function FieldSheetLang() {
  const api = useContext(FieldLangMenuContext);
  if (!api) return null;
  return (
    <button type="button" className={`fm-langbtn fm-sheetlang${api.open ? ' on' : ''}`} aria-label={api.label} aria-expanded={api.open}
      onClick={(e) => api.toggle(e.currentTarget)} data-testid="field-sheet-lang">
      🌐 {FIELD_LANG_NAME[api.lang]} <span className="cv">▾</span>
    </button>
  );
}
