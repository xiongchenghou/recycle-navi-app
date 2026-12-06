import type { PriceHistory, Product } from '../types';
import { parsePriceInput, priceTypo } from './productBoard';
import { summarizeByProduct } from './priceHistoryStats';
import { toHalfWidthNum } from './toHalfWidth';

/**
 * 盤面のカードで直接値段を打つ（D 稿 DdU9utkGeoVAS3aqJKKsxz ①・裁定 299〔仮番〕）の判断。
 * 押して打って Enter の 1 手。保存の口は右欄と同じ（PUT /products/{id}・8 秒の元に戻す・連動の一言）。
 * 画面の条件は全部ここ（並行窓口の作法 ⑦）。
 */

/** Enter を押したときに何をするか */
export type CardCommit =
  /** 読めない（空・文字・桁が多すぎ）→ 元の値へ戻して一言 */
  | { kind: 'invalid' }
  /** 今と同じ → 何も送らず次へ */
  | { kind: 'same' }
  /** ±30% を超える／桁が変わる → 黄色の浮き層で確かめてから（裁定 114） */
  | { kind: 'confirm'; value: number }
  | { kind: 'save'; value: number };

export function cardCommit(current: number, raw: string): CardCommit {
  const value = parsePriceInput(toHalfWidthNum(raw));
  if (value == null) return { kind: 'invalid' };
  if (value === current) return { kind: 'same' };
  if (priceTypo(current, value)) return { kind: 'confirm', value };
  return { kind: 'save', value };
}

/** 打ちかけ（Enter を押していない）として青く残すか。読めない・同じ値は残さない（離れたら元へ戻す） */
export function cardDraftPending(current: number, raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const value = parsePriceInput(toHalfWidthNum(raw));
  return value != null && value !== current;
}

/** カードの下の 1 行（高さは常に取る・裁定 111）。この画面で直した商品は「前 X」、ほかは 7 天の動き */
export type CardSubLine =
  | { kind: 'prev'; was: number; diff: number }
  | { kind: 'week'; diff: number }
  | { kind: 'none' };

export function cardSubLine(price: number, sessionWas: number | undefined, weekDiff: number | undefined): CardSubLine {
  if (sessionWas !== undefined && sessionWas !== price) return { kind: 'prev', was: sessionWas, diff: price - sessionWas };
  if (weekDiff) return { kind: 'week', diff: weekDiff };
  return { kind: 'none' };
}

/** 7 天＝今日を含めて 7 日（JST）。期間の札と同じ数え方 */
export function weekPeriod(today: string): { from: string; to: string } {
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - 6);
  return { from: date.toISOString().slice(0, 10), to: today };
}

/** 7 天で買値がいくら動いたか（取り消しの一対は数えない・調価履歴と同じ数え方）。動かなかった商品は入れない */
export function weekBuyDeltas(rows: readonly PriceHistory[], today: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const row of summarizeByProduct(rows, 'buy', weekPeriod(today))) {
    if (row.summary.diff) out.set(row.productId, row.summary.diff);
  }
  return out;
}

/** 打ちかけの行（離れる前の確認・下の浮き帯の文）。盤面に今ある商品だけ */
export function pendingDraftLines(drafts: ReadonlyMap<number, string>, byId: ReadonlyMap<number, Product>,
  format: (n: number) => string): { ids: number[]; lines: string[] } {
  const ids: number[] = [];
  const lines: string[] = [];
  for (const [id, raw] of drafts) {
    const p = byId.get(id);
    if (!p || !cardDraftPending(p.unitPrice, raw)) continue;
    ids.push(id);
    lines.push(`${p.name} ${format(p.unitPrice)} → ${format(parsePriceInput(toHalfWidthNum(raw)) ?? 0)}`);
  }
  return { ids, lines };
}
