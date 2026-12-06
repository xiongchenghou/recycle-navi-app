import { parseContentDispositionFilename } from './printPdf';

export type HistoryPdfSource =
  | { kind: 'FROZEN_SNAPSHOT'; version: number }
  | { kind: 'CURRENT_RECORD' }
  | { kind: 'UNKNOWN' };

/** 古いサーバー・不正なヘッダを「前回の印刷内容」と誤表示しない。 */
export function historyPdfSource(headers: Record<string, unknown>): HistoryPdfSource {
  const source = headers['x-pdf-source'];
  const rawVersion = headers['x-pdf-snapshot-version'];
  if (source === 'CURRENT_RECORD' && rawVersion == null) return { kind: 'CURRENT_RECORD' };
  if (source === 'FROZEN_SNAPSHOT' && typeof rawVersion === 'string' && /^[1-9]\d*$/.test(rawVersion)) {
    const version = Number(rawVersion);
    if (Number.isSafeInteger(version)) return { kind: 'FROZEN_SNAPSHOT', version };
  }
  return { kind: 'UNKNOWN' };
}

/** ファイル名はPDFの取得元に従う。欠落・異常時だけ従来の名前を使う。 */
export function historyPdfFilename(headers: Record<string, unknown>, fallback: string): string {
  const disposition = headers['content-disposition'];
  const filename = typeof disposition === 'string' ? parseContentDispositionFilename(disposition) : null;
  return filename && filename.length <= 180 && /\.pdf$/i.test(filename)
    && !/[\\/]/.test(filename)
    && !Array.from(filename).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    ? filename : fallback;
}
