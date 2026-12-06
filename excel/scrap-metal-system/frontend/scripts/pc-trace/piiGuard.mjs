// 開単軌跡の「客の資料」関所（純関数）。日報（renderReport.mjs）と問題台帳（ledger.mjs）が共用する唯一の出どころ。
// 🔴 ここを書き写さないこと。片方だけ直すと、報告では止まる電話番号が台帳（git に残る）へ素通りする。
// 文字は NFKC で半角へ寄せてから照合する（全角の数字・ハイフン・@ も同じ門で拦す）。

export const PII_MAX_STR = 200;
const PHONE_RE = /\d{2,4}-\d{2,4}-\d{3,4}/;
const LONGNUM_RE = /\d{10,}/;
const MAIL_RE = /@[\w-]+\./;

/**
 * 自由文の 1 欄を検査する。違反なら fail(理由) を呼ぶ（既定は Error を投げる）。
 * 理由には欄の名前（path）だけを入れ、値そのものは入れない（例外文から資料が漏れないように）。
 */
export function checkString(raw, path, fail = (msg) => { throw new Error(msg); }) {
  const v = String(raw);
  if (v.length > PII_MAX_STR) fail(`${path} が ${PII_MAX_STR} 字を超える`);
  const s = v.normalize('NFKC');
  if (PHONE_RE.test(s)) fail(`${path} に電話番号様式`);
  if (LONGNUM_RE.test(s)) fail(`${path} に 10 桁以上の連続数字`);
  if (MAIL_RE.test(s)) fail(`${path} にメール様式`);
}
