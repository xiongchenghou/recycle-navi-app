import type { PerkDisplayMode, PerkTray, PerkTrayItem } from '../api/counterPerks';
import { counterDrinkPerk, counterDrinkTotalYen } from './counterDrinkPerk';
import { parseCounterDisplay } from './counterTablet';

/**
 * 特典ドリンク 新版（大王 2026-12-09 問答卡 13 条・草稿 v2 L65Kr8nUgmfBqTKuzMHghP）の判断。JSX に書かない（並行窓口の作法 ⑥）。
 *
 * <ul>
 *   <li>① 明細を見ている間は出さない。確定して署名を送った後（PC 待ち）に全面で出す。右上「明細を見る」で明細を重ねて見られる</li>
 *   <li>② 案内の動画（約 5 秒）が一言だけ言う（声は動画の音轨・別に録らない）。選んだ後は黙る</li>
 *   <li>③ 白い札に 2 本＋同じ寸法の「今日は結構です」。おまかせ・秒読み・催促は無い</li>
 *   <li>④⑤ 選ぶと同じ画面で口コミの QR へ替わる。上の小さな釦で選び直せる。画面が閉じたら確定</li>
 *   <li>⑥ 印刷後 30 秒で閉じる時計は、選ぶまで止め、選んだ（結構です）時から 30 秒を数え直す（{@link perkNewAutoCloseDeadline}）</li>
 *   <li>⑧ 動画が無い・読めない → 静止画（無ければ置き札）。札と釦は最初から押せる</li>
 *   <li>⑨ 客が全静（裁定 329）なら動画は無音。外国語の画面でも声は日本語・字幕と釦は画面の言葉</li>
 *   <li>⑩ 拆単は来店の合計で測り、最後の 1 人の署名の後に 1 回だけ。二回計量は 1 枚の伝票なので普通どおり</li>
 *   <li>⑪ 買取だけ・販売と月結の客は出さない</li>
 *   <li>⑫ 品切れは後台で閉じる。1 本だけなら真ん中に寄せて「結構です」と並べる（位置は最初から決める＝裁定 111）</li>
 * </ul>
 */

/** 新版で並べる飲み物の数（草稿: 2 本＋結構です） */
export const PERK_NEW_MAX_ITEMS = 2;
/** 選んだ（結構です）後に閉じるまでの秒数（⑥・印刷後の 30 秒と同じ長さ） */
export const PERK_NEW_CLOSE_AFTER_CHOICE_MS = 30_000;
/** 選んでから口コミの面へ替わるまで（選んだ札が大きくなって✓が付くのを見せる・草稿 0.7 秒） */
export const PERK_NEW_TO_REVIEW_MS = 700;

/** 動画が進まないまま字幕を出しておく上限（始まらない・止まったきり・読めない）。動画（約 5 秒）より長い */
export const PERK_NEW_SUB_IDLE_MS = 8_000;
/** 案内の動画が、先に鳴っている声（「お忘れ物」）の終わりを待つ上限。録音は 7.3 秒（間を含む）。固まった声でいつまでも待たない */
export const PERK_NEW_VOICE_WAIT_MS = 9_000;
/** 声が終わったかを見る間隔 */
export const PERK_NEW_VOICE_POLL_MS = 100;

/** 案内の動画（約 5 秒・frontend/public/perk/）。音は動画の音轨。読めなければ静止画・それも無ければ置き札 */
export const PERK_NEW_VIDEO_SRC = '/perk/perk-new-1.mp4';
export const PERK_NEW_POSTER_SRC = '/perk/perk-new-1.jpg';

/** 後台の表示（古い後端・盆が取れない＝旧版） */
export function perkDisplayMode(tray: Pick<PerkTray, 'displayMode'> | null | undefined): PerkDisplayMode {
  const m = tray?.displayMode;
  return m === 'NEW' || m === 'OFF' ? m : 'CLASSIC';
}

export interface PerkNewEligibleInput {
  displayJson: string | null | undefined;
  corporateQuick: boolean;
  specialMinYen: number;
}

/**
 * 新版の特典を出す客か（⑩⑪）。買取だけ・月結は出さない・合計は来店の合計（拆単は PC が送る {@code splitVisitTotalYen}）。
 * 拆単は最後の 1 人（{@code splitTurn.no === of}）だけ。PC が来店の合計を送らない古い便は、その人の合計で測る（出し過ぎない側）。
 */
export function perkNewEligible(i: PerkNewEligibleInput): boolean {
  if (!counterDrinkPerk(i.displayJson, i.corporateQuick)) return false;
  const d = parseCounterDisplay(i.displayJson);
  if (d.paymentMethod === 'MONTHLY') return false;
  const turn = d.splitTurn;
  if (turn && turn.no < turn.of) return false;
  const total = turn && d.splitVisitTotalYen != null ? d.splitVisitTotalYen : counterDrinkTotalYen(i.displayJson);
  return total != null && total >= i.specialMinYen;
}

/** 並べる札。後台の順で先頭 2 本（品切れは後台で閉じて盆から消える）。1 本なら真ん中へ寄せる */
export function perkNewCards(tray: Pick<PerkTray, 'items'> | null | undefined): { items: PerkTrayItem[]; centered: boolean } {
  const items = (tray?.items ?? []).slice(0, PERK_NEW_MAX_ITEMS);
  return { items, centered: items.length === 1 };
}

/** 客の選び: 品の id／今日は結構です（新版におまかせは無い） */
export type PerkNewChoice = number | 'DECLINED';

export interface PerkNewState {
  choice: PerkNewChoice | null;
  /** 最後に選んだ（選び直した）時刻。30 秒はここから数え直す */
  chosenAt: number | null;
  /** 口コミの面を出している（選んだ後・「選び直す」で札へ戻る） */
  review: boolean;
  /** 右上の「明細を見る」で明細を重ねている */
  sheet: boolean;
  /** 客が最後に画面に触れた時刻（選ぶ・明細・どこでも）。2 分の無操作はここから数える（N2） */
  touchedAt: number | null;
}

export const PERK_NEW_START: PerkNewState = { choice: null, chosenAt: null, review: false, sheet: false, touchedAt: null };

/**
 * 新版の画面が出てから、または客が最後に触れてから<b>2 分</b>だれも触らなければ閉じて待機へ戻る（大王 2026-12-10 卡答「2 分钟没人碰就自动关」）。
 * 秒読みも催促も出さない（客には見えない）。選ぶ前なら「結構です」と同じ扱い・PC は「未選択」。
 */
export const PERK_NEW_IDLE_CLOSE_MS = 120_000;

/** 客が触れた（同じ時刻なら同じ物を返す） */
export function perkNewTouch(s: PerkNewState, now: number): PerkNewState {
  return s.touchedAt === now ? s : { ...s, touchedAt: now };
}

/** 無操作で閉じる時刻。画面が出ていない（出た時刻が無い）なら null */
export function perkNewIdleDeadline(shownAt: number | null, s: PerkNewState): number | null {
  if (shownAt == null) return null;
  return Math.max(shownAt, s.touchedAt ?? shownAt, s.chosenAt ?? shownAt) + PERK_NEW_IDLE_CLOSE_MS;
}

/** 無操作で閉じるとき後端へ送る物。選ぶ前だけ「未選択」（選んだ物は消さない） */
export function perkNewIdleChoice(s: PerkNewState): 'UNCHOSEN' | null {
  return s.choice == null ? 'UNCHOSEN' : null;
}

/** 選ぶ・選び直す。同じ物をもう一度押しても時計は数え直す（押した＝まだ画面の前に居る） */
export function perkNewChoose(s: PerkNewState, choice: PerkNewChoice, now: number): PerkNewState {
  return { ...s, choice, chosenAt: now };
}

/** 選んだ札を見せた後、口コミの面へ（選び直す前の選びが残っていれば何もしない＝古い時計） */
export function perkNewShowReview(s: PerkNewState, choice: PerkNewChoice): PerkNewState {
  return s.choice === choice && !s.review ? { ...s, review: true } : s;
}

/** 口コミの面の「選び直す」→ 札へ戻る（前の選びは光らせたまま・押し直すまで変わらない） */
export function perkNewBackToPick(s: PerkNewState): PerkNewState {
  return s.review ? { ...s, review: false } : s;
}

export function perkNewSheet(s: PerkNewState, open: boolean): PerkNewState {
  return s.sheet === open ? s : { ...s, sheet: open };
}

/**
 * 印刷後に閉じる締切（⑥）。新版が出ていない＝今まで通り。出ていて選ぶ前＝止める（null）。
 * 選んだ後＝印刷の締切と「選んだ時＋30 秒」の遅い方（印刷がまだなら閉じない＝null のまま）。
 */
export function perkNewAutoCloseDeadline(printDeadline: number | null, perkShown: boolean, s: PerkNewState | null): number | null {
  if (!perkShown || printDeadline == null) return printDeadline;
  if (!s || s.choice == null || s.chosenAt == null) return null;
  return Math.max(printDeadline, s.chosenAt + PERK_NEW_CLOSE_AFTER_CHOICE_MS);
}

/** 動画を無音で流すか（⑨: 客が全静なら動くだけ） */
export function perkNewVideoMuted(familiarSilent: boolean): boolean {
  return familiarSilent;
}

/** 選んだ札・選ばなかった札の見え方（④: 選んだ物は大きく✓・他は淡く） */
export function perkNewCardLook(s: PerkNewState, key: PerkNewChoice): 'idle' | 'selected' | 'dim' {
  if (s.choice == null) return 'idle';
  return s.choice === key ? 'selected' : 'dim';
}

/** iPad に出す 1 回ぶんの印: 明細の版＋PC の「再表示」の時刻（後端 `CounterSessionService.IPAD_RESHOWN_AT`）。どちらかが変われば、もう一度出す */
export function perkNewShowKey(displayJson?: string | null): string {
  try {
    const d = JSON.parse(displayJson ?? '{}') as { detailsRev?: unknown; ipadReshownAt?: unknown } | null;
    return JSON.stringify([d?.detailsRev ?? null, d?.ipadReshownAt ?? null]);
  } catch { return JSON.stringify([null, null]); }
}

/** 2 分の無操作で閉じた受付（id と、その時の印 `perkNewShowKey`） */
export interface PerkNewIdleClosed { id: string; rev: string | undefined }

/**
 * 2 分の無操作で閉じた受付を、空きの輪詢がもう一度持って来たときに拾わないか（Codex #60・OCR改善 12-10）。
 * 後端の常駐（明細の確認）はまだ生きているので同じ受付が返る —— 明細の版が同じなら拾わない（特典の画面がすぐ戻らない）。
 * PC が明細を直して送り直した（版が変わった）・「再表示」を押した・別の受付なら拾う（客にもう一度確認してもらう）。
 */
export function perkNewIgnoreIdleClosed(closed: PerkNewIdleClosed | null, incomingId: string, incomingRev: string | undefined): boolean {
  return closed != null && closed.id === incomingId && closed.rev === incomingRev;
}
