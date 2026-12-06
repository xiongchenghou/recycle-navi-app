import type { Locale } from '../i18n';

/** Copy confined to the order switcher; transaction names themselves stay Japanese. */
export function orderTabCopy(locale: Locale) {
  if (locale === 'ja-JP') return {
    all: 'すべての伝票', search: '車号・顧客名・伝票番号で探す', empty: '該当する伝票はありません',
    current: '現在の伝票', more: '伝票の操作', sameCustomer: '名前・車号で買取を新規作成',
    orderHint: '表示順は固定です。タブをドラッグして並べ替えできます。',
  };
  if (locale === 'en-US') return {
    all: 'All orders', search: 'Find by vehicle, customer or order number', empty: 'No matching orders',
    current: 'Current order', more: 'Order actions', sameCustomer: 'New purchase with name and plate',
    orderHint: 'Orders keep their position. Drag a tab to reorder.',
  };
  return {
    all: '全部订单', search: '搜索车号、客户或订单号', empty: '没有符合条件的订单',
    current: '当前订单', more: '订单操作', sameCustomer: '用姓名、车号新建收购单',
    orderHint: '订单保持原位置，可拖动页签调整顺序。',
  };
}
