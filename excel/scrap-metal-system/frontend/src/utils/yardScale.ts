import type { YardArrival, YardScaleNow } from '../api/yardArrivals';
import { plateKey, plateWriteOf } from './yardArrival';
import type { ScaleField } from './scaleTake';
import type { TruckPress } from './scaleTruckEntry';

/**
 * F8（総重量）／F9（皮重）を押した瞬間、大秤の上の車を車号へどう扱うか（大王 2026-11-24 問答卡「读得稳就直接填」・
 * D 稿 KiDWLsH5 情形 6〜15・Q1〜Q5）。重量の取り入れ（裁定 228）は先に済んでいて、ここは<b>車号だけ</b>を決める。
 *
 * <p>芯は 254／256 と同じ: <b>迷ったら書かない・手で打った車号は決して上書きしない・客は選ばない</b>。
 * 254「自動で書かない」の例外は、車号が空（または青の未確定）で大秤のカメラ 2 台が同じ番号・四要素も揃ったときの
 * <b>この一押しだけ</b>。</p>
 */

export type { ScaleField };

/** 大秤の重さを取った（予約した）合図。ScaleEntryLayer が出し、hooks/useYardScalePress.ts が聞く */
export const YARD_SCALE_PRESS_EVENT = 'yard-scale-press';
/** moving＝秤が止まる前に押した（予約・揺れの値）。今の車の秤の記録がまだ無いので、後端は前の乗り降りを錨にしない */
export interface YardScalePressDetail { tabId: string; field: ScaleField; moving?: boolean }
export function emitYardScalePress(tabId: string, field: ScaleField, moving = false): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<YardScalePressDetail>(YARD_SCALE_PRESS_EVENT, { detail: { tabId, field, moving } }));
}

/**
 * この押し方は秤が止まる前か（A 審 #1880 RETURN）。予約（揺れている間の F8）と揺れの値の取り入れは止まる前。
 * 「直前」（降りた後 60 秒以内）は止まった値なので違う —— 降りた車の乗り降りで正しい。
 */
export function scalePressMoving(action: TruckPress): boolean {
  return action.do === 'reserve' || (action.do === 'take' && action.recent?.mode === 'UNSTABLE');
}

/** 判断に要るタブの今 */
export interface ScalePressTab {
  /** いまの車号（空＝まだ打っていない） */
  plateNo: string;
  /** 車牌詳細のどれかが入っている */
  hasPlateDetail: boolean;
  /** 客がもう決まっている・名前を打ち始めている */
  hasCustomer: boolean;
  /** 保存済み・印刷済み・保存中など、車号を書いてはいけない */
  locked: boolean;
  /** いま青の未確定で出している車（plateKey）。無ければ null */
  pendingKey: string | null;
  /** このタブで<b>反対の格</b>（総重量なら皮重・皮重なら総重量）を取ったとき大秤の上に居た車（plateKey）。販売は皮重が先 */
  otherKey: string | null;
  /** このタブで「元に戻す」をした車（もう自動では書かない） */
  declinedKeys: readonly string[];
}

export type ScaleCameraAction =
  /** 何もしない（居ない・読めない・二台で曖昧・撤回した車・書けない状態） */
  | { do: 'none' }
  /** まだ読んでいる。少し後に聞き直す */
  | { do: 'reading' }
  /** 大秤の写りがまだ無い（F8 を押した後に写ることがある）。「読取中…」を出して聞き直す（大王 2026-11-24 問答卡「等最多 40 秒，到了自动填」） */
  | { do: 'wait' }
  /** 直接書く。replacedKey＝それまで青の未確定にしていた別の車（「選んでいた ○○ から替えました」） */
  | { do: 'write'; key: string; replacedKey: string | null }
  /** 読みが弱い。青の未確定にするだけ（Enter で入れる・256 と同じ） */
  | { do: 'pending'; key: string }
  /** 車号はもう同じ。緑の「カメラ一致」 */
  | { do: 'match'; key: string }
  /** 黄の注意だけ（止めない・変えない） */
  | { do: 'hint'; kind: ScaleHintKind; key: string };

/**
 * - mismatch: 車号はもう入っていて、大秤の上の車と違う（Q2: 替える釦は付けない）
 * - otherTab: 大秤の上の車は別のタブで開いている（Q1: 書かない・注意だけ）
 * - tareDiff: 総重量のときと皮重のときで大秤の上の車が違う（どちらが先でも）
 * - scaleCar: 車号は空だが客が先に決まっている —— その客の車とは限らないので書かず、大秤の上の車を見せるだけ
 */
export type ScaleHintKind = 'mismatch' | 'otherTab' | 'tareDiff' | 'scaleCar';

/**
 * @param now           後端の答え（null＝聞けなかった）
 * @param tab           このタブの今（聞き直すたびに取り直す —— 読んでいる間に打った車号を上書きしないため）
 * @param otherPlateNos <b>他の</b>タブの車号
 */
export function scaleCameraAction(
  now: YardScaleNow | null | undefined,
  tab: ScalePressTab,
  otherPlateNos: readonly string[],
): ScaleCameraAction {
  if (!now || tab.locked) return { do: 'none' };
  if (now.state === 'READING') return { do: 'reading' };
  // 写りがまだ無い: 車号が空のときだけ待つ（打ってあれば比べる相手を待つ意味がない）
  if (now.state === 'NONE') return String(tab.plateNo ?? '').trim() === '' ? { do: 'wait' } : { do: 'none' };
  if (now.state !== 'SOLID' && now.state !== 'WEAK') return { do: 'none' };
  const key = plateKey(now.plateNo);
  if (key === '') return { do: 'none' };

  // 総重量と皮重で大秤の上の車が違う（どちらも読めたときだけ・どちらが先でも）。車号・重量はそのまま
  if (tab.otherKey && tab.otherKey !== key) return { do: 'hint', kind: 'tareDiff', key };

  const current = plateKey(tab.plateNo);
  if (current !== '' || String(tab.plateNo ?? '').trim() !== '') {
    return current === key ? { do: 'match', key } : { do: 'hint', kind: 'mismatch', key };
  }
  if (tab.declinedKeys.includes(key)) return { do: 'none' };
  if (otherPlateNos.some(p => plateKey(p) === key)) return { do: 'hint', kind: 'otherTab', key };
  // 車牌詳細だけ・客だけ先に入っている伝票へは書かない（その客の車とは限らない）
  if (tab.hasPlateDetail || tab.hasCustomer) return { do: 'hint', kind: 'scaleCar', key };

  if (now.state === 'SOLID' && now.full === true && now.region && now.classNo && now.kana) {
    return { do: 'write', key, replacedKey: tab.pendingKey && tab.pendingKey !== key ? tab.pendingKey : null };
  }
  return { do: 'pending', key };
}

/** 後端の答えを、預填と同じ形の 1 台にする（書く道・小図・読みの表示を預填と共有する） */
export function arrivalOfScale(now: YardScaleNow): YardArrival {
  return {
    id: now.eventId ?? 0,
    plateNo: plateKey(now.plateNo),
    region: now.region ?? null,
    classNo: now.classNo ?? null,
    kana: now.kana ?? null,
    full: now.full === true,
    seenAt: now.seenAt ?? null,
    firstSeenAt: now.seenAt ?? null,
    imageEventId: now.imageEventId ?? null,
    location: 'SCALE',
  };
}

/**
 * 聞き直す間隔と、諦めるまで（F8／F9 を押した時から数える）。
 * 40 秒は大王 2026-11-24 問答卡「等最多 40 秒，到了自动填」: 11-24 の回放（大秤 38 台）で、押した時点で
 * 大秤の写りが無かった 30 台のうち 8 台は、押した後 40 秒以内に写りが届いた。
 */
export const SCALE_READING_RETRY_MS = 1500;
export const SCALE_READING_GIVE_UP_MS = 40_000;

/**
 * この答えの後も聞き続けるか。読んでいる最中・写りがまだ無い・弱い読み（青の未確定）は聞き続ける ——
 * 弱い読みも、後から写りが揃えば直接書ける。書いた・注意を出した・一致・何もしないは、そこで終わる。
 */
export function scaleKeepAsking(action: ScaleCameraAction): boolean {
  return action.do === 'reading' || action.do === 'wait' || action.do === 'pending';
}

/** 直接書いた後の札が自分で畳まれるまで（大王 2026-11-24 Q4「5 秒或下一个操作，先到先收」） */
export const SCALE_CHIP_MS = 5000;

/** 書いた値がまだ書いたときのままか（角標「カメラ」を出し続けるか）。人が 1 字でも直したら外す */
export function cameraWriteIntact(
  written: { key: string; region: string; classNo: string; kana: string } | null | undefined,
  tab: { plateNo: string; region?: string | null; classNo?: string | null; kana?: string | null },
): boolean {
  if (!written) return false;
  return plateKey(tab.plateNo) === written.key
    && (tab.region ?? '') === written.region && (tab.classNo ?? '') === written.classNo && (tab.kana ?? '') === written.kana;
}

/** 書いたときに覚える値（{@link cameraWriteIntact} で比べる） */
export function writtenOf(arrival: YardArrival): { key: string; region: string; classNo: string; kana: string } {
  const w = plateWriteOf(arrival);
  return { key: w.plateNo, region: w.region, classNo: w.classNo, kana: w.kana };
}

/** 車号の欄の右上の角標（90×16 の 1 枠・D 稿「角標は 1 か所で状態が替わる」） */
export type YardTagState = 'reading' | 'camera' | 'match' | 'pending' | null;

/**
 * 優先: 読取中… ＞ カメラ（直接書いた値のまま） ＞ カメラ一致 ＞ カメラ・未確定（青の預填）。
 * @param matchKey F8／F9 で「車号はもう同じ」だった車（plateKey）。車号が替われば出さない
 */
export function yardTagState(o: {
  reading: boolean; cameraIntact: boolean; matchKey: string | null | undefined; plateNo: string; prefillShown: boolean;
}): YardTagState {
  if (o.reading) return 'reading';
  if (o.cameraIntact) return 'camera';
  if (o.matchKey && plateKey(o.plateNo) === o.matchKey) return 'match';
  if (o.prefillShown && String(o.plateNo ?? '') === '') return 'pending';
  return null;
}

/** 車号の欄の下に浮かせる物は 1 つだけ（黄の注意 ＞ 書いた後の札 ＞ 来車の札） */
export type YardFloat = 'hint' | 'chip' | 'card' | null;
export function yardFloatOf(o: {
  hint: { plateAt: string } | null | undefined; plateNo: string; chip: boolean; cameraIntact: boolean; card: boolean;
}): YardFloat {
  if (o.hint && o.hint.plateAt === (o.plateNo ?? '')) return 'hint';
  if (o.chip && o.cameraIntact) return 'chip';
  return o.card ? 'card' : null;
}
