import { fieldSharedWorkApi } from '../api/fieldSharedWork';
import type { FieldLaunchExtra } from '../field/realFieldLaunch';
import type { FieldWorkRef, SlipStatus } from '../types';
import { printedStatus } from './fieldLaunch';

/**
 * 外場へ戻したままの札を PC で閉じる（大王 2026-10-24 問答卡「关时问一句」）。
 * ①「外場へ戻したまま閉じる」: 外場は直して送れる。送り直したらこの PC にもう一度開く（閉じた札は普段は蘇らせないので、ここで覚えておく）
 * ②「この来場を終わらせる」: 後端の office-close で作業を閉じ、外場には「内場で N を閉じました」
 * ①で閉じた後に外場が消したら、開単頁に浮いた一行とチン 1 回（問答卡「开单页弹提示」）。
 * 覚えるのはこの PC のブラウザだけ（localStorage・別の PC の札は別に開く）。
 */

/**
 * 閉じるときに①②を聞く札か: 外場へ戻してあり、外場で消されておらず、まだ刷っていない。
 * PC から回した来場をもう一度回したもの（裁定 147）は入らない —— 最初に回したときと同じ閉じ方（伝票は PC のもの）
 */
export function isReturnedFieldTab(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus } | undefined | null): boolean {
  const f = tab?.fieldWork;
  return !!f && f.origin !== 'PC' && f.returnedAt != null && f.discardedAt === undefined && f.printedAt == null && !printedStatus(tab?.slipStatus);
}

/**
 * 普通の外場の札（戻していない）を閉じるときに「この来場を終わらせる／残して閉じる」を聞くか（大王問答卡「关闭时问一句」・裁定 145〔仮番〕）。
 * 刷った・伝票を保存した札は聞かない —— 後端が伝票付きの来場を終わらせない（WORK_HAS_ASSOCIATIONS）うえ、
 * 保存した伝票を交易履歴で作廃すれば来場もそこで終わる。外場が消した札・戻した札（128 の一問）も対象外。
 * PC から回した来場は、外場へもう一度回した後（returnedAt あり・裁定 147〔仮番〕）も PC を止めず 128 の一問の対象でもないので、ここで聞く（黙って閉じない）。
 */
export function asksToEndFieldWorkOnClose(tab: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus; savedSlipId?: number | null } | undefined | null): boolean {
  const f = tab?.fieldWork;
  return !!f && (f.returnedAt == null || f.origin === 'PC') && f.discardedAt === undefined && f.printedAt == null && !printedStatus(tab?.slipStatus) && tab?.savedSlipId == null;
}

export type ParkedFieldWork = { workId: string; shiftId: string; plateNo: string; at: number };
export type ParkedStore = Record<string, ParkedFieldWork>;
const STORE_KEY = 'field-parked/1';
/** 何日も残さない（戻したまま放っておかれた札は 2 日で忘れる・外場の来場はその日限り） */
const MAX_AGE_MS = 2 * 24 * 3600_000;

export function loadParked(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage, now = Date.now()): ParkedStore {
  try {
    const raw = storage?.getItem(STORE_KEY) ?? null;
    const v = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: ParkedStore = {};
    for (const [id, p] of Object.entries(v as Record<string, Partial<ParkedFieldWork>>)) {
      if (p && p.workId === id && typeof p.shiftId === 'string' && typeof p.plateNo === 'string' && typeof p.at === 'number' && now - p.at < MAX_AGE_MS) out[id] = p as ParkedFieldWork;
    }
    return out;
  } catch {
    return {};
  }
}
function saveParked(store: ParkedStore, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage) {
  try { storage?.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* 覚えられなくても閉じる（営業を止めない） */ }
}
export function parkFieldWork(p: ParkedFieldWork, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage): void {
  saveParked({ ...loadParked(storage, p.at), [p.workId]: p }, storage);
}
export function unparkFieldWork(workId: string, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage, now = Date.now()): void {
  const store = loadParked(storage, now);
  if (!(workId in store)) return;
  delete store[workId];
  saveParked(store, storage);
}

/**
 * 戻したまま閉じた札の今: wait＝まだ外場で直している / resent＝外場が送り直した（もう一度開く） /
 * deleted＝外場が消した（浮いた一行＋チン） / gone＝それ以外で終わった（刷った・内場が閉じた・取り消した）＝黙って忘れる
 */
export type ParkedOutcome = 'wait' | 'resent' | 'deleted' | 'gone';
export function parkedOutcomeOf(extra: Pick<FieldLaunchExtra, 'lifecycle' | 'returned' | 'lastReturn' | 'printed' | 'deleted'>): ParkedOutcome {
  if (extra.lifecycle === 'final' || extra.printed) return extra.deleted?.kind === 'FIELD' && !extra.printed ? 'deleted' : 'gone';
  if (extra.returned) return 'wait';
  return extra.lastReturn?.endedKind === 'RESENT' ? 'resent' : 'gone';
}

/**
 * ②「この来場を終わらせる」の結果: ended＝終わった（外場が先に消した・同じ口の再試行も含む）/ hasSlip＝伝票に結び付いている /
 * notReturned＝外場がもう送り直した（閉じずに中身を見る）/ failed＝通信など
 */
export type OfficeCloseOutcome = 'ended' | 'hasSlip' | 'notReturned' | 'failed';
export async function officeCloseFieldWork(
  deviceKey: string,
  workId: string,
  api: Pick<typeof fieldSharedWorkApi, 'officeClose'> = fieldSharedWorkApi,
  open = false,
): Promise<OfficeCloseOutcome> {
  try {
    await (open ? api.officeClose(deviceKey, workId, true) : api.officeClose(deviceKey, workId));
    return 'ended';
  } catch (error) {
    const code = (error as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code;
    if (code === 'ALREADY_FINAL') return 'ended';
    if (code === 'WORK_HAS_ASSOCIATIONS') return 'hasSlip';
    if (code === 'NOT_RETURNED') return 'notReturned';
    return 'failed';
  }
}
