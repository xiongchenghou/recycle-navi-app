/** 記帳取消の理由（大王 2026-10-07: 操作員にも開く代わりに理由を必須にする）。後端 CashManagementService.requireCancelReason と同じ規則。 */
export const LEDGER_CANCEL_REASON_MAX = 200;

export type LedgerCancelReasonCheck =
  | { ok: true; value: string }
  | { ok: false; reason: 'empty' | 'tooLong' };

export function checkLedgerCancelReason(raw: string | null | undefined): LedgerCancelReasonCheck {
  const value = (raw ?? '').trim();
  if (value.length === 0) return { ok: false, reason: 'empty' };
  if (value.length > LEDGER_CANCEL_REASON_MAX) return { ok: false, reason: 'tooLong' };
  return { ok: true, value };
}
