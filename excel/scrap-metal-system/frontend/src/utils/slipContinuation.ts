import type { SlipFormItem, SlipTabState } from '../types';
import { isSubmittableItem } from './slipTabState';

/**
 * 7 行を超えた取引の続き伝票（BOARD #34・大王 2026-09-26）—— 開単頁の<b>1 枚の表</b>をどこで切るか。
 *
 * <p>🔴 <b>切り方（各枚の行数）はここで決めない</b>。後端 {@code GET /slips/continuation-plan} の答え
 * （{@code util/SlipContinuationPlan}）を受け取り、それを表の行へ当てるだけ。
 * 前端に同じ計算を置くと、片方だけ直った日に画面の分隔線と保存される枚数が食い違う。</p>
 *
 * <p>数えるのは<b>保存される行</b>（{@link isSubmittableItem}）。保存で送る行と同じ判定なので、
 * 分隔線の位置と実際に分かれる行が一致する。</p>
 */

/** 1 枚の伝票が持てる行数（後端 {@code MAX_ITEMS_PER_SLIP} と同じ・紙は 5/6/7 行可変） */
export const ROWS_PER_SLIP = 7;

/** 1 枚分。{@code rowIndexes} は表の行番号（0 始まり） */
export interface ContinuationSegment {
  seq: number;
  count: number;
  rowIndexes: number[];
}

/** 保存される行の、表の上での位置 */
export function submittableRowIndexes(items: SlipFormItem[]): number[] {
  const out: number[] = [];
  items.forEach((it, i) => { if (isSubmittableItem(it)) out.push(i); });
  return out;
}

/** 後端の分け方が要るか（7 行以下なら 1 枚で、問い合わせない） */
export function needsContinuationPlan(items: SlipFormItem[]): boolean {
  return submittableRowIndexes(items).length > ROWS_PER_SLIP;
}

/**
 * 表の行を後端の分け方どおりに枚へ割る。
 *
 * @param plan 後端の答え（各枚の行数）。まだ届いていない・7 行以下なら null → 1 枚
 * @returns 合計が保存される行数と合わない plan（行数が変わった直後の古い答え）は使わず 1 枚で返す
 */
export function continuationSegments(items: SlipFormItem[], plan: number[] | null): ContinuationSegment[] {
  const rows = submittableRowIndexes(items);
  const sum = plan?.reduce((a, b) => a + b, 0) ?? -1;
  if (!plan || plan.length <= 1 || sum !== rows.length) {
    return [{ seq: 1, count: rows.length, rowIndexes: rows }];
  }
  const out: ContinuationSegment[] = [];
  let at = 0;
  plan.forEach((n, i) => {
    out.push({ seq: i + 1, count: n, rowIndexes: rows.slice(at, at + n) });
    at += n;
  });
  return out;
}

/** 分隔線「ここから 伝票 n/N」を引く行（その行の<b>上</b>に引く）→ 何枚目か。1 枚目には引かない */
export function dividerRows(segments: ContinuationSegment[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const s of segments) {
    if (s.seq > 1 && s.rowIndexes.length > 0) m.set(s.rowIndexes[0], s.seq);
  }
  return m;
}

/** 各枚の小計を出す行（その枚の最後の行の<b>下</b>）→ 何枚目か。1 枚だけのときは出さない */
export function subtotalRows(segments: ContinuationSegment[]): Map<number, number> {
  const m = new Map<number, number>();
  if (segments.length <= 1) return m;
  for (const s of segments) {
    if (s.rowIndexes.length > 0) m.set(s.rowIndexes[s.rowIndexes.length - 1], s.seq);
  }
  return m;
}

/**
 * 明細の見出し行に「＋ 行を追加」を出すか。🔴 <b>中身を問わない</b> —— 表が 7 行（既定の行数）あれば出す＝常に出る。
 *
 * <p>大王 2026-09-27 10:3x「前 7 行必须都有重量才能加，这不合理…我只要开到 7 行，哪怕都不符合条件也得让我往下加」。
 * 以前は「7 行とも保存できる行（品名＋重量）」になって初めて表の<b>下</b>に出ており、品名だけ選んだ 7 行では出ず、
 * しかも表の中を下へ送らないと見えなかった。見出し行（常に見える・高さを足さない）に置く。
 * 保存・印刷は保存できる行（{@link submittableRowIndexes}）だけを取るので、空の行が増えても紙には出ない。</p>
 */
export function offersAddRow(items: SlipFormItem[]): boolean {
  return items.length >= ROWS_PER_SLIP;
}

/**
 * 表の下の帯（束の合計・「＋ 行を追加」）を出すか。8 行目が在るときだけ（7 行の表は 1 画面に収める ——
 * 帯を常に出すと 1920×945 で表の中が 31px 送られる・2026-09-27 実測）。
 */
export function showsContinuationFooter(items: SlipFormItem[]): boolean {
  return items.length > ROWS_PER_SLIP;
}

/**
 * iPad に見せる明細と束（BOARD #34）。2 枚以上なら<b>保存される行だけを紙の順に</b>並べ、各枚の行数と小計を付ける ——
 * iPad は行数で区切って小計を出すので、並べる行と数える行を同じ判定（保存される行）にする。
 * 1 枚だけなら null（呼び出し側は従来どおり表の行をそのまま送る）。
 */
export function counterDisplayGroup(
  items: SlipFormItem[], segments: ContinuationSegment[], amounts: number[],
): { rows: SlipFormItem[]; slips: { seq: number; itemCount: number; amount: number }[]; total: number } | null {
  if (segments.length <= 1) return null;
  return {
    rows: segments.flatMap(s => s.rowIndexes.map(i => items[i])),
    slips: segments.map((s, k) => ({ seq: s.seq, itemCount: s.count, amount: amounts[k] ?? 0 })),
    total: amounts.reduce((a, b) => a + b, 0),
  };
}

/** 束の 1 枚（紙の順）。{@code seq} 1 がタブの 1 枚目 */
export interface GroupSlip { id: number; no: number | null; seq: number }

/**
 * タブが持つ伝票を紙の順に（1 枚目 → 続き）。印刷・印刷済みの印・出納帳記入が<b>同じ順で同じ枚</b>を回すための 1 本。
 * 保存前（savedSlipId なし）は空。
 */
export function groupSlipsOfTab(tab: Pick<SlipTabState, 'savedSlipId' | 'savedSlipNo' | 'continuationSlips'> | undefined): GroupSlip[] {
  if (!tab?.savedSlipId) return [];
  const rest = [...(tab.continuationSlips ?? [])].sort((a, b) => a.seq - b.seq)
    .map(r => ({ id: r.slipId, no: r.slipNo, seq: r.seq }));
  return [{ id: tab.savedSlipId, no: tab.savedSlipNo ?? null, seq: 1 }, ...rest];
}

/**
 * 印紙代の案内・実際のお支払額を<b>何の額で</b>判断するか（大王 2026-09-27 01:4x 問答卡「按整组合计」）。
 *
 * <p>🔴 続き伝票の束は<b>束の合計</b>で見る —— 4 万円＋4 万円の 2 枚は 1 回の取引で 8 万円を渡すので、
 * 5 万円以上の案内を出す（1 枚ずつ見ると 2 枚とも 5 万円未満で案内が消える）。
 * 1 枚だけの伝票・束が引けないときはその伝票の額。</p>
 *
 * @param ownTotal この伝票（開単頁ならタブ）の税込合計
 * @param groupAmounts 束の各枚の税込合計（1 枚以下なら束ではない）
 */
export function stampBasisTotal(ownTotal: number | null | undefined, groupAmounts: readonly number[] | null | undefined): number | null {
  if (groupAmounts && groupAmounts.length > 1) return groupAmounts.reduce((a, b) => a + b, 0);
  return ownTotal ?? null;
}
