/**
 * 刷る前に一言確かめるか（大王の裁定 2026-09-18）。
 *
 * <p>🔴 <b>門は「何枚出るか」に掛ける。</b>条件欄が埋まっているかどうかでは掛けない ——
 * 日付範囲を書いていても 3 年分なら大量に出るし、条件が空でも全体で 3 件なら何も危なくない。
 * 危ないのは<b>紙の量</b>。</p>
 *
 * <p>なぜ確かめる価値があるか: 刷った物は<b>そのまま保管され、後から消せない</b>
 * （`ledger_print_archives`・裁定 18）。誤って押した大量の紙も残り続ける。</p>
 *
 * <p>⚠️ <b>枚数は言わない。</b>1 枚に何件載るかは品目欄の長さで変わり、
 * 後端の `/count` は件数しか返さない —— <b>知らない数を紙の隣に出さない</b>
 * （この画面を作った便の判断をそのまま引き継ぐ）。</p>
 */
export const LEDGER_CONFIRM_ABOVE = 500;

export function ledgerNeedsConfirm(matched: number | null | undefined): boolean {
  return typeof matched === 'number' && matched > LEDGER_CONFIRM_ABOVE;
}
