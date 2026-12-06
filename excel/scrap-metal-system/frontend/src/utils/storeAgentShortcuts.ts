import type { PageShortcutSpec } from './pageShortcuts';
import type { StoreAgentRow } from '../api/storeAgents';

/**
 * 設定 → 店舗アプリの快捷键の帳面（裁定 234・269〔仮番〕）。既定のキーは持たない。
 * 1 台ごとの操作（保存・移す・写す・停止）は「いま焦点がある PC の札」に効く（{@link shortcutTargetRow}）。
 */
export const STORE_AGENT_ACTIONS = ['add', 'save', 'move', 'copy', 'revoke'] as const;
export type StoreAgentActionId = typeof STORE_AGENT_ACTIONS[number];

export const STORE_AGENT_SHORTCUTS: PageShortcutSpec<StoreAgentActionId> = {
  prefKey: 'storeAgents.shortcuts',
  actions: STORE_AGENT_ACTIONS,
  labels: {
    add: 'storeAgents.add',
    save: 'storeAgents.save',
    move: 'storeAgents.move',
    copy: 'storeAgents.copy',
    revoke: 'storeAgents.revoke',
  },
  scopeKey: 'storeAgents.shortcuts.scope',
};

/**
 * 1 台ごとの操作をどの PC に効かせるか: 焦点のある札（停止済みは除く）→ 無ければ使える PC が 1 台だけならそれ → それ以外は null。
 * 黙って別の PC に効かせないため、2 台以上で焦点が無ければ何もしない（呼ぶ側が一行で言う）。
 */
export function shortcutTargetRow(rows: StoreAgentRow[], focusedId: string | null): StoreAgentRow | null {
  const active = rows.filter(r => r.status === 'ACTIVE');
  if (focusedId) return active.find(r => r.id === focusedId) ?? null;
  return active.length === 1 ? active[0] : null;
}
