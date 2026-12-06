import type { ScaleBoth, ScaleOne, ScaleSource } from '../api/scale';
import { floorToStep, formatScaleKg, scaleSourcesFor, type ScaleField } from './scaleTake';
import {
  RESERVE_TIMEOUT_MS, RESERVE_ZERO_BAND_KG, TRUCK_MIN_KG, truckBand, truckPressAction, truckReservationStep, truckTakenHere,
  type ScaleTarget, type TruckBand, type TruckBandKind, type TruckLastTaken, type TruckPress, type TruckRecent, type TruckReservationStep,
  type TruckRow,
} from './scaleTruckEntry';

/**
 * 大秤が小秤の単・別のタブの単を乱さない（大王 2026-12-05「只要大秤上有重量，就会干扰其它所有标签操作」・
 * D 稿 7BtAJkyZ「全按草稿做」）。PC の開単頁の秤台条だけが使う。外場は今までどおり {@code truckBand} だけ（ここを通らない）。
 *
 * <ul>
 *   <li>① 700kg 未満は車ではない: 灰で「秤上 X kg・車ではありません」・格に預填しない。押すと 20 秒「車を待つ」→
 *       最初の 700kg 以上の安定値を入れる。待つ間にもう一度押すと今の値をそのまま入れる。Esc で取消・秤が 0 へ戻っても待ち続ける</li>
 *   <li>② 小秤の単（最後に重さのある行が手打ちで 700kg 未満）は大秤の格を退かせる（{@code railCheckout.scaleCardPhase}）</li>
 *   <li>③ 秤が 0 付近から上がって、0 付近へ戻り、また上がるまでを 1 台とする。その車を 700kg 以上で入れたタブが在れば、
 *       他のタブは灰で「この車は「304」のタブで入れています」。押すと 1 回目は案内・2 回目に入れる</li>
 *   <li>④ 皮重 ≥ 総重量・総重量 ≤ 皮重 になる値は琥珀で理由を言う。押すと 1 回目は案内・2 回目に入れる</li>
 * </ul>
 * 🔴 どれも押せば必ず入る（多くて 2 回）。止めるのではなく、催さないだけ（宁可记错，也不能挡营业）
 */

/* ───────────── ③ 1 台の車（秤が 0 付近から上がってから、戻ってまた上がるまで） ───────────── */

export interface TruckSession {
  /** この車を 700kg 以上で入れたタブとその読数の番号。誰も入れていなければ null */
  owner: { tabId: string; seq: number } | null;
  /** 車の番号。秤が 0 付近から上がるたびに 1 増える（2 回目に押す案内をこの番号で縛る） */
  epoch: number;
  /** 秤が 0 付近へ戻ったのを見た（次に上がったら別の車） */
  zeroSeen: boolean;
  /** 今の車が載った時刻（0 付近から上がった時）。開いた時に既に載っていれば null */
  arrivedAt: number | null;
}

export const TRUCK_SESSION_START: TruckSession = { owner: null, epoch: 0, zeroSeen: false, arrivedAt: null };

/** 秤の読み値を見るたびに呼ぶ。繋がっていない間は何も変えない（線が切れただけで別の車にしない） */
export function truckSessionSee(s: TruckSession, one: ScaleOne | null | undefined, now: number): TruckSession {
  if (!one?.enabled || !one.connected || one.value == null) return s;
  if (one.value <= RESERVE_ZERO_BAND_KG) return s.zeroSeen ? s : { ...s, zeroSeen: true };
  if (!s.zeroSeen) return s;
  return { owner: null, epoch: s.epoch + 1, zeroSeen: false, arrivedAt: now };
}

/** この車をこのタブが入れた */
export function truckSessionTake(s: TruckSession, tabId: string, seq: number): TruckSession {
  return s.owner?.tabId === tabId && s.owner.seq === seq ? s : { ...s, owner: { tabId, seq } };
}

/**
 * この取り入れで「この車を入れたタブ」になるか。今の秤の値（車が降りた後の直前の値ではない）を、車が秤に居る間に、
 * 700kg 以上で入れたときだけ。履歴からの取り入れはここを通さない
 */
export function truckSessionTakes(input: { recent?: TruckRecent; liveValue: number | null | undefined; cellValue: number | null | undefined }): boolean {
  if (input.recent?.mode === 'JUST_LEFT') return false;
  if (input.liveValue == null || input.liveValue <= RESERVE_ZERO_BAND_KG) return false;
  return input.cellValue != null && input.cellValue >= TRUCK_MIN_KG;
}

export interface TruckOwnerTab {
  plateNo?: string | null;
  customerName?: string | null;
  items: readonly TruckRow[];
}

/**
 * この車を入れた<b>別の</b>タブ。そのタブがもう無い・その格の値を消した／直した（印が外れた）なら null（今までどおりの帯に戻る）
 */
export function truckOwnerOf(owner: TruckSession['owner'], selfTabId: string,
  getTab: (tabId: string) => TruckOwnerTab | undefined): (TruckOwnerTab & { tabId: string }) | null {
  if (!owner || owner.tabId === selfTabId) return null;
  const tab = getTab(owner.tabId);
  return tab && truckTakenHere(tab.items, owner.seq) ? { ...tab, tabId: owner.tabId } : null;
}

/**
 * 帯で呼ぶタブの名前の長さの上限（全角 1 字＝2・半角 1 字＝1）。お客さまの名前が長いと帯の一言が 1 行に収まらず、
 * 肝心の「もう一度押すと入れます」の方が切れる（1920 の右の柱・一言の行 386px で実測・2026-12-05）。車号（4 桁まで）と「新規伝票」は切れない
 */
export const TRUCK_OWNER_LABEL_UNITS = 10;
const WIDE_CHAR = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/;

/** 帯で呼ぶタブの名前。短く: 車号 → お客さまの名前 → 「新規」。長ければ上限で切って「…」 */
export function truckOwnerLabel(tab: Pick<TruckOwnerTab, 'plateNo' | 'customerName'>, newSlip: string): string {
  const name = tab.plateNo?.trim() || tab.customerName?.trim() || newSlip;
  let units = 0;
  let out = '';
  for (const ch of name) {
    units += WIDE_CHAR.test(ch) ? 2 : 1;
    if (units > TRUCK_OWNER_LABEL_UNITS) return `${out}…`;
    out += ch;
  }
  return name;
}

/* ───────────── ③④ の 2 回目（押した印） ───────────── */

export type TruckPrimeKind = 'other' | 'impossible';

/** 1 回目に押した印。同じ車（epoch）・同じ格・（③ は）同じタブの間だけ効く。2 回目で入れたら消す */
export interface TruckPrime { kind: TruckPrimeKind; row: number; field: ScaleField; epoch: number; ownerTab?: string }

export function truckPrimeValid(prime: TruckPrime | null | undefined, kind: TruckPrimeKind, target: ScaleTarget | null,
  epoch: number, ownerTab?: string): boolean {
  return !!prime && !!target && prime.kind === kind && prime.row === target.row && prime.field === target.field
    && prime.epoch === epoch && (kind !== 'other' || prime.ownerTab === ownerTab);
}

/* ───────────── 帯 ───────────── */

/** 押したら格へ入る見込みの数（③④ はこの数で比べる）。押しても今の秤から何も入らない帯は null */
export function truckPressValue(band: TruckBand, one: ScaleOne | null | undefined): number | null {
  const step = one?.step;
  if (!one || one.value == null || step == null || !(step > 0)) return null;
  if (band.recent) return floorToStep(band.recent.value, step);
  switch (band.kind) {
    case 'ready':
    case 'noRow':
    case 'taken':
    case 'sameWeigh': return floorToStep(one.value, step);
    // 揺れている間は今の値（安定した値はまだ無い）
    case 'moving': return one.value;
    default: return null;
  }
}

/**
 * ④ その格にありえない値か。皮重へ総重量以上・総重量へ皮重以下（正味が 0 以下）。比べる格が空・0・数でなければ比べない。
 * 答えは比べた側の格とその数（帯の一言「総重量 3,560」）
 */
export function truckImpossible(row: TruckRow | undefined, field: ScaleField, value: number): { field: ScaleField; text: string } | null {
  if (!row) return null;
  const other: ScaleField = field === 'gross' ? 'tare' : 'gross';
  const raw = other === 'gross' ? row.grossWeight : row.emptyWeight;
  if (raw == null || String(raw).trim() === '') return null;
  const bound = Number(raw);
  if (!Number.isFinite(bound) || bound <= 0) return null;
  const bad = field === 'tare' ? value >= bound : value <= bound;
  return bad ? { field: other, text: formatScaleKg(bound) } : null;
}

export interface TruckPcInput {
  one: ScaleOne | null | undefined;
  target: ScaleTarget | null;
  /** この単の行（④ で比べる相手） */
  rows: readonly TruckRow[] | undefined;
  /** 安定を待つ予約（今までの予約・揺れている車に押した）が立っている */
  reserved: boolean;
  /** ① 車を待っている。at＝押した時刻 */
  wait: { at: number } | null;
  now: number;
  lastTaken: TruckLastTaken | null;
  liveLastTaken: TruckLastTaken | null;
  /** ③ この車を入れた別のタブ（truckOwnerOf が認めたものだけ） */
  owner: { tabId: string; label: string } | null;
  prime: TruckPrime | null;
  epoch: number;
}

/** 今の秤の数を見せている帯（① の軽い値・0 付近を見分ける相手）。直前の値・取込済・同じ計量の直前は入らない */
const LIVE_KINDS: ReadonlySet<TruckBandKind> = new Set(['ready', 'noRow', 'moving', 'swing']);
/** ③ に替える帯。取込済（その車をもう入れた読み値）も替える（どのタブで入れたかを言う） */
const OTHER_BASE: ReadonlySet<TruckBandKind> = new Set(['ready', 'noRow', 'moving', 'swing', 'justLeft', 'taken']);
/** ④ に替える帯 */
const IMPOSSIBLE_BASE: ReadonlySet<TruckBandKind> = new Set(['ready', 'moving', 'swing', 'justLeft']);

/**
 * PC の開単頁の帯。{@code truckBand} の答え（base）に ①③④ を掛ける。順は D 稿のまま:
 * 未接続 → 車待ち → 予約 → 0 付近（直前の値が 700kg 未満も）→ ① 軽い値 → 同じ計量（裁定 313）→ ③ 別のタブの車 → ④ ありえない値 → base
 */
export function truckBandPc(input: TruckPcInput): TruckBand {
  const { one, target, rows, reserved, wait, now, lastTaken, liveLastTaken, owner, prime, epoch } = input;
  const base = truckBand(one, target, reserved, true, lastTaken, liveLastTaken);
  if (base.kind === 'hidden' || base.kind === 'offline' || base.kind === 'stepUnset' || !one || one.value == null || one.step == null) return base;
  if (wait) {
    const text = formatScaleKg(one.stable ? floorToStep(one.value, one.step) : one.value);
    const leftSec = Math.max(0, Math.ceil((RESERVE_TIMEOUT_MS - (now - wait.at)) / 1000));
    return { kind: 'waitTruck', text, leftSec, base };
  }
  if (base.kind === 'reserved') return base;
  const pressValue = truckPressValue(base, one);
  // 降りたのが 700kg 未満（人・小物）なら直前の値は出さない。空の秤と同じ
  if (base.recent?.mode === 'JUST_LEFT' && pressValue != null && pressValue < TRUCK_MIN_KG) {
    return { kind: 'zero', text: formatScaleKg(one.value) };
  }
  const live = LIVE_KINDS.has(base.kind) || (base.kind === 'sameWeigh' && !base.recent);
  if (live && one.value <= RESERVE_ZERO_BAND_KG) return { kind: 'zero', text: formatScaleKg(one.value) };
  if (live && one.value < TRUCK_MIN_KG) return { kind: 'light', text: base.text, base };
  if (base.kind === 'sameWeigh') return base;
  if (owner && pressValue != null && pressValue >= TRUCK_MIN_KG && OTHER_BASE.has(base.kind)) {
    const hint = truckPrimeValid(prime, 'other', target, epoch, owner.tabId);
    return { kind: hint ? 'otherHint' : 'other', text: base.text, owner, base };
  }
  if (target && pressValue != null && IMPOSSIBLE_BASE.has(base.kind)) {
    const bound = truckImpossible(rows?.[target.row], target.field, pressValue);
    if (bound) return { kind: truckPrimeValid(prime, 'impossible', target, epoch) ? 'again' : 'impossible', text: base.text, bound, base };
  }
  return base;
}

/* ───────────── 押したとき ───────────── */

export type TruckPressPc =
  | (TruckPress & { confirmed?: boolean })
  /** ① 20 秒車を待つ */
  | { do: 'wait' }
  /** ① 待っている間に押したが、入れられる値がまだ無い（揺れている・0 付近） */
  | { do: 'keepWaiting' }
  /** ③④ 1 回目: 案内だけ（印を立てる） */
  | { do: 'prime'; kind: TruckPrimeKind };

/**
 * ① 車を待っている間に押したら、今の値をそのまま入れられるか（安定している・0 付近でない・まだ誰も取っていない）。
 * 帯の「650 を入れる」を出すかもこれ 1 か所で決める
 */
export function truckWaitTakeable(one: ScaleOne | null | undefined): boolean {
  return !!one?.stable && one.value != null && one.value > RESERVE_ZERO_BAND_KG && !one.taken;
}

/**
 * F8・F9・⇧F9・帯を押したとき何をするか（PC の帯）。confirmed＝③④ を承知で押した（予約が立つ時も持たせて、安定した時に止めない）
 */
export function truckPressPc(band: TruckBand, target: ScaleTarget | null, takenHere: boolean, one: ScaleOne | null | undefined): TruckPressPc {
  switch (band.kind) {
    case 'light':
    case 'zero': return target ? { do: 'wait' } : { do: 'say', key: 'scale.err.noRow' };
    case 'waitTruck':
      if (truckWaitTakeable(one)) return { do: 'take', confirmed: true };
      // 入れられる値ではあるが、もう取られた読み値（後端が断る）は先に言う
      return one?.stable && one.taken && one.value != null && one.value > RESERVE_ZERO_BAND_KG
        ? { do: 'say', key: 'scale.err.taken' } : { do: 'keepWaiting' };
    case 'other':
      // 取込済の読み値は後端が断る（TAKEN）。案内しても入らないので先に言う
      if (band.base?.kind === 'taken') return { do: 'say', key: 'scale.err.taken' };
      return target ? { do: 'prime', kind: 'other' } : { do: 'say', key: 'scale.err.noRow' };
    case 'impossible': return { do: 'prime', kind: 'impossible' };
    case 'otherHint':
    case 'again': return band.base ? { ...truckPressAction(band.base, target, takenHere), confirmed: true } : { do: 'none' };
    default: return truckPressAction(band, target, takenHere);
  }
}

/**
 * ② 灰に退いた格を F8 などで呼び戻した 1 回目に、そのまま ① の車待ちも始めるか。軽い値（人・小物が載っている）の時だけ ——
 * D 稿 7BtAJkyZ 場面 B「若醒来时是轻值，第 1 下同时开始①的「等车」」・試し画面 `S.rd>0&&S.rd<700`。空の秤は呼び戻すだけ（次の 1 回で待つ）
 */
export function truckWakeWaits(kind: TruckBandKind): boolean {
  return kind === 'light';
}

/** 帯そのものを押したとき。③ の間は「304 へ」（そのタブへ移る）。他は押したのと同じ */
export function truckBandClick(band: TruckBand): { do: 'goTab'; tabId: string } | { do: 'press' } {
  return band.kind === 'other' && band.owner ? { do: 'goTab', tabId: band.owner.tabId } : { do: 'press' };
}

/* ───────────── 予約と車待ちの行方 ───────────── */

/** stable＝今までの予約（揺れている車に押した・安定した次の値を入れる）／truck＝① 車待ち（700kg 以上の安定値を入れる） */
export type TruckWaitKind = 'stable' | 'truck';

export type TruckReservationStepPc = TruckReservationStep
  /** 安定した値が 700kg 未満だった → 車待ちに替える（押した時刻はそのまま） */
  | { do: 'toTruck' }
  /** ③④・同じ計量の値だった → 黙ってやめる（帯がその訳を出す・押せばまた入る） */
  | { do: 'end' };

/**
 * 予約・車待ちの行方。読み値が変わるたび・時間切れのときに聞く。pcKind＝今の値をその格へ入れるとしたら帯は何か
 * （予約・車待ち・押した印を外して truckBandPc で出したもの）。confirmed＝③④ を承知で押した
 */
export function truckReservationStepPc(kind: TruckWaitKind, one: ScaleOne | null | undefined, elapsedMs: number,
  pcKind: TruckBandKind, confirmed = false): TruckReservationStepPc {
  if (kind === 'stable') {
    const step = truckReservationStep(one, elapsedMs);
    if (step.do !== 'fire' || !one || one.value == null) return step;
    if (one.value < TRUCK_MIN_KG) return { do: 'toTruck' };
    if (!confirmed && (pcKind === 'other' || pcKind === 'impossible')) return { do: 'end' };
    return step;
  }
  if (!one?.enabled || !one.connected || one.value == null) return { do: 'cancel', key: 'scale.reserve.offline' };
  if (elapsedMs >= RESERVE_TIMEOUT_MS) return { do: 'cancel', key: 'scale.wait.timeout' };
  // 秤が 0 へ戻っても・軽い値でも待ち続ける（車はこれから来る）
  if (!one.stable || one.value < TRUCK_MIN_KG) return { do: 'wait' };
  if (!confirmed && (pcKind === 'other' || pcKind === 'impossible' || pcKind === 'sameWeigh')) return { do: 'end' };
  return one.taken ? { do: 'cancel', key: 'scale.err.taken' } : { do: 'fire' };
}

/* ───────────── 名片（格の横の札）に並べる秤 ───────────── */

/**
 * 名片に並べる秤。quiet＝大秤の格が灰に退いている（② 小秤の単・取数が済んだ・元の配置の鎖定）。
 * 🔴 退いている間も<b>小秤の行は残す</b> —— 退くのは大秤の行・格の預填・「上の皮重と同じ」だけ
 * （D 稿 7BtAJkyZ ②: 小秤の客は小秤で量っている。小秤まで隠すと小秤の単そのものが打てない）。鎖定した単は何も出さない。
 * 退いていない時は今までどおり: 大秤 ON の名片は大秤の行を出さない（裁定 238）・予約中は小秤も出さない
 */
export function scaleCardSources(input: {
  quiet: boolean; locked: boolean; truckOn: boolean; focusField: ScaleField | null; reserving: boolean;
  both: ScaleBoth | null | undefined;
}): ScaleSource[] {
  const { quiet, locked, truckOn, focusField, reserving, both } = input;
  const all = scaleSourcesFor(focusField, both);
  if (quiet) return locked ? [] : all.filter((source) => source !== 'truck');
  if (!truckOn) return all;
  return reserving ? [] : all.filter((source) => source !== 'truck');
}
