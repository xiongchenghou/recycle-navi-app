/**
 * 物理削除してよいか（大王 2026-11-05 問答卡）: 作廃済みで、印刷していない伝票だけ。
 * 正本は後端の検査（SlipDeletionRule）。監査だけが印刷を語る古い伝票は、ここを通っても後端が理由つきで止める。
 */
interface DeletableFace {
  slipNo?: number | null;
  status?: string | null;
  everPrinted?: boolean | null;
}

export function canPermanentDelete(slip: DeletableFace): boolean {
  return slip.status === 'VOID' && slip.everPrinted !== true;
}

/** 一括削除で選択から外してほしい伝票の番号（昇順）。1 枚でも在れば削除の釦を押せない */
export function printedSlipNosAmong(slips: readonly DeletableFace[]): number[] {
  return slips
    .filter((s) => s.everPrinted === true && s.slipNo != null)
    .map((s) => s.slipNo as number)
    .sort((a, b) => a - b);
}
