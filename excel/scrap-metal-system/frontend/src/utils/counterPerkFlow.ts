import type { PerkTray, PerkTrayItem } from '../api/counterPerks';
import type { CounterDrinkPay } from './counterDrinkPerk';
import {
  PERK_SPECIAL_CONFIRM_MS, PERK_SPECIAL_OPEN_MS, PERK_SPECIAL_PICK_TIMEOUT_MS,
  perkConfirmCue, perkOpenCue, type CounterPerkConfirmCue, type CounterPerkOpenCue, type CounterPerkTier,
} from './counterPerk';
import { counterVoiceFileUrl } from './counterVoiceFiles';

/** 盆での客の選び: 品の id／おまかせ／今日は結構です（後端へはこの形のまま写す） */
export type PerkChoice = number | 'OMAKASE' | 'DECLINED';

/**
 * 5 万以上の特典の流れ（大王 2026-10-25・D 草稿 MreiqSQC51Cz1jxUbPMuZZ）。時計は呼ぶ側が渡す（純関数）。
 *
 * <pre>
 *  open（開場の動画 ~4 秒）→ pick（盆・後台の秒数・既定 10 秒）─選ぶ→ confirm（大きく 6.5 秒・声を言い終わるまで）→ band（下の帯「○○をお持ちします」＋変更）
 *                                             └時間切れ→ band（「お飲み物はスタッフに…」・押すと盆へ戻る）
 *  band ─変更／時間切れの帯を押す→ pick
 * </pre>
 *
 * 明細の表は動かさない（表の上に重ねるだけ＝裁定 111）。帯は PC の「出納帳へ記入」まで出したまま（裁定 66）。
 * PC が金額を直して客が確認し直したら、段を測り直し、前の選びはそのまま残す（{@link perkFlowResume}）。
 */
export type PerkPhase = 'open' | 'pick' | 'confirm' | 'band';

export interface PerkFlow {
  phase: PerkPhase;
  /** 今の段に入った時刻（ms） */
  since: number;
  choice: PerkChoice | null;
  /** 盆で後台の秒数（既定 10 秒）待って選ばれなかった */
  timedOut: boolean;
}

/** 段 → 実際に出すもの。'special' でも盆が空なら #1103 の飲み物の帯（'self'）へ退く */
export function perkEffectiveTier(tier: CounterPerkTier, tray: PerkTray | null | undefined): CounterPerkTier {
  if (tier !== 'special') return tier;
  return tray && tray.items.length > 0 ? 'special' : 'self';
}

/**
 * 特典が下の帯を持つか（＝飲み物の帯・声 p17_drink を出さない）。5 万以上で、盆を取っている最中か盆が出せるとき。
 * 盆を取り終えて空・失敗なら持たない（#1103 へ退く）。
 */
export function perkHoldsBand(awaitingPc: boolean, tier: CounterPerkTier, trayLoaded: boolean, tray: PerkTray | null | undefined): boolean {
  if (!awaitingPc || tier !== 'special') return false;
  return !trayLoaded || perkEffectiveTier(tier, tray) === 'special';
}

export function perkFlowStart(now: number): PerkFlow {
  return { phase: 'open', since: now, choice: null, timedOut: false };
}

/**
 * 確認し直した後の再開。前に選んでいた／時間切れだったなら開場の動画を繰り返さず帯へ。
 * 選んだ品が盆から消えていたら（閉じられた）選び直してもらう。
 */
export function perkFlowResume(prev: PerkFlow | null | undefined, tray: PerkTray, now: number): PerkFlow {
  if (!prev) return perkFlowStart(now);
  if (typeof prev.choice === 'number' && !tray.items.some((i) => i.id === prev.choice)) {
    return { phase: 'pick', since: now, choice: null, timedOut: false };
  }
  if (prev.choice != null || prev.timedOut) return { ...prev, phase: 'band', since: now };
  return perkFlowStart(now);
}

/**
 * 段ごとの長さ（ms）。開場と大きくは開場の見せ方（水引の片／看板娘）で違う。
 * 盆（pickMs）は見せ方に関わらず後台の秒数（V226・counterPerk の perkPickTimeoutMs）—— 呼ぶ側が盆の値で上書きする。既定は 10 秒
 */
export interface PerkFlowTiming {
  openMs: number;
  pickMs: number;
  confirmMs: number;
}

export const PERK_FLOW_TIMING: PerkFlowTiming = {
  openMs: PERK_SPECIAL_OPEN_MS, pickMs: PERK_SPECIAL_PICK_TIMEOUT_MS, confirmMs: PERK_SPECIAL_CONFIRM_MS,
};

/**
 * 看板娘（V225・大王 2026-11-21）の段の長さ。開場は 1 本目の動画（4.0 秒）が終わった時に {@link perkFlowOpenDone} で盆へ進む。
 * ここの開場は<b>保険</b>: 声の始まりを待つ 1.5 秒＋開口前の 0.3 秒＋動画 4.0 秒を過ぎても終わりが来なければ盆へ（動画が止まっても客を待たせない）。
 * 大きくは 3 本目（4.0 秒）を言い終わるまで。
 * 大王 11-22「特典全体を 10 秒以内に」・11-23 AI の看板娘（事務所・制服）へ差し替えで 7.0/6.0 秒の動画が 4.0 秒になり、10/7 秒から 6/5 秒へ縮めた。
 */
export const PERK_KANBAN_TIMING: PerkFlowTiming = { openMs: 6_000, pickMs: PERK_SPECIAL_PICK_TIMEOUT_MS, confirmMs: 5_000 };

/** 看板娘を出すか: 後台で K を選び、盆が全部飲み物のとき。品が混じれば今までの開場（B の片）へ退く（{@link perkOpenVideoSrc}） */
export function perkIsKanban(tray: Pick<PerkTray, 'openVideo' | 'allDrink'> | null | undefined): boolean {
  return tray?.openVideo === 'K' && tray.allDrink === true;
}

/** 看板娘の 3 本（1＝開場のお礼・2＝盆の横で「お選びください」・3＝選んだ後「かしこまりました」）。声は別の録音（頁の声の経路） */
export function perkKanbanVideoSrc(n: 1 | 2 | 3): string {
  return `/perk/perk-kanban-${n}.mp4`;
}

/** 動画の下に敷く静止画（動画が読めない・遅いときはこれが見える） */
export function perkKanbanPosterSrc(n: 1 | 2 | 3): string {
  return `/perk/perk-kanban-${n}.jpg`;
}

/**
 * 看板娘のときの日本語の声（同じ句 p17_special_* を看板娘本人の声で言う・句の id は変えない）。
 * 開場の録音は 1 本目と 2 本目の台詞を続けて持つ（盆が出ても「お選びください」まで言い切る）。
 * 選んだ後は品・おまかせ・結構ですのどれでも「かしこまりました。」（細かい文は画面が持つ）。
 * 声は動画と一緒に作った看板娘本人の声（11-23・Seedance の音画同期）。開場の録音＝1 本目の音 4.04 秒＋2 本目の音（口が閉じるまで）を続けた物
 * 看板娘でない・英語の画面（録音が日本語だけ）は null＝今までの録音。
 */
export function perkKanbanCueJaUrl(
  kanban: boolean, cue: CounterPerkOpenCue | CounterPerkConfirmCue | null | undefined,
): string | null {
  if (!kanban || !cue) return null;
  if (cue === 'p17_special_open' || cue === 'p17_special_open_item') return counterVoiceFileUrl('ocr-voice-p17-kanban-open-ja.mp3');
  return counterVoiceFileUrl('ocr-voice-p17-kanban-ok-ja.mp3');
}

/** 時計で進む。変わらなければ同じ物を返す（React の setState で再描画しない） */
export function perkFlowTick(flow: PerkFlow, now: number, timing: PerkFlowTiming = PERK_FLOW_TIMING): PerkFlow {
  const spent = now - flow.since;
  if (flow.phase === 'open' && spent >= timing.openMs) return { ...flow, phase: 'pick', since: now };
  if (flow.phase === 'pick' && spent >= timing.pickMs) {
    return { ...flow, phase: 'band', since: now, choice: null, timedOut: true };
  }
  if (flow.phase === 'confirm' && spent >= timing.confirmMs) return { ...flow, phase: 'band', since: now };
  return flow;
}

/** 次に時計を見るまでの ms（band は時計で進まない＝null） */
export function perkFlowNextTickMs(flow: PerkFlow, now: number, timing: PerkFlowTiming = PERK_FLOW_TIMING): number | null {
  const wait = flow.phase === 'open' ? timing.openMs
    : flow.phase === 'pick' ? timing.pickMs
      : flow.phase === 'confirm' ? timing.confirmMs : null;
  return wait == null ? null : Math.max(0, wait - (now - flow.since));
}

/** 開場の動画が終わった（看板娘の 1 本目）→ 保険の時計を待たずに盆へ。開場の外では何もしない */
export function perkFlowOpenDone(flow: PerkFlow, now: number): PerkFlow {
  if (flow.phase !== 'open') return flow;
  return { ...flow, phase: 'pick', since: now };
}

/** 盆で選んだ（品・おまかせ・結構です）。盆の外では受け付けない */
export function perkFlowChoose(flow: PerkFlow, choice: PerkChoice, now: number): PerkFlow {
  if (flow.phase !== 'pick') return flow;
  return { phase: 'confirm', since: now, choice, timedOut: false };
}

/**
 * 大きくの頁の「明細に戻る」（大王 2026-10-29 商用報告）→ 6.5 秒を待たずに帯へ。
 * 選びは {@link perkFlowChoose} の時に送り済みなので送り直さない。帯の頁に声は無い（{@link perkFlowCue}）ので「かしこまりました」も出し直さない。
 */
export function perkFlowBack(flow: PerkFlow, now: number): PerkFlow {
  if (flow.phase !== 'confirm') return flow;
  return { ...flow, phase: 'band', since: now };
}

/** 「変更」・時間切れの帯を押した → 盆へ戻る（前の選びは選び直すまで残す） */
export function perkFlowReopen(flow: PerkFlow, now: number): PerkFlow {
  if (flow.phase !== 'band') return flow;
  return { ...flow, phase: 'pick', since: now };
}

/** 開場の動画の置き場（frontend/public/perk/）。看板娘（K）は盆に品が混じったときここへ来る → 既定の B の片 */
export function perkOpenVideoSrc(video: string | null | undefined): string {
  const v = video === 'A' || video === 'C' ? video : 'B';
  return `/perk/perk-open-${v.toLowerCase()}.mp4`;
}

/** 選んだ品（盆に在れば）。おまかせ・結構です・時間切れは null */
export function perkChosenItem(flow: PerkFlow | null | undefined, tray: PerkTray | null | undefined): PerkTrayItem | null {
  if (!flow || typeof flow.choice !== 'number' || !tray) return null;
  return tray.items.find((i) => i.id === flow.choice) ?? null;
}

/** 帯の文の種類（文言は i18n） */
export type PerkBandKind = 'item' | 'omakase' | 'declined' | 'timeoutDrink' | 'timeoutItem';

export function perkBandKind(flow: PerkFlow, tray: PerkTray): PerkBandKind {
  if (flow.choice === 'OMAKASE') return 'omakase';
  if (flow.choice === 'DECLINED') return 'declined';
  if (typeof flow.choice === 'number' && perkChosenItem(flow, tray)) return 'item';
  return tray.allDrink ? 'timeoutDrink' : 'timeoutItem';
}

/** 品の表示名（英語の画面で英名があれば英名） */
export function perkItemName(item: Pick<PerkTrayItem, 'nameJa' | 'nameEn'>, locale: string | null | undefined): string {
  const en = item.nameEn?.trim();
  return locale?.startsWith('en') && en ? en : item.nameJa;
}

/**
 * いまの段で言う声（OCR配音の p17_special_*・どれを言うかは utils/counterPerk.ts）。
 * open＝開きの声・confirm＝選んだ後の声。盆・帯は黙る（時間切れも黙る）。同じ受付で同じ声は 2 度言わない（頁の声の決まり）
 */
export function perkFlowCue(
  flow: PerkFlow | null | undefined, tray: PerkTray | null | undefined, pay: CounterDrinkPay,
): CounterPerkOpenCue | CounterPerkConfirmCue | null {
  if (!flow || !tray) return null;
  if (flow.phase === 'open') return perkOpenCue(tray.allDrink);
  if (flow.phase !== 'confirm') return null;
  const c = flow.choice;
  return perkConfirmCue({
    choice: c == null ? null : typeof c === 'number' ? 'PICK' : c,
    pickedIsDrink: perkChosenItem(flow, tray)?.drink === true,
    openAllDrink: tray.allDrink,
    pay,
  });
}
