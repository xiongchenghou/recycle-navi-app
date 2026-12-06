import type { TabVisualState } from './slipTabState';

/**
 * 本人確認書（本人確認記録 兼 取引記録・A4 1 枚）の釦を出すか（大王 2026-09-26 11:3x 草稿 B・12:1x 権限）。
 *
 * <p>権限の最終判断は後端（`HonninKakuninController` の `@RequireRole({"ADMIN","OPERATOR"})`）。
 * ここは<b>押しても断られる釦を並べない</b>ためだけ。判断を JSX に書かない（並行窓口の作法 ⑦）。</p>
 *
 * <ul>
 *   <li>保存済みの伝票だけ（台帳の行は伝票の保存で出来る）</li>
 *   <li>作廃した伝票には出さない（取引が成立していない。紙の印刷 `canPrintSlip` と同じ考え方）</li>
 * </ul>
 */
export function canPrintHonninKakunin(
  role: string | null | undefined,
  visualState: TabVisualState | string,
  savedSlipId: number | null | undefined
): boolean {
  if (savedSlipId == null) return false;
  if (visualState === 'void') return false;
  return role === 'ADMIN' || role === 'OPERATOR';
}
