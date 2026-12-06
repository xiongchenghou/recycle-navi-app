import { customerApi } from '../api/customers';
import type { Customer, SlipTabState } from '../types';
import { normalizeInvoiceRegistration } from './invoiceRegistration';
import { isCurrentCustomerSelection } from './slipTabState';

export class SlipCustomerResolutionError extends Error {}

/** 車号の候補順や名前だけで、別の車・別の顧客へ結び付けない。 */
export function matchesSlipCustomerIdentity(tab: SlipTabState, customer: Customer): boolean {
  return customer.name === tab.customerName.trim() && customer.plateNo === tab.plateNo
    && (customer.plateRegion || '') === (tab.pendingPlateRegion || '')
    && (customer.plateClass || '') === (tab.pendingPlateClass || '')
    && (customer.plateKana || '') === (tab.pendingPlateKana || '');
}

/** 無関係の明細編集は許し、登録先・車牌・預かった番号の変更だけを検出する。 */
export function isCurrentCustomerRegistration(current: SlipTabState | undefined, submitted: SlipTabState): boolean {
  return isCurrentCustomerSelection(current, submitted) && !!current
    && current.pendingPlateRegion === submitted.pendingPlateRegion
    && current.pendingPlateClass === submitted.pendingPlateClass
    && current.pendingPlateKana === submitted.pendingPlateKana
    && current.pendingInvoiceRegistration === submitted.pendingInvoiceRegistration;
}

/**
 * 作成応答が競合・不明のときだけ既存行を照合する。登録番号は書き換えない。
 * create の DuplicateKeyException は現行後端で汎用 500 に包まれるため、
 * HTTP 409 だけでは識別できない。明確な入力/権限エラーはそのまま返す。
 */
export async function recoverSlipCustomer(tab: SlipTabState, error: unknown, message: string): Promise<Customer> {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (status != null && status < 500 && status !== 409) throw error;
  try {
    const found = await customerApi.searchByPlateExact(tab.plateNo);
    const matches = found.data.filter(customer => matchesSlipCustomerIdentity(tab, customer));
    if (matches.length !== 1) throw new SlipCustomerResolutionError(message);
    let match = matches[0];
    const pending = normalizeInvoiceRegistration(tab.pendingInvoiceRegistration || '');
    if (pending) {
      // 検索 DTO が番号を省略していても「登録なし」と推測しない。
      const detail = await customerApi.getById(match.id);
      match = detail.data;
      if (!matchesSlipCustomerIdentity(tab, match)
        || normalizeInvoiceRegistration(match.invoiceRegistration || '') !== pending) {
        throw new SlipCustomerResolutionError(message);
      }
    }
    return match;
  } catch {
    // 確定できない相手のまま伝票だけを保存しない。入力は呼び出し元のタブに残る。
    throw new SlipCustomerResolutionError(message);
  }
}
