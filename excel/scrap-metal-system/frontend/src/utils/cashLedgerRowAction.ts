/**
 * 出納帳の行内操作バー（外す/伝票ごと作廃）の判断。
 *
 * <p>「外す」は {@code DELETE /cash/ledger/{id}} が既に ADMIN 限定
 * （{@code CashManagementController} 実測）。この純関数はその制約を前端でも
 * 事前に見せるためのもの — 押せるのに必ず403になるボタンは出さない。</p>
 *
 * <p>「外す」に確認ダイアログを出さない理由（{@code describeMisfiledRepair} との違い）:
 * この操作は完全に可逆（撤销条から {@code confirmedAt} 付きで再記帳できる）。
 * 区分訂正（売り扱いへの変更）のような「取り消せない」操作ではない。</p>
 */

/** 「伝票ごと作廃」は従来どおり ADMIN だけ（作廃は伝票の操作で、今回の放宽の対象外） */
export function canActOnLedgerRow(role: string | null | undefined): boolean {
  return role === 'ADMIN';
}

/**
 * 「外す」（記入の取消）は操作員にも開いた（大王 2026-10-07。代わりに理由を必須にして監査へ残す）。
 * DELETE /cash/ledger/{id} は @RequireRole({ADMIN, OPERATOR}) —— 三層（API／画面／この判断）を揃える。
 */
export function canRemoveLedgerRow(role: string | null | undefined): boolean {
  return role === 'ADMIN' || role === 'OPERATOR';
}
