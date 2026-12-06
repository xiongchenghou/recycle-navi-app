/**
 * 紙を出す段（PDF は取れた後）の失敗。画面の文は呼び出し側が {@code slip.print.fail.window.<kind>} で言う
 * （/evolve 段 1 A5: 前は日本語の Error の文を呼び出し側が「PDF生成に失敗しました」で上書きしていた）。
 * message は従来の日本語のまま —— 他の呼び出し元（取引履歴・価格表など）は今までどおり読める。
 */
export type PrintWindowErrorKind = 'windowBlocked' | 'loadFailed' | 'loadTimeout';
const PRINT_WINDOW_MESSAGES: Record<PrintWindowErrorKind, string> = {
  windowBlocked: '印刷画面を開けませんでした。もう一度お試しください。',
  loadFailed: '印刷用PDFを読み込めませんでした。もう一度お試しください。',
  loadTimeout: '印刷用PDFの読み込みがタイムアウトしました。もう一度お試しください。',
};
export class PrintWindowError extends Error {
  constructor(public readonly kind: PrintWindowErrorKind) {
    super(PRINT_WINDOW_MESSAGES[kind]);
    this.name = 'PrintWindowError';
  }
}
