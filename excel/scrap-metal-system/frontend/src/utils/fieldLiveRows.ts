import type { FieldWorkRef } from '../types';
import type { FieldSnapshot } from './fieldSharedWorkSnapshot';
import { fieldRowKey, type FieldCell } from './fieldOrderTabs';

/**
 * 外場と PC が同じ来場を同時に触るときの「いま誰がどの行を入力中か」「どの欄が今変わったか」（D 草稿 v5 ⑧・大王 10-18「按这个开工」）。
 *
 * - 入力中: 外場の端末がその行の租約（lease・60 秒・入力中は更新し続ける）を持っている間。PC ではその行だけ灰色にして
 *   「● 外場が入力中」の札を出し、入力欄を閉じる。外場が行を離れれば（release）次の変化待ちで消え、端末が落ちても
 *   租約の期限で消える（ここで期限を見る）。
 * - 変更: 外場の値で PC の欄を書き換えた瞬間から 2.4 秒、その欄を黄色く光らせる。
 *
 * 🔴 宁可错也不能挡营业: 札を押せば、その行はこの PC で直せるようになる（overrides）。外場の値とは食い違い得るが、
 *    外場の値は操作員が触った欄を上書きしない（mergeFieldReadings）ので、PC の手直しが黙って消えることはない。
 */
export const FIELD_CHANGE_MS = 2400;
/** 租約の持ち主のうち外場の端末（後端 TypedSharedWorkService が書く holderRef）。PC 自身の租約は「入力中」に数えない */
const FIELD_HOLDER = '現場';

/**
 * fence は租約の世代（後端 TypedSharedWorkService: acquire / release / revoke で 1 進み、renew では変わらない）。
 * 札（overrides）はこの世代に結ぶ —— 長ポーリングは最新の snapshot しか見ないので、外場が離して同じ行を取り直しても
 * 「入力中の行の集合」は同じに見える。世代で見分けないと、新しい入力が灰色にならない（#913 査読）
 */
export type FieldBusyLine = { lineId: string; readingIds: string[]; until: number; fence: number };
export type FieldOverride = { key: string; fence: number };

/**
 * 外場がもう入力していない行か: 来場を送信済み（fieldPart complete）か、行の読取が全部記録済み。
 * 🔴 外場は記録（completeReading）・送信（markFieldPartCompleted）の後も租約を離さず、60 秒の期限まで残る（本番 10-25・445 赤釜）ので、
 *    租約は「入力中」の証拠にならない。入力中の判定（fieldBusyLinesOf）と書き戻しの取り上げ（useFieldWriteBack）がこの 1 つを共有する
 */
export function fieldLineSettled(snap: FieldSnapshot, lineId: string): boolean {
  if (snap.fieldState?.fieldPart?.status === 'complete') return true;
  const sources = snap.readingSources.filter((s) => s.lineId === lineId);
  return sources.length > 0 && sources.every((s) => s.recordedSource);
}

/** snapshot の租約から、外場が入力中の行（と、その行に属する読取）を取り出す。期限は端末の時計へ直す */
export function fieldBusyLinesOf(snap: FieldSnapshot, nowMs: number): FieldBusyLine[] {
  // 🔴 札は飾り。租約が読めない形でも預填（品目・重量の取り込み）を止めない —— 読めなければ「誰も入力中でない」
  const r = snap.kernel?.result;
  const out: FieldBusyLine[] = [];
  if (!r || !Array.isArray(r.leases) || typeof r.leaseAsOfMs !== 'number') return out;
  for (const lease of r.leases) {
    if (!lease.held || lease.holderRef !== FIELD_HOLDER || lease.expiresAtMs === null) continue;
    const left = lease.expiresAtMs - r.leaseAsOfMs;
    if (left <= 0) continue;
    if (fieldLineSettled(snap, lease.lineId)) continue;
    const readingIds = snap.readingSources.filter((s) => s.lineId === lease.lineId).map((s) => s.readingId);
    // 世代が読めなければ 0（札は世代を区別できなくなるだけで、入力中の判定・預填は止めない）
    const fence = r.state?.lines?.[lease.lineId]?.fence;
    out.push({ lineId: lease.lineId, readingIds, until: nowMs + left, fence: typeof fence === 'number' ? fence : 0 });
  }
  return out;
}

export type FieldRowLive = { busy: boolean; changed: ReadonlySet<FieldCell> };
const NONE: FieldRowLive = { busy: false, changed: new Set() };

/** 明細の 1 行がいま「外場が入力中」か・どの欄が今変わったか。外場のタブでなければ・外場の行でなければ何も無い */
export function fieldRowLive(field: FieldWorkRef | undefined, clientItemKey: string | undefined, nowMs: number): FieldRowLive {
  if (!field || !clientItemKey || field.discardedAt !== undefined) return NONE;
  const line = busyLineOf(field, clientItemKey, nowMs);
  // 札は押したときの世代にだけ効く（外場が離して取り直した行はまた灰色）
  const busy = !!line && !(field.overrides ?? []).some((o) => o.key === clientItemKey && o.fence === line.fence);
  const cells = field.changedCells?.[clientItemKey];
  const changed = cells
    ? new Set((Object.entries(cells) as [FieldCell, number][]).filter(([, at]) => nowMs - at < FIELD_CHANGE_MS).map(([cell]) => cell))
    : NONE.changed;
  return busy || changed.size > 0 ? { busy, changed } : NONE;
}

/** その行の鍵を含む、いま有効な（期限前の）外場の租約。無ければ undefined */
export function busyLineOf(field: FieldWorkRef, clientItemKey: string, nowMs: number): FieldBusyLine | undefined {
  return (field.busy ?? []).find((b) => b.until > nowMs && b.readingIds.some((id) => fieldRowKey(id) === clientItemKey));
}

/**
 * 行末の「消去」を押せるか。外場が入力中の行は札を押すまで消させない —— 消した行は mergeFieldReadings が
 * 「操作員が消した」とみなして二度と戻さないので、外場がいま入れている読取が PC の伝票から黙って消える（#913 査読）
 */
export function fieldRowClearable(isLocked: boolean, live: FieldRowLive): boolean {
  return !isLocked && !live.busy;
}

/** 新しい租約の一覧に対して、まだ効く札だけを残す: 外場が離した行・世代（fence）が変わった行の札は捨てる */
export function liveFieldOverrides(overrides: FieldOverride[] | undefined, busy: FieldBusyLine[]): FieldOverride[] | undefined {
  const kept = (overrides ?? []).filter((o) => busy.some((b) => b.fence === o.fence && b.readingIds.some((id) => fieldRowKey(id) === o.key)));
  return kept.length > 0 ? kept : undefined;
}

/** 次に見た目が変わる時刻（入力中の期限切れ・光りの終わり）。無ければ null —— 画面はその時刻にだけ描き直す */
export function nextFieldLiveDeadline(field: FieldWorkRef | undefined, nowMs: number): number | null {
  if (!field) return null;
  let next: number | null = null;
  const take = (t: number) => { if (t > nowMs && (next === null || t < next)) next = t; };
  for (const b of field.busy ?? []) take(b.until);
  for (const cells of Object.values(field.changedCells ?? {})) {
    for (const at of Object.values(cells)) if (typeof at === 'number') take(at + FIELD_CHANGE_MS);
  }
  return next;
}

/**
 * 光り終わった欄を捨てて、新しく変わった欄を今の時刻で足す（古い記録が溜まらない）。
 * 期限は欄ごと —— 同じ行の別の欄が続けて変わっても、先に変わった欄は自分の時刻から数えて光り続ける（#913 査読）
 */
export function mergeChangedCells(
  prev: FieldWorkRef['changedCells'],
  fresh: Record<string, FieldCell[]>,
  nowMs: number,
): FieldWorkRef['changedCells'] {
  const out: NonNullable<FieldWorkRef['changedCells']> = {};
  for (const [key, cells] of Object.entries(prev ?? {})) {
    for (const [cell, at] of Object.entries(cells) as [FieldCell, number][]) {
      if (nowMs - at < FIELD_CHANGE_MS) (out[key] ??= {})[cell] = at;
    }
  }
  for (const [key, fields] of Object.entries(fresh)) for (const cell of fields) (out[key] ??= {})[cell] = nowMs;
  return Object.keys(out).length > 0 ? out : undefined;
}
