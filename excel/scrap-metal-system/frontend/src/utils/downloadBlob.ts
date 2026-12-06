/**
 * 受け取ったバイト列を、そのままファイルとして落とす。
 *
 * <p>⚠️ <b>objectURL はすぐに revoke しない。</b> ブラウザが保存を始める前に
 * 取り消すと、環境によってはファイルが空になる（{@code printPdf.ts} が
 * 同じ理由で afterprint まで待っている）。ここは一拍置いてから片付ける。</p>
 *
 * <p>⚠️ ファイル名は<b>サーバが Content-Disposition で言ってきた名前</b>を優先する。
 * 画面側で組み立てると、後端が業務日（JST）で付けた名前と食い違う。</p>
 */
export function downloadBlob(data: BlobPart, mime: string, fallbackName: string,
                             contentDisposition?: string): void {
  const name = filenameFromDisposition(contentDisposition) ?? fallbackName;
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** `attachment; filename="legal-ledger-2026-09-18.xlsx"` から名前だけ取る */
export function filenameFromDisposition(header: string | undefined | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // 壊れた符号化は諦めて素の filename へ落ちる（例外で落とす場面ではない）
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}
