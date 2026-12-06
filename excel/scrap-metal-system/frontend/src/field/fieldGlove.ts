/**
 * 手套版（立って・厚手袋で・日なたで使う外場 DT3）の版面の判断（裁定 259〔仮番〕・D 稿 KhBhxsTwDTxJV5ApcJZmxm・大王 11-10 Q1〜Q4）。
 *
 * 画面（FieldPage）は描くだけ。「▲▼ が押せるか」「重さの下に引いた量をどう書くか」「次にどの格を光らせるか」はここで決めてテストで釘を刺す。
 * 紙のメモ版（大王 11-12 問答卡 4 問とも推荐・D 稿 N5AezGf8kMWAM3mH4T1BP3）: 1 行は 品名｜重さ｜✕。皮重・ダスト・重量引は重量鍵盤の「引く」の札へ移した（259 ⑤ の「行の ▸ 引く」を覆す）。
 */
import { fieldText, type FieldCopy } from './fieldCopy';
import { fieldDeductKg } from './fieldColumns';
import { formatKg, hasProduct, isGomiRow, weightCellText, type FieldRow } from './fieldModel';
import { FIELD_GLOVE } from './fieldViewport';
import { padTotal } from './fieldWeightPad';
import type { FieldDedChip, FieldPadTabs } from './FieldWeightPadView';

/** 明細を 1 行ぶん送る幅（行 120＋間 12） */
export const GLOVE_STEP = FIELD_GLOVE.row + FIELD_GLOVE.gap;

export type GloveScrollView = {
  /** いちばん上に見えている行（0 始まり） */
  first: number;
  /** 札「a–b / n 行」。実の行が 1 つも見えていなければ a=b=0（札を書かない） */
  a: number; b: number; n: number;
  canUp: boolean; canDown: boolean;
};

/** 各行の頭の位置（px）。末尾に 1 つ足して中身の高さを返す（行はどれも同じ高さ —— 開く子行は無い） */
function gloveTops(rows: number): number[] {
  return Array.from({ length: rows + 1 }, (_, i) => i * GLOVE_STEP);
}

/**
 * 滾れる下端（px）。measuredMax＝実の箱で測った scrollHeight − clientHeight（測れない間は null）。
 * 測れれば測った値を信じる（明細の箱は flex:1 で窓が 3 行ぶんより少し高いことがある・測らずに押すと ▼ が効かないのに灰にならない）
 */
function gloveMaxTop(tops: readonly number[], screenRows: number, measuredMax: number | null): number {
  if (measuredMax !== null) return Math.max(0, measuredMax);
  return Math.max(0, tops[tops.length - 1] - screenRows * GLOVE_STEP);
}

/**
 * ▲▼ と札。rows＝画面に並ぶ行の数（空行込み・滾れる範囲）、realRows＝実の行（品目＋ゴミ）。
 * 指で半端に滾らせた位置は近い行へ丸める。▲▼ の列はいつも在り、押せないときは disabled（111：出入りで他を動かさない）
 */
export function gloveScrollView(scrollTop: number, rows: number, realRows: number, screenRows: number, measuredMax: number | null = null): GloveScrollView {
  const tops = gloveTops(rows);
  const maxTop = gloveMaxTop(tops, screenRows, measuredMax);
  const y = Math.min(maxTop, Math.max(0, scrollTop));
  const half = GLOVE_STEP / 2;
  const total = tops.length - 1;
  // 見えている行＝主行が半分以上窓に入っている行
  const seenIdx = Array.from({ length: total }, (_, i) => i).filter((i) => tops[i] >= y - half && tops[i] + GLOVE_STEP <= y + screenRows * GLOVE_STEP + half);
  const first = seenIdx.length ? seenIdx[0] : 0;
  const a = first + 1;
  const b = Math.min(realRows, seenIdx.length ? seenIdx[seenIdx.length - 1] + 1 : 0);
  const seen = realRows > 0 && a <= b;
  return { first, a: seen ? a : 0, b: seen ? b : 0, n: realRows, canUp: y > 0.5, canDown: y < maxTop - 0.5 };
}

/** ▲（-1）▼（+1）を押した後の scrollTop。次（前）の行の頭へ 1 行ずつ・下端は滾れる限りで止まる */
export function gloveScrollTop(scrollTop: number, dir: -1 | 1, rows: number, screenRows: number, measuredMax: number | null = null): number {
  const tops = gloveTops(rows);
  const maxTop = gloveMaxTop(tops, screenRows, measuredMax);
  const y = Math.min(maxTop, Math.max(0, scrollTop));
  const heads = tops.slice(0, -1);
  if (dir > 0) return Math.min(maxTop, heads.find((t) => t > y + 0.5) ?? maxTop);
  return Math.max(0, [...heads].reverse().find((t) => t < y - 0.5) ?? 0);
}

/** 重さの下の小字: 皮重＋ダスト＋重量引が在れば「引 −X kg」、無ければ出さない（null）。引くのは重量鍵盤の「引く」の札で */
export function gloveDedNote(row: Pick<FieldRow, 'tare' | 'deduction'>, dustKg: number, copy: Pick<FieldCopy, 'gloveDedHas'>): string | null {
  const kg = fieldDeductKg(row, dustKg);
  return kg === null ? null : `${fieldText(copy.gloveDedHas, { x: formatKg(kg) })} kg`;
}

/**
 * 次に押す格（紙のメモ版「光るのは次の 1 か所だけ」・裁定 122 ③ の青枠）。上から最初に足りない所:
 * 品名が無い行＝品名・品名はあるが重さが無い行＝重さ（ゴミの行は品名を選ばないので重さだけ）。
 * 空行は品目の行が 1 つも無い時だけ光らせる（そろった後の空行は光らせない＝送信が次・下の一行「できました」と食い違わない）。
 * canPress が false の行（直せない・内場の採用済み）は飛ばす。何も無ければ null
 */
export type GloveNextSpot = { idx: number; field: 'product' | 'gross' } | null;
export function gloveNextSpot(view: readonly (FieldRow | null)[], canPress: (row: FieldRow | null) => boolean): GloveNextSpot {
  const anyGoods = view.some((r) => r !== null && !isGomiRow(r));
  for (let idx = 0; idx < view.length; idx++) {
    const r = view[idx];
    if (!canPress(r)) continue;
    if (r === null) {
      if (!anyGoods) return { idx, field: 'product' };
      continue;
    }
    if (!isGomiRow(r) && !hasProduct(r)) return { idx, field: 'product' };
    if (weightCellText('gross', r.gross) === '') return { idx, field: 'gross' };
  }
  return null;
}

/**
 * 重さの鍵盤の頭の札「総重量｜引く」と、引くの中の 皮重・ダスト・重量引 の 3 枚（紙のメモ版 ①）。
 * ゴミの行は皮重だけ押せる（ダスト・重量引はゴミに無い＝今までの子行の「—」と同じ）。
 * changed＝内場がその格を変えた（黄色）、glyph＝皮重を秤から入れた印（⚖・複）
 */
export function glovePadTabs(
  row: Pick<FieldRow, 'gross' | 'tare' | 'deduction'>,
  gomi: boolean,
  dustKg: number,
  changed: (cell: 'gross' | 'tare' | 'dust' | 'deduction') => boolean,
  tareGlyph: string | null,
  copy: Pick<FieldCopy, 'cols'>,
): Omit<FieldPadTabs, 'onPick'> {
  // 「＋」で足している間（925+60）も合計を出す（外場体検 11-19 ⑤：空になって何 kg か見えなかった）
  const g = weightCellText('gross', row.gross.includes('+') ? padTotal(row.gross) : row.gross);
  const kg = fieldDeductKg(row, dustKg);
  const chips: FieldDedChip[] = [
    { field: 'tare', label: copy.cols[3], enabled: true, changed: changed('tare'), glyph: tareGlyph },
    { field: 'dustRate', label: copy.cols[4], enabled: !gomi, changed: !gomi && changed('dust'), glyph: null },
    { field: 'deduction', label: copy.cols[5], enabled: !gomi, changed: !gomi && changed('deduction'), glyph: null },
  ];
  return { gross: g ? `${g} kg` : '', ded: kg === null ? null : `−${formatKg(kg)} kg`, chips, grossChanged: changed('gross') };
}

/** 「＋ 新しい車」: v2 上の帯（裁定 278〔仮番〕）は車卡が 3 枠まで（溢れは「ほか N 台」）なので、何台でも字つき */
export function gloveNewCarLabel(_tabCount: number, copy: Pick<FieldCopy, 'gloveNewCar'>): string {
  return copy.gloveNewCar;
}

/** 品名の 12 枡の字の大きさ（枡は約 280×150）。名前の長さで字が 4 段に揺れると枡ごとに大小がばらつく（大王 11-12「风格严重不统一」）。
 *  14 字までは全部同じ 34px で、長い名は枡の中で 2 行に折る（1 行約 7 字）。それより長い名だけ 26px（3 行まで） */
export function gloveTileFontPx(label: string): number {
  return [...label].length <= 14 ? 34 : 26;
}
