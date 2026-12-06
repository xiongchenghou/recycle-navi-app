import { counterDrinkPerk, counterDrinkTotalYen, DRINK_PERK_MIN_YEN } from './counterDrinkPerk';

/**
 * 「確定する」の直後に画面の正中へ出す飲み物の大枠（D 草稿 U8wR34VKshqgwM7biU4EWP・大王 2026-10-26）。
 *
 * <ul>
 *   <li>出すのは<b>ふだんの飲み物の便だけ</b>＝買取・束の合計 5,000 円以上、特典の下限未満。
 *       下限以上は特典（#1110）の画面が持つので<b>出さない</b>（2 つの層を重ねない）。
 *       下限は後台の値（V185・大王 10-28）で、特典と<b>同じ値</b>を渡す —— 別々だと間の客に何も出ない</li>
 *   <li>約 8 秒で 0.5 秒かけて下の帯へ縮む。客が大枠のどこかを押せばすぐ縮む（大王 A・声は最後まで言う）</li>
 *   <li>同じ受付で 1 回だけ。再読み込み・つなぎ直し・PC の送り直しの後は帯だけ（帯は止め絵）</li>
 * </ul>
 *
 * <p>出すかどうかはここで決める。画面は {@code components/counter/CounterDrinkBigBox.tsx}。</p>
 */
/** 特典の下限が読めないときの値（{@code PERK_SPECIAL_MIN_YEN} と同じ） */
export const DRINK_SPECIAL_MIN_YEN = 100_000;
/** 大枠を出しておく長さ（動画は約 7 秒で 1 本を手に取って止まり、1 秒置く） */
export const DRINK_BIG_BOX_MS = 8_000;
/** 下の帯へ縮む長さ */
export const DRINK_BIG_BOX_SHRINK_MS = 500;
export const DRINK_BIG_VIDEO_SRC = '/counter-drink-big.mp4';
/** 大枠の動画の 1 コマ目（自動再生を拒まれたらこれを出す） */
export const DRINK_BIG_POSTER_SRC = '/counter-drink-big-poster.jpg';
/** 1 本を手に取った止め絵（下の帯はこれだけを出す・流し直さない） */
export const DRINK_FREEZE_SRC = '/counter-drink-freeze.jpg';

/** 金額だけで見た大枠の対象か（特典の下限以上・5,000 円未満は出さない） */
export function counterDrinkBigBoxAmount(totalYen: number | null, specialMinYen: number = DRINK_SPECIAL_MIN_YEN): boolean {
  return totalYen != null && totalYen >= DRINK_PERK_MIN_YEN && totalYen < specialMinYen;
}

/** 客が確認した明細が大枠の便か（帯の条件 {@link counterDrinkPerk} ＋ 特典の下限未満） */
export function counterDrinkBigBoxEligible(
  displayJson: string | null | undefined, corporateQuick = false, specialMinYen: number = DRINK_SPECIAL_MIN_YEN,
): boolean {
  return counterDrinkPerk(displayJson, corporateQuick) && counterDrinkBigBoxAmount(counterDrinkTotalYen(displayJson), specialMinYen);
}

/**
 * 「確定する」を押して送れたその時に大枠を開くか。呼ぶのは確定の釦の処理だけ ——
 * 再読み込み・つなぎ直しでは押されないので開かない。PC の送り直しで客がもう一度押しても、見た受付なら開かない。
 */
export function counterDrinkBigBoxOpens(input: {
  eligible: boolean;
  sessionId: string | null | undefined;
  seen: readonly string[];
}): boolean {
  return input.eligible && Boolean(input.sessionId) && !input.seen.includes(input.sessionId as string);
}

const SEEN_KEY = 'counter.drinkBigBox.seen';
/** 覚えておく受付の数（古いものから捨てる） */
const SEEN_MAX = 20;

/** 大枠を見せた受付の一覧。読めなければ空（端末の保存が使えない端末でも営業は止めない） */
export function readDrinkBigBoxSeen(storage: Pick<Storage, 'getItem'> | null = safeLocalStorage()): string[] {
  try {
    const raw = storage?.getItem(SEEN_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** 見せた受付を足した一覧（新しいものを後ろへ・{@link SEEN_MAX} 件まで） */
export function addDrinkBigBoxSeen(seen: readonly string[], sessionId: string): string[] {
  return [...seen.filter(id => id !== sessionId), sessionId].slice(-SEEN_MAX);
}

export function writeDrinkBigBoxSeen(seen: readonly string[], storage: Pick<Storage, 'setItem'> | null = safeLocalStorage()): void {
  try {
    storage?.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    /* 保存できなくても、この頁の内の記憶で同じ受付には出さない */
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
