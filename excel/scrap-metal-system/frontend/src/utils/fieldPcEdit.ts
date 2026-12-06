import type { SlipFormItem } from '../types';
import { decimalForRow, fieldRowKey, sameDecimal, type FieldPlate, type FieldReadingValue } from './fieldOrderTabs';
import { isManualAmountItem } from './slipItemManual';
import { fieldReadingIdOf, writeInputsOf, type FieldWriteInputs } from './fieldWriteBack';

/**
 * PC で足した行・消した行・直した車番を外場へ送る（後端 /shared-work/pc-edit・大王 10-30「我在pc上修改内容，明细等，外场没有任何变化」）。
 * 外場の行の値の直し（correctReading）は useFieldWriteBack のまま。ここは「行が増えた・減った・車番が変わった」だけ。
 * 判断はここに集め、送る・待つ・やり直すは hooks/useFieldPcEdit.ts。
 */

/** 1 回に足せる行（後端の上限・伝票 1 枚 7 行） */
export const FIELD_PC_EDIT_MAX = 7;

export type FieldPcEditAdd = { readingId: string } & FieldWriteInputs;
export interface FieldPcEditRequest {
  workId: string;
  add: FieldPcEditAdd[];
  remove: string[];
  /** null＝車番は送らない（後端は同じ車番なら何も変えない） */
  plate: FieldPlate | null;
}
export interface FieldPcEditReply { workId: string; added: string[]; removed: string[]; plateChanged: boolean }

export function decodeFieldPcEditResult(o: Record<string, unknown>): FieldPcEditReply {
  const ids = (v: unknown) => {
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new Error('FIELD_LAUNCH_INVALID');
    return v as string[];
  };
  if (typeof o.workId !== 'string' || typeof o.plateChanged !== 'boolean') throw new Error('FIELD_LAUNCH_INVALID');
  return { workId: o.workId, added: ids(o.added), removed: ids(o.removed), plateChanged: o.plateChanged };
}

/** PC が足した行の読取 ID（外場の ID と混ざらない印 pc-） */
export const newPcReadingId = () => `pc-${crypto.randomUUID()}`;

/**
 * まだ外場の鍵が無く、送れる形の行（品目マスタの商品＋重量）。品名だけ・金額だけの行・空行は送らない（外場の読取は商品が要る）。
 * 調整行（運賃・ダスト費の控除＝isManualAmountItem）は重量が '0' でも PC だけの行（2.0 11-12 裁決②・外場に 0 kg の行を生やさない）
 */
export function pcAddRowsOf(items: SlipFormItem[]): { index: number; inputs: FieldWriteInputs }[] {
  const out: { index: number; inputs: FieldWriteInputs }[] = [];
  items.forEach((it, index) => {
    if (fieldReadingIdOf(it) || isManualAmountItem(it)) return;
    const inputs = writeInputsOf(it);
    if (inputs) out.push({ index, inputs });
  });
  return out;
}

/** 前にあって今は無い外場の行（PC で消した・品目を替えて別の行になった） */
export function removedFieldReadingsOf(before: SlipFormItem[], after: SlipFormItem[]): string[] {
  const now = new Set(after.map(fieldReadingIdOf).filter((x): x is string => !!x));
  return before.map(fieldReadingIdOf).filter((x): x is string => !!x && !now.has(x));
}

type PlateFields = { plateNo: string; pendingPlateRegion?: string; pendingPlateClass?: string; pendingPlateKana?: string };

export function plateFieldsOf(tab: PlateFields): FieldPlate {
  return {
    number: tab.plateNo.trim(),
    region: (tab.pendingPlateRegion ?? '').trim(),
    class: (tab.pendingPlateClass ?? '').trim(),
    kana: (tab.pendingPlateKana ?? '').trim(),
  };
}

/** 送れる車番か（後端 FieldBusinessCodec.plate と同じ形）。打っている途中の形は送らない */
export function sendablePlate(p: FieldPlate): boolean {
  return /^[0-9]{0,4}$/.test(p.number)
    && (p.region === '' || (p.region.length <= 12 && /^[\p{L}\p{N}ー・]+$/u.test(p.region)))
    && (p.class === '' || /^[0-9][0-9ACFHKLMPXY]{0,2}$/.test(p.class))
    && [...p.kana].length <= 1;
}

// 打ちかけの "300." は writeInputsOf と同じく "300" と読む（0 にしない）
const weightOf = (raw: string | undefined) => decimalForRow((raw ?? '').trim().replace(/\.$/, '')) || '0';

/**
 * 足す行に外場の鍵を付け、重量を外場が返す形へ揃える（"300.0"→"300"・itemsAfterHandover と同じ）。
 * value は外場が置いた値として覚える分 —— 最初の読取で同じ値を「PC が手を入れた」と数えないため
 */
export function placedRowOf(item: SlipFormItem, readingId: string): { item: SlipFormItem; value: FieldReadingValue } {
  const next: SlipFormItem = {
    ...item,
    clientItemKey: fieldRowKey(readingId),
    grossWeight: weightOf(item.grossWeight),
    emptyWeight: weightOf(item.emptyWeight),
    dustRate: weightOf(item.dustRate),
    weightDeduction: weightOf(item.weightDeduction),
  };
  return {
    item: next,
    value: {
      productId: String(next.productId), productName: next.productName,
      gross: next.grossWeight, deduction: next.weightDeduction, tare: next.emptyWeight, dustRate: next.dustRate,
    },
  };
}

/**
 * 断られたときどうするか。
 * - final: 伝票になった（印刷済み）／この PC の班次に無い —— 足した行は普通の PC の行へ戻し、もう送らない
 * - wait: 外場へ戻してある —— 戻しが終わったら送る（外場の量り直しの最中に増減させない）
 * - plate: 車番の形が通らない —— 車番だけ外して送り直す
 * - retry: それ以外（通信・外場が入力中の行・同時の書き込み）—— 少し待って送り直す
 */
export function pcEditFailureOf(code: string | null | undefined): 'final' | 'wait' | 'plate' | 'retry' {
  if (code === 'WORK_NOT_EDITABLE' || code === 'ALREADY_FINAL' || code === 'NOT_AUTHORIZED') return 'final';
  if (code === 'FIELD_RETURNED') return 'wait';
  if (code === 'INVALID_PLATE') return 'plate';
  return 'retry';
}

// ── PC が足して、まだ外場の snapshot に現れていない読取（作業ごと・useFieldOrderTabs と useFieldWriteBack が見る） ──
const placed = new Map<string, Map<string, FieldReadingValue>>();

export function notePcPlaced(workId: string, readingId: string, value: FieldReadingValue): void {
  const m = placed.get(workId) ?? new Map<string, FieldReadingValue>();
  m.set(readingId, value);
  placed.set(workId, m);
}
export function pcPlacedReading(workId: string, readingId: string): FieldReadingValue | undefined {
  return placed.get(workId)?.get(readingId);
}
export function forgetPcPlaced(workId: string, readingId: string): void {
  const m = placed.get(workId);
  if (!m) return;
  m.delete(readingId);
  if (m.size === 0) placed.delete(workId);
}
/** 試験用 */
export function resetFieldPcEdit(): void { placed.clear(); }

// ── 外場が受け付けた PC の直し（作業ごと・useFieldWriteBack が書き、useFieldOrderTabs が前回値に使う） ──
/**
 * PC が直して外場が受け付けた値と、そのときの行の版。外場と PC が「この値で揃った」ことの記録。
 * これが無いと、PC の直しを含む snapshot を読む前に外場がもう一度直したとき、前回値（既読）は PC が直す前の値のままなので
 * PC の格を「操作員が手を入れた」と数え、外場の直しを二度と取り込まなかった（同じ格は後に直した方が勝つ・大王 11-08 卡答）
 */
export type PcAccepted = { epoch: number; lineVersion: number; value: Partial<Omit<FieldReadingValue, 'productName'>> };
const accepted = new Map<string, Map<string, PcAccepted>>();

/**
 * 受け付けた値のうち<b>PC の行に今ある格だけ</b>を記録する（sent＝送った値・row＝その時の PC の行の値）。
 * 版ずれの送り直しでは外場の最新の格を重ねて送る（overlayOwnCells）が、その格はまだ PC の行へ入っていない ——
 * そこまで基準を進めると、次の snapshot が同じ値のとき「変わっていない」と飛ばし、PC の行が古いまま残る（Codex #1569 P1）。
 * 記録しなかった格は既読の値のまま比べるので、外場の値として PC の行へ入り光る
 */
export function notePcAccepted(workId: string, readingId: string, epoch: number, lineVersion: number, sent: FieldWriteInputs, row: FieldWriteInputs = sent): void {
  const m = accepted.get(workId) ?? new Map<string, PcAccepted>();
  const num = (v: string) => decimalForRow(v) || v;
  const value: PcAccepted['value'] = {};
  if (sent.itemId === row.itemId) value.productId = sent.itemId;
  if (sameDecimal(sent.weight, row.weight)) value.gross = num(sent.weight);
  if (sameDecimal(sent.deductionWeight, row.deductionWeight)) value.deduction = num(sent.deductionWeight);
  if (sameDecimal(sent.tareWeight, row.tareWeight)) value.tare = num(sent.tareWeight);
  if (sameDecimal(sent.dustRate, row.dustRate)) value.dustRate = num(sent.dustRate);
  m.set(readingId, { epoch, lineVersion, value });
  accepted.set(workId, m);
}
export function pcAcceptedReading(workId: string, readingId: string): PcAccepted | undefined {
  return accepted.get(workId)?.get(readingId);
}
export function forgetPcAccepted(workId: string, readingId: string): void {
  const m = accepted.get(workId);
  if (!m) return;
  m.delete(readingId);
  if (m.size === 0) accepted.delete(workId);
}
/** 試験用 */
export function resetPcAccepted(): void { accepted.clear(); }

/**
 * 外場の値を行へ取り込むときの前回値（{@link mergeFieldReadings} の prev）。
 * - 受け付けの記録が無い → 既読の値（今まで通り）
 * - 記録がある・snapshot の行がその版以降 → 記録した格は受け付けた値・他の格は既読の値（その後の外場の直しは「後に直した方」として入る）。記録は使い終わり
 * - snapshot の行がまだその版より前（PC の直しより古い snapshot）→ この周はその読取を取り込まない（古い値で PC の直しを戻さない）
 * - 世代が違う・行が無い → 記録を捨てて既読の値
 */
export function fieldPrevOf(
  markPrev: FieldReadingValue | undefined,
  acc: PcAccepted | undefined,
  snap: { epoch: number; lineVersion: number | undefined },
  nameOf: (productId: string) => string | null,
): { prev: FieldReadingValue | undefined; acc: 'none' | 'used' | 'wait' | 'drop' } {
  if (!acc) return { prev: markPrev, acc: 'none' };
  if (acc.epoch !== snap.epoch || snap.lineVersion === undefined) return { prev: markPrev, acc: 'drop' };
  if (snap.lineVersion < acc.lineVersion) return { prev: markPrev, acc: 'wait' };
  // 記録した格だけ受け付けた値へ進め、記録しなかった格は既読の値のまま
  const v = acc.value;
  const productId = v.productId ?? markPrev?.productId;
  const gross = v.gross ?? markPrev?.gross;
  const deduction = v.deduction ?? markPrev?.deduction;
  if (productId === undefined || gross === undefined || deduction === undefined) return { prev: markPrev, acc: 'drop' };
  const prev: FieldReadingValue = {
    productId, gross, deduction,
    productName: (v.productId !== undefined ? nameOf(v.productId) : null) ?? markPrev?.productName ?? '',
  };
  const tare = v.tare ?? markPrev?.tare;
  const dustRate = v.dustRate ?? markPrev?.dustRate;
  if (tare !== undefined) prev.tare = tare;
  if (dustRate !== undefined) prev.dustRate = dustRate;
  return { prev, acc: 'used' };
}
