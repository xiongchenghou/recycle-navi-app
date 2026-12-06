/**
 * ブラウザのタブ名（document.title）を会社設定の社名にする。
 *
 * 2026-11-22 大王裁定（問答カード「改成读公司设置（推荐）」）: 左上の社名を会社設定から読むように
 * 直した（#1810）あとも、タブ名だけ index.html の固定文言「金属スクラップリサイクル管理システム」のまま
 * だった。左上と同じ出どころ（`/auth/branding` の companyName）を見る。
 *
 * 🔴 <b>他人が一時的に差し替えたタブ名は上書きしない。</b> 印刷（`printPdf.ts` /
 * `purchaseMatrixPrint.ts`）は「PDF として保存」の既定ファイル名のために印刷の間だけ差し替えて戻し、
 * 行情ページ（`MetalTrendPage`）も自分の題名を付ける。社名が後から届いたときに無条件で書くと、
 * 印刷のファイル名が社名に化けたり、戻した先が古い文言になったりする。
 * だから「固定文言のまま」か「前回ここで付けた社名のまま」のときだけ書き換える。
 */

/** index.html の `<title>` と同じ文言（`companyDocumentTitle.test.ts` が index.html と突き合わせる）。 */
export const DEFAULT_DOCUMENT_TITLE = '金属スクラップリサイクル管理システム';

/**
 * 次に付けるタブ名。書き換えないときは null。
 * @param current     いまのタブ名
 * @param companyName 会社設定の社名（未着・空なら書き換えない＝固定文言のまま）
 * @param lastApplied 前回この仕組みで付けた社名（無ければ null）
 */
export function nextDocumentTitle(current: string, companyName: string | null | undefined,
                                  lastApplied: string | null): string | null {
  const name = companyName?.trim();
  if (!name || name === current) return null;
  if (current !== DEFAULT_DOCUMENT_TITLE && current !== lastApplied) return null;
  return name;
}

let lastApplied: string | null = null;

/** 社名をタブ名へ反映する（書き換えてよいときだけ）。 */
export function applyCompanyDocumentTitle(companyName: string | null | undefined): void {
  if (typeof document === 'undefined') return;
  const next = nextDocumentTitle(document.title, companyName, lastApplied);
  if (next === null) return;
  document.title = next;
  lastApplied = next;
}

/** テスト用: 前回付けた社名を忘れる。 */
export function resetCompanyDocumentTitleForTest(): void {
  lastApplied = null;
}
