import { OPERATOR_TRANSCRIBE_LIMITS } from './counterOperatorTranscribe';
import type { CounterReceptionMode } from '../api/counter';
import type { TranslationKey } from '../i18n/types';
import { formatJapanesePhone, toPhoneDigits } from './japanesePhone';

/**
 * 客が iPad の上を歩く順番（V93 便 3・裁定 5-3 / 43-4）。
 *
 * <h2>🔴 表の段と画面の頁は 1 対 1 ではない</h2>
 *
 * <p>`counter_sessions.step` の CHECK は
 * {@code IDENTITY / PROFILE / DETAILS / SIGNATURE / DONE} の 5 つしか許さない。
 * 一方で客に見せる頁は「証件を読む・氏名・ご住所・お電話」と分かれている
 * （裁定 24: <b>項目ごとに修正ボタン</b>。1 頁にまとめて「修正する」1 つだと、
 * どこを直したいのか客が指せない）。</p>
 *
 * <p>だから<b>頁は PROFILE の内側の話</b>として iPad が持ち、表には入れない ——
 * 入れると段を 1 つ増やすたびに移行が要る。PC の受付条は段だけ見ればよく、
 * 「いま氏名の頁に居る」まで知る必要は無い（裁定 3-3: 中身は見せない）。</p>
 */
export type CounterProfilePage = 'scan' | 'confirm' | 'contact';

/**
 * 客が自分で申告する登録形式（便5・裁定 F-2）。
 *
 * <p>大王の提案（2026-09-19）:「客の画面に『登録形式』を 1 枚足す。初回の読み取り直後に
 * <b>個人 / 法人 / 個人事業主</b>を客自身に選ばせる」。</p>
 *
 * <p>狙いは<b>判断の出どころを移すこと</b> —— これまで「この人は個人か会社か」は
 * 操作員の推測だった（`CustomerCategoryResolver` は名前と登録番号からの<b>推定</b>で、
 * 本番 9,017 人の `customer_kind` は<b>全員 NULL</b>）。客が自分で言えば、
 * 初回の時点で会社情報を訊くべきかどうかが確定する。</p>
 *
 * <p>⚠️ `CounterPartyKind`（画面の枚数を決める真偽値）とは<b>別の物</b>。
 * あちらは「この接客で会社の頁を出すか」、こちらは「客が何と名乗ったか」。
 * 個人事業主は<b>会社の頁を出さない</b>（屋号で商売していても本人が取引主体）ので、
 * 2 つを 1 つにまとめない。</p>
 */
export type CounterRegistrationKind = 'INDIVIDUAL' | 'CORPORATE' | 'SOLE_PROPRIETOR';

/**
 * この 1 回の接客が<b>法人</b>か（便5）。
 *
 * <p>個人なら会社の頁も担当者の頁も無いので、判断は<b>この 1 つの真偽値</b>に集める ——
 * 画面側で「display.company が有れば法人」のような当て推量を書くと、
 * 会社名だけ空の便で頁の枚数が静かに変わる。</p>
 */
export type CounterPartyKind = 'INDIVIDUAL' | 'CORPORATE';

/**
 * 頁の並び。戻れる（裁定 5-3）ので配列で持つ。
 *
 * <h2>🔴 氏名・ご住所・お電話は<b>1 枚</b>（大王の裁定 2026-09-15）</h2>
 *
 * <p>最初は 1 項目 1 頁にしていたが、客は<b>何も直さずに「はい」を 2 回</b>押すだけの
 * 頁を通らされていた（裁定 43-4 自身が「前 3 頁は多くが「はい」だけ」と書いている ——
 * その 3 回は情報を 1 つも生んでいない）。</p>
 *
 * <p>裁定 24 の原文は「項目ごとに修正釦を置く。<b>1 頁 1 つの『修正する』にしない</b>」で、
 * <b>1 枚に複数項目が載っている</b>ことを前提にしている。1 項目 1 頁は、その裁定を
 * 字面で満たしながら、意図した画面とは別の物を作っていた。</p>
 *
 * <p>iPad は 768×1024。3 行＋各行の「修正」（56px 下限・裁定 5-4）は余裕で載る。
 * 客が<b>自分の情報を一度に見られる</b>ので「これは私ではない」にも気づきやすい。</p>
 */
export const PROFILE_PAGES: readonly CounterProfilePage[] = ['scan', 'confirm'];

/**
 * 初回も登録形式は確認頁の切替釦（大王2026-09-28・#427）。独立した頁は挟まない。
 */
export const FIRST_VISIT_PROFILE_PAGES: readonly CounterProfilePage[] = ['scan', 'confirm'];

/** 法人来店者も本人資料の確認一枚に統一する（#444）。 */
export const CORPORATE_PROFILE_PAGES: readonly CounterProfilePage[] = PROFILE_PAGES;
export const FIRST_VISIT_CORPORATE_PAGES: readonly CounterProfilePage[] = PROFILE_PAGES;

/** 登録形式・初回フラグは既存の呼び出し契約を保ち、本人確認の頁数は統一する。 */
export function profilePages(kind: CounterPartyKind,
                             firstVisit: boolean): readonly CounterProfilePage[] {
  if (kind === 'CORPORATE') {
    return firstVisit ? FIRST_VISIT_CORPORATE_PAGES : CORPORATE_PROFILE_PAGES;
  }
  return firstVisit ? FIRST_VISIT_PROFILE_PAGES : PROFILE_PAGES;
}

/**
 * いま何頁目か（進度条用）。客が見るのは<b>客の頁だけ</b>を数えた番号で、
 * 表の段の番号ではない。
 */
export function counterProgress(step: string | null | undefined, page: CounterProfilePage,
                                kind: CounterPartyKind,
                                firstVisit: boolean,
                                receptionMode: CounterReceptionMode = 'STANDARD'): {
  current: number;
  total: number;
} {
  if (receptionMode === 'CORPORATE_QUICK') return { current: step === 'SIGNATURE' ? 1 : 2, total: 2 };
  // 個人・法人とも、証件 → 本人資料 → 署名 → 明細の4枚。
  const pages = profilePages(kind, firstVisit);
  const total = pages.length + 2;
  switch (step) {
    // 法人専用の 1 枚目（便 5）。個人はここを通らない。
    // ⚠️ この頁には<b>進度条を出さない</b>（`CounterTabletPage` が step !== 'IDENTITY' で外す）——
    //    本人確認はまだ「段に入った」と言える所ではない、という判断。
    //    なのでこの 1/4 は<b>計算上の位置</b>であって、客の目には出ない。
    //    ⚠️ 総数 4 を法人と個人で揃えてあるのは、②③④ が同じ頁だから。
    case 'IDENTITY': return { current: 1, total };
    // 個人の 1 枚目が 'scan'。PROFILE_PAGES = ['scan','confirm'] なので 1・2 になる
    case 'PROFILE': return { current: 1 + Math.max(0, pages.indexOf(page === 'contact' ? 'confirm' : page)), total };
    // 🔴 2026-09-20 に入れ替えた（§7.2d-2）。署名は<b>本人確認の申告</b>に対する物なので
    //    係員が計量している間に済ませられる。明細の確認が最後の頁になった
    case 'SIGNATURE': return { current: total - 1, total };
    case 'DETAILS': return { current: total, total };
    default: return { current: total, total };
  }
}

/**
 * 画面が描ける段か。
 *
 * <p>🔴 <b>知らない段は「受け皿の面」へ倒す</b>（2026-09-16）。柱は 5 分岐しか描かないので、
 * 後端が 'DONE' を返した便・段を 1 つ増やした便・値が化けた便のいずれでも、
 * 客の前に出るのは<b>真っ白な画面</b>になっていた —— 見出しも釦も「係員を呼ぶ」も
 * 全部 face の中に居るので、脚だけ残るということすら無い。</p>
 */
export function isKnownCounterStep(step: string | null | undefined): boolean {
  return step === 'IDENTITY' || step === 'PROFILE' || step === 'DETAILS' || step === 'SIGNATURE';
}

/* ══════════════════ 収まり（高さの判断） ══════════════════ */

/**
 * 外枠が柱から取る高さ（ヘッダ 81 ＋ main の上下 lg:py-3 の 24）。
 *
 * <p>🔴 <b>2026-09-17: 横置きのヘッダを 81 → 65 へ潰した</b>（④・大王の指摘
 * 「横屏时顶部占太高」）。ヘッダ 65 ＝ 言語釦 56（裁定 5-4 の下限・触らない）
 * ＋ lg:py-1 の 8 ＋ 境界線 1。main の上下（lg:py-3 ＝ 24）と合わせて <b>89px</b>。</p>
 *
 * <p>⚠️ この値が効くのは<b>横置きだけ</b>（`isCounterCompact` は高さの足りない
 * 横置きのための判定で、縦置きは 1024px あるのでどちらの数でも同じ答えになる）。
 * ヘッダの padding（`CounterTabletPage` の `py-3 lg:py-1`）と<b>対</b>。
 * 片方だけ変えると、収まりの判定が静かに 16px ずれる。</p>
 */
export const COUNTER_CHROME_PX = 89;

/**
 * 版面が前提にしている柱の持ち分（1024×768 を<b>全画面</b>で使ったときの残り）。
 *
 * <p>🔴 実機の既定構成はこれを満たさない。この画面はただの Safari のタブで開き、
 * `index.html` に `apple-mobile-web-app-capable` も manifest も無いので、
 * 横置きのタブバー約 50px を引いた <b>100svh ≒ 717</b> で描かれる（柱の持ち分は 612）。
 * その差 51px で署名欄は下が切れ、明細は 7 行のうち 2 行も見えない。</p>
 */
export const COUNTER_COLUMN_DESIGN_PX = 663;

/**
 * 柱の持ち分が版面の前提に届かないか（＝ 1 段だけ詰める便か）。
 *
 * <p>⚠️ <b>段階はこの 1 つだけ</b>にする（刻みの外の端数を増やさないため）。
 * 詰めるのは署名欄の最大幅と明細の行の余白の 2 箇所だけで、
 * 字阶・釦の寸法・段間には一切触れない。</p>
 */
export function isCounterCompact(shellHeight: number | null | undefined): boolean {
  if (shellHeight == null || !Number.isFinite(shellHeight)) return false;
  return shellHeight - COUNTER_CHROME_PX < COUNTER_COLUMN_DESIGN_PX;
}

/**
 * 殻に書いてよい高さ。null = CSS の `100svh` に任せる。
 *
 * <p>🔴 {@code visualViewport.height} は<b>ソフトキーボードだけでなくピンチ拡大でも縮む</b>
 * （拡大率 s のとき約 1/s）。`index.html` の viewport には `maximum-scale` も
 * `user-scalable=no` も無いので、客が板の上で 2 本指を滑らせた瞬間に 768→384 になり、
 * 殻が本当に 384px へ縮んで<b>版面が組み直される</b>（拡大された表示の中に、
 * 見出しと釦が潰れた別の画面が現れる）。拡大中は追わない。</p>
 *
 * <p>⚠️ 窓より高い値も採らない —— 殻を窓より背高にしても出口が増えることは無い。</p>
 */
export function visibleShellHeight(
  vv: { height: number; scale: number } | null | undefined,
  innerHeight?: number
): number | null {
  if (!vv || !Number.isFinite(vv.height) || vv.height <= 0) return null;
  if (Number.isFinite(vv.scale) && vv.scale > 1.01) return null;
  if (innerHeight != null && Number.isFinite(innerHeight) && vv.height > innerHeight) return null;
  return vv.height;
}

/**
 * 殻をどれだけ下げて<b>見えている範囲へ合わせる</b>か（px）。0 = 下げない。
 *
 * <p>🔴 大王 2026-09-27 実機（Q-20260927-15）: ご職業で「その他」を押すと<b>上半分が真っ白</b>になり、
 * かなのキーボードだけが残って戻れなくなった。殻の高さは {@link visibleShellHeight} で見えている高さに
 * 合わせているが、<b>位置は頁の上端のまま</b>だった。記入欄がキーボードの線より下に在ると、iOS は
 * 見えている窓（visualViewport）を下へずらして欄を見せる（{@code offsetTop} &gt; 0）——
 * 殻は上に取り残され、窓には殻の下の<b>何も無い白</b>が映る。殻を {@code offsetTop} だけ下げれば、
 * 窓と殻が重なり続け、見出しも「戻る」も欄も窓の中に残る。</p>
 *
 * <p>⚠️ ピンチ拡大中は下げない（{@link visibleShellHeight} と同じ理由 —— 拡大の中で版面が動く）。</p>
 */
export function visibleShellOffset(
  vv: { offsetTop: number; scale: number } | null | undefined
): number {
  if (!vv || !Number.isFinite(vv.offsetTop) || vv.offsetTop <= 0) return 0;
  if (Number.isFinite(vv.scale) && vv.scale > 1.01) return 0;
  return Math.round(vv.offsetTop);
}

/**
 * 主役の箱の下端を白へ溶かすか（＝「続きがある」の合図を出すか）。
 *
 * <p>🔴 <b>溢れているときだけ</b>（2026-09-16）。常時掛けていたので、
 * ①明細が 1〜2 件で溢れていない便でも「続きがある」と言い
 * ②スクロールし切って最終行が下端に着いても薄いまま（＝金額のいちばん大きい行が
 * 永久に半透明）だった。合図が常に出ていると合図として働かない。</p>
 */
export function shouldFadeBottom(box: {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}): boolean {
  const { scrollTop, clientHeight, scrollHeight } = box;
  if (![scrollTop, clientHeight, scrollHeight].every((n) => Number.isFinite(n))) return false;
  if (scrollHeight <= clientHeight) return false;
  return scrollTop + clientHeight < scrollHeight - 1;
}

/** 一つ前の頁。先頭なら null（本人確認まで戻さない —— 戻すと受付をやり直す形になる）。 */
export function previousProfilePage(page: CounterProfilePage,
                                    kind: CounterPartyKind,
                                    firstVisit: boolean): CounterProfilePage | null {
  const pages = profilePages(kind, firstVisit);
  const i = pages.indexOf(page === 'contact' ? 'confirm' : page);
  return i > 0 ? pages[i - 1]! : null;
}

/** 次の頁。最後なら null（＝ PROFILE を終えて DETAILS へ進む合図）。 */
export function nextProfilePage(page: CounterProfilePage,
                                kind: CounterPartyKind,
                                firstVisit: boolean): CounterProfilePage | null {
  const pages = profilePages(kind, firstVisit);
  const i = pages.indexOf(page === 'contact' ? 'confirm' : page);
  return i >= 0 && i < pages.length - 1 ? pages[i + 1]! : null;
}

/**
 * 証件を読み終えた直後に入る頁（T の走査・0 の指示 2026-09-26）。
 *
 * <p>大王2026-09-28・#427：初回・常連ともご確認へ。登録形式は同頁上部で即時切り替える。
 * 並びは {@link profilePages} が唯一の出どころ。</p>
 */
export function profilePageAfterScan(kind: CounterPartyKind, firstVisit: boolean): CounterProfilePage {
  return nextProfilePage('scan', kind, firstVisit) ?? 'confirm';
}

/**
 * 読み終えた<b>その時点</b>で初回か。画面の `firstVisit` と同じ判断（PC が顧客を決めずに送り、
 * 証件でも一人に当たっていない）を、いま読んだ結果で出す。
 *
 * <p>⚠️ 画面の `firstVisit` は `returningPlate`（state）を見るので、読み終えた同じ関数の中では
 * まだ古い値 —— そのまま使うと、証件で当たった常連にも登録形式を訊いてしまう。</p>
 */
export function firstVisitAfterScan(displayReturning: boolean | undefined, readingReturning: unknown): boolean {
  return displayReturning === false && readingReturning == null;
}

/* ══════════════════ 電話番号 ══════════════════ */

/**
 * 電話番号の検査（裁定 6-3:「短信認証はしない。<b>形だけ</b>見る」）。
 *
 * <p>⚠️ <b>厳しくしない。</b>ここで弾くと客は先へ進めず、操作員を呼ぶしかない。
 * 全角・ハイフン・空白は<b>直して受け取る</b>（客に打ち直させない）。
 * 桁数だけは見る —— 4 桁しか入っていない番号は、後で誰も掛けられない。</p>
 */
export function normalizeCounterPhone(raw: string): string {
  // 🔴 規則の実体は `japanesePhone.ts` に 1 つだけ置く（2026-09-17）。
  //    同じ「全角を直して数字だけ残す」を 2 か所に書くと、片方だけ直す日が必ず来る。
  return toPhoneDigits(raw);
}

export function validateCounterPhone(raw: string): { ok: boolean; digits: string; errorKey: TranslationKey | null } {
  const digits = normalizeCounterPhone(raw);
  if (!digits) return { ok: false, digits, errorKey: 'counterTablet.phone.required' };
  /* 🔴 草稿 v3.2（大王 10-10「客人手动输入…极其难用」・A 審の可选）: 桁数は PC の操作員代輸と<b>同じ規則</b>（9〜15 桁）。
     以前の 10〜11 桁は、一桁違うだけで「決定」が灰色になり先へ進めなかった。携帯の 11 桁は {@link counterPhoneHint} が頼む */
  if (digits.length < OPERATOR_TRANSCRIBE_LIMITS.phoneMinDigits || digits.length > OPERATOR_TRANSCRIBE_LIMITS.phoneMaxDigits) {
    return { ok: false, digits, errorKey: 'counterTablet.phone.length' };
  }
  return { ok: true, digits, errorKey: null };
}

/** 携帯（070/080/090）がまだ 10 桁のときだけ「あと 1 けた」と案内する（止めない・打ち間違いを拾う） */
export function counterPhoneHint(raw: string): TranslationKey | null {
  const digits = normalizeCounterPhone(raw);
  return /^0[789]0\d{7}$/.test(digits) ? 'counterTablet.phone.mobileShort' : null;
}

/**
 * 灰色の「完了」を押した直後の一行（OCR iPad 流程改版 3-14）。携帯の「あと 1 けた」が先、
 * 無ければ「番号がまだ足りません…」。押したときの値から 1 字でも変われば消える（呼ぶ側が値で覚える）。
 * 行は {@link counterPhoneHint} と同じ予約の席を使う（行を足さない・裁定 111）
 */
export function counterPhoneHintAfterTap(raw: string, tappedBlockedAt: string | null): TranslationKey | null {
  const mobile = counterPhoneHint(raw);
  if (mobile) return mobile;
  return tappedBlockedAt != null && tappedBlockedAt === raw && !validateCounterPhone(raw).ok ? 'counterTablet.phone.notEnough' : null;
}

/** 鍵盤で打ち終えた携帯の番号を「決定」なしで閉じてよいか（G1・裁定 185）。070/080/090 の 11 桁だけ。固定電話・050 は「決定」を押す */
export const PHONE_AUTO_DONE_MS = 600;
export function counterPhoneAutoDone(raw: string): boolean {
  return /^0[789]0\d{8}$/.test(normalizeCounterPhone(raw));
}

/**
 * 足りないのが電話だけか（案内の文言を分けるだけ）。
 * 🔴 鍵盤は自動で開かない（裁定 231〔仮番〕・185 ③ を覆す）—— 開くと客は読み取り結果を確かめる前に確認頁を見失う。
 */
export function counterOnlyPhoneMissing(fix: readonly CounterProfileFieldKind[]): boolean {
  return fix.length === 1 && fix[0] === 'phone';
}

/* ══════════════════ ご確認の 1 行（②③・大王の指摘 2026-09-17） ══════════════════ */

/** 本人の確認項目。職業は iPad で収集せず、証件がない場合だけ年齢を追加する（#444）。 */
export type CounterProfileFieldKind = 'name' | 'address' | 'phone' | 'plate' | 'age'
  /* 便5 ご担当者の 3 欄。🔴 必須は氏名だけ（裁定 Q6: フリガナと生年月日は任意）—— 
     任意の欄に赤い必須札を出すと、答えたくない客の前で画面が「不備」に見える。 */
  | 'contactName' | 'contactFurigana' | 'contactBirthDate';

/** 空でも「不備」ではない欄（便5）。赤札も青い釦も出さない。 */
const OPTIONAL_FIELDS: readonly CounterProfileFieldKind[] = ['contactFurigana', 'contactBirthDate'];
/**
 * 客がとばしてよい欄（草稿 v3.2・大王 10-10 最高指示「宁可错了，也不能挡营业」）。
 * 空なら赤い「必須」ではなく橙の「未入力」を出し、主釦は止めない。申告には「とばした」印を残す。
 */
const SKIPPABLE_FIELDS: readonly CounterProfileFieldKind[] = ['phone', 'age', 'address'];

/**
 * そのうち<b>文字の頁</b>（鍵盤が下から上がってくる編集頁）で直す欄。
 * 電話だけは数字の鍵盤という別の入口を持つので、ここには居ない。
 */
export type CounterProfileEditableKind = Exclude<CounterProfileFieldKind, 'phone'>;

export interface CounterProfileRowFace {
  /** 値が入っているか */
  filled: boolean;
  /**
   * 客に「この行は必ず要る」と言う印を出すか（大王の指摘 2026-09-17:
   * 「必填项目、比如電話番号、要提醒客户这一行必须要填」）。
   *
   * <p>🔴 <b>灰色の釦と横棒だけでは「必須」は伝わらない。</b>それまで画面に在ったのは
   * 『—』と『入力する』だけで、<b>飛ばしてよい行との見分けが 1 つも付かなかった</b>
   * （進めない理由は釦の文字にしか無く、釦は柱のいちばん下に在る）。</p>
   */
  showRequired: boolean;
  /**
   * 値の表示。<b>電話だけ区切りを入れる</b>（大王の指摘 2026-09-17:
   * `08088889999` → `080-8888-9999`）。未記入は '—'。
   *
   * <p>🔴 '—' は placeholder の代わり（2026-09-16 の裁定）。ここで例示の番号を
   * 36px で描くと、実在しそうな番号として立ってしまう。</p>
   */
  display: string;
  /**
   * 入口の釦を<b>いま押す所</b>として強調するか。
   *
   * <p>空欄のときだけ。埋まっていれば『修正する』はただの控えの釦で、
   * 強調すると進む釦（青）と competing する。</p>
   */
  emphasizeAction: boolean;
  /** 空だが、とばしてよい欄（v3.2: 電話・年齢）。橙の「未入力」で見せる */
  missing: boolean;
}

/**
 * ご確認の頁で「いま何が足りないか」と「釦に何と言わせるか」を<b>1 か所で</b>決める。
 *
 * <p>🔴 <b>理由を言わない灰色の釦を作らない</b>（`guard-must-offer-an-exit`）。
 * それまで釦の文字は電話の検査結果しか見ておらず、氏名や住所だけが空の便では
 * <b>灰色の釦が「この内容で進む」と言ったまま黙る</b>という形が残っていた。
 * 第④種で職業と年齢が増えると、その黙る場面が 2 つ増えるので、
 * 進めるかどうかと理由を同じ 1 つの関数から出す。</p>
 *
 * <p>`blocking` は空欄の行を客の目の前へ運ぶためにも使う ——
 * 理由を言う行と、運ぶ行が<b>別々に決まる</b>形にしない。</p>
 */
export interface CounterProfileGate {
  /** いちばん手前で止めている欄。null = 進める */
  blocking: CounterProfileFieldKind | null;
  canGo: boolean;
  /** 釦に出す文字の鍵。進めるときは「この内容で進む」 */
  messageKey: TranslationKey;
  /** 旧: 氏名が空なら主釦が「お名前を書く」で書く頁を開いた（10-10）。🔴 10-11「姓名先做成硬必填」で常に false（灰色の釦で止める） */
  writeName: boolean;
  /**
   * 住所が空で、この受付ではまだ「とばす」を選んでいない。主釦はまず「次回は必ず」と頼む頁を挟む
   * （T2b・大王 10-10「住所はとばせるが着重提醒」）。止めはしない。<b>厳格な便では常に false</b>（頼む頁は出さない）。
   */
  remindAddress: boolean;
  /** 厳格な便で直す必要がある欄（画面の上から順）。赤い枠と「あと N か所」の数はここから */
  fix: CounterProfileFieldKind[];
  /** 氏名が証件の氏名と違う（厳格な便だけ）。SURNAME_ONLY＝姓だけ（証件の氏名がこれで始まる） */
  nameMismatch: 'SURNAME_ONLY' | 'DIFFERENT' | null;
}

export function counterProfileGate(v: {
  name: string;
  address: string;
  phone: string;
  age?: string;
  /** 証件のない申告経路では年齢を尋ねる。 */
  declaration?: boolean;
  /** お車のナンバー。任意（大王 2026-09-27 16:0x で必須を戻した）—— {@link counterPlateBlock} は止めない */
  plate?: CounterPlateParts;
  /** この受付で客が既に住所を「とばした」（頼む頁は 1 受付 1 回） */
  addressSkipped?: boolean;
  /**
   * 🔴 本人確認が要る便（大王 2026-10-11）。全名・電話・住所が揃うまで進めない（客はとばせない）。
   * 出口は PC の操作員の放行（`released`）と、主档に住所がある老客（`addressOnFile`）。
   * false＝銅なし・1 万円未満と判っている便（10-10 の「姓名＋署名だけ」）—— 従来どおりとばせる。
   */
  strict?: boolean;
  /** 今回読んだ証件の氏名。在れば厳格な便では申告の氏名をこれと突き合わせる（異体字は同じと見る） */
  idName?: string | null;
  /**
   * PC の操作員が「電話なし」「住所なし」で放行した欄（server の印）。`name`＝OCR が氏名を読み違えたとき、
   * 操作員が証明書の実物を見て「証明書と同じ」と確かめた氏名（申告がこれと同じなら証件の読みと違っても通す）
   */
  released?: { phone?: boolean; address?: boolean; name?: string | null };
  /** 主档に住所がある老客（平板には出さない）。厳格な便でも住所の空を不備と数えない（大王「老客户有数据的，可以直接签字」） */
  addressOnFile?: boolean;
}): CounterProfileGate {
  if (v.strict) return strictProfileGate(v);
  const remindAddress = v.address.trim() === '' && !v.addressSkipped;
  const go = (blocking: CounterProfileFieldKind | null, messageKey: TranslationKey): CounterProfileGate =>
    ({ blocking, canGo: blocking === null, messageKey, writeName: blocking === 'name', remindAddress,
      fix: blocking ? [blocking] : [], nameMismatch: null });
  /* 🔴 大王 10-11「姓名先做成硬必填」: 氏名が空なら厳格でない便（小額）でも灰色の釦で止める（10-10 の「お名前を書く」で開く形はやめた）。
     入口は赤い枠の行の「入力」 */
  if (v.name.trim() === '') return { ...go('name', 'counterTablet.name.required'), writeName: false };
  // T2b: 住所は空でも止めない（とばせる）。とばす前に一度だけ頼む頁を挟む（remindAddress）
  // v3.2: 電話は空でよい（とばせる）。打ちかけの番号だけは理由を言って止める
  if (v.phone.trim() !== '') {
    const phone = validateCounterPhone(v.phone);
    if (!phone.ok) return go('phone', phone.errorKey ?? 'counterTablet.phone.length');
  }
  const plateBlock = counterPlateBlock(v.plate);
  if (plateBlock) return go('plate', plateBlock);
  // v3.2: 年齢（証件なしの便だけ）もとばせる。入れたなら 1〜120
  if (v.declaration && !validateCounterAge(v.age ?? '').ok) return go('age', 'counterTablet.age.range');
  return go(null, 'counterTablet.confirm.yes');
}

/** 年齢（証件なしの便だけ）。空は「とばした」＝可、入れたなら 1〜120 の整数（草稿 v3.2）。 */
export function validateCounterAge(raw: string): { ok: boolean; value: string } {
  const digits = (raw ?? '').replace(/[^0-9]/g, '');
  if (digits === '') return { ok: true, value: '' };
  const n = Number(digits);
  return { ok: n >= 1 && n <= 120, value: String(n) };
}

/**
 * 姓だけに見える氏名（空白なし・3 字以下）に「下のお名前も」と頼む。<b>止めない</b>（総司令 10-10・最高指示）。
 * PC の Excel 由来の老客は約八成が姓だけ。客が平板で一度書いた・直した後は頼まない。
 */
/**
 * 厳格な便で主釦の上に出す理由（個人の確認頁 版4・D 草稿 2026-10-18）。
 * 直す欄が電話だけなら「お電話番号を入れると進めます」、それ以外は「赤い枠 N か所」。門（止める・止めない）は変えない。
 */
export function counterProfileFixReasonKey(fix: readonly CounterProfileFieldKind[]): TranslationKey {
  return counterOnlyPhoneMissing(fix) ? 'counterTablet.profile.phoneToGo' : 'counterTablet.profile.fixCount';
}

export function counterNameHint(name: string, editedOnTablet: boolean): TranslationKey | null {
  const v = (name ?? '').trim();
  if (editedOnTablet || v === '' || /\s/.test(v) || [...v].length > 3) return null;
  return 'counterTablet.name.givenMissing';
}

/**
 * 厳格な便（本人確認が要る）の門（大王 2026-10-11「电话号码不填…名字叫根本…如果不修改是不允许让它签名的」）。
 * 直す欄を<b>全部</b>数える（赤い枠と「あと N か所」）。釦が止める理由は画面の上から最初の 1 つ。
 */
function strictProfileGate(v: Parameters<typeof counterProfileGate>[0]): CounterProfileGate {
  const fix: CounterProfileFieldKind[] = [];
  const reasons = new Map<CounterProfileFieldKind, TranslationKey>();
  const add = (kind: CounterProfileFieldKind, key: TranslationKey) => { fix.push(kind); reasons.set(kind, key); };
  const match = counterStrictNameMatch(v.name, v.idName, v.released?.name);
  if (v.name.trim() === '') add('name', 'counterTablet.name.required');
  else if (match === 'SURNAME_ONLY' || match === 'DIFFERENT') add('name', 'counterTablet.name.mustMatchId');
  if (v.address.trim() === '' && !v.released?.address && !v.addressOnFile) add('address', 'counterTablet.address.required');
  if (v.phone.trim() === '') { if (!v.released?.phone) add('phone', 'counterTablet.phone.required'); }
  else {
    const phone = validateCounterPhone(v.phone);
    if (!phone.ok) add('phone', phone.errorKey ?? 'counterTablet.phone.length');
  }
  if (v.declaration && !validateCounterAge(v.age ?? '').ok) add('age', 'counterTablet.age.range');
  const blocking = fix[0] ?? null;
  return {
    blocking,
    canGo: blocking === null,
    messageKey: blocking ? reasons.get(blocking)! : 'counterTablet.confirm.yes',
    writeName: false,
    remindAddress: false,
    fix,
    nameMismatch: match === 'SURNAME_ONLY' || match === 'DIFFERENT' ? match : null,
  };
}

/**
 * 証件の氏名と比べるための鍵（後端 `CounterDocumentMatch.nameKey` と同じ口径）:
 * NFKC → 空白を除く → 旧字体を新字体へ → 文字だけ残す（OCR が氏名の行に生年月日を繋げて返すことがある）→ 大文字。
 * 🔴 旧字体の表は後端の `OLD_TO_NEW` と<b>同じ 32 組</b>（`counterNameFold.guard.test.ts` が Java の源を読んで突き合わせる）。
 */
export const COUNTER_NAME_OLD_TO_NEW: Readonly<Record<string, string>> = {
  '髙': '高', '﨑': '崎', '嵜': '崎', '邊': '辺', '邉': '辺', '齋': '斎', '齊': '斉', '澤': '沢',
  '濱': '浜', '廣': '広', '櫻': '桜', '國': '国', '德': '徳', '瀨': '瀬', '藏': '蔵', '惠': '恵',
  '條': '条', '壽': '寿', '眞': '真', '嶋': '島', '冨': '富', '淺': '浅', '實': '実', '黑': '黒',
  '關': '関', '榮': '栄', '靜': '静', '豐': '豊', '龜': '亀', '學': '学', '圓': '円', '會': '会',
};

/**
 * 証件の氏名から、OCR が繋げてくる生年月日（「栗 正道 昭和50年01月01日生」）を落とす。
 * 「証明書のお名前にする」で申告へ入れる値も、照合の鍵もこれを通す（生年月日を氏名として控えない）。
 */
export function cleanCounterIdName(raw: string | null | undefined): string {
  return (raw ?? '').normalize('NFKC')
    .replace(/(明治|大正|昭和|平成|令和|[MTSHR])\s*\d{1,2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*生?/gu, ' ')
    .replace(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*生?/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function foldCounterName(raw: string | null | undefined): string {
  const n = cleanCounterIdName(raw);
  let out = '';
  for (const ch of n) {
    const c = COUNTER_NAME_OLD_TO_NEW[ch] ?? ch;
    if (/\p{L}/u.test(c)) out += c;
  }
  return out.toUpperCase();
}

/**
 * 申告の氏名と証件の氏名。NO_ID＝比べる相手が無い（証件を読んでいない・氏名が読めなかった）。
 * SURNAME_ONLY＝申告が証件の氏名の<b>先頭の語（空白で区切った姓）と同じ</b>で、全名より短い（「根本」と「根本 ○○」）。
 *
 * <p>🔴 語の切れ目で見る（A 審 #740 P2）。以前は「証件の氏名が申告で始まる」だけで姓だけと見ていたので、OCR が氏名の後ろに
 * 余計な字を読んだ便（証件「根本 太郎様」・客は正しく「根本 太郎」）まで「姓だけ＝客が直す物」に化け、PC の
 * 「証明書と同じ（目視）」の口が出なかった。語の切れ目に当たらない食い違いは DIFFERENT（係員の目視で放行できる）。</p>
 */
export function counterNameMatchesId(declared: string | null | undefined, idName: string | null | undefined):
  'MATCH' | 'SURNAME_ONLY' | 'DIFFERENT' | 'NO_ID' {
  const id = foldCounterName(idName);
  if (!id) return 'NO_ID';
  const mine = foldCounterName(declared);
  if (mine === id) return 'MATCH';
  if (mine && id.startsWith(mine) && leadingNameParts(idName).includes(mine)) return 'SURNAME_ONLY';
  return 'DIFFERENT';
}

/** 証件の氏名の先頭から 1 語、2 語…（全部の語は含めない）を畳んだ物。空白の無い氏名は空（姓の切れ目が判らない） */
function leadingNameParts(idName: string | null | undefined): string[] {
  const words = (idName ?? '').trim().split(/[\s\u3000]+/u).filter(Boolean);
  const out: string[] = [];
  for (let k = 1; k < words.length; k++) out.push(foldCounterName(words.slice(0, k).join(' ')));
  return out;
}

/**
 * 厳格な便の氏名の照合（後端 `CounterPartyRegistrationService.requireIdDocumentName` と同じ規則・2026-10-11）。
 * 証件の読みと同じ全名なら MATCH。違っても、PC の操作員が証明書の実物を見て「証明書と同じ」と確かめた氏名
 * （`eyeChecked`・server の印 `contactWaiver.name`）と申告が同じなら MATCH —— OCR が氏名を読み違えた便（本番「ムヒ」）の出口。
 * 申告を書き換えれば効かない。
 */
export function counterStrictNameMatch(declared: string | null | undefined, idName: string | null | undefined,
  eyeChecked?: string | null): 'MATCH' | 'SURNAME_ONLY' | 'DIFFERENT' | 'NO_ID' {
  const match = counterNameMatchesId(declared, idName);
  if (match === 'MATCH' || match === 'NO_ID') return match;
  return eyeChecked && counterNameMatchesId(declared, eyeChecked) === 'MATCH' ? 'MATCH' : match;
}

/**
 * 平板の確認頁で、氏名が PC の操作員の目視確認を待っているか（客が全名を書いたのに証件の読みと別人に見える）。
 * 姓だけ（SURNAME_ONLY）・空は客が直す物なので待たない。真のとき平板は自動保存の写しに `contactPending: ['name']` を載せる。
 */
export function counterNameNeedsEyeCheck(declared: string | null | undefined, idName: string | null | undefined,
  eyeChecked?: string | null): boolean {
  // 空の氏名は「必須」で止まる（客が書く物）。係員の目視確認の対象ではない
  return foldCounterName(declared) !== '' && counterStrictNameMatch(declared, idName, eyeChecked) === 'DIFFERENT';
}

/**
 * 次の来店の住所の知らせ（v3.2 T2b②・草稿「确认页·下次来」）。後端の真偽 2 つから決める（住所そのものは来ない）。
 * FIRM＝前回とばし今もどこにも無い → 濃い橙＋「！」で強く頼む／ON_FILE＝主档にある → 「お店に登録があります」で頼まない
 */
export type CounterAddressNotice = 'FIRM' | 'ON_FILE';
export function counterAddressNotice(returning: { addressSkippedLastTime?: boolean | null; addressOnFile?: boolean | null } | null | undefined): CounterAddressNotice | null {
  if (returning?.addressSkippedLastTime) return 'FIRM';
  if (returning?.addressOnFile) return 'ON_FILE';
  return null;
}

/** 本人の氏名・住所・電話・ナンバー。証件がない場合だけ年齢を追加する。 */
export function counterProfileRowCount(mode: 'INDIVIDUAL' | 'COMPANY', declaration: boolean): number {
  return 4 + (mode !== 'COMPANY' && declaration ? 1 : 0);
}

/* ══════════════════ 法人（便5・大王裁定 2026-09-18） ══════════════════ */

/** 法人の頁で止まりうる欄。個人の欄（`CounterProfileFieldKind`）とは別物。 */
export type CounterContactFieldKind = 'contactName' | 'contactFurigana' | 'contactBirthDate';

/**
 * このナンバーを客に埋めてもらう必要があるか。
 * 🔴 <b>いつも false（任意）</b> —— 大王 2026-09-27 16:0x「车牌详细改回可选」で、同日 09:3x の「必須」（#374）を戻した。
 * 地名・分類番号・かなは埋めなくても次へ進める（「必須」の印も出さない）。埋めた物はそのまま送る。
 */
export function counterPlateRequired(_parts: CounterPlateParts | null | undefined): boolean {
  return false;
}

/** 必須なのに欠けている最初の枠の文言（地名 → 分類番号 → かな）。揃っているか必須でなければ null */
export function counterPlateBlock(parts: CounterPlateParts | null | undefined): TranslationKey | null {
  if (!parts || !counterPlateRequired(parts)) return null;
  const empty = (v: string | null | undefined) => (v ?? '').trim() === '';
  if (empty(parts.region)) return 'counterTablet.plate.regionRequired';
  if (empty(parts.plateClass)) return 'counterTablet.plate.classRequired';
  if (empty(parts.kana)) return 'counterTablet.plate.kanaRequired';
  return null;
}

export interface CounterContactGate {
  blocking: CounterContactFieldKind | null;
  canGo: boolean;
  messageKey: TranslationKey;
}

/** 生年月日として受け取れる形か（`YYYY-MM-DD`）。空は「聞いていない」＝可。 */
export function isAcceptableBirthDate(raw: string | null | undefined, today: Date = new Date()): boolean {
  const value = (raw ?? '').trim();
  if (value === '') return true;                       // 任意（裁定 Q6）
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map((x) => Number(x));
  const parsed = new Date(Date.UTC(y!, m! - 1, d!));
  // ⚠️ 2026-02-31 のような日付は Date が繰り上げるので、戻して同じか確かめる
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m! - 1 || parsed.getUTCDate() !== d) return false;
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  if (parsed.getTime() > todayUtc) return false;       // 未来日
  const oldest = Date.UTC(today.getFullYear() - 130, today.getMonth(), today.getDate());
  return parsed.getTime() >= oldest;                   // 打ち間違いの年
}

/**
 * ご担当者の頁（2 枚目のご確認）。
 *
 * <p>🔴 必須は<b>お名前だけ</b>。フリガナと生年月日は任意（裁定 Q6・2026-09-10:
 * 「担当者生年月日作为可选项」）—— 必須にすると、答えたくない人の前で画面が止まり、
 * 出口が無くなる。</p>
 *
 * <p>⚠️ 生年月日は<b>入っているときだけ</b>形を見る。空は「聞いていない」で、
 * 「不明」という字を入れさせない（後で「答えなかった」と区別できなくなる）。</p>
 */
export function counterContactGate(v: {
  contactName: string;
  furigana?: string;
  birthDate?: string;
  today?: Date;
}): CounterContactGate {
  const go = (blocking: CounterContactFieldKind | null, messageKey: TranslationKey): CounterContactGate =>
    ({ blocking, canGo: blocking === null, messageKey });
  if (v.contactName.trim() === '') return go('contactName', 'counterTablet.contact.name.required');
  if (!isAcceptableBirthDate(v.birthDate, v.today ?? new Date())) {
    return go('contactBirthDate', 'counterTablet.contact.birthDate.invalid');
  }
  return go(null, 'counterTablet.confirm.yes');
}

/* ══════════════════ 職業（第④種のときだけ聞く・需求書 B-3） ══════════════════ */

/**
 * 客に選ばせる職業の一覧（需求書 B-3・13 項目 ＋「その他」は自由記入 20 字）。
 *
 * <p>🔴 <b>自由入力にしない</b>。この値は法定台帳（古物営業法の「職業」欄）に載り、
 * 紙で警察・税務署へ出る。打ち間違いと表記ゆれがそのまま法定記録に残るうえ、
 * 後から集計も照合もできなくなる。</p>
 *
 * <p>🔴 <b>{@code ja} が保存される値</b>。画面の言語（中文・English）を切り替えても
 * 台帳に載るのは日本語のこの文字列 —— 業務出力は言語設定に影響されない
 * （{@code businessOutputIsolation.guard.test.ts} と同じ考え方）。
 * {@code labelKey} は<b>客に見せる字</b>だけに使う。</p>
 */
export interface CounterOccupation {
  /** 保存される日本語。台帳に載るのはこれ */
  ja: string;
  /** 客に見せる字（言語で変わる） */
  labelKey: TranslationKey;
}

export const COUNTER_OCCUPATIONS: readonly CounterOccupation[] = [
  { ja: '会社員', labelKey: 'counterTablet.occupation.opt.employee' },
  { ja: '公務員', labelKey: 'counterTablet.occupation.opt.publicServant' },
  { ja: '会社役員', labelKey: 'counterTablet.occupation.opt.executive' },
  { ja: '自営業', labelKey: 'counterTablet.occupation.opt.selfEmployed' },
  { ja: '建設業', labelKey: 'counterTablet.occupation.opt.construction' },
  { ja: '解体業', labelKey: 'counterTablet.occupation.opt.demolition' },
  { ja: '電気工事', labelKey: 'counterTablet.occupation.opt.electrical' },
  { ja: '設備', labelKey: 'counterTablet.occupation.opt.facilities' },
  { ja: '運送業', labelKey: 'counterTablet.occupation.opt.transport' },
  { ja: '農業', labelKey: 'counterTablet.occupation.opt.agriculture' },
  { ja: '学生', labelKey: 'counterTablet.occupation.opt.student' },
  { ja: '無職', labelKey: 'counterTablet.occupation.opt.unemployed' },
  { ja: 'その他', labelKey: 'counterTablet.occupation.opt.other' },
] as const;

/** 「その他」の自由記入の上限（需求書 B-3）。台帳の列は 40 字なので余裕はある */
export const COUNTER_OCCUPATION_OTHER_MAX = 20;

/** 「その他」の実体。一覧の最後の項目と同じ文字列を 2 か所に書かない */
export const COUNTER_OCCUPATION_OTHER =
  COUNTER_OCCUPATIONS[COUNTER_OCCUPATIONS.length - 1].ja;

/**
 * 一覧のどれかに当たるか。<b>当たらない＝「その他」で自由記入された値</b>。
 *
 * <p>戻ってきた値を画面に出し直すとき（客が「修正する」を押した便）に要る ——
 * 「建設業」なら一覧の札を選んだ状態に、「便利屋」なら その他 の記入欄に戻す。</p>
 */
export function isListedCounterOccupation(value: string | null | undefined): boolean {
  const v = (value ?? '').trim();
  return v !== '' && COUNTER_OCCUPATIONS.some((o) => o.ja === v);
}

/** 「その他」に打たれた字を台帳へ載せてよい形に整える（上限で切る・前後の空白を落とす） */
export function normalizeOtherOccupation(raw: string): string {
  return raw.trim().slice(0, COUNTER_OCCUPATION_OTHER_MAX);
}

/** 未記入を表す記号。DetailsFace の欠測と同じ字（記号を 2 種類作らない）。 */
export const COUNTER_EMPTY_MARK = '—';

/**
 * ご確認の 1 行が「いま何を見せるか」。
 *
 * <p>🔴 <b>JSX に書かない</b>（この画面には描画テストが無い）。
 * `CounterFaces` の `ProfileRow` は<b>並べるだけ</b>。</p>
 */
export function counterProfileRowFace(
  kind: CounterProfileFieldKind,
  value: string | null | undefined,
  /** 厳格な便（本人確認が要る）。電話・住所の空は「未入力（とばせる）」ではなく赤い必須 */
  strict = false,
): CounterProfileRowFace {
  const raw = (value ?? '').trim();
  const filled = raw !== '';
  const display = !filled
    ? COUNTER_EMPTY_MARK
    : kind === 'phone' ? (formatJapanesePhone(raw) || raw) : raw;
  const optional = OPTIONAL_FIELDS.includes(kind) || (SKIPPABLE_FIELDS.includes(kind) && !(strict && kind !== 'age'));
  return {
    filled,
    showRequired: !filled && !optional,
    display,
    // 空の任意欄は「いま押す所」ではない —— 青が 2 つ出ると、どちらが必須か判らなくなる
    emphasizeAction: !filled && !optional,
    missing: !filled && SKIPPABLE_FIELDS.includes(kind) && !(strict && kind !== 'age'),
  };
}

/* ══════════════════ 署名（裁定 15: 筆圧動的署名） ══════════════════ */

/** 一点。{@code t} は書き始めからのミリ秒、{@code p} は筆圧 0..1。 */
export interface SignaturePoint { x: number; y: number; t: number; p: number }
export type SignatureStroke = SignaturePoint[];

export interface SignatureSummary {
  pointCount: number;
  strokeCount: number;
  durationMs: number;
  /** その端末が<b>実際に</b>筆圧を報したか */
  hasPressure: boolean;
  inputKind: 'PEN' | 'TOUCH' | 'MOUSE' | 'UNKNOWN';
}

/**
 * 書かれたものを要約する。
 *
 * <h2>🔴 「筆圧あり」を名乗る条件を厳しくする</h2>
 *
 * <p>指で書くと Safari は {@code PointerEvent.pressure} に<b>一定値</b>を入れる
 * （多くの端末で 0 か 0.5）。値が在ることと<b>筆圧が採れたこと</b>は別 ——
 * 一定値を「筆圧あり」と記録すると、争いになった日に
 * 「筆圧を比較したが一致しなかった」ではなく「比較できる物が無かった」に化ける。
 * <b>ばらついて初めて筆圧あり</b>と名乗る。</p>
 *
 * <p>⚠️ Apple Pencil が無い日でも<b>断らない</b>（裁定: 筆が無ければ指で書く）。
 * 断ると署名そのものが取れない。記録して、後から judged できるようにする。</p>
 */
export function summarizeSignature(
  strokes: readonly SignatureStroke[],
  pointerType?: string | null
): SignatureSummary {
  const points = strokes.flat();
  const pointCount = points.length;
  const strokeCount = strokes.filter((s) => s.length > 0).length;
  const durationMs = pointCount === 0 ? 0 : Math.max(0, Math.round(points[points.length - 1]!.t));

  // 筆圧が「ばらついているか」。同じ値しか来ていなければ筆圧は採れていない
  const pressures = points.map((p) => p.p);
  const min = pressures.length ? Math.min(...pressures) : 0;
  const max = pressures.length ? Math.max(...pressures) : 0;
  const hasPressure = pressures.length > 1 && max - min > 0.02;

  const kind: SignatureSummary['inputKind'] =
    pointerType === 'pen' ? 'PEN'
      : pointerType === 'touch' ? 'TOUCH'
        : pointerType === 'mouse' ? 'MOUSE'
          : 'UNKNOWN';

  return { pointCount, strokeCount, durationMs, hasPressure, inputKind: kind };
}

/**
 * 送信してよい署名か。
 *
 * <p>⚠️ <b>点が 1 つ、線が 1 本</b>でも受け取る —— 「一」という姓も「レ」という
 * 略署名も実在する。弾くのは<b>触っただけ</b>（線が無い）の場合だけ。
 * 「きれいに書けているか」を機械が判定しない（客に書き直しを強いる権利は無い）。</p>
 */
export function isSignatureUsable(summary: SignatureSummary): boolean {
  return summary.pointCount > 0 && summary.strokeCount > 0;
}

/**
 * 🔴 署名がとても小さいか（草稿 v3.2 M2・大王 10-10）。小さいときは<b>灰色の一行で頼むだけ</b>で、送信は止めない
 * （{@link isSignatureUsable} は変えない —— 老人・手の震える客を拦めない）。
 * 全画の外接箱が 700×240 の論理座標で 60×30 未満なら小さい。何も書いていなければ false（案内は書いた後だけ）。
 */
export function isSignatureSmall(strokes: readonly SignatureStroke[]): boolean {
  const points = strokes.flat();
  if (points.length === 0) return false;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return Math.max(...xs) - Math.min(...xs) < 60 && Math.max(...ys) - Math.min(...ys) < 30;
}

/**
 * 筆跡を保存する形へ。座標は<b>丸めて</b>桁を落とす
 * （0.1px の精度に意味は無く、そのまま入れると本文が数倍になる）。
 */
export function serializeSignature(strokes: readonly SignatureStroke[]): string {
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return JSON.stringify(
    strokes
      .filter((s) => s.length > 0)
      .map((s) => s.map((p) => [r1(p.x), r1(p.y), Math.round(p.t), r3(p.p)]))
  );
}

/**
 * 「同意して送信」で iPad が送る署名の本文（大王 2026-09-26・Q-20260924-05 ②）。
 *
 * <p>🔴 <b>{@code consentVersion} を必ず載せる。</b>後端はこの版と押した時刻を控え、それが在る申告だけを
 * 取消・期限切れで残す（筆跡だけでは同意にならない）。載せ忘れると、客が押したのに「同意していない」扱いで
 * 申告が捨てられる —— 例外もテスト失敗も出ない形なので、組み立てをここ 1 か所に寄せて試験で釘を打つ。</p>
 */
export function buildSignaturePayload(input: {
  sessionId: string;
  displayJson: string | null | undefined;
  consentVersion: string;
  data: {
    pngBase64: string;
    strokes: readonly SignatureStroke[];
    summary: { pointCount: number; strokeCount: number; durationMs: number; hasPressure: boolean; inputKind: string };
    width: number;
    height: number;
  };
}) {
  const { sessionId, displayJson, consentVersion, data } = input;
  return {
    sessionId,
    imagePngBase64: data.pngBase64,
    strokeJson: serializeSignature(data.strokes),
    imageWidth: data.width,
    imageHeight: data.height,
    pointCount: data.summary.pointCount,
    strokeCount: data.summary.strokeCount,
    durationMs: data.summary.durationMs,
    hasPressure: data.summary.hasPressure,
    inputKind: data.summary.inputKind,
    displayJson: displayJson ?? null,
    consentVersion,
  };
}

/* ══════════════════ 一屏契約（⑦⑧⑨・大王の指摘 2026-09-17） ══════════════════ */

/**
 * 🔴 <b>どの頁も、縦横どちらでも、スクロールも裁ち切りもしない。</b>
 *
 * <p>大王 2026-09-17:「不管是横竖、不管哪页、所有数据都应该一屏全部显示」。
 * それまでは頁ごとに「測った日の画面」で決めた固定値（証件枠 3 つ・署名欄 3 つ・
 * 明細の行余白 2 つ）が散っており、画面が変わるたびにどれかが外れていた:</p>
 *
 * <ul>
 *   <li>Mac（1512×900）…… 証件枠も署名欄も<b>小さすぎ</b>、下に 200px 以上の空白</li>
 *   <li>iPad 横置き …… 証件枠が予算を超えて<b>下が切れる</b>、明細 7 行のうち 2 行しか見えない</li>
 * </ul>
 *
 * <p>直し方は頁ごとの px 調整ではなく<b>骨組みを 1 つにすること</b> ——
 * 見出し・副文・釦は動かさず（`shrink-0`）、<b>主役だけが残りを全部もらう</b>
 * （`FaceLayout` の `mainFill`）。主役は貰った実寸を下のいずれかの純関数へ渡し、
 * 中身の寸法を決める。新しい頁も同じ骨組みに載せれば自動で従う。</p>
 *
 * <h2>🔴 下限は破らない（裁定 5-4）</h2>
 *
 * <p>本文 20px・釦 56px は<b>詰める対象ではない</b>。入り切らないときに
 * 字を 18px へ落とすのは「黙って降格する設計」で、画面上は破綻していないのに
 * 客が読めなくなる。だから各関数は<b>足りない量（`shortfallPx`）を返す</b> ——
 * 隠さずに数で報告し、版面を変えるか字を変えるかは人が決める。</p>
 */

/** 明細表の行が最低限必要とする高さ（text-xl の行高 28 ＋ 罫 1）。 */
export const DETAILS_ROW_BASE_H = 29;

/**
 * 表頭の高さ（px）。text-xl の行高 28 ＋ 上下 8×2 ＋ 罫 border-b-2 の 2。
 *
 * <p>⚠️ <b>表頭は詰めない</b> —— 右 3 列が全部数字なので、どれが単価でどれが金額かを
 * 言っているのはこの 1 行だけ。ここを削ると節約は 8px、失う物は表の意味。</p>
 */
export const DETAILS_THEAD_H = 46;

/**
 * 訳名の下に添える日本語の原名 1 行の高さ（text-base の行高 20・10-18 大王 C 案）。
 * 訳名のある行だけ育つので、`fitDetailsTable` の `extraPx` に「行数 × これ」を渡す。
 */
export const DETAILS_SUBLINE_H = 20;

/** 行の上下余白の上限（段間の刻み 12）と下限（2 ＝ 罫と字がくっつく手前）。 */
export const DETAILS_PAD_MAX = 12;
export const DETAILS_PAD_MIN = 2;

export interface DetailsTableFit {
  /** 1 行の上下余白（px）。`DETAILS_PAD_MIN`〜`DETAILS_PAD_MAX` */
  padY: number;
  /** 表の高さの見込み（px） */
  tableHeight: number;
  /** スクロールせずに収まるか */
  fits: boolean;
  /** 収まらないとき、足りない px（収まるときは 0）。<b>隠さず数で返す</b> */
  shortfallPx: number;
}

/**
 * 明細表が「いま空いている高さ」に収まるよう、行の上下余白だけを決める。
 *
 * <h2>🔴 最悪の場合は<b>有界</b>（伝票 1 枚は 7 行まで）</h2>
 *
 * <p>`useSlipTabStore` の `MAX_ITEMS = 7`・後端 `PdfService.TOTAL_ROWS = 7`
 * （2026-09-17 に両方実測）。8 行目は存在しないので、無限スクロールも
 * 仮想リストも要らない —— <b>7 行を最悪の場合として版面を組み切ればよい</b>。</p>
 *
 * <h2>⚠️ 字の大きさは動かさない</h2>
 *
 * <p>本体は text-xl（20px）＝裁定 5-4 の下限そのもの。ここを下げれば何行でも入るが、
 * それは客が読めない表を出すこと。動かすのは<b>余白だけ</b>。</p>
 *
 * @param boxHeight 主役の箱の実高（px）
 * @param rowCount 明細の行数（1〜7）
 * @param headerHeight 表頭の実高（px）。測れていなければ見込みの 34
 * @param extraPx 行の字そのものが 1 行より高くなる分の合計（訳名の下の原名など）。余白では吸収しない
 */
export function fitDetailsTable(
  boxHeight: number | null | undefined,
  rowCount: number,
  headerHeight = DETAILS_THEAD_H,
  extraPx = 0
): DetailsTableFit {
  const rows = Math.max(0, Math.round(rowCount));
  const extra = Math.max(0, extraPx);
  const fallback: DetailsTableFit = {
    padY: DETAILS_PAD_MAX,
    tableHeight: headerHeight + extra + rows * (DETAILS_ROW_BASE_H + DETAILS_PAD_MAX * 2),
    fits: true,
    shortfallPx: 0,
  };
  if (boxHeight == null || !Number.isFinite(boxHeight) || boxHeight <= 0 || rows === 0) {
    return fallback;
  }

  const forRows = boxHeight - headerHeight;
  // 余白を 0 にしたときの必要高。これすら超えるなら、余白では解けない
  const bare = rows * DETAILS_ROW_BASE_H + extra;
  const slack = forRows - bare;
  const padY = Math.max(
    DETAILS_PAD_MIN,
    Math.min(DETAILS_PAD_MAX, Math.floor(slack / (rows * 2)))
  );
  const tableHeight = headerHeight + extra + rows * (DETAILS_ROW_BASE_H + padY * 2);
  const shortfallPx = Math.max(0, Math.ceil(tableHeight - boxHeight));
  return { padY, tableHeight, fits: shortfallPx === 0, shortfallPx };
}

/**
 * 訳名の下に添える日本語の原名（10-18 大王 C 案）を出すか込みで、明細の表を収める。
 * 原名込みで収まるなら添える。収まらないなら原名を省いて訳名だけにする
 * （10-18 大王 問答卡「放不下就省日语小字」—— 8 行を一屏で見せるほうが先）。
 */
export function fitDetailsTableWithSublines(
  boxHeight: number | null | undefined,
  rowCount: number,
  sublineCount: number,
  headerHeight = DETAILS_THEAD_H
): DetailsTableFit & { showSublines: boolean } {
  const withSub = fitDetailsTable(boxHeight, rowCount, headerHeight, sublineCount * DETAILS_SUBLINE_H);
  if (withSub.fits || sublineCount <= 0) return { ...withSub, showSublines: true };
  return { ...fitDetailsTable(boxHeight, rowCount, headerHeight, 0), showSublines: false };
}

/* 明細の表の行高・字・列幅は utils/counterDetailsLayout.ts（裁定 232〔仮番〕で v2 の fit を置き換えた） */

/**
 * 見えている窓の下に隠れている行の数（行の中心が窓の下端より下にある行）。
 * 「▼ 下にあと N 品目」の N。0 なら全部見えている。
 */
export function detailsRowsHiddenBelow(
  rows: readonly { top: number; height: number }[],
  scrollTop: number,
  clientHeight: number,
): number {
  const bottom = scrollTop + clientHeight;
  return rows.filter((r) => r.top + r.height / 2 > bottom).length;
}

/**
 * 署名欄の縦横比。<b>紙（三連票の「ごサイン」枠）に合わせてある</b>。
 *
 * <p>🔴 <b>この比は動かさない。</b>後端 `PdfService.SignatureCellRenderer` は
 * 受け取った画像の比を保ったまま枠へ嵌める（2026-09-17 に実装を確認）ので、
 * 比が枠と違うほど<b>印刷される署名が小さくなる</b> —— 縮み切ると
 * 筆跡鑑定に使えない大きさになり、署名を採った意味が消える。
 * 大きさだけを画面に合わせ、比はここ 1 つで持つ。</p>
 */
export const SIGNATURE_ASPECT = 700 / 240;

/**
 * 署名欄の幅の上限（px）。<b>物理の寸法で決める</b>（大王: 「比这个大一些、也不太大」）。
 *
 * <p>署名は<b>手首が動く</b>動作で、枠が広いほど書きやすいわけではない ——
 * 広すぎると腕ごと振ることになり、普段の筆跡と違う字になる。
 * 人が楽に署名できる横幅はおよそ 15〜20cm。CSS px は名目 96/inch なので
 * 通常の横向き iPad で枠を広く使い、950px を超える画面では伸び続けない。</p>
 */
// 2026-09-30: 商用実測「小さくなった」に従い表示枠を広げる。論理座標700×240は変えない。
// 2026-11-06: 900→950（大王問答卡・D 草稿 FTATEE7u38ksiW8HifoXca 方案 A＋950。1024×744 で 739→917）。
export const SIGNATURE_MAX_W = 950;

/** 署名欄の幅の下限（px）。約 15cm —— これを割ると姓を書き切れない人が出る。 */
export const SIGNATURE_MIN_W = 420;

export interface SignatureBoxFit {
  width: number;
  height: number;
  fits: boolean;
  shortfallPx: number;
}

/**
 * 署名欄の実寸を、空いている場所から決める（⑨）。
 *
 * <p>⚠️ 返すのは<b>表示の寸法</b>。採る解像度（`SIGN_W`×`SIGN_H`）は別で、
 * canvas の内部解像度は変えない —— 変えると端末ごとに筆跡の滑らかさが変わる。</p>
 *
 * <p>高さだけ不足する横画面では下限を保ち、短い縦画面では横幅に収める。
 * 表示枠を左右で切らず、内部の700×240座標と筆跡は維持する。</p>
 */
export function fitSignatureBox(
  box: { width: number; height: number } | null | undefined
): SignatureBoxFit | null {
  if (!box) return null;
  const { width, height } = box;
  if (![width, height].every((n) => Number.isFinite(n)) || width <= 0 || height <= 0) return null;

  const byWidth = Math.min(width, SIGNATURE_MAX_W);
  const byHeight = height * SIGNATURE_ASPECT;
  let w = Math.min(byWidth, byHeight);
  w = Math.min(byWidth, Math.max(w, SIGNATURE_MIN_W));
  const h = w / SIGNATURE_ASPECT;
  const shortfallPx = Math.max(0, Math.ceil(h - height));
  return { width: Math.round(w), height: Math.round(h), fits: shortfallPx === 0, shortfallPx };
}

/**
 * 版面の密度。<b>柱の高さが足りない画面では、家具（見出し・段間）を 1 段だけ詰める</b>。
 *
 * <p>🔴 詰めてよいのは<b>家具だけ</b>。本文 20px と釦 56px（裁定 5-4）は
 * どちらの密度でも一切動かさない —— 入り切らないときに字を小さくするのは
 * 「黙って降格する設計」で、画面は破綻していないのに客が読めなくなる。</p>
 *
 * <p>見出しは 48px → 30px へ落ちるが、これは<b>本文の下限 20px の 1.5 倍</b>で、
 * 50〜60cm 離れて読む字としてまだ十分に大きい（本文より大きいという役割も保つ）。</p>
 */
export type CounterDensity = 'roomy' | 'tight';

/**
 * 柱がこれ未満なら詰める（px）。
 *
 * <p>🔴 <b>実測で決めた</b>（2026-09-17・満載 7 行・6 寸法 × 4 頁）。最初 620 に置いたが、
 * <b>主用の 1024×768（柱 679px）が詰め側に入らず</b>、明細頁が 14px・確認頁が
 * 内部スクロールぶん溢れていた —— いちばん守らなければいけない寸法が境目の外に居た。
 * 700 にすると 1024×768 が詰め側に入り、4 頁とも溢れ 0 になる。
 * 1366×1024（柱 935）・1512×900（柱 811）・1920×1080（柱 991）・
 * 768×1024 縦置き（柱 863）はゆったり側のまま。</p>
 *
 * <p>⚠️ この数を上げ下げしたら<b>6 寸法 × 4 頁を測り直す</b>。
 * 「たぶん入る」で決めてよい数ではない（この repo で同じ場所を 3 回測り直している）。</p>
 */
export const COUNTER_TIGHT_BELOW_PX = 700;

export function counterDensity(columnHeight: number | null | undefined): CounterDensity {
  if (columnHeight == null || !Number.isFinite(columnHeight) || columnHeight <= 0) return 'roomy';
  return columnHeight < COUNTER_TIGHT_BELOW_PX ? 'tight' : 'roomy';
}

/** 修正／入力の釦の高さ。<b>56 を割らない</b>（裁定 5-4）。 */
export const PROFILE_EDIT_H_ROOMY = 64;
export const PROFILE_EDIT_H_MIN = 56;

export interface ProfileRowsFit {
  /** 1 行の上下余白（px） */
  padY: number;
  /** 修正／入力の釦の高さ（px）。56 未満にはならない */
  editH: number;
  fits: boolean;
  shortfallPx: number;
}

/**
 * ご確認の 3 行が「いま空いている高さ」に収まるよう、余白と釦の高さを決める（②⑤⑧）。
 *
 * <p>行の高さを決めているのは<b>釦</b>（値の 36px より高い）。だから詰める順は
 * ①余白 12→2 ②釦 64→56（下限）で、<b>そこで止める</b>。</p>
 *
 * <p>🔴 <b>行の高さを決めるのは「釦」と「値」の高いほう</b>（実測 2026-09-18）。
 * 以前は釦だけを見ていたが、住所は 2 行に折れて <b>値が 90px</b> になる ——
 * 釦 64 との差 26px を見落としていたので、第④種の 5 行では
 * 「入る」と答えたまま 1024×717 で <b>18px 溢れ、5 行目の釦の下が切れていた</b>。
 * 3 行のときは余りが 26px を吸えていたので、同じ嘘が表に出なかっただけ。</p>
 *
 * @param boxHeight 主役の箱の実高（px）
 * @param rowCount 行数（証件を読めた便は 3、第④種は 5）
 * @param bannerHeight 証明書の取り忘れの帯の高さ（px）。出ない便は 0
 * @param valueHeights 各行の<b>値そのもの</b>の実高（px）。測れていなければ空配列 ——
 *   <b>既定値を置かない</b>のは、渡し忘れを型で止めるため（黙って 26px 楽観するのを防ぐ）
 */
export function fitProfileRows(
  boxHeight: number | null | undefined,
  rowCount: number,
  bannerHeight: number,
  valueHeights: readonly number[]
): ProfileRowsFit {
  const rows = Math.max(1, Math.round(rowCount));
  if (boxHeight == null || !Number.isFinite(boxHeight) || boxHeight <= 0) {
    return { padY: DETAILS_PAD_MAX, editH: PROFILE_EDIT_H_ROOMY, fits: true, shortfallPx: 0 };
  }
  const avail = boxHeight - bannerHeight;
  /** 余白を除いた分。行の中身は「釦」と「値」の高いほうが決める（＋罫 1） */
  const body = (btn: number) => {
    let sum = 0;
    for (let i = 0; i < rows; i++) {
      const v = valueHeights[i];
      sum += Math.max(btn, Number.isFinite(v) && v > 0 ? Math.round(v) : 0) + 1;
    }
    return sum;
  };
  const need = (pad: number, btn: number) => body(btn) + rows * pad * 2;

  // ① 余白だけで足りるか
  if (need(DETAILS_PAD_MAX, PROFILE_EDIT_H_ROOMY) <= avail) {
    return { padY: DETAILS_PAD_MAX, editH: PROFILE_EDIT_H_ROOMY, fits: true, shortfallPx: 0 };
  }
  const padForRoomyBtn = Math.floor((avail - body(PROFILE_EDIT_H_ROOMY)) / (rows * 2));
  if (padForRoomyBtn >= DETAILS_PAD_MIN) {
    return { padY: padForRoomyBtn, editH: PROFILE_EDIT_H_ROOMY, fits: true, shortfallPx: 0 };
  }
  // ② 釦を下限（56）まで落とす。⚠️ ここより下は無い
  const padForMinBtn = Math.max(
    DETAILS_PAD_MIN,
    Math.min(DETAILS_PAD_MAX, Math.floor((avail - body(PROFILE_EDIT_H_MIN)) / (rows * 2)))
  );
  const height = need(padForMinBtn, PROFILE_EDIT_H_MIN);
  const shortfallPx = Math.max(0, Math.ceil(height - avail));
  return { padY: padForMinBtn, editH: PROFILE_EDIT_H_MIN, fits: shortfallPx === 0, shortfallPx };
}

/* ══════════════════ お車のナンバー（4 行目・裁定 71-1） ══════════════════ */

/**
 * ナンバーの四項。<b>尾号（`plateNo`）だけは客が触らない</b> —— PC から来る。
 *
 * <p>🔴 <b>なぜ客の画面に出すのか</b>（裁定 71-1・2026-09-18）:
 * 同じ尾号に複数人がぶら下がる問題を解くのは氏名住所ではなく<b>ナンバーの四項</b>（裁定 38-2）。
 * 本番実測で `plate_no` は 8,927 人が持つのに、地名・分類・かなは<b>1% 未満</b>しか埋まっていない。</p>
 *
 * <p>⚠️ これは「主档の既存 PII を客の端末へ送らない」（裁定 B-5 / 18-1）の
 * （⚠️ 住所の 70-4 は 2026-09-18 に廃止され、控えの住所も出すようになった。
 * いま B-5 が現に拦っているのは<b>お電話</b>）
 * <b>明示的な例外</b>。大王が代価（人違いのとき他人のナンバーが客の目に入る）を承知のうえで
 * 決めた。理由は「ナンバーは自宅住所ほど機微ではなく、<b>その車は現に外に停まっている</b>」。</p>
 */
export interface CounterPlateParts {
  region?: string | null;
  plateClass?: string | null;
  kana?: string | null;
  plateNo?: string | null;
}

/** 客が自分で埋められる枠。尾号は含まない（PC から来るので触らせない）。 */
export type CounterPlateSlot = 'region' | 'plateClass' | 'kana';
export const COUNTER_PLATE_SLOTS: readonly CounterPlateSlot[] = ['region', 'plateClass', 'kana'];

export interface CounterPlateSegment {
  /** `plateNo` は客が触れない枠 */
  slot: CounterPlateSlot | 'plateNo';
  /** 実際の値。空なら '' —— <b>ここに例示の値を入れない</b>（実在のナンバーに見える） */
  value: string;
  filled: boolean;
  /** 客が押して直せる枠か（尾号だけ false） */
  editable: boolean;
}

export interface CounterPlateRowFace {
  segments: CounterPlateSegment[];
  /** 客が埋められる 3 枠のうち、埋まっている数（0〜3） */
  filledCount: number;
  /** 3 枠とも埋まっているか */
  complete: boolean;
  /**
   * 必須なのに欠けている（赤札）。ナンバーは任意（大王 2026-09-27 16:0x で必須を戻した）なので
   * {@link counterPlateRequired} が false の間は常に false
   */
  showRequired: boolean;
  /**
   * 🔴 <b>入口の釦を青で塗らない</b>。
   *
   * <p>他の 3 行は「空欄なら青＝いま押す所、埋まれば青は進む釦へ移る」で、
   * <b>画面の青は常に 1 つ</b>という約束がある（`ProfileRow` の注記）。
   * ナンバーは必須ではないので、氏名・住所・電話が揃って進む釦が青くなった状態でも
   * 空のまま残り得る —— ここを青くすると<b>青が 2 つ同時に出る</b>。
   * だから常に false。型で固定する。</p>
   */
  emphasizeAction: false;
  /** 釦の文言。一項でも欠けていれば「入力する」 */
  actionKey: 'enter' | 'edit';
}

/**
 * 4 行目が「いま何を見せるか」。
 *
 * <p>🔴 <b>JSX に書かない</b>（この画面には描画テストが無い）。</p>
 */
export function counterPlateRowFace(parts: CounterPlateParts): CounterPlateRowFace {
  const val = (v: string | null | undefined) => (v ?? '').trim();
  const seg = (slot: CounterPlateSlot | 'plateNo', raw: string | null | undefined): CounterPlateSegment => {
    const value = val(raw);
    return { slot, value, filled: value !== '', editable: slot !== 'plateNo' };
  };
  const segments: CounterPlateSegment[] = [
    seg('region', parts.region),
    seg('plateClass', parts.plateClass),
    seg('kana', parts.kana),
    seg('plateNo', parts.plateNo),
  ];
  const filledCount = segments.filter((s) => s.editable && s.filled).length;
  return {
    segments,
    filledCount,
    complete: filledCount === COUNTER_PLATE_SLOTS.length,
    showRequired: counterPlateBlock(parts) != null,
    emphasizeAction: false,
    actionKey: filledCount === COUNTER_PLATE_SLOTS.length ? 'edit' : 'enter',
  };
}

/** ナンバーの 4 枠を 1 本の文字列にする（「私の車ではありません」を、どのナンバーに対して言ったかの印） */
export function counterPlateKey(parts: CounterPlateParts): string {
  return [parts.region, parts.plateClass, parts.kana, parts.plateNo].map((v) => (v ?? '').trim()).join('|');
}

/**
 * OCR のナンバー行の右に何を置くか（大王 2026-10-18 問答卡: 車号・ナンバーは係員だけ）。
 *
 * <ul>
 *   <li>`none` … 4 枠とも空。否定する物が無いので何も置かない</li>
 *   <li>`offer` … 「これは私の車ではありません」の釦</li>
 *   <li>`callStaff` … 押した後。「係員をお呼びください」とだけ出す（PC で直してもらう）</li>
 * </ul>
 *
 * <p>`deniedFor` は押した時の {@link counterPlateKey}。係員が PC で直してナンバーが替われば一致しなくなり、
 * 釦がまた出る —— 状態を消す effect を書かずに済む。</p>
 */
export function counterPlateDenyFace(
  parts: CounterPlateParts, deniedFor: string | null,
): 'none' | 'offer' | 'callStaff' {
  const key = counterPlateKey(parts);
  if (key.split('|').every((v) => v === '')) return 'none';
  return deniedFor === key ? 'callStaff' : 'offer';
}


/* ══════════════════ 路線の帯（G5） ══════════════════ */

/** 頁の帯の 1 段。名前は i18n `counterTablet.route.<key>` */
export type CounterRouteKey = 'scan' | 'confirm' | 'signature' | 'details';
export type CounterRouteState = 'done' | 'current' | 'upcoming';
const COUNTER_ROUTE: readonly CounterRouteKey[] = ['scan', 'confirm', 'signature', 'details'];

/**
 * 「2 / 4」の代わりに出す名前つきの帯（/evolve OCR 受付 v2 G5）。
 *
 * <p>段の数は {@link counterProgress} の total に従う。法人の簡易受付（total 2）は
 * 署名・明細の 2 段だけ —— 通らない頁の名前は出さない。済んだ段・いまの段・この先の段の 3 状態。</p>
 */
export function counterRouteSegments(progress: { current: number; total: number }):
  { key: CounterRouteKey; state: CounterRouteState }[] {
  const total = Math.max(1, Math.min(COUNTER_ROUTE.length, progress.total));
  return COUNTER_ROUTE.slice(COUNTER_ROUTE.length - total).map((key, i) => ({
    key,
    state: i + 1 < progress.current ? 'done' : i + 1 === progress.current ? 'current' : 'upcoming',
  }));
}

/**
 * 厳格な便で直す行の入力釦の色（精修 v1 ⑤・大王 11-03）。
 *
 * <p>電話だけが欠けた頁では、その釦が<b>唯一押せる次の一手</b>なので青の主釦。
 * 他の欄（住所・氏名の食い違い）は従来どおり赤く明滅する（10-18「要强提醒」）。
 * 行の赤枠と「必須」の札は色に関わらず残す（10-11）。</p>
 */
export function counterFixActionTone(kind: CounterProfileFieldKind, fixes: ReadonlySet<string>): 'primary' | 'alert' {
  return kind === 'phone' && fixes.size === 1 && fixes.has('phone') ? 'primary' : 'alert';
}

/**
 * 受け取る証明書の名前を札に分ける（精修 v1 ④）。文言は 1 本のまま（3 語とも「・」「、」「 / 」で区切ってある）。
 * 区切りが無い言葉が来たら 1 枚の札にする（字を落とさない）。
 */
export function counterScanKinds(accepted: string): string[] {
  const parts = accepted.split(/\s*[・、/]\s*/).map(s => s.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [accepted];
}
