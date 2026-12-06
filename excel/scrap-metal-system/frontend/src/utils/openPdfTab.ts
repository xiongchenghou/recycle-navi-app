import { downloadBlob } from './downloadBlob';

/**
 * PDF を<b>別タブで開いて見せる</b>（取れないときは落とす）。
 *
 * <p>🔴 大王 2026-11-11「点击 PDF 生成 PDF 这个功能，就是现在是失效的」。取引履歴の「PDF」は
 * ファイルを<b>黙って落としていた</b>だけで、画面には何も起きない —— 押した人には「効かない」にしか見えない。
 * 見せるのが目的なので、開く。</p>
 *
 * <p>⚠️ 2 つの罠を避ける形になっている:</p>
 * <ol>
 *   <li><b>`window.open(url, '_blank', 'noopener')` は仕様で必ず null を返す</b>。戻り値で「開けたか」を
 *       判断すると、開けているのに落としもする（法定台帳の取り出しが実際にそうなっていた）。
 *       ここでは features を付けずに開き、開いた後で `opener` を切る。</li>
 *   <li><b>`await` の後の `window.open` は弾窓止めに阻まれる</b>（利用者の操作の外になる）。
 *       だから<b>押した瞬間（同期区間）に空のタブを取っておき</b>、読み終わってからそこへ流す。
 *       {@link openPdfInTab} は最初の `await` より前に {@link reservePdfTab} を呼ぶので、
 *       クリックの処理から直接呼べばよい（呼ぶ前に `await` を挟まないこと）。</li>
 * </ol>
 */
export type PdfOpenResult = 'opened' | 'downloaded';

/** クリックの同期区間で呼ぶ。阻まれたら null */
export function reservePdfTab(loadingText?: string): Window | null {
  let win: Window | null = null;
  try {
    win = window.open('', '_blank');
  } catch {
    win = null;
  }
  if (!win) return null;
  try {
    win.opener = null;
  } catch {
    // 切れなくても開くことは止めない
  }
  if (loadingText) {
    try {
      win.document.title = loadingText;
      win.document.body.style.cssText = 'font:14px -apple-system,system-ui,sans-serif;color:#6e6e73;padding:24px';
      win.document.body.textContent = loadingText;
    } catch {
      // 書けない環境でも中身は後で流れてくる
    }
  }
  return win;
}

/** 取っておいたタブへ流す。タブが無い（阻まれた／利用者が閉じた）なら落とす */
export function deliverPdf(win: Window | null, data: BlobPart, fallbackName: string,
                           contentDisposition?: string): PdfOpenResult {
  if (win && !win.closed) {
    const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    win.location.href = url;
    // すぐ revoke すると開いた側が読めない端末がある
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return 'opened';
  }
  downloadBlob(data, 'application/pdf', fallbackName, contentDisposition);
  return 'downloaded';
}

/**
 * 読み込みから開くまで。失敗したら取っておいたタブを閉じて投げ直す（空のタブを残さない）。
 */
export async function openPdfInTab(
  load: () => Promise<{ data: unknown; headers?: Record<string, unknown> }>,
  fallbackName: string,
  loadingText?: string,
): Promise<PdfOpenResult> {
  const win = reservePdfTab(loadingText);
  try {
    const res = await load();
    const cd = res.headers?.['content-disposition'];
    return deliverPdf(win, res.data as BlobPart, fallbackName, typeof cd === 'string' ? cd : undefined);
  } catch (e) {
    try {
      win?.close();
    } catch {
      // 閉じられなくても投げ直しを優先する
    }
    throw e;
  }
}
