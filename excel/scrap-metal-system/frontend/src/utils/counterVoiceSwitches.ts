/**
 * OCR の音声案内を<b>句ごと</b>に入れたり切ったりする（大王 2026-10-18「可以配置哪一页出配音，哪一页不出，
 * 不然一天到晚的听配音，会疯的，要后台可以自由设置」・10-19 草稿 v1 承認）。
 *
 * <p>🔴 <b>覚えるのは切った句だけ</b>。知らない句・まだ設定を取れていない間は<b>オン</b>
 * （既定は全部オン。設定を取れなかった端末が黙るより、鳴るほうが今までどおり）。
 * 日本語・英語は同じ開関。画面の表示は変えない —— 声を出すかどうかだけ。</p>
 *
 * <p>一覧（どの句がどのグループか）は {@link COUNTER_VOICE_GROUPS} が持つ。
 * 句を足したら<b>ここにも 1 行</b>足す（`counterVoiceSwitches.test.ts` が録音の一覧と突き合わせる）。</p>
 */

/** 開関の句の名前（頁の声 + 取り忘れの合図 2 つ） */
export type CounterVoiceSwitchCue =
  'p03' | 'p04' | 'p05' | 'p05_third' | 'p06' | 'p07' | 'p07_again' | 'p08'
  | 'p09' | 'p10_check' | 'p10_noid' | 'p10_done' | 'p10_phone' | 'p10_address' | 'p10_name' | 'p10_name_mismatch' | 'p10_age'
  | 'p11_phone' | 'p11_address' | 'p11_name' | 'p11_age' | 'p13' | 'p14'
  | 'p15' | 'p15_company'
  | 'p16' | 'p17_wait' | 'p17' | 'p17_drink_cash' | 'p17_drink_slip' | 'p17_thanks_cash' | 'p17_thanks_slip'
  | 'p17_special_open' | 'p17_special_open_item' | 'p17_special_ok_cash' | 'p17_special_ok_slip' | 'p17_special_ok_item_cash' | 'p17_special_ok_item_slip' | 'p17_special_no_cash' | 'p17_special_no_slip'
  | 'p18'
  | 's1' | 's2'
  | 'takeBack' | 'forget'
  | 'p_press_here'
  | 'slot_start' | 'slot_reach' | 'slot_cola_under' | 'slot_cola_over' | 'slot_normal' | 'slot_miss_under' | 'slot_miss_over' | 'slot_miss_perk' | 'slot_details'
  | 'split_mine' | 'split_next' | 'split_same' | 'split_first';

export interface CounterVoiceGroup {
  /** i18n の鍵の末尾（counterVoiceCues.group.*） */
  key: 'scan' | 'confirm' | 'corporate' | 'sign' | 'done' | 'sale' | 'takeBack' | 'nudge' | 'slot' | 'split';
  cues: readonly CounterVoiceSwitchCue[];
}

/** 句の組（草稿 v1 の 7 グループが元）。10-25 に完了頁の p18_drink を明細頁の p17_drink_cash／p17_drink_slip へ置き換え、5 万円以上の特典 8 句を署名の組へ足した。10-26 に「確定する」直後のお礼 2 句を署名の組へ足した。p12 車両の頁は 10-18 に撤去したので載せない。句の数はここに書かない（腐る）—— 録音のある句が全部載っていることは `counterVoiceSwitches.test.ts` が守る */
export const COUNTER_VOICE_GROUPS: readonly CounterVoiceGroup[] = [
  { key: 'scan', cues: ['p03', 'p04', 'p05', 'p05_third', 'p06', 'p07', 'p07_again', 'p08'] },
  { key: 'confirm', cues: ['p09', 'p10_check', 'p10_noid', 'p10_done', 'p10_phone', 'p10_address', 'p10_name', 'p10_name_mismatch', 'p10_age',
    'p11_phone', 'p11_address', 'p11_name', 'p11_age', 'p13', 'p14'] },
  { key: 'corporate', cues: ['p15', 'p15_company'] },
  { key: 'sign', cues: ['p16', 'p17_wait', 'p17', 'p17_drink_cash', 'p17_drink_slip', 'p17_thanks_cash', 'p17_thanks_slip',
    'p17_special_open', 'p17_special_open_item', 'p17_special_ok_cash', 'p17_special_ok_slip', 'p17_special_ok_item_cash', 'p17_special_ok_item_slip', 'p17_special_no_cash', 'p17_special_no_slip'] },
  { key: 'done', cues: ['p18'] },
  { key: 'sale', cues: ['s1', 's2'] },
  { key: 'takeBack', cues: ['takeBack', 'forget'] },
  { key: 'nudge', cues: ['p_press_here'] },
  // 明細待ちスロット（大王 2026-10-31 試聴頁 v5「照这个效果开发」）。熟練モードは見ない —— 切れるのはここだけ
  { key: 'slot', cues: ['slot_start', 'slot_reach', 'slot_cola_under', 'slot_cola_over', 'slot_normal', 'slot_miss_under', 'slot_miss_over', 'slot_miss_perk', 'slot_details'] },
  // 分けた伝票の受付（拆单 B2）
  { key: 'split', cues: ['split_mine', 'split_next', 'split_same', 'split_first'] },
];

export const COUNTER_VOICE_SWITCH_CUES: readonly CounterVoiceSwitchCue[] = COUNTER_VOICE_GROUPS.flatMap((g) => g.cues);

/** 台詞がまだ仮の句（録音も無い）。画面に「新・台詞は仮」と出す。p15_company は #966 で録音して CUES へ移したので今は無い */
export const COUNTER_VOICE_PROVISIONAL: ReadonlySet<CounterVoiceSwitchCue> = new Set();

/** 端末の中で持つ「切った句」。設定を取るまでは空＝全部オン */
let disabled: ReadonlySet<string> = new Set();

/** その句を鳴らしてよいか。知らない句はオン */
export function isCounterVoiceCueOn(cue: string): boolean {
  return !disabled.has(cue);
}

/** 後端から取った「切った句」を入れ替える（取れなかったときは呼ばない＝前の値のまま） */
export function setCounterVoiceDisabledCues(cues: readonly string[] | null | undefined): void {
  disabled = new Set(Array.isArray(cues) ? cues.filter((c) => typeof c === 'string') : []);
}

/** 試験だけが使う */
export function resetCounterVoiceSwitchesForTest(): void {
  disabled = new Set();
}

/** 画面の数え方: 「N 件中 M 件オン」 */
export function countOn(cues: readonly string[], off: ReadonlySet<string>): number {
  return cues.filter((c) => !off.has(c)).length;
}

/**
 * グループ（またはすべて）の一押しで何をどう変えるか。
 * 全部オンなら全部オフへ・1 つでもオフが在れば全部オンへ（草稿 v1 と同じ）。
 */
export function bulkToggle(cues: readonly string[], off: ReadonlySet<string>): Record<string, boolean> {
  const allOn = cues.every((c) => !off.has(c));
  return Object.fromEntries(cues.map((c) => [c, !allOn]));
}
