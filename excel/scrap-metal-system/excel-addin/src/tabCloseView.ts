import { computeLine, computeTotals, isBlankLine, type Draft } from './model';
import type { TabCloseTab } from './pickerBridge';
export type { TabCloseTab };

/** 数字 → Web の行の入力欄の形（0 は空欄） */
const s = (n: number) => (n ? String(n) : '');

/**
 * 標签の × で聞く箱（Web の TabCloseDialog）に渡す 1 枚。Web の SlipTabState のうち、箱が読む所だけ。
 * 札（伝票にできる／未入力：車号…）は Web の canSaveTab がそのまま決める（加载项で判定を写さない）。
 * savedSlipId を必ず持たせる: 加载项にはサーバー下書きの道が無いので、箱に「下書き可」と言わせない。
 */
export function tabCloseView(d: Draft): TabCloseTab {
  return {
    id: d.clientId,
    plateNo: d.plateNo.trim(),
    customerName: d.customerName.trim(),
    remarks: d.remarks ?? '',
    items: d.lines.filter((l) => !isBlankLine(l)).map((l) => ({
      productName: l.productName.trim(),
      grossWeight: s(l.gross),
      emptyWeight: s(l.tare),
      dustRate: s(l.dustRate),
      weightDeduction: s(l.weightDeduction),
      unitPrice: s(l.unitPrice),
      amount: s(computeLine(l, d.slipType).amount),
      clientItemKey: '',
    })),
    savedSlipId: 'excel-no-server-draft',
    slipStatus: d.edit ? 'SAVED' : null,
    isDirty: true,
    totalAmount: computeTotals(d).totalAmount,
  };
}
