import type { PageShortcutSpec } from './pageShortcuts';

/**
 * 法定台帳 →「本人確認書をまとめて落とす」の快捷键の帳面（裁定 234）。既定のキーは持たない。
 * 押せないとき（期間がまだ・走っている最中）は何もしない —— 判断は `utils/honninBulk.ts` の `mainButton`。
 */
export const HONNIN_BULK_ACTIONS = ['run', 'stop'] as const;
export type HonninBulkActionId = typeof HONNIN_BULK_ACTIONS[number];

export const HONNIN_BULK_SHORTCUTS: PageShortcutSpec<HonninBulkActionId> = {
  prefKey: 'honninBulk.shortcuts',
  actions: HONNIN_BULK_ACTIONS,
  labels: {
    run: 'honninBulk.run.idle',
    stop: 'honninBulk.stop',
  },
  scopeKey: 'honninBulk.shortcuts.scope',
};
