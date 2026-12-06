/**
 * PC が iPad へ送る表示の「会社」。<b>送り手は 2 か所ある</b>（受付を作るとき `sendToCounter` と、明細を送るとき
 * `pushCounterDetails`）ので、作り方はここ 1 か所に置く —— `updateDisplay` は列ごと上書きなので、
 * 片方が電話を落とすと明細を送った瞬間に iPad の会社電話が消える。
 *
 * <p>送るのは<b>会社名と主档の会社電話だけ</b>（客は iPad で直せる）:
 * 根の裁定表 2026-09-25「証件で一意に認めた老客は iPad に主档の電話（法人は会社電話も）を出す」・
 * 09-27「PC が客を挂けていれば証件が無くても主档の電話を出す」。
 * 🔴 <b>会社の住所は送らない</b>（09-29 から出さない裁定）。結果に鍵が無いことをテストで固定している。</p>
 */
export interface CompanyMasterLike {
  name?: string | null;
  phone?: string | null;
}

export function companyDisplay(
  company: CompanyMasterLike | undefined,
  fallbackName: string | undefined,
): { name?: string; phone?: string } {
  const name = company?.name?.trim() || fallbackName || undefined;
  const phone = company?.phone?.trim() || undefined;
  return { ...(name ? { name } : {}), ...(phone ? { phone } : {}) };
}
