import { customerIsSellTarget } from './slipTypeGuard';
import type { Customer } from '../types';

/**
 * 顧客候補の並べ替え（CustomerSearchDropdown の表示順）。
 *
 * 優先順位:
 *   1. 選択中の顧客（今この伝票に紐付いている相手は常に先頭）
 *   2. 車号が完全一致する顧客
 *   3. 販売モードのときだけ: 売り先（買い手）
 *   4. 直近12か月の来店回数（{@link Customer.visitCount12m}。Phase 0, vehicle-plate-customer-matching）
 *
 * 3 は「フィルタ」ではなく「加重」。販売中でも仕入先を選べる必要がある
 * （一回限りの売り先など）。候補から消すと「登録したはずの相手が出ない」に化ける。
 *
 * 4 は 9/1 リセットで `customers.total_transactions` が全員 0 に戻った後の並び替え材料 ——
 * 後端 `CustomerService.fillHistoryPriors` が既にこのキーで安定ソート済みの配列を返すので、
 * ここで明示的に比較しなくても入力の相対順序は保たれる（stable sort）。それでも書くのは、
 * 「たまたま入力順が保たれている」ではなく「この関数が意図してこの順にした」を保証するため
 * —— 将来この関数の前で配列が結合・再構成されても崩れない。値が無い（名前検索の結果など）
 * 客は 0 として扱い、既存の並びに影響しない。
 *
 * 元の配列は破壊しない（呼び出し側の state をその場で並べ替えない）。
 * 同順位のものは元の順序を保つ（Array.prototype.sort は ES2019 以降 stable）。
 */
export function boostCustomers(
  list: Customer[],
  opts: {
    selectedCustomerId?: number | null;
    priorityPlateNo?: string;
    salesMode?: boolean;
  }
): Customer[] {
  const { selectedCustomerId, priorityPlateNo, salesMode } = opts;

  // 並べ替える理由が何も無ければ元配列をそのまま返す（参照も変えない）。
  // ただし候補が来店先験（visitCount12m）を持っているなら、他の opts が無くても並べ替える
  // —— 車号検索の結果はこれを持つが選択中・車号一致・販売モードのどれも無いことがある。
  const hasHistoryPriors = list.some(
    (c) => typeof c.visitCount12m === 'number' && c.visitCount12m > 0
  );
  if (list.length <= 1 || (!selectedCustomerId && !priorityPlateNo && !salesMode && !hasHistoryPriors)) {
    return list;
  }

  return [...list].sort((a, b) => {
    // 1. 選択中
    if (selectedCustomerId) {
      if (a.id === selectedCustomerId && b.id !== selectedCustomerId) return -1;
      if (b.id === selectedCustomerId && a.id !== selectedCustomerId) return 1;
    }
    // 2. この車号で伝票を切った客（サーバが「この車号を最後に使った順」に並べてある）。その順は崩さない
    //    —— 来店回数（他の車での来店も数える）で並べ直すと、昨日この車で来た客が下に落ちる（大王 2026-10-12・6988）
    const aUsed = a.slipPlateLastUsedAt ? 1 : 0;
    const bUsed = b.slipPlateLastUsedAt ? 1 : 0;
    if (aUsed !== bUsed) return bUsed - aUsed;
    if (aUsed && bUsed) return 0;
    // 3. 車号完全一致
    if (priorityPlateNo) {
      const aMatch = a.plateNo === priorityPlateNo ? 1 : 0;
      const bMatch = b.plateNo === priorityPlateNo ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    // 4. 販売モードでは売り先を上へ
    if (salesMode) {
      const aSales = customerIsSellTarget(a) ? 1 : 0;
      const bSales = customerIsSellTarget(b) ? 1 : 0;
      if (aSales !== bSales) return bSales - aSales;
    }
    // 5. 直近12か月の来店回数（無ければ0。同じ車号の中で本当に常連なのはどちらか）
    const aVisits = a.visitCount12m ?? 0;
    const bVisits = b.visitCount12m ?? 0;
    if (aVisits !== bVisits) return bVisits - aVisits;
    return 0;
  });
}

/**
 * 販売モードなのに候補が仕入先しか無いか。
 * true のとき「取引区分が仕入のままではないか」と注意を促す。
 */
export function isSalesModeWithoutPartner(list: Customer[], salesMode: boolean): boolean {
  if (!salesMode || list.length === 0) return false;
  return !list.some((c) => customerIsSellTarget(c));
}
