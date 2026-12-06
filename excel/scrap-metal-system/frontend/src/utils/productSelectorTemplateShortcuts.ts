/**
 * 商品選択の模板の快捷键（裁定 234〔仮番〕: 新しい操作には本人が録れる快捷键を付ける・既定キーは持たない）。
 * TabBar が `ORDER_SHORTCUT_EVENT` で操作 id を出し、商品選択が開いている間だけ ProductSelectorAppearance が受ける。
 */
export const PS_TEMPLATE_SHORTCUTS = ['psTpl1', 'psTpl2', 'psTpl3', 'psTplSave', 'psTplLock', 'psTplRevert', 'psTplDiff', 'psTplLibrary', 'psTplLog'] as const;
export type PsTemplateShortcut = typeof PS_TEMPLATE_SHORTCUTS[number];

export type PsTemplateCommand =
  | { kind: 'apply'; slot: number }
  /** いま当てている模板へ保存（錠なら別名で保存） */
  | { kind: 'save'; slot: number }
  /** いま当てている模板の錠をかける／外す（外すときは一度確かめる） */
  | { kind: 'lock'; slot: number }
  /** 模板から変えた分を元に戻す（底の帯の「元に戻す」と同じ・変えていなければ何もしない） */
  | { kind: 'revert'; slot: number }
  /** 模板との違いを開く／閉じる（底の帯の「何が変わった？」と同じ） */
  | { kind: 'diff'; slot: number }
  /** 全部のテンプレートを開く（いまの模板が無くても開ける） */
  | { kind: 'library' }
  /** 変更履歴を開く（裁定 201 第 2 期 ⑥） */
  | { kind: 'log' };

/** 操作 id → 何をするか。「いまの模板」が要る操作で、何も当てていなければ何もしない（null） */
export function psTemplateShortcutOf(id: unknown, activeSlot: number | null): PsTemplateCommand | null {
  switch (id) {
    case 'psTpl1': return { kind: 'apply', slot: 0 };
    case 'psTpl2': return { kind: 'apply', slot: 1 };
    case 'psTpl3': return { kind: 'apply', slot: 2 };
    case 'psTplSave': return activeSlot == null ? null : { kind: 'save', slot: activeSlot };
    case 'psTplLock': return activeSlot == null ? null : { kind: 'lock', slot: activeSlot };
    case 'psTplRevert': return activeSlot == null ? null : { kind: 'revert', slot: activeSlot };
    case 'psTplDiff': return activeSlot == null ? null : { kind: 'diff', slot: activeSlot };
    case 'psTplLibrary': return { kind: 'library' };
    case 'psTplLog': return { kind: 'log' };
    default: return null;
  }
}
