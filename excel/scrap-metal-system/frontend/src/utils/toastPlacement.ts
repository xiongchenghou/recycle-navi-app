import type { SidebarPosition } from '../stores/useLayoutStore';
import { PANEL_PX, RAIL_PX } from './navMenu';

/**
 * 全画面の知らせ（sonner）の置き場所（Q-20260927-13・大王「『已记入出纳账』这类提示挡住操作、耽误输入」）。
 *
 * <p>以前は上の中央に固定で、開単頁のタブバーと顧客名の上に被さっていた。1920×945・2048×1017・2560×1305 の
 * 開単頁で実測すると、<b>左下（サイドバーの右）だけが入力欄にも釦にも重ならない</b>:
 * 上中央＝登録番号の欄／右上＝「本日の出納帳」「すべての伝票」と署名到着の札／右下＝「印刷・出納帳へ記入」／
 * 左上＝タブ。左下が被るのは税抜金額の表示だけ（読む数字で、押す物ではない）。</p>
 *
 * <p>サイドバーの位置と広さに合わせてずらす（左に開いたまま＝232px・細い列＝56px・下に横バー＝h-14）。自動で浮いて開いた板は頁を押さないので細い列として数える。</p>
 */
export const TOAST_POSITION = 'bottom-left' as const;
/**
 * 2026-10-07 大王が「記入済 閲覧モード」改版の草稿で承認: 机上（幅 768px 以上・マウス）では右上、<b>開単頁のタブバーの下</b>。
 * 左下は合計金額（底の金額）を覆っていた。署名到着の札（右上）とは縦に重なり得るので、札のほうが上に出る（札は z が上）。
 * 触屏は従来どおり左下（導航の上）。
 */
export const TOAST_POSITION_DESKTOP = 'top-right' as const;
export const TOAST_DESKTOP_QUERY = '(min-width: 768px) and (pointer: fine)';
const TOP_GAP = 8;
const DEFAULT_TOP = 16;
/** 開単頁のタブバーの下端から TOP_GAP だけ下。タブバーが無い頁（設定など）は上端から DEFAULT_TOP */
export function toastTopOffset(tabBarBottom: number | null): number {
  return tabBarBottom == null || !Number.isFinite(tabBarBottom) || tabBarBottom <= 0 ? DEFAULT_TOP : Math.round(tabBarBottom) + TOP_GAP;
}
/** 既定の表示時間（sonner の既定 4 秒より短く）。個別に長くしている知らせ（警告など）はそのまま */
export const TOAST_DURATION_MS = 3000;

const GAP = 16;
const SIDEBAR_COLLAPSED_PX = RAIL_PX;   // 縦サイドバーの細い列（自動・アイコン）
const SIDEBAR_PINNED_PX = PANEL_PX;     // 「いつも開く」の板（2026-10-26 で w-52 → 232px）
const HORIZONTAL_BAR_PX = 56;      // Layout.tsx の横バー h-14

export function toastOffset(position: SidebarPosition, pinned: boolean): { left: number; bottom: number } {
  if (position === 'left') return { left: (pinned ? SIDEBAR_PINNED_PX : SIDEBAR_COLLAPSED_PX) + GAP, bottom: GAP };
  if (position === 'bottom') return { left: GAP, bottom: HORIZONTAL_BAR_PX + GAP };
  return { left: GAP, bottom: GAP };
}
