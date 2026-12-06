/**
 * 証件の読み取り氏名を、伝票の氏名欄へ「文字として」入れる（Q-20261008-01・A 審 #632）。
 *
 * 🔴 `handleCustomerNameChange` は通さない。あれは入力欄の編集用で、受付が現在でない・客や車号が受付と
 * 食い違う・受付が終わっているときは customerId を外し、本次の車牌詳細を消し、名前検索まで弾く。
 * ここで書くのは customerName の 1 列だけ（客・車両・検索は触らない）。
 */
export function applyIdNameToSlip(
  updateFields: (tabId: string, fields: { customerName: string }) => void,
  tabId: string,
  name: string,
): boolean {
  const value = name.trim();
  if (!value) return false;
  updateFields(tabId, { customerName: value });
  return true;
}
