import type { CounterFaceSearchCard, FaceLookupHint, FaceLookupStage, FaceLookupView } from '../api/counterFace';
import type { PlateHistoryCar } from '../types';
import type { TranslationKey } from '../i18n/types';

/**
 * 「顔で探す」（大王 2026-11-23・D 稿 PMLXkWKEqJ6rs4S9fTYt72）で PC に何を出すか。🔴 判断はここだけ（JSX に書かない）。
 *
 * 操作員が釦を押す → iPad が顔読み取りの頁になる → お客様が枠に合わせる（カメラは iPad が自分で開く・開けないときだけ「はじめる」を押してもらう） → 撮れたら照合 →
 * 候補は PC に並ぶ（押した時だけ客を入れる）。見つからない・撮れない・お客様が断ったは 1 行で言い、伝票には触らない。
 * 例外（大王 2026-12-04 問答卡）: 1 人に絞れて iPad でお客様が「はい、私です」と答えたら、その方を PC が自動で選ぶ。
 * 「いいえ」なら今までどおり候補を見比べて選ぶ。
 */

/** iPad がこの秒数たっても受け取らなければ「iPad が応答しません」と言う */
export const FACE_LOOKUP_IPAD_SILENT_SECONDS = 8;
/** 撮れなかった頁から iPad が「もう一度」を押せる間（後端 RETRY_WINDOW と同じ）。この間は聞き続ける */
export const FACE_LOOKUP_RETRY_WATCH_MS = 90_000;
export const FACE_LOOKUP_MAX_CARDS = 3;

const LIVE: readonly FaceLookupStage[] = ['WAITING', 'ALIGNING', 'MATCHING'];

/** 探している最中か（釦が「停止」になる間） */
export function faceLookupLive(stage: FaceLookupStage | null | undefined): boolean {
  return stage != null && LIVE.includes(stage);
}

/**
 * 次に聞くまでの間。null＝もう聞かない。
 * 走っている間は 1 秒ごと／撮れなかった（NO_SHOT）は iPad が「もう一度」を押せる 90 秒の間だけ 2 秒ごと／結果が出たら聞かない
 */
export function faceLookupPollMs(view: FaceLookupView | null | undefined, noShotForMs = 0): number | null {
  if (!view) return 1_000;
  if (faceLookupLive(view.stage)) return 1_000;
  if (view.stage === 'NO_SHOT') return noShotForMs < FACE_LOOKUP_RETRY_WATCH_MS ? 2_000 : null;
  // iPad でお客様に「ご本人ですか」と聞いている間は、答えを待って聞き続ける
  if (faceLookupAsking(view)) return 1_500;
  return null;
}

/** iPad でお客様に名字を出して答えを待っている（1 人に絞れた・まだ答えが無い） */
export function faceLookupAsking(view: FaceLookupView | null | undefined): boolean {
  return view?.stage === 'FOUND' && view.result === 'ONE' && view.answer == null;
}

/** iPad でお客様が「はい、私です」と答えた方（並べている候補の中に居るときだけ・居なければ null＝自動では選ばない） */
export function faceLookupConfirmedCard(view: FaceLookupView | null | undefined): CounterFaceSearchCard | null {
  if (view?.answer !== 'YES' || view.confirmedCustomerId == null) return null;
  const contact = view.confirmedContactId ?? null;
  return faceLookupCards(view).find(c => c.customerId === view.confirmedCustomerId && (c.contactId ?? null) === contact) ?? null;
}

/** 候補の窓の 2 行目（iPad で聞いている・お客様が違うと答えた・いつもの） */
export function faceLookupSubtitle(view: FaceLookupView | null | undefined): TranslationKey {
  if (faceLookupAsking(view)) return 'faceLookup.panel.subtitleAsking';
  if (view?.answer === 'NO') return 'faceLookup.panel.subtitleDenied';
  return 'faceLookup.panel.subtitle';
}

/** 候補として並べる人（FOUND のときだけ・最大 3 人・壊れた id は捨てる） */
export function faceLookupCards(view: FaceLookupView | null | undefined): CounterFaceSearchCard[] {
  if (view?.stage !== 'FOUND') return [];
  return (view.candidates ?? []).filter(c => Number.isSafeInteger(c.customerId) && c.customerId > 0).slice(0, FACE_LOOKUP_MAX_CARDS);
}

/**
 * 結果が出たら PC はその探索をすぐ閉じてよいか（＝撮った 1 枚を 10 分待たずに消す）。
 * 候補を見比べている間（FOUND）と、iPad が「もう一度」を押せる間（NO_SHOT）は閉じない。
 * FOUND でも並べる人が居なければ閉じる
 */
export function faceLookupCloseNow(view: FaceLookupView | null | undefined): boolean {
  if (!view || faceLookupLive(view.stage) || view.stage === 'NO_SHOT') return false;
  return view.stage !== 'FOUND' || faceLookupCards(view).length === 0;
}

export type FaceLookupTone = 'info' | 'ok' | 'warn';
export interface FaceLookupLine {
  /** 行を見分ける印（テスト・同じ行を出し直さないため） */
  code: 'sending' | 'ipadSilent' | 'waiting' | 'aligning' | 'matching' | 'notFound' | 'noShot' | 'declined' | 'cameraFailed' | 'error' | 'lost';
  tone: FaceLookupTone;
  key: TranslationKey;
  /** 枠に合わせている間、iPad がいま出している注意（後ろに括弧で足す） */
  hintKey?: TranslationKey;
  /** 走っている間はくるくる */
  busy: boolean;
}

const HINT_KEY: Record<FaceLookupHint, TranslationKey> = {
  NONE: 'faceLookup.hint.NONE', TWO: 'faceLookup.hint.TWO', FAR: 'faceLookup.hint.FAR', SIDE: 'faceLookup.hint.SIDE',
  DARK: 'faceLookup.hint.DARK', MASK: 'faceLookup.hint.MASK', OK: 'faceLookup.hint.OK',
};

/**
 * 「顔：…」の 1 行。null＝出さない（候補の窓が出ている・操作員が止めた）。
 * lost＝探索が後端から消えた（再起動・時間切れ）
 */
export function faceLookupLine(view: FaceLookupView | null | undefined, opts: { starting?: boolean; lost?: boolean } = {}): FaceLookupLine | null {
  if (opts.lost) return { code: 'lost', tone: 'warn', key: 'faceLookup.line.lost', busy: false };
  if (!view) return opts.starting ? { code: 'sending', tone: 'info', key: 'faceLookup.line.sending', busy: true } : null;
  switch (view.stage) {
    case 'WAITING':
      if (view.ipadSeen) return { code: 'waiting', tone: 'info', key: 'faceLookup.line.waiting', busy: true };
      return (view.ageSeconds ?? 0) >= FACE_LOOKUP_IPAD_SILENT_SECONDS
        ? { code: 'ipadSilent', tone: 'warn', key: 'faceLookup.line.ipadSilent', busy: true }
        : { code: 'sending', tone: 'info', key: 'faceLookup.line.sending', busy: true };
    case 'ALIGNING':
      return { code: 'aligning', tone: 'info', key: 'faceLookup.line.aligning', busy: true,
        hintKey: view.hint && HINT_KEY[view.hint] ? HINT_KEY[view.hint] : undefined };
    case 'MATCHING': return { code: 'matching', tone: 'info', key: 'faceLookup.line.matching', busy: true };
    case 'FOUND':
      return faceLookupCards(view).length > 0 ? null : { code: 'notFound', tone: 'warn', key: 'faceLookup.line.notFound', busy: false };
    case 'NOT_FOUND': return { code: 'notFound', tone: 'warn', key: 'faceLookup.line.notFound', busy: false };
    case 'NO_SHOT': return { code: 'noShot', tone: 'warn', key: 'faceLookup.line.noShot', busy: false };
    case 'DECLINED': return { code: 'declined', tone: 'warn', key: 'faceLookup.line.declined', busy: false };
    case 'CAMERA_FAILED': return { code: 'cameraFailed', tone: 'warn', key: 'faceLookup.line.cameraFailed', busy: false };
    case 'ERROR': return { code: 'error', tone: 'warn', key: 'faceLookup.line.error', busy: false };
    default: return null;
  }
}

/** 釦の顔: 探している間は「停止」、それ以外は「顔で探す」 */
export function faceLookupButton(view: FaceLookupView | null | undefined, starting: boolean): 'start' | 'stop' {
  return starting || faceLookupLive(view?.stage) ? 'stop' : 'start';
}

/**
 * 釦を押したとき何をするか。
 * - 機能が切ってある／まだ分からない → 何もしない（釦自体が出ていない）
 * - 探している最中 → 止める（錠がかかった後でも止められる）
 * - 完了した伝票 → お客様は替えられないので始めず、理由を言う（黙って何もしない釦にしない）
 */
export function faceLookupPress(face: 'start' | 'stop', opts: { enabled: boolean; locked: boolean }): 'none' | 'stop' | 'locked' | 'start' {
  if (!opts.enabled) return 'none';
  if (face === 'stop') return 'stop';
  return opts.locked ? 'locked' : 'start';
}

/** 選んだ後に「以前の車」として並べる車（車番のあるものだけ・多く来た順は後端のまま・最大 4 台） */
export function faceLookupCars(cars: PlateHistoryCar[] | null | undefined): PlateHistoryCar[] {
  return (cars ?? []).filter(c => (c.plateNo ?? '').trim() !== '').slice(0, 4);
}

/**
 * 選んだ後の 1 行（「○○ を選びました。今日の車番は…」）をまだ出すか。
 * 客が別の人に替わった・外れた・錠がかかった・今日の車番が入った → もう出さない
 */
export function faceLookupChosenShown(chosen: { customerId: number } | null, tab: { customerId?: number | null; plateNo?: string | null; locked: boolean }): boolean {
  if (!chosen || tab.locked) return false;
  if (tab.customerId !== chosen.customerId) return false;
  return (tab.plateNo ?? '').trim() === '';
}

/** 候補の写真の添え字: 証明書の写真か、前に受付で撮った顔か */
export function faceLookupPhotoCaption(card: Pick<CounterFaceSearchCard, 'source'>): TranslationKey {
  return card.source === 'COUNTER' ? 'faceLookup.photo.counter' : 'faceLookup.photo.idDocument';
}

/**
 * 選んだ後に何を出すか: 今日の車番がまだ空なら 1 行（以前の車を押せる）、もう打ってあれば一言の toast だけ
 * （車番を変えて来た客＝操作員が先に今日の車番を打っているのが普通。打った車番は触らない）
 */
export function faceLookupAfterChoice(plateNo: string | null | undefined): 'line' | 'toast' {
  return (plateNo ?? '').trim() === '' ? 'line' : 'toast';
}

/** 候補を見分ける鍵（同じ会社の別の担当者を別人として扱う） */
export function faceLookupCardKey(card: Pick<CounterFaceSearchCard, 'customerId' | 'contactId'>): string {
  return `${card.customerId}:${card.contactId ?? ''}`;
}
