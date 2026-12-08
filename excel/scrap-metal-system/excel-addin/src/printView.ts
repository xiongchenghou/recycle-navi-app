/**
 * 「印刷は成功しましたか？」の窓に渡す中身（B1）。窓そのものは Web の PrintResultDialog（picker.html の iframe）。
 * 加载项は見た目を持たない。印紙代・渡す現金の計算も Web の組件の中（cashHandOverFace）でする。
 */
import { computeTotals, type Draft } from './model';
import type { PrintView } from './pickerBridge';
export type { PrintView };

/** 断網で台帳に残した伝票は、この窓からは刷れない（Excel の「印刷」シートから刷る） */
export const KEPT_PRINT_NOTE = 'ネットにつながっていないので、紙は Excel の「印刷」シートから刷ってください。刷れたら「印刷成功」を押してください（ネットが戻ると印刷済で入ります）';

export function printView(d: Draft, st: { kept: boolean; busy: boolean; status: string }): PrintView {
  const t = computeTotals(d);
  const single = !d.saved || d.saved.sheets.length <= 1;
  return {
    slipType: d.slipType,
    slipStatus: d.saved ? 'SAVED' : null,
    slipNo: d.slipNo ?? d.provisionalNo ?? null,
    customerName: d.customerName,
    paymentMethod: d.paymentMethod,
    totalAmount: t.totalAmount,
    saleBreakdown: d.slipType === 'SALE' && single ? { subtotal: t.totalAmount - t.taxAmount, tax: t.taxAmount } : null,
    kept: st.kept,
    busy: st.busy,
    status: st.status || (st.kept ? KEPT_PRINT_NOTE : ''),
  };
}
