import type { TranslateParams, TranslationKey } from '../i18n';
import type { SlipTabState } from '../types';
import { getVisualState } from './slipTabState';

/**
 * 完了した伝票から「次にどこへ行けばいいか」を決める。
 *
 * <p>大王の指摘（2026-08-08）:「看到这个页面能立马…让我立刻反应过来去新建标签，
 * 或者去旁边现成的可用标签」。完了画面は「触れない」ことを伝えるだけでなく、
 * <b>次の行き先まで示して初めて誘導になる</b>。</p>
 *
 * <p>裁定は「状況に応じて 1 つだけ出す」— 選ばせない。
 * 空きタブが既に在るならそれを使うのが自然（タブを増やさない）、
 * 無ければ新規作成。<b>新しいボタンは足さず、既存の「新規伝票を作成」を
 * 文脈依存にする</b>ので高さ予算はゼロ。</p>
 */
export type SlipExit =
  | { kind: 'switch'; tabId: string; ordinal: number; label: string }
  | { kind: 'create'; label: string };

/**
 * 使える空きタブを探して出口を決める。
 *
 * @param tabs タブ順（`tabOrder` の並び）に並べたタブ配列。序数はこの並びで数える
 * @param currentTabId いま開いているタブ。自分自身は候補にしない
 */
export type SlipExitT = (key: TranslationKey, params?: TranslateParams) => string;

export function resolveSlipExit(tabs: SlipTabState[], currentTabId: string, t: SlipExitT): SlipExit {
  for (let i = 0; i < tabs.length; i++) {
    const tab = tabs[i];
    if (tab.id === currentTabId) continue;
    if (getVisualState(tab) !== 'empty') continue;
    const ordinal = i + 1;
    return { kind: 'switch', tabId: tab.id, ordinal, label: t('slip.exit.toEmptyTab', { n: ordinal }) };
  }
  return { kind: 'create', label: t('slip.exit.createNew') };
}
