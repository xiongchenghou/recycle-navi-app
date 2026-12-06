/**
 * 受付 iPad（OCR）の<b>頁ごとの案内の声</b>（大王 2026-10-16・頁ごとの裁定）。
 *
 * <p>どの頁で何を言うかは大王が 1 頁ずつ決めた（memory `ocr-voice-per-page-rulings-20261016`）。
 * 声を出さない頁: 待機（動画・静止）／係員の取消／離席の幕／オフライン／未登録端末。
 * それ以外の頁は下の {@link CUES} の一文を、<b>その頁に入った瞬間に 1 回</b>だけ言う。</p>
 *
 * <p>🔴 <b>言語は画面に従う</b>（2026-10-16 裁定。09-20 の「声は日本語だけ」を覆した）。
 * 画面が日本語なら日本語、それ以外（中文・English）なら英語。中国語の録音は作らない。</p>
 *
 * <p>作りは到着の声（`counterArrivalVoice.ts`）・取り忘れの声（`counterTakeBackVoice.ts`）と同じ
 * 「録音 → 端末の声 → 黙る」。違うのは<b>録音の要素を 1 つだけ持ち、src を差し替えて使い回す</b>こと ——</p>
 * <ul>
 *   <li>頁が速く替わったとき、前の頁の声が後ろの声に重ならない（新しい頁の声が勝つ）</li>
 *   <li>iOS の自動再生の錠は要素ごとに掛かる。40 本を 1 本ずつ外すより、1 本を外して使い回すほうが確実</li>
 * </ul>
 * <p>⚠️ 実機（iPad の Safari）で src を差し替えた後も錠が外れたままかは、この便では<b>まだ確かめていない</b>。
 * 鳴らなければ拒否の先で端末の声へ落ちる（無音にはならない）。</p>
 *
 * <p>⚠️ 文言を変える便では<b>録り直しも同じ便で</b>（録音は BytePlus `ja_female_bv024_uranus_bigtts`
 * ／英語は OpenAI `nova`）。`counterPageVoice.test.ts` が表と録音の対を数える。</p>
 */

import { COUNTER_ARRIVAL_LANG, isNoveltyVoiceName, pickJapaneseVoice } from './counterArrivalVoice';
import type { Locale } from '../i18n/types';
import { isCounterVoiceCueOn } from './counterVoiceSwitches';
import { claimFamiliarCue, isCurrentFamiliarSilent } from './counterVoiceFamiliar';
import { noteCounterVoiceBlocked, reportCounterVoiceAfterEffects, reportCounterVoiceSynth, watchCounterVoicePlay } from './counterVoiceTelemetry';
import { abandonCounterVoiceRoute, counterVoiceAudio, counterVoiceLeadMs, currentCounterVoiceToken, isCounterVoiceCurrent, prepareAudibleCounterVoice, resetCounterVoiceBusForTest, takeCounterVoice, unlockCounterVoiceElement } from './counterVoiceBus';
import { counterVoiceFileUrl } from './counterVoiceFiles';

const p03Ja = counterVoiceFileUrl('ocr-voice-p03-ja.mp3');
const p03En = counterVoiceFileUrl('ocr-voice-p03-en.mp3');
const p04Ja = counterVoiceFileUrl('ocr-voice-p04-ja.mp3');
const p04En = counterVoiceFileUrl('ocr-voice-p04-en.mp3');
const p05Ja = counterVoiceFileUrl('ocr-voice-p05-ja.mp3');
const p05En = counterVoiceFileUrl('ocr-voice-p05-en.mp3');
const p05ThirdJa = counterVoiceFileUrl('ocr-voice-p05-third-ja.mp3');
const p05ThirdEn = counterVoiceFileUrl('ocr-voice-p05-third-en.mp3');
const p06Ja = counterVoiceFileUrl('ocr-voice-p06-ja.mp3');
const p06En = counterVoiceFileUrl('ocr-voice-p06-en.mp3');
const p07Ja = counterVoiceFileUrl('ocr-voice-p07-ja.mp3');
const p07En = counterVoiceFileUrl('ocr-voice-p07-en.mp3');
const p07AgainJa = counterVoiceFileUrl('ocr-voice-p07-again-ja.mp3');
const p07AgainEn = counterVoiceFileUrl('ocr-voice-p07-again-en.mp3');
const p08Ja = counterVoiceFileUrl('ocr-voice-p08-ja.mp3');
const p08En = counterVoiceFileUrl('ocr-voice-p08-en.mp3');
const p10PhoneJa = counterVoiceFileUrl('ocr-voice-p10-phone-ja.mp3');
const p10PhoneEn = counterVoiceFileUrl('ocr-voice-p10-phone-en.mp3');
const p10AddressJa = counterVoiceFileUrl('ocr-voice-p10-address-ja.mp3');
const p10AddressEn = counterVoiceFileUrl('ocr-voice-p10-address-en.mp3');
const p10NameJa = counterVoiceFileUrl('ocr-voice-p10-name-ja.mp3');
const p10NameEn = counterVoiceFileUrl('ocr-voice-p10-name-en.mp3');
const p10NameMismatchJa = counterVoiceFileUrl('ocr-voice-p10-name-mismatch-ja.mp3');
const p10NameMismatchEn = counterVoiceFileUrl('ocr-voice-p10-name-mismatch-en.mp3');
const p10AgeJa = counterVoiceFileUrl('ocr-voice-p10-age-ja.mp3');
const p10AgeEn = counterVoiceFileUrl('ocr-voice-p10-age-en.mp3');
const p10CheckJa = counterVoiceFileUrl('ocr-voice-p10-check-ja.mp3');
const p10CheckEn = counterVoiceFileUrl('ocr-voice-p10-check-en.mp3');
const p10NoIdJa = counterVoiceFileUrl('ocr-voice-p10-noid-ja.mp3');
const p10NoIdEn = counterVoiceFileUrl('ocr-voice-p10-noid-en.mp3');
const p10DoneJa = counterVoiceFileUrl('ocr-voice-p10-done-ja.mp3');
const p10DoneEn = counterVoiceFileUrl('ocr-voice-p10-done-en.mp3');
const p11PhoneJa = counterVoiceFileUrl('ocr-voice-p11-phone-ja.mp3');
const p11PhoneEn = counterVoiceFileUrl('ocr-voice-p11-phone-en.mp3');
const p11AddressJa = counterVoiceFileUrl('ocr-voice-p11-address-ja.mp3');
const p11AddressEn = counterVoiceFileUrl('ocr-voice-p11-address-en.mp3');
const p11NameJa = counterVoiceFileUrl('ocr-voice-p11-name-ja.mp3');
const p11NameEn = counterVoiceFileUrl('ocr-voice-p11-name-en.mp3');
const p11AgeJa = counterVoiceFileUrl('ocr-voice-p11-age-ja.mp3');
const p11AgeEn = counterVoiceFileUrl('ocr-voice-p11-age-en.mp3');
const p13Ja = counterVoiceFileUrl('ocr-voice-p13-ja.mp3');
const p13En = counterVoiceFileUrl('ocr-voice-p13-en.mp3');
const p14Ja = counterVoiceFileUrl('ocr-voice-p14-ja.mp3');
const p14En = counterVoiceFileUrl('ocr-voice-p14-en.mp3');
const p15Ja = counterVoiceFileUrl('ocr-voice-p15-ja.mp3');
const p15En = counterVoiceFileUrl('ocr-voice-p15-en.mp3');
const p15CompanyJa = counterVoiceFileUrl('ocr-voice-p15-company-ja.mp3');
const p15CompanyEn = counterVoiceFileUrl('ocr-voice-p15-company-en.mp3');
const p16Ja = counterVoiceFileUrl('ocr-voice-p16-ja.mp3');
const p16En = counterVoiceFileUrl('ocr-voice-p16-en.mp3');
const p17WaitJa = counterVoiceFileUrl('ocr-voice-p17-wait-ja.mp3');
const p17WaitEn = counterVoiceFileUrl('ocr-voice-p17-wait-en.mp3');
const p17Ja = counterVoiceFileUrl('ocr-voice-p17-ja.mp3');
const p17En = counterVoiceFileUrl('ocr-voice-p17-en.mp3');
const p18Ja = counterVoiceFileUrl('ocr-voice-p18-ja.mp3');
const p18En = counterVoiceFileUrl('ocr-voice-p18-en.mp3');
const pPressHereJa = counterVoiceFileUrl('ocr-voice-p_press_here-ja.mp3');
const pPressHereEn = counterVoiceFileUrl('ocr-voice-p_press_here-en.mp3');
const p17DrinkCashJa = counterVoiceFileUrl('ocr-voice-p17-drink-cash-ja.mp3');
const p17DrinkCashEn = counterVoiceFileUrl('ocr-voice-p17-drink-cash-en.mp3');
const p17DrinkSlipJa = counterVoiceFileUrl('ocr-voice-p17-drink-slip-ja.mp3');
const p17DrinkSlipEn = counterVoiceFileUrl('ocr-voice-p17-drink-slip-en.mp3');
const p17ThanksCashJa = counterVoiceFileUrl('ocr-voice-p17-thanks-cash-ja.mp3');
const p17ThanksCashEn = counterVoiceFileUrl('ocr-voice-p17-thanks-cash-en.mp3');
const p17ThanksSlipJa = counterVoiceFileUrl('ocr-voice-p17-thanks-slip-ja.mp3');
const p17ThanksSlipEn = counterVoiceFileUrl('ocr-voice-p17-thanks-slip-en.mp3');
const p17SpecialOpenJa = counterVoiceFileUrl('ocr-voice-p17-special-open-ja.mp3');
const p17SpecialOpenEn = counterVoiceFileUrl('ocr-voice-p17-special-open-en.mp3');
const p17SpecialOpenItemJa = counterVoiceFileUrl('ocr-voice-p17-special-open-item-ja.mp3');
const p17SpecialOpenItemEn = counterVoiceFileUrl('ocr-voice-p17-special-open-item-en.mp3');
const p17SpecialOkCashJa = counterVoiceFileUrl('ocr-voice-p17-special-ok-cash-ja.mp3');
const p17SpecialOkCashEn = counterVoiceFileUrl('ocr-voice-p17-special-ok-cash-en.mp3');
const p17SpecialOkSlipJa = counterVoiceFileUrl('ocr-voice-p17-special-ok-slip-ja.mp3');
const p17SpecialOkSlipEn = counterVoiceFileUrl('ocr-voice-p17-special-ok-slip-en.mp3');
const p17SpecialOkItemCashJa = counterVoiceFileUrl('ocr-voice-p17-special-ok-item-cash-ja.mp3');
const p17SpecialOkItemCashEn = counterVoiceFileUrl('ocr-voice-p17-special-ok-item-cash-en.mp3');
const p17SpecialOkItemSlipJa = counterVoiceFileUrl('ocr-voice-p17-special-ok-item-slip-ja.mp3');
const p17SpecialOkItemSlipEn = counterVoiceFileUrl('ocr-voice-p17-special-ok-item-slip-en.mp3');
const p17SpecialNoCashJa = counterVoiceFileUrl('ocr-voice-p17-special-no-cash-ja.mp3');
const p17SpecialNoCashEn = counterVoiceFileUrl('ocr-voice-p17-special-no-cash-en.mp3');
const p17SpecialNoSlipJa = counterVoiceFileUrl('ocr-voice-p17-special-no-slip-ja.mp3');
const p17SpecialNoSlipEn = counterVoiceFileUrl('ocr-voice-p17-special-no-slip-en.mp3');
const splitMineJa = counterVoiceFileUrl('ocr-voice-split-mine-ja.mp3');
const splitMineEn = counterVoiceFileUrl('ocr-voice-split-mine-en.mp3');
const splitNextJa = counterVoiceFileUrl('ocr-voice-split-next-ja.mp3');
const splitNextEn = counterVoiceFileUrl('ocr-voice-split-next-en.mp3');
const splitSameJa = counterVoiceFileUrl('ocr-voice-split-same-ja.mp3');
const splitSameEn = counterVoiceFileUrl('ocr-voice-split-same-en.mp3');
const splitFirstJa = counterVoiceFileUrl('ocr-voice-split-first-ja.mp3');
const splitFirstEn = counterVoiceFileUrl('ocr-voice-split-first-en.mp3');
const s1Ja = counterVoiceFileUrl('ocr-voice-s1-ja.mp3');
const s1En = counterVoiceFileUrl('ocr-voice-s1-en.mp3');
const s2Ja = counterVoiceFileUrl('ocr-voice-s2-ja.mp3');
const s2En = counterVoiceFileUrl('ocr-voice-s2-en.mp3');

/** 声の言語。画面が日本語なら ja、それ以外は en（中国語の録音は作らない） */
export type CounterVoiceLang = 'ja' | 'en';

export function counterVoiceLang(locale: Locale | string | null | undefined): CounterVoiceLang {
  return String(locale ?? '').startsWith('ja') ? 'ja' : 'en';
}

/** 頁の名は大王の草稿の頁番号（P03〜P18・S1/S2）。p03 は証明書を置く頁の声（到着だけの挨拶は 2026-10-18 に廃止） */
export type CounterPageCue =
  'p03' | 'p04' | 'p05' | 'p05_third' | 'p06' | 'p07' | 'p07_again' | 'p08' | 'p09' | 'p10_phone' | 'p10_address' | 'p10_name' | 'p10_name_mismatch' | 'p10_age' | 'p10_check' | 'p10_noid' | 'p10_done' | 'p11_phone' | 'p11_address' | 'p11_name' | 'p11_age' | 'p13' | 'p14' | 'p15' | 'p15_company' | 'p16' | 'p17_wait' | 'p17' | 'p17_drink_cash' | 'p17_drink_slip' | 'p17_thanks_cash' | 'p17_thanks_slip'
  | 'p17_special_open' | 'p17_special_open_item' | 'p17_special_ok_cash' | 'p17_special_ok_slip'
  | 'p17_special_ok_item_cash' | 'p17_special_ok_item_slip' | 'p17_special_no_cash' | 'p17_special_no_slip'
  | 'p18' | 's1' | 's2'
  /** 押せる釦を 16 秒押さないときの温和な一言（10-28 蓝钮强提醒の第三段・鳴らす時機は OCR改善の釦の側が持つ） */
  | 'p_press_here'
  /** 分けた伝票の受付（拆单 B2・D 草稿 Lj99WcbNUJoMTNMMfAcizS ⑩）: 自分の 1 枚を確かめる／次の方へ渡す／同じ方でした／1 人目へ戻す。2 人目の証明書は p03 のまま */
  | 'split_mine' | 'split_next' | 'split_same' | 'split_first';

type CueEntry = { ja: { url: string; phrase: string }; en: { url: string; phrase: string } };

export const CUES: Record<CounterPageCue, CueEntry> = {
  p03: { ja: { url: p03Ja, phrase: '証明書を、左の台の赤い矢印のところに置いて、下の青いボタンを押してください。' }, en: { url: p03En, phrase: 'Please place your ID at the red arrows on the left stand, then press the blue button below.' } },
  p04: { ja: { url: p04Ja, phrase: '読み取り中です。動かさずにお待ちください。' }, en: { url: p04En, phrase: 'Reading your ID. Please leave it in place for a moment.' } },
  p05: { ja: { url: p05Ja, phrase: 'うまく読めませんでした。左の台に証明書を置きなおして、「読み取る」を押してください。' }, en: { url: p05En, phrase: 'Couldn\'t read it. Place your ID on the left stand again and tap "Read".' } },
  /** 本受付で 3 回目からの読み取り失敗（大王 11-11 問答卡「要配音」・画面 scan.retryThird と同じ字）。どの頁で鳴らすかは counterPageCue() */
  p05_third: { ja: { url: p05ThirdJa, phrase: '読み取れませんでした。係員がご案内します。「証明書がない」を押して進むこともできます。' }, en: { url: p05ThirdEn, phrase: 'Couldn\'t read it. Staff will help. You can also tap "I have no ID" to continue.' } },
  p06: { ja: { url: p06Ja, phrase: '係員に連絡しました。その場で少々お待ちください。' }, en: { url: p06En, phrase: 'We\'ve told our staff. Please wait here for a moment.' } },
  p07: { ja: { url: p07Ja, phrase: 'カメラが使えません。係員がご案内します。画面のまん中を押すと、もう一度ためせます。' }, en: { url: p07En, phrase: 'Camera unavailable. Staff will help you. Tap the center to try again.' } },
  /** カメラが使えず、客が押してためしてもまだ使えないとき（大王 11-11 問答卡「要配音」・画面 scan.cameraBlockedAgain と同じ字） */
  p07_again: { ja: { url: p07AgainJa, phrase: '係員がご案内します。このままお待ちください。' }, en: { url: p07AgainEn, phrase: 'Staff will help you. Please wait here.' } },
  p08: { ja: { url: p08Ja, phrase: '係員が確認しています。少々お待ちください。' }, en: { url: p08En, phrase: 'A staff member is checking. Please wait a moment.' } },
  // 「証明書をお取りください」は言わない —— 取る案内は後の動画の頁が持つ（大王 2026-10-27）。確認だけを p10_check と同じ一文・同じ録音で
  p09: { ja: { url: p10CheckJa, phrase: '内容をご確認のうえ、「この内容で進む」を押してください。' }, en: { url: p10CheckEn, phrase: 'Please check the details. If they are correct, press "These are correct".' } },
  p10_phone: { ja: { url: p10PhoneJa, phrase: '赤い枠の「お電話番号」を押して、ご入力ください。' }, en: { url: p10PhoneEn, phrase: 'Your phone number is missing. Press "Phone number" in the red box and enter it.' } },
  p10_address: { ja: { url: p10AddressJa, phrase: '赤い枠の「ご住所」を押して、ご入力ください。' }, en: { url: p10AddressEn, phrase: 'Your address is missing. Press "Address" in the red box and enter it.' } },
  p10_name: { ja: { url: p10NameJa, phrase: '赤い枠の「お名前」を押して、ご記入ください。' }, en: { url: p10NameEn, phrase: 'Your name is missing. Press "Name" in the red box and enter it.' } },
  p10_name_mismatch: { ja: { url: p10NameMismatchJa, phrase: 'お名前が証明書と一致しません。「証明書のお名前にする」を押してください。' }, en: { url: p10NameMismatchEn, phrase: 'Your name doesn\'t match your ID. Press "Use the name on my ID".' } },
  p10_age: { ja: { url: p10AgeJa, phrase: '赤い枠の「ご年齢」を押して、ご入力ください。' }, en: { url: p10AgeEn, phrase: 'Your age is missing. Press "Age" in the red box and enter it.' } },
  // 🔴 確認頁が最初の頁で、直す所も無い客（前回の写しを使う・PC が申告の道を選んだ）。それまで何も言っていなかった（大王 2026-10-18）
  p10_check: { ja: { url: p10CheckJa, phrase: '内容をご確認のうえ、「この内容で進む」を押してください。' }, en: { url: p10CheckEn, phrase: 'Please check the details. If they are correct, press "These are correct".' } },
  // 🔴 前回の写しを使う老客（裁定 23）だけ: p10_check の前に「今回は証明書のご提示は不要です」（大王 11-27 問答卡・名前は呼ばない・熟客も言う）
  p10_noid: { ja: { url: p10NoIdJa, phrase: '今回は証明書のご提示は不要です。内容をご確認のうえ、「この内容で進む」を押してください。' }, en: { url: p10NoIdEn, phrase: 'No ID is needed this time. Please check the details. If they are correct, press "These are correct".' } },
  p10_done: { ja: { url: p10DoneJa, phrase: '「この内容で進む」を押してください。' }, en: { url: p10DoneEn, phrase: 'Thank you. Now press "These are correct".' } },
  p11_phone: { ja: { url: p11PhoneJa, phrase: 'お電話番号をご入力のうえ、「完了」を押してください。' }, en: { url: p11PhoneEn, phrase: 'Enter your phone number with the keypad, then press "Done".' } },
  p11_address: { ja: { url: p11AddressJa, phrase: '郵便番号を七けた入力すると、ご住所が自動で表示されます。' }, en: { url: p11AddressEn, phrase: 'Enter your seven-digit postal code, and your address will fill in automatically.' } },
  p11_name: { ja: { url: p11NameJa, phrase: '枠の中に、お名前をお書きください。' }, en: { url: p11NameEn, phrase: 'Please write your name inside the box.' } },
  p11_age: { ja: { url: p11AgeJa, phrase: 'ご年齢を数字でご入力ください。' }, en: { url: p11AgeEn, phrase: 'Please enter your age in numbers.' } },
  p13: { ja: { url: p13Ja, phrase: '証明書をもう一度読み取る場合は、「読み直す」を押してください。' }, en: { url: p13En, phrase: 'To scan your ID again, press "Read again".' } },
  p14: { ja: { url: p14Ja, phrase: '表示のお名前がご本人と違う場合は、「はい、私ではありません」を押してください。' }, en: { url: p14En, phrase: 'If the name shown is not yours, press "Yes, that is not me".' } },
  p15: { ja: { url: p15Ja, phrase: '本日お越しのご担当者様のお名前をご入力ください。' }, en: { url: p15En, phrase: 'Please enter the name of the person who came today.' } },
  // 会社名の確認（大王 10-18 ③・草稿 v2）: ① に入った瞬間に 1 回。①′（もう一度）・係員待ちは黙る
  p15_company: { ja: { url: p15CompanyJa, phrase: '会社名をご確認ください。' }, en: { url: p15CompanyEn, phrase: 'Please check the company name.' } },
  p16: { ja: { url: p16Ja, phrase: '白い枠にお名前を大きく書いて、「同意して送信」を押してください。' }, en: { url: p16En, phrase: 'Sign your name large inside the white box, then press "Agree and send".' } },
  p17_wait: { ja: { url: p17WaitJa, phrase: '係員が入力しています。少々お待ちください。' }, en: { url: p17WaitEn, phrase: 'Our staff are entering the details. Please wait a moment.' } },
  p17: { ja: { url: p17Ja, phrase: '内容をご確認のうえ、「確定する」を押してください。' }, en: { url: p17En, phrase: 'Please check the details. If they are correct, press "Confirm".' } },
  // 飲み物のご案内は「確定する」を押した直後に明細頁の上で言う（大王 2026-10-25・完了頁の p18_drink は退役）。
  // 現金は伝票とお金・現金以外（振込・月結・後払い）は伝票だけを用意する。人数・本数は言わない。
  // 🔴 お礼から入らず、いきなり飲み物を勧める（待つ間に取ってもらう＝時間を使い切る。大王 2026-10-25 実機で「废话多」→ 問答卡 B）
  p17_drink_cash: { ja: { url: p17DrinkCashJa, phrase: 'うしろのお飲み物を、どうぞ。その間に伝票とお金をご用意します。' }, en: { url: p17DrinkCashEn, phrase: 'Please grab a drink from behind you. Meanwhile, we\'ll get your slip and payment ready.' } },
  p17_drink_slip: { ja: { url: p17DrinkSlipJa, phrase: 'うしろのお飲み物を、どうぞ。その間に伝票をご用意します。' }, en: { url: p17DrinkSlipEn, phrase: 'Please grab a drink from behind you. Meanwhile, we\'ll get your slip ready.' } },
  // 飲み物の便でない客の「確定する」直後のお礼（大王 2026-10-26 問答卡「先关掉，再补一句」）: p18 は PC の記入を待つので
  // 客が帰った後に鳴っていた。5,000 円未満の買取と販売はここで言う（飲み物の便は上の 2 句が言うので重ねない）。
  // 現金の買取だけ「お金」・現金以外と販売（客が払う側）は伝票だけ。どちらを言うかは utils/counterDrinkPerk.ts の counterThanksCue
  p17_thanks_cash: { ja: { url: p17ThanksCashJa, phrase: 'お支払いと伝票は係員がお持ちします。このままお待ちください。' }, en: { url: p17ThanksCashEn, phrase: 'Please wait here. Our staff will bring your payment and slip.' } },
  p17_thanks_slip: { ja: { url: p17ThanksSlipJa, phrase: '伝票は係員がお持ちします。このままお待ちください。' }, en: { url: p17ThanksSlipEn, phrase: 'Please wait here. Our staff will bring your slip.' } },
  // 5 万円以上の特典（大王 2026-10-25・D 草稿 MreiqSQC51Cz1jxUbPMuZZ・特典は飲み物に限らない）。どれを言うかは utils/counterPerk.ts。
  // 開く: 並ぶ特典が全部飲み物なら「お飲み物」・他の分類が混じれば「品」。選んだ後: 選んだ品の分類で「お飲み物／お品物」、
  // 要らないなら伝票だけ。現金は「伝票と代金」・現金以外は「伝票」（p17_drink_* と同じ分け方）。時間切れは黙る
  p17_special_open: { ja: { url: p17SpecialOpenJa, phrase: '大切なお取引をありがとうございます。感謝を込めて、お好きなお飲み物をお持ちします。' }, en: { url: p17SpecialOpenEn, phrase: 'Thank you for your valued business. As a token of thanks, we\'ll bring you a drink of your choice.' } },
  p17_special_open_item: { ja: { url: p17SpecialOpenItemJa, phrase: '大切なお取引をありがとうございます。感謝を込めて、お好きな品をお持ちします。' }, en: { url: p17SpecialOpenItemEn, phrase: 'Thank you for your valued business. As a token of thanks, we\'ll bring you an item of your choice.' } },
  p17_special_ok_cash: { ja: { url: p17SpecialOkCashJa, phrase: 'かしこまりました。お飲み物と一緒に、伝票と代金をお持ちします。' }, en: { url: p17SpecialOkCashEn, phrase: 'Certainly. We\'ll bring your drink along with your slip and payment.' } },
  p17_special_ok_slip: { ja: { url: p17SpecialOkSlipJa, phrase: 'かしこまりました。お飲み物と一緒に、伝票をお持ちします。' }, en: { url: p17SpecialOkSlipEn, phrase: 'Certainly. We\'ll bring your drink along with your slip.' } },
  p17_special_ok_item_cash: { ja: { url: p17SpecialOkItemCashJa, phrase: 'かしこまりました。お品物と一緒に、伝票と代金をお持ちします。' }, en: { url: p17SpecialOkItemCashEn, phrase: 'Certainly. We\'ll bring your item along with your slip and payment.' } },
  p17_special_ok_item_slip: { ja: { url: p17SpecialOkItemSlipJa, phrase: 'かしこまりました。お品物と一緒に、伝票をお持ちします。' }, en: { url: p17SpecialOkItemSlipEn, phrase: 'Certainly. We\'ll bring your item along with your slip.' } },
  p17_special_no_cash: { ja: { url: p17SpecialNoCashJa, phrase: 'かしこまりました。伝票と代金をお持ちします。' }, en: { url: p17SpecialNoCashEn, phrase: 'Certainly. We\'ll bring your slip and payment.' } },
  p17_special_no_slip: { ja: { url: p17SpecialNoSlipJa, phrase: 'かしこまりました。伝票をお持ちします。' }, en: { url: p17SpecialNoSlipEn, phrase: 'Certainly. We\'ll bring your slip.' } },
  p18: { ja: { url: p18Ja, phrase: 'ご協力ありがとうございます。係員が伝票をお渡しします。' }, en: { url: p18En, phrase: 'Thank you. A staff member will hand you the slip.' } },
  p_press_here: { ja: { url: pPressHereJa, phrase: 'こちらを押してください。' }, en: { url: pPressHereEn, phrase: 'Please press here.' } },
  split_mine: { ja: { url: splitMineJa, phrase: '内容をご確認ください。' }, en: { url: splitMineEn, phrase: 'Please check the details.' } },
  split_next: { ja: { url: splitNextJa, phrase: 'ありがとうございました。証明書をお取りのうえ、次の方に iPad をお渡しください。' }, en: { url: splitNextEn, phrase: 'Thank you. Please take your ID, and pass the iPad to the next person.' } },
  split_same: { ja: { url: splitSameJa, phrase: '同じ方でしたので、まとめてご確認ください。' }, en: { url: splitSameEn, phrase: 'This is the same person, so please check everything together.' } },
  split_first: { ja: { url: splitFirstJa, phrase: '1 人目の方に iPad をお渡しください。' }, en: { url: splitFirstEn, phrase: 'Please pass the iPad to the first person.' } },
  // 🔴 飲み物のご案内（大王 2026-10-23 問答卡・A 版）。買取・束の合計 5,000 円以上だけ p18 の代わりに言う（判断は utils/counterDrinkPerk.ts）
  s1: { ja: { url: s1Ja, phrase: '販売内容をご確認のうえ、「確定する」を押してください。' }, en: { url: s1En, phrase: 'Please check the sale details. If they are correct, press "Confirm".' } },
  s2: { ja: { url: s2Ja, phrase: '白い枠にお名前を書いて、「確認して完了」を押してください。' }, en: { url: s2En, phrase: 'Sign inside the white box, then press "Confirm and finish".' } },
};

/**
 * 🔴 同じ客に<b>何度言ってよいか</b>（大王 2026-10-17「一页只说一次」）。
 * 既定は 1 受付に 1 回 —— 確認頁へ戻るたびに同じ案内が繰り返されると、客は案内を聞かなくなる
 * （10-17 本地実測で p09 が 1 受付に 6 回鳴った）。言語を切り替えたときだけ新しい言語で言い直す。
 * 例外は読み取りの 2 つ: 置き直すたびに状況が変わるので毎回言う。
 */
export const COUNTER_PAGE_CUE_REPEATS: ReadonlySet<CounterPageCue> = new Set<CounterPageCue>(['p04', 'p05', 'p05_third']);

const spokenByScope = new Map<string, Set<string>>();

/**
 * 🔴 <b>頁を出たら黙る声</b>（大王 2026-10-26・P03 動画）。「置いて、青いボタンを押してください」は
 * 客が押した瞬間に用済み —— 次の頁の声が切ってあれば（会社設定）古い頁が最後まで言い続け、
 * 押した客にもう一度「押して」と言ってしまう。次の頁の声が鳴るときは {@link takeCounterVoice} が止めるので、
 * ここは「次の頁が黙るとき」の手当て。
 */
export const COUNTER_PAGE_CUE_HUSH_ON_LEAVE: ReadonlySet<CounterPageCue> = new Set<CounterPageCue>(['p03', 'split_next', 'split_first']);

/** 最後に鳴らし始めた頁の声とその番（{@link isCounterVoiceCurrent} で、まだ鳴っている番かを見る） */
let lastPlayed: { cue: CounterPageCue; token: number } | null = null;

/**
 * 頁 {@code cue} を出たときに呼ぶ。その頁の声がまだ自分の番なら止める（録音も合成音声も）。
 * 他の声（後から鳴った頁・取り忘れの合図）は触らない。
 */
export function hushCounterPageCueOnLeave(cue: CounterPageCue, synth?: SpeechSynthesis | null): boolean {
  if (!COUNTER_PAGE_CUE_HUSH_ON_LEAVE.has(cue)) return false;
  if (!lastPlayed || lastPlayed.cue !== cue || !isCounterVoiceCurrent(lastPlayed.token)) return false;
  lastPlayed = null;
  // 番を進めて、この声の録音が拒否されて合成音声へ落ちる経路も喋らせない
  takeCounterVoice(null, synth);
  return true;
}

/** 署名の頁の句（新客も熟客も、書き始めたら言わない） */
const SIGN_PAGE_CUES: ReadonlySet<string> = new Set(['p16', 's2']);
let signInked = false;

/**
 * 🔴 客が署名を書き始めた（大王 2026-11-06「开始签名了，签名配音就要立刻停掉」・新客も熟客も）。
 * 鳴っている声（署名の句・取り忘れの句）を止め、復旧の鳴らし直しも消す。
 * 第一笔が iOS の錠外しと同時に来ると署名の句がそこから始まるので、印を立てて始めさせない（画面を出るとき {@link resetCounterSignInk}）。
 */
export function hushCounterVoiceForSigning(synth?: SpeechSynthesis | null): void {
  signInked = true;
  hushCounterVoiceNow(synth);
}

export function resetCounterSignInk(): void {
  signInked = false;
}

/** 今の声をその場で止める（PC の喇叭で刻意の静音へ切り替わった瞬間など）。次に言う句は止めない */
export function hushCounterVoiceNow(synth?: SpeechSynthesis | null): void {
  clearStall();
  clearLead();
  lastPlayed = null;
  // 番を進めて、録音が拒否されて合成音声へ落ちる経路も喋らせない
  takeCounterVoice(null, synth);
}

/**
 * この受付でこの声をもう言ったか。言っていなければ「言った」と記して true を返す（言ってよい）。
 * 受付の便（scopeKey）ごとに覚え、古い便は捨てる（覚えるのは直近 8 便まで）。
 */
export function claimCounterPageCue(cue: CounterPageCue, lang: CounterVoiceLang, scopeKey: string): boolean {
  // 🔴 会社設定で切った句は「言った」と記さない —— 後で入れ直したら、同じ受付でも次にその頁へ入ったとき鳴る
  if (!isCounterVoiceCueOn(cue)) {
    reportCounterVoiceAfterEffects(cue, lang, 'off');
    return false;
  }
  if (signInked && SIGN_PAGE_CUES.has(cue)) return false; // 書き始めた後に始めない（「言った」とも記さない）
  // 🔴 熟客（熟練モード）は案内を黙る・缺項／飲み物／署名だけ言う（大王 2026-10-28 草稿 v10・utils/counterVoiceFamiliar.ts）
  if (!claimFamiliarCue(cue)) {
    reportCounterVoiceAfterEffects(cue, lang, 'familiar');
    return false;
  }
  // 便の分からない呼び手（空）は覚えない —— 別の客の分まで黙らせるより、繰り返すほうがまし
  if (COUNTER_PAGE_CUE_REPEATS.has(cue) || !scopeKey) return true;
  let spoken = spokenByScope.get(scopeKey);
  if (!spoken) {
    spoken = new Set();
    spokenByScope.set(scopeKey, spoken);
    while (spokenByScope.size > 8) spokenByScope.delete(spokenByScope.keys().next().value as string);
  }
  const key = `${cue}:${lang}`;
  if (spoken.has(key)) return false;
  spoken.add(key);
  return true;
}

let armed = false;
const armedListeners = new Set<() => void>();

/** 錠が外れたか（`useSyncExternalStore` 用）。錠の前に入った頁は、外れた瞬間に言い直す */
export function isCounterPageVoiceArmed(): boolean {
  return armed;
}
export function subscribeCounterPageVoiceArmed(listener: () => void): () => void {
  armedListeners.add(listener);
  return () => { armedListeners.delete(listener); };
}

/** OCR の録音の要素（取り忘れの合図と<b>同じ 1 個</b>・`counterVoiceBus.counterVoiceAudio`） */
function pageAudio(makeAudio?: ((url: string) => HTMLAudioElement) | null): HTMLAudioElement | null {
  return counterVoiceAudio(CUES.p04.ja.url ?? '', makeAudio);
}

/**
 * 客が最初に触った瞬間に呼ぶ（受付頁の `arm()`・到着の声の錠と同じ手勢の中）。
 * 黙らせて（muted）一瞬鳴らし錠だけ外す —— 客には何も聞こえない。
 */
export function unlockCounterPageVoice(makeAudio?: ((url: string) => HTMLAudioElement) | null): void {
  const wasArmed = armed;
  armed = true;
  try {
    const el = pageAudio(makeAudio);
    // muted で一瞬鳴らして錠だけ外す（volume は iOS で書けない・counterVoiceBus の注記）
    if (el) unlockCounterVoiceElement(el);
  } catch {
    // 錠が外せない端末でも受付は進む（声が端末の声へ落ちるだけ）
  }
  // 錠の再生を始めてから知らせる（知らせた先がすぐ鳴らすので、順が逆だと錠の 0 音量が上書きする）
  if (!wasArmed) for (const l of [...armedListeners]) l();
}

/** 実際に鳴らした物（検査用）。`silent` = 錠が外れる前・声が無い端末 */
export type CounterPageSound = 'recording' | 'voice' | 'silent';

/** 英語の声。おどけ声は除く（日本語と同じ規則） */
export function pickEnglishVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const en = voices.filter(v => v.lang?.toLowerCase().startsWith('en') && !isNoveltyVoiceName(v.name));
  return en.find(v => v.lang === 'en-US') ?? en[0] ?? null;
}

function speakWithSynth(phrase: string, lang: CounterVoiceLang, synth?: SpeechSynthesis | null): CounterPageSound {
  const s = synth ?? (typeof window === 'undefined' ? null : window.speechSynthesis);
  if (!s) return 'silent';
  const all = s.getVoices() ?? [];
  const voice = lang === 'ja' ? pickJapaneseVoice(all) : pickEnglishVoice(all);
  if (all.length > 0 && !voice) return 'silent';
  try {
    takeCounterVoice(null, s);   // 録音も止める（取り消すのは合成音声だけでは足りない）
    const u = new SpeechSynthesisUtterance(phrase);
    u.lang = lang === 'ja' ? COUNTER_ARRIVAL_LANG : 'en-US';
    u.rate = 0.95;
    if (voice) u.voice = voice;
    s.speak(u);
    return 'voice';
  } catch {
    return 'silent';
  }
}

/**
 * 頁の声を 1 回鳴らす。録音 → 端末の声 → 黙る の順に落ちる。
 * 錠が外れる前（客がまだ一度も触っていない）は何もしない。
 */
/**
 * 🔴 play() が<b>拒否も鳴り始めもしないまま</b>ぶら下がった声の拾い直し（本番 10-27 P03 無声）。
 * 頁へ入った瞬間に取景の映像・開場動画・録音が同時に再生を始めると、iOS は録音の play() を返さないまま
 * 8〜14 秒止めていた（統計: 呼んだが start も blocked も無く、次の頁で cut 0ms）。拒否だけを見る退路は動かない。
 * 待ち時間を過ぎてまだ自分の番なら 1 回だけ読み込み直して鳴らし、それでも鳴らなければ同じ一文を端末の声で読む。
 */
export const COUNTER_VOICE_STALL_MS = 1200;

let stallTimer: ReturnType<typeof setTimeout> | null = null;
let playingToken = 0;
let playingCue: CounterPageCue | null = null;
let heardToken = 0;

const cueStartedListeners = new Set<(cue: CounterPageCue) => void>();

/**
 * 頁の声の録音が<b>実際に鳴り始めた</b>瞬間を聞く（特典の看板娘 V225・大王 2026-11-21）。
 * 動画の口と声を揃えるため、動画はこの合図で再生を始める（開口前の間・iOS の遅れを吸収する）。
 * 合図は録音の要素の 'playing'（錠外しの空鳴らし＝muted は数えない）で、今の番の声のときだけ。合成音声へ落ちたときは来ない —— 待つ側は時計の保険を持つこと。
 */
export function subscribeCounterPageCueStarted(listener: (cue: CounterPageCue) => void): () => void {
  cueStartedListeners.add(listener);
  return () => { cueStartedListeners.delete(listener); };
}

function noteCueStarted(): void {
  const cue = playingCue;
  if (!cue || !isCounterVoiceCurrent(playingToken)) return;
  for (const l of [...cueStartedListeners]) {
    try { l(cue); } catch { /* 聞き手の失敗で声を止めない */ }
  }
}
/** 見張りが読み込み直した声。最初の play() が load() に AbortError で拒まれても、そちらの退路では端末の声へ落とさない */
let retriedToken = 0;
const stallWatched = new WeakSet<HTMLAudioElement>();

function clearStall(): void {
  if (stallTimer != null) clearTimeout(stallTimer);
  stallTimer = null;
}

/**
 * 頁を離れたら（声の無い頁・同じ受付で言い済みの頁・画面を閉じた）古い頁の拾い直しを取り消す。
 * 別の声が鳴り始めたかどうかだけでは、黙る頁へ移ったことが分からない（Codex 査読 #1166）。
 */
export function cancelCounterPageCueRecovery(): void {
  clearStall();
  // 開口前の間のうちに頁を離れた声は言わない（0.3 秒の間に次の頁へ進んだ客へ、古い頁の案内を言い出さない）
  clearLead();
}

function watchStall(
  el: HTMLAudioElement,
  mine: number,
  cue: CounterPageCue,
  lang: CounterVoiceLang,
  phrase: string,
  synth?: SpeechSynthesis | null,
  viaPlain?: () => boolean,
): void {
  clearStall();
  playingToken = mine;
  playingCue = cue;
  try {
    if (!stallWatched.has(el) && typeof el.addEventListener === 'function') {
      stallWatched.add(el);
      // 錠外しの空鳴らし（muted）は「鳴った」に数えない
      el.addEventListener('playing', () => {
        if (el.muted) return;
        const first = heardToken !== playingToken;
        heardToken = playingToken;
        if (first) noteCueStarted();
      });
    }
  } catch { /* 見張れない要素は今までどおり */ }
  const stalled = () => isCounterVoiceCurrent(mine) && heardToken !== mine;
  stallTimer = setTimeout(() => {
    stallTimer = null;
    if (!stalled()) return;
    // 🔴 iPad の淡出用の要素が黙ったまま —— 元の要素（今までの直放）で鳴らし直す（以後は通さない）
    if (viaPlain?.()) return;
    retriedToken = mine;
    try {
      el.load();
      prepareAudibleCounterVoice(el);
      void el.play()?.catch?.(() => { /* 下の見張りが端末の声へ落とす */ });
    } catch { /* 下の見張りが端末の声へ落とす */ }
    stallTimer = setTimeout(() => {
      stallTimer = null;
      if (!stalled()) return;
      try { el.pause(); } catch { /* 止められなくても端末の声へ */ }
      noteCounterVoiceBlocked();
      reportCounterVoiceSynth(cue, lang, speakWithSynth(phrase, lang, synth));
    }, COUNTER_VOICE_STALL_MS);
  }, COUNTER_VOICE_STALL_MS);
}

/**
 * 青い釦が久しく押されないときの一言「こちらを押してください。」（大王 2026-10-28 草稿 v10・全客同じ・熟客でも言う）。
 * 時機は CounterNextAction（押せるようになって 16 秒）。scopeKey は「受付の便:釦」—— 釦 1 つに 1 回。
 * 錠が外れる前は「言った」と記さない（客が触った後の釦ではまた言える）。
 */
export function playCounterPressHereCue(lang: CounterVoiceLang, scopeKey: string): CounterPageSound {
  if (!armed) return 'silent';
  if (!claimCounterPageCue('p_press_here', lang, scopeKey)) return 'silent';
  return playCounterPageCue('p_press_here', lang);
}

export function playCounterPageCue(
  cue: CounterPageCue,
  lang: CounterVoiceLang,
  synth?: SpeechSynthesis | null,
  makeAudio?: ((url: string) => HTMLAudioElement) | null,
  /**
   * 同じ句を別の録音で言う（特典の看板娘 V225: p17_special_* を看板娘の声で）。
   * 句の id は変えない —— 開関（会社設定）・熟客の静音・統計・語彙は今までの句のまま効く。合成音声へ落ちるときは句の文。
   */
  urlOverride?: string | null,
): CounterPageSound {
  if (!armed) return 'silent';
  // 🔴 会社設定で切った句は録音も合成音声も鳴らさない（大王 2026-10-18・画面はそのまま）
  if (!isCounterVoiceCueOn(cue)) return 'silent';
  const { phrase } = CUES[cue][lang];
  const url = urlOverride || CUES[cue][lang].url;
  if (!url) return 'silent';
  try {
    const el = pageAudio(makeAudio);
    if (el) {
      // 🔴 開口前の間（counterVoiceBus.COUNTER_VOICE_LEAD_MS）。間を置くときは鳴っている声を淡出で止め、
      // 間のあいだに次の声・静音・頁を出たが来れば番が進んで、この声は鳴らずに終わる
      const lead = counterVoiceLeadMs();
      // 🔴 鳴らす前に他の声（取り忘れ・合成音声）を止める —— 同時に 1 つだけ
      const mine = takeCounterVoice(lead > 0 ? null : el, synth);
      lastPlayed = { cue, token: mine };
      clearLead();
      if (lead > 0) {
        leadTimer = setTimeout(() => {
          leadTimer = null;
          // 🔴 間のあいだに切られた句・刻意の静音になった客・書き始めた署名の句は言わない（今までの規則を間で崩さない）
          if (!isCounterVoiceCurrent(mine) || !isCounterVoiceCueOn(cue) || isCurrentFamiliarSilent()) return;
          if (signInked && SIGN_PAGE_CUES.has(cue)) return;
          startPageRecording(cue, lang, url, phrase, mine, synth, makeAudio);
        }, lead);
        return 'recording';
      }
      return startPageRecording(cue, lang, url, phrase, mine, synth, makeAudio);
    }
  } catch {
    // 録音を鳴らせない → 端末の声へ
    noteCounterVoiceBlocked();
  }
  const sound = speakWithSynth(phrase, lang, synth);
  lastPlayed = { cue, token: currentCounterVoiceToken() };
  reportCounterVoiceSynth(cue, lang, sound);
  return sound;
}

let leadTimer: ReturnType<typeof setTimeout> | null = null;
function clearLead(): void {
  if (leadTimer != null) clearTimeout(leadTimer);
  leadTimer = null;
}

/** 録音を鳴らし始める（間の後・または間を置かないとき）。要素は鳴らすこの瞬間に選ぶ（iPad の淡出用か元の要素か） */
function startPageRecording(
  cue: CounterPageCue,
  lang: CounterVoiceLang,
  url: string,
  phrase: string,
  mine: number,
  synth?: SpeechSynthesis | null,
  makeAudio?: ((url: string) => HTMLAudioElement) | null,
): CounterPageSound {
  const fallBack = (): CounterPageSound => {
    noteCounterVoiceBlocked();
    const sound = speakWithSynth(phrase, lang, synth);
    reportCounterVoiceSynth(cue, lang, sound);
    lastPlayed = { cue, token: currentCounterVoiceToken() };
    return sound;
  };
  let el: HTMLAudioElement | null = null;
  // 🔴 iPad の淡出用の要素で鳴らせなかったら、元の要素（今までの直放）で 1 回だけ鳴らし直す
  const viaPlain = (): CounterPageSound | null =>
    abandonCounterVoiceRoute(el) && isCounterVoiceCurrent(mine)
      ? startPageRecording(cue, lang, url, phrase, mine, synth, makeAudio)
      : null;
  try {
    el = pageAudio(makeAudio);
    if (!el) return fallBack();
    if (el.getAttribute?.('src') !== url) el.src = url;
    prepareAudibleCounterVoice(el);
    try { el.currentTime = 0; } catch { /* 読み込み前は触れないことがある */ }
    watchCounterVoicePlay(el, cue, lang);
    watchStall(el, mine, cue, lang, phrase, synth, () => viaPlain() != null);
    const started = el.play();
    if (started && typeof started.then === 'function') {
      void started.catch(() => {
        // 🔴 自分の番のときだけ —— 次の声に止められた拒否（AbortError）を「拒まれた」と数えない
        if (!isCounterVoiceCurrent(mine)) return;
        if (viaPlain()) return;
        // 見張りの読み込み直しに拒まれた最初の play() —— 鳴らし直しの結果は見張りが見る
        if (retriedToken === mine) return;
        fallBack();
      });
    }
    return 'recording';
  } catch {
    // 録音を鳴らせない → 端末の声へ（間の後に投げても、間を置かないときと同じ退路）
    if (!isCounterVoiceCurrent(mine)) return 'silent';
    return viaPlain() ?? fallBack();
  }
}

/** 試験だけが使う: 共有の要素と錠の状態を捨てる */
export function resetCounterPageVoiceForTest(): void {
  resetCounterVoiceBusForTest();
  clearStall();
  clearLead();
  playingToken = 0;
  playingCue = null;
  heardToken = 0;
  retriedToken = 0;
  cueStartedListeners.clear();
  armed = false;
  spokenByScope.clear();
  armedListeners.clear();
  lastPlayed = null;
  signInked = false;
}
