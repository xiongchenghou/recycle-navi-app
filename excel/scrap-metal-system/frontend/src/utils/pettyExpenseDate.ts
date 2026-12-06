/**
 * 小口現金の支出が「日付」で断られたか（後端 PettyExpenseDateGuard・#548）。
 *
 * <p>画面を開いたまま 0 時を跨ぐと、画面が持つ業務日は昨日のまま。後端は今日（JST）以外を
 * 過去 409 `CASH_BACKDATE_NOT_ALLOWED`／未来 422 `CASH_EXPENSE_DATE_FUTURE` で断る。
 * <b>断られた＝何も書かれていない</b>（同じキーの記録が在れば日付の門より前に再生で返る）ので、
 * 業務日を読み直して新しいキーで出し直してよい。</p>
 *
 * <p>axios の型に頼らず形だけを見る（`isCounterIdentityMismatch` と同じ作法）。</p>
 */
const DATE_CODES = new Set(['CASH_BACKDATE_NOT_ALLOWED', 'CASH_EXPENSE_DATE_FUTURE']);

export function isPettyExpenseDateRejected(err: unknown): boolean {
  const response = (err as { response?: { status?: number; data?: { code?: unknown } } } | null | undefined)?.response;
  return (response?.status === 409 || response?.status === 422)
    && typeof response.data?.code === 'string' && DATE_CODES.has(response.data.code);
}
