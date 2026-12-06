import type { YardArrival } from '../api/yardArrivals';
import { toHalfWidthNum } from './toHalfWidth';

/**
 * 来場カメラの来車を開単へ預填するときの判断（大王 2026-11-10 問答卡「新开单时自动带出」）。
 *
 * <p>ここの判断は 1 つに寄せてある: <b>迷ったら出さない</b>。出なかった車は今日までと同じく手で打つだけだが、
 * 違う車号が預填されて気づかずに確定すると、次の客の伝票に前の客の車が載る。</p>
 *
 * <p>預填は<b>書き込みではない</b>（裁定 238 と同じ）。操作員が Enter／押すまで伝票の値は変えない。
 * ナンバーは身分ではないので、客は選ばない —— 車号を書いた後の候補出しは、手で打ったときと同じ道を通す。</p>
 */

/** 車号の比べ方: 全角→半角・数字だけ・前ゼロなし。数字が無ければ空 */
export function plateKey(plateNo: string | null | undefined): string {
  const digits = toHalfWidthNum(String(plateNo ?? '')).replace(/\D/g, '');
  return digits.replace(/^0+/, '');
}

/** 預填を受ける側のタブ（判断に要る物だけ） */
export interface PrefillTarget {
  /** いまの車号（空＝まだ打っていない） */
  plateNo: string;
  /** 車牌詳細（地名・分類番号・かな）のどれかがもう入っているか */
  hasPlateDetail: boolean;
  /** 客がもう決まっている・名前を打ち始めている */
  hasCustomer: boolean;
  /** 保存済み・印刷済み・保存中など、車号を書いてはいけない状態 */
  locked: boolean;
}

/**
 * 開いているタブ（保存前を含む）にもう在る車号を除いた並び。
 * 後端は保存前のタブを知らないので、同じ車を 2 枚目のタブへもう一度勧めないのは前端の役目。
 */
export function arrivalsNotOpen(arrivals: readonly YardArrival[], openPlateNos: readonly string[]): YardArrival[] {
  const open = new Set(openPlateNos.map(plateKey).filter(k => k !== ''));
  return arrivals.filter(a => {
    const key = plateKey(a.plateNo);
    return key !== '' && !open.has(key);
  });
}

/** このタブで操作員が選んだこと（タブごと・保存しない・再読込で消えてよい） */
export interface TabYardChoice {
  /** ☰ の来車の行を押して選んだ車（plateKey） */
  chosenKey?: string;
  /** 浮き札の ✕（今回は使わない）を押した。☰ で選び直すまで、このタブへは自分から出さない */
  off?: boolean;
}

/** このタブが預填を受けられる形か（操作員の選び方は見ない）。☰ の行を押せるかもこれで決める */
export function targetAcceptsPrefill(target: PrefillTarget): boolean {
  if (target.locked) return false;
  // 車号を打ってある・詳細が入っている＝操作員がもうこの伝票の車を決めている。上書きも横取りもしない
  if (plateKey(target.plateNo) !== '' || String(target.plateNo ?? '').trim() !== '') return false;
  if (target.hasPlateDetail) return false;
  // 客が先に決まった伝票へ、後から来た別の車を勧めない（その客の車とは限らない）
  return !target.hasCustomer;
}

/** 浮き札に並べる車は 3 台まで（4 台目からは「ほか N 台は ☰」・大王 2026-11-24 Q3） */
export const MAX_YARD_CARDS = 3;

/** 浮き札の出し方 */
export interface PrefillView {
  /** 青の未確定にしている 1 台（Enter で入れる）。無ければ null */
  pending: YardArrival | null;
  /** 2 台以上待っているとき並べる車（最初に写った順・最大 3）。1 台以下なら空 */
  cards: YardArrival[];
  /** 並べきれなかった台数（☰ で選ぶ） */
  more: number;
}

const firstSeenTime = (a: YardArrival): number => {
  const t = Date.parse(String(a.firstSeenAt ?? a.seenAt ?? ''));
  return Number.isNaN(t) ? 0 : t;
};

/**
 * このタブの浮き札（大王 2026-11-24 問答卡「两台以上不猜、并排让人点」・D 稿 KiDWLsH5）。
 *
 * <ul>
 *   <li>待っている車が 1 台だけ —— 今までどおり、その車を青の未確定にする（Enter で入れる）</li>
 *   <li>2 台以上 —— <b>どれも未確定にしない</b>。最初に写った順（先に来た車が左・新しい車は右へ足す・並びは動かない）に
 *       3 台まで並べ、押した／☰ で選んだ車だけを未確定にする</li>
 *   <li>✕（今回は使わない）の後は、☰ で選び直すまで何も出さない（大王 11-10 の稿「清空车号也不会再自己冒出来」）</li>
 * </ul>
 * 比べるのは車号（読みの id は読み直すたびに変わる）。
 *
 * @param arrivals      後端の並び（新しく写った順）
 * @param otherPlateNos <b>他の</b>タブの車号（このタブ自身のは入れない）
 */
export function prefillView(
  arrivals: readonly YardArrival[],
  target: PrefillTarget,
  otherPlateNos: readonly string[],
  choice: TabYardChoice = {},
): PrefillView {
  const none: PrefillView = { pending: null, cards: [], more: 0 };
  if (!targetAcceptsPrefill(target)) return none;
  const pool = arrivalsNotOpen(arrivals, otherPlateNos);
  const chosen = choice.chosenKey ? pool.find(a => plateKey(a.plateNo) === choice.chosenKey) ?? null : null;
  if (!chosen && choice.off) return none;
  if (pool.length <= 1) return { pending: chosen ?? pool[0] ?? null, cards: [], more: 0 };
  const ordered = [...pool].sort((x, y) => firstSeenTime(x) - firstSeenTime(y) || plateKey(x.plateNo).localeCompare(plateKey(y.plateNo)));
  return { pending: chosen, cards: ordered.slice(0, MAX_YARD_CARDS), more: Math.max(0, ordered.length - MAX_YARD_CARDS) };
}

/** このタブへ預填してよい 1 台（青の未確定）。無ければ null。{@link prefillView} の pending */
export function prefillFor(
  arrivals: readonly YardArrival[],
  target: PrefillTarget,
  otherPlateNos: readonly string[],
  choice: TabYardChoice = {},
): YardArrival | null {
  return prefillView(arrivals, target, otherPlateNos, choice).pending;
}

/** ☰ の来車の 1 行 */
export type YardSeatState = 'prefill' | 'waiting' | 'dismissed';
export interface YardSeat {
  key: string;
  arrival: YardArrival;
  state: YardSeatState;
}

function seatTime(a: YardArrival): number {
  const t = Date.parse(String(a.firstSeenAt ?? a.seenAt ?? ''));
  return Number.isNaN(t) ? 0 : t;
}

/**
 * ☰ の「カメラ（来車）」の並び。<b>最初に写った時刻の新しい順</b>（読み直しで順は動かない）。
 *
 * <ul>
 *   <li>伝票へ入った車（どこかのタブの車号）は消す —— 稿の「写入后不再列这辆」</li>
 *   <li>「この車は不要」にした車は、後端の並びから消えても<b>同じ順の席に灰で残す</b>（取り消せるように）。
 *       後端が戻した（別の PC で取り消した）なら待ちへ戻る</li>
 * </ul>
 *
 * @param openPlateNos 全タブの車号（このタブを含む）
 * @param dismissed    この PC で「不要」にした車（{@link rememberDismissed}）
 * @param prefillKey   いまのタブに預填している車の plateKey（無ければ null）
 */
export function yardSeats(
  arrivals: readonly YardArrival[],
  openPlateNos: readonly string[],
  dismissed: readonly YardArrival[],
  prefillKey: string | null,
): YardSeat[] {
  const open = new Set(openPlateNos.map(plateKey).filter(k => k !== ''));
  const seats = new Map<string, YardSeat>();
  for (const a of arrivals) {
    const key = plateKey(a.plateNo);
    if (key === '' || open.has(key) || seats.has(key)) continue;
    seats.set(key, { key, arrival: a, state: key === prefillKey ? 'prefill' : 'waiting' });
  }
  for (const a of dismissed) {
    const key = plateKey(a.plateNo);
    if (key === '' || open.has(key) || seats.has(key)) continue;
    seats.set(key, { key, arrival: a, state: 'dismissed' });
  }
  return [...seats.values()].sort((x, y) => seatTime(y.arrival) - seatTime(x.arrival) || x.key.localeCompare(y.key));
}

/**
 * 「次の車」（快捷键）: いま預填している車の次の席（不要にした灰の席は飛ばす・最後まで行けば頭へ戻る）。
 * 預填が無ければいちばん上。動ける先が無ければ null。
 */
export function nextYardSeatKey(seats: readonly YardSeat[], currentKey: string | null): string | null {
  const live = seats.filter(s => s.state !== 'dismissed');
  if (live.length === 0) return null;
  const i = currentKey == null ? -1 : live.findIndex(s => s.key === currentKey);
  const next = live[(i + 1) % live.length];
  return next.key === currentKey ? null : next.key;
}

/** ☰ の点（青）: 待っている車が在るのに、いまのタブの画面には預填が出ていない */
export function yardDotLit(seats: readonly YardSeat[], prefillShown: boolean): boolean {
  return !prefillShown && seats.some(s => s.state !== 'dismissed');
}

/** 「不要」にした車を覚える（同じ車号は新しい方で置き換える） */
export function rememberDismissed(list: readonly YardArrival[], arrival: YardArrival): YardArrival[] {
  const key = plateKey(arrival.plateNo);
  return [...list.filter(a => plateKey(a.plateNo) !== key), arrival];
}

export function forgetDismissed(list: readonly YardArrival[], key: string): YardArrival[] {
  return list.filter(a => plateKey(a.plateNo) !== key);
}

/** 後端が来車と見なす窓（{@code app.yard.arrivals.window-minutes} の既定） */
export const ARRIVAL_WINDOW_MINUTES = 90;

/** 窓を過ぎた「不要」は忘れる（後端でももう来車ではない）。時刻が読めなければ残す */
export function pruneDismissed(
  list: readonly YardArrival[],
  now: string | null | undefined,
  windowMinutes = ARRIVAL_WINDOW_MINUTES,
): YardArrival[] {
  const kept = list.filter(a => {
    const m = minutesSince(a.seenAt ?? a.firstSeenAt, now);
    return m == null || m < windowMinutes;
  });
  return kept.length === list.length ? (list as YardArrival[]) : kept;
}

/** 浮き札の下の一言。i18n の鍵（ui.yard.hint.*）と数 */
export function prefillHint(arrival: YardArrival, othersWaiting: number): { key: 'serialOnly' | 'others' | 'enter'; count?: number } {
  if (plateWriteOf(arrival).region === '') return { key: 'serialOnly' };
  if (othersWaiting > 0) return { key: 'others', count: othersWaiting };
  return { key: 'enter' };
}

/** 預填を入れたときに覚える「カメラが読んだ値」（タブごと） */
export interface CameraMark {
  plateKey: string;
  region: string;
  classNo: string;
  kana: string;
  seenAt?: string | null;
  imageEventId?: number | null;
}

export function cameraMarkOf(arrival: YardArrival): CameraMark {
  const w = plateWriteOf(arrival);
  return {
    plateKey: w.plateNo, region: w.region, classNo: w.classNo, kana: w.kana,
    seenAt: arrival.seenAt ?? null, imageEventId: arrival.imageEventId ?? null,
  };
}

/**
 * いまのタブの車がカメラの読みのままか。
 * - peek: 車号がカメラの読みと同じ間だけ「カメラ HH:mm の読み」と小図を出す
 * - detailFromCamera: 地名・分類番号・かなもカメラの読みのまま＝候補の「車牌一致」を青の「カメラ一致」へ
 *   （人が 1 つでも直したら緑へ戻る＝人が確かめた値）
 */
export function cameraMarkState(
  mark: CameraMark | null | undefined,
  tab: { plateNo: string; region?: string | null; classNo?: string | null; kana?: string | null },
): { peek: CameraMark | null; detailFromCamera: boolean } {
  if (!mark || mark.plateKey === '' || plateKey(tab.plateNo) !== mark.plateKey) return { peek: null, detailFromCamera: false };
  const detailFromCamera = mark.region !== ''
    && (tab.region ?? '') === mark.region && (tab.classNo ?? '') === mark.classNo && (tab.kana ?? '') === mark.kana;
  return { peek: mark, detailFromCamera };
}

/** 「HH:mm」。読めなければ空 */
export function clockOf(at: string | null | undefined): string {
  const m = /T(\d{2}):(\d{2})/.exec(String(at ?? ''));
  return m ? `${m[1]}:${m[2]}` : '';
}

/** 預填を確定したとき伝票へ書く値。四要素が揃っていなければ車号だけ（欠けた詳細を半端に書かない） */
export interface PlateWrite {
  plateNo: string;
  region: string;
  classNo: string;
  kana: string;
}

export function plateWriteOf(arrival: YardArrival): PlateWrite {
  const full = arrival.full === true && !!arrival.region && !!arrival.classNo && !!arrival.kana;
  return {
    plateNo: plateKey(arrival.plateNo),
    region: full ? String(arrival.region) : '',
    classNo: full ? String(arrival.classNo) : '',
    kana: full ? String(arrival.kana) : '',
  };
}

/** 「何分前に写ったか」。時刻が読めなければ null（「0 分前」と嘘を書かない） */
export function minutesSince(seenAt: string | null | undefined, now: string | null | undefined): number | null {
  if (!seenAt || !now) return null;
  const a = Date.parse(seenAt);
  const b = Date.parse(now);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.floor((b - a) / 60_000));
}

/**
 * 並びの中身が同じか（待ちの返事は 25 秒ごとに来るが、車が動いていなければ中身は同じ）。
 * 同じなら前の配列をそのまま使い回し、開単頁を描き直さない。
 */
export function sameArrivals(a: readonly YardArrival[], b: readonly YardArrival[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    return x.id === y.id
      && x.plateNo === y.plateNo
      && (x.region ?? null) === (y.region ?? null)
      && (x.classNo ?? null) === (y.classNo ?? null)
      && (x.kana ?? null) === (y.kana ?? null)
      && (x.full === true) === (y.full === true)
      && (x.firstSeenAt ?? null) === (y.firstSeenAt ?? null)
      && (x.seenAt ?? null) === (y.seenAt ?? null)
      && (x.imageEventId ?? null) === (y.imageEventId ?? null)
      && (x.location ?? null) === (y.location ?? null);
  });
}
