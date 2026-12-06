/**
 * 仕入記録の印刷。
 *
 * <p><b>後端の iText7 ではなくブラウザ印刷を使う。</b> 伝票は A4 三分割ミシン目用紙へ
 * ミリ単位で合わせる必要があるので後端で描くが、この表は品目が 50 列を超えることがあり、
 * <b>改ページと縮尺はブラウザに任せたほうが結果が良い</b>（横に長い表を iText7 で
 * 割り付けると、列幅の計算をこちら側で持つことになる）。後端の変更も要らない。</p>
 *
 * <p>⚠️ <b>印刷ダイアログの既定ファイル名は {@code document.title} から来る。</b>
 * PDF の内部メタデータを触っても効かない（実測済み）。印刷の間だけ差し替えて必ず戻す。</p>
 */

/** 印刷ダイアログに出したい名前。日付を入れて「どの期間の表か」がファイル名で分かるようにする */
export function purchaseMatrixPrintTitle(dateFrom: string, dateTo: string): string {
  return `仕入記録_${dateFrom}_${dateTo}`;
}

/**
 * `document.title` を差し替えて印刷し、必ず元へ戻す。
 *
 * @param printFn 差し替え可能にしてあるのはテストのため（実ブラウザの印刷は jsdom で走らない）
 */
export function printWithTitle(
  title: string,
  doc: { title: string } = document,
  printFn: () => void = () => window.print()
): void {
  const original = doc.title;
  doc.title = title;
  try {
    printFn();
  } finally {
    // 例外が出ても戻す —— 戻し忘れるとタブの名前が変わったままになる
    doc.title = original;
  }
}
