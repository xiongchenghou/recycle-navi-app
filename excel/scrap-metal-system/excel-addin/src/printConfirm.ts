/**
 * 「印刷は成功しましたか？」（Web の components/PrintResultDialog.tsx と同じ関門）。
 * 統括窗裁定（大王問答卡）: 付ける前に確認 → 「印刷成功」で印刷済（PRINTED）。印刷そのものは今まで通り。
 * 文言は Web の i18n/locales/ja-JP.ts をそのまま（自分で言い換えない）。
 * 印紙の境目（5 万円以上は ¥200 を受け取ってから払う）は Web の cashHandOverFace と照合テストで縛る（cash.web.test.ts）。
 */
import type { PaymentMethod, SlipType } from './model';

export const PRINT_CONFIRM = {
  title: '印刷は成功しましたか？',
  ok: '印刷成功', again: '再印刷', skip: '印刷せずに閉じる',
  stamp: '印紙代 ¥200 を受け取ってから支払ってください',
  foot: 'この確認は紙が出たかどうかのもので、支払済みを意味しません。',
} as const;

/** Web slipNoteRow.STAMP_DUTY_TAXABLE_FROM / slipCashAdjustments の印紙代（照合テストで一致を確かめる） */
const STAMP_FROM = 50000;
const STAMP = 200;

export function handOver(s: { slipType: SlipType; paymentMethod: PaymentMethod; totalAmount: number }) {
  const total = s.totalAmount;
  if (s.slipType === 'SALE') return { label: '今回の販売・税込金額', amount: total, total, stamp: false };
  if (s.paymentMethod !== 'CASH') return { label: '伝票の合計金額', amount: total, total, stamp: false };
  const stamp = total >= STAMP_FROM;
  return { label: stamp ? 'お支払額' : 'お客様へお渡しする現金', amount: stamp ? total - STAMP : total, total, stamp };
}
