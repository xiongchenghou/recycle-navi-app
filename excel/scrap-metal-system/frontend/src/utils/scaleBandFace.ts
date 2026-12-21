import type { TruckBand, TruckBandKind } from './scaleTruckEntry';

/**
 * 開単の秤台条の見た目（裁定 238〔仮番〕・D 稿 BWQQB1Ujkupt2B48XzMcK1 の S1・大王 11-07「特别醒目…极其丝滑」）。
 *
 * <p>判断（行き先・予約・取り入れ）は {@code scaleTruckEntry} が持つ。ここは「その判断を、条の色・格の預填・
 * 二回計量の進み具合としてどう見せるか」だけ。条の大きさは状態で変えない（裁定 111）。</p>
 */

/**
 * 条の地の色の段。灰＝秤に車が無い・繋がっていない／琥珀＝揺れ・予約・断り／青＝入れられる／緑＝入れた直後／
 * recent＝車が降りた後の直前の値（大秤データ活用 第 1 条・D 稿 AtpaQw: 青の破線・数字は薄め＝今の秤の数ではない）
 */
export type ScaleBandTone = 'idle' | 'offline' | 'wait' | 'ready' | 'taken' | 'notice' | 'recent';

export function scaleBandTone(kind: TruckBandKind, hasNotice: boolean, takenAgeMs = 0): ScaleBandTone {
  if (hasNotice) return 'notice';
  // 入れた直後の 3 秒だけ緑。過ぎたら灰で次の計量（同じ行の皮重など）を待つ —— 読み値が同じまま緑を出し続けない
  if (kind === 'taken' && takenAgeMs >= SCALE_TAKEN_GREEN_MS) return 'idle';
  switch (kind) {
    case 'ready': return 'ready';
    case 'justLeft': return 'recent';
    case 'moving':
    case 'swing':
    case 'reserved':
    case 'waitTruck': return 'wait'; // ① 車待ち（D 稿 7BtAJkyZ）も予約と同じ段（押した人が待っている）
    // ③④ 2 回目を押す前の案内（D 稿 7BtAJkyZ: 琥珀）。軽い値・別のタブの車は灰（既定）
    case 'otherHint':
    case 'impossible':
    case 'again': return 'notice';
    case 'taken': return 'taken';
    case 'offline':
    case 'stepUnset': return 'offline';
    default: return 'idle';
  }
}

/**
 * 状態の札の字（{@code scale.state.*} の鍵の後ろ半分）。地の色の段と同じ字だが、① 車待ちだけは「揺れ」ではなく「車待ち」
 * （D 稿 7BtAJkyZ の札「車待ち／候车中」）。断りの一言が出ている間は段どおり（注意）
 */
export function scaleBandPillKey(kind: TruckBandKind, tone: ScaleBandTone): ScaleBandTone | 'truckWait' {
  return kind === 'waitTruck' && tone === 'wait' ? 'truckWait' : tone;
}

/**
 * 条（札・帯）を押せる見た目にするか（手の形・aria-disabled）。押したときの動きは scaleTruckQuiet.truckPressPc が決める。
 * 行き先が無いと入らない帯は、行き先がある時だけ
 */
export function scaleBandPressable(kind: TruckBandKind, hasTarget: boolean): boolean {
  switch (kind) {
    case 'ready':
    case 'other': return true; // ③ 帯を押すとそのタブへ移る（行き先が無くても移れる）
    case 'moving':
    case 'justLeft':
    case 'swing':
    case 'sameWeigh':
    case 'light': // ① 押すと車を待つ・待っている間はもう一度押すと今の値を入れる／③④ 2 回目を押すと入れる
    case 'waitTruck':
    case 'otherHint':
    case 'impossible':
    case 'again': return hasTarget;
    default: return false;
  }
}

/**
 * 帯の右の釦の字（{@code scale.band.*} の鍵の後ろ半分）。primary＝今押すべき（今までの塗った・琥珀の釦）／
 * secondary＝押せるが催さない（灰の枠・D 稿 7BtAJkyZ の ①③④）。kbd＝取り入れのキーを添えるか。
 * 断りの一言が出ている間は出さない。liveTakeable＝① 車待ちの間に今の値をそのまま入れられる（truckWaitTakeable）
 */
export type ScaleBandActionKey = 'take' | 'takeWhenStable' | 'escCancel' | 'waitBtn' | 'useLight' | 'goTab';
export interface ScaleBandAction { key: ScaleBandActionKey; weight: 'primary' | 'secondary'; kbd: boolean }

export function scaleBandAction(kind: TruckBandKind, hasTarget: boolean, hasNotice: boolean, liveTakeable = false): ScaleBandAction | null {
  if (hasNotice) return null;
  switch (kind) {
    case 'ready': return { key: 'take', weight: 'primary', kbd: true };
    case 'justLeft':
    case 'swing': return hasTarget ? { key: 'take', weight: 'primary', kbd: true } : null;
    case 'moving': return hasTarget ? { key: 'takeWhenStable', weight: 'primary', kbd: true } : null;
    case 'reserved': return { key: 'escCancel', weight: 'primary', kbd: false };
    // ① 軽い値: 押すと車を待つ（入れはしない）
    case 'light': return hasTarget ? { key: 'waitBtn', weight: 'secondary', kbd: true } : null;
    // ① 車待ち: 今の値が入れられる時だけ「650 を入れる」（Esc の取消は一言の方が言う）
    case 'waitTruck': return liveTakeable ? { key: 'useLight', weight: 'secondary', kbd: true } : null;
    // ③ 帯を押すとそのタブへ（キーは 1 回目の案内なので添えない）
    case 'other': return { key: 'goTab', weight: 'secondary', kbd: false };
    // ④ 1 回目は理由を言うだけ。押せることは見せるが催さない
    case 'impossible': return hasTarget ? { key: 'take', weight: 'secondary', kbd: true } : null;
    // ③④ 2 回目: 押せば入る
    case 'otherHint':
    case 'again': return hasTarget ? { key: 'take', weight: 'primary', kbd: true } : null;
    default: return null;
  }
}

/**
 * ①③④ の帯の一言（{@code scale.band.*} の鍵・差し込む値）。withTo＝後ろへ「→ 1 行目の総重量」を足すか
 * （次に押すと入る帯だけ。灰の帯は行き先を言わない＝催さない）。それ以外の帯は null（今までの一言）
 */
export interface ScaleQuietLine {
  key: 'light' | 'empty' | 'waitTruck' | 'other' | 'otherHint' | 'tooHeavy' | 'tooLight' | 'again';
  params: Record<string, string | number>;
  withTo: boolean;
}

/**
 * 秤が空なのに 0 に戻っていない分数（後端が 10 分から出す・大王 2026-12-21「照草稿做」）。「車ではありません」の帯だけ替える ——
 * 車待ち・予約・車が載っている間は今までどおり。知らせるだけで、押したときの動きは変えない
 */
export function scaleEmptyMin(band: TruckBand, emptyMin: number | null | undefined): number | null {
  return band.kind === 'light' && emptyMin != null ? emptyMin : null;
}

export function scaleQuietLine(band: TruckBand, emptyMin?: number | null): ScaleQuietLine | null {
  const empty = scaleEmptyMin(band, emptyMin);
  if (empty != null) return { key: 'empty', params: { w: band.text ?? '', m: empty }, withTo: false };
  switch (band.kind) {
    case 'light': return { key: 'light', params: { w: band.text ?? '' }, withTo: false };
    case 'waitTruck': return { key: 'waitTruck', params: { sec: band.leftSec ?? 0 }, withTo: true };
    case 'other': return { key: 'other', params: { tab: band.owner?.label ?? '' }, withTo: false };
    case 'otherHint': return { key: 'otherHint', params: { tab: band.owner?.label ?? '' }, withTo: true };
    // 比べた側が総重量＝皮重へ入れようとして重すぎる／比べた側が皮重＝総重量へ入れようとして軽すぎる
    case 'impossible': return band.bound
      ? { key: band.bound.field === 'gross' ? 'tooHeavy' : 'tooLight', params: { g: band.bound.text }, withTo: true }
      : null;
    case 'again': return { key: 'again', params: {}, withTo: true };
    default: return null;
  }
}

/**
 * 断りではなく知らせの一言。帯の色を琥珀にしない（灰のまま読ませる）。① 車が来ないまま 20 秒過ぎた
 * （D 稿 7BtAJkyZ: 待ちきれなかったら静かに元へ戻る・小秤の単を乱さない）
 */
export function scaleNoticeQuiet(key: string | null | undefined): boolean {
  return key === 'scale.wait.timeout';
}

/** 二回計量の 1 段。done＝もう入っている／now＝次に秤から入れる格／todo＝その後 */
export type ScaleStepState = 'done' | 'now' | 'todo';
export interface ScaleStep { field: 'gross' | 'tare' | 'net'; state: ScaleStepState }

const filled = (v: string | number | null | undefined) => v != null && String(v).trim() !== '' && Number(v) !== 0;

/**
 * 行き先の行の「① 総重量 → ② 皮重 → 正味」（販売は ① 皮重 → ② 総重量）。
 * 行き先が無い（行が無い・鍵が掛かった）なら空 —— 条の席は残し、字だけ出さない。
 */
export function scaleSteps(row: { grossWeight?: string | number | null; emptyWeight?: string | number | null } | undefined,
  isSale: boolean, targetField: 'gross' | 'tare' | null): ScaleStep[] {
  if (!row || !targetField) return [];
  const order: ('gross' | 'tare')[] = isSale ? ['tare', 'gross'] : ['gross', 'tare'];
  const done = { gross: filled(row.grossWeight), tare: filled(row.emptyWeight) };
  const steps: ScaleStep[] = order.map(field => ({
    field,
    state: field === targetField ? 'now' : done[field] ? 'done' : 'todo',
  }));
  steps.push({ field: 'net', state: done.gross && done.tare ? 'done' : 'todo' });
  return steps;
}

/**
 * 行き先の格の中に読み値を預填して見せるか。見せるだけで値は書かない（書くのはキー・条・小札を押したときだけ）。
 * 格に人の値が入っていれば出さない（手で打った値と読み値を重ねない）・断りの一言が出ている間も出さない。
 */
export function scaleGhostShown(input: { kind: TruckBandKind; hasNotice: boolean; cellValue: string | number | null | undefined; hasText: boolean }): boolean {
  if (input.hasNotice || !input.hasText) return false;
  if (input.kind !== 'ready' && input.kind !== 'moving' && input.kind !== 'reserved'
    && input.kind !== 'justLeft' && input.kind !== 'swing') return false;
  return !filled(input.cellValue);
}

/**
 * 格の預填の字の大きさ（px）。格の中に必ず収める —— 狭い窓（1280〜1440）の 94〜108px の格で
 * 5 桁（12,340）が 20px のままだと最大 22px 左へはみ出し、品名の下拉の矢印に重なった（本地窓の実測 11-07）。
 * 右の「kg」の席（36px）と左右の余白（8px）を除いた幅に、桁数×0.62em が入る大きさ。上限 20・下限 11。
 */
export function scaleGhostFontPx(cellWidth: number, text: string): number {
  const room = cellWidth - 36 - 8;
  const fit = Math.floor(room / (Math.max(1, text.length) * 0.62));
  return Math.max(11, Math.min(20, Number.isFinite(fit) ? fit : 20));
}

/** 「入れた直後」の緑を見せる時間（裁定 238: 緑＝入れた直後 3 秒）。過ぎたら灰（次の計量を待つ）へ戻す */
export const SCALE_TAKEN_GREEN_MS = 3000;

/**
 * 新しい配置（右の柱・裁定 287〔仮番〕）の大秤メーターの色（大王 11-18 問答卡「甲：第 2 稿原样」・D 稿 BmDxtGEK）。
 * 数字そのものに状態の色を付ける: 緑＝安定して取れる／琥珀＝揺れ・予約・ゆれ／白＝入れた（札と行は緑）／
 * 青＝車が降りた直後の安定値／暗い 0＝空の秤／灰＝未接続・単位未設定。
 *
 * <p>旧い配置の秤台条（{@link scaleBandTone}・裁定 238）の色は変えない —— こちらは柱の中だけで効く。
 * 入れてから 3 秒過ぎた後は数字を白から落ち着いた色（{@code settled}）へ下げ、同じ読み値を「入れた」と言い続けない。
 * 「入れる行が無い」（noRow）は読み値自体は安定しているので緑の数字のまま、下の行の字だけ琥珀にする（CSS 側）。</p>
 */
export type ScaleMeterTone = 'ready' | 'moving' | 'taken' | 'settled' | 'left' | 'zero' | 'none' | 'notice'
  /** 裁定 313: 同じ計量（降りる時の揺れ戻り）—— 灰の数字・催さない。① 軽い値・③ 別のタブの車もこの灰（D 稿 7BtAJkyZ） */
  | 'same'
  /** ① 車待ち（D 稿 7BtAJkyZ）: 青の札・薄い数字（まだ入らない）・窓の底に残りの帯 */
  | 'wait';

export function scaleMeterTone(kind: TruckBandKind, hasNotice: boolean, takenAgeMs = 0): ScaleMeterTone {
  if (hasNotice) return 'notice';
  switch (kind) {
    case 'ready':
    case 'noRow': return 'ready';
    case 'moving':
    case 'swing':
    case 'reserved': return 'moving';
    case 'taken': return takenAgeMs >= SCALE_TAKEN_GREEN_MS ? 'settled' : 'taken';
    case 'justLeft': return 'left';
    case 'sameWeigh':
    case 'light':
    case 'other': return 'same';
    case 'waitTruck': return 'wait';
    case 'otherHint':
    case 'impossible':
    case 'again': return 'notice';
    case 'zero': return 'zero';
    default: return 'none';
  }
}

/** 状態の灯を点滅させるか（揺れている間・車を待っている間だけ。数字そのものは点滅も震えもさせない） */
export function scaleMeterBlinks(kind: TruckBandKind): boolean {
  return kind === 'moving' || kind === 'swing' || kind === 'reserved' || kind === 'waitTruck';
}

/**
 * ① 車待ちの残りの帯（0〜1・窓の底）。20 秒で空になる。待っていなければ 0
 */
export function scaleWaitRemaining(leftSec: number | null | undefined, totalMs: number): number {
  if (leftSec == null || !Number.isFinite(leftSec) || totalMs <= 0) return 0;
  return Math.max(0, Math.min(1, (leftSec * 1000) / totalMs));
}

/**
 * 「直前の安定値」の残り時間の帯（0〜1）。車が降りてから {@code windowMs} で空になる。
 * 時刻が分からない・窓の外なら 0（帯を出さない）。
 */
export function scaleLeftRemaining(agoMs: number | null | undefined, windowMs: number): number {
  if (agoMs == null || !Number.isFinite(agoMs) || windowMs <= 0) return 0;
  return Math.max(0, Math.min(1, (windowMs - agoMs) / windowMs));
}

/** 「直前の安定値」を出しておく時間（大秤データ活用 第 1 条: 車が降りてから 60 秒） */
export const SCALE_JUST_LEFT_WINDOW_MS = 60_000;
