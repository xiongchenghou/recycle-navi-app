export type ArchivedMonthState = 'not-archived' | 'archived-no-report' | 'archived-with-report';

/**
 * 税理士報告の月が履歴退避で凍結されているか。判断はここ 1 か所（JSX に直書きしない）。
 * 凍結月は public に元データが無いので、件数のタイルは出さず、生成釦も出さない。
 */
export function archivedMonthState(
  status: { version: number; archivedMonth?: boolean } | null | undefined,
): ArchivedMonthState {
  if (!status || !status.archivedMonth) return 'not-archived';
  return status.version > 0 ? 'archived-with-report' : 'archived-no-report';
}
