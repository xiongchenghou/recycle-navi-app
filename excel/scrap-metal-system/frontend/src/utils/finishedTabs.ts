import type { SlipTabState } from '../types';
import { getVisualState, isLockedVisualState } from './slipTabState';

/**
 * 済んだ伝票のタブを片付ける（Q-20260927-05・大王「処理済みのタブが溜まって一枚ずつ閉じるのが面倒」）。
 *
 * <p><b>「済んだ」＝紙になった伝票</b>（印刷済・記入済・売鉄記録済・作廃）。タブの見た目が
 * 「後ろへ下がる」のと同じ境目（{@link isLockedVisualState}）。伝票は既に番号付きで後端に在り、
 * 取引履歴から開き直せるので、タブを閉じても何も失わない。入力中・保存済（まだ編集できる）は触らない。</p>
 *
 * <p>2 つの入口が同じ判定を使う: 「完了済みを閉じる」（今すぐ）と、済んでから一定時間後の自動クローズ。</p>
 */
export function isFinishedTab(tab: SlipTabState): boolean {
  // 🔴 処理が終わっていない確認（印刷結果／出納帳記入／売鉄記録・Q-20261008-10）が残る標签は「済んだ」に数えない。
  //    数えると「完了済みを閉じる」が、記入待ちの単を注意なしに片付けてしまう（#655 の漏れ・Q の実測）
  if (tab.pendingConfirm) return false;
  return isLockedVisualState(getVisualState(tab));
}

/**
 * 自動で閉じてよい「本当に終わった」タブ —— 記入済・売鉄記録済・作廃だけ。
 * 🔴 <b>印刷済は含めない</b>（大王 2026-09-27 問答卡・0 経由）: 買いの伝票は刷った後に「出納帳へ記入」（＝お金を渡す）が
 * 残っている。5 分で勝手に閉じると記入のために開き直す手間になる。手で押す「完了済みを閉じる」は印刷済も閉じる。
 */
export function isAutoClosableTab(tab: SlipTabState): boolean {
  if (tab.pendingConfirm) return false;
  const state = getVisualState(tab);
  return state === 'confirmed' || state === 'saleConfirmed' || state === 'void';
}

export function finishedTabIds(tabs: readonly SlipTabState[]): string[] {
  return tabs.filter(isFinishedTab).map(t => t.id);
}

/** 済んでから自動で閉じるまで。見返す間を残す */
export const AUTO_CLOSE_DELAY_MS = 5 * 60 * 1000;

/**
 * 自動で閉じてよくなった時刻（{@link isAutoClosableTab}）を覚える台帳を今の tabs に合わせる。新しく済んだタブには now を記し、
 * 済んでいない・もう無いタブは消す（編集に戻して再び済んだら、そこから数え直す）。
 */
export function trackFinishedAt(
  tabs: readonly SlipTabState[], prev: ReadonlyMap<string, number>, now: number,
): Map<string, number> {
  const next = new Map<string, number>();
  for (const tab of tabs) {
    if (!isAutoClosableTab(tab)) continue;
    next.set(tab.id, prev.get(tab.id) ?? now);
  }
  return next;
}

/**
 * 自動で閉じる時期が来たタブ。<b>今見ているタブは閉じない</b>（目の前から消えると何が起きたか分からない）。
 * 「残す」を押したタブ（kept）も閉じない。
 */
export function tabsDueForAutoClose(
  finishedAt: ReadonlyMap<string, number>, now: number, activeTabId: string,
  kept: ReadonlySet<string>, delayMs = AUTO_CLOSE_DELAY_MS,
): string[] {
  const due: string[] = [];
  for (const [id, at] of finishedAt) {
    if (id === activeTabId || kept.has(id)) continue;
    if (now - at >= delayMs) due.push(id);
  }
  return due;
}

export const AUTO_CLOSE_KEY = 'slip_tab_auto_close';

/** この PC で自動で閉じるか。既定は閉じる。localStorage が使えなければ既定のまま */
export function readAutoCloseEnabled(): boolean {
  try {
    return window.localStorage.getItem(AUTO_CLOSE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveAutoCloseEnabled(enabled: boolean): void {
  try {
    if (enabled) window.localStorage.removeItem(AUTO_CLOSE_KEY);
    else window.localStorage.setItem(AUTO_CLOSE_KEY, 'off');
  } catch {
    // 保存できない環境（プライベート窓など）では、この頁の間だけ既定に従う
  }
}
