// 「外場へ回す」（PC の伝票を外場の来場として作る・D 草稿 7ZMZzo7fqxi1DYqiDz9zd4）の判断。JSX に書かない
import type { FieldWorkRef, SlipFormItem, SlipStatus } from '../types';
import { printedStatus } from './fieldLaunch';
import { isManualAmountItem } from './slipItemManual';
import { decimalForRow, FIELD_ROW_KEY_PREFIX, fieldRowKey, type FieldReadingValue } from './fieldOrderTabs';

/** 回す先: いま開いている FIELD 班次と、その外場端末（useFieldOrderTabs が出す） */
export interface FieldHandoverTarget {
  shiftId: string;
  deviceKey: string;
}

/**
 * 釦の顔。none＝釦を出さない（枠だけ残す・裁定 111）／shared＝回した後／again＝外場が送信して戻ってきた（同じ来場をもう一度回せる・裁定 147）／
 * noPlate＝車番が空／closed＝外場が開いていない／noTerminal＝外場の班は開いているが外場端末が 1 台もつながっていない／ready＝押せる。
 * 車番が先（外場は車番で来場を呼ぶ）。端末がつながっていなければ回さない（受け手のいない外場へ単を渡さない・大王 10-30）
 */
export type FieldHandoverFace =
  | { kind: 'none' }
  | { kind: 'shared'; at: number | null }
  | { kind: 'again' }
  | { kind: 'noPlate' }
  | { kind: 'closed' }
  | { kind: 'noTerminal' }
  | { kind: 'ready' };

export function isPcOriginField(tab: { fieldWork?: FieldWorkRef } | undefined | null): boolean {
  return tab?.fieldWork?.origin === 'PC';
}

export function fieldHandoverFaceOf(
  tab: { slipType?: string; slipStatus?: SlipStatus; plateNo?: string; fieldWork?: FieldWorkRef },
  target: FieldHandoverTarget | null,
  /** 外場端末が 1 台でもつながっているか（開単頁の外場の帯と同じ fieldStatus.connected）。後端の返事を受けた後の確かめでは true を渡す */
  terminalConnected = true,
): FieldHandoverFace {
  if (tab.slipType === 'SALE' || printedStatus(tab.slipStatus)) return { kind: 'none' };
  const f = tab.fieldWork;
  if (f) {
    if (f.origin !== 'PC') return { kind: 'none' };
    if (f.discardedAt === undefined) {
      // 外場が送信した（戻していない）来場は、同じ来場をもう一度外場へ回せる（大王 10-27 問答卡・裁定 147）
      if (f.returnedAt == null && f.fieldSent === true) return !target ? { kind: 'closed' } : terminalConnected ? { kind: 'again' } : { kind: 'noTerminal' };
      return { kind: 'shared', at: f.returnedAt ?? f.handedOverAt ?? null };
    }
  }
  if ((tab.plateNo ?? '').trim() === '') return { kind: 'noPlate' };
  if (!target) return { kind: 'closed' };
  if (!terminalConnected) return { kind: 'noTerminal' };
  return { kind: 'ready' };
}

/** 送る 1 行（後端 FieldHandoverService の lines の 1 件・十進文字列） */
export interface FieldHandoverLine {
  itemId: string;
  weight: string;
  tareWeight: string;
  dustRate: string;
  deductionWeight: string;
}

export interface FieldHandoverRequest {
  plate: { number: string; region: string; class: string; kana: string };
  lines: FieldHandoverLine[];
  /** lines[i] が PC のどの行か（答えの readings[i] の鍵をその行へ付ける） */
  rowIndexes: number[];
}

/** 外場へ送る上限（後端の MAX_LINES・伝票 1 枚 7 行） */
export const FIELD_HANDOVER_MAX_LINES = 7;

const weightOf = (raw: string | undefined) => decimalForRow(raw) || '0';

/**
 * PC のタブから送る中身。品目マスタの商品が付いた行だけ送る（外場の読取は商品が要る）。
 * 品名だけ・金額だけの行・外場の「その他」（品名未入力）の行は PC に残る（外場では行を足せる）。単価・金額・客は送らない（外場は見ない・大王 10-26 ①）
 */
export function fieldHandoverRequestOf(tab: {
  plateNo: string; pendingPlateRegion?: string; pendingPlateClass?: string; pendingPlateKana?: string; items: SlipFormItem[];
}): FieldHandoverRequest {
  const lines: FieldHandoverLine[] = [];
  const rowIndexes: number[] = [];
  tab.items.forEach((it, i) => {
    // 主档の品目（正の整数）だけ。外場の「その他」（品名未入力・''）を送ると後端が来場ごと断る（INVALID_READING）
    // 調整行（運賃・ダスト費の控除）は PC だけの行。pcAddRowsOf と同じ判定（2.0 11-12 裁決②）
    if (!(Number.isInteger(Number(it.productId)) && Number(it.productId) > 0) || isManualAmountItem(it) || lines.length >= FIELD_HANDOVER_MAX_LINES) return;
    lines.push({
      itemId: String(it.productId),
      weight: weightOf(it.grossWeight),
      tareWeight: weightOf(it.emptyWeight),
      dustRate: weightOf(it.dustRate),
      deductionWeight: weightOf(it.weightDeduction),
    });
    rowIndexes.push(i);
  });
  return {
    plate: {
      number: tab.plateNo.trim(),
      region: (tab.pendingPlateRegion ?? '').trim(),
      class: (tab.pendingPlateClass ?? '').trim(),
      kana: (tab.pendingPlateKana ?? '').trim(),
    },
    lines,
    rowIndexes,
  };
}

/** 後端の答え（kind handoverFromPc） */
export interface FieldHandoverReply {
  workId: string;
  shiftId: string;
  callNumber: number;
  handedOverAtMs: number;
  readings: { index: number; lineId: string; readingId: string }[];
}

export function decodeFieldHandoverResult(r: Record<string, unknown>): FieldHandoverReply {
  const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
  const workId = str(r.workId), shiftId = str(r.shiftId), callNumber = int(r.callNumber), at = int(r.handedOverAtMs);
  if (!workId || !shiftId || callNumber === null || at === null || !Array.isArray(r.readings)) throw new Error('FIELD_LAUNCH_INVALID');
  const readings = r.readings.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const index = int(o.index), lineId = str(o.lineId), readingId = str(o.readingId);
    if (index === null || !lineId || !readingId) throw new Error('FIELD_LAUNCH_INVALID');
    return { index, lineId, readingId };
  });
  return { workId, shiftId, callNumber, handedOverAtMs: at, readings };
}

/**
 * 回した行に外場の鍵（field:<readingId>）を付け、重量を外場が返す形（"2480.0"→"2480"・空→"0"）へ揃える。
 * 揃えないと最初の読取の合流で「PC が手を入れた」と数え、外場の値が入らなくなる
 */
export function itemsAfterHandover(items: SlipFormItem[], req: Pick<FieldHandoverRequest, 'rowIndexes' | 'lines'>, reply: FieldHandoverReply): SlipFormItem[] {
  const next = items.slice();
  for (const r of reply.readings) {
    const i = req.rowIndexes[r.index];
    // 返事を待つ間に行を消した・入れ替えた: 別の行へ鍵を付けない（その読取は外場だけに在り、次の周で空行へ入る）
    if (i === undefined || !next[i] || String(next[i].productId) !== req.lines[r.index]?.itemId) continue;
    const it = next[i];
    next[i] = {
      ...it,
      clientItemKey: fieldRowKey(r.readingId),
      grossWeight: weightOf(it.grossWeight),
      emptyWeight: weightOf(it.emptyWeight),
      dustRate: weightOf(it.dustRate),
      weightDeduction: weightOf(it.weightDeduction),
    };
  }
  return next;
}

/**
 * 回した直後の既読（useFieldOrderTabs の seen）。送った値を「外場が置いた値」として持つので、
 * 最初の読取で同じ値は黄色にならず、外場が後から変えた欄だけが変更として数えられる
 */
export function seenReadingsAfterHandover(items: SlipFormItem[]): Record<string, FieldReadingValue> {
  const out: Record<string, FieldReadingValue> = {};
  for (const it of items) {
    const key = it.clientItemKey ?? '';
    if (!key.startsWith(FIELD_ROW_KEY_PREFIX) || it.productId == null) continue;
    out[key.slice(FIELD_ROW_KEY_PREFIX.length)] = {
      productId: String(it.productId), productName: it.productName,
      gross: it.grossWeight, deduction: it.weightDeduction, tare: it.emptyWeight, dustRate: it.dustRate,
    };
  }
  return out;
}
