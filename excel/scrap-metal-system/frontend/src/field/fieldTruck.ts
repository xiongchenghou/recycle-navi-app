import type { ScaleOne, ScaleSource } from '../api/scale';
import type { ScaleFieldMark, ScaleMarks } from '../types';
import { formatScaleKg, scaleReadingView, type ScaleField } from '../utils/scaleTake';
import {
  RESERVE_TIMEOUT_MS, scaleCopyLine, scaleMarkValid, truckMark, truckTarget, truckWaiting, type TruckBand, type TruckRow,
} from '../utils/scaleTruckEntry';
import { fieldText, type FieldCopy } from './fieldCopy';
import { isGomiRow, type FieldRow, type FieldTab } from './fieldModel';
import type { FieldTakeSlot } from './FieldSheets';

/**
 * 外場の大秤（草稿 C1znM8WAsu8pdJUTd8685A・5VzsJeSzRY3JqpDN3tJqqi・大王 11-06／11-07 問答卡）の判断だけを置く純関数。FieldPage は呼ぶだけ。
 * 行き先の規則は開単頁と同じ scaleTruckEntry を使う（外場は買取だけなので 総重量 → 皮重 の向きだけ）。
 *
 * <ul>
 *   <li>🔴 自動で書かない。押すまで欄は変わらない。札を押すと格へ直接書く（鍵盤も「決定」も通らない・11-07 で 217 を更正）</li>
 *   <li>🔴 印は端末の画面だけ（重開で消える＝案内が減るだけで、重量は残る）</li>
 *   <li>皮重の 0 は外場では「空」（行は皮重 '0' で来る）。ゴミの行は秤の行き先にしない</li>
 * </ul>
 */

export type FieldTruckMarks = Readonly<Record<string, ScaleMarks>>;
/** rowKey が null ＝まだ無い行（空行を足して入れる） */
export interface FieldTruckTarget { rowKey: string | null; row: number; col: number; field: ScaleField }

const blankWhenZero = (value: string) => (Number(value) > 0 ? value.trim() : '');

/** 外場の行 → 共通の規則が読む形 */
export function fieldTruckRow(row: FieldRow, marks: FieldTruckMarks): TruckRow {
  return { grossWeight: blankWhenZero(row.gross), emptyWeight: blankWhenZero(row.tare), scaleMarks: marks[row.key] };
}

const goods = (rows: readonly FieldRow[]) => rows.filter((row) => !isGomiRow(row));

/** 大秤の値を次に入れる格。皮重待ちの行 → 空の行 → 足せる空行 の順。どれも無ければ null */
export function fieldTruckTarget(
  rows: readonly FieldRow[], marks: FieldTruckMarks, canEdit: (row: FieldRow) => boolean, hasBlankRow: boolean,
): FieldTruckTarget | null {
  const list = goods(rows);
  const found = truckTarget(list.map((row) => fieldTruckRow(row, marks)), false, null, (i) => canEdit(list[i]));
  if (found) return { rowKey: list[found.row].key, ...found };
  return hasBlankRow ? { rowKey: null, row: list.length, col: 1, field: 'gross' } : null;
}

/** 鍵盤が開いている間の行き先＝開いている格。ダスト・重量引の間は秤から入れない（null） */
export function fieldTruckFocusTarget(rows: readonly FieldRow[], rowKey: string, field: string): FieldTruckTarget | null {
  if (field !== 'gross' && field !== 'tare') return null;
  return { rowKey, row: goods(rows).findIndex((row) => row.key === rowKey), col: field === 'gross' ? 1 : 2, field };
}

/** 札に書く行き先「2 行目 皮重」。ゴミの行は番号が無い */
export function fieldTruckLabel(target: FieldTruckTarget, copy: Pick<FieldCopy, 'kpRow' | 'cols' | 'gomiName'>): string {
  const where = target.row < 0 ? copy.gomiName : fieldText(copy.kpRow, { n: target.row + 1 });
  return `${where} ${copy.cols[target.field === 'gross' ? 2 : 3]}`;
}

/** 標签の札「皮重待ち 5,620」。送った後・差し戻し・内場から回ってきた来場は元の札のまま */
export function fieldTruckChipText(
  tab: Pick<FieldTab, 'status' | 'fromOffice'>, rows: readonly FieldRow[], marks: FieldTruckMarks, label: string,
): string | null {
  if (tab.fromOffice || (tab.status !== 'new' && tab.status !== 'input')) return null;
  const text = fieldTruckWaitingText(rows, marks);
  return text ? `${label} ${text}` : null;
}

/** 鍵盤の「↓」1 枡。大秤の揺れは「手で入力」と言わず、押せば予約（小秤の揺れは今のまま） */
export function fieldTakeSlotView(
  source: ScaleSource, field: string, one: ScaleOne | null | undefined, reserved: boolean, note: string | null,
): FieldTakeSlot {
  if (field !== 'gross' && field !== 'tare') return { source, state: 'manual', text: '', note: null };
  const view = scaleReadingView(one);
  if (view.kind === 'ready' || view.kind === 'taken') return { source, state: view.kind, text: view.text, note };
  if (source === 'truck' && view.kind === 'manual' && view.why === 'unstable' && one?.value != null && one.value > 0) {
    return { source, state: reserved ? 'wait' : 'moving', text: formatScaleKg(one.value), note };
  }
  return { source, state: 'manual', text: '', note };
}

/** 差し替わった行の印を引き継ぐ。書けると行のキーが変わることがある（同じキーが居れば何もしない） */
/**
 * 書けた読取（readingId）が分かればそれで探す —— 重さで探すと、同じ総重量の新しい行を 2 つ続けて書いた時に
 * 2 つ目の返事（後端は順に書くので 1 つ目の行も載っている）で 1 つ目の行を選んでしまう（Codex #1563）。
 * 分からない時だけ重さで探し、別の行が既に引き取った行（claimed）は選ばない。
 */
export function fieldMovedRowKey(
  before: readonly FieldRow[], after: readonly FieldRow[], row: FieldRow,
  opts: { readingId?: string | null; claimed?: ReadonlySet<string> } = {},
): string | null {
  if (after.some((candidate) => candidate.key === row.key)) return null;
  if (opts.readingId) return after.find((candidate) => candidate.readingId === opts.readingId)?.key ?? null;
  const known = new Set(before.map((candidate) => candidate.key));
  return after.find((candidate) => !known.has(candidate.key) && !opts.claimed?.has(candidate.key) && Number(candidate.gross) === Number(row.gross))?.key ?? null;
}

/** 札（標签の状態位）に出す「皮重待ち」の数。無ければ null */
export function fieldTruckWaitingText(rows: readonly FieldRow[], marks: FieldTruckMarks): string | null {
  return truckWaiting(goods(rows).map((row) => fieldTruckRow(row, marks)), false)?.text ?? null;
}

/** 鍵盤の頭の「上の皮重と同じ」に出す数。総重量の鍵盤で、この行の総重量が空で、上の行に皮重がある時だけ */
export function fieldCopyUpValue(rows: readonly FieldRow[], marks: FieldTruckMarks, row: FieldRow, field: string): number | null {
  if (field !== 'gross' || isGomiRow(row)) return null;
  const list = goods(rows);
  const all = list.some((candidate) => candidate.key === row.key) ? list : [...list, row];
  const index = all.findIndex((candidate) => candidate.key === row.key);
  const line = scaleCopyLine(all.map((candidate) => fieldTruckRow(candidate, marks)), { row: index, col: 1, field: 'gross' }, false);
  return line?.value ?? null;
}

const MARK_FIELDS = ['gross', 'tare'] as const;

/**
 * 「決定」で印をどう変えるか。取り入れた格へ秤の印・複写した総重量へ複写の印。
 * 手で値を変えた格の秤の印は外して、その読み値を返す（discard）—— 同じ読み値を取り直せる（裁定 215 ⑥）。
 */
export function fieldMarksOnClose(
  prev: ScaleMarks | undefined,
  row: Pick<FieldRow, 'gross' | 'tare'>,
  taken: { source: 'small' | 'truck'; seq: number; field: string } | null,
  copied: boolean,
): { marks: ScaleMarks; discardSeqs: number[] } {
  const marks: ScaleMarks = {};
  const discardSeqs: number[] = [];
  for (const field of MARK_FIELDS) {
    const before = prev?.[field];
    const value = Number(row[field]);
    let mark: ScaleFieldMark | null = before ?? null;
    if (taken?.source === 'truck' && taken.field === field) mark = truckMark('truck', taken.seq, value);
    else if (copied && field === 'gross') mark = { kind: 'copy', value };
    else if (before && before.value !== value) mark = null;
    if (before?.kind === 'scale' && before.seq !== (mark?.kind === 'scale' ? mark.seq : null)) discardSeqs.push(before.seq);
    if (mark) marks[field] = mark;
  }
  return { marks, discardSeqs };
}

/** 秤から入れた格（総重量・皮重）の右上の小札。⚖＝秤・複写＝画面の言語の字（日 複・中 复・EN Copy・VI Sao＝PC の scale.src.copy と同じ考え）・手打ちは無し */
export function fieldCellSourceGlyph(row: FieldRow, marks: FieldTruckMarks, field: ScaleField, copy: Pick<FieldCopy, 'srcCopy'>): string | null {
  const truckRow = fieldTruckRow(row, marks);
  if (!scaleMarkValid(truckRow, field)) return null;
  return truckRow.scaleMarks?.[field]?.kind === 'copy' ? copy.srcCopy : '⚖';
}

/** 秤で入れた皮重を消す道（鍵盤の「引く」→皮重→クリア→決定・紙のメモ版で行の × は無くなった）に乗せてよいか：直せる・打っていない・大秤で入れた皮重がまだ本当のときだけ */
export function fieldTareClearable(row: FieldRow, marks: FieldTruckMarks, editable: boolean, focused: boolean): boolean {
  if (!editable || focused) return false;
  const truckRow = fieldTruckRow(row, marks);
  return scaleMarkValid(truckRow, 'tare') && truckRow.scaleMarks?.tare?.kind === 'scale';
}

/** この読み値が入った格の呼び名「1 行目 総重量」。この単に無ければ null（別の端末が取った） */
export function fieldTruckTakenAt(
  rows: readonly FieldRow[], marks: FieldTruckMarks, seq: number | null | undefined, copy: Pick<FieldCopy, 'kpRow' | 'cols' | 'gomiName'>,
): string | null {
  if (seq == null) return null;
  const list = goods(rows);
  for (const row of rows) {
    for (const field of ['gross', 'tare'] as const) {
      const mark = marks[row.key]?.[field];
      if (mark?.kind === 'scale' && mark.seq === seq) {
        return fieldTruckLabel({ rowKey: row.key, row: list.indexOf(row), col: field === 'gross' ? 1 : 2, field }, copy);
      }
    }
  }
  return null;
}

export interface FieldTruckCardView {
  /** 'off' ＝線が切れた・刻み未設定（数を見せない）。'block' ＝打ちかけの格がある。'fail' ＝入らなかった（もう一度押せる） */
  tone: 'off' | 'zero' | 'moving' | 'reserved' | 'taken' | 'noRow' | 'ready' | 'block' | 'fail';
  value: string;
  /** 上の段（行き先・状態）15 字 */
  to: string;
  /** 下の段（次にどうするか）12.5 字 */
  hint: string;
  pressable: boolean;
  /** 予約の残りの棒（％）。予約の時だけ */
  leftPct?: number;
}

export interface FieldTruckCardState {
  /** ダスト・重量引に打ちかけがある（読み値で消さない） */
  blocked?: boolean;
  /** この読み値を入れようとして入らなかった */
  failed?: boolean;
  /** 予約の残り秒 */
  leftSec?: number;
  /** 入れた格の呼び名（別の端末が取ったなら無し） */
  takenAt?: string | null;
  /** 予約が時間切れで消えた直後 */
  ended?: boolean;
}

/** 札は開いても閉じても同じ大きさで中身だけ替わる（裁定 111）。targetLabel は「1 行目 総重量」 */
export function fieldTruckCardView(
  band: TruckBand, targetLabel: string | null, state: FieldTruckCardState,
  copy: Pick<FieldCopy, 'truckOffline' | 'truckOfflineB' | 'truckWait' | 'truckWaitB0' | 'truckTaken' | 'truckTakenTo' | 'truckTakenB' | 'truckNoRow' | 'truckNoRowB' | 'truckPress' | 'truckMovingB' | 'truckReserving' | 'truckWaitB' | 'truckBlock' | 'truckBlockB' | 'truckFail' | 'truckFailB' | 'truckReserveEnd'>,
): FieldTruckCardView {
  const arrow = `→ ${targetLabel ?? ''}`;
  const value = band.text ?? '';
  if (band.kind === 'hidden' || band.kind === 'offline' || band.kind === 'stepUnset') {
    return { tone: 'off', value: '—', to: copy.truckOffline, hint: copy.truckOfflineB, pressable: false };
  }
  if (band.kind === 'zero') return { tone: 'zero', value: value || '0', to: copy.truckWait, hint: copy.truckWaitB0, pressable: false };
  if (state.blocked) return { tone: 'block', value, to: copy.truckBlock, hint: copy.truckBlockB, pressable: false };
  switch (band.kind) {
    case 'reserved': {
      const left = Math.max(state.leftSec ?? 0, 0);
      return { tone: 'reserved', value, to: fieldText(copy.truckReserving, { s: left }), hint: copy.truckWaitB, pressable: true, leftPct: (left / (RESERVE_TIMEOUT_MS / 1000)) * 100 };
    }
    case 'moving':
      return targetLabel
        ? { tone: 'moving', value, to: arrow, hint: state.ended ? copy.truckReserveEnd : copy.truckMovingB, pressable: true }
        : { tone: 'noRow', value, to: copy.truckNoRow, hint: copy.truckNoRowB, pressable: false };
    case 'taken':
      return { tone: 'taken', value, to: state.takenAt ? fieldText(copy.truckTakenTo, { w: state.takenAt }) : copy.truckTaken, hint: copy.truckTakenB, pressable: false };
    case 'noRow': return { tone: 'noRow', value, to: copy.truckNoRow, hint: copy.truckNoRowB, pressable: false };
    case 'ready':
      if (state.failed) return { tone: 'fail', value, to: copy.truckFail, hint: copy.truckFailB, pressable: true };
      return { tone: 'ready', value, to: arrow, hint: state.ended ? copy.truckReserveEnd : copy.truckPress, pressable: true };
    // 直前・揺れの値（大秤データ活用 第 1・2 条）は PC の開単頁だけ。外場は truckBand に recentOn を渡さないので来ない —— 来ても押させない
    // 同じ計量（裁定 313）も PC の開単頁だけ。外場は truckBand に最後の値を渡さないので来ない
    // 小秤の単を乱さない層（軽い値・車待ち・別のタブ・ありえない値）も PC の開単頁だけ（scaleTruckQuiet・外場は掛けない）
    case 'justLeft':
    case 'swing':
    case 'sameWeigh':
    case 'light':
    case 'waitTruck':
    case 'other':
    case 'otherHint':
    case 'impossible':
    case 'again':
      return { tone: 'zero', value: value || '0', to: copy.truckWait, hint: copy.truckWaitB0, pressable: false };
  }
}

/** 「上の皮重と同じ」の釦の字 */
export function fieldCopyUpLabel(text: string, value: number): string {
  return `${text} ${formatScaleKg(value)}`;
}
