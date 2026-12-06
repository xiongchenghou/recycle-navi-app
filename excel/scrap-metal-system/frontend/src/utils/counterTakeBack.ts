/**
 * 証件の取り忘れの合図（大王 2026-10-16 問答卡「对，按这个转开发上线」・草稿 v4）。
 *
 * <p>起こり: 証件を読ませた後、台（CZUR の透明トレー）に置いたまま帰る客が続いた。
 * それまでの合図は確認頁の黄帯（`counter-take-back`）だけで、実機では見落とされていた。</p>
 *
 * <ul>
 *   <li>署名頁が開いた瞬間に、半透明の覆いを 6 秒重ねる（触れればすぐ閉じる・閉じたらその場で署名）</li>
 *   <li>明細頁の上に「お忘れ物はありませんか」</li>
 *   <li>どちらも女声で 1 回だけ読む</li>
 * </ul>
 *
 * <p>🔴 <b>合図だけ</b>。どの操作も止めず、署名・証件・台帳の判断には一切触れない。
 * 覆いは canvas に描かない（裁定 #3 —— 描くと署名の画像に写り込む）。</p>
 */

/** 判定の材料。どれも受付頁が既に持っている値で、新しい通信はしない */
export interface CounterTakeBackInput {
  /** 受付の種類（`display.mode`）。販売は証件を読まない */
  mode: string | undefined;
  /** 法人の簡易受付（署名だけの頁）。証件を読まない */
  quick: boolean;
  /** 司機の直接署名（PC が旧い写しを採用して署名へ直行・Q-21 (d)） */
  driverDirectSign: boolean;
  /** この端末がこの受付で、台の上の証件を実際に撮った（読めたか・読めなかったかは問わない） */
  scannedHere: boolean;
  /** 後端がこの受付に結び付けている読み取りの預かり番号（再読込の後でも残る側） */
  readingIntakeId: number | null | undefined;
  /** PC が旧い写しを採用したときに出来た預かり番号（`storedFrontAdoption.newIntakeId`） */
  storedFrontIntakeId: number | null | undefined;
}

/**
 * 🔴 <b>「今回この台で証件を読んだ客」か</b> —— 取り忘れの合図はこの客にだけ出す。
 *
 * <p>出さない客（大王 2026-10-16）:</p>
 * <ul>
 *   <li><b>直接署名</b>（旧い写しの再利用・REUSED・司機の直接署名）—— 台に何も置いていない</li>
 *   <li><b>証件を読んでいない客</b>（「証明書をお持ちでない方」・手入力・法人の簡易受付・販売）</li>
 * </ul>
 *
 * <p>判断の順:</p>
 * <ol>
 *   <li>販売・法人の簡易受付・司機の直接署名 → 出さない（どれも読み取りの頁を通らない）</li>
 *   <li>この端末がこの受付で台の上を撮った → 出す。PC が後から旧い写しを採用していても、
 *       台の上には証件が在ったので取り忘れは起こり得る</li>
 *   <li>端末の記憶が無い（頁を読み込み直した）とき: 後端の読み取りが<b>旧い写しの採用で出来た物でなければ</b>出す。
 *       後端は「この受付でまだ何も読んでいない」ときしか旧い写しを採用させない
 *       （`CounterStoredFrontDocumentService` の `intake_id IS NULL`）ので、
 *       採用の番号と違う預かりは、この受付で読んだ物</li>
 * </ol>
 *
 * <p>⚠️ 迷ったら出さない側へ倒れる作り（材料が欠けたら false）。合図は営業を止めないので、
 * 1 回出し損ねるより、置いてもいない客に「お取りください」と言うほうが混乱する。</p>
 */
export function counterScannedIdThisVisit(input: CounterTakeBackInput): boolean {
  if (input.mode === 'SALE' || input.quick || input.driverDirectSign) return false;
  if (input.scannedHere) return true;
  const reading = input.readingIntakeId;
  if (typeof reading !== 'number' || !Number.isSafeInteger(reading)) return false;
  return reading !== input.storedFrontIntakeId;
}

/**
 * 受付の表示 JSON から、PC が採用した旧い写しの預かり番号を取り出す。
 * 形の判定は {@link captureCounterDocumentSource}（`counterIdDocument.ts`）と同じ。
 */
export function storedFrontIntakeIdOf(displayJson: string | null | undefined): number | null {
  try {
    const raw: unknown = JSON.parse(displayJson || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const proof = (raw as Record<string, unknown>).storedFrontAdoption as Record<string, unknown> | undefined;
    if (!proof || proof.reusedStoredDocument !== true) return null;
    return Number.isSafeInteger(proof.newIntakeId) ? (proof.newIntakeId as number) : null;
  } catch {
    return null;
  }
}

/**
 * 後端の読み取りから「台の上に何かが置かれた」預かり番号を取り出す（再読込の後の材料）。
 *
 * <p>🔴 <b>OCR の成否は見ない</b>（Codex 審 #869）。読めなかった（`FAILED`）・読めたが空（氏名も住所も無い `DONE`）でも、
 * 預かりが在る＝客は証件を台に置いた。取り忘れはそこで起こる。画面へ氏名を戻すかどうか
 * （`shouldAdoptServerReading`）とは別の問い。`NONE`（まだ置いていない）と番号の無い応答だけ null。</p>
 */
export function counterTrayIntakeId(reading: { status?: string | null; intakeId?: number | null } | null | undefined): number | null {
  if (!reading || reading.status === 'NONE') return null;
  const id = reading.intakeId;
  return typeof id === 'number' && Number.isSafeInteger(id) ? id : null;
}

/**
 * 合図の声をいま鳴らすか（1 受付に 1 回）。
 *
 * <p>🔴 <b>声の錠が外れるまで「鳴らした」にしない</b>（Codex 審 #869）。署名・明細の頁で iPad を読み込み直すと、
 * 客が触るまで録音も合成音声も端末に拒まれる。その間に「鳴らした」と記すと、触った後も二度と鳴らない。
 * 錠が外れた時点でまだ合図の場面に居れば、そこで 1 回鳴らす。</p>
 */
export function counterTakeBackCueDue(input: { sessionId: string | null | undefined; active: boolean; soundArmed: boolean; playedFor: string | null }): boolean {
  return input.sessionId != null && input.active && input.soundArmed && input.playedFor !== input.sessionId;
}

/** 覆いが自分で閉じるまで（草稿 v4: 6 秒） */
export const COUNTER_TAKE_BACK_MS = 6_000;

/**
 * 画面の文言（草稿 v4 のまま）。
 *
 * <p>🔴 <b>i18n の鍵にしない。</b>覆いは日本語の大見出しの下に英語と中文を<b>同時に</b>並べる意匠で、
 * 画面の言語切り替えに追随しない（草稿どおり）。声も日本語だけ（09-20 裁定・`counterArrivalVoice.ts`）。
 * 鍵にすると翻訳の対象に見え、いつか誰かが親切に訳して意匠と裁定が消える。</p>
 */
export const COUNTER_TAKE_BACK_SCREEN = {
  why: 'ご署名の前に',
  /** 大見出し。配列の区切りが改行 */
  /* 10-17: 声（「証明書をお取りください」）と同じ語へ。免許証以外の証明書の客もいる */
  title: ['証明書を', 'お取りください'],
  multilingual: ['Please take your ID card back.', '请取回您的证件。'],
  skip: '6 秒で閉じます（画面のどこに触れても閉じて、すぐご署名いただけます）',
  /** 精修 v2 ④: 輪の数字が「6 秒」を言うので、横の一言は触れれば閉じることだけ */
  touchToClose: '画面のどこに触れても閉じます',
  forgetTitle: 'お忘れ物はありませんか',
  forgetSub: '免許証・保険証は お手元にありますか ／ Do you have your ID? ／ 证件带好了吗？',
} as const;

/** 覆いが開いたときに読む一文。🔴 大見出しと一字一句同じ（録音も同じ文） */
export const COUNTER_TAKE_BACK_PHRASE = '証明書をお取りください。';

/**
 * 覆いの声の全文（大王 2026-10-17「下一步按什么键」）。大見出しの一文に、署名の頁でする事を続ける。
 * 🔴 「同意して送信」は署名の釦の文字（`counterTablet.sign.submit`）と一字一句同じ。
 */
export const COUNTER_TAKE_BACK_VOICE = `${COUNTER_TAKE_BACK_PHRASE}白い枠にお名前を書いて、「同意して送信」を押してください。`;

/** 明細頁で読む一文。🔴 見出しと一字一句同じ（録音も同じ文） */
export const COUNTER_FORGET_PHRASE = 'お忘れ物はありませんか。';

/**
 * 明細頁の声の全文（10-17）。「確定する」は明細の釦（`counterTablet.details.ok`）と同じ字。
 * 11-11: 見出しの一文を先頭へ（大王 問答卡「照草稿全改」）。客は約 3 秒で「確定する」を押し、末尾の一文はほぼ届いていなかった。
 */
export const COUNTER_FORGET_VOICE = `${COUNTER_FORGET_PHRASE}内容をご確認のうえ、「確定する」を押してください。`;
