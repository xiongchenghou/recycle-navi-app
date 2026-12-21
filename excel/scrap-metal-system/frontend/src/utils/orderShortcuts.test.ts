import { describe, expect, it } from 'vitest';
import {
  ipadKeyLabel, isScaleHistoryAction, scaleSmallKeyLabel, scaleTruckKeyLabel, shortcutLive, SHORTCUT_ACTIONS,
  DEFAULT_SHORTCUTS, actionForEvent, assignCombo, comboFromEvent, fixedKeyOverriddenBy, parseBindings, rejectionOf,
  serializeBindings, tabMenuShortcutLabel,
} from './orderShortcuts';

type Key = { key: string; code?: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean };
const k = (e: Key) => ({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...e });

/** 開単 ☰ のショートカット（大王 2026-10-26 問答卡 4 問・D 草稿 RiwJKvWoKf9gwyCVurbp32） */
describe('キーの形', () => {
  it('修飾は Win/Ctrl/Alt/Shift の順・字は配列（e.code）から読む（日本語配列や Shift で字が変わっても同じ）', () => {
    expect(comboFromEvent(k({ key: 'Ö', code: 'KeyO', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+O');
    expect(comboFromEvent(k({ key: '!', code: 'Digit1', altKey: true, shiftKey: true }))).toBe('Alt+Shift+1');
    expect(comboFromEvent(k({ key: 'F4', code: 'F4' }))).toBe('F4');
    expect(comboFromEvent(k({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+Plus');
  });
  it('修飾キーだけはまだ録り続ける（null）', () => {
    expect(comboFromEvent(k({ key: 'Control', code: 'ControlLeft', ctrlKey: true }))).toBeNull();
    expect(comboFromEvent(k({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }))).toBeNull();
  });
});

describe('録れないキー（裁定④）', () => {
  it('ブラウザ・Windows が先に取るキー（Ctrl+N/T/W・Ctrl+Tab・Alt+F4・Win 付き）', () => {
    for (const c of ['Ctrl+N', 'Ctrl+T', 'Ctrl+W', 'Ctrl+Shift+N', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Alt+F4', 'Win+D'])
      expect(rejectionOf(c), c).toBe('reserved');
  });
  it('複製・貼付・全選択・取消・やり直し（Ctrl+C/V/X/A/Z/Y）', () => {
    for (const c of ['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z'])
      expect(rejectionOf(c), c).toBe('editing');
  });
  it('Ctrl/Alt の無い単独の字・数字（Shift だけでも不可）。F1〜F12 は単独で録れる', () => {
    for (const c of ['O', '1', 'Shift+O', 'Space', 'Enter']) expect(rejectionOf(c), c).toBe('needsModifier');
    for (const c of ['F4', 'F12', 'Shift+F9', 'Ctrl+Shift+O', 'Alt+1', 'Ctrl+Alt+C']) expect(rejectionOf(c), c).toBeNull();
  });
  it('本頁の固定キー（F2・F8・Ctrl+S…）は録れる（拒まず、上書きすると言うだけ）', () => {
    for (const c of ['F2', 'F8', 'F9', 'Ctrl+S', 'Ctrl+D']) {
      expect(rejectionOf(c), c).toBeNull();
      expect(fixedKeyOverriddenBy(c), c).not.toBeNull();
    }
    expect(fixedKeyOverriddenBy('Ctrl+Shift+O')).toBeNull();
  });
});

describe('既定と移動（裁定①②）', () => {
  it('既定は 現金補充 F4・すべての伝票 Ctrl+Shift+O・＋ ゴミ Ctrl+G・大秤 F8/F9、他は未設定', () => {
    expect(DEFAULT_SHORTCUTS).toEqual({
      closeFinished: null, dailyLedger: null, cashRefill: 'F4', allOrders: 'Ctrl+Shift+O', drafts: null, inputHistory: null, gomi: 'Ctrl+G',
      scaleGross: 'F8', scaleTare: 'F9', scaleSmall: null, ipadJump: null,
      tabClose: null, tabCloseOthers: null, tabCloseAll: null, tabSameCustomer: null, tabCopyFull: null, tabRefresh: null, tabClear: null, themeToggle: null, layoutToggle: null, skinCycle: null, scaleMeterColor: null, scaleMeterPick: null,
      shViewToggle: null, shFilterDiff: null, shFilterNoslip: null, shFilterLight: null, shFilterWait: null, shFilterOk: null, shFilterMore: null, shFilterClear: null, shSortTime: null, shSortWeight: null, shSortReverse: null, shQuickAll: null, shQuickNoslip: null, shQuickCamDiff: null, shOnlyDiff: null, shOnlyLight: null, shShowAll: null, shTimeline: null,
      yardAdopt: null, yardNext: null, yardDismiss: null, yardPick1: null, yardPick2: null, yardPick3: null, plateLook: null, afterPayment: null, afterType: null, faceLookup: null, faceSearchOpen: null, faceSearchClose: null, psTpl1: null, psTpl2: null, psTpl3: null, psTplSave: null, psTplLock: null, psTplRevert: null, psTplDiff: null, psTplLibrary: null, psTplLog: null, counterGoneRestart: null, counterSwapCustomer: null, withdrawDetails: null, voidTransaction: null, demoTestScan: null, scaleWake: null, updateNotes: null, retentionHint: null, openTrend: null, driverWallOpen: null, tabNew: null,
    });
    expect(actionForEvent(DEFAULT_SHORTCUTS, k({ key: 'g', code: 'KeyG', ctrlKey: true }))).toBe('gomi');
  });
  it('他の操作が持つキーを録るとこちらへ移り、向こうは未設定になる', () => {
    const next = assignCombo(DEFAULT_SHORTCUTS, 'drafts', 'F4');
    expect(next.drafts).toBe('F4');
    expect(next.cashRefill).toBeNull();
    expect(next.allOrders).toBe('Ctrl+Shift+O');
    expect(DEFAULT_SHORTCUTS.cashRefill).toBe('F4');   // 元の値は変えない（元に戻すに使う）
  });
  it('押されたキーに当たる操作を引く', () => {
    expect(actionForEvent(DEFAULT_SHORTCUTS, k({ key: 'F4', code: 'F4' }))).toBe('cashRefill');
    expect(actionForEvent(DEFAULT_SHORTCUTS, k({ key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true }))).toBe('allOrders');
    expect(actionForEvent(DEFAULT_SHORTCUTS, k({ key: 'F7', code: 'F7' }))).toBeNull();
  });
});

describe('大秤の読み取りのキー（裁定 228・大王 11-07）', () => {
  const gate = (o: Partial<{ pageMounted: boolean; truckOn: boolean; smallOn: boolean }> = {}) => ({ pageMounted: true, truckOn: true, smallOn: false, ...o });
  it('🔴 全店の既定は F8＝総重量・F9＝皮重。別のキーへ替えられる', () => {
    expect(actionForEvent(DEFAULT_SHORTCUTS, k({ key: 'F8', code: 'F8' }))).toBe('scaleGross');
    expect(actionForEvent(DEFAULT_SHORTCUTS, k({ key: 'F9', code: 'F9' }))).toBe('scaleTare');
    const moved = assignCombo(DEFAULT_SHORTCUTS, 'scaleGross', 'F7');
    expect(actionForEvent(moved, k({ key: 'F7', code: 'F7' }))).toBe('scaleGross');
    expect(actionForEvent(moved, k({ key: 'F8', code: 'F8' }))).toBeNull();
  });
  it('🔴 前に保存した人にも既定が届く。ただし本人が F8 を他で使っていれば奪わない・外した人は外したまま', () => {
    const old = parseBindings({ version: 1, bindings: { cashRefill: 'F4' } });
    expect(old.scaleGross).toBe('F8');
    expect(old.scaleTare).toBe('F9');
    const usesF8 = parseBindings({ version: 1, bindings: { drafts: 'F8' } });
    expect(usesF8.drafts).toBe('F8');
    expect(usesF8.scaleGross).toBeNull();
    const removed = serializeBindings({ ...DEFAULT_SHORTCUTS, scaleGross: null });
    expect(parseBindings(removed).scaleGross).toBeNull();
  });
  it('🔴 開関で効き方が変わる: 大秤の 2 つは大秤 ON だけ・小秤は小秤 ON だけ・他はいつも', () => {
    expect(shortcutLive('scaleGross', gate({ truckOn: false }))).toBe(false);
    expect(shortcutLive('scaleTare', gate({ truckOn: false }))).toBe(false);
    expect(shortcutLive('scaleGross', gate())).toBe(true);
    expect(shortcutLive('scaleSmall', gate())).toBe(false);
    expect(shortcutLive('scaleSmall', gate({ smallOn: true }))).toBe(true);
    expect(shortcutLive('drafts', gate({ truckOn: false }))).toBe(true);
  });
  it('帯の字: 行き先の格のキー。外していれば ⇧F9', () => {
    expect(scaleTruckKeyLabel(DEFAULT_SHORTCUTS, 'gross')).toBe('F8');
    expect(scaleTruckKeyLabel(DEFAULT_SHORTCUTS, 'tare')).toBe('F9');
    expect(scaleTruckKeyLabel({ ...DEFAULT_SHORTCUTS, scaleTare: null }, 'tare')).toBe('⇧F9');
    expect(scaleTruckKeyLabel({ ...DEFAULT_SHORTCUTS, scaleGross: 'Ctrl+Shift+F7' }, 'gross')).toBe('Ctrl+⇧F7');
  });
  it('🔴 iPad のキーの字は嘘をつかない: F8 を読み取りが取っている間は F8 と書かない', () => {
    expect(ipadKeyLabel(DEFAULT_SHORTCUTS, gate())).toBeNull();
    expect(ipadKeyLabel({ ...DEFAULT_SHORTCUTS, ipadJump: 'F6' }, gate())).toBe('F6');
    expect(ipadKeyLabel(DEFAULT_SHORTCUTS, gate({ truckOn: false }))).toBe('F8');
    expect(ipadKeyLabel(DEFAULT_SHORTCUTS, gate({ pageMounted: false }))).toBe('F8');
    expect(ipadKeyLabel({ ...DEFAULT_SHORTCUTS, scaleGross: 'F7' }, gate())).toBe('F8');
    expect(ipadKeyLabel({ ...DEFAULT_SHORTCUTS, scaleGross: null, drafts: 'F8' }, gate())).toBeNull();
  });
  it('小秤のキーの字: 録ったキー → F9 が空いていれば F9 → 無ければ出さない', () => {
    expect(scaleSmallKeyLabel(DEFAULT_SHORTCUTS, gate())).toBeNull();
    expect(scaleSmallKeyLabel(DEFAULT_SHORTCUTS, gate({ truckOn: false }))).toBe('F9');
    expect(scaleSmallKeyLabel({ ...DEFAULT_SHORTCUTS, scaleSmall: 'F6' }, gate())).toBe('F6');
    expect(scaleSmallKeyLabel({ ...DEFAULT_SHORTCUTS, scaleTare: 'F7' }, gate())).toBe('F9');
  });
});

describe('保存値', () => {
  it('何も保存していなければ既定。保存した全部未設定はそのまま全部未設定（既定へ戻さない）', () => {
    expect(parseBindings(null)).toEqual(DEFAULT_SHORTCUTS);
    expect(parseBindings({})).toEqual(DEFAULT_SHORTCUTS);
    const allNull = serializeBindings({ ...DEFAULT_SHORTCUTS, cashRefill: null, allOrders: null, gomi: null, scaleGross: null, scaleTare: null });
    expect(Object.values(parseBindings(allNull)).every((v) => v === null)).toBe(true);
  });
  it('録れないキー・重複・知らない形は捨てる（後から規則が厳しくなっても壊れない）', () => {
    const parsed = parseBindings({ version: 1, bindings: { cashRefill: 'F4', drafts: 'F4', closeFinished: 'Ctrl+C', dailyLedger: 7, inputHistory: 'Alt+H' } });
    expect(parsed).toEqual({ closeFinished: null, dailyLedger: null, cashRefill: 'F4', allOrders: null, drafts: null, inputHistory: 'Alt+H', gomi: 'Ctrl+G', scaleGross: 'F8', scaleTare: 'F9', scaleSmall: null, ipadJump: null, tabClose: null, tabCloseOthers: null, tabCloseAll: null, tabSameCustomer: null, tabCopyFull: null, tabRefresh: null, tabClear: null, themeToggle: null, layoutToggle: null, skinCycle: null, scaleMeterColor: null, scaleMeterPick: null,
      shViewToggle: null, shFilterDiff: null, shFilterNoslip: null, shFilterLight: null, shFilterWait: null, shFilterOk: null, shFilterMore: null, shFilterClear: null, shSortTime: null, shSortWeight: null, shSortReverse: null, shQuickAll: null, shQuickNoslip: null, shQuickCamDiff: null, shOnlyDiff: null, shOnlyLight: null, shShowAll: null, shTimeline: null, yardAdopt: null, yardNext: null, yardDismiss: null, yardPick1: null, yardPick2: null, yardPick3: null, plateLook: null, afterPayment: null, afterType: null, faceLookup: null, faceSearchOpen: null, faceSearchClose: null, psTpl1: null, psTpl2: null, psTpl3: null, psTplSave: null, psTplLock: null, psTplRevert: null, psTplDiff: null, psTplLibrary: null, psTplLog: null, counterGoneRestart: null, counterSwapCustomer: null, withdrawDetails: null, voidTransaction: null, demoTestScan: null, scaleWake: null, updateNotes: null, retentionHint: null, openTrend: null, driverWallOpen: null, tabNew: null });
  });
  it('保存の後に足された「＋ ゴミ」は既定 Ctrl+G（本人が Ctrl+G を他で使っていれば未設定・保存した null は null のまま）', () => {
    const old = { version: 1, bindings: { closeFinished: null, dailyLedger: null, cashRefill: 'F4', allOrders: null, drafts: null, inputHistory: null } };
    expect(parseBindings(old).gomi).toBe('Ctrl+G');
    expect(parseBindings({ version: 1, bindings: { ...old.bindings, drafts: 'Ctrl+G' } }).gomi).toBeNull();
    expect(parseBindings({ version: 1, bindings: { ...old.bindings, gomi: null } }).gomi).toBeNull();
  });
  it('往復で同じ', () => {
    const b = assignCombo(DEFAULT_SHORTCUTS, 'dailyLedger', 'Alt+L');
    expect(parseBindings(JSON.parse(JSON.stringify(serializeBindings(b))))).toEqual(b);
  });
  it('🔴 後端は null の鍵を落として保存する（Jackson non_null）。外した Ctrl+G・F8・F9 が読み直しで既定へ戻らない', () => {
    const b = { ...DEFAULT_SHORTCUTS, gomi: null, scaleGross: null, scaleTare: null };
    const throughBackend = JSON.parse(JSON.stringify(serializeBindings(b), (_key, value) => (value === null ? undefined : value)));
    expect(parseBindings(throughBackend)).toEqual(b);
  });
  it('この修正より前に鍵ごと落ちた保存値は既定のまま読む（外した記録が残っていないので区別できない）', () => {
    expect(parseBindings({ version: 1, bindings: { cashRefill: 'F4' } }).gomi).toBe('Ctrl+G');
  });
});

describe('タブの右クリック菜単のキー（裁定 234〔仮番〕）', () => {
  it('既定: 固定キーのある 2 項だけ出す・他は出さない', () => {
    expect(tabMenuShortcutLabel(DEFAULT_SHORTCUTS, 'sameCustomer')).toBe('Ctrl+D');
    expect(tabMenuShortcutLabel(DEFAULT_SHORTCUTS, 'clear')).toBe('Ctrl+Shift+⌫');
    for (const item of ['close', 'closeOthers', 'closeAll', 'copyFull', 'refresh'] as const) {
      expect(tabMenuShortcutLabel(DEFAULT_SHORTCUTS, item), item).toBeNull();
    }
  });
  it('本人のキーを録れば菜単に出て、そのキーで動く', () => {
    const b = assignCombo(DEFAULT_SHORTCUTS, 'tabCloseOthers', 'Alt+O');
    expect(tabMenuShortcutLabel(b, 'closeOthers')).toBe('Alt+O');
    expect(actionForEvent(b, k({ key: 'o', code: 'KeyO', altKey: true }))).toBe('tabCloseOthers');
    expect(tabMenuShortcutLabel(assignCombo(DEFAULT_SHORTCUTS, 'tabSameCustomer', 'F6'), 'sameCustomer')).toBe('F6 / Ctrl+D');
  });
  it('固定キーを別の操作へ録っていれば、その項には固定キーを書かない（嘘をつかない）', () => {
    const b = assignCombo(DEFAULT_SHORTCUTS, 'drafts', 'Ctrl+D');
    expect(tabMenuShortcutLabel(b, 'sameCustomer')).toBeNull();
    expect(tabMenuShortcutLabel(assignCombo(DEFAULT_SHORTCUTS, 'tabSameCustomer', 'Ctrl+D'), 'sameCustomer')).toBe('Ctrl+D');
  });
});

describe('大秤の記録頁のキー（裁定 248〔仮番〕）', () => {
  const gate = { pageMounted: true, truckOn: true, smallOn: true };
  it('🔴 記録頁の操作は 18 個・既定は持たない（裁定 234。347〔仮番〕で 3 つの釦・頂上の 2 つの数・畳み・時間軸の 7 個を足した）', () => {
    const sh = SHORTCUT_ACTIONS.filter(isScaleHistoryAction);
    expect(sh).toHaveLength(18);
    for (const id of ['shQuickAll', 'shQuickNoslip', 'shQuickCamDiff', 'shOnlyDiff', 'shOnlyLight', 'shShowAll', 'shTimeline'] as const) expect(sh).toContain(id);
    for (const id of sh) expect(DEFAULT_SHORTCUTS[id]).toBeNull();
  });
  it('🔴 開単頁は記録頁のキーを取らない（録っても開単では素通し・固定キーも塞がない）', () => {
    for (const id of SHORTCUT_ACTIONS.filter(isScaleHistoryAction)) expect(shortcutLive(id, gate)).toBe(false);
    // 「sh」で始まるだけの別の操作を巻き込まない
    expect(isScaleHistoryAction('scaleGross')).toBe(false);
    expect(isScaleHistoryAction('scaleSmall')).toBe(false);
    expect(isScaleHistoryAction('drafts')).toBe(false);
    // F8 を記録頁の操作へ録っても、開単の iPad の F8 は空いたまま
    const b = assignCombo(assignCombo(DEFAULT_SHORTCUTS, 'scaleGross', 'Ctrl+G'), 'shFilterDiff', 'F8');
    expect(b.shFilterDiff).toBe('F8');
    expect(ipadKeyLabel(b, gate)).toBe('F8');
  });
});
