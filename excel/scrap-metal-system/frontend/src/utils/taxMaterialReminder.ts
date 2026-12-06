/**
 * 材質未確認の提醒行の出し方（裁定 207）。
 *
 * 裁定 111: 1 度出た行は消さない。全部確認して 0 件になっても、その場で「ありません」に差し替える
 * （行が消えると下の物が動く）。次に頁を開いたときだけ、0 件なら最初から出さない。
 */
export type TaxMaterialReminderState = 'hidden' | 'pending' | 'allDone' | 'failed';

export function taxMaterialReminderState(input: {
  /** 未確認の品名数。読めていないときは null */
  count: number | null;
  loadFailed: boolean;
  /** この頁を開いてから行を 1 度でも出したか */
  shownBefore: boolean;
}): TaxMaterialReminderState {
  if (input.loadFailed) return 'failed';
  if (input.count != null && input.count > 0) return 'pending';
  return input.shownBefore ? 'allDone' : 'hidden';
}
