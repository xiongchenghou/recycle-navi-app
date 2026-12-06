import type { SlipTabState } from '../types';
import { getVisualState, isLockedVisualState } from './slipTabState';

/**
 * 「本単をクリア」の合図（Q-28・大王 2026-10-08 承認）。クリア本体は SlipForm の doReset（入力の記録へ同期で書き出し・
 * 取り消しトースト付き）。タブの右クリック（TabBar 側）から SlipForm の中の処理を呼ぶための窓口で、
 * 各 SlipForm は自分の tabId の合図だけを受ける。
 */
export const CLEAR_TAB_EVENT = 'slip:clear-tab';

/** いまクリアできない理由（できるなら null）。ボタン・ショートカット・右クリックで同じ判定を使う */
export function clearTabBlock(tab: Pick<SlipTabState, 'slipStatus' | 'saving'> | undefined): 'locked' | 'saving' | null {
  if (!tab) return 'locked';
  if (tab.saving) return 'saving';
  return isLockedVisualState(getVisualState(tab as SlipTabState)) ? 'locked' : null;
}

export function requestClearTab(tabId: string): void {
  window.dispatchEvent(new CustomEvent(CLEAR_TAB_EVENT, { detail: { tabId } }));
}

/**
 * Ctrl+Shift+Backspace。⌘ は含めない（Mac の Chrome は ⌘+Shift+Delete が「閲覧履歴の削除」。Windows は Ctrl+Shift+Delete で
 * Backspace とは別キー）。IME 変換中は変換の操作そのものなので対象外。
 */
export function isClearShortcut(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'metaKey' | 'altKey' | 'isComposing' | 'keyCode'>): boolean {
  if (e.isComposing || e.keyCode === 229) return false;
  return e.key === 'Backspace' && e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey;
}
