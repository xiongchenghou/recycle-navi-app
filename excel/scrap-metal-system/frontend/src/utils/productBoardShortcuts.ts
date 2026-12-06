import type { PageShortcutSpec } from './pageShortcuts';

/**
 * 商品管理（分類盤面）の快捷键の帳面（裁定 234・既定のキーは持たない）。
 * どれも「いま右欄で開いている商品」に効く。開いていなければ何もせず一行で言う（黙って別の商品に効かせない）。
 * 削除は確認の浮き層を開くだけで、消すのは本人がもう一度押してから（裁定 113 の毎回確認は変えない）。
 * 「調価履歴を開く」は値段の欄にいればその商品、いなければ右欄の商品。「次の値段の欄へ」は商品を選ばなくても効く。
 */
export const PRODUCT_BOARD_ACTIONS = ['toggleActive', 'merge', 'delete', 'openHistory', 'nextPrice'] as const;
export type ProductBoardActionId = typeof PRODUCT_BOARD_ACTIONS[number];

export const PRODUCT_BOARD_SHORTCUTS: PageShortcutSpec<ProductBoardActionId> = {
  prefKey: 'productBoard.shortcuts',
  actions: PRODUCT_BOARD_ACTIONS,
  labels: {
    toggleActive: 'productBoard.shortcuts.toggleActive',
    merge: 'productBoard.merge',
    delete: 'productBoard.del',
    // D 稿 DdU9utkG「和以前定过的事」: 盤面で直接打つ操作も帳面へ（既定キーは無し）
    openHistory: 'productBoard.shortcuts.openHistory',
    nextPrice: 'productBoard.shortcuts.nextPrice',
  },
  scopeKey: 'productBoard.shortcuts.scope',
};
