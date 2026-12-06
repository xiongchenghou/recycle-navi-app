// ========== PDF iframe 印刷ユーティリティ ==========
// SlipForm / 精算後バッチ印刷 / 補打キューで共用。
// 旧実装（SlipForm 内に重複していた 2 箇所）は 3 秒で objectURL を revoke していたため、
// プリンタへのスプールが遅い環境で PDF が失われる競合があった。
// → afterprint が発火したら即クリーンアップ、発火しないブラウザ向けには 60 秒保持する。

import { showActualSizeToast } from './printHint';
import { slipApi } from '../api/slips';
import { productApi } from '../api/products';
import { legalLedgerApi } from '../api/legalLedger';
import { isSaleSlipType } from './slipActionOptions';
import { openPdfInTab } from './openPdfTab';
import { PrintWindowError } from './printWindowError';

/**
 * 伝票PDFのダウンロード・印刷ファイル名。後端 `PdfFilenameUtil` と同じ規則に揃える
 * （大王の裁定 2026-08-21）。以前は `slip-${id}` や `伝票_${slipNo}` など
 * 呼び出し箇所ごとにバラバラで、日付も買い/売りの区別も付かなかった。
 */
export function slipPdfFilename(
  slip: { slipNo?: number | null; id?: number | null; slipType?: 'PURCHASE' | 'SALE' | null; transactionDate?: string | null },
  reprint = false
): string {
  const typeLabel = isSaleSlipType(slip.slipType) ? '売り' : '買い';
  const no = slip.slipNo ?? slip.id ?? '';
  const date = slip.transactionDate ? slip.transactionDate.slice(0, 10).replace(/-/g, '') : '';
  const suffix = reprint ? '_reprint' : '';
  return `${typeLabel}伝票_${no}_${date}${suffix}.pdf`;
}

/** 印刷ダイアログ表示後に呼び出し元へ制御を返すまでの猶予（従来挙動を維持） */
const RESOLVE_DELAY_MS = 3000;
/** afterprint が発火しない場合の iframe / objectURL 保持時間 */
const CLEANUP_DELAY_MS = 60000;
/** PDF の load が発火しない場合も、呼び出し元を待たせ続けない */
const LOAD_TIMEOUT_MS = 30000;
/**
 * 束の PDF を取る要求の待ちの上限（/evolve 段 1 A3・2026-11-12）。axios の既定は無期限で、応答が来ないと
 * 開単の印刷釦も強制印刷も灰色のまま戻らなかった。束（続き伝票）をまとめて作るので軽い GET より長く取る。
 */
export const PRINT_PDF_TIMEOUT_MS = 45_000;

// 紙を出す段の失敗の型は utils/printWindowError（このファイルを部分 mock する試験が多いので、instanceof の相手を外に置く）

/**
 * Content-Disposition ヘッダから filename を取り出す。
 *
 * <p>PDF 自体の /Title メタデータではなく<b>document.title</b>が「PDFとして保存」の
 * 既定ファイル名の元になる — window.print() は非表示 iframe に対して呼んでいても、
 * 印刷ダイアログはタブ単位で開くため、既定ファイル名はタブ（＝トップページ）の
 * document.title からしか作られない（PDF側にTitleを埋め込んだだけでは効かなかった。
 * 大王の実機報告 2026-08-24 で判明）。値そのものは後端 `PdfFilenameUtil` が
 * ダウンロード用に既に組み立てて返しているので、ここで読み取って使い回す。</p>
 */
export function parseContentDispositionFilename(header: string | undefined | null): string | null {
  if (!header) return null;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // 壊れたエンコードなら下のプレーン形式にフォールバック
    }
  }
  const plainMatch = header.match(/filename="?([^";]+)"?/i);
  return plainMatch ? plainMatch[1] : null;
}

/**
 * PDF Blob を非表示 iframe で印刷する。
 * resolve タイミング: afterprint 発火時、または印刷起動から約 3 秒後（従来挙動）。
 * クリーンアップ（revoke + iframe 除去 + document.title 復元）は afterprint 時、または 60 秒後。
 * PDF 読込エラー・読込の 30 秒超過・印刷起動エラーは reject し、即座にクリーンアップする。
 *
 * @param title 印刷ダイアログの「PDFとして保存」既定ファイル名（拡張子なし）。
 *              印刷起動の間だけ document.title を差し替え、終わったら元に戻す。
 */
export function printPdfBlob(blob: Blob, title?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:0;height:0;border:none;';
    iframe.src = url;

    const originalTitle = document.title;
    if (title) document.title = title;

    let settled = false;
    let cleaned = false;
    let resolveTimer: number | undefined;
    let cleanupTimer: number | undefined;
    let printWindow: Window | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.clearTimeout(loadTimer);
      window.clearTimeout(resolveTimer);
      window.clearTimeout(cleanupTimer);
      iframe.onload = null;
      iframe.onerror = null;
      try {
        printWindow?.removeEventListener('afterprint', afterPrint);
      } catch {
        // PDF window へのアクセス自体が拒まれても、iframe と URL は片付ける。
      }
      URL.revokeObjectURL(url);
      if (document.body.contains(iframe)) document.body.removeChild(iframe);
      if (title) document.title = originalTitle;
    };

    const afterPrint = () => {
      cleanup();
      finish();
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    iframe.onload = () => {
      // 読込期限は load まで。OS の印刷画面で長く待っても読込失敗にしない。
      window.clearTimeout(loadTimer);
      iframe.onload = null;
      iframe.onerror = null;
      try {
        printWindow = iframe.contentWindow;
        if (!printWindow) throw new PrintWindowError('windowBlocked');
        // PDF iframe では afterprint が発火しないブラウザもある — 発火すれば即後片付け
        printWindow.addEventListener('afterprint', afterPrint, { once: true });
        printWindow.print();
        if (cleaned) return; // print() 中に afterprint が発火した場合
        resolveTimer = window.setTimeout(finish, RESOLVE_DELAY_MS);
        cleanupTimer = window.setTimeout(afterPrint, CLEANUP_DELAY_MS);
      } catch (error) {
        fail(error);
      }
    };
    iframe.onerror = () => fail(new PrintWindowError('loadFailed'));
    const loadTimer = window.setTimeout(
      () => fail(new PrintWindowError('loadTimeout')),
      LOAD_TIMEOUT_MS,
    );
    try {
      document.body.appendChild(iframe);
    } catch (error) {
      fail(error);
    }
  });
}

/**
 * 伝票 PDF を取得して印刷する。
 * - reprint=false: 初回印刷（サーバー側で印刷スナップショットを保存）
 * - reprint=true : 最新スナップショットから再印刷
 * PDF 取得エラーは呼び出し元へ throw する（toast は呼び出し元で）。
 */
export async function printSlip(slipId: number, opts: { reprint?: boolean } = {}): Promise<void> {
  showActualSizeHintOnce();
  const res = await slipApi.printPdf(slipId, opts.reprint ?? false);
  const blob = new Blob([res.data], { type: 'application/pdf' });
  const filename = parseContentDispositionFilename(res.headers?.['content-disposition']);
  const title = filename ? filename.replace(/\.pdf$/i, '') : undefined;
  await printPdfBlob(blob, title);
}

/**
 * 続き伝票の<b>束ごと</b>印刷する（1/2・2/2… を 1 つの PDF で・印刷画面は 1 回）。束でなければその 1 枚。
 *
 * <p>🔴 1 枚ずつ {@link printSlip} を続けて呼ばない —— Chrome は 1 枚目の印刷画面が開いている間の
 * 2 回目の {@code print()} を黙って捨てる（2026-09-27 本番 JW-100109 で 2/2 が刷られなかった）。</p>
 *
 * @returns 刷った伝票の id（紙の順）。ヘッダが読めなければ {@code [slipId]}
 */
export async function printSlipGroup(slipId: number, opts: { reprint?: boolean } = {}): Promise<number[]> {
  showActualSizeHintOnce();
  const res = await slipApi.printPdfGroup(slipId, opts.reprint ?? false, PRINT_PDF_TIMEOUT_MS);
  const blob = new Blob([res.data], { type: 'application/pdf' });
  const filename = parseContentDispositionFilename(res.headers?.['content-disposition']);
  const title = filename ? filename.replace(/\.pdf$/i, '') : undefined;
  const ids = parseGroupIds(res.headers?.['x-slip-group-ids']);
  await printPdfBlob(blob, title);
  return ids.length > 0 ? ids : [slipId];
}

/** {@code X-Slip-Group-Ids: 12,13} → [12, 13]（読めない要素は捨てる） */
export function parseGroupIds(header: string | undefined | null): number[] {
  if (!header) return [];
  return header.split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0);
}

/**
 * 本日の改価リストを取得して印刷する — 工場の価格看板を書き替えに行く一枚。
 * PDF 取得エラー（0 件の 404 を含む）は呼び出し元へ throw する（toast は呼び出し元で）。
 * ⚠️ showActualSizeHintOnce は呼ばない — あれは 99mm ミシン目の伝票専用の案内で、
 * この紙に倍率の精度は要らない（一度きりの案内枠をここで消費しない）。
 */
export async function printPriceChangeReport(): Promise<void> {
  const res = await productApi.getPriceChangeReportPdf();
  const blob = new Blob([res.data], { type: 'application/pdf' });
  const filename = parseContentDispositionFilename(res.headers?.['content-disposition']);
  const title = filename ? filename.replace(/\.pdf$/i, '') : '価格変更';
  await printPdfBlob(blob, title);
}

/**
 * 法定台帳を刷る。⚠️ <b>後端は同じ便で刷った物を凍結して保管する</b>（裁定 18）ので、
 * この関数は「試しに押す」用ではない。呼ぶ前に母数を見せること。
 *
 * <p>{@code showActualSizeHintOnce} は呼ばない —— あれは 99mm ミシン目の伝票専用の案内。
 * 台帳は A4 横 1 枚物で、倍率の精度は要らない。</p>
 *
 * @returns 刷った件数（後端の X-Ledger-Rows。読めなければ null）
 */
/**
 * 保管した 1 枚を取り出して開く（便4・裁定 18）。
 *
 * <p>刷るのと同じ見せ方にする —— 操作員から見れば「台帳の紙を見る」で同じ行為。
 * ⚠️ こちらは<b>保管を増やさない</b>（後端が archive し直さない）。</p>
 */
/**
 * 取り出した結果。<b>「開けた」と「落とした」を区別する</b> —— 画面の言い方が違う
 * （別タブで開いたなら何も言わない／落としたなら「保存しました」と言わないと客待ちの
 * 操作員が「押したのに何も起きない」と受け取る）。
 */
export type ArchiveOpenResult = 'opened' | 'downloaded';

export async function openArchivedLegalLedger(id: number): Promise<ArchiveOpenResult> {
  /* 🔴 <b>印刷ダイアログへ流さない</b>（大王の実機報告 2026-09-18:「生成的怎么是横着的」）。
     保管してある実体は<b>そのままで A4 横</b>（MediaBox 842×595・`/Rotate` 無し）。印刷経由で保存すると
     macOS が<b>縦ページ ＋ /Rotate 90</b> に包み直し、`/Rotate` を見ない閲覧器では横倒しになる。
     裁定 18「刷った瞬間の紙をそのまま保管する」以上、取り出し口は<b>実体をそのまま開いて見せる</b>。
     弾窓止めに阻まれた日は<b>そのまま落とす</b>（「開けませんでした」で終わらせると控えを求められた人が詰む）。

     🔴 2026-11-11: 以前は `window.open(url,'_blank','noopener')` の戻り値で「開けたか」を見ていたが、
     noopener 付きは<b>仕様で必ず null</b> —— 開いたうえに必ず落としもしていた。しかも await の後に開くので
     弾窓止めにも阻まれやすい。開き方は utils/openPdfTab.ts 1 か所へ寄せた（押した瞬間にタブを取っておく）。 */
  return openPdfInTab(() => legalLedgerApi.archivedPdf(id), `legal-ledger-archive-${id}.pdf`);
}

export async function printLegalLedger(params: Record<string, string>): Promise<number | null> {
  const res = await legalLedgerApi.printPdf(params);
  const blob = new Blob([res.data as BlobPart], { type: 'application/pdf' });
  const filename = parseContentDispositionFilename(res.headers?.['content-disposition']);
  const title = filename ? filename.replace(/\.pdf$/i, '') : undefined;
  await printPdfBlob(blob, title);
  const rows = Number(res.headers?.['x-ledger-rows']);
  return Number.isFinite(rows) ? rows : null;
}

/**
 * 「実際のサイズ」で印刷するよう、最初の1回だけ案内する。
 *
 * <p>Chrome の印刷ダイアログは既定が「印刷可能な領域に合わせる」で、A4 満幅の
 * この PDF は約95%に縮小される — 3連の 99mm 分割線が用紙のミシン目とズレる原因。
 * Excel 時代にズレなかったのは常に 100% だったから。ダイアログの既定は
 * コードから変えられないので、案内だけを一度出す（毎回出すと騒音になる）。</p>
 */
function showActualSizeHintOnce(): void {
  const KEY = 'print-actual-size-hint-v1';
  try {
    if (window.localStorage.getItem(KEY)) return;
    window.localStorage.setItem(KEY, '1');
  } catch {
    return; // 記憶できない環境では出さない（毎回出るくらいなら出さない方がまし）
  }
  showActualSizeToast();
}
