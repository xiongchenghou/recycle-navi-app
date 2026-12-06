import type { TranslationKey } from '../i18n/types';
import type { CounterPerkTier } from './counterPerk';
import type { CounterDrinkPay } from './counterDrinkPerk';
import type { SplitTurn } from './slipSplitTurn';
import { slotResultText, type SlotResult, type SlotTier } from './counterSlot';

/**
 * 拆単 B2-4b「署名のあとのスロット＋飲み物」の頁（裁定 194〔仮番〕⑧・大王 11-05 問答卡・D 草稿 E3ipruJw89xVgdVhZyt9hm）。
 * 判断は全部ここ（JSX に書かない）。
 *
 * <p>名義ごとに自分の金額で 1 回。第 1 位の頁は PC が次の受付へ移っても残る（第 1 位が終わるまで第 2 位は「次の方」へ進めない・
 * 大王「第 2 位多等 10〜20 秒」）。頁を出す出さないは入った瞬間に決めて、後から届いた答えで機械を出さない（裁定 111）。</p>
 */

/** 誰も触らないまま次へ進む（下の PR に計測の根拠。機械の 1 回＋結果の声で約 10 秒） */
export const SPLIT_DRINK_IDLE_MS = 60_000;
/** 手の合図は摇り終わるか、これだけ待ってから（機械より先に釦へ誘わない。機械の無い頁は最初から・裁定 3 からの偏離） */
export const SPLIT_DRINK_CUE_MS = 30_000;
/**
 * 10 万以上の外れ: 「残念！特典のお飲み物をお選びください」を言い終えてから特典を開く。
 * 実測: 結果から声まで 0.5 秒（SLOT_TIMING.resultCueDelayMs.miss）＋声 3.41 秒（slot_miss_perk-ja.mp3・en は 2.83）＝ 3.91 秒。
 * 草稿の提案 3 秒では語尾が特典の声に切られる。
 */
export const SPLIT_DRINK_TO_PERK_MS = 4_000;
/** 「次の方」に入った直後は釦が反応しない（前の頁の主釦と同じ位置なので、連打で次の人を始めてしまう） */
export const SPLIT_NEXT_GUARD_MS = 1_000;

/** 頁の後で何をするか。next＝次の方へ渡す／back＝明細へ戻って PC を待つ */
export type SplitDrinkRole = 'next' | 'back';

/** 頁が持っている分（受付が次の人へ移っても、この人の分のまま） */
export interface SplitDrinkHold {
  sessionId: string;
  /** 受付＋開き直しの印 */
  key: string;
  displayJson: string | null | undefined;
  role: SplitDrinkRole;
  turn: SplitTurn | null;
  /** 入った瞬間に決めた機械の有無（後から出さない・111） */
  machine: boolean;
  /** 特典の盆を開いた */
  perkArmed: boolean;
  phase: 'ready' | 'spinning' | 'done';
  slotTier: SlotTier | null;
  slotResult: SlotResult | null;
}

export function splitDrinkRole(i: { turn: SplitTurn | null | undefined; resign: boolean }): SplitDrinkRole | null {
  if (i.resign) return 'back';
  if (!i.turn) return null;
  return i.turn.no < i.turn.of ? 'next' : 'back';
}

/**
 * 頁に入ってよいか。第 1 位は「次の方」と同じ合図（段が DETAILS になった瞬間・確定は裏で走る）。
 * 明細へ戻る人は自動確定が送れてから —— 送れなかった人は明細で見直す（A 審 #1323 F1 の流れを変えない）。
 */
export function splitDrinkEntryDue(i: {
  role: SplitDrinkRole | null;
  step: string | null | undefined;
  splitPage: 'next' | 'handback' | 'mine' | null;
  autoDone: boolean;
  awaitingPc: boolean;
  /** この開き直しで、もう頁を済ませた */
  doneAlready: boolean;
}): boolean {
  if (i.role == null || i.step !== 'DETAILS' || i.doneAlready) return false;
  return i.role === 'next' ? i.splitPage === 'next' : i.autoDone && i.awaitingPc && i.splitPage == null;
}

/**
 * 頁に機械を出すか。署名し直した人（同じ方でした）が前の頁で摇った分は、この画面が覚えている ——
 * 受付は同じなので `initial` は取り直されず（署名前に聞いた「まだ」のまま）、ここを見ないと 2 回目の機械が出てしまう
 * （裁定 194⑧「第 1 位が玩过就不再玩」・2026-11-06 実測）。再読込の後はサーバの drawn が `initial` に入る。
 */
export function splitDrinkMachineAtEntry(i: { show: boolean; initial: unknown; drawnHere: boolean }): boolean {
  return i.show && i.initial == null && !i.drawnHere;
}

/** 機械も飲み物も無ければ頁を出さない（第 1 位はそのまま「次の方」・明細へ戻る人はそのまま明細） */
export function splitDrinkPageNeeded(machine: boolean, tier: CounterPerkTier): boolean {
  return machine || tier !== 'none';
}

/** 頁を畳むか。受付の行き先が変わったら、頁より受付を優先する */
export function splitDrinkDrop(i: {
  role: SplitDrinkRole;
  holdId: string;
  holdKey: string;
  sessionId: string | null;
  seenKey: string | null;
  resign: boolean;
  inSplit: boolean;
  /** 自動確定が断られて明細で見直す（第 1 位の受付がまだ居るとき） */
  recheck: boolean;
}): boolean {
  // 元へ戻した・同じ方でした: 開き直された受付の渡し直しが先（摇った結果はサーバに残る）
  if (i.resign && i.seenKey !== i.holdKey) return true;
  if (i.role === 'back') return i.sessionId !== i.holdId;
  if (i.sessionId === i.holdId) return i.recheck;
  // 次の人の受付はまだ待たせられる。分けていない別の客が来たら普通に戻す
  return i.sessionId != null && !i.inSplit;
}

/**
 * 受付が途中で終わったら頁も畳む（切り離す＝取消・中断・期限切れ。裁定 195「iPad は待機へ」）。
 * 受け取り済みで終わった（COMPLETED）のは第 1 位が頁に居る間の普通の流れなので畳まない。摇った結果はサーバに残る。
 */
export function splitDrinkDropsOnEnd(ended: string): boolean {
  return ended !== 'COMPLETED';
}

export type SplitDrinkCell = 'drink' | 'perkPreview' | 'perkChosen' | null;

/** 右の第 1 格。5 千未満は格なし。10 万以上は選ぶ前が予告・選んだ後（時間切れも含む）が選んだ物 */
export function splitDrinkCell(tier: CounterPerkTier, perkDone: boolean): SplitDrinkCell {
  if (tier === 'none') return null;
  if (tier === 'self') return 'drink';
  return perkDone ? 'perkChosen' : 'perkPreview';
}

/** 主釦の文字。位置は全部同じ（「次の方 はじめる」と同じ席）。選ぶ前の 10 万以上だけ「選ぶ」 */
export function splitDrinkPrimaryKey(role: SplitDrinkRole, cell: SplitDrinkCell, allDrink = true): TranslationKey {
  if (cell === 'perkPreview') return allDrink ? 'counterTablet.split.drink.primaryPerk' : 'counterTablet.split.drink.primaryPerkItem';
  return role === 'next' ? 'counterTablet.split.drink.primaryNext' : 'counterTablet.perk.backToDetails';
}

/** 釦の上の案内の 1 行 */
export function splitDrinkHintKey(role: SplitDrinkRole, cell: SplitDrinkCell, allDrink = true): TranslationKey {
  if (cell === 'perkPreview') return allDrink ? 'counterTablet.split.drink.hintPerk' : 'counterTablet.split.drink.hintPerkItem';
  return role === 'next' ? 'counterTablet.split.drink.hintNext' : 'counterTablet.split.drink.hintBack';
}

/** 10 万以上の予告の文（盆が飲み物だけか、品物もあるか） */
export function splitDrinkPreviewKey(allDrink: boolean): TranslationKey {
  return allDrink ? 'counterTablet.split.drink.perkPreview' : 'counterTablet.split.drink.perkPreviewItem';
}

/** 飲み物の格の小字。第 1 位はまだお金の話が先へ延びる。明細へ戻る人は持って来る物を言う（現金以外に代金を約束しない） */
export function splitDrinkSubKey(role: SplitDrinkRole, pay: CounterDrinkPay): TranslationKey {
  if (role === 'next') return 'counterTablet.split.next.takeNote';
  return pay === 'CASH' ? 'counterTablet.split.drink.subCash' : 'counterTablet.split.drink.subSlip';
}

/** 機械の右の第 2 格の文。待ち＝誘い／回転中＝進んでよい／結果＝招牌と同じ文（段は招牌と同じものを渡す） */
export function splitDrinkInviteKey(i: { phase: 'ready' | 'spinning' | 'done'; tier: CounterPerkTier; slotTier: SlotTier | null; slotResult: SlotResult | null }): { title: TranslationKey; sub: TranslationKey } {
  if (i.phase === 'done' && i.slotTier != null && i.slotResult != null) return slotResultText(i.slotTier, i.slotResult);
  if (i.phase === 'spinning') return { title: 'counterTablet.split.drink.spinTitle', sub: 'counterTablet.split.drink.spinSub' };
  return {
    title: 'counterTablet.split.drink.inviteTitle',
    sub: i.tier === 'none' ? 'counterTablet.split.drink.inviteSubUnder' : 'counterTablet.split.drink.inviteSubOver',
  };
}

/** 手の合図を出すか（裁定 3 の偏離は機械の有る頁だけ）。機械の無い頁は最初から */
export function splitDrinkCueOn(i: { machine: boolean; slotDone: boolean; waitedMs: number }): boolean {
  return !i.machine || i.slotDone || i.waitedMs >= SPLIT_DRINK_CUE_MS;
}

/**
 * 招牌に見せる段。この頁で特典を選ばない 10 万以上の外れは「お選びください」を言わない（5 千未満の「ざんねん」へ差し替える）。
 * 選び終えた後と、並べる特典が 1 つも無い日（盆が開かないのに「お選びください」と言ってしまう・2026-11-06 実測）の 2 つ。
 */
export function splitDrinkDisplayTier(tier: SlotTier | null, perkDone: boolean, perkTier: CounterPerkTier): SlotTier | undefined {
  return tier === 'OVER_100K' && (perkDone || perkTier !== 'special') ? 'UNDER_5K' : undefined;
}

/** 10 万以上の外れを摇り終えた → SPLIT_DRINK_TO_PERK_MS 後に特典を開くか。もう開いた／選び終えた後は開かない */
export function splitDrinkPerkAutoDue(i: { result: SlotResult | null; tier: SlotTier | null; perkArmed: boolean; perkDone: boolean; perkTier: CounterPerkTier }): boolean {
  return i.perkTier === 'special' && i.tier === 'OVER_100K' && i.result === 'NONE' && !i.perkArmed && !i.perkDone;
}

/** 特典の格に入る時に開くか（機械の無い 10 万以上は最初から特典） */
export function splitDrinkPerkOpensAtEntry(machine: boolean, tier: CounterPerkTier): boolean {
  return !machine && tier === 'special';
}

/** 誰も触らず時間切れ: 第 1 位の特典がまだなら PC に「まだ」を写してから次へ（明細へ戻る人は明細で特典が開く） */
export function splitDrinkTimeoutSendsNotYet(role: SplitDrinkRole, cell: SplitDrinkCell): boolean {
  return role === 'next' && cell === 'perkPreview';
}

/** 「次の方」の釦を受け付けてよいか（入った直後の連打を捨てる） */
export function splitNextGuardPasses(elapsedMs: number): boolean {
  return elapsedMs >= SPLIT_NEXT_GUARD_MS;
}

/** 署名の前から機械の有無を聞いておく（署名の後で聞くと第 1 位の頁に間に合わない）。販売・クイックは turn が無いので来ない */
export function splitSlotPrefetchActive(i: { pageStateCurrent: boolean; step: string; turn: unknown; resign: boolean; holding: boolean }): boolean {
  if (i.holding) return true;
  return i.pageStateCurrent && (i.turn != null || i.resign) && (i.step === 'SIGNATURE' || i.step === 'DETAILS');
}
