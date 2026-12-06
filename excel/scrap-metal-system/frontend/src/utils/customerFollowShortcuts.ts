import type { PageShortcutSpec } from './pageShortcuts';

/**
 * お客様フォローの快捷键の帳面（裁定 234・306〔仮番〕）。既定のキーは持たない。
 * 1 人ごとの操作（電話番号をコピー・連絡を記録）は「いま抽屉で開いている人」に効く。開いていなければ一行で言う。
 */
export const CUSTOMER_FOLLOW_ACTIONS = [
  'tabCandidates', 'tabAway', 'scopeWatched', 'scopeAll', 'reload', 'copyPhone', 'focusContact',
] as const;
export type CustomerFollowActionId = typeof CUSTOMER_FOLLOW_ACTIONS[number];

export const CUSTOMER_FOLLOW_SHORTCUTS: PageShortcutSpec<CustomerFollowActionId> = {
  prefKey: 'customerFollow.shortcuts',
  actions: CUSTOMER_FOLLOW_ACTIONS,
  labels: {
    tabCandidates: 'customerFollow.shortcut.tabCandidates',
    tabAway: 'customerFollow.shortcut.tabAway',
    scopeWatched: 'customerFollow.shortcut.scopeWatched',
    scopeAll: 'customerFollow.shortcut.scopeAll',
    reload: 'customerFollow.reload',
    copyPhone: 'customerFollow.shortcut.copyPhone',
    focusContact: 'customerFollow.shortcut.focusContact',
  },
  scopeKey: 'customerFollow.shortcuts.scope',
};
