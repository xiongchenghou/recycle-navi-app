import type { FieldLaunchExtra } from '../field/realFieldLaunch';
import type { FieldReturnCell, FieldReturnMark, FieldWorkRef, SlipFormItem, SlipStatus, SlipTabState } from '../types';
import { FIELD_ROW_KEY_PREFIX, fieldRowKey, type FieldReadingPatch } from './fieldOrderTabs';

/**
 * 内場側の外場上線前 3 口（後端 FieldLaunchController・規約 field-launch/1・D 草稿 v1 大王 10-18 全批）。
 * 外場メモは見るだけ（伝票に刷らない・備考へ写さない）／「↩ 外場へ戻す」と「戻すを取り消す」／初回印刷で外場を閉じる。
 * 判断はここに集める（画面の JSX に条件を埋めない）。
 */
export const FIELD_LAUNCH_WIRE = 'field-launch/1';
export type { FieldLaunchExtra };

/** 返事の形が違えば落とす（旧い後端・別の口の返事を事実として使わない） */
export function decodeFieldLaunchReply(data: unknown, kind: string): Record<string, unknown> {
  const parsed = typeof data === 'string' ? (() => { try { return JSON.parse(data) as unknown; } catch { return null; } })() : data;
  const r = parsed as { wireVersion?: unknown; kind?: unknown; result?: unknown } | null;
  if (!r || r.wireVersion !== FIELD_LAUNCH_WIRE || r.kind !== kind || typeof r.result !== 'object' || r.result === null) {
    throw new Error('FIELD_LAUNCH_INVALID');
  }
  return r.result as Record<string, unknown>;
}

/**
 * 後端の付帯事実 → タブの外場札に持つ分。
 * 印刷済みは一度付いたら戻らない（後端も消さない）ので、返事に無くても札の印刷時刻は消さない
 * —— 伝えた直後の読み違いで「未伝達」に戻り、毎回伝え直すのを防ぐ。
 */
export function fieldWorkPatchOf(extra: FieldLaunchExtra): Partial<FieldWorkRef> {
  const resent = !extra.returned && extra.lastReturn?.endedKind === 'RESENT' ? extra.lastReturn.endedAtMs : null;
  return {
    remark: extra.remark?.text ?? null,
    returnedAt: extra.returned?.returnedAtMs ?? null,
    resentAt: resent,
    returnFieldTouched: extra.returned?.fieldTouched === true,
    fieldSent: extra.fieldStatus === 'complete',
    ...(extra.printed ? { printedAt: extra.printed.printedAtMs } : {}),
  };
}

/**
 * 付帯事実を読み直したときの札の更新。戻しが閉じて普通に戻った（取り消し・別の PC から）・新しい戻しが始まった
 * （別の PC から戻した）・見ていない間に戻しから再送信までが終わった（前の周と違う再送信）ときは、
 * 前の戻しの「変更 N か所」と黄色の印を捨てる —— 次の戻しへ持ち越さない。
 * 読取の合流より先に呼ぶ（useFieldOrderTabs）ので、捨てた後に今回の戻しの変更が数え直される
 */
export function fieldWorkSyncPatchOf(field: FieldWorkRef, extra: FieldLaunchExtra): Partial<FieldWorkRef> {
  const patch = fieldWorkPatchOf(extra);
  const freshReturn = patch.returnedAt != null && patch.returnedAt !== field.returnedAt;
  const missedReturn = patch.returnedAt == null && field.returnedAt == null && patch.resentAt != null && patch.resentAt !== field.resentAt;
  const settled = patch.returnedAt == null && patch.resentAt == null;
  // 「取り消しが届かなかった」は、その戻しが閉じた・新しい戻しになったら消す（次の戻しへ赤を持ち越さない）
  const failure = patch.returnedAt == null || freshReturn ? { cancelReturnFailed: null } : {};
  // PC から回した来場は、外場が変えた欄を印刷まで黄色で残す（裁定 131③）—— もう一度回しても前の周の印を捨てない（裁定 147）
  if (field.origin === 'PC') return { ...patch, ...failure };
  return freshReturn || missedReturn || settled ? { ...patch, ...failure, changesSinceReturn: 0, returnMarks: undefined } : { ...patch, ...failure };
}

export type FieldBandState = 'normal' | 'returned' | 'resent' | 'printed';

export const printedStatus = (s: SlipStatus | undefined) => s === 'PRINTED' || s === 'LEDGER_CONFIRMED' || s === 'VOID';

/** 帯の 4 つの姿（草稿 v1: 通常／戻した（橙）／再送信（淡緑）／印刷済（灰）） */
export function fieldBandStateOf(field: FieldWorkRef, slipStatus: SlipStatus | undefined): FieldBandState {
  if (field.printedAt != null || printedStatus(slipStatus)) return 'printed';
  if (field.returnedAt != null) return 'returned';
  if (field.resentAt != null) return 'resent';
  return 'normal';
}

/**
 * 外場へ戻してある間は明細を直さず、保存・印刷を止める（出口は「戻すを取り消す」・大王 10-18 Q1）。
 * PC から回した来場は戻しても止めない（PC は直せる・印刷できる・書き戻しも続ける —— 最初に回したときと同じ・裁定 131③／147）
 */
export function isFieldReturned(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null): boolean {
  const f = tab?.fieldWork;
  return !!f && f.origin !== 'PC' && f.discardedAt === undefined && fieldBandStateOf(f, tab?.slipStatus) === 'returned';
}

/**
 * 伝票の印刷（mark-printed）に乗せる外場の来場（裁定 116・大王 2026-10-30「内场印完记完，外场还能改」）。
 * 戻し中の強制印刷だけでなく普通の印刷でも付ける —— 同じ往復で外場が閉じる（後端も結ばれた来場を自分で閉じる・これは二重の備え）。
 * 外場が消した来場・来場の無いタブは null。seen は戻し中の強制印刷だけ（V164）
 */
export function fieldWorkToMarkOnPrint(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null): { workId: string; seen: { epoch: number; seq: number } | null } | null {
  const f = tab?.fieldWork;
  if (!f || f.discardedAt !== undefined) return null;
  return { workId: f.workId, seen: isFieldReturned(tab) ? f.forcedSeen ?? null : null };
}

/** 外場の口へ続けてつながらない長さの境（D 草稿 v2 b: 連続 15 秒） */
export const FIELD_UNREACHABLE_MS = 15000;

/**
 * 戻してあるのに取り消せない姿。ended＝外場がもう終わっていた（帯の字だけ変わる・赤い釦は同じ）／
 * editing＝外場が戻した単を直し始めた（取り消させない・帯は橙のまま・出口は外場の再送信か強制印刷・大王 10-22）
 */
export type FieldReturnStuck = 'unreachable' | 'ended' | 'editing';

/**
 * 戻してあるのに「戻すを取り消す」が届かない（D 草稿 v2 b・大王 10-19）: 取り消しが一度でも失敗した（理由を問わず）、
 * または外場の口へ 15 秒続けてつながらない。このときだけ赤い「署名なしで強制印刷」を出す（宁可错也不能挡营业・裁定 92）。
 * 後端そのものが落ちているときは伝票も刷れないので、ここでは扱わない
 */
export function fieldReturnStuckOf(
  tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null,
  unreachableMs: number,
): FieldReturnStuck | null {
  if (!isFieldReturned(tab)) return null;
  // もう強制印刷した（紙は出ている）。印刷済みの記録だけが後端へ届かなかった —— 赤い釦をまた出すと 2 枚目が刷れてしまう（T 実測 10-19）
  if (tab!.fieldWork!.forcedWhileReturnedAt != null) return null;
  const failed = tab!.fieldWork!.cancelReturnFailed;
  if (failed?.ended) return 'ended';
  if (tab!.fieldWork!.returnFieldTouched) return 'editing';
  return failed || unreachableMs >= FIELD_UNREACHABLE_MS ? 'unreachable' : null;
}

/**
 * 帯の姿（草稿 v1 の 4 つ＋v2 の 3 つ）:
 * stuck＝戻し中で取り消しが届かない（赤）／forcedPending＝戻し中に強制印刷した・外場へまだ伝わっていない（赤）／
 * forcedPrinted＝戻し中に強制印刷した・外場へ伝わった（灰に一行足す）
 */
export type FieldBandFace = FieldBandState | 'stuck' | 'forcedPending' | 'forcedPrinted';

export function fieldBandFaceOf(
  tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus },
  stuck: FieldReturnStuck | null,
): FieldBandFace {
  const f = tab.fieldWork!;
  const state = fieldBandStateOf(f, tab.slipStatus);
  if (f.forcedWhileReturnedAt != null && state === 'printed') {
    return f.printedAt == null && f.printMarkGiveUp !== true ? 'forcedPending' : 'forcedPrinted';
  }
  // 刷ったが伝票の「印刷済み」が後端へ届かなかった（戻しのまま）—— 外場へもまだ伝わっていないので同じ赤
  if (f.forcedWhileReturnedAt != null && state === 'returned') return 'forcedPending';
  // 外場が直している最中は赤くしない（外場は仕事をしている）。取り消せないだけ —— 帯の橙の中に理由と強制印刷を出す
  return stuck && stuck !== 'editing' ? 'stuck' : state;
}

/** 線に「↩ 外場へ戻す」を出すか。印刷済み（普通・戻し中に強制印刷して伝わった）は戻せない —— 釦を出さず title で理由を言う（大王 10-22） */
export function fieldBandOffersReturn(face: FieldBandFace): boolean {
  return face !== 'printed' && face !== 'forcedPrinted';
}

/**
 * 表単カードの最上段に外場の線が出るか。出る単だけ名刺の行を詰める（locked-customer.css の --field）。
 * 外場で消された単も同じ場所に赤い帯を出す（線を消して下を動かさない・D 草稿 v5 ③・裁定 111）
 */
export function fieldTopLineShown(tab: { fieldWork?: FieldWorkRef }): boolean {
  return tab.fieldWork != null && tab.fieldWork.origin !== 'PC';
}

/**
 * 戻し中に強制印刷した後の控え（帯・タブ札の d/e 用）。伝える前に画面を閉じても後端が伝える（mark-printed に fieldWorkId）。
 * mark は mark-printed の札: MARKED＝後端が外場を閉じた（印刷済み・戻しも終わり）／FINAL＝もう伝えられない（諦める）／
 * FAILED・無し＝まだ（notifyFieldPrinted と 15 秒の取り直しが伝える）
 */
export function forcedWhileReturnedPatch(at: number, by: string | null, mark?: 'MARKED' | 'FINAL' | 'FAILED' | null): Partial<FieldWorkRef> {
  return {
    forcedWhileReturnedAt: at, forcedWhileReturnedBy: by, cancelReturnFailed: null,
    ...(mark === 'MARKED' ? { printedAt: at, returnedAt: null, returnMarks: undefined } : {}),
    ...(mark === 'FINAL' ? { printMarkGiveUp: true } : {}),
  };
}

/**
 * 戻し中に強制印刷して紙は出たが、伝票の「印刷済み」（/slips mark-printed）が後端へ届かなかった。
 * このとき出口は「印刷済みを送り直す」だけ（もう一度刷らせない・T 実測 10-19 C）
 */
export function fieldForcedMarkUnsent(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null): boolean {
  return isFieldReturned(tab) && tab!.fieldWork!.forcedWhileReturnedAt != null;
}

/** 「↩ 外場へ戻す」を出せるか（印刷済み・外場で削除のタブは出さない／押せない） */
export function canReturnToField(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus }): boolean {
  const f = tab.fieldWork;
  return !!f && f.origin !== 'PC' && f.discardedAt === undefined && ['normal', 'resent'].includes(fieldBandStateOf(f, tab.slipStatus));
}

/**
 * 外場の変化を「戻してから外場が変えた」として残すか: 戻してある間と、外場が送り直した後（印刷するまで）。
 * 印刷済み・外場で削除・戻していないタブは残さない（普段の外場の入力は黄色にしない）
 */
export function tracksReturnChanges(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null): boolean {
  const f = tab?.fieldWork;
  if (!f) return false;
  // PC から回した来場: 外場が変えた欄は外された後も印刷まで黄色で残す（回した瞬間から外場が書く）
  if (f.origin === 'PC') return f.printedAt == null && !printedStatus(tab?.slipStatus);
  if (f.discardedAt !== undefined) return false;
  const state = fieldBandStateOf(f, tab?.slipStatus);
  return state === 'returned' || state === 'resent';
}

/** 1 つの読取の前回値→今回値で、外場が変えた欄。前回値が無ければ外場が足した行 */
function returnMarkOf(p: FieldReadingPatch): FieldReturnMark {
  const was = p.prev;
  if (!was) return { row: 'added' };
  const cells: FieldReturnCell[] = [];
  // 同じ商品で品名だけ埋まった（商品目録が後から届いた）のは外場の変更ではない
  if (was.productId !== p.productId) cells.push('product');
  if (was.gross !== p.gross) cells.push('gross');
  if ((was.tare ?? '0') !== (p.tare ?? '0')) cells.push('tare');
  if ((was.dustRate ?? '0') !== (p.dustRate ?? '0')) cells.push('dust');
  if (was.deduction !== p.deduction) cells.push('deduction');
  return { cells };
}

/**
 * 戻してからの変化を足し込む。同じ欄が何度変わっても 1 つ。足した行は後で直しても「追加」のまま、
 * 消えた行は「削除」（消えた後にまた来たら、変わった行として全部の欄を印す）
 */
export function mergeReturnMarks(
  prev: Record<string, FieldReturnMark> | undefined,
  patches: FieldReadingPatch[],
  removedReadingIds: string[],
): Record<string, FieldReturnMark> | undefined {
  const out: Record<string, FieldReturnMark> = { ...(prev ?? {}) };
  for (const p of patches) {
    const key = fieldRowKey(p.readingId);
    const before = out[key];
    const mark = returnMarkOf(p);
    if (before?.row === 'added') continue;
    if (before?.row === 'removed' || mark.row === 'added') {
      out[key] = before?.row === 'removed' ? { cells: ['product', 'gross', 'tare', 'dust', 'deduction'] } : mark;
      continue;
    }
    const cells = [...new Set([...(before?.cells ?? []), ...(mark.cells ?? [])])];
    if (cells.length > 0) out[key] = { cells };
  }
  for (const id of removedReadingIds) out[fieldRowKey(id)] = { row: 'removed' };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 明細の 1 欄の見た目（黄色の地を付ける欄）。正味は重量が、単価は品名が変わったら一緒に印す */
export type FieldReturnFaceCell = FieldReturnCell | 'net' | 'price';
export type FieldReturnFace = { cells: ReadonlySet<FieldReturnFaceCell>; label: 'changed' | 'added' | 'removed' };
const ALL_FACE_CELLS: FieldReturnFaceCell[] = ['product', 'gross', 'tare', 'dust', 'deduction', 'net', 'price'];

/** 明細の 1 行を「外場が変更」で印すか（印す欄と札の言葉）。印刷・戻すを取り消すの後は出さない */
export function fieldReturnFaceOf(
  tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null,
  clientItemKey: string | undefined,
): FieldReturnFace | null {
  if (!clientItemKey || !tracksReturnChanges(tab)) return null;
  const mark = tab?.fieldWork?.returnMarks?.[clientItemKey];
  if (!mark) return null;
  if (mark.row) return { cells: new Set(ALL_FACE_CELLS), label: mark.row };
  const cells = new Set<FieldReturnFaceCell>(mark.cells ?? []);
  if (cells.size === 0) return null;
  if (['gross', 'tare', 'dust', 'deduction'].some((c) => cells.has(c as FieldReturnCell))) cells.add('net');
  if (cells.has('product')) cells.add('price');
  return { cells, label: 'changed' };
}

/** 札（「外場が変更」等）を置く欄: その行で最初に印した欄 1 つだけ（草稿 v1 ⑤） */
export function fieldReturnLabelCell(face: FieldReturnFace): FieldReturnFaceCell {
  return ALL_FACE_CELLS.find((c) => face.cells.has(c)) ?? 'product';
}

/** 後端の誤り札（{error:{code}}）。axios の誤りから取り出す */
export function fieldLaunchErrorCode(error: unknown): string | undefined {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  const parsed = typeof data === 'string' ? (() => { try { return JSON.parse(data) as unknown; } catch { return null; } })() : data;
  const code = (parsed as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === 'string' ? code : undefined;
}

/** 印刷済みを外場へ伝える必要があるか（初回印刷の後・まだ伝わっていない・外場で削除されていない） */
export function needsFieldPrintMark(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus; savedSlipId?: number | null }): boolean {
  const f = tab.fieldWork;
  return !!f && f.discardedAt === undefined && f.printedAt == null && f.printMarkGiveUp !== true
    && (tab.slipStatus === 'PRINTED' || tab.slipStatus === 'LEDGER_CONFIRMED') && typeof tab.savedSlipId === 'number';
}

export type FieldPrintMarkOutcome = { kind: 'marked'; printedAt: number } | { kind: 'final' } | { kind: 'retry' };

/**
 * 初回印刷を外場へ。印刷そのものは止めない（失敗しても紙は出ている）—— 結果だけ返し、呼び手が札に残す。
 * ALREADY_FINAL（外場で削除・管理者終了）と SLIP_NOT_FOUND は何度押しても同じなので、もう試さない。
 */
export async function markFieldWorkPrinted(
  api: { markPrinted: (device: string, work: string, slipId: number) => Promise<FieldLaunchExtra> },
  device: string,
  workId: string,
  slipId: number,
  now: () => number = Date.now,
): Promise<FieldPrintMarkOutcome> {
  try {
    const extra = await api.markPrinted(device, workId, slipId);
    return { kind: 'marked', printedAt: extra.printed?.printedAtMs ?? now() };
  } catch (error) {
    const code = fieldLaunchErrorCode(error);
    if (code === 'ALREADY_FINAL' || code === 'SLIP_NOT_FOUND') return { kind: 'final' };
    return { kind: 'retry' };
  }
}

/** HH:mm（JST） */
export function fieldClock(ms: number | null | undefined): string {
  if (ms == null) return '';
  return new Date(ms + 9 * 3600_000).toISOString().slice(11, 16);
}

// ── 外場で削除された来場（D 草稿 v5 ③・大王 10-23 選 B） ──

/** extras の「消した事実」→ 時刻と名。消していない・旧い後端は null */
export function fieldDeletionOf(extra: FieldLaunchExtra): { at: number; by: string | null } | null {
  const d = extra.deleted;
  return d && typeof d.atMs === 'number' ? { at: d.atMs, by: typeof d.by === 'string' && d.by.trim() ? d.by : null } : null;
}

/**
 * この PC がタブに手を入れたか（D 草稿 v5 ③）。入れていなければ外場が消したとき黙って閉じて青い一行だけ、
 * 入れていれば赤い帯で残す（入力は消さない）。手の跡: 顧客・備考・保存した・外場の値と違う手直し・外場の行の横取り・PC で足した行
 */
export function pcTouchedFieldTab(
  tab: Pick<SlipTabState, 'customerId' | 'customerName' | 'remarks' | 'savedSlipId' | 'items' | 'fieldWork'>,
  /** 外場の行が同期の置いたままか（`fieldRowAsPlaced`）。渡さなければ外場の行は全部「触った」側 */
  fieldRowAsPlaced: (item: SlipFormItem) => boolean = () => false,
): boolean {
  const f = tab.fieldWork;
  if (tab.customerId != null || tab.customerName.trim() !== '' || tab.remarks.trim() !== '' || tab.savedSlipId != null) return true;
  if ((f?.conflicts ?? 0) > 0 || (f?.overrides?.length ?? 0) > 0) return true;
  return tab.items.some((i) => {
    const price = (i.unitPrice ?? '').trim();
    if (!(i.clientItemKey ?? '').startsWith(FIELD_ROW_KEY_PREFIX)) return i.productName.trim() !== '' || i.grossWeight.trim() !== '' || price !== '';
    return !fieldRowAsPlaced(i);
  });
}

/** 外場で消された来場のタブ: 印刷できない（出口は「この札を閉じる」・D 草稿 v5 ③）。もう刷った伝票は別（再印刷はロック側） */
export function isFieldDeleted(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null): boolean {
  const f = tab?.fieldWork;
  // PC から回した来場は外場が外しても伝票は PC のもの —— 印刷を止めない
  return !!f && f.origin !== 'PC' && f.discardedAt !== undefined && f.printedAt == null && !printedStatus(tab?.slipStatus);
}
