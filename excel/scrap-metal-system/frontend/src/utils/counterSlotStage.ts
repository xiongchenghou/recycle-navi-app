import { SLOT_TIMING, slotIsReach, slotResultCue, type SlotResult, type SlotSymbol, type SlotTier } from './counterSlot';

/**
 * 全屏のスロット頁の判断（大王 2026-11-07「照草稿全做」・D 草稿 Kxt825）。画面は並べるだけ。
 * 🔴 拆単の頁は別の機械（CounterSlotLive）のまま。ここの判断は通らない。
 */

/** 明細が届いた／PC が放した後、転びを待つ上限 */
export const SLOT_STAGE_CAP_MS = 8000;

/** 結果の声の長さ（録音の実測・日英の長いほうを丸めた）。声を言い切らせる */
const RESULT_VOICE_MS: Record<ReturnType<typeof slotResultCue>, number> = {
  slot_start: 0, slot_reach: 0, slot_details: 0,
  slot_cola_under: 1600, slot_cola_over: 2400, slot_normal: 3100,
  slot_miss_under: 1700, slot_miss_over: 2400, slot_miss_perk: 3500,
};

/** この客に機台を出してよいか。拆単は順番中も合流の署名し直しも対象外（飲み物の頁に機会がある・裁定 194⑧） */
export function slotStageEligible(i: { show: boolean; sale: boolean; splitTurn: unknown; splitResign: boolean }): boolean {
  return i.show && !i.sale && !i.splitTurn && !i.splitResign;
}

/**
 * いま全屏の機台を出すか。
 * <ul>
 *   <li>明細がまだ＝機台</li>
 *   <li>明細が届いた: 回していなければ即座に明細（機会は確定の後へ）・回していれば転び終わるまで（上限 8 秒）</li>
 *   <li>確定の後: 確定の時に遊んでいなかった客だけ機台へ戻る。「明細を見る」の間は明細</li>
 * </ul>
 */
export function slotStageOn(i: {
  pageStateCurrent: boolean; step: string; eligible: boolean; detailsReady: boolean; awaitingPc: boolean;
  spinning: boolean; capped: boolean; afterHere: boolean; viewingDetails: boolean;
}): boolean {
  if (!i.pageStateCurrent || i.step !== 'DETAILS' || !i.eligible) return false;
  if (i.awaitingPc) return i.afterHere && !i.viewingDetails;
  if (!i.detailsReady) return true;
  return i.spinning && !i.capped;
}

/** 確定の時に機台へ戻す客か。1 伝票 1 回なので遊んだ客は明細に留まる */
export function slotReturnsAfterConfirm(i: { eligible: boolean; played: boolean }): boolean {
  return i.eligible && !i.played;
}

/**
 * 確定の後、機台へ戻ってよいか。10 万以上の特典の客は盆が先（大王問答卡「先特典盆再老虎机」）で、選び終わるか時間切れで帯へ下りてから。
 * 盆を取っている間（phase が null）も待つ。盆が空・取れないと tier は special でなくなる（飲み物の帯へ退くので待たない）
 */
export function slotAfterPerkDone(tier: string, phase: string | null): boolean {
  return tier !== 'special' || phase === 'band';
}

/** 拉杆から、頁を替えてよくなるまで（結果の声を言い切るまで） */
export function slotHoldEndMs(targets: readonly SlotSymbol[], result: SlotResult, tier: SlotTier): number {
  const { goMs, stopMs, reachStopMs, resultCueDelayMs, restAfterMs } = SLOT_TIMING;
  const stop2 = slotIsReach(targets) ? goMs + stopMs[1] + reachStopMs : goMs + stopMs[2];
  const win = result !== 'NONE';
  const voice = (win ? resultCueDelayMs.win : resultCueDelayMs.miss) + RESULT_VOICE_MS[slotResultCue(tier, result)];
  return stop2 + Math.max(win ? restAfterMs.win : restAfterMs.miss, voice);
}

/** PC が放したとき「ありがとう」を出すまで待つ時間。🔴 上限で必ず切る（営業を止めない） */
export function slotEndDelayMs(busyUntil: number | null, now: number): number {
  if (busyUntil == null) return 0;
  return Math.min(SLOT_STAGE_CAP_MS, Math.max(0, busyUntil - now));
}

/** 機台に入った時に案内の声（slot_start）を言うか。確定の直後はお礼・飲み物の声を切らない */
export function slotVoiceOnEnter(i: { phase: string; after: boolean; pageCue: string | null }): boolean {
  return i.phase === 'ready' && !(i.after && i.pageCue != null);
}

/** 看板の字の段（席は固定で字だけ縮める・裁定 111） */
export function slotSignLen(text: string): 's' | 'm' | 'l' {
  return text.length > 16 ? 'l' : text.length > 11 ? 'm' : 's';
}
