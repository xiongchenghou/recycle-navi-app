/**
 * 取引履歴から任意の買い伝票を出納帳へ記帳できるか（設計 §3 裁定3）。
 *
 * <p>後端 {@code confirmSlipToLedgerDetailed} の3つの門（VOID不可・SALE不可・
 * 記帳済み不可）を前端でも事前に見せる — 押せるのに必ず失敗するボタンは出さない。
 * 判定は「PRINTED かつ PURCHASE」のみを許可する形（後端の3つの否定条件と同値）。</p>
 */
export function canConfirmToLedger(slip: {
  status: string;
  slipType?: 'PURCHASE' | 'SALE';
}): boolean {
  if (slip.status !== 'PRINTED') return false;
  return slip.slipType !== 'SALE';
}
