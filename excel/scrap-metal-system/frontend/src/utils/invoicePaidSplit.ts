/**
 * 請求書の内訳（出荷 1 件）の「入金」と「手数料」を分ける（裁定 275）。
 *
 * 後端の paidAmount は<b>締まった額</b>＝通帳に入った額＋振込手数料として締めた額（FEE）。そのまま「入金」と書くと
 * 通帳より多く見える（A2 の指摘）。feeAmount を引いた額を「入金」、feeAmount を「手数料」として 2 行で出す。
 * 締まったかどうか（状態）の判断はここではしない —— 後端の paidAmount のまま。
 */
export interface InvoicePaidSplit {
  /** 通帳に入った額。0 なら出さない */
  deposit: number;
  /** 振込手数料として締めた額。0 なら出さない */
  fee: number;
}

export function splitInvoicePaid(paidAmount: number | null | undefined, feeAmount: number | null | undefined): InvoicePaidSplit {
  const paid = Number(paidAmount ?? 0) || 0;
  const fee = Math.max(0, Math.min(Number(feeAmount ?? 0) || 0, paid));
  return { deposit: paid - fee, fee };
}
