import type { PageShortcutSpec } from './pageShortcuts';

/**
 * 顧客詳細の「価格のお知らせ」の快捷键の帳面（裁定 234・306〔仮番〕第③便）。既定のキーは持たない。
 * 顧客詳細（弹窗）を開いていて、その上に何も開いていない間だけ効く。その状態で押せない操作は何もしない。
 */
export const CUSTOMER_PRICE_NOTIFY_ACTIONS = ['stop', 'reask', 'cancelReask', 'history'] as const;
export type CustomerPriceNotifyActionId = typeof CUSTOMER_PRICE_NOTIFY_ACTIONS[number];

export const CUSTOMER_PRICE_NOTIFY_SHORTCUTS: PageShortcutSpec<CustomerPriceNotifyActionId> = {
  prefKey: 'customerPriceNotify.shortcuts',
  actions: CUSTOMER_PRICE_NOTIFY_ACTIONS,
  labels: {
    stop: 'customerDetail.priceNotify.shortcut.stop',
    reask: 'customerDetail.priceNotify.shortcut.reask',
    cancelReask: 'customerDetail.priceNotify.shortcut.cancelReask',
    history: 'customerDetail.priceNotify.shortcut.history',
  },
  scopeKey: 'customerDetail.priceNotify.shortcuts.scope',
};
