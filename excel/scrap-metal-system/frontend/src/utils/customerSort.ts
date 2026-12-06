/** 顧客一覧のサーバ分页が対応する列。集計値の計算方法は変更しない。 */
export const CUSTOMER_SORT_KEYS = [
  'plateNo', 'name', 'region', 'invoiceRegistration', 'createdAt',
  'lastTransactionAt', 'totalTransactions', 'totalAmount', 'features',
] as const;

export type CustomerSortKey = typeof CUSTOMER_SORT_KEYS[number];
export type CustomerSortDirection = 'asc' | 'desc';

export function isCustomerSortKey(key: string): key is CustomerSortKey {
  return (CUSTOMER_SORT_KEYS as readonly string[]).includes(key);
}

export function defaultCustomerSortDirection(key: CustomerSortKey): CustomerSortDirection {
  return ['createdAt', 'lastTransactionAt', 'totalTransactions', 'totalAmount'].includes(key)
    ? 'desc' : 'asc';
}
