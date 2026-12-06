/**
 * 緑の「初回」を出すかの<b>唯一の判定</b>（2026-10-20 総司令）。
 *
 * <p>後端 {@code SlipMapper.findCustomerSequences} の first_visit をそのまま見る —— 通算 1 回目（customerSeq === 1）でも、
 * その日より前から主档がある客・Excel 時代の退避履歴がある客は初回ではない（NewCustomerSql。取引履歴の「初回」絞り込み・
 * Slack の札・日報の新規客数と同じ）。前端で seq から推し量らない: 届かなければ出さない。</p>
 */
export function isCustomerFirstVisit(row: { customerFirstVisit?: boolean | null }): boolean {
  return row.customerFirstVisit === true;
}
