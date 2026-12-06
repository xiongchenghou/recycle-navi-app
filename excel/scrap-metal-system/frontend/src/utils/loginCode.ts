/**
 * ログインID の形（大王 2026-11-16 問答卡「全按推荐」・登録頁改版⑧）。
 *
 * <p>照合形は後端 {@code util/LoginCodeNormalizer.normalize} と同じ（NFKC → 前後の空白を落とす → 小文字）。
 * <b>片方だけ直すと、画面では入るのに後端で別人扱い（またはその逆）になる。</b></p>
 */
export function normalizeLoginCode(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase();
}

/**
 * 入力欄に出す形。IME が日本語のまま打った全角英数（ｔａｎａｋａ）をその場で半角へ寄せる。
 * 大文字小文字と空白は打ったままにする（打った字が勝手に化けて見えないように。照合は後端が寄せる）。
 */
export function toHalfWidthLoginInput(raw: string): string {
  return raw.normalize('NFKC');
}
