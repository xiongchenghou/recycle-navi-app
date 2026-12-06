/**
 * 受付 iPad の「価格のお知らせ（SMS）を受け取る」カード（裁定 306〔仮番〕第③便・大王 2026-11-23「照这版做」・D 稿 G7KHP25dkcCgZVZS3tAokd）。
 *
 * <p>誰に聞くか（常連・携帯・個人・30 日・断った客は二度と聞かない）は後端 `PriceNotifyConsentService.decide` の 1 か所だけが決める。
 * iPad はその答え（ASK＝カード／CHIP＝見出しの札／null＝何も出さない）を受付ごとに覚え、「いまの画面で出してよいか」と
 * スイッチの状態だけをここで決める（判断を JSX に書かない・並行窓口の作法 ⑦）。</p>
 *
 * <ul>
 *   <li>カードは明細の表の席に同じ寸法で重ねる（280 の口コミと同じ席・下の帯と合計は 1px も動かない＝裁定 111）。
 *       カードが出る受付では口コミの大きい画面は出さない（次回へ回る）</li>
 *   <li>「聞いた」はカードが<b>隠れずに 5 秒</b>載ったときだけ（特典・機台・飲み物の大枠に覆われている間は数えない・Q2）</li>
 *   <li>スイッチは OFF から。客が自分で ON にして、サーバが書けたときだけ ON（書けなければ OFF へ戻して赤い一行）。
 *       結果が分からなければ 1 回だけサーバへ読みに行く</li>
 *   <li>PC が明細を送り直したらカードは退き（表が見える）、もう一度確定した後に同じ状態で戻る</li>
 * </ul>
 */
import type { CounterPriceNotify, CounterPriceNotifyMode } from '../api/counterAgent';

/** 後端 `PriceNotifyConsentService.TEXT_VERSION` と同じ字（同意した文言の版としてサーバに残る） */
export const PRICE_NOTIFY_TEXT_VERSION = 'price-notify-v1';
/** カードが隠れずに載り続けて「聞いた」に数えるまで（Q2） */
export const PRICE_NOTIFY_SHOWN_AFTER_MS = 5000;

/** 受付ごとに覚える出し方（最初に来た null でない答え）と札の見え方 */
export interface PriceNotifyLatch {
  sessionId: string | null;
  mode: CounterPriceNotifyMode | null;
  phoneMasked: string | null;
  /** サーバが言った今の状態（ON／OFF／NONE／REASK）。カードの初めの位置と札の色に使う */
  serverState: string | null;
}

export const NO_PRICE_NOTIFY: PriceNotifyLatch = { sessionId: null, mode: null, phoneMasked: null, serverState: null };

/**
 * 受付の答えを覚える。🔴 一度 ASK／CHIP をもらったら同じ受付の間は変えない ——
 * 5 秒より前に客が ON にすると後端の判断は CHIP になるが、カードを札へ入れ替えると客の目の前で画面が変わる（裁定 111）。
 * 受付が替わったら前の客の答えは捨てる。null（出さない・古い後端・確定の前）は覚えない。
 */
export function latchPriceNotify(prev: PriceNotifyLatch, sessionId: string, incoming: CounterPriceNotify | null | undefined): PriceNotifyLatch {
  const base = prev.sessionId === sessionId ? prev : { ...NO_PRICE_NOTIFY, sessionId };
  if (!incoming || (incoming.mode !== 'ASK' && incoming.mode !== 'CHIP')) return base === prev ? prev : base;
  if (base.mode != null) return base === prev ? prev : base;
  return { sessionId, mode: incoming.mode, phoneMasked: incoming.phoneMasked ?? null, serverState: incoming.state ?? null };
}

export function priceNotifyFor(latch: PriceNotifyLatch, sessionId: string | null | undefined): PriceNotifyLatch {
  return sessionId != null && latch.sessionId === sessionId ? latch : NO_PRICE_NOTIFY;
}

export interface PriceNotifyPlaceInput {
  latch: PriceNotifyLatch;
  /** 客が確定して係員を待っている（拆単の段・機台の後などを頁が畳んだ後の値） */
  awaitingPc: boolean;
  sale: boolean;
}

/** 明細の表の席にカードを出すか。PC が送り直して確定待ちに戻った間は出さない（表を見せる） */
export function priceNotifyCardOn(i: PriceNotifyPlaceInput): boolean {
  return i.awaitingPc && !i.sale && i.latch.mode === 'ASK';
}

/** 見出しの行の右端に「受取中」の札を出すか（受け取っている客の次の来店） */
export function priceNotifyChipOn(i: PriceNotifyPlaceInput): boolean {
  return i.awaitingPc && !i.sale && i.latch.mode === 'CHIP';
}

export interface PriceNotifyCoverInput {
  /** 5 万以上の特典（看板娘・盆）が明細の上に重なっている */
  perkOverlayOpen: boolean;
  /** 全屏の機台が前に居る */
  slotStageVisible: boolean;
  /** 「確定する」直後の飲み物の大枠が正中に出ている */
  drinkBigBox: boolean;
}

/** カードが他の層に覆われているか（覆われている間は「聞いた」の 5 秒を数えない・数え直す） */
export function priceNotifyCovered(i: PriceNotifyCoverInput): boolean {
  return i.perkOverlayOpen || i.slotStageVisible || i.drinkBigBox;
}

// ------------------------------------------------------------------ スイッチの状態

/**
 * value＝今の ON/OFF（サーバが書けた値）・phase＝idle／saving（押した・答え待ち）／fail（書けなかった・赤い一行）。
 * failedTo＝書こうとした向き（ON にできなかった／OFF にできなかった で言い方を変える）。stopped＝札の小窓で止めた後
 */
export interface PriceNotifySwitch {
  value: boolean;
  phase: 'idle' | 'saving' | 'fail';
  failedTo: boolean | null;
}

export function initialPriceNotifySwitch(serverState: string | null): PriceNotifySwitch {
  return { value: serverState === 'ON', phase: 'idle', failedTo: null };
}

/** 押せるか。保存中は錠（二度押しで ON/OFF が行き違わない） */
export function priceNotifyCanToggle(s: PriceNotifySwitch): boolean {
  return s.phase !== 'saving';
}

/** 押した。向きは今の値の反対 */
export function priceNotifyPressed(s: PriceNotifySwitch): { next: PriceNotifySwitch; want: boolean } | null {
  if (!priceNotifyCanToggle(s)) return null;
  const want = !s.value;
  return { next: { value: s.value, phase: 'saving', failedTo: null }, want };
}

/** サーバの答え（書けた・読み直した）。state が want と違えば書けなかった扱い（値はサーバのまま） */
export function priceNotifySettled(want: boolean, serverState: string | null | undefined): PriceNotifySwitch {
  const value = serverState === 'ON';
  return value === want ? { value, phase: 'idle', failedTo: null } : { value, phase: 'fail', failedTo: want };
}

/** 書けなかった（読み直しもできなかった）。値は押す前のまま・赤い一行 */
export function priceNotifyFailed(before: PriceNotifySwitch, want: boolean): PriceNotifySwitch {
  return { value: before.value, phase: 'fail', failedTo: want };
}

/**
 * 結果が分からない失敗か（時間切れ・繋がらない＝サーバに届いて書けたかもしれない）。
 * サーバがはっきり断った（4xx/5xx の応答あり）なら分かっている＝読み直さない
 */
export function priceNotifyResultUnknown(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { response?: unknown; code?: string; request?: unknown };
  if (e.response) return false;
  return e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT' || e.code === 'ERR_NETWORK' || e.request != null;
}

export type PriceNotifyLine = 'off' | 'saving' | 'on' | 'failOn' | 'failOff';

/** カードの下の状態の一行（58px の席・字だけ替わる） */
export function priceNotifyLine(s: PriceNotifySwitch): PriceNotifyLine {
  if (s.phase === 'saving') return 'saving';
  if (s.phase === 'fail') return s.failedTo ? 'failOn' : 'failOff';
  return s.value ? 'on' : 'off';
}

/**
 * 札の小窓の一行。止めた後は「止めました」（その受付の間は ON へ戻せない —— 戻すのは次回カードで本人が・または店員の「もう一度聞く」）
 */
export type PriceNotifyPopLine = 'hint' | 'saving' | 'stopped' | 'fail';
export function priceNotifyPopLine(s: PriceNotifySwitch): PriceNotifyPopLine {
  if (s.phase === 'saving') return 'saving';
  if (s.phase === 'fail') return 'fail';
  return s.value ? 'hint' : 'stopped';
}

/** 札の小窓のスイッチを押せるか（止めるだけ・止めた後は押せない） */
export function priceNotifyPopCanToggle(s: PriceNotifySwitch): boolean {
  return s.phase !== 'saving' && s.value;
}

/**
 * 札を見出しの行の右端に置けるか。席が空いているときだけ（拆単の帯・お忘れ物の帯が居る便は出さない ——
 * 押し込むと帯が縮み、浮かべると表の頭に被る＝どちらも裁定 111 に触れる）。出せない便でも止めたい客は係員に言える
 */
export function priceNotifyChipSeatFree(i: { chipOn: boolean; asideTaken: boolean }): boolean {
  return i.chipOn && !i.asideTaken;
}
