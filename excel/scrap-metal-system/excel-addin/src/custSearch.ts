/**
 * 車号・姓名の「打ちながら探す」（Web の useCustomerSearch / handlePlateNoChange と同じ口径・大王 11-19「照草稿全改」）。
 * 車号は待たない（完全一致は本番 0.1ms・最大 4 回）。名前は日本語入力の途中で候補が跳ねないよう 150ms だけ束ねる。
 */
export const PLATE_DEBOUNCE_MS = 0;
export const NAME_DEBOUNCE_MS = 150;

/** 打たれた車号: 全角→半角・数字だけ・4 桁まで */
export function plateTyped(s: string): string {
  return s.normalize('NFKC').replace(/\D/g, '').slice(0, 4);
}

/** 名前で候補を探すか: 組字中は待つ・客を選んだ後は探さない・空は探さない */
export function nameSearchWanted(value: string, composing: boolean, customerId: number | null | undefined): boolean {
  return !composing && customerId == null && value.trim().length > 0;
}
