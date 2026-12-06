/**
 * 小口現金出納帳の「現金外」の注記行（裁定 275）。
 *
 * 売りの入金が残より少なく、人が「振込手数料として締める」を選んだ差額＝経費「支払手数料」。
 * 🔴 **小口の財布から現金は 1 円も出ていない**（相手が振込から引いた）ので、帳簿の残高・支出・科目別には入れず、
 * 入金日の位置に灰色の注記として並べるだけ。残高の列は「—」。
 */
export interface PettyTransferFee {
  /** 入金日 YYYY-MM-DD */
  date: string;
  amount: number;
  paymentId: number;
  slipNo?: number | null;
  buyerName?: string | null;
}

/**
 * 注記行を帳簿のどの行の後ろへ置くか。key ＝ 直前に来る帳簿行の index（-1 ＝「前月繰越」の直後）。
 * 同じ日の帳簿行が在れば、その日の最後の行の後ろ（現金の行の並びと残高の読みを崩さない）。
 * 手数料どうしの順は後端の並び（入金日→入金→伝票番号）のまま。
 */
export function placeTransferFees(
  entries: ReadonlyArray<{ date: string }>,
  fees: ReadonlyArray<PettyTransferFee> | null | undefined,
): Map<number, PettyTransferFee[]> {
  const placed = new Map<number, PettyTransferFee[]>();
  for (const fee of fees ?? []) {
    let anchor = -1;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].date <= fee.date) anchor = i;
    }
    const list = placed.get(anchor);
    if (list) list.push(fee);
    else placed.set(anchor, [fee]);
  }
  return placed;
}

/** 摘要に出す買主と伝票番号（無ければ「—」） */
export function transferFeeLabelParams(fee: PettyTransferFee): { buyer: string; slipNo: string } {
  const buyer = fee.buyerName?.trim();
  return { buyer: buyer ? buyer : '—', slipNo: fee.slipNo != null ? String(fee.slipNo) : '—' };
}
