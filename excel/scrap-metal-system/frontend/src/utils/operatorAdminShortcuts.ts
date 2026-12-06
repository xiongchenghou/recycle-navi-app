import type { PageShortcutSpec } from './pageShortcuts';

/**
 * 設定 → 操作員管理の快捷键の帳面（裁定 234・305〔仮番〕）。既定のキーは持たない。
 * 1 人ごとの操作（パスワード・ログアウト・停止）は「いま詳細を開いている人」に効く。
 * 開いていなければ何もせず一行で言う（黙って別の人に効かせない）。
 */
export const OPERATOR_ADMIN_ACTIONS = [
  'add', 'search', 'tabList', 'tabLogins', 'tabChanges', 'password', 'logout', 'deactivate',
] as const;
export type OperatorAdminActionId = typeof OPERATOR_ADMIN_ACTIONS[number];

export const OPERATOR_ADMIN_SHORTCUTS: PageShortcutSpec<OperatorAdminActionId> = {
  prefKey: 'operators.shortcuts',
  actions: OPERATOR_ADMIN_ACTIONS,
  labels: {
    add: 'operators.add',
    search: 'operators.shortcut.search',
    tabList: 'operators.tab.list',
    tabLogins: 'operators.tab.logins',
    tabChanges: 'operators.tab.changes',
    password: 'operators.menu.password',
    logout: 'operators.menu.logout',
    deactivate: 'operators.menu.deactivate',
  },
  scopeKey: 'operators.shortcuts.scope',
};
