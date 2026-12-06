import type { CreateSlipItemRequest, SlipFormItem, SlipTabState } from '../types';
import { scaleSourceForSave } from './scaleSource';
import { isManualAmountItem } from './slipItemManual';
import { taxMaterialRequest } from './taxMaterial';

/**
 * 画面の明細 1 行 → 保存の明細（CreateSlipItemRequest）。<b>保存する経路はみなこれを使う</b>
 * （開単の保存 SlipForm.toRequestItem・「保存して閉じる」NewSlip.handleSaveAndClose）。
 * 手で組むと片方だけ項目が落ちる —— 実際に「保存して閉じる」だけ大秤の出所（第 3 条〔仮番〕）が落ち、
 * 後端が明細を作り直すので保存済みの出所まで消えた（#1515 Codex 指摘）。itemId を送るかは呼ぶ側が決める
 */
export function toSlipItemRequest(
  it: SlipFormItem,
  tab: Pick<SlipTabState, 'slipType' | 'legacySaleInternalTax'>,
  itemId?: number,
): CreateSlipItemRequest {
  return {
    ...(itemId ? { itemId } : {}),
    productId: it.productId,
    productName: it.productName,
    grossWeight: parseFloat(it.grossWeight) || 0,
    emptyWeight: parseFloat(it.emptyWeight) || 0,
    // 空欄は 0% として明示的に送る。かつて undefined（未指定）を送っており、
    // 後端が品目マスタの既定値(例5%)を当てて、画面 ¥80,400 / 保存 ¥76,380 になっていた。
    dustRate: parseFloat(it.dustRate) || 0,
    weightDeduction: parseFloat(it.weightDeduction) || 0,
    unitPrice: parseFloat(it.unitPrice) || 0,
    priceTaxMode: tab.slipType === 'SALE' && !tab.legacySaleInternalTax ? (it.priceTaxMode ?? 'EXCL') : 'EXCL',
    ...taxMaterialRequest(it),
    // 金額は通常行では送らない（後端が floor(正味×単価) で必ず作り直す）。
    // 調整行だけは金額そのものが本体なので送る — 後端は「重量群・単価が
    // すべて 0」の行に限りこの値を採用し、それ以外で amount が来たら例外で拒む。
    ...(isManualAmountItem(it) ? { amount: parseInt(it.amount, 10) } : {}),
    // 格の大秤の出所（第 3 条〔仮番〕）。判断は utils/scaleSource
    ...scaleSourceForSave(it),
  };
}
