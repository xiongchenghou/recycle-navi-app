import type { PriceHistory } from '../types';
import type { TemplateEventWire } from '../api/productSelectorTemplates';

/**
 * 商品選択の「変更履歴」（裁定 201〔仮番〕第 2 期 ⑥ change-log・大王 2026-11-06 批・D 草稿）。
 *
 * 2 つの記録を時刻順に 1 本へ並べる:
 * <ul>
 *   <li>テンプレート: 後端 `product_selector_template_events`（保存・改名・錠・ゴミ箱・戻す…）</li>
 *   <li>品目マスタ: 後端 `price_history` のうち 分類変更・選択肢から外す／戻す・値段の変更（改名などは出さない）</li>
 * </ul>
 * 「記録から元に戻す」は 分類変更 と 外す の 2 種だけ（草稿どおり）。古い行・その後に動いた品目には出さない
 * —— 押した結果が利用者の思う所と違う場所へ飛ぶのがいちばん悪いので、迷う行は釦を出さない側へ倒す。
 */

export type ChangeLogFilter = 'all' | 'tpl' | 'prod';

export type ChangeLogRow =
  | {
      key: string;
      source: 'tpl';
      at: string;
      kind: string;
      templateName: string;
      versionNo?: number;
      detail?: string;
      /** 保存した人が選んだ名前 → 無ければアカウント */
      who?: string;
      browser?: string;
    }
  | {
      key: string;
      source: 'prod';
      at: string;
      id: number;
      productId: number;
      productName: string;
      changeType: string;
      reason?: string;
      oldPrice?: number;
      newPrice?: number;
      who?: string;
    };

/** 品目マスタのうち、この記録に出す種類（改名・関連付けは出さない＝草稿の「改分類・改価・外す」） */
const PRICE_TYPES = new Set(['MANUAL', 'BATCH', 'IMPORT']);
export function isShownProductChange(h: Pick<PriceHistory, 'changeType' | 'oldPrice' | 'newPrice'>): boolean {
  const type = h.changeType as string;
  if (type === 'CATEGORY' || type === 'DEACTIVATE' || type === 'ACTIVATE' || type === 'SALE_PRICE') return true;
  return PRICE_TYPES.has(type) && Number.isFinite(h.oldPrice) && Number.isFinite(h.newPrice) && h.oldPrice !== h.newPrice;
}

const UNCATEGORIZED = '未分類';
/**
 * 後端 `ProductService.writeCategoryHistory` が書く「分類変更: A → B」（日本語固定・空の分類は「未分類」）を読む。
 * 読めなければ null（釦を出さない）。空の分類は '' で返す。
 */
export function parseCategoryReason(reason: string | null | undefined): { from: string; to: string } | null {
  if (typeof reason !== 'string') return null;
  const m = /^分類変更: ([\s\S]+?) → ([\s\S]+)$/.exec(reason);
  if (!m || m[2].includes(' → ')) return null; // 分類名に矢印が入っていて区切りが割れるときは読まない
  const side = (s: string) => (s === UNCATEGORIZED ? '' : s);
  return { from: side(m[1]), to: side(m[2]) };
}

/** 時刻の新しい順（同時刻は後から来た物を上＝id の大きい方） */
function newerFirst(a: ChangeLogRow, b: ChangeLogRow): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

export function mergeChangeLog(events: TemplateEventWire[], changes: PriceHistory[]): ChangeLogRow[] {
  const rows: ChangeLogRow[] = [];
  for (const e of events) {
    if (typeof e.id !== 'number' || typeof e.at !== 'string' || typeof e.kind !== 'string') continue;
    rows.push({
      key: `t${String(e.id).padStart(12, '0')}`,
      source: 'tpl',
      at: normalizeAt(e.at),
      kind: e.kind,
      templateName: e.templateName ?? '',
      versionNo: e.versionNo,
      detail: e.detail || undefined,
      who: e.signedName || e.actor || undefined,
      browser: e.savedBrowser || undefined,
    });
  }
  for (const h of changes) {
    if (typeof h.id !== 'number' || typeof h.createdAt !== 'string' || !isShownProductChange(h)) continue;
    rows.push({
      key: `p${String(h.id).padStart(12, '0')}`,
      source: 'prod',
      at: normalizeAt(h.createdAt),
      id: h.id,
      productId: h.productId,
      productName: h.productName ?? '',
      changeType: h.changeType,
      reason: h.changeReason || undefined,
      oldPrice: h.oldPrice,
      newPrice: h.newPrice,
      who: h.operatorName || undefined,
    });
  }
  return rows.sort(newerFirst);
}

/** 「2026-11-05T17:12:03.123」「2026-11-05 17:12:03+09:00」などを文字の大小で比べられる形へ（秒まで） */
function normalizeAt(s: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?/.exec(s);
  return m ? `${m[1]}T${m[2]}${m[3] ?? ':00'}` : s;
}

export function filterChangeLog(rows: ChangeLogRow[], f: ChangeLogFilter): ChangeLogRow[] {
  return f === 'all' ? rows : rows.filter((r) => r.source === f);
}

export type ChangeLogUndo = { kind: 'recat'; productId: number; to: string } | { kind: 'remove'; productId: number };

export interface ChangeLogUndoContext {
  /** いま選択肢に出ている品目の分類（出ていない＝外されている品目は undefined） */
  categoryOf: (productId: number) => string | undefined;
  /** 主档に在る分類の名前（null＝まだ取れていない） */
  knownCategories: ReadonlySet<string> | null;
}

/**
 * その行に「元に戻す」を出すか。出すなら何をするか。
 * - 分類変更: その品目の分類変更のうち一番新しい行で、品目がいまその「移した先」に在り、元の分類が主档に在るとき → 元の分類へ
 * - 外す: その品目の 外す／戻す のうち一番新しい行で、品目がいま選択肢に出ていないとき → 選択肢へ戻す
 * 一覧（rows）は取れた範囲だけなので、範囲外にもっと新しい行が在る可能性は「いまの姿と合うか」で守る。
 */
export function undoOfRow(row: ChangeLogRow, rows: ChangeLogRow[], ctx: ChangeLogUndoContext): ChangeLogUndo | null {
  if (row.source !== 'prod') return null;
  const sameProduct = (types: string[]) =>
    rows.filter((r): r is Extract<ChangeLogRow, { source: 'prod' }> => r.source === 'prod' && r.productId === row.productId && types.includes(r.changeType));
  if (row.changeType === 'CATEGORY') {
    const latest = sameProduct(['CATEGORY']).sort(newerFirst)[0];
    if (!latest || latest.key !== row.key) return null;
    const cat = parseCategoryReason(row.reason);
    if (!cat || !cat.from || !ctx.knownCategories?.has(cat.from)) return null;
    const now = ctx.categoryOf(row.productId);
    if (now === undefined || now !== cat.to) return null;
    return { kind: 'recat', productId: row.productId, to: cat.from };
  }
  if (row.changeType === 'DEACTIVATE') {
    const latest = sameProduct(['DEACTIVATE', 'ACTIVATE']).sort(newerFirst)[0];
    if (!latest || latest.key !== row.key) return null;
    if (ctx.categoryOf(row.productId) !== undefined) return null; // もう選択肢に出ている
    return { kind: 'remove', productId: row.productId };
  }
  return null;
}
