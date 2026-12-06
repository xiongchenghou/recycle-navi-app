import { describe, expect, it } from 'vitest';
import { PS_TEMPLATE_SHORTCUTS, psTemplateShortcutOf } from './productSelectorTemplateShortcuts';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, SHORTCUT_LABEL_KEY } from './orderShortcuts';

describe('商品選択の模板の快捷键（裁定 234）', () => {
  it('🔴 全部 SHORTCUT_ACTIONS に在り、既定キーは持たない', () => {
    for (const id of PS_TEMPLATE_SHORTCUTS) {
      expect(SHORTCUT_ACTIONS).toContain(id);
      expect(DEFAULT_SHORTCUTS[id]).toBeNull();
      expect(SHORTCUT_LABEL_KEY[id]).toBe(`shortcutSettings.action.${id}`);
    }
  });
  it('1〜3 は枠を当てる。保存・錠は「いまの模板」が無ければ何もしない', () => {
    expect(psTemplateShortcutOf('psTpl2', null)).toEqual({ kind: 'apply', slot: 1 });
    expect(psTemplateShortcutOf('psTplSave', null)).toBeNull();
    expect(psTemplateShortcutOf('psTplSave', 2)).toEqual({ kind: 'save', slot: 2 });
    expect(psTemplateShortcutOf('psTplLock', 0)).toEqual({ kind: 'lock', slot: 0 });
    expect(psTemplateShortcutOf('gomi', 0)).toBeNull();
  });
  it('元に戻す・違いは「いまの模板」が要る。全部のテンプレートはいつでも開く', () => {
    expect(psTemplateShortcutOf('psTplRevert', null)).toBeNull();
    expect(psTemplateShortcutOf('psTplRevert', 1)).toEqual({ kind: 'revert', slot: 1 });
    expect(psTemplateShortcutOf('psTplDiff', null)).toBeNull();
    expect(psTemplateShortcutOf('psTplDiff', 0)).toEqual({ kind: 'diff', slot: 0 });
    expect(psTemplateShortcutOf('psTplLibrary', null)).toEqual({ kind: 'library' });
    expect(psTemplateShortcutOf('psTplLog', null)).toEqual({ kind: 'log' }); // ⑥ 変更履歴（模板を当てていなくても開ける）
  });
});
