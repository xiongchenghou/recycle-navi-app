import { customerApi } from '../api/customers';
import type { Customer, CustomerDetail, Slip, SlipCopyData } from '../types';

/**
 * 取引履歴から伝票を開き直すときの顧客の決め方。
 *
 * <p><b>編集（{@code 'edit'}）は当時の控えのまま。</b> 伝票はその日に起きたことの記録なので、
 * 後から顧客が改名・換車しても動かさない（REQ 66-2 / 1-1）。</p>
 *
 * <p><b>コピー（{@code 'copy'}）は今日の主档で作る</b>（大王裁定 2026-09-16 Q5・草図 S9）。
 * コピーは新しい取引で、今日の事実で切る紙。控えのまま作ると、換車した客の今日の伝票に
 * 旧車号が出て、印刷も検索もその番号で残る。変わっていた項目は
 * {@link SlipCopyData.changedFromSnapshot} で返し、画面が 1 度だけ言う。</p>
 */
export type HistorySlipIdentityMode = 'edit' | 'copy';

export async function resolveHistorySlipIdentity(
  slip: Slip,
  cached?: CustomerDetail | null,
  mode: HistorySlipIdentityMode = 'edit',
): Promise<SlipCopyData> {
  const original: SlipCopyData = {
    customerName: slip.customerName, plateNo: slip.plateNo, region: slip.region,
    customerId: slip.customerId ?? undefined,
    plateRegion: slip.plateRegion || '', plateClass: slip.plateClass || '', plateKana: slip.plateKana || '',
  };
  const completePlate = !!(original.plateRegion && original.plateClass && original.plateKana);
  // コピーは主档の現在値が要るので、控えが揃っていても読みに行く
  if (original.customerId && completePlate && mode === 'edit') return original;

  const samePlate = (customer: Customer | CustomerDetail) => customer.plateNo === slip.plateNo
    && (!original.plateRegion || original.plateRegion === (customer.plateRegion || customer.region || ''))
    && (!original.plateClass || original.plateClass === customer.plateClass)
    && (!original.plateKana || original.plateKana === customer.plateKana);

  try {
    let customer: Customer | CustomerDetail | undefined;
    if (original.customerId) {
      customer = cached?.id === original.customerId ? cached : (await customerApi.getById(original.customerId)).data;
      if (customer.id !== original.customerId) return original;
      if (mode === 'copy') return withCurrentMaster(original, customer);
      // A master may now use another vehicle. Never combine its plate with an old snapshot's tail.
      if (!samePlate(customer)) return original;
    } else if (slip.plateNo && slip.customerName.trim()) {
      const response = await customerApi.searchByPlateExact(slip.plateNo);
      const matching = response.data.filter(candidate => candidate.name === slip.customerName.trim() && samePlate(candidate));
      const unique = new Map(matching.map(candidate => [candidate.id, candidate]));
      if (unique.size !== 1) return original;
      customer = [...unique.values()][0];
      // 控えから一意に人が決まった場合、その人の現在値はまさに控えと同じ（名前・車号で絞ったので）
    }
    if (!customer) return original;
    return { ...original, customerId: customer.id,
      plateRegion: original.plateRegion || customer.plateRegion || customer.region || '',
      plateClass: original.plateClass || customer.plateClass || '',
      plateKana: original.plateKana || customer.plateKana || '',
    };
  } catch {
    // A failed read never changes an existing ID or assigns a candidate by position.
    return original;
  }
}

/** コピー用。今日の主档の名前・車号・車牌詳細で作り、控えと違った項目だけを報告する */
function withCurrentMaster(original: SlipCopyData, customer: Customer | CustomerDetail): SlipCopyData {
  const changed: NonNullable<SlipCopyData['changedFromSnapshot']> = {};
  if (customer.name && customer.name !== original.customerName) changed.customerName = original.customerName;
  if (customer.plateNo && customer.plateNo !== original.plateNo) changed.plateNo = original.plateNo;
  const region = customer.plateRegion || customer.region || '';
  return {
    ...original,
    customerName: customer.name || original.customerName,
    plateNo: customer.plateNo || original.plateNo,
    region: region || original.region,
    plateRegion: region || original.plateRegion,
    plateClass: customer.plateClass || '',
    plateKana: customer.plateKana || '',
    ...(Object.keys(changed).length > 0 ? { changedFromSnapshot: changed } : {}),
  };
}
