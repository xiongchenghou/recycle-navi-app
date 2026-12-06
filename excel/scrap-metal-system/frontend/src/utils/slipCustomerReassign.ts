import type { Slip } from '../types';

/**
 * 伝票の「お客様を付け替える」を出すか（大王 2026-10-15 草稿 v2・車号の打ち間違いの事後の出口）。
 *
 * <p>出すのは<b>印刷済み・記入済みの仕入伝票</b>だけ。下書きは伝票入力でそのまま客を直せる。
 * 販売・作廃は後端が止める（売掛・請求の相手が変わる／作廃は復元が先）ので、入口も出さない。
 * 拆単の束・支払いの消込ありは開いた画面で後端の理由をそのまま見せる（理由の正本は後端 1 か所）。</p>
 */
export function canReassignSlipCustomer(slip: Pick<Slip, 'status' | 'slipType'>): boolean {
  if (slip.slipType === 'SALE') return false;
  return slip.status === 'PRINTED' || slip.status === 'LEDGER_CONFIRMED';
}
