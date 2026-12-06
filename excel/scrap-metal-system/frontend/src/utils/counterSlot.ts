/**
 * 明細待ちスロット（大王 10-28 規則 v8・10-31「好了，照这个效果开发」試玩頁 v5）の判断を全部ここに置く。
 *
 * <p>🔴 <b>前端は抽かない</b>。tier／result はサーバ（OCR配音の抽選）が決めて渡す —— ここは
 * 「その結果をどう見せるか」だけ（滾輪の止まる絵・リーチの有無・時刻表・告げる句）。
 * 金額・単価・税・伝票には一切触れない（景表法・規則 三）。</p>
 *
 * <p>時刻表は試玩頁 v5 の値（拉杆から 0.55 秒で回り始め、列は 1.3／1.9／2.5 秒で止まる。
 * リーチは第 3 列を 2.6 秒かけて止める。結果の声は当たり 0.8 秒・外れ 0.5 秒あと）。</p>
 */

import type { TranslationKey } from '../i18n/types';
import { familiarAllowsCue } from './counterVoiceFamiliar';
import { isCounterVoiceCueOn } from './counterVoiceSwitches';

export type SlotTier ='UNDER_5K' | 'MID' | 'OVER_100K' | 'OFF';
export type SlotResult = 'NONE' | 'NORMAL' | 'COLA';

/** 滾輪の絵（並び順＝帯の順） */
export const SLOT_SYMBOLS = ['tea', 'water', 'coffee', 'juice', 'cola'] as const;
export type SlotSymbol = typeof SLOT_SYMBOLS[number];
const PLAIN: readonly SlotSymbol[] = ['tea', 'water', 'coffee', 'juice'];

/** 外れのうちリーチ（前 2 列が揃い第 3 列が 1 つずれる）を演じる割合（試玩頁 v5） */
export const SLOT_NEAR_MISS_RATE = 0.4;

/** 声の句（台詞は OCR配音 v3・8 句）。鳴らすのは OCR配音の持ち場で、ここは「いつ・どれ」だけ */
export type SlotCue =
  'slot_start' | 'slot_reach'
  | 'slot_cola_under' | 'slot_cola_over' | 'slot_normal' | 'slot_miss_under' | 'slot_miss_over' | 'slot_miss_perk'
  | 'slot_details';

/** 遊べる段か（OFF＝機能が切ってある／抽いていない） */
export function slotPlayable(tier: SlotTier | null | undefined, result: SlotResult | null | undefined): boolean {
  return tier != null && tier !== 'OFF' && result != null;
}

/**
 * 明細待ち頁で「機械を出すか」をサーバへ聞いてよいか。
 * 🔴 次の客が届いた最初の描画は step が前の客の DETAILS のまま（段は effect で揃う）—— {@code pageStateCurrent} を見ないと、
 * スキャン頁の客についても status を聞いてしまう（本番 11-02〜 の status 171 回の約 8 割がこれ・総司令 11-05 実測）。
 */
export function slotWaitActive(i: { pageStateCurrent: boolean; step: string; splitTurn: unknown; splitResign: boolean }): boolean {
  /* 明細が先に届いた客にも聞く（確定の後に機台へ戻すため・2026-11-07）。拆単は順番中も署名し直しも別の頁 */
  return i.pageStateCurrent && i.step === 'DETAILS' && !i.splitTurn && !i.splitResign;
}

/**
 * 明細が届いたとき「明細ができたよ」を言うか。声は同時に 1 つなので、頁の声と切り合わせない:
 * <ul>
 *   <li>拉杆していない客は言わない（機械を触っていない熟客が、見てもいない機械の声を聞くことになる）</li>
 *   <li>頁の声（p17 の操作案内）が鳴る客は言わない —— 案内のほうが要る。鳴らない客（熟客・p17 を切った店）だけ言う</li>
 *   <li>取り忘れの合図の便・拆単の頁も言わない（そちらの案内が先）</li>
 * </ul>
 */
export function slotDetailsCueDue(i: { pulled: boolean; pageCue: string | null; takeBackApplies: boolean; splitSilent: boolean; displayJson: unknown }): boolean {
  if (!i.pulled || i.takeBackApplies || i.splitSilent) return false;
  return i.pageCue == null || !isCounterVoiceCueOn(i.pageCue) || !familiarAllowsCue(i.displayJson, i.pageCue);
}

/** サーバの結果を 3 列の止まる絵へ。rand は [0,1) */
export function slotTargets(result: SlotResult, rand: () => number = Math.random): [SlotSymbol, SlotSymbol, SlotSymbol] {
  const pick = <T,>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  if (result === 'COLA') return ['cola', 'cola', 'cola'];
  if (result === 'NORMAL') {
    const k = pick(PLAIN);
    return [k, k, k];
  }
  if (rand() < SLOT_NEAR_MISS_RATE) {
    const k = pick(SLOT_SYMBOLS);
    const i = SLOT_SYMBOLS.indexOf(k);
    // 第 3 列は帯の隣（1 つ上か下）＝「あと 1 つ」に見える
    const third = SLOT_SYMBOLS[(i + (rand() < 0.5 ? 1 : SLOT_SYMBOLS.length - 1)) % SLOT_SYMBOLS.length];
    return [k, k, third];
  }
  // リーチを演じない外れは、前 2 列も揃えない（揃えるとリーチの割合が 4 割を超える）
  const a = pick(SLOT_SYMBOLS);
  const rest = SLOT_SYMBOLS.filter((s) => s !== a);
  return [a, pick(rest), pick(SLOT_SYMBOLS)];
}

/** 前 2 列が揃えばリーチ */
export function slotIsReach(targets: readonly SlotSymbol[]): boolean {
  return targets[0] === targets[1];
}

/** 時刻（拉杆＝0 ms） */
export const SLOT_TIMING = {
  /** 拉杆の動画（0.4→2.6 秒の 2.2 秒） */
  leverMs: 2200,
  /** 回り始め＝開始の声 */
  goMs: 550,
  /** 回り始めから各列が止まるまで */
  stopMs: [1300, 1900, 2500] as const,
  /** リーチのときの第 3 列（第 2 列が止まってから） */
  reachStopMs: 2600,
  /** 結果の効果音から声まで */
  resultCueDelayMs: { win: 800, miss: 500 },
  /** 結果から静止図へ戻すまで */
  restAfterMs: { win: 2400, miss: 600 },
} as const;

export type SlotEventType = 'lever' | 'go' | 'stop0' | 'stop1' | 'reach' | 'stop2' | 'result' | 'resultCue' | 'rest';
export interface SlotEvent { at: number; type: SlotEventType }

/** 1 回ぶんの時刻表（並びは時刻順）。画面はこれを setTimeout で流すだけ */
export function slotTimeline(targets: readonly SlotSymbol[], result: SlotResult): SlotEvent[] {
  const { goMs, stopMs, reachStopMs, resultCueDelayMs, restAfterMs } = SLOT_TIMING;
  const reach = slotIsReach(targets);
  const stop1 = goMs + stopMs[1];
  const stop2 = reach ? stop1 + reachStopMs : goMs + stopMs[2];
  const win = result !== 'NONE';
  const events: SlotEvent[] = [
    { at: 0, type: 'lever' },
    { at: goMs, type: 'go' },
    { at: goMs + stopMs[0], type: 'stop0' },
    { at: stop1, type: 'stop1' },
    ...(reach ? [{ at: stop1, type: 'reach' as const }] : []),
    { at: stop2, type: 'stop2' },
    { at: stop2, type: 'result' },
    { at: stop2 + (win ? resultCueDelayMs.win : resultCueDelayMs.miss), type: 'resultCue' },
    { at: stop2 + (win ? restAfterMs.win : restAfterMs.miss), type: 'rest' },
  ];
  return events;
}

const under = (tier: SlotTier) => tier === 'UNDER_5K';

/** 結果の声の句（v8: 5,000 以下と以上で言い分ける・10 万以上の外れは特典の自選 #1246） */
export function slotResultCue(tier: SlotTier, result: SlotResult): SlotCue {
  if (result === 'COLA') return under(tier) ? 'slot_cola_under' : 'slot_cola_over';
  if (result === 'NORMAL') return 'slot_normal';
  if (tier === 'OVER_100K') return 'slot_miss_perk';
  return under(tier) ? 'slot_miss_under' : 'slot_miss_over';
}

/** 看板の 2 行（i18n の鍵）。5,000 以上の外れは「お飲み物は棚からどうぞ」＝もともと 1 本ある */
export function slotResultText(tier: SlotTier, result: SlotResult): { title: TranslationKey; sub: TranslationKey } {
  const kind = result === 'COLA' ? 'cola' : result === 'NORMAL' ? 'normal' : 'miss';
  // 10 万以上の外れは棚ではなく特典の自選へ案内する（大王 11-01）。声は slot_miss_perk（slotResultCue）
  if (tier === 'OVER_100K' && kind === 'miss') {
    return { title: 'counterTablet.slot.miss.top.title', sub: 'counterTablet.slot.miss.top.sub' };
  }
  const band = under(tier) ? 'under' : 'over';
  return { title: `counterTablet.slot.${kind}.${band}.title`, sub: `counterTablet.slot.${kind}.${band}.sub` };
}

/** 帯の上の位置 p（小数）を、その絵へ止めるための次の位置。spins 周ぶん回してから止まる */
export function slotStopPosition(from: number, target: SlotSymbol, spins: number): number {
  const n = SLOT_SYMBOLS.length;
  const want = SLOT_SYMBOLS.indexOf(target);
  const base = Math.ceil(from) + spins * n;
  const offset = ((want - (base % n)) % n + n) % n;
  return base + offset;
}

/** 帯の位置 p にある絵 */
export function slotSymbolAt(p: number): SlotSymbol {
  const n = SLOT_SYMBOLS.length;
  return SLOT_SYMBOLS[((Math.round(p) % n) + n) % n];
}

/** 止まり際に速度が落ちる（4 次の ease-out） */
export function slotEase(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - c, 4);
}

/**
 * 1 来店 1 回（規則 三「每次来店只玩一次」）。抽選はサーバで冪等だが、同じ受付で
 * 頁が描き直されても回し直させない。iPad の再読込は sessionStorage で越える（読めない端末は記憶だけ）。
 */
const PLAYED_KEY = 'counter-slot-played';
const playedMemo = new Set<string>();

export function slotAlreadyPlayed(sessionId: string | number | null | undefined): boolean {
  if (sessionId == null) return false;
  const id = String(sessionId);
  if (playedMemo.has(id)) return true;
  try {
    const raw = sessionStorage.getItem(PLAYED_KEY);
    return raw != null && (JSON.parse(raw) as unknown[]).map(String).includes(id);
  } catch {
    return false;
  }
}

export function markSlotPlayed(sessionId: string | number | null | undefined): void {
  if (sessionId == null) return;
  const id = String(sessionId);
  playedMemo.add(id);
  try {
    const raw = sessionStorage.getItem(PLAYED_KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]).map(String) : [];
    if (!list.includes(id)) list.push(id);
    sessionStorage.setItem(PLAYED_KEY, JSON.stringify(list.slice(-20)));
  } catch { /* 記憶だけで続ける */ }
}

/**
 * 抽選の答え（{@code POST /counter-agent/perk-lottery/draw}）を機械に渡せる形へ。
 * 読めない・知らない値・OFF（設定が閉）は null ＝ 機械を出さず、今までどおり表の骨格だけ。
 * ⚠️ 結果は display.waitSlot には来ない（後端 #1235 は応答でだけ返す）。
 */
export function slotFromDraw(draw: unknown): { tier: SlotTier; result: SlotResult } | null {
  const v = draw as { tier?: unknown; result?: unknown } | null | undefined;
  if (!v || typeof v !== 'object') return null;
  const tier = (['UNDER_5K', 'MID', 'OVER_100K', 'OFF'] as const).find((x) => x === v.tier);
  const result = (['NONE', 'NORMAL', 'COLA'] as const).find((x) => x === v.result);
  if (!tier || !result || !slotPlayable(tier, result)) return null;
  return { tier, result };
}

/** バッジの全部（後端 CounterSlotService.VISIT_BADGES / TRUCK_BADGES と同じ・草稿 v8）。取ったかどうかは後端が決める */
const SLOT_VISIT_BADGES = [10, 20, 50] as const;
const SLOT_TRUCK_BADGES = [5, 10, 30] as const;
/** 軽トラの絵の上限。本番の個人客は今年 99% が 12 台以下・最大 45 台（2026-11-06 実測）。台数の数字は別に全部出る */
export const SLOT_TRUCK_ICONS_MAX = 16;

export interface SlotVisitRecordView {
  visits: number;
  kg: number;
  trucks: number;
  fullTrucks: number;
  /** 端数の 1 台を薄く描く */
  partTruck: boolean;
  /** 絵に入りきらない台数がある */
  moreTrucks: boolean;
  badges: { kind: 'VISIT' | 'TRUCK'; n: number; earned: boolean }[];
  /** 次の回数バッジまで。全部取ったら null */
  nextVisitBadgeIn: number | null;
}

/**
 * 来店記録（status の visitRecord）を右の欄の形へ。読めない・数でない値は null ＝ 欄を出さず機械だけ。
 * 🔴 金額はここにも画面にも無い（裁定 150）。
 */
export function slotVisitRecordView(raw: unknown): SlotVisitRecordView | null {
  const v = raw as { visitCount?: unknown; totalNetKg?: unknown; truckCount?: unknown; badges?: unknown } | null | undefined;
  if (!v || typeof v !== 'object') return null;
  const { visitCount: visits, totalNetKg: kg, truckCount: trucks } = v;
  if (typeof visits !== 'number' || !Number.isInteger(visits) || visits < 1) return null;
  if (typeof kg !== 'number' || !Number.isFinite(kg) || kg < 0) return null;
  if (typeof trucks !== 'number' || !Number.isFinite(trucks) || trucks < 0) return null;
  const earned = new Set(Array.isArray(v.badges) ? v.badges : []);
  const whole = Math.floor(trucks);
  const more = trucks > SLOT_TRUCK_ICONS_MAX;
  return {
    visits,
    kg,
    trucks,
    // 「…」が 1 台ぶんの席を使う（16 台並べると 3 行目へ落ちて裁たれ、客に見えない）
    fullTrucks: more ? SLOT_TRUCK_ICONS_MAX - 1 : whole,
    partTruck: !more && trucks > whole,
    moreTrucks: more,
    badges: [
      ...SLOT_VISIT_BADGES.map((n) => ({ kind: 'VISIT' as const, n, earned: earned.has(`VISIT_${n}`) })),
      ...SLOT_TRUCK_BADGES.map((n) => ({ kind: 'TRUCK' as const, n, earned: earned.has(`TRUCK_${n}`) })),
    ],
    nextVisitBadgeIn: ((next) => (next == null ? null : next - visits))(SLOT_VISIT_BADGES.find((n) => n > visits)),
  };
}

/**
 * PC が録っている途中の合計（税込）を送るか。段は<b>抽く瞬間の合計</b>で決まるので、変わるたびに送る。
 * 最初の 0（まだ 1 行も無い）は送らない（サーバは無ければ 5 千以下として抽く）。いちど送った後の 0 は送る
 * （行を全部消したのに前の大きい合計で抽かせない）。円未満は切り捨て・負（控除行）は後端が 0 に寄せる。
 */
export function slotDraftTotalToSend(total: number | null | undefined, lastSent: number | null): number | null {
  if (total == null || !Number.isFinite(total)) return null;
  const yen = Math.trunc(total);
  if (yen === lastSent) return null;
  if (lastSent == null && yen <= 0) return null;
  return yen;
}

/** サーバの pending 1 行を PC 右上の札へ。名前が無い客は車番・どちらも無ければ空 */
export function slotPendingToPrize(p: { drawId: number; customerName?: string | null; plateNo?: string | null; result: SlotResult }): SlotPrizePending {
  const name = p.customerName?.trim() || p.plateNo?.trim() || '';
  return { id: p.drawId, name, result: p.result };
}

/**
 * スロットの声・効果音を鳴らしてよいか（OCR改善 10-31 確定）。
 * 🔴 規則「熟客也全程播（只限游戏）」—— <b>display.voiceFamiliar は見ない</b>（AUTO・PC の喇叭・BULK のどれも）。
 * 切れるのは後台の逐句開関の slot_* の句だけ。display を受けるのは、ここへ熟客の判定を足させないための釘。
 */
export function slotCueOn(cue: SlotCue, display: unknown, cueOn: (cue: string) => boolean): boolean {
  void display;
  return cueOn(cue);
}

/** 効果音の種類 */
export type SlotSfxKind = 'lever' | 'tick' | 'stop' | 'reachOn' | 'win' | 'miss';

/**
 * 効果音は対応する句と同開同関（逐句）。拉杆・咔嗒・ダンは開始の句、リーチ音はリーチの句、
 * 当たり／外れの曲はその結果の句に付く。
 */
export function slotSfxCue(kind: SlotSfxKind, tier: SlotTier, result: SlotResult): SlotCue {
  if (kind === 'reachOn') return 'slot_reach';
  if (kind === 'win' || kind === 'miss') return slotResultCue(tier, result);
  return 'slot_start';
}

/** PC 右上に出す 1 件（サーバの pending 一覧の 1 行・今日まだ渡していない当たり） */
export interface SlotPrizePending {
  id: string | number;
  name: string;
  result: SlotResult;
}

/**
 * PC 右上の提示（規則 二）。スロットの当たりだけ: 普通＝一行・金枠なし／コーラ＝金枠。外れ・OFF は出さない
 * （5,000 以上でもともと渡す 1 本はスロットでは出さない＝今までの流れ）。
 */
export function slotPcNotice(p: SlotPrizePending): { key: TranslationKey; gold: boolean } | null {
  const named = p.name.trim() !== ''; // 名前も車番も無い客に「様」だけを出さない
  if (p.result === 'COLA') return { key: named ? 'counterSlot.pc.cola' : 'counterSlot.pc.colaNoName', gold: true };
  if (p.result === 'NORMAL') return { key: named ? 'counterSlot.pc.normal' : 'counterSlot.pc.normalNoName', gold: false };
  return null;
}

/**
 * 声の時刻を OCR配音の再生側へ渡す口。こちらは鳴らさない（配音の再生は OCR配音の持ち場）。
 * 受け手は `window.addEventListener(SLOT_CUE_EVENT, (e) => e.detail.cue …)`。
 */
export const SLOT_CUE_EVENT = 'counter-slot-cue';

export function emitSlotCue(cue: SlotCue, target: EventTarget | null = typeof window === 'undefined' ? null : window): void {
  try { target?.dispatchEvent(new CustomEvent(SLOT_CUE_EVENT, { detail: { cue } })); } catch { /* 声が無くても回す */ }
}

export function resetSlotPlayedForTest(): void {
  playedMemo.clear();
  try { sessionStorage.removeItem(PLAYED_KEY); } catch { /* なし */ }
}

/**
 * 開いている回の一覧（{@code GET /counter/shifts}）から、明細待ちスロットの開関を読む（2026-11-18）。
 * どれかの回が true なら true・載っている値が全部 false なら false・
 * 回が無い／載っていない（古い後端・読めなかった）ときは null ＝判らない（PC は今までどおり聞く）
 */
export function perkLotteryOnOf(shifts: ReadonlyArray<{ perkLotteryOn?: boolean | null }>): boolean | null {
  const known = shifts.map((s) => s.perkLotteryOn).filter((v): v is boolean => typeof v === 'boolean');
  if (known.length === 0) return null;
  return known.some((v) => v);
}
