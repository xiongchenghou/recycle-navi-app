import type { CounterPageCue } from './counterPageVoice';
import { counterDrinkPerk, type CounterDrinkPay } from './counterDrinkPerk';
import { parseCounterDisplay } from './counterTablet';
import type { PerkTray } from '../api/counterPerks';

/**
 * 10 万円以上（後台で変えられる）の「特典」（大王 2026-10-25・D 草稿 MreiqSQC51Cz1jxUbPMuZZ・同日に飲み物以外へ広げた）。
 *
 * <p>買取の束の合計が下限（既定 10 万円・ちょうどは入る）以上のお客様には、明細頁の「確定する」の後、ふだんの
 * 「うしろのお飲み物を、どうぞ」（{@code p17_drink_*}）の代わりに特典を選んでもらう。5,000 円〜下限未満は今までどおり。</p>
 *
 * <ul>
 *   <li>出す条件は {@link counterDrinkPerk} と同じ（買取だけ・束の合計・法人の快速は買取とみなす・読めない便は出さない）</li>
 *   <li>並べる特典が 1 つも無い（全部止めてある）ときは画面の側がふだんの飲み物の案内へ戻す —— ここは金額だけで決める</li>
 *   <li>声: 開いたら {@link perkOpenCue}、選んだら {@link perkConfirmCue}。時間切れ（何も押さない）は黙る</li>
 * </ul>
 */
export const PERK_SPECIAL_MIN_YEN = 100_000;
/**
 * 実際の下限は後台「特典」で ADMIN が決める（V185・大王 2026-10-28「做成后台可调」・10 万円）。平板は盆と一緒に受け取る。
 * 🔴 盆が取れない・値が変なときは {@link PERK_SPECIAL_MIN_YEN}（10 万円・大王 10-28 晚）で判断する —— 読めないから飲み物を出さない、にはしない。
 */
export function perkSpecialMinYen(tray: Pick<PerkTray, 'specialMinYen'> | null | undefined): number {
  const v = tray?.specialMinYen;
  return typeof v === 'number' && Number.isInteger(v) && v >= 5_000 ? v : PERK_SPECIAL_MIN_YEN;
}
/** 開いてから選ぶ釦を出すまで（開きの声の頭を聞かせる） */
export const PERK_SPECIAL_OPEN_MS = 4_000;
/**
 * 選ぶ画面を出しておく長さ。押されなければ黙ってふだんの明細頁へ戻す。開場の後から数える。
 * 🔴 実際の長さは後台「特典」の下拉で ADMIN が選ぶ（V226・大王 11-23「要让我能自己设置跳转时间」・10/15/20/30/45/60 秒）。
 * これは盆が取れない・値が変なときの長さ＝10 秒（大王 11-23 問答卡「10秒」・#1833・旧 45 秒）
 */
export const PERK_SPECIAL_PICK_TIMEOUT_MS = 10_000;
/** 盆を出しておく ms（後台の秒数）。読めない・5〜120 秒の外なら {@link PERK_SPECIAL_PICK_TIMEOUT_MS} —— 読めないから盆を出さない、にはしない */
export function perkPickTimeoutMs(tray: Pick<PerkTray, 'pickTimeoutSec'> | null | undefined): number {
  const v = tray?.pickTimeoutSec;
  return typeof v === 'number' && Number.isInteger(v) && v >= 5 && v <= 120 ? v * 1000 : PERK_SPECIAL_PICK_TIMEOUT_MS;
}
/**
 * 選んだ後の「かしこまりました」を出しておく長さ。いちばん長い声（お品物・伝票と代金）が約 5.8 秒なので
 * 言い終わるまで出しておく（3 秒だと声の途中で画面が消える）
 */
export const PERK_SPECIAL_CONFIRM_MS = 6_500;

/** none＝案内なし・self＝ふだんの飲み物の案内（自分で取る）・special＝特典を選ぶ */
export type CounterPerkTier = 'none' | 'self' | 'special';

/** 表示用の金額（例 ¥12,345）を円へ。読めなければ null */
function yen(total: string | undefined): number | null {
  if (!total) return null;
  const m = /^¥(-?[\d,]+)$/.exec(total.trim());
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * 客が確定した明細（displayJson）がどの段か。判断材料は {@link counterDrinkPerk} と同じ。
 * {@code specialMinYen} は特典の下限（後台の値・{@link perkSpecialMinYen}）。ちょうどは特典に入る
 */
export function counterPerkTier(
  displayJson: string | null | undefined, corporateQuick = false, specialMinYen: number = PERK_SPECIAL_MIN_YEN,
): CounterPerkTier {
  if (!counterDrinkPerk(displayJson, corporateQuick)) return 'none';
  const total = yen(parseCounterDisplay(displayJson).total);
  return total != null && total >= specialMinYen ? 'special' : 'self';
}

export type CounterPerkOpenCue = Extract<CounterPageCue, 'p17_special_open' | 'p17_special_open_item'>;

/** 開きの声。並べる特典が全部飲み物なら「お飲み物」、他の分類が 1 つでも混じれば「品」 */
export function perkOpenCue(allDrink: boolean): CounterPerkOpenCue {
  return allDrink ? 'p17_special_open' : 'p17_special_open_item';
}

/** 客の答え: PICK＝1 つ選んだ・OMAKASE＝おまかせ・DECLINED＝結構です・null＝時間切れ */
export type CounterPerkChoice = 'PICK' | 'OMAKASE' | 'DECLINED' | null;

export interface PerkConfirmInput {
  choice: CounterPerkChoice;
  /** PICK のとき、選んだ特典の分類が飲み物か */
  pickedIsDrink?: boolean;
  /** 開きで「お飲み物」と言ったか（{@link perkOpenCue} に渡した値）。おまかせはこちらに合わせる */
  openAllDrink: boolean;
  /** 係員が持って来る物（{@link counterDrinkPay}） */
  pay: CounterDrinkPay;
}

export type CounterPerkConfirmCue = Extract<CounterPageCue,
  'p17_special_ok_cash' | 'p17_special_ok_slip' | 'p17_special_ok_item_cash' | 'p17_special_ok_item_slip'
  | 'p17_special_no_cash' | 'p17_special_no_slip'>;

/** 選んだ後の声。時間切れは null（黙る） */
export function perkConfirmCue(i: PerkConfirmInput): CounterPerkConfirmCue | null {
  const cash = i.pay === 'CASH';
  if (i.choice === null) return null;
  if (i.choice === 'DECLINED') return cash ? 'p17_special_no_cash' : 'p17_special_no_slip';
  const drink = i.choice === 'OMAKASE' ? i.openAllDrink : i.pickedIsDrink === true;
  if (drink) return cash ? 'p17_special_ok_cash' : 'p17_special_ok_slip';
  return cash ? 'p17_special_ok_item_cash' : 'p17_special_ok_item_slip';
}

