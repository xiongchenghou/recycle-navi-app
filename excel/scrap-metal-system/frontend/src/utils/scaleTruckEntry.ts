import type { ScaleOne, ScaleTakeMode } from '../api/scale';
import type { TranslationKey } from '../i18n/types';
import type { ScaleFieldMark, SlipFormItem } from '../types';
import { floorToStep, formatScaleKg, scaleFieldOfCol, type ScaleField } from './scaleTake';

/**
 * 大秤の重量の入れ方（裁定 215〔仮番〕・D 稿 PiCkhwnowp4KiSsLPjdvLF・大王 11-06「8 条全要」）の判断だけを置く純関数。
 * 開単頁は呼ぶだけ。外場の標示も同じ規則を使う。
 *
 * <ul>
 *   <li>🔴 自動で取り込まない。車が秤に載っても、人が押すまで欄は変わらない</li>
 *   <li>🔴 単を自動で切り替えない。行き先の文に車号を出して人に気付かせる</li>
 *   <li>🔴 読み値 1 つを 2 行へ入れない（「上と同じ」は複写で、取秤に数えない）</li>
 *   <li>🔴 Enter の経路は変えない（光標が変わるのは大秤から入れた直後だけ）</li>
 * </ul>
 */

/**
 * 車が降りた後の秤はこの重さ以下で止まることがある。予約をここで撃つと空の値が格に入る（scale-agent の ZERO_BAND と同じ 20 kg）。
 * 直前の値（第 1 条）を帯に出すのも秤がこの重さ以下へ戻った間だけ（後端の「0 付近」と同じ口径）
 */
export const RESERVE_ZERO_BAND_KG = 20;

/** 実機（11-06 真車 2 回）: 上秤から安定まで 5〜7 秒、安定は 7〜8 秒で車が去る */
export const RESERVE_TIMEOUT_MS = 20_000;

export type TruckRow = Pick<SlipFormItem, 'grossWeight' | 'emptyWeight' | 'scaleMarks'>;
export interface ScaleTarget { row: number; col: number; field: ScaleField }

const cellText = (row: TruckRow, field: ScaleField) => (field === 'gross' ? row.grossWeight : row.emptyWeight);
const isBlank = (value: string | null | undefined) => value == null || String(value).trim() === '';
const colOf = (field: ScaleField) => (field === 'gross' ? 1 : 2);
const firstField = (isSale: boolean): ScaleField => (isSale ? 'tare' : 'gross');
const secondField = (isSale: boolean): ScaleField => (isSale ? 'gross' : 'tare');

/** 印がまだ本当か。手で値を変えたら印は嘘になる（表記の違い「5620.0」では嘘にしない） */
export function scaleMarkValid(row: TruckRow, field: ScaleField): boolean {
  const mark = row.scaleMarks?.[field];
  const text = cellText(row, field);
  return !!mark && !isBlank(text) && Number(text) === mark.value;
}

/** 2 回目を待っている行か。手打ちの行は待ちと見なさない。複写は連環の続きなので数える */
function waitsSecond(row: TruckRow, isSale: boolean): boolean {
  return scaleMarkValid(row, firstField(isSale)) && isBlank(cellText(row, secondField(isSale)));
}

/**
 * 大秤の値を次に入れる格。焦点が重量格ならその格。
 * 無ければ「2 回目を待っている行」→「最初の空行」の順。{@code usable} は前の行待ちで使えない行を飛ばすため。
 */
export function truckTarget(
  rows: readonly TruckRow[], isSale: boolean, focus: { row: number; col: number } | null,
  usable: (row: number) => boolean = () => true,
): ScaleTarget | null {
  const focusField = focus ? scaleFieldOfCol(focus.col) : null;
  if (focus && focusField && rows[focus.row]) return { row: focus.row, col: focus.col, field: focusField };
  const second = secondField(isSale);
  for (let row = 0; row < rows.length; row++) {
    if (usable(row) && waitsSecond(rows[row], isSale)) return { row, col: colOf(second), field: second };
  }
  const first = firstField(isSale);
  for (let row = 0; row < rows.length; row++) {
    if (usable(row) && isBlank(rows[row].grossWeight) && isBlank(rows[row].emptyWeight)) {
      return { row, col: colOf(first), field: first };
    }
  }
  return null;
}

/**
 * F8（総重量）・F9（皮重）の行き先（裁定 228）。光標の行のその格。
 * 光標の行のその格がもう埋まっていて光標もそこに無ければ、消さずに次の行へ（複数品目で 1 行目に光標を残したまま次を量る）。
 * 光標がその格の上なら上書き（⇧F9 と同じ・自分で選んだ格）。
 */
export function truckTargetFor(
  field: ScaleField, rows: readonly TruckRow[], focus: { row: number; col: number } | null,
  usable: (row: number) => boolean = () => true,
): ScaleTarget | null {
  const col = colOf(field);
  const at = (row: number): ScaleTarget => ({ row, col, field });
  if (focus && rows[focus.row] && (focus.col === col || isBlank(cellText(rows[focus.row], field)))) return at(focus.row);
  const find = (test: (row: TruckRow) => boolean) => {
    const row = rows.findIndex((value, index) => usable(index) && test(value));
    return row >= 0 ? at(row) : null;
  };
  if (field === 'gross') return find((row) => isBlank(row.grossWeight));
  return find((row) => Number(row.grossWeight) > 0 && isBlank(row.emptyWeight))
    ?? find((row) => isBlank(row.grossWeight) && isBlank(row.emptyWeight));
}

/** 大秤から入れた直後の光標の列。1 回目 → 同じ行の 2 回目、2 回目 → ダスト（列 3） */
export function truckNextCol(col: number, isSale: boolean): number {
  const field = scaleFieldOfCol(col);
  return field === firstField(isSale) ? colOf(secondField(isSale)) : 3;
}

export type TruckBandKind = 'hidden' | 'offline' | 'stepUnset' | 'zero' | 'reserved' | 'moving' | 'taken' | 'noRow' | 'ready'
  /** 大秤データ活用 第 1 条: 車が降りた後もまだ取れる直前の安定値 */
  | 'justLeft'
  /** 第 2 条: 揺れが続いていて取れる値 */
  | 'swing'
  /** 裁定 313: この単で最後に大秤から入れた値と ±20kg の安定値＝同じ計量（灰・催さない・押せば入る） */
  | 'sameWeigh'
  // ── 以下は PC の開単頁だけ（utils/scaleTruckQuiet.truckBandPc が出す・truckBand は出さない＝外場には来ない）
  //    小秤の単を大秤で乱さない（大王 2026-12-05 D 稿 7BtAJkyZ「全按草稿做」）
  /** ① 700kg 未満＝車ではない（灰・格に預填しない・押すと車を待つ） */
  | 'light'
  /** ① 車を待っている（20 秒・最初の 700kg 以上の安定値を自動で入れる） */
  | 'waitTruck'
  /** ③ この車はもう別のタブで入れた（灰・押すと 1 回目は otherHint） */
  | 'other'
  /** ③ もう一度押すとこの単にも入れる */
  | 'otherHint'
  /** ④ ありえない値（皮重が総重量以上・総重量が皮重以下）。押すと 1 回目は again */
  | 'impossible'
  /** ④ もう一度押すとこのまま入れる */
  | 'again';

/**
 * 押すと取れる「普通でない」値（第 1・2 条）。text は切り下げ後（格に入る数の見込み・決めるのは後端）。
 * JUST_LEFT の seq はその安定値の番号・UNSTABLE の value は生の「一番長く出ていた値」（後端へ送り返す）
 */
export type TruckRecent =
  | { mode: 'JUST_LEFT'; seq: number; value: number; text: string; agoMs: number }
  | { mode: 'UNSTABLE'; value: number; text: string; minText: string; maxText: string };

/**
 * text は帯の大きい数（揺れの間は今の生の値・直前は切り下げた直前の値）。same＝同じ計量だった格（裁定 313）。
 * 以下は PC の層（scaleTruckQuiet）だけが付ける: owner＝③ の車を入れたタブ／bound＝④ 比べた側の格と数／
 * leftSec＝① 車待ちの残り秒／base＝層を掛ける前の帯（2 回目に押した時の本来の動き）
 */
export interface TruckBand {
  kind: TruckBandKind; text?: string; recent?: TruckRecent; same?: ScaleTarget;
  owner?: { tabId: string; label: string };
  bound?: { field: ScaleField; text: string };
  leftSec?: number;
  base?: TruckBand;
}

type TakeOrder = { takeId?: number; at?: number; seq: number };
/**
 * a が b より後に<b>取り入れた</b>か。seq は読数の番号で取り入れの順ではない（履歴からの取り入れは -reading.id・開き直した印は最小値）。
 * 取り入れの記録の番号（scale_takes.id・実時／履歴／開き直し どれも持つ）→ 読み入れた時刻 → seq の順に、両方が持つもので比べる
 */
const takenAfter = (a: TakeOrder, b: TakeOrder): boolean => {
  if (a.takeId != null && b.takeId != null) return a.takeId > b.takeId;
  if (a.at != null && b.at != null) return a.at > b.at;
  return a.seq > b.seq;
};

/** truckLastTaken の答え。at＝読み入れた時刻（この画面で取った間だけ・開き直した伝票は持たない） */
export type TruckLastTaken = ScaleTarget & { value: number; at?: number };

/** この単で最後に大秤から入れた値（裁定 313）。印から引く —— 複写・手で直した格は数えない。無ければ null */
export function truckLastTaken(rows: readonly TruckRow[] | undefined): TruckLastTaken | null {
  let best: (TruckLastTaken & { order: TakeOrder }) | null = null;
  rows?.forEach((row, index) => {
    (['gross', 'tare'] as const).forEach((field) => {
      const mark = row.scaleMarks?.[field];
      if (mark?.kind !== 'scale' || mark.source !== 'truck' || !scaleMarkValid(row, field)) return;
      const order: TakeOrder = { takeId: mark.takeId, at: mark.at, seq: mark.seq };
      const at = mark.at != null ? { at: mark.at } : {};
      if (!best || takenAfter(order, best.order)) best = { row: index, col: colOf(field), field, value: mark.value, ...at, order };
    });
  });
  if (!best) return null;
  const { order: _order, ...last } = best as TruckLastTaken & { order: TakeOrder };
  return last;
}

/**
 * 「同じ計量」（裁定 313）を今の秤の値と比べる相手。秤が 0 付近へ戻った後に来た車は別の計量
 * （D 稿 7BtAJkyZ: 秤が 0 に戻ったら「最後に入れた値」を忘れる）。arrivedAt＝今の車が載った時刻（scaleTruckQuiet の TruckSession）。
 * 入れた時刻・載った時刻のどちらかが分からなければ今までどおり比べる
 */
export function truckLastTakenLive(last: TruckLastTaken | null, arrivedAt: number | null | undefined): TruckLastTaken | null {
  if (!last || last.at == null || arrivedAt == null) return last;
  return last.at >= arrivedAt ? last : null;
}

/** 車とみなす重さの下限（① 大王 2026-12-05・後端の HEAVY_KG と同じ 700kg）。これ未満は人・小物で、車の重さとして催さない */
export const TRUCK_MIN_KG = 700;

/**
 * 小秤の単か（② 大秤の格を静かにする）。鍵＝最後に重さのある行の番号、静かにしないなら null。
 * 最後に重さのある行が手打ち（秤・複写の印が無い）で、その重さが全部 700kg 未満、2 回目を待つ行が無いこと。
 * 鍵が変わった（小さい行をもう 1 行打った）ら呼び戻しを解く（SlipForm）
 */
export function truckSmallSlipKey(rows: readonly TruckRow[] | undefined, isSale: boolean): string | null {
  if (!rows) return null;
  if (rows.some((row) => waitsSecond(row, isSale))) return null;
  const weighed = (row: TruckRow) => (['gross', 'tare'] as const).some((field) => !isBlank(cellText(row, field)));
  let last = -1;
  rows.forEach((row, index) => { if (weighed(row)) last = index; });
  if (last < 0) return null;
  const row = rows[last];
  for (const field of ['gross', 'tare'] as const) {
    if (scaleMarkValid(row, field)) return null;
    const text = cellText(row, field);
    if (isBlank(text)) continue;
    const value = Number(text);
    if (!Number.isFinite(value) || value >= TRUCK_MIN_KG) return null;
  }
  return String(last);
}

/**
 * 呼び戻した大秤の格をまた退かせるか（② D 稿 7BtAJkyZ「醒了以后如果又手打了一行小的，再退回安静」）。
 * 小秤の単の鍵が、前より後ろの行へ進んだ（小さい行をもう 1 行打った）時だけ。行を消して前へ戻った・同じ行を打ち直したは今のまま
 */
export function truckSmallKeyResets(was: string | null, next: string | null): boolean {
  if (next == null) return false;
  return was == null || Number(next) > Number(was);
}

/** 同じ計量か（裁定 313: 差 20kg まで＝RESERVE_ZERO_BAND_KG と同じ口径）。比べる値が無ければ違う計量 */
const sameWeighOf = (value: number, last: TruckLastTaken | null | undefined): ScaleTarget | null =>
  last && Math.abs(value - last.value) <= RESERVE_ZERO_BAND_KG ? { row: last.row, col: last.col, field: last.field } : null;

/**
 * 受け取ってから時間が経った直前の値を今の姿へ直す（第 1 条: 60 秒過ぎたら画面でも消す）。
 * 後端も 60 秒で姿を送り直すが、返事が遅れた間に古い値を押させない。receivedAt が無ければ受け取った時のまま
 */
export function truckRecentNow(one: ScaleOne | null | undefined, receivedAt: number | null | undefined, now: number): ScaleOne | null | undefined {
  const jl = one?.justLeft;
  if (!one || !jl) return one;
  const passed = receivedAt == null ? 0 : Math.max(0, now - receivedAt);
  if (passed >= jl.remainMs) return { ...one, justLeft: null };
  return passed === 0 ? one : { ...one, justLeft: { ...jl, agoMs: jl.agoMs + passed, remainMs: jl.remainMs - passed } };
}

/**
 * 読み値の帯（固定の枠の中身）。線が切れたら古い数を見せない。
 * {@code recentOn}＝直前・揺れの値を出すか（PC の開単頁だけ true。外場は渡さない＝今までどおり）。
 * {@code liveLastTaken}＝今の秤の値と比べる「最後に入れた値」（秤が 0 へ戻る前の分だけ・truckLastTakenLive）。
 * 渡さなければ lastTaken と同じ。直前の値（車が降りた後）は lastTaken と比べる
 */
export function truckBand(one: ScaleOne | null | undefined, target: ScaleTarget | null, reserved: boolean, recentOn = false,
  lastTaken: TruckLastTaken | null = null, liveLastTaken: TruckLastTaken | null = lastTaken): TruckBand {
  if (!one?.enabled) return { kind: 'hidden' };
  if (!one.connected || one.value == null || one.seq == null) return { kind: 'offline' };
  if (one.step == null || !(one.step > 0)) return { kind: 'stepUnset' };
  const step = one.step;
  // 予約中は予約が勝つ（予約は安定した次の値を待っている・第 1 条の値と混ぜない）
  const jl = recentOn && !reserved ? one.justLeft : null;
  if (jl && one.value <= RESERVE_ZERO_BAND_KG && jl.value > 0) {
    const floored = floorToStep(jl.value, step);
    const text = formatScaleKg(floored);
    const recent: TruckRecent = { mode: 'JUST_LEFT', seq: jl.seq, value: jl.value, text, agoMs: jl.agoMs };
    const same = sameWeighOf(floored, lastTaken);
    return same ? { kind: 'sameWeigh', text, recent, same } : { kind: 'justLeft', text, recent };
  }
  if (one.value <= 0) return { kind: 'zero', text: formatScaleKg(one.value) };
  if (reserved) return { kind: 'reserved', text: formatScaleKg(one.value) };
  const sw = recentOn && !one.stable ? one.swing : null;
  if (sw && sw.mode > 0) {
    return { kind: 'swing', text: formatScaleKg(one.value), recent: {
      mode: 'UNSTABLE', value: sw.mode, text: formatScaleKg(floorToStep(sw.mode, step)),
      minText: formatScaleKg(sw.min), maxText: formatScaleKg(sw.max),
    } };
  }
  if (!one.stable) return { kind: 'moving', text: formatScaleKg(one.value) };
  const floored = floorToStep(one.value, one.step);
  const text = formatScaleKg(floored);
  if (one.taken) return { kind: 'taken', text };
  // 裁定 313: 降りる時の揺れ戻り（4,400 → 4,390）を次の計量として催さない。押せば入る
  const same = sameWeighOf(floored, liveLastTaken);
  if (same) return { kind: 'sameWeigh', text, same };
  return target ? { kind: 'ready', text } : { kind: 'noRow', text };
}

/** 未接続の帯の一言。機械が理由を知らせていればそれを言う（「未接続」だけだと店員は何もできない） */
export function truckOfflineKey(one: ScaleOne | null | undefined): TranslationKey {
  if (one?.line === 'SEARCHING') return 'scale.band.searching';
  if (one?.line === 'NOT_FOUND') return 'scale.band.notFound';
  return 'scale.band.offline';
}

export type TruckPress = { do: 'take'; recent?: TruckRecent } | { do: 'reserve' } | { do: 'none' } | { do: 'say'; key: TranslationKey };

/**
 * この読み値がこの単のどの格へ入ったか。無ければ null（別の単・別の端末が取った読み値）。
 * 覚えておいた「前の行き先」ではなく印から引くので、別の単で取った読み値に前の行を言わない。
 */
export function truckTakenHere(rows: readonly TruckRow[] | undefined, seq: number | null | undefined): ScaleTarget | null {
  if (!rows || seq == null) return null;
  for (let row = 0; row < rows.length; row += 1) {
    for (const field of ['gross', 'tare'] as const) {
      const mark = rows[row].scaleMarks?.[field];
      if (mark?.kind === 'scale' && mark.seq === seq && scaleMarkValid(rows[row], field)) return { row, col: colOf(field), field };
    }
  }
  return null;
}

/** 秤（複写）の皮重だけ入って総重量を待っている行か。この間は「正味が負」ではない（販売は皮重が先）。手打ちは含めない */
export function truckAwaitingGross(row: TruckRow): boolean {
  return scaleMarkValid(row, 'tare') && isBlank(row.grossWeight);
}

/** ⇧F9・読み値の札を押したとき何をするか。takenHere＝取込済の読み値がこの単の格に在る（Delete で返せる） */
export function truckPressAction(band: TruckBand, target: ScaleTarget | null, takenHere = false): TruckPress {
  switch (band.kind) {
    case 'hidden': return { do: 'none' };
    case 'reserved': return { do: 'none' };
    case 'offline': return { do: 'say', key: 'scale.manual.offline' };
    case 'stepUnset': return { do: 'say', key: 'scale.manual.stepUnset' };
    case 'zero': return { do: 'say', key: 'scale.err.zero' };
    case 'taken': return { do: 'say', key: takenHere ? 'scale.err.takenRedo' : 'scale.err.taken' };
    case 'noRow': return { do: 'say', key: 'scale.err.noRow' };
    case 'moving': return target ? { do: 'reserve' } : { do: 'say', key: 'scale.err.noRow' };
    case 'ready': return { do: 'take' };
    case 'justLeft':
    case 'swing': return target && band.recent ? { do: 'take', recent: band.recent } : { do: 'say', key: 'scale.err.noRow' };
    // 裁定 313: 催さないだけで止めない（直前の値なら直前の値として送る）
    case 'sameWeigh': return !target ? { do: 'say', key: 'scale.err.noRow' } : band.recent ? { do: 'take', recent: band.recent } : { do: 'take' };
    // PC の層の帯は scaleTruckQuiet.truckPressPc が先に決める（ここへは来ない・来ても何もしない）
    case 'light':
    case 'waitTruck':
    case 'other':
    case 'otherHint':
    case 'impossible':
    case 'again': return { do: 'none' };
  }
}

export type TruckReservationStep = { do: 'wait' } | { do: 'fire' } | { do: 'cancel'; key: TranslationKey };


/** 予約の行方。読み値が変わるたび・時間切れのときに聞く */
export function truckReservationStep(one: ScaleOne | null | undefined, elapsedMs: number): TruckReservationStep {
  if (!one?.enabled || !one.connected || one.value == null) return { do: 'cancel', key: 'scale.reserve.offline' };
  if (one.value <= RESERVE_ZERO_BAND_KG) return { do: 'cancel', key: 'scale.reserve.zero' };
  if (elapsedMs >= RESERVE_TIMEOUT_MS) return { do: 'cancel', key: 'scale.reserve.timeout' };
  if (!one.stable) return { do: 'wait' };
  return one.taken ? { do: 'cancel', key: 'scale.err.taken' } : { do: 'fire' };
}

export interface ScaleCopyLine extends ScaleTarget { value: number; labelField: ScaleField }

/** 「上の皮重と同じ」（販売は上の総重量）。1 行目・入る先が埋まっている・上が空なら無し */
export function scaleCopyLine(rows: readonly TruckRow[], target: ScaleTarget | null, isSale: boolean): ScaleCopyLine | null {
  if (!target || target.row === 0) return null;
  const row = rows[target.row];
  const up = rows[target.row - 1];
  if (!row || !up || !isBlank(cellText(row, target.field))) return null;
  const labelField = secondField(isSale);
  const text = cellText(up, labelField);
  const value = Number(text);
  if (isBlank(text) || !Number.isFinite(value)) return null;
  return { ...target, value, labelField };
}

/** 新しい読み値が来ている帯（裁定 313 ②「>20kg の新しい読み値」）。同じ計量・空の秤・取込済は入らない */
const NEW_READING: ReadonlySet<TruckBandKind> = new Set(['ready', 'moving', 'reserved', 'justLeft', 'swing']);

/**
 * 「上の皮重と同じ」の条を画面に出すか（裁定 313 ②）。行き先の行が使われた時だけ:
 * 品名がある／光標がその行／新しい読み値が来た。称完の単（次の行が空）には出さない。
 * 🔴 Ctrl+Shift+D はこの判断を通さない（いつでも写せる）—— 見せ方だけの判断
 */
export function scaleCopyShown(input: {
  line: ScaleCopyLine | null; targetName: string | null | undefined; focus: { row: number; col: number } | null; band: TruckBandKind;
}): boolean {
  const { line, targetName, focus, band } = input;
  if (!line) return false;
  if (targetName != null && targetName.trim() !== '') return true;
  if (focus && focus.row === line.row) return true;
  return NEW_READING.has(band);
}

/** 標签の状態位「皮重待ち 5,620」。待っていなければ null */
export function truckWaiting(rows: readonly TruckRow[], isSale: boolean): { field: ScaleField; text: string } | null {
  const row = rows.find((candidate) => waitsSecond(candidate, isSale));
  if (!row) return null;
  return { field: secondField(isSale), text: formatScaleKg(Number(cellText(row, firstField(isSale)))) };
}

/** 札を行き先の行へ付けるか。付けてよいのは人が重量格に居るときと、車が秤にいる間だけ（暇な時に行を隠さない） */
export function truckCardShows(input: {
  band: TruckBandKind; target: ScaleTarget | null; focus: { row: number; col: number } | null; hasCopy: boolean;
}): boolean {
  const { band, target, focus, hasCopy } = input;
  if (!target) return false;
  if (focus && focus.row === target.row && (focus.col === 3 || focus.col === 4)) return false;
  if (focus && scaleFieldOfCol(focus.col)) return true;
  // 取込済・同じ計量は、写す条があるときだけ（条を出すかは scaleCopyShown が決める・裁定 313）。空の秤は今までどおり付けない（暇な時に行を隠さない）
  if (band === 'taken' || band === 'sameWeigh') return hasCopy;
  // ① 車待ちは予約と同じ。軽い値・別のタブの車・ありえない値は付けない（小秤の単を乱さない・D 稿 7BtAJkyZ）
  return band === 'ready' || band === 'moving' || band === 'reserved' || band === 'justLeft' || band === 'swing' || band === 'waitTruck';
}

/** 秤から入れた印（画面だけ・保存の形には載らない）。大秤だけ付ける */
export function truckMark(source: 'small' | 'truck', seq: number, value: number, at?: number, takeId?: number | null,
  mode?: ScaleTakeMode | null): ScaleFieldMark | null {
  if (source !== 'truck') return null;
  const mark: ScaleFieldMark = at == null ? { kind: 'scale', source, seq, value } : { kind: 'scale', source, seq, value, at };
  const withId: ScaleFieldMark = takeId != null && takeId > 0 ? { ...mark, takeId } : mark;
  return mode ? { ...withId, mode } : withId;
}

export type ScaleCellSource =
  /** mode＝取り方（第 1・2 条・この画面で取った間だけ。開き直した伝票は持たない） */
  | { kind: 'scale'; at: number | null; mode?: ScaleTakeMode }
  | { kind: 'copy'; at: number | null }
  /** 秤（または複写）から入れた後に手で直した（第 3 条〔仮番〕「秤 → 手」）。was＝直す前の読み値／'copy'＝元は複写 */
  | { kind: 'edited'; at: null; was: number | 'copy' };

/**
 * 欄の来源（秤＝大秤から・複＝上の行から複写・秤→手＝入れた後に手で直した）と読み入れた時刻。手打ち・空なら null。
 * 「秤 → 手」は scaleWas（第 4 条の直す前の読み値・保存して開き直しても戻る）から判る
 */
export function scaleSourceOf(row: TruckRow & Pick<SlipFormItem, 'scaleWas'>, field: ScaleField): ScaleCellSource | null {
  if (scaleMarkValid(row, field)) {
    const mark = row.scaleMarks![field]!;
    if (mark.kind === 'copy') return { kind: 'copy', at: mark.at ?? null };
    return mark.mode ? { kind: 'scale', at: mark.at ?? null, mode: mark.mode } : { kind: 'scale', at: mark.at ?? null };
  }
  const text = cellText(row, field);
  const was = row.scaleWas?.[field];
  if (isBlank(text) || was == null) return null;
  if (was === 'copy') return { kind: 'edited', at: null, was };
  if (!Number.isFinite(was)) return null;
  // 直して元の数へ戻した → 秤の数のまま（過程は追わない・対比行と同じ）
  return Number(text) === was ? { kind: 'scale', at: null } : { kind: 'edited', at: null, was };
}

/** 胶囊の外寸（D 草稿 Gn96tUfX5TjsiT8LPHp64r）。右の 28px の帯（kg／×）・数字との間 4px */
export const SCALE_PILL = { band: 28, gap: 4, pill: 20, dot: 6, dotGap: 3, padLeft: 8 } as const;

/**
 * 胶囊を数字の左に置けるか。入らなければ 6px の点、点も入らなければ出さない（title だけ残す）。
 * right は格の右端から胶囊の右端まで（数字・kg・× は動かさない・裁定 111）
 */
export function scalePillLayout(cellWidth: number, textWidth: number, pillWidth: number = SCALE_PILL.pill,
  edges: { band?: number; padLeft?: number } = {}):
  { mode: 'pill' | 'dot' | 'none'; right: number } {
  const p = SCALE_PILL;
  // band＝格の右端から数字の右端まで・padLeft＝格の左端から字の入る所まで（実測が取れなければ既定）
  const band = Number.isFinite(edges.band) && (edges.band as number) > 0 ? (edges.band as number) : p.band;
  const padLeft = Number.isFinite(edges.padLeft) && (edges.padLeft as number) >= 0 ? (edges.padLeft as number) : p.padLeft;
  // 数字の幅が測れなかった（0・非数）ときは置かない —— 推測の位置に置くと数字に重なる（A 実測 11-08）
  if (!(textWidth > 0) || !Number.isFinite(cellWidth)) return { mode: 'none', right: 0 };
  const free = cellWidth - band - textWidth - padLeft;
  if (free >= p.gap + Math.max(p.pill, pillWidth)) return { mode: 'pill', right: band + textWidth + p.gap };
  if (free >= p.dotGap + p.dot) return { mode: 'dot', right: band + textWidth + p.dotGap };
  return { mode: 'none', right: 0 };
}
