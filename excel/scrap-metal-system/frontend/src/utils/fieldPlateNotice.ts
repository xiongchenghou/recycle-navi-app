import type { FieldPlate } from './fieldOrderTabs';

/**
 * 外場が車番を直したときの PC の橙の一行（大王 11-01 ①・総司令 承認）。
 * customerKept＝新しい車番へ替えたが、選んであるお客様はそのまま（車番で客を選び直さない）
 * pcKept＝操作員が車牌に手を入れていたので PC の車番はそのまま（「PC の手入力が先」・裁定 13 の考え方の例外扱いを画面で言う）
 * 車番が同じ（地名・分類・かなだけ）なら出さない。お客様を選んでいないタブへ当てたときも出さない（タブの車番が光るだけ）
 */
export type FieldPlateNoticeKind = 'customerKept' | 'pcKept';

export function fieldPlateNoticeKind(
  outcome: 'applied' | 'same' | 'conflict' | 'skipped',
  previous: FieldPlate,
  next: FieldPlate,
  customerSelected: boolean,
): FieldPlateNoticeKind | null {
  if (previous.number === next.number) return null;
  if (outcome === 'conflict') return 'pcKept';
  if (outcome === 'applied' && customerSelected) return 'customerKept';
  return null;
}
