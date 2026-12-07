import type { CounterFaceLookupFrame, CounterFaceLookupGreeting, CounterFaceLookupResult, CounterFaceLookupStage, CounterFaceLookupVerdict } from '../api/counterAgent';
import type { TranslationKey } from '../i18n/types';

/**
 * 「顔で探す」の iPad 側（大王 2026-11-23・D 稿 PMLXkWKEqJ6rs4S9fTYt72）: どの頁を、いつまで出すか。
 * 🔴 判断はここだけ（JSX に書かない）。
 *
 * 守ること:
 * - 見つかった／見つからないで、iPad の頁も間（撮れました → 照らし合わせ → ありがとうございました）も同じ。
 *   PC は「見つからない」をすぐ閉じるので、探索が消えても途中の頁は最後まで出す
 * - 終わった後の頁（ありがとうございました・かしこまりました…）は、<b>いま出している頁の続き</b>としてしか出さない。
 *   再読込した iPad が、10 分前に終わった探索の「ありがとうございました」を出し直さない
 * - 「撮れました」は本当に撮れたときだけ（エンジンが落ちて止まったら「読み取りを中止しました」）
 *
 * 照らし合わせの後（大王 2026-12-04 問答卡・D 稿 W82Jmhxpcynd6MtWqS1T72・11-23「iPad に名前を出さない」を改める）:
 * - 1 人に絞れた（後端が greeting を付けた）ときだけ「おかえりなさいませ ○○ 様」と はい／いいえ（hello）
 * - 似ている方が何人か＝名前なしで「係員が確認します」（many）／見つからない＝「ようこそ」（none・顔を登録していない常連もここへ来るので「はじめて」とは言わない・大王 2026-12-07）
 * - 「はい」→「確認できました」（thanks）／「いいえ」→「かしこまりました。係員が確認します」（noted）
 * - PC が先に閉じた（別の方を選んだ・止めた）ら名前は引っ込む → hello はすぐ閉じる
 */
export type FaceScanScreen = 'intro' | 'scan' | 'lock' | 'match' | 'done' | 'retry' | 'declined' | 'camera' | 'failed'
  | 'hello' | 'many' | 'none' | 'thanks' | 'noted';

/** 照らし合わせの結果（後端の result・greeting の有無・お客様の答え） */
export interface FaceScanOutcome {
  result?: CounterFaceLookupResult | null;
  /** 名前付きの挨拶が来ているか（PC が閉じると false に戻る） */
  greeted?: boolean;
  answer?: 'YES' | 'NO' | null;
}

/** 「撮れました」を出す間 */
export const FACE_SCAN_LOCK_MS = 1_200;
/** 「照らし合わせています」を最低これだけ出す（結果が先に出ていても） */
export const FACE_SCAN_MATCH_MS = 2_500;
/** 「ありがとうございました」を出す間 */
export const FACE_SCAN_DONE_MS = 7_000;
/** 「かしこまりました」「カメラを使えませんでした」「読み取りを中止しました」を出す間 */
export const FACE_SCAN_NOTE_MS = 6_000;
/** 「おかえりなさいませ」で答えを待つ最長（答えが無ければ黙って閉じる・PC は候補のまま） */
export const FACE_SCAN_HELLO_MS = 60_000;
/** 「確認できました」を出す間 */
export const FACE_SCAN_THANKS_MS = 5_000;
/** 「もう一度」を押せる間（後端 RETRY_WINDOW と同じ）。過ぎたら頁を閉じる */
export const FACE_SCAN_RETRY_MS = 90_000;
/** 1 枚送ってから次の 1 枚までの間 */
export const FACE_SCAN_FRAME_GAP_MS = 100;
/** PC が押した後、iPad が自分でカメラを開くのを待つ間。過ぎたら「はじめる」を出す（大王 2026-11-25） */
export const FACE_SCAN_AUTO_OPEN_MS = 2_000;
/** この枚数つづけて合格で撮れる（後端 OK_FRAMES と同じ。進み具合の表示にだけ使う） */
export const FACE_SCAN_OK_FRAMES = 2;

/**
 * 実際に描く頁。案内の間に iPad が自分でカメラを開けている最中は、先に読み取りの頁を見せる
 * （案内が一瞬だけ出て消えるのを防ぐ）。自動で始められなかった探索だけ、案内の頁（「はじめる」）を出す
 */
export function faceScanVisible(shown: FaceScanScreen | null, lookupId: string | null, autoFailedId: string | null): FaceScanScreen | null {
  return shown === 'intro' && lookupId != null && lookupId !== autoFailedId ? 'scan' : shown;
}

const NOTES: readonly FaceScanScreen[] = ['done', 'declined', 'camera', 'failed', 'many', 'none', 'thanks', 'noted'];
/** 照らし合わせの後に出す頁 */
const RESULTS: readonly FaceScanScreen[] = ['hello', 'many', 'none', 'thanks', 'noted'];

/** 「おかえりなさいませ」の頁に出す 3 つ（null＝その欄は「—」・名前が無ければ「ご登録のお客様」） */
export interface FaceGreetingView { name: string | null; lastVisit: string | null; plateTail: string | null }

/** 後端の挨拶を、頁に出す形へ（日付は 2026/11/30・車番は数字 2 桁だけ）。来店回数は出さない（大王 2026-12-04） */
export function faceGreetingView(g: CounterFaceLookupGreeting | null | undefined): FaceGreetingView {
  const name = (g?.name ?? '').trim();
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(g?.lastVisit ?? '');
  const tail = /^\d{2}$/.test(g?.plateTail ?? '') ? (g?.plateTail as string) : null;
  return { name: name || null, lastVisit: day ? `${day[1]}/${day[2]}/${day[3]}` : null, plateTail: tail };
}

/** 照らし合わせ（2.5 秒）が済んだ後に出す頁 */
export function faceScanOutcomeScreen(stage: CounterFaceLookupStage | null | undefined, o: FaceScanOutcome | null | undefined): FaceScanScreen {
  if (stage !== 'FOUND' && stage !== 'NOT_FOUND') return 'done';
  if (o?.answer === 'YES') return 'thanks';
  if (o?.answer === 'NO') return 'noted';
  if (stage === 'NOT_FOUND' || o?.result === 'NONE') return 'none';
  if (o?.result === 'ONE') return o.greeted ? 'hello' : 'done';
  if (o?.result === 'MANY') return 'many';
  return 'done';
}

/**
 * 後端の段（null＝探索が無い・消えた）と、いま出している頁から、出したい頁を決める。null＝何も出さない
 */
export function faceScanTarget(stage: CounterFaceLookupStage | null | undefined, shown: FaceScanScreen | null): FaceScanScreen | null {
  switch (stage ?? null) {
    case 'WAITING': return 'intro';
    case 'ALIGNING': return 'scan';
    case 'MATCHING': return 'match';
    case 'FOUND':
    case 'NOT_FOUND':
      if (shown != null && RESULTS.includes(shown)) return shown;
      return shown === 'scan' || shown === 'lock' || shown === 'match' || shown === 'done' ? 'done' : null;
    case 'ERROR':
      if (shown === 'lock' || shown === 'match' || shown === 'done') return 'done';
      return shown === 'scan' || shown === 'failed' ? 'failed' : null;
    case 'NO_SHOT':
      // 「はじめる」を押さないまま時間切れ（誰も居なかった）は、黙って閉じる
      return shown === 'scan' || shown === 'retry' ? 'retry' : null;
    case 'DECLINED':
      return shown === 'intro' || shown === 'scan' || shown === 'retry' || shown === 'declined' ? 'declined' : null;
    case 'CAMERA_FAILED':
      return shown === 'intro' || shown === 'scan' || shown === 'retry' || shown === 'camera' ? 'camera' : null;
    default:
      // 探索が無い・操作員が止めた: 撮れた後の頁は最後まで続け、終わりの頁は時間まで出す。それ以外は閉じる
      if (shown === 'lock' || shown === 'match') return 'done';
      return shown != null && NOTES.includes(shown) ? shown : null;
  }
}

export interface FaceScanStep {
  /** 次に出す頁（いまと同じなら据え置き・null＝閉じる） */
  screen: FaceScanScreen | null;
  /** あと何 ms でもう一度決め直すか（null＝段が変わるまで待つ） */
  waitMs: number | null;
}

const stay = (screen: FaceScanScreen, limit: number, shownForMs: number): FaceScanStep =>
  ({ screen, waitMs: Math.max(0, limit - shownForMs) });

/**
 * いま出している頁（shown）を shownForMs 出したところで、次に何を出すか。
 * 撮れた後は 撮れました（1.2 秒）→ 照らし合わせ（2.5 秒以上）→ ありがとうございました（7 秒）と必ず順に進む
 */
export function faceScanStep(shown: FaceScanScreen | null, shownForMs: number, stage: CounterFaceLookupStage | null | undefined, outcome?: FaceScanOutcome | null): FaceScanStep {
  const target = faceScanTarget(stage, shown);
  const go: FaceScanStep = { screen: target, waitMs: target === shown ? null : 0 };
  switch (shown) {
    case 'scan':
      return target === 'match' || target === 'done' ? { screen: 'lock', waitMs: 0 } : go;
    case 'lock':
      if (target !== 'match' && target !== 'done') return go;
      return shownForMs < FACE_SCAN_LOCK_MS ? stay('lock', FACE_SCAN_LOCK_MS, shownForMs) : { screen: 'match', waitMs: 0 };
    case 'match':
      if (target !== 'done') return go;
      return shownForMs < FACE_SCAN_MATCH_MS ? stay('match', FACE_SCAN_MATCH_MS, shownForMs) : { screen: faceScanOutcomeScreen(stage, outcome), waitMs: 0 };
    case 'done':
      if (target !== 'done') return go;
      return shownForMs < FACE_SCAN_DONE_MS ? stay('done', FACE_SCAN_DONE_MS, shownForMs) : { screen: null, waitMs: 0 };
    case 'hello': {
      if (target !== 'hello') return go;
      if (outcome?.answer === 'YES') return { screen: 'thanks', waitMs: 0 };
      if (outcome?.answer === 'NO') return { screen: 'noted', waitMs: 0 };
      // PC が閉じた（名前が引っ込んだ）・時間切れ → 黙って閉じる
      if (!outcome?.greeted) return { screen: null, waitMs: 0 };
      return shownForMs < FACE_SCAN_HELLO_MS ? stay('hello', FACE_SCAN_HELLO_MS, shownForMs) : { screen: null, waitMs: 0 };
    }
    case 'thanks':
      if (target !== shown) return go;
      return shownForMs < FACE_SCAN_THANKS_MS ? stay(shown, FACE_SCAN_THANKS_MS, shownForMs) : { screen: null, waitMs: 0 };
    case 'many':
    case 'none':
      if (target !== shown) return go;
      return shownForMs < FACE_SCAN_DONE_MS ? stay(shown, FACE_SCAN_DONE_MS, shownForMs) : { screen: null, waitMs: 0 };
    case 'noted':
    case 'declined':
    case 'camera':
    case 'failed':
      if (target !== shown) return go;
      return shownForMs < FACE_SCAN_NOTE_MS ? stay(shown, FACE_SCAN_NOTE_MS, shownForMs) : { screen: null, waitMs: 0 };
    case 'retry':
      if (target !== 'retry') return go;
      return shownForMs < FACE_SCAN_RETRY_MS ? stay('retry', FACE_SCAN_RETRY_MS, shownForMs) : { screen: null, waitMs: 0 };
    default:
      return go;
  }
}

/** 上の 3 つの札（ご案内／お顔の確認／完了）のうち、いまどれか */
export function faceScanPhase(screen: FaceScanScreen): 0 | 1 | 2 {
  if (screen === 'intro') return 0;
  return screen === 'done' || screen === 'declined' || screen === 'camera' || screen === 'failed' || RESULTS.includes(screen) ? 2 : 1;
}

/** 読み取りの頁の色: 合っている＝青／直してほしい＝琥珀 */
export type FaceScanMood = 'hold' | 'adjust';
export type FaceScanHint = Exclude<CounterFaceLookupVerdict, 'OK'>;

const ADJUST: readonly FaceScanHint[] = ['NONE', 'TWO', 'FAR', 'SIDE', 'DARK', 'MASK'];

/** 直してほしい所（null＝合っている・まだ 1 枚も見ていない） */
export function faceScanHint(verdict: CounterFaceLookupVerdict | null | undefined): FaceScanHint | null {
  return verdict != null && (ADJUST as readonly string[]).includes(verdict) ? (verdict as FaceScanHint) : null;
}

export function faceScanMood(verdict: CounterFaceLookupVerdict | null | undefined): FaceScanMood {
  return faceScanHint(verdict) ? 'adjust' : 'hold';
}

export type FaceScanCheckState = 'ok' | 'bad' | 'pend' | 'idle';
export const FACE_SCAN_CHECKS = ['one', 'distance', 'front', 'light', 'whole'] as const;
export type FaceScanCheck = typeof FACE_SCAN_CHECKS[number];

/**
 * 左の 5 行（お一人・距離・正面・明るさ・お顔全体）。
 * 後端が true/false を返した行はそのまま。まだ見ていない行は、誰も写っていなければ灰（idle）、
 * 直してほしい所が有るなら灰（その先は見ていない）、合っている最中なら点滅（pend）
 */
export function faceScanChecks(frame: Pick<CounterFaceLookupFrame, 'verdict' | FaceScanCheck> | null | undefined): Record<FaceScanCheck, FaceScanCheckState> {
  const rest: FaceScanCheckState = frame == null || frame.verdict == null || frame.verdict === 'OK' ? 'pend' : 'idle';
  const out = {} as Record<FaceScanCheck, FaceScanCheckState>;
  for (const k of FACE_SCAN_CHECKS) {
    const v = frame?.[k];
    out[k] = v === true ? 'ok' : v === false ? 'bad' : rest;
  }
  return out;
}

/** 続けて合格した枚数（合格で +1・直してほしい所が出たら 0・見てもらえなかった 1 枚は数えない） */
export function faceScanStreak(prev: number, verdict: CounterFaceLookupVerdict | null | undefined): number {
  if (verdict == null) return prev;
  return verdict === 'OK' ? prev + 1 : 0;
}

/** 右の大きい数字（0〜100）。撮れる枚数に対して何枚つづけて合格したか */
export function faceScanPercent(streak: number): number {
  return Math.round(Math.max(0, Math.min(1, streak / FACE_SCAN_OK_FRAMES)) * 100);
}

/** 止めるまでの残り秒（切り上げ・0 で止める） */
export function faceScanSecondsLeft(alignSeconds: number | null | undefined, elapsedMs: number): number {
  const total = Number.isFinite(alignSeconds) && (alignSeconds as number) > 0 ? (alignSeconds as number) : 20;
  return Math.max(0, Math.ceil(total - elapsedMs / 1000));
}

const HEAD: Record<FaceScanHint, TranslationKey> = {
  NONE: 'counterTablet.faceScan.hint.NONE.head', TWO: 'counterTablet.faceScan.hint.TWO.head', FAR: 'counterTablet.faceScan.hint.FAR.head',
  SIDE: 'counterTablet.faceScan.hint.SIDE.head', DARK: 'counterTablet.faceScan.hint.DARK.head', MASK: 'counterTablet.faceScan.hint.MASK.head',
};
const BIG: Record<FaceScanHint, TranslationKey> = {
  NONE: 'counterTablet.faceScan.hint.NONE.big', TWO: 'counterTablet.faceScan.hint.TWO.big', FAR: 'counterTablet.faceScan.hint.FAR.big',
  SIDE: 'counterTablet.faceScan.hint.SIDE.big', DARK: 'counterTablet.faceScan.hint.DARK.big', MASK: 'counterTablet.faceScan.hint.MASK.big',
};
const SUB: Record<FaceScanHint, TranslationKey> = {
  NONE: 'counterTablet.faceScan.hint.NONE.sub', TWO: 'counterTablet.faceScan.hint.TWO.sub', FAR: 'counterTablet.faceScan.hint.FAR.sub',
  SIDE: 'counterTablet.faceScan.hint.SIDE.sub', DARK: 'counterTablet.faceScan.hint.DARK.sub', MASK: 'counterTablet.faceScan.hint.MASK.sub',
};

export interface FaceScanCopy { head: TranslationKey; big: TranslationKey; sub: TranslationKey }

/**
 * 読み取りの頁の 3 つの文（見出し・右の大きい字・その下の説明）。
 * 輪がカメラの側へ寄っている（left/right）間は、合っている最中と「正面を向いて」の見出しを「左/右のカメラを見てください」に替える
 * （カメラを見る＝正面。大王 2026-11-24 草稿 Bxwm1jAH）。他の直してほしい所はその見出しのまま
 */
export function faceScanCopy(verdict: CounterFaceLookupVerdict | null | undefined, layout: FaceScanLayout = 'center'): FaceScanCopy {
  const hint = faceScanHint(verdict);
  const copy: FaceScanCopy = hint
    ? { head: HEAD[hint], big: BIG[hint], sub: SUB[hint] }
    : { head: 'counterTablet.faceScan.scan.head', big: 'counterTablet.faceScan.scan.big', sub: 'counterTablet.faceScan.scan.sub' };
  if (layout !== 'center' && (hint == null || hint === 'SIDE')) {
    copy.head = layout === 'left' ? 'counterTablet.faceScan.scan.lookLeft' : 'counterTablet.faceScan.scan.lookRight';
  }
  return copy;
}

/**
 * 受付 iPad の前面カメラの縁（会社設定「iPad のカメラ位置」・後端 CounterFaceSearchSettings.CAMERA_SIDES と同じ 4 つ）。
 * AUTO＝iPad の向きから判じる
 */
export type FaceCameraSetting = 'AUTO' | 'LEFT' | 'RIGHT' | 'TOP';
export const FACE_CAMERA_SETTINGS: readonly FaceCameraSetting[] = ['AUTO', 'LEFT', 'RIGHT', 'TOP'];
/** 取景の輪をどこに置くか（center＝今までの真ん中の頁） */
export type FaceScanLayout = 'left' | 'right' | 'center';
/** iPad の向き。orientation＝window.orientation（iOS の旧 API・90/-90/0/180）、screenAngle＝screen.orientation.angle（0/90/180/270） */
export interface FaceScanAngle { orientation?: number | null; screenAngle?: number | null }

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * 向きから、横置きのときカメラがどちらの縁に来るかを判じる。縦持ちで上の縁にカメラがある iPad（店のもの）を
 * 左へ回す（90）と左・右へ回す（-90／270）と右。縦置き・分からないときは null。
 * ⚠️ 角度の向きは WebKit の定義どおりのはず（実機で未確認）→「はじめる」の合図に角度を添えてログで確かめる
 */
export function faceCameraEdge(a: FaceScanAngle): 'LEFT' | 'RIGHT' | null {
  const deg = finite(a.orientation) ? a.orientation : finite(a.screenAngle) ? a.screenAngle : null;
  if (deg == null) return null;
  const n = ((Math.round(deg) % 360) + 360) % 360;
  if (n === 90) return 'LEFT';
  if (n === 270) return 'RIGHT';
  return null;
}

/** 輪の位置。設定が先（LEFT/RIGHT/TOP）、AUTO・知らない値は向きから。判じられなければ真ん中（今までの頁より悪くしない） */
export function faceScanLayout(setting: string | null | undefined, a: FaceScanAngle): FaceScanLayout {
  if (setting === 'LEFT') return 'left';
  if (setting === 'RIGHT') return 'right';
  if (setting === 'TOP') return 'center';
  const edge = faceCameraEdge(a);
  return edge === 'LEFT' ? 'left' : edge === 'RIGHT' ? 'right' : 'center';
}

/** 「はじめる」に添えて後端のログへ残す合図（輪の位置と、判じるのに使った角度だけ。顔・個人の情報は入れない） */
export function faceScanBeginDetail(layout: FaceScanLayout, a: FaceScanAngle): string {
  const angle = finite(a.orientation) ? `o${Math.round(a.orientation)}` : finite(a.screenAngle) ? `a${Math.round(a.screenAngle)}` : 'none';
  return `${layout}.${angle}`;
}

/** 探索がもう無い（409）ときに覚えておく形 */
export const FACE_SCAN_GONE = { id: null, stage: null } as const;

/** 送る 1 枚の大きさ（長辺）。少し離れて立っても顔が 50px を切らないように（大王 2026-11-25） */
export const FACE_SCAN_FRAME_EDGE = 1280;
/** 後端が受け取る 1 枚の上限（CounterFaceLookupService.MAX_BYTES と同じ） */
export const FACE_SCAN_FRAME_MAX_BYTES = 600_000;
const FRAME_QUALITIES = [0.8, 0.6, 0.4] as const;

/** 上限に収まるまで JPEG の質を下げる。どれも収まらなければ null（送らない） */
export function faceScanEncode(encode: (quality: number) => string): string | null {
  for (const q of FRAME_QUALITIES) {
    const url = encode(q);
    const base64 = faceScanBase64(url);
    if (base64 && Math.floor(base64.length * 3 / 4) <= FACE_SCAN_FRAME_MAX_BYTES) return url;
  }
  return null;
}

/** canvas の dataURL から base64 だけ取り出す（形が違えば null＝送らない） */
export function faceScanBase64(dataUrl: string | null | undefined): string | null {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? '');
  return m ? m[1] : null;
}
