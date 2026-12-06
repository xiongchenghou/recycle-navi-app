/**
 * 開単頁の配置を「元の配置（底部条）」と「新しい配置（右栏）」のどちらにするか（大王 2026-11-18 問答卡 4 問とも推荐）:
 * ① 操作員ごと（アカウントの `/ui-prefs/orderPage.layout`・どの PC でも同じ）
 * ② 既定は<b>新しい配置</b>（大王 2026-11-29 問答卡「宽屏默认新版」で 11-18 の「既定は元の配置」を改めた）——
 *    11-28 朝に柜台の PC へ別の人（一度も選んでいない人）がログインし、翌日まで元の配置で描いていた。
 *    本人が ☰ で「元の配置」を選んだ人だけ元の配置。狭い画面は orderLayoutView が元の配置で描く（画面の幅は今までどおり）
 * ③ 切り替えは ☰ の中＋本人が快捷键を録れる（裁定 234・既定キーなし）
 * ④ 新旧の差は開単の軌跡（LAYOUT の entryLayout）で比べてから既定を変える。
 *
 * 判断はここだけ（並行窓口の作法 6: JSX に書かない）。
 */
import { ENTRY_RAIL_MIN_WIDTH } from './entryRail';

export type OrderLayout = 'classic' | 'rail';

export const DEFAULT_ORDER_LAYOUT: OrderLayout = 'rail';

/** 後端から来た値（壊れている・古い・null を含む）を必ずどちらかへ。本人が選んだ値だけを採り、他は既定 */
export function sanitizeOrderLayout(raw: unknown): OrderLayout {
  if (raw && typeof raw === 'object') {
    const v = (raw as { layout?: unknown }).layout;
    if (v === 'rail' || v === 'classic') return v;
  }
  return DEFAULT_ORDER_LAYOUT;
}

export function toggledOrderLayout(layout: OrderLayout): OrderLayout {
  return layout === 'rail' ? 'classic' : 'rail';
}

/**
 * いま右栏で描くか。新しい配置を選んでいても、画面が狭い（菜单「固定」を含む・utils/entryRail）ときは元の配置で描き、
 * ☰ の切り替えの所で「この画面の幅では元の配置です」と言う（自動で落とすときは画面で言う）。
 */
export function orderLayoutView(layout: OrderLayout, screenFitsRail: boolean): { rail: boolean; narrowFallback: boolean } {
  const wants = layout === 'rail';
  return { rail: wants && screenFitsRail, narrowFallback: wants && !screenFitsRail };
}

/**
 * この端末で配置を切り替えてよいか（大王 2026-11-20 問答卡「手机和窄屏上不让改（推荐）」）。
 * 配置は人ごと（どの PC でも同じ）なので、手機で押すと柜台の配置まで替わる —— 11-19 夜に手機（幅 383）で「元の配置」が押され、
 * 翌朝の柜台が元の配置に戻っていた。新しい配置を<b>そもそも出せない</b>幅（菜单を畳んでも ENTRY_RAIL_MIN_WIDTH 未満）では押せなくする。
 * 菜单を「固定」にして一時的に入らないだけの大画面は押せる（菜单を畳めば出せる・そのときは narrowFallback で「幅不足」と言う）。
 * ☰ の釦と快捷键（layoutToggle）の両方がここを見る。
 */
export function canChangeOrderLayout(viewportWidth: number): boolean {
  return viewportWidth >= ENTRY_RAIL_MIN_WIDTH;
}
