import type { SaleDocumentList, SaleDocumentMeta } from '../api/salesRecords';
import { historyPdfFilename } from './historyPdfSource';

/**
 * 売鉄記録の「売上明細書」（第 3 便 A）の判断。JSX は並べるだけ（並行窓口の作法 ⑦）。
 *
 * 版は<b>確定した数字で初めて作った時</b>に 1 つ付く。同じ数字のまま作り直しても増えず、直してもう一度確定して作ると次の版になる。
 * 確定前に作った紙は角に「未確定」と出て、版も記録も残らない。明細書は請求書ではなく、作っても伝票は錠されない（裁定 261）。
 */

/** いま「作る」を押すと何が出るか */
export type DocumentOutlook =
  /** 読めていない（旧い後端・読み込み失敗）。「未確定」とも「第 n 版」とも言わない */
  | { kind: 'unknown' }
  /** 確定前。紙の角に「未確定」・版は付かない */
  | { kind: 'draft' }
  /** 確定済みで、いまの数字と同じ版が既に在る（作っても版は増えない） */
  | { kind: 'current'; version: number }
  /** 確定済みで、いまの数字の版はまだ無い（作るとこの版が付く。2 以上は訂正） */
  | { kind: 'next'; version: number };

export function documentOutlook(list: SaleDocumentList | null | undefined): DocumentOutlook {
  if (!list || !Array.isArray(list.documents) || typeof list.confirmed !== 'boolean') return { kind: 'unknown' };
  if (!list.confirmed) return { kind: 'draft' };
  const current = list.currentId == null ? null : list.documents.find(d => d.id === list.currentId) ?? null;
  if (current) return { kind: 'current', version: current.version };
  const top = list.documents.reduce((m, d) => Math.max(m, Number(d.version) || 0), 0);
  return { kind: 'next', version: top + 1 };
}

/** 新しい版を上に */
export function orderDocuments(docs: SaleDocumentMeta[]): SaleDocumentMeta[] {
  return [...docs].sort((a, b) => b.version - a.version || b.id - a.id);
}

/** 「2026/11/12 14:05」（JST の壁時計をそのまま切る・時区の換算をしない） */
export function documentWhen(at: string | null | undefined): string {
  if (!at) return '—';
  return `${at.slice(0, 10).replace(/-/g, '/')} ${at.slice(11, 16)}`;
}

/** 応答の見出しから「第 n 版」の n。未確定の紙・読めない値は null（勝手に 1 と言わない） */
export function printedVersion(headers: Record<string, unknown> | null | undefined): number | null {
  const raw = headers?.['x-pdf-snapshot-version'];
  if (typeof raw !== 'string' || !/^[1-9]\d{0,5}$/.test(raw)) return null;
  return Number(raw);
}

/** 保存するときの名前。後端が付けた名前を使い、無い・おかしいときだけ画面で組む */
export function documentFileName(headers: Record<string, unknown> | null | undefined, date: string): string {
  return historyPdfFilename(headers ?? {}, `sale-statement-${date.replace(/[^0-9]/g, '')}.pdf`);
}
