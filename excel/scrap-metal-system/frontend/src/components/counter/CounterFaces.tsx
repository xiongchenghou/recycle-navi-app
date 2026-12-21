import type { CounterNoIdNeeded } from '../../utils/counterNoIdNeeded';
import { createPortal } from 'react-dom';
import { Fragment, useLayoutEffect, useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { CARD_GUIDE_RATIO } from '../../utils/counterIdDocumentCapture';
import {
  canPressShutter, scanFrameMessage, scanRetryKey, scanFrameSize, scanFx, scanShowsCameraErrorCard, scanShowsNoIdExit, scanTitleKey, showsVideo,
  type ScanCameraState, type ScanPhase, type StreamVerdict,
} from '../../utils/counterScanFace';
import { noIdNoticeView, type NoIdNoticeState } from '../../utils/counterNoIdNotice';
import { counterFaceBack, type CounterOpenLayer } from '../../utils/counterBack';
import { profileEditorLabels } from '../../utils/counterEditorLabels';
import { BirthDatePicker } from './BirthDatePicker';
import { useI18n } from '../../i18n/useI18n';
import { CounterInvoiceConfirmBlock } from './CounterInvoiceConfirmBlock';
import { counterInvoiceAnswerPending, type CounterInvoiceAnswer, type CounterInvoiceConfirm } from '../../utils/counterInvoiceConfirm';
import type { TranslationKey } from '../../i18n/types';
import { counterDetailsClosingLine } from '../../utils/counterDetailsClosing';
import type { CounterDetailsSummary, CounterDisplaySlip, CounterLineItem } from '../../utils/counterTablet';
import { counterItemName, counterSlipGroupStarts } from '../../utils/counterTablet';
import {
  DETAILS_HEAD_SUB_PX, counterDetailsBreakdown, counterDetailsHeadSub, counterDetailsHeadUnit, counterDetailsPageLayout, counterDetailsRowPad, counterSplitQuantity, fitCounterDetailsTable,
  AMOUNT_PAD_X, CELL_PAD_X, DETAILS_TABLE_END_H, DETAILS_TABLE_GROUP_H, DETAILS_TABLE_HEAD_H,
  counterDetailsTotalPx,
} from '../../utils/counterDetailsLayout';
import type { CounterDetailsPageLayout, CounterDetailsTableFit } from '../../utils/counterDetailsLayout';
import { formatJapanesePhone } from '../../utils/japanesePhone';
import {
  counterDensity,
  counterPlateDenyFace,
  counterPlateKey,
  counterPlateRowFace,
  counterProfileRowFace,
  counterContactGate,
  counterProfileGate,
  fitProfileRows,
  normalizeCounterPhone,
  detailsRowsHiddenBelow,
  fitSignatureBox,
  isSignatureUsable, isSignatureSmall,
  shouldFadeBottom,
  summarizeSignature,
  validateCounterPhone,
  counterPhoneHintAfterTap,
  counterPhoneAutoDone,
  PHONE_AUTO_DONE_MS,
  validateCounterAge,
  counterNameHint,
  counterFixActionTone,
  counterScanKinds,
  type CounterAddressNotice,
  type SignaturePoint,
  type SignatureStroke,
  type SignatureSummary,
} from '../../utils/counterFlow';
import { useMeasuredBox } from '../../hooks/useMeasuredBox';
import { useBlockedPressFlash } from '../../hooks/useBlockedPressFlash';
import {
  blockSystemTouchHandling, coalescedSamples, drawInkDot, drawInkSegment, drawInkStroke, drawInkTail,
  roundInk, signatureInkWidth, type InkSample,
} from '../../utils/inkStroke';
import type { CounterPlateParts, CounterProfileEditableKind, CounterProfileFieldKind } from '../../utils/counterFlow';
import type { CounterRegistrationKind } from '../../utils/counterFlow';
import { AddressPicker } from './AddressPicker';
import { BackspaceIcon } from './BackspaceIcon';
import { REPEAT_PRESS_DELAY_MS, REPEAT_PRESS_INTERVAL_MS } from '../../hooks/useRepeatPress';
import { counterPostalApi } from '../../api/postal';
import { NameHandwritingEditor } from './NameHandwritingEditor';
import { CounterNextAction, CounterTapLabel } from './CounterNextAction';
import { SIGN_TOOL_CLASS, ShowExampleChip, SignGuideLine, SignaturePadGuide, SignWays } from './SignaturePadGuide';
import { CounterStandVideo } from './CounterStandVideo';
import { phonePadKeyMinHeight } from '../../utils/counterPhonePadFit';
import { PROFILE_TITLE_ROW_PX, profileTitleFit, profileUsesNameTitle } from '../../utils/counterProfileTitle';
import { CounterSignMiniDemo } from './CounterSignMiniDemo';
import { penWasUsed } from '../../utils/counterPenGuide';
import { SIGN_BOX_DEMO_FADE_MS, SIGN_NUDGE_MS, signDemoTotalMs, signGuideEnter, signGuideReduce, signLinePhase } from '../../utils/counterSignMiniDemo';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import { useCardPlacementWatch } from '../../hooks/useCardPlacementWatch';
import { waitForFreshFrame } from '../../utils/counterLiveFrame';
import {
  standGuideEligible, standGuideStart, standGuideView, standReadPulse, type StandGuideRun,
} from '../../utils/counterStandGuide';
import { COUNTER_SIGN_CUE_SETTLE_MS, type CounterPrimaryReason } from '../../utils/counterNextAction';
import type { CounterResignField, CounterResignNotice } from '../../utils/counterResign';
import { CounterForgetStrip } from './CounterTakeBack';
import { useCounterPageVoice } from '../../hooks/useCounterPageVoice';
import { counterProfileCue, type CounterProfileCueInput } from '../../utils/counterPageCue';
import { hushCounterVoiceForSigning, resetCounterSignInk } from '../../utils/counterPageVoice';
import { trackCounterUx, useCounterUxPage } from '../../hooks/useCounterUx';
import { counterPhoneOpenControl, counterProfileUxPage } from '../../utils/counterUxPage';
import { CounterReviewAskCard } from './CounterReviewAsk';
import { CounterPriceNotifyCard, CounterPriceNotifyChip, CounterPriceNotifyPop, type CounterPriceNotifyView } from './CounterPriceNotify';
import { priceNotifyChipSeatFree } from '../../utils/counterPriceNotify';
import { blockedPressFlashArmed, phoneEmptyNoteShown } from '../../utils/counterFaceGates';
import { emitCounterTabletSignal } from '../../utils/counterTabletNotice';
import { useScreenRecordingPause } from '../../utils/counterScreenPause';
import ReservedSlot from '../ui/ReservedSlot';
import { COUNTER_DRINK_BAND_HEIGHT, CounterDrinkBand } from './CounterDrinkBand';
import { CounterDrinkBigBox } from './CounterDrinkBigBox';
import type { CounterDrinkNotice, CounterDrinkPay } from '../../utils/counterDrinkPerk';
import { type CounterOffSlipLine } from '../../utils/counterStampLine';
import { counterReceiveView } from '../../utils/counterReceiveView';
import { CounterReceiveFace } from './CounterReceiveFace';
import { counterReceipt, type CounterReceipt, type CounterReceiptSlot } from '../../utils/counterReceipt';
import { CounterPerkBand, CounterPerkOverlay, type CounterPerkView } from './CounterPerkTray';
import { counterDetailsWaiting, counterProfileOkReason } from '../../utils/counterDisabledReason';

/**
 * 客が触る画面の部品（V93 便 3）。
 *
 * <h2>🔴 判断はここに書かない</h2>
 *
 * <p>電話の検査・署名の要約・頁の順番は全部 `utils/counterFlow.ts` の純関数。
 * ここは<b>並べるだけ</b>（並行窓口の作法 ⑦）。この画面は客が直接触る唯一の面で、
 * 壊れても操作員には見えない —— 客は黙って帰る。</p>
 *
 * <h2>寸法の下限（裁定 5-4）</h2>
 *
 * <p>本文 ≥20pt・釦 ≥56px。iPad は支架に固定され客は 50〜60cm 離れて立つので、
 * 手持ち 30cm の算法より<b>大きい方</b>を取る。色は固定の明色 —— 端末の暗色設定に
 * 従わない（廃鉄場の昼間、暗色だと屋外光で読めない）。</p>
 */

/* ══════════════════ 版面（全ページ共通の骨組み） ══════════════════ */

// 2026-09-28: OCR全頁を一屏のカード版面へ統一。通常の操作帯は64px、
// 戻る/進むの順序と既存pickerは維持する。長い内容は主領域だけでスクロールする。

/**
 * 🔴 <b>客が見る 4 枚は、同じ骨組みの上に載る。</b>
 *
 * <p>大王 2026-09-15:「越改越丑，越改越走样」—— はみ出す所を都度詰めていた結果、
 * 頁ごとに見出しの位置も重心も違い、「係員を呼ぶ」が毎回ちがう場所に飛んでいた。
 * 直し方は<b>個別の余白ではなく、版面を 1 つ決めること</b>。</p>
 *
 * <pre>
 *        1 / 4   ▰▰▰▰▱▱▱▱▱▱▱▱
 *
 *        見出し（毎ページ同じ位置・同じ大きさ）
 *        副文（小・1 行まで）
 *
 *        ┌──────────────────────┐
 *        │ 主役（見る・置く・書く）      │
 *        └──────────────────────┘
 *        ┌──────────────────────┐
 *        │ 進む釦（いちばん大きい）      │
 *        │ 補助釦 ／ 戻る            │
 *        └──────────────────────┘
 *              係員を呼ぶ（小さく・中央）
 * </pre>
 *
 * <h2>🔴 2 段組にしない（大王 2026-09-15:「从竖屏改到横屏之后，你的uiux都变差了」）</h2>
 *
 * <p>横置きの高さ不足を「左に内容・右に釦」で解こうとしたが、この画面の内容は
 * <b>3 行しか無い</b>。釦のために 320px を右へ割いた結果、
 * 左は「東京都大田区平和島 4-5-6」が 2 行に折れるほど狭くなり、
 * 右は釦 1 つの下が丸ごと空いた —— <b>詰まった左と空っぽの右</b>で、
 * 縦置きの 1 本柱より明らかに悪くなった。</p>
 *
 * <p>だから<b>縦横とも 1 本の柱</b>に戻す。横置きで入り切らせるのは段組ではなく、
 * 行を「ラベルと値を同じ行に置く」形（領収書の書き方）にして縦を詰めること。</p>
 *
 * <p>⚠️ <b>文字は左揃え</b>。中央揃えは 20pt 超・横 1024px では行頭が毎行ずれて読みにくく、
 * 「散らかって見える」直接の原因だった（裁定 5-4 は大きさだけを決めていて、揃えは決めていない）。</p>
 *
 * <p>縦置き（768×1024）では 2 段が 1 段に畳まれ、順番は 主役 → 釦 のまま変わらない。</p>
 *
 * <h2>字阶（大王 2026-09-15:「字该大的该，比例协调，越大越好，清楚」）</h2>
 *
 * <p>iPad は台に固定され、客は <b>50〜60cm 離れて立つ</b>。手で持つ前提の寸法では小さい。
 * 各頁はこの階段に載せる —— <b>頁ごとに勝手な大きさを使わない</b>（揃っていないから散って見える）:</p>
 * <ul>
 *   <li>見出し <code>text-5xl</code>（48px）—— 毎ページ同じ位置・同じ大きさ</li>
 *   <li>副文 <code>text-2xl</code>（24px）</li>
 *   <li>主役の値（氏名・ご住所・金額）<code>text-4xl</code> 太字</li>
 *   <li>主役のラベル・注記 <code>text-xl</code>（20px＝裁定 5-4 の下限）</li>
 *   <li>進む釦 <code>text-3xl</code> / 88px、補助 <code>text-2xl</code> / 64px、戻る <code>text-xl</code></li>
 * </ul>
 */
export function FaceLayout({
  title,
  titleTestId,
  titleAside,
  titleInline,
  titleStyle,
  titleRowH,
  padY,
  subtitle,
  subtitleAside,
  main,
  mainFade = true,
  mainShrink = true,
  mainFill = false,
  compact = false,
  tightGap = false,
  aside,
}: {
  title: string;
  /** 見出しそのものが値のとき（法人の「〇〇様」）に検査から掴むための印 */
  titleTestId?: string;
  /** 見出しのすぐ右に置く物（明細の「▼ ここが今日の明細です」）。無い頁は 1px も変わらない */
  titleInline?: React.ReactNode;
  titleStyle?: React.CSSProperties;
  /** 見出し行の高さを固定する（右の物の有無で箱を動かさない・裁定 111） */
  titleRowH?: number;
  /** 柱の上下の余白（px）。無ければ既定の p-4 */
  padY?: number;
  /** 見出しの行の右に置く 1 つ（明細頁の「お忘れ物はありませんか」・2026-10-16）。無ければ見出しは今までどおり */
  titleAside?: React.ReactNode;
  subtitle?: React.ReactNode;
  /** 副文の行の右端に置く 1 つ（署名の「指で／ペンで」・改版 2）。高さは副文の行のまま */
  subtitleAside?: React.ReactNode;
  /** 客が見る物・置く物・書く物 */
  main: React.ReactNode;
  /** 見出し・副文を一段小さく（明細の頁だけ・大王 10-16 案 A「上下を縮めて明細に場所を」）。
      見出し 36→24px。明細の字（20px・裁定 5-4 の下限）は動かさない */
  compact?: boolean;
  /** 主役の上・釦の段の上と段間を 12→8px に詰める（署名頁だけ・枠を 917 に保つため。D 草稿 FTATEE7u38ksiW8HifoXca）。他の頁は既定のまま */
  tightGap?: boolean;
  /**
   * 主役が箱より高い頁で、下端 24px を白へ溶かして「続きがある」を見せる。
   *
   * <p>🔴 これは<b>この頁が合図を出す余地があるか</b>だけを言う。実際に溶かすかは
   * {@link shouldFadeBottom} が実寸（scrollTop/clientHeight/scrollHeight）で決める
   * ——「続きが無いのに続きがあると言う」「最終行が永久に半透明」を同時に潰すため。</p>
   *
   * <p>🔴 <b>既定は true</b>（2026-09-16）。明細にだけ渡していたとき、実際に主役が溢れるのは
   * 証明書・ご確認・ご署名の 3 枚で、<b>溢れない頁にだけ合図があり溢れる頁に無い</b>という
   * 逆の配り方になっていた。判断は純関数が実寸で持っているので、頁ごとに
   * 「この頁は溢れるか」を人が当てる必要は無い —— 明示的に切るのは主役が無い面だけ。</p>
   */
  mainFade?: boolean;
  /**
   * 主役が縮んでよいか（既定 true）。
   *
   * <p>🔴 <b>false にするのは、主役そのものが唯一の内容の頁だけ</b>（氏名・ご住所の修正頁）。
   * ソフトキーボードが出ると柱の持ち分は約 343px まで落ちるが、この頁の固定分は 356px
   * あるので、`min-h-0 flex-1` のままだと主役が <b>0px</b> になり
   * <b>客がいま打ち込んでいる入力欄が画面から消える</b>（2026-09-16）。
   * false のときは主役を content 以上に保ち、代わりに<b>柱そのもの</b>を縦へ流す ——
   * iOS が焦点の要素を自分で寄せるので、入力欄も釦も両方残る。
   * 通常時（柱 663px）は主役が伸びるだけで、今と 1px も変わらない。</p>
   */
  mainShrink?: boolean;
  /**
   * 主役に<b>箱の高さそのもの</b>を渡すか（既定 false ＝ 中身の高さで伸びる）。
   *
   * <p>🔴 証件の頁だけ true（⑦・2026-09-17）。証件枠は「いま空いている場所」から
   * 実寸を決めるので、<b>空いている場所を知る必要がある</b>。既定のままだと
   * 主役の器は中身の高さ（＝枠の高さ）にしかならず、枠が器を測ると
   * <b>自分の大きさを自分で決める</b>循環になり、大きさが固定値へ戻ってしまう。</p>
   *
   * <p>⚠️ 中身が箱より高くなれば、これまでどおり箱がスクロールする
   * （釦は `shrink-0` なので押せなくならない）。</p>
   */
  mainFill?: boolean;
  /** 客が押す物。上から順に「進む」「補助」「戻る」 */
  aside: React.ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  /**
   * 🔴 <b>柱そのものを測って、家具の密度を 1 段だけ落とす</b>（一屏契約・2026-09-17）。
   *
   * <p>詰めるのは<b>見出し・副文・段間だけ</b>。本文 20px と釦 56px（裁定 5-4）は
   * どちらの密度でも 1px も動かさない —— 入り切らないときに字を小さくするのは
   * 「黙って降格する設計」で、画面は破綻していないのに客が読めなくなる。</p>
   *
   * <p>⚠️ 判断は純関数（`counterDensity`）。ここは測って渡すだけ。</p>
   */
  const [columnRef, columnBox] = useMeasuredBox();
  const density = counterDensity(columnBox?.height);
  const tight = density === 'tight';

  /* 判断は純関数（並行窓口の作法 ⑦）。ここは測って渡すだけ */
  const syncFade = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    setOverflowing(
      shouldFadeBottom({
        scrollTop: el.scrollTop,
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
      })
    );
  }, []);

  useEffect(() => {
    if (!mainFade) { setOverflowing(false); return; }
    syncFade();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncFade);
    // 箱の高さ（キーボード・回転）と中身の高さ（明細が届いた）の<b>両方</b>を見る。
    // 片方だけだと「後から明細が届いた便」で合図が出ないまま残る
    if (boxRef.current) ro.observe(boxRef.current);
    if (innerRef.current) ro.observe(innerRef.current);
    return () => ro.disconnect();
  }, [mainFade, syncFade]);

  return (
    /* 横置きは幅が 1024px 有るので柱を 768px まで広げる —— 672 のままだと
       「東京都大田区平和島 4-5-6」が 2 行に折れ、行の高さが揃わなくなる。
       縦置き（768px）は 672 のまま（広げると 1 行が長すぎて読みにくい）。 */
    /* 🔴 <b>縮んでよいのは主役だけ</b>（2026-09-16）。
       横置き 1024×768 で客が使える高さは 663px（Safari のタブ＋safe-area なら
       <b>592px</b>・2026-09-16 に測り直し）しか無く、明細 7 行や署名欄は
       そのままでは入り切らない。柱の高さを画面に固定したうえで、
       見出し・副文・釦・「係員を呼ぶ」は <code>shrink-0</code> で<b>絶対に動かさず</b>、
       主役の箱だけが縮む・スクロールする。困った客ほど、折り目の下の釦は押せない。 */
    /* ⚠️ `mainShrink=false` の頁だけ、柱そのものが縦へ流れる（キーボード中の修正頁）。
       通常の頁では中身が柱より低いので、この指定が効くことは無い。 */
    <div
      ref={columnRef}
      data-testid="counter-face-layout"
      data-density={density}
      /* 🔴 密度を<b>CSS 変数で配る</b>。`aside` に置かれる釦は呼び出し側が組み立てた
         JSX なので props では届かない —— 変数なら継承で全部に届き、
         頁ごとに「詰めたか」を書き写す必要が無い。 */
      style={{
        '--counter-primary-h': '72px',
        ...(padY != null ? { paddingTop: padY, paddingBottom: padY } : {}),
      } as React.CSSProperties}
      className={`mx-auto flex h-full w-full max-w-5xl flex-col rounded-[20px] border border-slate-200 bg-white p-4 shadow-sm ${
        mainShrink ? '' : 'overflow-y-auto overscroll-contain'
      } `}
    >
      {(() => {
        const heading = (
          <h1
            className={`counter-face-in counter-stagger-1 shrink-0 font-bold leading-tight ${
              compact ? 'text-2xl' : tight ? 'text-3xl' : 'text-4xl'
            } text-slate-900`}
            data-testid={titleTestId}
            style={titleStyle}
          >
            {title}
          </h1>
        );
        if (titleInline != null || titleRowH != null) {
          return (
            <div className="flex min-w-0 shrink-0 items-center gap-3.5" style={{ height: titleRowH }}>
              {heading}
              <div className="counter-face-in counter-stagger-1 shrink-0">{titleInline}</div>
              {/* 縮むのは片方だけ: 見出し（2 行まで折れる名前）が縮む便で右も縮めると、縮まない釦が画面の右端からはみ出す
                  （英語の種別 3 釦が 22px 切れていた・2026-12-21 実測） */}
              {titleAside && <div className={`counter-face-in counter-stagger-1 ml-auto ${titleStyle?.flexShrink === 1 ? 'shrink-0' : 'min-w-0'}`}>{titleAside}</div>}
            </div>
          );
        }
        /* 右に置く物が無い頁は 1px も変えない */
        return titleAside
          ? <div className="flex shrink-0 items-center justify-between gap-4">{heading}<div className="counter-face-in counter-stagger-1 min-w-0">{titleAside}</div></div>
          : heading;
      })()}
      {subtitle && (
        /* 副文の行は「副文 ＋ 右端の 1 つ」。右が無ければ見た目は 1 行のまま変わらない */
        <div className={`counter-face-in counter-stagger-2 flex shrink-0 items-center justify-between gap-3 ${
          tight || compact ? 'mt-1' : 'mt-2'
        }`}>
          <p className={`min-w-0 text-xl text-neutral-500`}>
            {subtitle}
          </p>
          {subtitleAside}
        </div>
      )}
      {/* 🔴 `overscroll-contain`（2026-09-16）。これが無いと、明細を最後まで見た客の指が
          そのまま<b>文書ごと</b>持ち上げ、「係員を呼ぶ」が折り目の下へ落ちる。
          箱の端で連鎖を止める —— PC の 1024×768 窓では原理的に再現しない形。 */}
      <div
        ref={boxRef}
        onScroll={mainFade ? syncFade : undefined}
        className={`counter-face-in counter-stagger-3 ${tightGap ? 'mt-2' : 'mt-3'} flex-1 ${
          mainShrink ? 'min-h-0 overflow-y-auto overscroll-contain' : ''
        } ${mainFill ? 'flex' : ''} ${mainFade && overflowing ? 'counter-scroll-fade' : ''}`}
      >
        {/* ⚠️ `mainFill` のときだけ器を箱いっぱいに伸ばす（flex の子は既定で
            `align-self: stretch`）。`min-h-0` が無いと、中身より縮めなくなって
            箱の高さを超えた瞬間に版面が押し出される。 */}
        <div ref={innerRef} className={mainFill ? 'min-h-0 w-full' : undefined}>{main}</div>
      </div>
      {/* ⚠️ 中身が無ければ<b>器ごと描かない</b>（2026-09-16）。`aside={null}` の面（受け皿・
          オフライン）で空の器だけが残り、見出しと「係員を呼ぶ」の間が 4 枚のどれとも
          違う 24px になっていた。 */}
      {aside && (
        <div className={`counter-face-in counter-stagger-4 flex shrink-0 flex-col ${tightGap ? 'mt-2 gap-2' : 'mt-3 gap-3'}`}>{aside}</div>
      )}
    </div>
  );
}

/**
 * 進む釦（各頁 1 つだけ・いちばん大きい）。
 *
 * <p>🔴 詰める便では 88 → <b>64</b>（一屏契約・2026-09-17）。裁定 5-4 の下限は 56 なので
 * まだ 8px の余裕がある。<b>56 を割らない</b>のは純関数ではなくここの責任 ——
 * 下限を割るくらいなら頁が溢れたと数で報告する（`fitDetailsTable` 等）。</p>
 *
 * <p>⚠️ 密度は親（`FaceLayout`）が柱を測って決め、CSS 変数で配る ——
 * `aside` に渡される釦は `FaceLayout` の子なので、props を通さずに届く。</p>
 */
export function FacePrimary({
  onClick, disabled, testId, children, cuePaused = false, cueLabelKey, reason = null, cue = true, pulse = false, busyLabelKey = null, hintPlacement = 'above',
}: { hintPlacement?: 'above' | 'toolrow'; onClick: () => void; disabled?: boolean; testId: string; children: React.ReactNode; cuePaused?: boolean; cueLabelKey?: TranslationKey;
  /** 送っている最中（精修 v2 ②）。釦は青のまま、中で輪が回り「保存しています…」—— 灰にすると客は止まったと思って周りを叩く。
      押せないのは同じ（disabled）。釦の大きさは変えず中身だけ差し替える（111） */
  busyLabelKey?: TranslationKey | null;
  /** P03 開場動画の ③ から外周を脈打たせる（box-shadow だけ・寸法は動かさない） */
  pulse?: boolean;
  /** 押せないときの理由（釦の上の 1 行・席を持つ釦だけ）。押せるときは出ない */
  reason?: CounterPrimaryReason | null;
  /** false＝客に押させたくない釦（「はい、私ではありません」・とばすの確かめ）。手の合図を付けない */
  cue?: boolean }) {
  const { t } = useI18n();
  const busy = busyLabelKey != null;
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  /* 3-13: 灰の釦を押したら 120ms だけ深く・理由の行を 1 秒濃く（色だけ・寸法は 1px も変えない） */
  const pressed = useBlockedPressFlash(buttonRef, blockedPressFlashArmed(Boolean(disabled), Boolean(busy)));
  return (
    <CounterNextAction target={testId} disabled={disabled || busy} paused={cuePaused || busy} labelKey={cueLabelKey} reason={busy ? null : reason} cue={cue} hintPlacement={hintPlacement}
      reasonFlash={pressed.reasonFlash}>
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      data-busy={busy ? 'yes' : undefined}
      /* 🔴 無効時は透明度ではなく<b>地と字を別々に</b>指定する（2026-09-16）。
         `disabled:opacity-40` は 40% の白字 on 40% の blue-600 ＝ 実効 1.5:1 で、
         客がいちばん「なぜ押せないのか」を知りたい瞬間に<b>何の釦なのかすら読めなく</b>なっていた。
         #e5e5e5 の地に #737373 の字なら 4.7:1 ——「いまは押せない」と判るのに文字は残る。 */
      /* 高さは親が配る CSS 変数（`--counter-primary-h`）。72px（/evolve OCR 受付 v2 G6・主釦は全頁 72 に揃える）。
         ⚠️ Tailwind の任意値クラスは動的に組み立てても効かないので style で渡す */
      style={{ minHeight: 'var(--counter-primary-h, 72px)' }}
      /* 🔴 `h-full` —— 左右に並べた頁（`FaceActions`）では器が「縦積み 2 段ぶん」の
         高さを持つのに、<b>釦は min-height の 64 のままだった</b>（2026-09-20 実測:
         器 132px・釦 64px・下に 68px の空白）。本番へ出してから測って気づいた形。
         器が高さを持たない頁では `h-full` は auto に解決するので、他の頁は変わらない。 */
      className={`counter-press h-full w-full rounded-2xl bg-blue-600 px-3 py-2 text-2xl font-bold text-white shadow-sm ${busy ? '' : pressed.dark ? 'disabled:bg-neutral-300 disabled:text-neutral-600 disabled:shadow-none' : 'disabled:bg-neutral-200 disabled:text-neutral-500 disabled:shadow-none'} ${pulse ? 'counter-stand-video-pulse' : ''}`}
      data-pulse={pulse || undefined}
      data-blocked-press={pressed.dark ? 'on' : undefined}
      data-testid={testId}
    >
      {busy ? (
        <span className="inline-flex items-center justify-center gap-3" data-testid={`${testId}-busy`}>
          <span aria-hidden="true" className="counter-spin inline-block h-6 w-6 shrink-0 rounded-full border-[3px] border-white/40 border-t-white" />
          {t(busyLabelKey)}
        </span>
      ) : (
        /* 手（動効 2）は字の右端を基準に出す。絵だけで文字を持たない —— 釦の文字は children のまま */
        <CounterTapLabel>{children}</CounterTapLabel>
      )}
    </button>
    </CounterNextAction>
  );
}

/** 補助釦（枠だけ）。「証明書をお持ちでない方」「書き直す」など */
export function FaceSecondary({
  onClick, testId, children,
}: { onClick: () => void; testId: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="counter-press min-h-[56px] w-full rounded-2xl border-2 border-slate-300 bg-white px-3 py-2 text-2xl font-semibold text-slate-700"
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/** 戻る（文字だけ・いちばん弱い） */
/**
 * 進む釦と戻る釦を<b>左右に並べる</b>器（大王裁定 2026-09-20）。
 *
 * <h2>🔴 なぜ縦積みをやめたか</h2>
 *
 * <p>縦に積むと「戻る」は文字だけの弱い釦（56px）で、客の指には小さい。
 * 大王の指摘:「上下两个按钮本来就占两行，改成左右也不会改变明细原有的高度」——
 * そのとおりで、<b>この器は縦積み 2 段ぶんの高さをそのまま使う</b>
 * （進む {@code --counter-primary-h} ＋ 隙間 12 ＋ 戻る 56）。</p>
 *
 * <p>実測（1024×768・明細 8 行・2026-09-20）: 縦積みでも左右でも
 * <b>明細エリアは 397px・8 行とも見える</b>で同じ。進む釦だけが 64px → 132px（2 倍）。</p>
 *
 * <p>⚠️ 戻るは<b>左</b>（全世界の慣例）。幅は進む釦より狭くし、間に 20px 空ける ——
 * 同じ大きさで並べると、取り消すほうを指が先に掴む。</p>
 */
// 2026-09-28: 既存の左右配置は維持し、旧縦積み相当の空白を内容へ返す。
export function FaceActions({ primary, back, wideBack = false, splitBack = false }: { primary: React.ReactNode; back: React.ReactNode | null; wideBack?: boolean;
  /** 左に釦を 2 つ並べる便（確認頁の「私ではありません」「証明書を読み直す」）。枠は器ではなく釦ごとに付ける —— 精修 v2 ① */
  splitBack?: boolean }) {
  return (
    /* 🔴 左右の釦の間は 24px（大王 11-22「两个按钮离得太近了」。12px では 72px の釦 2 つが 1 つの塊に見えた） */
    <div
      className="flex items-stretch gap-6"
      data-testid="counter-actions"
      style={{ minHeight: 'var(--counter-primary-h, 72px)' }}
    >
      {/* 枠は<b>器の側</b>に。132px の白い面に小さな文字だけだと「押せる物」に見えない。
          🔴 2 つ並べる便は枠を器に付けない —— 1 つの枠に 2 つ入ると継ぎ目の無い灰の塊に見えた（精修 v2 ①・大王 11-03）。
          器の幅は今のまま（中の 2 つが 16px 空けて分け合う）なので、主釦の位置は 1px も動かない */}
      {/* 🔴 左の席は<b>主釦と同じ高さ・下揃え</b>（大王 11-21「左边两个按钮的高度和最右边的按钮是一样的高」）。
          主釦の上には合図・理由の 1 行が載るので、器いっぱいに伸ばすと左だけ 116〜120px になり、主釦（72px）より高く見えた */}
      {back && (
        <div className={`${wideBack ? 'w-[40%] max-w-[400px]' : 'w-[30%] max-w-[260px]'} shrink-0 self-end rounded-2xl ${splitBack ? '' : 'border-2 border-slate-300'}`}
          style={{ height: 'var(--counter-primary-h, 72px)' }}
          data-testid="counter-actions-back"
          data-split={splitBack || undefined}>
          {back}
        </div>
      )}
      <div className="min-w-0 flex-1">{primary}</div>
    </div>
  );
}

/**
 * 押せない補助の釦の見た目（D 視覚複核 #855・2026-10-15）。`disabled` だけでは見た目が変わらず、
 * 客は押せると思って押し、何も起きない。大王 Q1 は「灰色にして理由を言う」—— 黙って無反応ではない。
 */
/* 精修 v2 ⑧（大王 11-03）: 副釦・道具の「いまは押せない」は全頁同じ —— 白地のまま、字を灰に・枠を淡く（地を灰にしない。
   地まで灰にすると「壊れた」と「まだ順番でない」が見分けられない）。主釦の灰（neutral-200 の地）とは別物 */
const DISABLED_LOOK = 'disabled:border-neutral-200 disabled:bg-white disabled:text-neutral-400 disabled:shadow-none';

export function FaceBack({ onClick, testId, children, disabled, arrow = true, framed = false }: {
  onClick: () => void; testId: string; children: React.ReactNode; disabled?: boolean;
  /** 釦そのものに枠を付ける（器が枠を持たない `FaceActions splitBack` の便だけ）。精修 v2 ① */
  framed?: boolean;
  /** 頭の「←」。戻るではない釦（私ではありません・証明書を読み直す）は false —— 矢印で 2 行に折れる */
  arrow?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      /* ⚠️ 高さは<b>器に従う</b>（`h-full`）。左右に並べたときは進む釦と同じ高さになり、
         縦に積んだ頁（署名）では min-h の 56 がそのまま効く。
         🔴 <b>枠はここに付けない</b> —— 署名の頁は「書き直す」にだけ枠を付けて
         「戻る」と見分けさせている（2026-09-16 の裁定）。ここで枠を付けると
         2 つが同じ見た目になり、その見分けが消える。左右に並べる頁の枠は
         {@link FaceActions} が器の側に持つ。 */
      /* 精修 v1 ②（大王 11-03）: 灰の地に灰の字の大きな箱は「押せない」に見えた —— 白地・濃い字・頭に「←」。
         枠・位置・幅・高さは今のまま（器が持つ） */
      /* 🔴 2 つ並べる便（framed）は 1 行に収める（大王 11-21: 2 行に折れて釦が撑高した）。字の大きさは G6 の段のまま（20px）・左右の余白だけ詰めて折らない */
      className={`counter-press h-full min-h-[56px] w-full rounded-2xl bg-white py-2 font-semibold text-slate-800 ${framed ? 'whitespace-nowrap border-2 border-slate-300 px-1' : 'px-3'} text-xl ${DISABLED_LOOK}`}
      data-testid={testId}
    >
      {arrow && <span aria-hidden="true">← </span>}{children}
    </button>
  );
}

/* ══════════════════ ① 証件を読む（個人のとき、客が最初に見る画面） ══════════════════ */

export function ScanFace({
  phase,
  camera,
  videoRef,
  testMode,
  onRead,
  onTestScan,
  onTestScanReturning,
  onTestScanFail,
  onRetryCamera,
  streamVerdict = 'OK',
  onNoId,
  noIdNotice,
  readOk = false,
  familiarQuiet = false,
  retryCount = 0,
  cameraRetried: cameraRetriedProp,
  onCameraRetried,
}: {
  /** この受付で読めなかった回数（第③便: 3 回目から「係員がご案内します」） */
  retryCount?: number;
  /** カメラの案内を押して試し直した（頁が持つ・声の p07_again と同じ印）。渡されなければこの面の中で持つ */
  cameraRetried?: boolean;
  onCameraRetried?: () => void;
  /** 熟客（`isFamiliarQuiet`・大王 10-28 v10）: 開場動画・台の図を出さない。「読み取る」の手は残す */
  familiarQuiet?: boolean;
  /** 段（`IDLE` 置くのを待つ / `READING` / `RETRY` 段5-a / `WAITING_STAFF` 段5-b） */
  phase: ScanPhase;
  /**
   * 読めた。確認頁へ移るまでの約 1.2 秒だけ真（白い閃光・緑の四隅・✓・「読み取りました」）。
   * 間を取るのは親（`SCAN_READ_OK_HOLD_MS`）—— この頁は見せるだけ。大王 10-17 草稿 v2
   */
  readOk?: boolean;
  /** カメラの状態。`READY` 以外では撮る釦を塞ぐ（出口の釦は塞がない） */
  camera: ScanCameraState;
  /**
   * 🔴 カメラを<b>手勢から</b>開き直す（iOS の制約・2026-09-17 実機で踏んだ）。
   *
   * <p>iOS Safari は画面が出た瞬間の {@code getUserMedia} を断る。許可を聞く窓すら出ない。
   * だから<b>枠そのものを触れるようにしてある</b> —— 係員が枠に触れば、その手勢で開き直し、
   * そこで初めて iOS が許可を聞く。一度許可が下りればこの出所に残るので、
   * 据え置きの受付 iPad では実質<b>初回だけ</b>の操作。</p>
   *
   * <p>⚠️ 客に向けて「触ってください」とは<b>書かない</b>。客の画面に出てよいのは
   * 「係員がご案内します」だけ（裁定 23）。触れる場所があることは手順書が持つ。</p>
   */
  onRetryCamera?: () => void;
  /**
   * 流そのものの見立て（{@code useCounterScanner} が {@code loadedmetadata} で測る）。
   * {@code PORTRAIT} はカメラが使えない便と同じ出口へ倒れる（`counterScanFace.ts`）。
   */
  streamVerdict?: StreamVerdict;
  /** スキャナの映像を流す先。`camera === 'READY'` のときだけ枠の中に出る */
  /**
   * 🔴 <b>callback ref も受ける</b>（2026-09-17）。`useCounterScanner` は要素が現れた瞬間に
   * 流を当てるため callback ref を渡す —— ただの RefObject だと、流を当てる時点でまだ
   * 要素が無く（この `<video>` は `camera === 'READY'` のときだけ描かれる）、
   * 代入が素通りして<b>枠が永久に空のまま</b>になる。
   */
  videoRef?: React.Ref<HTMLVideoElement>;
  testMode: boolean;
  onRead: () => void;
  /**
   * 「テスト用：模擬スキャン」（大王 2026-10-16）。出す・押せるは親が {@code testScanButton} で決めて渡す ——
   * 営業の受付では親が渡さない＝釦そのものが無い。実際のスキャナを使わず合成の証件を読ませる。
   */
  onTestScan?: { onClick: () => void; disabled: boolean };
  /** 「テスト：前に来た客」（大王 2026-11-02）。出す・押せるは模擬スキャンと同じく親が決めて渡す */
  onTestScanReturning?: { onClick: () => void; disabled: boolean };
  /**
   * 「テスト用：読めなかった」（総司令 2026-10-17 実測）。模擬スキャンと同じく親が渡したときだけ出る。
   * 押すと置き直しの頁へ —— テスト用の平板でも「証明書がない」から PC の札までを試せる。
   */
  onTestScanFail?: { onClick: () => void; disabled: boolean };
  /**
   * OCR 平板 v3.2 T3b ③（大王 10-10 草稿）: 読めない／時間切れの頁で客が押す「証明書がない」。
   * 🔴 <b>PC へ知らせるだけ</b> —— 道（客が書く・代わりに打つ・PC で読む・読み直す）は今までどおり操作員が PC で選ぶ。
   * 09-18 の「客の側に出口を置かない（控制权在操作员）」は崩さない：客は「伝える」までで、何も決めない。
   */
  onNoId?: () => void;
  /**
   * 「証明書がない」の状態（`utils/counterNoIdNotice.ts`）。呼んでいる＝釦を押せなくして「呼んでいます…」／
   * 伝えた＝「お伝えしました」／届かなかった＝「直接お声がけください」（🔴 本番 10-17 まで黙っていた）。無い＝まだ押していない
   */
  noIdNotice?: NoIdNoticeState | null;
}) {
  const { t } = useI18n();
  /* ③ 出すのは読めなかった／時間切れの頁だけ（最初の「置いてください」では出さない —— まず読ませる）。押せない灰色にはしない */
  const showNoId = Boolean(onNoId) && scanShowsNoIdExit(phase, camera);
  const noIdView = noIdNoticeView(noIdNotice);
  const noIdFloats = showNoId && camera === 'UNAVAILABLE' && phase !== 'RETRY' && phase !== 'WAITING_STAFF';
  const noIdButton = showNoId ? (
    <button type="button" onClick={onNoId} disabled={noIdView.disabled} data-testid="counter-scan-no-id"
      className={`counter-press ${noIdFloats ? 'min-h-[56px]' : 'min-h-[64px]'} whitespace-nowrap rounded-2xl border-2 border-amber-300 bg-amber-50 px-7 py-2 text-2xl font-bold text-amber-800 disabled:opacity-60`}>
      {t('counterTablet.scan.noId')}
    </button>
  ) : null;
  // 🔴 判断は純関数に置く（`counterScanFace.ts`）。この画面には描画テストが無いので、
  //    条件を JSX に埋めると誰も守れない
  const message = scanFrameMessage({ camera, phase, testMode, streamVerdict, readOk, retryCount });
  /** カメラの案内を押して試し直したのに、また使えない（第③便）。同じ場所で「このままお待ちください」へ差し替える */
  const [ownRetried, setOwnRetried] = useState(false);
  const cameraRetried = cameraRetriedProp ?? ownRetried;
  const setCameraRetried = (v: boolean) => { if (!v) return; if (onCameraRetried) onCameraRetried(); else setOwnRetried(true); };
  /** 枠に重ねる演出（読み取り中の光・読めた ✓）。判断は純関数（`scanFx`）—— 枠の 1 行と同じ順で決まる */
  const fx = scanFx(message);
  const cameraErrorCard = scanShowsCameraErrorCard(message);
  const live = showsVideo(camera);
  const canShoot = canPressShutter(camera, phase, streamVerdict);
  /**
   * 🔴 <b>下敷きは背景に合わせて明暗を変える</b>（大王の指摘 2026-09-18:「背景太白了」）。
   *
   * <p>経緯: 2026-09-17 に「読み取り中…这几个字太白」と言われ、字を `text-neutral-900` にして
   * <b>常に `bg-white/95` を敷いた</b>。字は読めるようになったが、<b>95% の白は映像を潰す</b> ——
   * 客が証件を置いているのに、読み取り中はそのカードが見えない。一方の不具合を直して
   * もう一方を作った形。</p>
   *
   * <p>直し方: 同じ下敷きで両方を賄おうとしない。<b>映像が在るときは黒の半透明＋白字</b>
   * （実算: `bg-black/60` の上で白字は約 7.5:1、カードは 40% 残って見える）、
   * <b>映像が無いとき</b>（カメラ不許可・試験中）は<b>白の下敷き＋濃い字</b>のまま
   * ——そこには隠すべき映像がそもそも無い。</p>
   *
   * <p>⚠️ 17:1 は<b>過剰</b>だった。本文の下限は 4.5:1、7:1 で十分読める。
   * 余ったコントラストを「証件が見えること」に回す。</p>
   */
  const toneClass =
    message?.tone === 'ok' ? 'text-3xl font-bold text-white'
      : message?.tone === 'warn' ? (live ? 'text-2xl font-bold text-amber-200' : 'text-2xl font-bold text-amber-700')
      : message?.tone === 'test' ? (live ? 'text-xl font-bold text-amber-200' : 'text-xl font-bold text-amber-700')
      : live ? 'text-3xl font-bold text-white' : 'text-3xl font-bold text-neutral-900';
  /** 下敷きそのもの。映像の上では暗く、映像が無ければ明るく。 */
  const plateClass = message?.tone === 'ok' ? 'counter-scan-ok-plate' : live ? 'bg-black/60' : 'bg-white/95';
  /** 機械が動いている最中か（合図＝光の帯と回る輪を出す面か）。判断は純関数の tone に乗せる */
  const busy = message?.tone === 'busy';

  /**
   * 🔴 <b>証件枠の実寸は「いま空いている場所」から決める</b>（⑦・大王の指摘 2026-09-17:
   * 「屏幕大、像素大的和小的、你得合理动态显示扫描区域大小」）。
   *
   * <p>固定値だった頃は、Mac（1512×900）で枠の下に 200px 以上の空白が残り
   * （「不协调的小」）、iPad 横置きでは枠 300px が主役の予算 208px を超えて
   * 下が切れていた（「扫描区和下面按钮处重合了、显示不全」）。
   * どちらも<b>測った日の画面にしか合っていない数</b>が原因。</p>
   *
   * <p>⚠️ 窓の <code>resize</code> だけを聴かない —— 予覧面板は寸法を変えても
   * resize を発火しないし（記憶: `browser-pane-resize-does-not-fire-events`）、
   * ソフトキーボードや回転でも箱だけが変わる。<b>箱そのものを ResizeObserver で見る</b>。</p>
   *
   * <p>⚠️ 条件描画の器には <code>callback ref</code> を使う（同じ記憶）。
   * `useRef` + `useEffect` だと、器がまだ無い回で観測が素通りして永久に測れない。</p>
   */
  const [hostRef, frameBox] = useMeasuredBox();
  const frame = scanFrameSize(frameBox);

  /*
   * 開場動画（D 開場動画 v2・大王 2026-10-26）: 頁に入ったとき・読めなかったときに 1.5 倍で 1 遍流し、見終えたら取景へ戻す（大王 10-28）。
   * 判断は純関数（`counterStandGuide.ts`）。押した瞬間にこちらで外す（段が READING へ移るのを待たない）。
   */
  const reducedMotion = usePrefersReducedMotion();
  const prevPhaseRef = useRef<ScanPhase | null>(null);
  const [guideRun, setGuideRun] = useState<{ run: StandGuideRun; seq: number } | null>(null);
  const [readPulse, setReadPulse] = useState(false);
  // 動画を最後まで見て取景へ戻った（10-28）—— 押せる間は「読み取る」を脈打たせ続ける
  const [guideFinished, setGuideFinished] = useState(false);
  useEffect(() => {
    const start = standGuideStart(prevPhaseRef.current, phase);
    prevPhaseRef.current = phase;
    if (start) { setGuideRun(prev => ({ run: start, seq: (prev?.seq ?? 0) + 1 })); setGuideFinished(false); }
    else if (phase !== 'IDLE' && phase !== 'RETRY') setGuideRun(null);
  }, [phase]);
  const guideEligible = standGuideEligible({ camera, streamVerdict, readOk, phase });
  const guideView = standGuideView({ running: guideRun !== null, eligible: guideEligible, reducedMotion, familiarQuiet });
  const readPulseOn = standReadPulse({ guideOn: guideView !== 'OFF', videoPulse: readPulse, finished: guideFinished, eligible: guideEligible });
  /* 🔴 動画から「読み取る」へ来た便は、取景に新しい 1 コマが届いてから撮る（本番 10-27・首扫失败）。
     隠れていた間に止まった映像から撮ると、台に何も無い古いコマが上がって「読み取れませんでした」になっていた。
     判断と待ちは `utils/counterLiveFrame.ts`（上限つき・読み取りは止めない）。動画が無い時はその場で撮る */
  const readWaiting = useRef(false);
  // 待つ間に頁が外れた（受付の切替・客が書く・強制終了）便は撮らない。受付の照合は呼び先（handleRead）でも行う
  const readEpoch = useRef(0);
  useEffect(() => () => { readEpoch.current += 1; readWaiting.current = false; }, []);
  const pressRead = () => {
    if (readWaiting.current) return;
    const fromGuide = guideView !== 'OFF';
    setGuideRun(null);
    setGuideFinished(false);
    if (!fromGuide) { onRead(); return; }
    readWaiting.current = true;
    const epoch = readEpoch.current;
    void waitForFreshFrame(liveVideo).then(() => {
      if (epoch !== readEpoch.current) return;
      readWaiting.current = false;
      onRead();
    });
  };
  /*
   * 出口 ③（10-26 ⑤）: 動画の間も隠れた取景を裏で読み、台に証明書が置かれたら「✓ 証明書を検知しました」→ 淡く消して取景へ。
   * 見立ては `utils/counterCardDetect.ts`、読むのは `useCardPlacementWatch`。自動では撮らない（「読み取る」は客が押す）。
   * 検知はその回（seq）にだけ効く。比べる「空の台」は頁に入って最初に読めた 1 枚をこの頁の間ずっと使う（大王 10-28）——
   * 読めなかった回は証明書が台に載ったままのことが多く、その回の 1 枚目を基準にすると「載っている」が空の台に化けて二度と検知しない。
   */
  const emptyStandRef = useRef<Uint8Array | null>(null);
  const [liveVideo, setLiveVideo] = useState<HTMLVideoElement | null>(null);
  const scanVideoRef = useCallback((el: HTMLVideoElement | null) => {
    setLiveVideo(el);
    if (typeof videoRef === 'function') videoRef(el);
    else if (videoRef) (videoRef as React.MutableRefObject<HTMLVideoElement | null>).current = el;
  }, [videoRef]);
  const [detectedSeq, setDetectedSeq] = useState<number | null>(null);
  const cardDetected = guideRun !== null && detectedSeq === guideRun.seq;
  useCardPlacementWatch(liveVideo, guideView !== 'OFF' && !cardDetected, () => setDetectedSeq(guideRun?.seq ?? null), emptyStandRef);

  return (
    <FaceLayout
      /* 読み取り中は「そのままお待ちください」、読めたら「読み取りました」（草稿 v2） */
      title={t(scanTitleKey(fx))}
      /* 「証明書がない」は見出しの行の右端（大王 10-18 草稿 https://claude.ai/artifact/XQuSeR4kFDqremJktk5Lpc ）。
         下の列で「読み取る」の真横に置くと指が流れて押される —— 上下に離す。出る条件と押した後は不変 */
      titleAside={showNoId ? (noIdFloats ? (
        /* 🔴 映像が止まって係員の札（UNAVAILABLE）へ落ちた便だけは、釦を<b>浮かせる</b>（Codex 指摘・裁定 111）。
           枠は客が証件を合わせている最中で、見出しの行が 64px の釦ぶん伸びると枠ごと動く。
           幅 0・高さ 0 の席に absolute で右端へ置き、行の高さに一切効かせない（56px・見出し行の中央から上下へはみ出し、副文には掛からない）。
           置き直し／係員待ちの頁は元から頁ごと組み変わるので従来どおり行に載せる */
        <div className="relative h-0 w-0 self-center" data-testid="counter-scan-no-id-float">
          <div className="absolute right-0 top-1/2 -translate-y-1/2">{noIdButton}</div>
        </div>
      ) : noIdButton) : undefined}
      // 受け取る 4 種を名指しで書く（裁定 1-2）。「証明書」とだけ言われて
      // 保険証を出す客が居る —— 顔写真が無い物は受け取れない
      /* 精修 v1 ④: 「・」で繋いだ 1 行の灰字では何種あるか見えない —— 4 枚の札に分ける。札は副文の行の高さに収める */
      subtitle={
        <span className="flex flex-wrap items-center gap-2" data-testid="counter-scan-kinds">
          {counterScanKinds(t('counterTablet.scan.accepted')).map(kind => (
            <span key={kind} className="rounded-full border-2 border-slate-300 bg-white px-3 text-xl font-semibold leading-8 text-slate-700">{kind}</span>
          ))}
        </span>
      }
      /* 🔴 試験中の名乗りは<b>証件枠の中</b>（2026-09-16 再訂正）。
         一度は副文の行の右端に置いたが、ja の名乗りは text-lg 太字で約 311px を占め、
         副文『運転免許証・マイナンバーカード・在留カード・パスポート』（27 全角＝648px）に
         残るのが 445px ＝ <b>副文が 2 行に折れる</b>（en も同じ）。`ID_DOCUMENT_IS_FAKE = true` の
         いまは<b>それが既定の見え方</b>で、① 固定分が 384→416 になり主役の予算が 208→176、
         ② 1 枚目だけ主役の開始位置が 32px 下がって 4 枚の版面が揃わない、
         ③ CJK は任意位置で折れるので裁定 1-2 の 4 種が品名の途中で割れる、の 3 つを同時に作っていた。
         枠は寸法固定なので、中に 1 行置いても<b>高さの代償が 0</b>。しかも主役の最上部なので
         折り目と無関係に必ず見える（元の「枠の下」は折り目の下に沈んでいた）。 */
      /* 🔴 主役に<b>箱の高さそのもの</b>を渡す（⑦）。枠はこの箱の実寸から大きさを決める */
      mainFill
      main={
        /* 🔴 枠の寸法は<b>測って決める</b>（⑦・`scanFrameSize`）。
            固定値（400×252 / lg:342×216 / compact:475×300）は「測った日の画面」でしか
            正しくなく、Mac では小さすぎ（枠の下に 200px 以上の空白）、iPad 横置きでは
            主役の予算 208px を 92px 超えて下が切れていた。
            ⚠️ 比（ID-1 = 85.6:54）は純関数が持つ —— ここで別の比を書かない。
            ⚠️ まだ測れていない 1 フレームだけ `frame` は null。そのときは枠を描かず
            器だけ置く（0×0 の枠が一瞬出ると、入場の途中で形が跳ねる）。 */
        <div ref={hostRef} className="flex h-full min-h-0 w-full items-center justify-center">
          {frame && (
          <div
            className={`relative flex items-center justify-center overflow-hidden rounded-2xl border-4 bg-neutral-50 ${
              // 🔴 映像が出ている間は<b>外枠の破線を消す</b>（2026-09-17 大王の指摘）。
              //    外枠は「映像の器」であって「カードを置く所」ではない。両方を破線にすると
              //    客は外枠に合わせようとするが、外枠は視野全体（黒いマットまで）なので
              //    <b>どこへ置けばいいのか誰にも判らない</b>。置く所を指すのは中の破線 1 本だけ。
              live ? 'border-solid border-neutral-800' : 'border-dashed border-neutral-300'
            }`}
            style={{ width: `${frame.width}px`, height: `${frame.height}px` }}
            data-testid="counter-scan-frame"
            // 🔴 カメラが動いていない便だけ、枠が手勢の受け皿になる（上の onRetryCamera 参照）。
            //    動いている便では何も起きない（客が映像に触れても取り直しにならない）。
            //
            //    ⚠️ <b>触れる物にしたなら、指以外からも届くようにする。</b>
            //    押せる見た目でない物へ onClick だけ足すと、鍵盤の人と読み上げの人には
            //    <b>存在しない釦</b>になる（lint の jsx-a11y がまさにこれを指した）。
            //    映像が出ている間は素の箱へ戻す —— 押せない物に tabIndex を残すと、
            //    今度は「送り先が何も起きない」空の停留所が増える。
            {...(camera === 'READY' || !onRetryCamera
              ? {}
              : {
                  role: 'button' as const,
                  tabIndex: 0,
                  // 案内カードを押して試し直したことだけ覚える（捕獲相で先に・開き直す本体は onClick のまま）
                  onClickCapture: () => { if (cameraErrorCard) setCameraRetried(true); },
                  onClick: onRetryCamera,
                  onKeyDown: (e: React.KeyboardEvent) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (cameraErrorCard) setCameraRetried(true);
                      onRetryCamera();
                    }
                  },
                })}
          >
            {/* スキャナの映像。⚠️ `playsInline` と `muted` は iOS では必須 ——
                どちらかが欠けると Safari が全画面の動画プレーヤーを開き、
                客の画面が<b>受付ごと乗っ取られる</b>。
                `object-cover` は ID-1 比の枠に合わせて外側を切る（比は保つ）。 */}
            {live && (
              <video
                ref={scanVideoRef}
                autoPlay
                playsInline
                muted
                /* 🔴 開場動画の間も<b>隠さない</b>（本番 10-27）。上の動画は黒地で覆うだけ。
                   invisible にすると iOS が映像を止め、「読み取る」も証明書の検知（出口 ③）も古いコマを読む */
                className="absolute inset-0 h-full w-full object-cover"
                data-testid="counter-scan-video"
              />
            )}
            {/* 🔴 カード実寸の目印（2026-09-17・大王「正好画一圈卡片大小的虚线」）。
                支臂の高さが決まっていればカードの映る大きさは毎回同じなので、
                <b>そのちょうどの大きさ</b>に破線を置ける。割合の出どころは
                `CARD_GUIDE_RATIO` の注釈（実機 3 枚から実測）。
                ⚠️ 触れない（`pointer-events-none`）—— 枠は手勢の受け皿なので、
                目印が手勢を食べてしまうとカメラを開き直せなくなる。 */}
            {live && (
              <div
                /* 演出の間は破線を隠す（四隅が同じ場所を指す）。⚠️ 消さずに透かすだけ —— 寸法は動かさない */
                className={`pointer-events-none absolute rounded-[20px] border-4 border-dashed border-white/90 transition-opacity duration-300 ${fx === 'NONE' ? '' : 'opacity-0'} ${guideView === 'OFF' ? '' : 'invisible'}`}
                /* 🔴 <b>動かない</b>（大王裁定 2026-09-18）。2026-09-17 に入れた自動標定
                   （撮るたびに測って追従させる）は撤去した —— 実機で
                   「破线框时大时小、有的时候比证件本身还小」。明るさの閾値で端を探す測り方は
                   同じ台の上でも振れ、許容が 25〜98%（4 倍）と広く、さらに
                   <b>初期化と更新で座標系が食い違って</b>いて 67.3% / 75.6% / 84.8% を
                   行き来していた（再読込と 3 枚目が変わり目）。指す物が動いたら客は置き場を見失う。 */
                style={{ width: `${CARD_GUIDE_RATIO * 100}%`, aspectRatio: '85.6 / 54' }}
                data-testid="counter-card-guide"
              />
            )}
            {/* 🔴 <b>機械が動いていることを「動き」で見せる</b>（①・大王の指摘 2026-09-17:
                「没有正在处理等待的漂亮的动画效果」→ 2026-10-17 草稿 v2「就这个，交去做」）。
                証件の窓（破線と同じ大きさ）の外を暗くし、四隅の青が息をし、光が上下に往復する。
                読めたら白く光って四隅が緑に寄り、✓ を描く。進度は出さない（口が返さない）。
                ⚠️ `pointer-events-none`（枠の手勢を食べない）。動きの指定は CSS 側に置く
                （`prefers-reduced-motion: reduce` から上書きできるように）。 */}
            {fx !== 'NONE' && (
              <div
                className="counter-scan-win pointer-events-none absolute"
                style={{ width: `${CARD_GUIDE_RATIO * 100}%`, aspectRatio: '85.6 / 54' }}
                data-fx={fx}
                aria-hidden
                data-testid="counter-scan-fx"
              >
                {fx === 'SCANNING' && (
                  <>
                    <div className="counter-scan-dots" />
                    <div className="counter-scan-beam" data-testid="counter-scan-sweep">
                      <div className="counter-scan-beam__tail" />
                      <div className="counter-scan-beam__core" />
                    </div>
                  </>
                )}
                <span className="counter-scan-cn counter-scan-cn--tl" />
                <span className="counter-scan-cn counter-scan-cn--tr" />
                <span className="counter-scan-cn counter-scan-cn--bl" />
                <span className="counter-scan-cn counter-scan-cn--br" />
              </div>
            )}
            {fx === 'READ_OK' && (
              <>
                <div className="counter-scan-flash pointer-events-none absolute inset-0" aria-hidden />
                <svg
                  className="counter-scan-check pointer-events-none absolute w-[18%]"
                  viewBox="0 0 100 100"
                  aria-hidden
                  data-testid="counter-scan-check"
                >
                  <circle cx="50" cy="50" r="46" />
                  <path d="M29 52 L44 66 L72 36" />
                </svg>
              </>
            )}
            {/* 開場動画。枠の中に重ねるだけ（寸法は動かさない・裁定 111）。seq で読めなかった回ごとに頭から */}
            {guideView !== 'OFF' && (
              <CounterStandVideo
                key={guideRun?.seq}
                view={guideView}
                retry={guideRun?.run === 'RETRY' ? scanRetryKey(retryCount) : null}
                onPulse={setReadPulse}
                onSkip={() => setGuideRun(null)}
                onFinished={() => { setGuideRun(null); setGuideFinished(true); }}
                detected={cardDetected}
                onDetectedDone={() => setGuideRun(null)}
              />
            )}
            {/* 精修 v2 ⑥: カメラが使えない便は枠いっぱいの案内カード（枠の寸法は不変・押せる物は置かない）。
                枠そのものは従来どおりカメラを開き直す手勢の受け皿（触れれば onRetryCamera）。
                第③便: 下の行で「押すともう一度」と言う。試し直してもまだ使えなければ、同じ 2 行の席で「このままお待ちください」へ
                差し替える（下の行は席を残して見えなくする＝裁定 111）。PC のタブは赤（第②便） */}
            {cameraErrorCard && message && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 rounded-[20px] border-2 border-[#fdba74] bg-[#fff7ed] px-8 text-center"
                role="status" data-testid="counter-scan-camera-card">
                <span aria-hidden className="flex h-[84px] w-[84px] items-center justify-center rounded-full bg-[#ffedd5] text-5xl">📷</span>
                <p className="text-3xl font-bold text-[#9a3412]" data-testid="counter-scan-message">
                  {t(cameraRetried ? 'counterTablet.scan.cameraBlockedAgain' : message.key)}
                </p>
                <p className={`text-xl text-[#7c2d12] ${cameraRetried ? 'invisible' : ''}`}
                  data-no-jump="replace" aria-hidden={cameraRetried || undefined}>
                  {t('counterTablet.scan.cameraTapRetry')}
                </p>
              </div>
            )}
            {message && !cameraErrorCard && (
              /* ⚠️ 下敷きは<b>常に</b>敷く（2026-09-17）——ただし<b>明暗は背景で変える</b>（2026-09-18）。
                  映像が無い便（カメラ不許可・試験中）で字が白地に直接乗ると読めないので敷くのは要る。
                  一方、映像の上に 95% の白を敷くと客の証件が消えるので、そこは黒の半透明にする。 */
              <p
                /* 演出の間は札を枠の下へ寄せる（中央は ✓ の場所・草稿 v2） */
                className={`${fx === 'NONE' ? 'relative rounded-[20px] px-4' : 'absolute bottom-[5%] left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full px-6'} flex items-center gap-3 ${plateClass} py-2 text-center ${toneClass} ${guideView === 'OFF' ? '' : 'invisible'}`}
                data-testid={
                  message.tone === 'test' ? 'counter-scan-testmode' : 'counter-scan-message'
                }
              >
                {/* 回る輪。光の帯が映像の上で見えにくい端末のための<b>2 本目の合図</b>
                    （合図が 1 つだと機種で消える）。字と同じ下敷きの上に乗る */}
                {busy && (
                  <span
                    className={`counter-spin inline-block h-7 w-7 shrink-0 rounded-full border-4 ${
                      live ? 'border-white/40 border-t-white' : 'border-neutral-300 border-t-blue-600'
                    }`}
                    aria-hidden
                    data-testid="counter-scan-spinner"
                  />
                )}
                {message.tone === 'ok' && <span aria-hidden>✓</span>}
                {t(message.key)}
              </p>
            )}
          </div>
          )}
        </div>
      }

      aside={
        <>
          {/* ⚠️ 押せない便でも<b>釦は消さない</b>（`disabled` にする）。消すと客は
              「壊れた」と思って手が止まる —— 段 1 が「釦は最初から出しておく」と
              決めているのと同じ理由 */}
          {/* 🔴 釦の席と高さを他の頁と揃える（大王の裁定 2026-09-20）。この頁には
              戻る釦が無い（1 枚目なので戻る先が無い）ので、器は通し幅の 1 つだけを持つ。
              ⚠️ 高さは他の 3 枚と同じ `FaceActions` の計算値 —— 客の指は 4 枚とも
              <b>同じ位置・同じ大きさ</b>の釦を押すことになる。
              ⚠️ カメラ枠は実測で削られない（1024×768: 主役の箱 542px に対し枠は 420px
              ＝ 122px の遊びが在り、釦が 64→132 になっても 54px 残る）。 */}
          {/* 🔴 「証明書がない」の札は<b>釦の上に浮かせる</b>（/evolve OCR 受付 v1 B1・裁定 111）。以前は aside の流れに差し込み、
              出るたびにカメラ枠を約 120px 縮めて頁全体が跳ねていた。釦の位置・枠の寸法は 1px も変えない */}
          <div className="relative">
          {noIdView.status && showNoId && (
            /* 呼んでいる（青・回転）／届かなかった（黄・理由つき）。草稿 v2（大王 10-17「照草稿做」）。
               🔴 届かなかったことを黙らない（本番 10-17: catch で捨てていて、客も PC も気づかなかった） */
            <div data-no-jump="float" className={`absolute inset-x-0 bottom-full z-20 mb-3 flex items-start justify-center gap-3 rounded-[20px] px-4 py-3 text-center shadow-lg ${noIdView.status.failed ? 'bg-amber-50 text-amber-900' : 'bg-blue-50 text-blue-900'}`}
              role={noIdView.status.failed ? 'alert' : 'status'} data-testid="counter-scan-no-id-status">
              {!noIdView.status.failed && (
                <span aria-hidden className="mt-1 h-6 w-6 flex-none animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
              )}
              <div>
                <p className="text-2xl font-bold">{t(noIdView.status.key)}</p>
                {noIdView.status.failed && <p className="mt-1 text-xl">{t('counterTablet.scan.noIdFailedReason')}</p>}
                <p className="mt-1 text-xl">{t('counterTablet.scan.noIdFound', { label: t('counterTablet.scan.read') })}</p>
              </div>
            </div>
          )}
          {noIdView.sent && showNoId && (
            /* 草稿 v3.2 / v2: 伝えた後は待つだけ（道は PC が選ぶ・緑）。証件が見つかったら読み直せることも言う */
            <div data-no-jump="float" className="absolute inset-x-0 bottom-full z-20 mb-3 rounded-[20px] bg-green-50 shadow-lg px-4 py-3 text-center text-green-900" role="status" data-testid="counter-scan-no-id-sent">
              <p className="text-2xl font-bold">{t('counterTablet.scan.noIdSent')}</p>
              <p className="mt-1 text-xl">{t('counterTablet.scan.noIdWait')}</p>
              {/* 釦の名前は実際の釦の字を差し込む（文案だけ別の名前を言うと客が釦を探せない・A 審 P2） */}
              <p className="mt-1 text-xl">{t('counterTablet.scan.noIdFound', { label: t('counterTablet.scan.read') })}</p>
            </div>
          )}
          <FaceActions
            back={null}
            primary={
              <FacePrimary onClick={pressRead} disabled={!canShoot} cuePaused={phase !== 'IDLE' || guideView !== 'OFF'}
                pulse={readPulseOn} testId="counter-scan-read">
                {t('counterTablet.scan.read')}
              </FacePrimary>
            }
          />
          </div>
          {(onTestScan || onTestScanReturning || onTestScanFail) && (
            <div className="mt-3 flex flex-wrap justify-center gap-3">
              {onTestScan && (
                <button type="button" data-testid="counter-test-scan" onClick={onTestScan.onClick} disabled={onTestScan.disabled}
                  className="counter-press block min-h-[56px] rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 px-6 py-2 text-2xl font-bold text-amber-800 disabled:opacity-50">
                  {t('counterTablet.scan.testScan')}
                </button>
              )}
              {onTestScanReturning && (
                <button type="button" data-testid="counter-test-scan-returning" onClick={onTestScanReturning.onClick} disabled={onTestScanReturning.disabled}
                  className="counter-press block min-h-[56px] rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 px-6 py-2 text-2xl font-bold text-amber-800 disabled:opacity-50">
                  {t('counterTablet.scan.testScanReturning')}
                </button>
              )}
              {onTestScanFail && (
                <button type="button" data-testid="counter-test-scan-fail" onClick={onTestScanFail.onClick} disabled={onTestScanFail.disabled}
                  className="counter-press block min-h-[56px] rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 px-6 py-2 text-2xl font-bold text-amber-800 disabled:opacity-50">
                  {t('counterTablet.scan.testScanFail')}
                </button>
              )}
            </div>
          )}
          {/* 🔴 <b>客の側に出口を置かない</b>（大王の裁定 2026-09-18）。
              かつてここに「証明書をお持ちでない方」が在り、<b>客が自分で</b>押して
              申告の頁へ進めた ——「今日は身分証を出さない」を客が決められる形だった。
              裁定「这个控制权在操作员，不要客户自己」はこれを禁じている。

              🔴 <b>出口が消えたわけではない</b>（`guard-must-offer-an-exit` は生きている）。
              道は 4 つとも在って、PC の受付条「身分証が出せない」から<b>操作員が</b>開く
              （`utils/counterIdExit.ts`）。押す手が変わっただけ。

              ⚠️ ここに「係員を呼ぶ」の類も足さないこと —— 客が呼ばなくても、
              操作員は目の前に立っている（`counter-reality-and-target-flow`）。 */}
        </>
      }
    />
  );
}


/* ══════════════════ ②' お待ちいただく面（操作員が代わりに打っている間） ══════════════════ */

/**
 * 操作員が PC で代理入力している間、iPad が出す面（裁定 2026-09-18 の道④）。
 *
 * <p>🔴 <b>釦を 1 つも置かない。</b>この面に居る間、客が決められることは何も無い ——
 * 押せる物を出すと「押せば早くなる」と思わせてしまう。進めるのは操作員だけ。</p>
 *
 * <p>🔴 <b>黙って待たせない</b>（`degrade-silently-is-a-lie-on-screen`）。読み取り画面のまま
 * 固まっていると、客には「壊れた」としか見えない。いま何が起きているかを字で言う。</p>
 */
export function WaitForOperatorFace() {
  const { t } = useI18n();
  return (
    <FaceLayout
      title={t('counterTablet.wait.title')}
      subtitle={t('counterTablet.wait.note')}
      mainFade={false}
      mainFill
      mainShrink={false}
      main={
        <div className="flex h-full min-h-[8rem] items-center justify-center" data-testid="counter-wait-operator">
          {/* 動きは 1 つだけ。進捗の嘘（何%）は出さない。
              精修 v1 ⑦（大王 11-03）: 左上の 12px の灰の点 3 つでは「止まった」と読まれた —— 真ん中で静かに息をする青い円 1 つ */}
          <span className="counter-wait-breath relative flex h-[120px] w-[120px] items-center justify-center rounded-full bg-blue-100"
            aria-hidden="true" data-testid="counter-wait-breath">
            <span className="h-11 w-11 rounded-full bg-[#0071e3] opacity-90" />
          </span>
        </div>
      }
      aside={null}
    />
  );
}


/* ══════════════════ ③ ご確認（氏名・ご住所・お電話を 1 枚で） ══════════════════ */

/**
 * 「ご確認」の 1 行（ラベル・値・修正釦）。
 *
 * <p>🔴 <b>ProfileFace の中で定義しない</b>（2026-09-16）。本体の中に置いていたときは
 * レンダーのたびに別のコンポーネント型になり、React が 3 行を毎回
 * <b>アンマウント→再マウント</b>していた。鍵盤で 1 桁打つたび（`onChange` → 親の `setPhone`）に
 * 3 行の DOM が捨てられるので、①『入力する』を押した瞬間に押した釦自身が DOM から消えて
 * <b>フォーカスが body へ落ちる</b>（VoiceOver のカーソルも位置を失う）②主役の箱の
 * スクロール位置が 0 へ戻る ③この行に入場や強調を足した日から、打鍵ごとに再生される。
 * 画面は動いて見えるので、目でもテストでも気付けない形。</p>
 *
 * <p>確認頁はラベルと値を積んだ二列カード、従来の担当者頁はラベルを横に並べる。
 * 長い氏名・住所は切らずに折り返し、低い窓では主部がスクロールする。
 * 修正釦はどちらも 56px を下回らず、既存の編集先へ進む。</p>
 *
 * <p>🔴 未記入は placeholder ではなく <b>'—'</b>（2026-09-16）。placeholder を 36px で描くと
 * 『09012345678』が<b>実在しそうな電話番号そのもの</b>として立ち、例だと判る手掛かりは
 * `text-neutral-300`（白地で約 1.5:1・廃鉄場の昼間で最初に消える階調）という<b>色だけ</b>だった。
 * '—' は DetailsFace が欠測の重量に既に使っている記号で、鍵を 1 つも増やさず、
 * 色に頼らず「埋まっていない」が<b>形</b>で判る。例示は鍵盤の読み上げ欄に残っている。</p>
 */
/** 厳格な便で直す必要がある行（赤い枠・赤い光の輪の釦）。草稿 ①（大王 10-11「这个效果可以」） */
interface ProfileRowAlert {
  /** 値の上に赤で出す一言（「必須」「証明書と違います」） */
  label: string;
  /** 値の下の一言（「証明書：根本 ○○」） */
  note?: string | null;
  /** 行の中の大きな赤い釦（「証明書のお名前にする」）。無ければ右端の入力釦が赤く光る */
  action?: { label: string; onClick: () => void; testId: string } | null;
}

const RESIGN_FIELD_LABEL: Record<CounterResignField, TranslationKey> = {
  name: 'counterTablet.name.label',
  address: 'counterTablet.address.label',
  phone: 'counterTablet.phone.label',
  other: 'counterTablet.resign.fieldOther',
};

/**
 * 署名し直しの帯（D 草稿 2026-10-15）。黄＝署名済みで戻ってきた／橙＝直したので次に署名し直し／灰＝印刷済み。
 * 色の付いた帯の中で完結し、行や釦の位置は変えない（主役の上に 1 枚足すだけ）。
 */
export function CounterResignBar({ notice }: { notice: CounterResignNotice | { kind: 'sign' } }) {
  const { t } = useI18n();
  if (notice.kind === 'none') return null;
  const face = notice.kind === 'signed'
    ? { tone: 'border-amber-500 bg-amber-50 text-amber-900', title: t('counterTablet.resign.signedTitle'), body: t('counterTablet.resign.signedBody') }
    : notice.kind === 'edited'
      ? { tone: 'border-orange-600 bg-orange-50 text-orange-900',
        title: t('counterTablet.resign.editedTitle', { fields: notice.fields.map(field => t(RESIGN_FIELD_LABEL[field])).join(t('counterTablet.resign.fieldSeparator')) }),
        body: t('counterTablet.resign.editedBody') }
      : notice.kind === 'sign'
        ? { tone: 'border-orange-600 bg-orange-50 text-orange-900', title: t('counterTablet.resign.signTitle'), body: t('counterTablet.resign.signBody') }
        : { tone: 'border-neutral-400 bg-neutral-100 text-neutral-800', title: t('counterTablet.resign.printedTitle'), body: t('counterTablet.resign.printedBody') };
  return (
    <div role="status" data-testid={`counter-resign-${notice.kind}`}
      className={`mb-2 shrink-0 rounded-[20px] border-l-8 px-4 py-2 ${face.tone}`}>
      {/* 黄→橙の差し替えで高さを変えない（各 1 行・長い英文は末尾を「…」・全文は title）（裁定 111） */}
      <p className="truncate text-xl font-bold" title={face.title}>{face.title}</p>
      <p className="truncate text-xl" title={face.body}>{face.body}</p>
    </div>
  );
}

function ProfileRow({
  testId, kind, label, value, onEdit, padY, editH, note, hint = null, missingHintKey, firm = false, onFileKey, rowLayout = false, large = false, tight = false, disabled = false,
  strict = false, alert = null, released = false, changed = false, fixTone = 'alert', emptyNote = null,
}: {
  /** 空の『—』の場所へ代わりに出す一言（3-11: 電話が要る便の「係員にお伝えください」）。
   *  🔴 行の下へ 1 行足すと 1024×744 で確認の枠からはみ出して見えなくなった（実機 2026-11-13）。
   *  同じ場所の差し替えなので、値が入っても下は動かない（裁定 111） */
  emptyNote?: { text: string; testId: string } | null;
  /** 直す釦の色（精修 v1 ⑤）。電話だけが欠けた頁は青の主釦（`counterFixActionTone`） */
  fixTone?: 'primary' | 'alert';
  /** 署名した後に客が直した欄（署名し直しの案内・D 草稿 2026-10-15 ②-b）。淡い黄の地 */
  changed?: boolean;
  /** 本人確認が要る便。電話・住所の空は「未入力（とばせる）」ではなく必須 */
  strict?: boolean;
  /** 直す必要がある（厳格な便で門が数えた欄）。赤い枠と光る釦 */
  alert?: ProfileRowAlert | null;
  /** PC の操作員が「なし」で放行した欄。空でも不備ではない */
  released?: boolean;
  testId: string;
  /** 行の種類。電話だけ表示に区切りが入る（③） */
  kind: CounterProfileFieldKind;
  label: string;
  value: string;
  onEdit: () => void;
  disabled?: boolean;
  /**
   * 行の上下（px）と修正釦の高さ（px）。確認カードは固定、従来の担当者頁は `fitProfileRows` で決める。
   *
   * ⚠️ Tailwind の任意値クラス（`py-[8px]`）は<b>動的に組み立てても効かない</b>
   * （JIT が走査するのは静的な文字列だけ）。数で受けてインライン style にする。
   * ⚠️ 釦は 56px を割らない（裁定 5-4）—— 純関数の側で止めてある。
   */
  padY: number;
  editH: number;
  /** 4 行（申告の道で年齢の行が出る）の個人の頁: 行の最小高を 86px へ（1024×744 で電話の行が切れた・大王 2026-11-27） */
  tight?: boolean;
  /** 値の横に小さく添える一言（V118: 老客の職業に「前回のご回答」）。出すかは呼ぶ側の純関数が決める */
  note?: string | null;
  /** 止めない一言（v3.2: 姓だけの名前に「下のお名前も」）。橙で値の下に出す */
  hint?: string | null;
  /** 空の「未入力」に添える一言を替える（住所: ご記入を／とばした後は「次回ご記入」） */
  missingHintKey?: TranslationKey;
  /** 空のとき強く頼む（v3.2 T2b②: 前回とばし今もどこにも無い住所）。濃い橙＋「！」 */
  firm?: boolean;
  /** 空でも「お店に登録があります」と中立に出す（主档にあるが平板には出さない住所） */
  onFileKey?: TranslationKey;
  /** 確認頁（法人＝D 草稿 v1 案B／個人＝版4・10-18 大王）: 1 項目 1 行「見出し｜値｜修正」。編集先は変えない */
  rowLayout?: boolean;
  /** 個人の確認頁（D 草稿 版4・10-18 大王問答卡）: rowLayout のまま行 104px・見出し 20px・値 36px（住所 28px） */
  large?: boolean;
}) {
  const { t } = useI18n();
  // 🔴 判断は純関数（`counterProfileRowFace`）。この画面には描画テストが無いので
  //    「必須の印を出すか」「電話に区切りを入れるか」を JSX に埋めると誰も守れない
  const rawFace = counterProfileRowFace(kind, value, strict);
  // 主档に登録がある空欄・係員が「なし」で放行した空欄は「未入力」でも必須でもない（頼まない・赤や橙にしない）
  const onFile = !rawFace.filled && Boolean(onFileKey);
  const releasedEmpty = !rawFace.filled && released;
  const face = onFile || releasedEmpty ? { ...rawFace, missing: false, showRequired: false, emphasizeAction: false } : rawFace;
  const firmEmpty = firm && face.missing;
  /* v3.2: とばしてよい欄（電話・年齢）の空は赤い必須ではなく橙の「未入力」＋一言（草稿の rw.miss） */
  const missingHint: TranslationKey | null = face.missing
    ? (missingHintKey ?? (kind === 'age' ? 'counterTablet.age.missingHint' : 'counterTablet.phone.missingHint')) : null;
  return (
    /* 行全体の押下は触れる画面のための近道。キーボードでは右端の釦（本物の button）が同じことをする */
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
      className={`${rowLayout ? `grid grid-cols-[150px_minmax(0,1fr)_auto] items-center gap-x-4 px-4 ${large ? (tight ? 'min-h-[86px]' : 'min-h-[104px] [@media(max-height:720px)]:min-h-[86px]') : 'min-h-[68px]'}` : 'flex items-center gap-3'} cursor-pointer border-b ${
        // 🔴 空欄の行は<b>罫ごと</b>赤へ（②・大王の指摘 2026-09-17:
        //    「必填项目要提醒客户这一行必须要填」）。それまで空欄と入力済みの違いは
        //    『—』と釦の文字だけで、<b>飛ばしてよい行との見分けが付かなかった</b>。
        alert ? 'counter-row-fix' : firmEmpty ? 'border-orange-600 bg-orange-50' : face.missing || hint ? 'border-amber-300 bg-amber-50' : face.showRequired ? 'border-red-300 bg-red-50/60' : changed ? 'border-amber-300 bg-amber-100 shadow-[inset_4px_0_0_#f59e0b]' : 'border-neutral-200'
      }`}
      data-testid={testId}
      data-changed={changed ? 'yes' : undefined}
      data-fix={alert ? 'yes' : 'no'}
      data-fix-tone={alert && !alert.action ? fixTone : undefined}
      data-required={face.showRequired ? 'yes' : 'no'}
      data-missing={face.missing ? 'yes' : 'no'}
      data-firm={firmEmpty ? 'yes' : 'no'}
      /* Q-20260926-15: 行のどこを押しても編集が開く（客は最初に値の字を押す）。右端の釦は残す */
      onClick={() => { if (!disabled) onEdit(); }}
    >
      <div className="contents">
      <div className={rowLayout ? "min-w-0" : "w-24 shrink-0 lg:w-40"}>
        {/* 精修 v2 ①: 確認頁の見出しは中灰・太字（値より先に目が行かないよう 20px のまま） */}
        <p className="text-xl font-semibold text-neutral-600">{label}</p>
        {/* 値の横に固定幅の注記を置くと、長い職業が細い列に折れて読みにくくなる。 */}
        {note ? (
          <p className="break-words text-xl font-bold text-emerald-700" data-testid={`${testId}-note`}>
            {note}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {firmEmpty ? (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-orange-600 text-2xl font-bold text-white"
            aria-hidden="true" data-testid={`${testId}-firm-mark`}>！</span>
        ) : null}
        {alert ? null : face.showRequired ? (
          /* ⚠️ 『—』の代わりに<b>必須の札</b>。字は本文の下限（20px）を割らない。
              行の高さは値の 36px が決めているので、この札で 1px も育たない。 */
          <span
            className="shrink-0 rounded-2xl border-2 border-red-400 bg-white px-3 py-1 text-xl font-bold text-red-700"
            data-testid={`${testId}-required`}
          >
            {t('counterTablet.required')}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          {/* 厳格な便で直す行: 値の上に赤い札で理由（必須／証明書と違います）。横に置くと値と釦が細い柱へ押し込まれる */}
          {alert && (
            <span className="mb-1 inline-block rounded-2xl bg-red-700 px-3 py-0.5 text-xl font-bold text-white" data-testid={`${testId}-fix`}>
              {alert.label}
            </span>
          )}
          {emptyNote && !face.filled && !face.missing && !releasedEmpty && !onFile ? (
            <p data-no-jump="replace" className="min-w-0 break-words text-xl leading-snug text-neutral-600" data-testid={emptyNote.testId}>
              {emptyNote.text}
            </p>
          ) : (
          <p
            className={`min-w-0 break-words ${face.missing ? 'text-2xl leading-snug text-amber-800' : releasedEmpty ? 'text-2xl leading-snug text-neutral-600' : rowLayout ? (kind === 'address' ? 'text-3xl leading-snug' : (large ? 'text-4xl leading-tight' : 'text-3xl leading-snug')) : 'text-4xl leading-tight'} font-bold ${face.filled || face.missing || releasedEmpty ? '' : 'text-neutral-400'}`}
            data-testid={`${testId}-value`}
          >
            {face.missing ? t('counterTablet.missing') : onFile ? t(onFileKey!) : releasedEmpty ? t('counterTablet.contact.released') : face.display}
          </p>
          )}
          {alert?.note && <p className="break-words text-xl font-bold text-red-800" data-testid={`${testId}-fix-note`}>{alert.note}</p>}
          {alert?.action && (
            <button type="button" disabled={disabled}
              onClick={(e) => { e.stopPropagation(); alert.action!.onClick(); }}
              className="counter-press counter-fix-halo mt-2 min-h-[56px] w-full whitespace-nowrap rounded-2xl bg-red-700 px-4 text-xl font-bold text-white"
              data-testid={alert.action.testId}>
              {alert.action.label}
            </button>
          )}
          {missingHint && <p className="text-xl text-amber-800" data-testid={`${testId}-missing-hint`}>{t(missingHint)}</p>}
          {hint && <p className="text-xl font-bold text-amber-800" data-testid={`${testId}-hint`}>{hint}</p>}
        </div>
      </div>
      </div>
      {/* 裁定 24: 項目ごとに 1 つ。実体は 64px＝釦の階段の「補助」の段。
          🔴 空欄の行だけ<b>青で塗る</b>（②）—— この頁で進む釦は灰色なので、
          画面で唯一の青＝「いま押す所」になる。埋まれば枠だけの控えの釦へ戻り、
          青は進む釦（`counter-profile-ok`）へ移る。青が 2 つ同時に出ることは無い。 */}
      <button
        type="button"
        disabled={disabled}
        aria-label={missingHint ? t(missingHint) : undefined}
        /* 行にも同じ onEdit が在るので、釦の押下は行へ伝えない（1 回押して 1 回だけ開く） */
        onClick={(e) => { e.stopPropagation(); onEdit(); }}
        style={{ minHeight: `${editH}px` }}
        className={`counter-press shrink-0 ${DISABLED_LOOK} ${alert && !alert.action ? 'min-w-[200px] rounded-2xl px-5 text-2xl' : rowLayout ? 'min-w-[80px] rounded-2xl text-xl' : 'min-w-[112px] rounded-2xl text-2xl'} border-2 font-bold ${
          /* 厳格な便で直す行は、行の中に別の釦が無ければこの入力釦が赤く光る（草稿 ①「電話番号を入力する」）。
             🔴 電話だけは<b>青の主釦</b>（精修 v1 ⑤・大王 11-03）: 電話だけが欠けた頁ではこれが唯一押せる次の一手。
             赤＝直す、青＝次へ。赤枠と「必須」の札は残す（10-11） */
          alert && !alert.action
            ? (fixTone === 'primary' ? 'border-[#0071e3] bg-[#0071e3] text-white' : 'counter-fix-halo border-red-700 bg-red-700 text-white')
            : face.emphasizeAction
            ? 'border-blue-600 bg-blue-600 text-white'
            : 'border-neutral-300'
        }`}
        data-testid={`${testId}-edit`}
      >
        {alert && !alert.action && kind === 'phone' ? t('counterTablet.profile.phoneEnterCta')
          : face.filled ? t('counterTablet.confirm.edit') : t('counterTablet.confirm.enter')}
      </button>
    </div>
  );
}

/**
 * ご確認の 4 行目「お車のナンバー」（裁定 71-1・2026-09-18）。
 *
 * <p>組み立てた 1 本（`相模 300 さ 8888`）で見せ、<b>欠けている枠は薄い点線</b>にする ——
 * 客が「何が足りないか」を一目で判る形。⚠️ 空枠に例示の値を入れない（実在のナンバーに見える）。</p>
 *
 * <p>🔴 <b>任意</b>（大王 2026-09-27 16:0x「车牌详细改回可选」—— 同日 09:3x の必須〔#374〕を戻した）。
 * 欠けていても赤札は出さず、進む釦も止めない（`counterPlateBlock` は常に null）。
 * 青い釦は出さない（`emphasizeAction` は型で false —— 画面の青は常に 1 つ）。</p>
 *
 * <p>⚠️ 空枠の色は<b>警告色を使わない</b>。配色憲法どおり、琥珀・赤は「直さないと困る」
 * ものに取ってある。ナンバーは飛ばしてよいので中立の灰。</p>
 *
 * <p>🔴 <b>見せるだけ</b>（大王 2026-10-18 問答卡）。車号・ナンバーは係員が PC で入れる（後で AI カメラ）——
 * 客は OCR で入れない・直さない。「どのお車で」の 4 択も無くした。違うと言う客には
 * 「これは私の車ではありません」→「係員をお呼びください」とだけ出し、PC で直してもらう（進む釦は止めない）。
 * 係員が直してナンバーが替われば、案内は消えて釦が戻る。判断は {@link counterPlateDenyFace}。</p>
 */
function PlateRow({
  parts, fresh = [], note = null, disabled = false,
}: {
  parts: CounterPlateParts;
  disabled?: boolean;
  /** 係員が PC で入れたばかりの枠（青い縁で知らせる・大王 2026-09-27 09:3x「两边录入」） */
  fresh?: readonly string[];
  /** 行の右に添える一言（「係員がナンバーを入力しました」）。職業の「前回のご回答」と同じ置き方で高さを増やさない */
  note?: string | null;
}) {
  const { t } = useI18n();
  const face = counterPlateRowFace(parts);
  /** 客が「私の車ではありません」と言ったナンバー（その時の値）。値が替われば自然に外れる */
  const [deniedFor, setDeniedFor] = useState<string | null>(null);
  const deny = counterPlateDenyFace(parts, deniedFor);
  const slotLabel: Record<string, string> = {
    region: t('counterTablet.plate.region'),
    plateClass: t('counterTablet.plate.class'),
    kana: t('counterTablet.plate.kana'),
    plateNo: t('counterTablet.plate.number'),
  };
  return (
    /* 精修 v1 ⑤: 灰の帯をやめ、車番は白地のナンバープレート風の枠に入れる。行の高さは変えない */
    <div className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-1 py-0 text-neutral-600"
      data-testid="counter-row-plate" data-layout="line" data-required="no" data-filled={String(face.filledCount)}>
      <span className="text-xl">{t('counterTablet.plate.label')}</span>
      <span className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border-[3px] border-slate-800 bg-white px-3 shadow-[inset_0_0_0_2px_#fff,inset_0_0_0_3px_rgb(6_78_59_/_0.2)]" data-testid="counter-row-plate-value">
        {face.segments.every(seg => !seg.filled)
          ? <span className="text-xl" data-testid="counter-plate-optional-empty">{t('counterTablet.plate.optionalEmpty')}</span>
          : face.segments.map(seg => seg.filled ? (
            <span key={seg.slot} className={`text-2xl font-bold text-emerald-900 ${fresh.includes(seg.slot) ? 'rounded-2xl px-1 ring-4 ring-blue-500 bg-blue-50' : ''}`}
              data-testid={`counter-plate-${seg.slot}`} data-fresh={fresh.includes(seg.slot) ? 'yes' : undefined}>{seg.value}</span>
          ) : (
            <span key={seg.slot} className="rounded-2xl border-2 border-dashed border-neutral-300 px-2 text-xl text-neutral-400"
              data-testid={`counter-plate-${seg.slot}-empty`}>{slotLabel[seg.slot]}</span>
          ))}
      </span>
      {note ? <span className="text-xl font-bold text-blue-700" data-testid="counter-row-plate-note">{note}</span> : null}
      {deny === 'offer' && (
        <button type="button" disabled={disabled} onClick={() => { setDeniedFor(counterPlateKey(parts)); emitCounterTabletSignal({ kind: 'plateNotMine' }); }}
          /* 精修 v1 ⑤: 主釦と同じ重さの枠付き釦から文字の札へ（押せる高さ 56px は残す）—— 主釦と張り合わない */
          className={`counter-press ml-auto min-h-[56px] shrink-0 rounded-2xl px-3 text-xl text-slate-600 underline underline-offset-4 ${DISABLED_LOOK}`}
          data-testid="counter-row-plate-not-mine">{t('counterTablet.plate.notMine')}</button>
      )}
      {deny === 'callStaff' && (
        <p data-no-jump="replace" role="status" className="ml-auto flex min-h-[56px] shrink-0 items-center rounded-2xl border-2 border-neutral-300 bg-white px-3 text-xl font-bold text-neutral-700"
          data-testid="counter-row-plate-call-staff">{t('counterTablet.plate.callStaff')}</p>
      )}
    </div>
  );
}

/**
 * 🔴 <b>1 項目 1 頁にしない</b>（大王の裁定 2026-09-15）。
 *
 * <p>裁定 24 の原文は「項目ごとに修正釦を置く。<b>1 頁 1 つの『修正する』にしない</b>」で、
 * 1 枚に複数項目が載っている前提。最初の実装は 1 項目 1 頁で、客は<b>何も直さずに
 * 「はい」を 2 回</b>押すだけの頁を通らされていた。</p>
 *
 * <p>電話だけは空で始まる（免許証に電話は無く、値の出どころは主档しか無いので
 * 送らない —— 裁定 B-5 を裁定 B-3 より優先。詳細は {@code counterTablet.ts}）。
 * 押すと<b>下から鍵盤が上がってくる</b> —— 頁は動かない（動かすと、客は
 * 「さっきの画面はどこへ行った」になる）。</p>
 */
export function ProfileFace({
  sessionId = '',
  voiceSuspended = false,
  nameEditRevision,
  registrationKind, onPickRegistrationKind, registrationBusy = false, registrationCanConfirm = true,
  companyPending = false,
  companySummary, companyPhone, onChangeCompanyPhone, companyConfirmed = false,
  name,
  address,
  phone,
  age = '',
  declaration = false,
  plate,
  fromIdDoc,
  idScannedHere = false,
  noIdNeeded = null,
  readName,
  onChangeName,
  onChangeAddress,
  onChangePhone,
  onChangeAge,
  plateFresh = [],
  onConfirm,
  onBack,
  onNotMe,
  onSkipPhone,
  nameEdited = false,
  onSkipAddress,
  addressSkipped = false,
  addressNotice = null,
  strict = false,
  idName = null,
  released = {},
  onUseIdName,
  resignNotice = { kind: 'none' },
  invoiceConfirm = null,
  invoiceAnswer = 'NONE',
  onInvoiceAnswer,
  greetReturning = null,
}: {
  /** 以前にも来た客か（後端 `/session` の `greetReturning`・3-10）。true なら「いつもありがとうございます」。null／false は初めての句 */
  greetReturning?: boolean | null;
  /** 登録番号の确认（屋号 PR-B2・D 草稿 v2 ③）。サーバが渡した時点で決める —— null なら号码块を出さない */
  invoiceConfirm?: CounterInvoiceConfirm | null;
  invoiceAnswer?: CounterInvoiceAnswer;
  onInvoiceAnswer?: (answer: CounterInvoiceAnswer) => void;
  /** 署名し直しの案内（D 草稿 2026-10-15 ②③）。`printed` のときは修正・登録形式・「私ではありません」・読み直しを押させない（「この内容で進む」は押せる） */
  resignNotice?: CounterResignNotice;
  /**
   * 🔴 本人確認が要る便（大王 2026-10-11）。全名（証件と同じ）・電話・住所が揃うまで進めない。客は「とばす」を使えない ——
   * 出口は PC の操作員の放行（`released`）・主档に住所がある老客（`addressNotice === 'ON_FILE'`）・「証明書のお名前にする」。
   * false＝銅なし 1 万円未満と判っている便（10-10）。従来どおり。
   */
  strict?: boolean;
  /** 今回読んだ証件の氏名（厳格な便で申告の氏名と突き合わせる） */
  idName?: string | null;
  /** PC の操作員が「なし」で放行した欄。`name`＝操作員が証明書の実物と目視で同じと確かめた氏名（OCR の読み違いの出口） */
  released?: { phone?: boolean; address?: boolean; name?: string | null };
  /** 「証明書のお名前にする」（氏名を証件の氏名にする・一押し） */
  onUseIdName?: () => void;
  /** 手書き読取り・住所編集結果を現在の受付にだけ採用する。 */
  sessionId?: string;
  /** 宿主の頁の状態がまだ前の客のもの（受付が替わった最初の描画）。その間は頁の声を出さない */
  voiceSuspended?: boolean;
  /** Monotonic ownership revision for the name draft only; no identity decision. */
  nameEditRevision?: number;
  registrationKind?: CounterRegistrationKind;
  onPickRegistrationKind?: (kind: CounterRegistrationKind) => void;
  registrationBusy?: boolean;
  registrationCanConfirm?: boolean;
  /** PCで会社を指定するまで本人編集は許可し、署名だけ止める。 */
  companyPending?: boolean;
  /** 選んだ会社と、下に表示する来店者本人の資料を区別する。 */
  companySummary?: { name?: string };
  /** 客が先の頁で会社名を確かめた（大王 2026-10-18・草稿 v2）。帯は細い 1 行「✓ 確認済み」になり、会社の電話は先の頁で直す */
  companyConfirmed?: boolean;
  companyPhone?: string;
  onChangeCompanyPhone?: (value: string) => void;
  /** 来店者本人のお名前 */
  name: string;
  /** 今回の証件または本人が入力したご住所 */
  address: string;
  phone: string;
  /** 証件がない申告経路だけ、年齢を尋ねる。 */
  age?: string;
  /**
   * 第④種（申告および署名）の経路か。
   * <b>この便の判定は「この接客で証件の中身を読めたか」1 つだけ</b>（頁側で `idDoc == null`）——
   * 読めていなければ、忘れた客も・持っていない客も・複合機が不調だった便も、
   * 法律上は等しく第④種を踏むしかない。切り分けは台帳側の仕事で、iPad の分岐ではない。
   */
  declaration?: boolean;
  /**
   * お車のナンバー四項（裁定 71-1・2026-09-18）。<b>主档の値も入って来る</b> ——
   * 大王が代価を承知のうえで決めたもの。
   * （⚠️ かつて「住所の 70-4 とは逆方向」と書いてあったが、その 70-4 は 2026-09-18 に廃止。）
   * 詳しくは `CounterPlateParts` の注記。
   */
  plate: CounterPlateParts;
  /** 氏名・住所が証明書から来たか（来ていれば柔らかい注記を出す・裁定 19-1） */
  fromIdDoc: boolean;
  /** 今回この台で証明書を置いたか（声の「証明書をお取りください」を言ってよいか。取り忘れの合図と同じ判定） */
  idScannedHere?: boolean;
  /**
   * 今回は証明書が要らない客か（`utils/counterNoIdNeeded.ts`・大王 2026-11-27・D 稿 SH3rsGDV3irvbcfnsK31Sj）。
   * 'reused' = 前回の写しを使う老客 → 緑の「今回は証明書は不要です」＋声 P10_NOID。
   * 'declaration' = 申告の道 → 琥珀の「今回は証明書なしで進めます」（「不要」とは言わない）。
   */
  noIdNeeded?: CounterNoIdNeeded;
  /**
   * たったいま読み取れた氏名（法人の 1 枚目でだけ出す）。
   *
   * <p>🔴 <b>読んだ結果をその場で見せる</b>（大王 2026-09-19 実機:「让这个用户扫描这个驾照，
   * 按理说应该有个地方显示驾照的」）。法人の 2/5 は<b>会社</b>の頁なので、
   * 担当者が自分の証件を置いた直後なのに画面のどこにも自分が出て来ず、
   * いきなり本店所在地を聞かれる —— 置いた甲斐が見えない。</p>
   *
   * <p>⚠️ 個人の便には渡さない（氏名の行が既に 1 行目に在る）。
   * ⚠️ 出るのは<b>客自身がいま置いた証件</b>の値なので、裁定 B-5（主档の PII を出さない）に当たらない。</p>
   */
  readName?: string;
  /**
   * 柱が版面の前提（663px）に届かない便か（{@code isCounterCompact}）。
   *
   * <p>行の上下を 12→8 に、修正釦を 64→56（釦の階段の「戻る」の段）に落とす。
   * <b>これ以外は何も変えない</b>（字阶も段間も柱幅も据え置き）。</p>
   */
  compact?: boolean;
  onChangeName: (v: string) => void;
  onChangeAddress: (v: string) => void;
  onChangePhone: (v: string) => void;
  onChangeAge?: (v: string) => void;
  /** 係員が PC で入れたばかりの枠（region / plateClass / kana）。空でなければ行に一言添える。客は OCR でナンバーを入れない（大王 2026-10-18） */
  plateFresh?: readonly string[];
  onConfirm: () => void;
  /**
   * 読み取りの頁へ。v3.2 では確認頁の「前へもどる」を廃し（打ち直しが消える・草稿の痛点 #1）、
   * <b>証件を読んだ便だけ</b>「証明書を読み直す」として出す（読み直しの規則は従来の counterRescanManual）。
   */
  onBack: (() => void) | null;
  /** 「私ではありません」（裁定 71-7）。確認の頁を 1 枚挟んでから呼ぶ */
  onNotMe?: () => void;
  /** 客が電話の鍵盤で「電話がない・とばす」→「このまま進む」を選んだ */
  onSkipPhone?: () => void;
  /** 客がこの平板で氏名を書いた・直した（姓だけの一言を出さない） */
  nameEdited?: boolean;
  /** 住所の「次回にする」（T2b）。頼む頁で客が選んだ */
  onSkipAddress?: () => void;
  /** この受付で既に住所をとばした（頼む頁は 1 受付 1 回） */
  addressSkipped?: boolean;
  /** 次の来店の住所の知らせ（T2b②）。FIRM＝強く頼む／ON_FILE＝主档にあるので頼まない */
  addressNotice?: CounterAddressNotice | null;
}) {
  const { t, locale } = useI18n();
  const [notMeAsk, setNotMeAsk] = useState(false);
  /** 「証明書を読み直す」の 1 行確認（大王 2026-10-12・草稿 KukGn7kJQTX2MVVCRGaGDs ①: 誤って押して書いた内容を消さない） */
  const [rescanAsk, setRescanAsk] = useState(false);
  /** 住所を頼む頁。CONFIRM＝主釦から（「次回にする」でそのまま署名へ）／PICKER＝選択器の「とばす」から（確認頁へ戻る） */
  const [addressRemind, setAddressRemind] = useState<'CONFIRM' | 'PICKER' | null>(null);
  /** いま開いている行。null = 一覧の姿 */
  // 行は内容に合わせて伸びる。長文・低い Safari 窓は FaceLayout の主部だけスクロールする。
  // 法人は取引先の帯が 1 段多い。釦は 56px を割らない（裁定 5-4・#946 Codex 審査）—— 詰めるのは行の上下の余白だけ
  const fit = { padY: companySummary ? 4 : 8, editH: companySummary ? 56 : 64 };
  // 主档に住所がある客には頼まない（「お店に登録があります」）。申告には「空のまま進んだ」印だけが付く
  const gate = counterProfileGate({ name, address, phone, age, declaration, plate, addressSkipped: addressSkipped || addressNotice === 'ON_FILE',
    strict, idName, released, addressOnFile: addressNotice === 'ON_FILE' });
  const fixes = new Set(gate.fix);
  /* 買取の厳しい便で電話・住所が欠けたまま（PC のタブの角標・20 秒で赤・第②便）。出口は今まで通り PC の放行 */
  const contactMissing = strict && (fixes.has('phone') || fixes.has('address'));
  useEffect(() => {
    emitCounterTabletSignal({ kind: 'contactMissing', missing: contactMissing });
  }, [contactMissing]);
  useEffect(() => () => { emitCounterTabletSignal({ kind: 'contactMissing', missing: false }); }, []);
  /* 厳格な便では客の「とばす」口を出さない（電話の鍵盤＝下の PhonePad・住所の選択器・住所を頼む頁）。出口は PC の放行 */
  const skipAddress = strict ? undefined : onSkipAddress;
  const canGo = gate.canGo;
  /** 登録番号の块で客がまだどちらも選んでいない（「違います」が出口なので営業は止まらない） */
  const invoicePending = counterInvoiceAnswerPending(onInvoiceAnswer ? invoiceConfirm : null, invoiceAnswer);
  const [editing, setEditing] = useState<CounterProfileEditableKind | null>(null);
  const [padOpen, setPadOpen] = useState(false);
  const [phoneTarget, setPhoneTarget] = useState<'DRIVER' | 'COMPANY'>('DRIVER');
  /* 頁ごとの案内の声（大王 2026-10-16）。判断は utils/counterPageCue.ts */
  // 🔴 次の客が来た最初の 1 描画は宿主の頁がまだ前の客の確認頁のまま —— 新しい受付番号で
  //    p10/p15 を鳴らすと到着の挨拶を切る（宿主の useCounterPageVoice と同じ門。使用統計の頁も同じ）
  // 赤い枠を一度でも見せた受付は、全部直った瞬間に「この内容で進む」を促す（p10_done・大王 2026-10-17）
  const [missingSeenFor, setMissingSeenFor] = useState<string | null>(null);
  useEffect(() => {
    if (!canGo && !voiceSuspended) setMissingSeenFor(sessionId);
  }, [canGo, voiceSuspended, sessionId]);
  const profileCueInput: CounterProfileCueInput = {
    notMeAsk: notMeAsk && Boolean(onNotMe), rescanAsk: rescanAsk && Boolean(onBack), editing, phonePadOpen: padOpen,
    corporate: Boolean(companySummary), name, canGo, fix: gate.fix, nameMismatch: gate.nameMismatch != null,
    hadMissing: missingSeenFor === sessionId, fromIdDoc: Boolean(fromIdDoc), scannedHere: idScannedHere, confirmReady: registrationCanConfirm, noIdNeeded,
  };
  useCounterPageVoice(voiceSuspended ? null : counterProfileCue(profileCueInput), sessionId);
  // 使用統計の頁（確認頁の内側の持ち場・大王 2026-10-18）。判断は utils/counterUxPage.ts
  useCounterUxPage('inner', voiceSuspended ? null : counterProfileUxPage(profileCueInput), sessionId);
  /** いま開いている子の層（「戻る」がまずこれを閉じる・utils/counterBack.ts） */
  const profileLayer: CounterOpenLayer = padOpen ? 'phonePad' : null;
  const [draft, setDraft] = useState('');
  const [addressPickerOpen, setAddressPickerOpen] = useState(false);
  const addressEditorEpoch = useRef(0);
  const addressEditorReceipt = useRef(sessionId);
  const liveAddressReceipt = useRef(sessionId);
  liveAddressReceipt.current = sessionId;
  useLayoutEffect(() => {
    if (addressEditorReceipt.current === sessionId) return;
    addressEditorReceipt.current = sessionId;
    addressEditorEpoch.current += 1;
    setAddressPickerOpen(false);
    if (editing === 'address') { setEditing(null); setDraft(''); }
  }, [sessionId, editing]);

  // 必須項目の判定と表示は同じ純関数に寄せる。職業は iPad では収集しない。

  /**
   * 🔴 <b>客が手を動かすべき行を、必ず目の前に出す</b>（実測 2026-09-16）。
   *
   * <p>1024×<b>663</b>（アドレスバーの在る Safari のタブで開いた横置き）では、
   * 住所が 2 行に折れた既定構成で主役の予算が足りず、
   * <b>3 行目「お電話番号」が 0%</b> ＝ 行ごと画面の外だった。
   * 画面は「お電話番号をご入力ください」と言い、進む釦は灰色、<b>入口は見えない</b>。</p>
   *
   * <p>本来の直し方は<b>全画面で起動すること</b>（`index.html` の
   * `apple-mobile-web-app-capable`。768px なら 3 行とも入るのは実測済み）。
   * ただし「ただの Safari のタブで開かれた日」に黙って壊れる形を残さない ——
   * <b>空いている最初の行へ箱をスクロールさせる</b>。
   * 名前と住所は既に正しいので、見えなくなっても客は困らない。</p>
   *
   * <p>⚠️ <b>客の指を邪魔しない</b>: 走らせるのは「どの行が埋まっていないか」が
   * 変わった瞬間だけ（`blocking` が依存）。客が自分でスクロールしている最中には動かない。
   * `block:'nearest'` なので、既に見えていれば 1px も動かない。</p>
   */
  const blocking = gate.blocking;
  useEffect(() => {
    if (!blocking || editing) return;
    const row = document.querySelector(`[data-testid="counter-row-${blocking}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
    // 未入力欄が変わったとき、または編集から戻ったときだけ、必要な欄を目の前へ運ぶ。
  }, [blocking, editing, fit.padY, fit.editH]);

  const openEditor = (row: CounterProfileEditableKind) => {
    setDraft(row === 'name' ? name : row === 'address' ? address : age);
    // 2026-10-16 大王草稿 v2: 住所の修正は確認頁の上に出るカード。開いた瞬間が郵便番号の数字盤。
    // 今の住所を一部だけ直す（09-30 部分訂正）はカードの中の副の釦から（機能は減らさない）
    if (row === 'address') { addressEditorEpoch.current += 1; setAddressPickerOpen(true); }
    setPadOpen(false);
    setEditing(row);
  };
  const saveEditor = () => {
    if (editing === 'name') onChangeName(draft);
    if (editing === 'address') {
      if (!draft.trim() || liveAddressReceipt.current !== sessionId) return;
      addressEditorEpoch.current += 1;
      setAddressPickerOpen(false);
      onChangeAddress(draft);
    }
    // 年齢は数字だけ・1〜120（空は「とばす」）。決定釦は範囲外では押せない
    if (editing === 'age') onChangeAge?.(validateCounterAge(draft).value);
    setEditing(null);
  };

  let editor: ReactNode = null;
  let addressCard: ReactNode = null;
  if (editing === 'address') {
    const addressEpoch = addressEditorEpoch.current;
    const closeCard = () => { addressEditorEpoch.current += 1; setAddressPickerOpen(false); setEditing(null); };
    addressCard = addressPickerOpen ? (
      /* 新住所は従来の選択器で組み立てる。原住所を推測して分解しない。 */
      <AddressPicker
        api={counterPostalApi}
        t={t}
        initial={{}}
        onDone={(composed) => {
          if (liveAddressReceipt.current !== sessionId || addressEditorEpoch.current !== addressEpoch) return;
          addressEditorEpoch.current += 1;
          onChangeAddress(composed); setAddressPickerOpen(false); setEditing(null);
        }}
        onCancel={() => {
          if (liveAddressReceipt.current !== sessionId || addressEditorEpoch.current !== addressEpoch) return;
          closeCard();
        }}
        onSkip={skipAddress && !address.trim() ? () => setAddressRemind('PICKER') : undefined}
        onPartialEdit={address.trim() ? () => { addressEditorEpoch.current += 1; setDraft(address); setAddressPickerOpen(false); } : undefined}
      />
    ) : (
      /* 部分訂正（09-30）: 表示された住所の違うところだけ直す。明示採用するまで親へ送らない */
      <div className="flex h-full min-h-0 flex-col gap-4" data-testid="counter-address-partial">
        <div className="flex shrink-0 items-center gap-3">
          <h2 className="min-w-0 flex-1 text-3xl font-bold text-slate-900">{t('counterTablet.address.label')}</h2>
          <button type="button" onClick={closeCard}
            className="counter-press min-h-[56px] w-32 shrink-0 rounded-2xl border-2 border-slate-300 bg-white text-xl font-semibold text-slate-700"
            data-testid="counter-edit-cancel">{t('counterTablet.address.close')}</button>
        </div>
        <p className="text-xl text-slate-600">{t('counterTablet.address.editHint')}</p>
        <textarea
          value={draft}
          onChange={event => setDraft(event.target.value)}
          rows={3}
          inputMode="text"
          autoComplete="street-address"
          spellCheck={false}
          lang="ja"
          aria-label={t('counterTablet.address.label')}
          className="w-full rounded-2xl border-[3px] border-blue-600 bg-white p-4 text-3xl leading-relaxed text-slate-900 ring-4 ring-blue-100"
          style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a', WebkitTextFillColor: '#0f172a' }}
          data-testid="counter-address-edit-input"
        />
        <div className="flex-1" />
        <div className="flex shrink-0 gap-3">
          <button type="button" onClick={() => { addressEditorEpoch.current += 1; setAddressPickerOpen(true); }}
            className="counter-press min-h-[64px] flex-1 rounded-2xl border-2 border-slate-300 bg-white text-2xl font-semibold text-slate-700"
            data-testid="counter-address-choose-new">{t('counterTablet.address.chooseNew')}</button>
          <button type="button" onClick={saveEditor} disabled={!draft.trim()}
            className="counter-press min-h-[64px] flex-1 rounded-2xl bg-blue-600 text-2xl font-bold text-white disabled:bg-neutral-200 disabled:text-neutral-500"
            data-testid="counter-edit-save">{t('counterTablet.address.adopt')}</button>
        </div>
      </div>
    );
  } else if (editing) {
    // 2026-09-29裁定: 1項目だけを整頁で編集し、完了／戻るで確認頁へ帰る。
    const isName = editing === 'name';
    const labels = profileEditorLabels(editing);
    editor = isName ? <NameHandwritingEditor key={nameEditRevision} sessionId={sessionId} currentName={name}
      onAdopt={value => { onChangeName(value); setEditing(null); }} onBack={() => setEditing(null)} /> : (
      <FaceLayout
        key={`profile-edit-${editing}`}
        /* 🔴 この頁だけ主役を縮ませない（2026-09-16）。ソフトキーボードが出ると
           柱の持ち分は約 343px、この頁の固定分は 356px —— 差を主役が吸うと
           入力欄（92px / 住所は 183px）が 0px になって<b>いま打っている欄が消える</b>。
           主役を content 以上に保ち、はみ出す 13px は柱を縦へ流して iOS に寄せさせる。 */
        mainShrink={false}
        title={t(labels.titleKey)}
        /* 🔴 <b>客が歩く面は 4 枚ではなく 5 枚</b>（2026-09-16）。この修正頁だけ `subtitle` を
           渡しておらず、副文ブロックごと消えて主役の開始位置が他の 4 枚より 44px 上にあった。
           鍵は増やさず `profile.enterHint`（『ご記入をお願いします』）を流用する。 */
        subtitle={t('counterTablet.profile.enterHint')}
        main={<AgeKeypad value={draft} onChange={setDraft} />}
        aside={
          <>
            <FacePrimary onClick={saveEditor} disabled={!validateCounterAge(draft).ok} testId="counter-edit-save">
              {t('counterTablet.confirm.save')}
            </FacePrimary>
            <FaceBack onClick={() => setEditing(null)} testId="counter-edit-cancel">
              {t('counterTablet.back')}
            </FaceBack>
          </>
        }
      />
    );
  }

  const activeField = editing ?? (padOpen ? 'phone' : null);
  const profileEditingDisabled = registrationBusy || (!registrationCanConfirm && !companyPending);
  /* ③ 印刷済み: 内容を変える入口だけ灰色にする（隠さない・A 案）。進む釦は profileEditingDisabled のまま —— 押せる */
  const printedLock = resignNotice.kind === 'printed';
  const editLocked = profileEditingDisabled || printedLock;
  const changedFields = new Set<CounterResignField>(resignNotice.kind === 'edited' ? resignNotice.fields : []);
  /* T2b: 住所を「とばす」前に一度だけ強く頼む（草稿 v3.2 ②の提醒屏）。右下の青は「いま入力する」、
     とばす口は左下の橙の点線「次回にする」—— 電話の頁と向きが逆なのは意図（大王が住所だけ着重提醒を求めた） */
  if (addressRemind && skipAddress) {
    const from = addressRemind;
    return (
      <div className="h-full min-h-0 w-full" data-testid="counter-address-remind">
        <FaceLayout
          key="profile-address-remind"
          title={t('counterTablet.address.label')}
          subtitle={t('counterTablet.address.remindReason')}
          main={
            <p className="w-full rounded-2xl border-2 border-amber-400 bg-amber-50 p-6 text-3xl font-bold leading-snug text-amber-900"
              data-testid="counter-address-remind-main">{t(addressNotice === 'FIRM' ? 'counterTablet.address.notRegisteredMain' : 'counterTablet.address.remindMain')}</p>
          }
          aside={
            <FaceActions
              primary={<FacePrimary testId="counter-address-remind-now" onClick={() => {
                setAddressRemind(null);
                if (from === 'CONFIRM') openEditor('address');
              }}>{t('counterTablet.address.remindNow')}</FacePrimary>}
              back={<button type="button" data-testid="counter-address-remind-later"
                className="counter-press h-full min-h-[56px] w-full rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 px-3 text-xl font-bold text-amber-800"
                onClick={() => {
                  setAddressRemind(null);
                  skipAddress();
                  if (from === 'CONFIRM') onConfirm();
                  else { addressEditorEpoch.current += 1; setAddressPickerOpen(false); setEditing(null); }
                }}>{t('counterTablet.address.remindLater')}</button>}
            />
          }
        />
      </div>
    );
  }
  if (editor) return <div className="h-full min-h-0 w-full" data-testid="counter-profile-editor">{editor}</div>;
  /* 「私ではありません」は押し間違いで受付が終わらないよう、確認の頁を 1 枚挟む（草稿 v3.2 第六節） */
  if (rescanAsk && onBack) return (
    <div className="h-full min-h-0 w-full" data-testid="counter-rescan-ask">
      <FaceLayout
        key="profile-rescan-ask"
        title={t('counterTablet.rescan.title')}
        subtitle={t('counterTablet.rescan.notice')}
        main={<div className="py-4" />}
        aside={
          <FaceActions
            primary={<FacePrimary cue={false} onClick={() => { setRescanAsk(false); onBack(); }} testId="counter-rescan-yes">{t('counterTablet.rescan.yes')}</FacePrimary>}
            back={<FaceBack onClick={() => setRescanAsk(false)} testId="counter-rescan-no">{t('counterTablet.rescan.no')}</FaceBack>}
          />
        }
      />
    </div>
  );
  if (notMeAsk && onNotMe) return (
    <div className="h-full min-h-0 w-full" data-testid="counter-not-me-ask">
      <FaceLayout
        key="profile-not-me"
        title={t('counterTablet.notMe.title')}
        subtitle={t('counterTablet.notMe.question')}
        main={
          <div className="flex w-full flex-col items-center gap-6 py-4">
            <p className="text-5xl font-bold" data-testid="counter-not-me-name">{name}</p>
            <p className="text-2xl text-neutral-700">{t('counterTablet.notMe.notice')}</p>
          </div>
        }
        aside={
          <FaceActions
            primary={<FacePrimary cue={false} onClick={() => { setNotMeAsk(false); onNotMe(); }} testId="counter-not-me-confirm">{t('counterTablet.notMe.confirm')}</FacePrimary>}
            back={<FaceBack onClick={() => setNotMeAsk(false)} testId="counter-not-me-back">{t('counterTablet.notMe.back')}</FaceBack>}
          />
        }
      />
    </div>
  );
  const nameHint = counterNameHint(name, nameEdited);
  /* 確認頁は 1 項目 1 行・見出しの行に小さい種別の切替（法人＝D 草稿 v1 案B／個人＝版4「车牌降一行」・どちらも 10-18 大王）。
     個人は行と字を一段大きく、ナンバーは一覧の上の灰色の 1 行へ降ろす */
  const corpRows = Boolean(companySummary);
  const large = !corpRows;
  // 申告の道は年齢の行が出て 4 行になる。104px のままだと 1024×744 で電話の行が枠の下で切れる（大王 2026-11-27）
  const tightRows = large && declaration;
  const kindOptions = onPickRegistrationKind ? (
            <div className="flex shrink-0 gap-2" data-testid="counter-kind-options">
              {(['INDIVIDUAL', 'CORPORATE', 'SOLE_PROPRIETOR'] as const).map(kind => {
                const labelKey = kind === 'INDIVIDUAL' ? 'counterTablet.kind.individual' : kind === 'CORPORATE' ? 'counterTablet.kind.corporate' : 'counterTablet.kind.soleProprietor';
                return <button key={kind} type="button" disabled={registrationBusy || printedLock}
                  aria-pressed={registrationKind === kind} data-testid={`counter-kind-${kind}`}
                  className={`counter-press rounded-2xl border-2 font-bold min-h-[56px] px-4 text-xl ${registrationKind === kind
                    // 印刷後に全部灰色だと元の選択が判らない（D #855 複量）—— 選んだ 1 つは淡い青で残す
                    ? 'border-blue-600 bg-blue-50 text-blue-700 disabled:border-blue-200 disabled:bg-blue-50 disabled:text-blue-300' : `border-neutral-300 ${DISABLED_LOOK}`}`}
                  onClick={() => { setEditing(null); setPadOpen(false); onPickRegistrationKind(kind); }}>{t(labelKey)}</button>;
              })}
            </div>
  ) : null;
  /* 3-9: 見出しを客の名前にする（草稿画面①）。法人・署名し直しの帯・名前が無い・長すぎる便は今までの見出し。
     行の高さは個人の便ならどちらの見出しでも同じ（裁定 111・名前が入っても下の行を動かさない） */
  const corporateProfile = registrationKind === 'CORPORATE' || Boolean(companySummary) || companyPending;
  const nameTitleText = t('counterTablet.profile.nameTitle', { name: name.trim() });
  const nameTitle = profileUsesNameTitle({ name, resignNotice, corporate: corporateProfile }) ? profileTitleFit(name, locale) : null;
  return (
    <div className="counter-profile-screen relative h-full min-h-0 w-full"
      data-testid="counter-profile-screen" data-active-field={activeField ?? undefined}>
      {/* 住所の修正カード（大王 2026-10-16 草稿 v2）: 確認頁を暗くして上に出し、「この住所にする」／「閉じる」で消える。
          z-10 に留める —— 離席の遮罩（z-20・裁定 28）より上に出さない */}
      {addressCard && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5" data-testid="counter-profile-editor">
          <div role="dialog" aria-modal="true" aria-label={t('counterTablet.address.label')}
            className="h-full max-h-[760px] w-full max-w-[1180px] overflow-y-auto rounded-[20px] bg-white p-5 text-slate-900 shadow-2xl"
            style={{ colorScheme: 'light' }} data-testid="counter-address-card">
            {addressCard}
          </div>
        </div>
      )}
      <div className="h-full min-h-0" hidden={Boolean(profileLayer)}>
      <FaceLayout
        key="profile-list"
        title={nameTitle ? nameTitleText : t('counterTablet.profile.title')}
        titleTestId="counter-profile-title"
        titleStyle={nameTitle ? {
          fontSize: nameTitle.fontPx, lineHeight: 1.2, flexShrink: 1, minWidth: 0, overflowWrap: 'anywhere',
        } : undefined}
        titleRowH={corporateProfile ? undefined : PROFILE_TITLE_ROW_PX}
        titleAside={kindOptions ?? undefined}
        // 🔴 「取っていい」は取れるようになった瞬間に言う。前の頁の
        //    「読み取りが終わったらお取りいただけます」は、読み終えた瞬間に画面ごと消える。
        //    免許証の置き忘れは実害（客が戻ってくる・郵送する）なので、ここで言い直す。
        //    ⚠️ 色の付いた箱に入れない —— 箱には内側の余白があるので、この 1 行だけ
        //    文字の左端が下の「お名前」より右へずれて見える（大王:「元素显示不齐」）。
        //    🔴 2026-09-16: <b>証明書から来ていない便にも副文を 1 行置く</b>。
        //    客が「証明書をお持ちでない方」を押して来た経路（＝証明書が読めない日の
        //    正規ルート）では副文が丸ごと消え、副文ブロックごと無くなって
        //    2 枚目の主役の開始位置だけが 44px 上へ跳んでいた ——
        //    <b>証明書を読めた客と読めなかった客で別の版面</b>になっていた。
        //    alert（琥珀・太字）は証明書の取り忘れだけに残す。
        /* 🔴 副文は<b>両方の経路で同じ</b>にした（2026-09-17）。証明書の取り忘れは
           ここではなく主役の先頭の帯が受け持つ（下）—— 副文に入れていた頃は
           text-2xl の 1 行で、実機では誰も気付かなかった（大王の指摘⑤）。 */
        /* 読み取れた名前をその場で返す（版4: 見出しの下の小さい 1 行）。帯（署名し直し・印刷済み）が出ている便は従来の案内 */
        subtitle={nameTitle
          ? <span data-testid="counter-profile-greet" data-returning={greetReturning === true}>
              {t(greetReturning === true ? 'counterTablet.profile.greetReturning' : 'counterTablet.profile.greetFirst')}
            </span>
          : fromIdDoc && resignNotice.kind === 'none' && readName
          ? <span data-testid="counter-read-as">{t('counterTablet.profile.readAs', { name: readName })}</span>
          : t('counterTablet.profile.enterHint')}
        /* 法人: 「以下はご来店者様ご本人の情報です」は副文の右（取引先の帯を 1 行に保つ） */
        subtitleAside={corpRows ? <span className="shrink-0 text-xl text-neutral-600" data-testid="counter-company-person-hint">{t('counterTablet.companySummary.personHint')}</span> : undefined}
        /* 🔴 主役に箱の高さそのものを渡す（②⑤）。行の余白と釦はこの実寸から決まる */
        mainFill
        main={
          <div className="flex min-h-0 w-full flex-col">
            <CounterResignBar notice={resignNotice} />
            {/* 証明書の取り忘れの黄帯（counter-take-back）は 2026-10-16 に廃止（大王 問答卡「对，按这个转开发上线」）。
                合図は署名頁に重ねる 6 秒の覆い＋明細頁の「お忘れ物はありませんか」へ移した（`CounterTakeBack.tsx`）。
                判定（今回この台で読んだ客だけ）は `utils/counterTakeBack.ts`。 */}
            {/* 🔴 個人の確認頁は「今回は証明書…」の席を<b>いつも 40px 空けておく</b>（大王 2026-11-27・D 稿 SH3rsGDV3irvbcfnsK31Sj・裁定 111）。
                出る客も出ない客も下の名簿は同じ位置。法人の頁は取引先の帯が席を持つので従来の 1 行のまま */}
            {corpRows || companyPending
              ? declaration && <p data-no-jump="initial" role="status" className="mb-2 text-xl text-amber-800" data-testid="counter-manual-source">{t('counterIdExit.manualNotice')}</p>
              : (
                <div data-testid="counter-no-id-slot" className="mb-1 flex h-[40px] shrink-0 items-center">
                  {noIdNeeded === 'reused' && (
                    <p data-no-jump="reserved" role="status" data-testid="counter-no-id-needed" className="flex items-center gap-2 text-2xl font-bold text-[#1a7f37]">
                      <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1a7f37] text-xl text-white">✓</span>
                      {t('counterTablet.profile.noIdNeeded')}
                    </p>
                  )}
                  {noIdNeeded !== 'reused' && declaration && (
                    <p data-no-jump="reserved" role="status" data-testid="counter-manual-source" className="text-2xl font-bold text-amber-800">{t('counterTablet.profile.noIdDeclaration')}</p>
                  )}
                </div>
              )}
            {/* 待ち（会社未設定）と取引先の帯は<b>同じ外形</b>（高さ 40px・その場の差し替え・裁定 111）。係員が会社を挂けた瞬間に下の行が跳ねない */}
            {companyPending && <p data-no-jump="replace" role="status" className="mb-1 flex min-h-[40px] shrink-0 items-center rounded-[20px] border border-neutral-200 bg-neutral-50 px-3 text-xl text-neutral-700" data-testid="counter-company-pending">
              {t('counterTablet.companySummary.waitingForStaff')}
            </p>}
            {companySummary && (
              /* 取引先は細い 1 行（草稿 v2 ④）。会社名は先の頁で客が確かめた —— ここは「どの会社の代わりに来たか」を見せるだけ。
                 確かめずに来た便（会社が後から挂かった）だけ、会社の電話と修正をこの行に残す（機能を減らさない） */
              <section data-testid="counter-company-summary" aria-label={t('counterTablet.companySummary.title')}
                className="mb-1 flex min-h-[40px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-[20px] border border-[#d6e6fb] bg-[#f5f9ff] px-3 py-1 text-xl text-neutral-700">
                <span className="counter-company-summary-title">{t('counterCompany.kick')}</span>
                <b className="min-w-0 break-words text-xl text-[#0b1b33]">{companySummary.name}</b>
                {companyConfirmed ? (
                  <span className="ml-auto text-xl font-bold text-[#1a7f37]" data-testid="counter-company-confirmed">{t('counterCompany.confirmed')}</span>
                ) : onChangeCompanyPhone && (
                  <div className="ml-auto flex flex-wrap items-center gap-3">
                    <span className="text-xl">{t('counterTablet.companySummary.phone')}</span>
                    <span className="text-xl font-semibold" data-testid="counter-company-phone">{formatJapanesePhone(companyPhone ?? '') || '—'}</span>
                    <button type="button" disabled={editLocked} className={`counter-press min-h-[56px] rounded-2xl border-2 border-neutral-300 px-4 text-xl font-bold ${DISABLED_LOOK}`}
                      data-testid="counter-company-phone-edit" onClick={() => { setPhoneTarget('COMPANY'); setEditing(null); setPadOpen(true); }}>
                      {t(companyPhone?.trim() ? 'counterTablet.confirm.edit' : 'counterTablet.confirm.enter')}
                    </button>
                  </div>
                )}
              </section>
            )}
            <PlateRow
              disabled={editLocked}
              parts={plate}
              fresh={plateFresh}
              note={plateFresh.length > 0 ? t('counterTablet.plate.syncedByStaff') : null}
            />
            <div data-testid="counter-profile-list" data-layout="rows"
              className="overflow-hidden rounded-[20px] border border-neutral-200 bg-white">
              <div data-testid="counter-profile-identity" className="contents">
                <ProfileRow
                  disabled={editLocked}
                  rowLayout
                  large={large}
                  tight={tightRows}
                  testId="counter-row-name"
                  changed={changedFields.has('name')}
                  kind="name"
                  label={t('counterTablet.name.label')}
                  value={name}
                  hint={nameHint && !strict ? t(nameHint) : null}
                  strict={strict}
                  alert={fixes.has('name') ? {
                    label: gate.nameMismatch ? t('counterTablet.name.mismatch') : t('counterTablet.required'),
                    note: gate.nameMismatch && idName ? t('counterTablet.name.idIs', { name: idName }) : null,
                    action: gate.nameMismatch && idName && onUseIdName
                      ? { label: t('counterTablet.name.useId'), onClick: onUseIdName, testId: 'counter-name-use-id' } : null,
                  } : null}
                  onEdit={() => openEditor('name')}
                  padY={fit.padY}
                  editH={fit.editH}
                />
                <ProfileRow
                  disabled={editLocked}
                  rowLayout
                  large={large}
                  tight={tightRows}
                  testId="counter-row-address"
                  changed={changedFields.has('address')}
                  kind="address"
                  label={t('counterTablet.address.label')}
                  value={address}
                  strict={strict}
                  released={released.address}
                  alert={fixes.has('address') ? { label: t('counterTablet.required') } : null}
                  missingHintKey={addressSkipped ? 'counterTablet.address.skippedHint'
                    : addressNotice === 'FIRM' ? 'counterTablet.address.notRegistered' : 'counterTablet.address.missingHint'}
                  firm={addressNotice === 'FIRM' && !addressSkipped}
                  onFileKey={addressNotice === 'ON_FILE' ? 'counterTablet.address.onFile' : undefined}
                  onEdit={() => openEditor('address')}
                  padY={fit.padY}
                  editH={fit.editH}
                />
                {/* 🔴 年齢は<b>証件を出せない客のときだけ</b>（第④種・便6 段6）。
                    証件を読めた便は生年月日から計算して黙って控える（裁定 22）。 */}
                {declaration && (
                  <>
                    <ProfileRow
                  disabled={editLocked}
                      rowLayout
                      large={large}
                      tight={tightRows}
                      testId="counter-row-age"
                      kind="age"
                      label={t('counterTablet.age.label')}
                      value={age}
                      onEdit={() => openEditor('age')}
                      padY={fit.padY}
                      editH={fit.editH}
                    />
                  </>
                )}
              </div>
              <div data-testid="counter-profile-contact-vehicle" className="contents">
                <ProfileRow
                  disabled={editLocked}
                  rowLayout
                  large={large}
                  tight={tightRows}
                  testId="counter-row-phone"
                  changed={changedFields.has('phone')}
                  kind="phone"
                  label={t('counterTablet.phone.label')}
                  value={phone}
                  strict={strict}
                  released={released.phone}
                  alert={fixes.has('phone') ? { label: t('counterTablet.required') } : null}
                  fixTone={counterFixActionTone('phone', fixes)}
                  /* 3-11: 電話が要る便（strict）だけ、空の『—』の場所に「お電話をお持ちでない方は、係員に…」。
                     電話を持たない客は「とばす」を使えない便なので、係員に言えばよいことだけ伝える（係員を呼ぶ釦は置かない・71-7） */
                  emptyNote={phoneEmptyNoteShown(strict) ? { text: t('counterTablet.phone.noPhoneTellStaff'), testId: 'counter-phone-no-phone-hint' } : null}
                  onEdit={() => { trackCounterUx('TAP', counterPhoneOpenControl(phone)); setPhoneTarget('DRIVER'); setEditing(null); setPadOpen(true); }}
                  padY={fit.padY}
                  editH={fit.editH}
                />
              </div>
            </div>
            {invoiceConfirm && onInvoiceAnswer && (
              <CounterInvoiceConfirmBlock confirm={invoiceConfirm} answer={invoiceAnswer}
                onAnswer={onInvoiceAnswer} disabled={editLocked || registrationBusy} />
            )}
          </div>
        }
        aside={
          <div >
            {/* 🔴 <b>進めない理由は釦そのものに言わせる</b>（実測 2026-09-16）。
                理由を釦の上に 1 行置く形は、aside を 28＋12 ＝ 40px 育てる。その 40px は
                主役の箱から奪われ、実測で<b>3 行目「入力する」が 48%（64px 中 31px）しか
                見えなくなっていた</b> —— 画面は「電話を入れてください」と言い、進む釦は灰色、
                そして<b>入れる入口が見えない</b>。困った客ほど押せない、という逆さまな形。

                釦の文字を差し替えるなら<b>高さは 1px も増えない</b>し、目が最後に通る場所で
                理由を言うという狙いも保たれる。v3.2: 空の電話・年齢は止めない（とばせる）。
                氏名が空のときだけ釦は「お名前を書く」になり、押すと書く頁を開く（灰色にしない）。 */}
            <FaceActions
              /* 左下に 2 つ並ぶとき（証件を読んだ便）だけ広げる。広げすぎると主釦の上の合図が折れる（1024×768 実測） */
              wideBack={!activeField && Boolean(onNotMe && name.trim()) && Boolean(onBack)}
              splitBack={!activeField && Boolean(onNotMe && name.trim()) && Boolean(onBack)}
              primary={
                /* ③ 印刷済み: 中身はもう変えられないので門（必須の欄・氏名を書く）を通さず、明細へ戻るだけ */
                printedLock ? (
                  <FacePrimary onClick={onConfirm} disabled={registrationBusy || Boolean(activeField)} testId="counter-profile-ok" busyLabelKey={registrationBusy && !activeField ? 'counterTablet.busy.saving' : null}>
                    {t('counterTablet.confirm.yes')}
                  </FacePrimary>
                ) :
                /* 🔴 氏名が空のときは灰色にせず「お名前を書く」で書く頁を開く（大王 10-10「姓名必须写」） */
                strict || fixes.has('name') ? (
                  /* 🔴 厳格な便（大王 10-11）: 全部直すまで灰色。釦は「この内容で進む」のまま、上の 1 行に赤で「赤い枠 N か所」。
                     氏名の空は小額の便でも同じ形で止める（10-11「姓名先做成硬必填」） */
                  <FacePrimary onClick={onConfirm}
                    disabled={!canGo || invoicePending || profileEditingDisabled || !registrationCanConfirm || registrationBusy || Boolean(activeField)}
                    testId="counter-profile-ok" busyLabelKey={registrationBusy && !activeField ? 'counterTablet.busy.saving' : null}
                    reason={counterProfileOkReason({ strict: true, canGo, fix: gate.fix, invoicePending,
                      staffPending: !registrationCanConfirm || profileEditingDisabled, transient: registrationBusy || Boolean(activeField) })}>
                    {t('counterTablet.confirm.yes')}
                  </FacePrimary>
                ) : (
                <FacePrimary onClick={gate.writeName ? () => openEditor('name')
                  : gate.remindAddress && skipAddress ? () => setAddressRemind('CONFIRM') : onConfirm}
                  disabled={(!canGo && !gate.writeName) || (!gate.writeName && invoicePending) || profileEditingDisabled || (!gate.writeName && !registrationCanConfirm) || registrationBusy || Boolean(activeField)}
                  testId="counter-profile-ok" busyLabelKey={registrationBusy && !activeField ? 'counterTablet.busy.saving' : null} cueLabelKey={gate.messageKey}
                  reason={gate.writeName ? null : counterProfileOkReason({ strict: false, canGo, fix: gate.fix, invoicePending,
                    staffPending: !registrationCanConfirm || profileEditingDisabled, transient: registrationBusy || Boolean(activeField) })}>
                  {t(gate.messageKey)}
                </FacePrimary>
                )
              }
              back={!activeField ? (
                /* v3.2: 左下は「私ではありません」と「証明書を読み直す」。
                   🔴 読み直しは<b>常駐</b>（大王 2026-10-12「OCR 确认页连个回扫描、重新读扫描的按钮都没有」）—— 証件を読んでいない便でも出す。
                   出さないのは親が onBack を渡さない便（PC が「証件なし」の道を選んだ）だけ。押すと 1 行の確認を挟む */
                (onNotMe && name.trim()) || onBack ? (
                  <div className="flex h-full gap-4">
                    {onNotMe && name.trim() ? (
                      <FaceBack onClick={() => setNotMeAsk(true)} disabled={registrationBusy || printedLock} testId="counter-profile-not-me" arrow={false} framed={Boolean(onBack)}>
                        {t('counter.identity.notMe')}
                      </FaceBack>
                    ) : null}
                    {onBack ? (
                      <FaceBack onClick={() => setRescanAsk(true)} disabled={registrationBusy || printedLock} testId="counter-profile-rescan" arrow={false} framed={Boolean(onNotMe && name.trim())}>
                        {t('counterTablet.profile.rescan')}
                      </FaceBack>
                    ) : null}
                  </div>
                ) : null
              ) : (
                /* 🔴 1 層だけ戻る（utils/counterBack.ts）。鍵盤・面板が開いていれば、それを閉じるだけ —— 頁は戻らない。
                   鍵盤・面板は下から出て、この釦はその上に残る（大王 2026-09-26: 押すと読み取りの頁まで飛んでいた） */
                <FaceBack
                  onClick={() => {
                    if (editing) { setEditing(null); return; }
                    if (counterFaceBack(profileLayer) === 'CLOSE_LAYER') { setPadOpen(false); }
                  }}
                  testId="counter-profile-back"
                >
                  {t('counterTablet.back')}
                </FaceBack>
              )}
            />
            {/* 次回からは証件だけで出る、と一言（Q-20260927-01・大王へ草稿 I）。小さく灰色で、主役の行の高さを奪わない */}
            <p className="mt-2 text-center text-xl text-neutral-600" data-testid="counter-profile-next-time">
              {t('counterTablet.profile.nextTimeHint')}
            </p>
          </div>
        }
      />

      </div>
      {padOpen && (
        <PhonePad
          value={phoneTarget === 'COMPANY' ? companyPhone ?? '' : phone}
          onChange={phoneTarget === 'COMPANY' ? onChangeCompanyPhone ?? (() => undefined) : onChangePhone}
          titleKey={phoneTarget === 'COMPANY' ? 'counterTablet.companySummary.phone' : undefined}
          onClose={() => setPadOpen(false)}
          onSkip={phoneTarget === 'COMPANY' || strict ? undefined : () => { onChangePhone(''); onSkipPhone?.(); setPadOpen(false); }}
        />
      )}
    </div>
  );
}


/**
 * 年齢の大きな数字鍵（草稿 v3.2「数字は一律同じ大きな数字鍵、系統鍵盤を出さない」）。
 * 並びは電話と同じ（左下「全部消す」）。3 桁まで。範囲外（1〜120 以外）は一行で言い、決定釦は親が止める。
 */
function AgeKeypad({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  const digits = (value ?? '').replace(/[^0-9]/g, '');
  // 電話の鍵盤と同じく、描画を待たずに最新の値へ足す（速い連打で桁を落とさない・実ブラウザで 1・2・1 が「1」になった）
  const latest = useRef(digits);
  useLayoutEffect(() => { latest.current = digits; }, [digits]);
  const press = (k: string) => {
    const next = k === 'C' ? '' : k === '⌫' ? latest.current.slice(0, -1) : (latest.current + k).slice(0, 3);
    latest.current = next;
    onChange(next);
  };
  const outOfRange = digits !== '' && !validateCounterAge(digits).ok;
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
      <p className="min-h-[72px] rounded-2xl border-[3px] border-blue-600 bg-white text-center text-5xl font-bold leading-[72px]"
        data-testid="counter-age-value">{digits}</p>
      {outOfRange && <p className="text-2xl font-bold text-amber-700" data-testid="counter-age-range">{t('counterTablet.age.range')}</p>}
      <div className="grid grid-cols-3 gap-3">
        {KEYS.map(k => (
          <button key={k} type="button" onClick={() => press(k)}
            aria-label={k === '⌫' ? t('plateQuick.backspace') : k === 'C' ? t('counterTablet.phone.clearAll') : k}
            className={`counter-press min-h-[72px] rounded-2xl text-4xl font-bold active:bg-blue-100 ${k === '⌫'
              ? 'grid place-items-center bg-slate-200 text-slate-700' : 'border-2 border-neutral-300 bg-slate-50 text-slate-900'}`}
            data-testid={`counter-age-key-${k === '⌫' ? 'back' : k === 'C' ? 'clear' : k}`}>
            {k === 'C' ? <span className="text-2xl text-neutral-600">{t('counterTablet.phone.clearAll')}</span> : k === '⌫' ? <BackspaceIcon className="h-10 w-14" /> : k}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 電話の鍵盤。空文字は「その位置に釦を置かない」印（0 の左） */
/** 電話の鍵盤。左下は「全部消す」（草稿 v3.2・以前は空き） */
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];

/**
 * ご担当者さまの頁（便5・法人の 3 枚目）。
 *
 * <h2>🔴 なぜ会社と分けるのか</h2>
 *
 * <p>法人で確かめる物は 会社 3 項 ＋ 担当者 3 項 ＋ ナンバー ＝ 7 行。1 枚に載せると
 * 字を縮めるか「入力する」を 56px 未満にするしかない（裁定 5-4 と一屏契約に同時に反する）。
 * 大王に草案で確認済み（2026-09-18）—— <b>会社が先、人が後</b>。</p>
 *
 * <p>🔴 <b>必須はお名前だけ</b>（裁定 Q6）。フリガナと生年月日は任意で、空欄でも赤札は出ない
 * （`counterProfileRowFace` が `OPTIONAL_FIELDS` で決める。ここに if を書き足さない）。</p>
 *
 * <p>⚠️ 登録番号（インボイス）は<b>客に入力させない</b>（裁定 17-2）。
 * 一行の案内だけ出して、実際の登録は操作員が国税庁照会で行う ——
 * 13 桁を客に打たせると打ち間違いがそのまま請求書の控除根拠になる。</p>
 */
export function ContactFace({
  name,
  furigana,
  birthDate,
  phone,
  compact,
  onChangeName,
  onChangeFurigana,
  onChangeBirthDate,
  onChangePhone,
  onConfirm,
  onBack,
}: {
  name: string;
  furigana: string;
  /** `YYYY-MM-DD`。空 = 聞いていない（「不明」の字を作らない） */
  birthDate: string;
  phone: string;
  compact?: boolean;
  onChangeName: (v: string) => void;
  onChangeFurigana: (v: string) => void;
  onChangeBirthDate: (v: string) => void;
  onChangePhone: (v: string) => void;
  onConfirm: () => void;
  onBack: (() => void) | null;
}) {
  const { t } = useI18n();
  const [rowsHostRef, rowsBox] = useMeasuredBox();
  const [valueHeights, setValueHeights] = useState<readonly number[]>([]);
  /* eslint-disable-next-line react-hooks/exhaustive-deps --
     ⚠️ 依存配列を置かない。理由は `ProfileFace` の同じ手当てと同一（値の実高は
     余白にも釦にも依らないので堂々巡りにならず、同じ数なら setState は何も起こさない）。 */
  useLayoutEffect(() => {
    const next = [...document.querySelectorAll('[data-testid^="counter-row-contact"][data-testid$="-value"]')]
      .map((el) => Math.round(el.getBoundingClientRect().height));
    setValueHeights((prev) =>
      prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next);
  });
  const measuredFit = fitProfileRows(rowsBox?.height, 4, 0, valueHeights);
  const fit = { ...measuredFit, editH: Math.max(64, measuredFit.editH) };
  const [editing, setEditing] = useState<'contactName' | 'contactFurigana' | 'contactBirthDate' | null>(null);
  const [phonePadOpen, setPhonePadOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const gate = counterContactGate({ contactName: name, furigana, birthDate });

  const openEditor = (row: 'contactName' | 'contactFurigana' | 'contactBirthDate') => {
    setDraft(row === 'contactName' ? name : row === 'contactFurigana' ? furigana : birthDate);
    setPhonePadOpen(false);
    setEditing(row);
  };
  const saveEditor = () => {
    if (editing === 'contactName') onChangeName(draft.trim());
    if (editing === 'contactFurigana') onChangeFurigana(draft.trim());
    if (editing === 'contactBirthDate') onChangeBirthDate(draft.trim());
    setEditing(null);
  };

  let editor: ReactNode = null;
  if (editing) {
    editor = (
      <FaceLayout
        title={t(editing === 'contactName' ? 'counterTablet.contact.name.label'
          : editing === 'contactFurigana' ? 'counterTablet.contact.furigana.label'
          : 'counterTablet.contact.birthDate.label')}
        /* 生年月日は副文を出さない —— 選び器の「入れない」が任意であることを言っている（縦の余裕も要る） */
        subtitle={editing === 'contactFurigana' ? t('counterTablet.contact.furigana.optional') : undefined}
        main={
          /* 🔴 生年月日は「年 → 月 → 日」で選ばせる（草稿 F・大王 2026-09-26 19:3x）。
             iPad の日付ホイールは今日から始まり、1970 年生まれの客は 56 年ぶん回す必要があった。 */
          editing === 'contactBirthDate' ? (
            <BirthDatePicker
              value={draft}
              onChange={setDraft}
              onSkip={() => { onChangeBirthDate(''); setEditing(null); }}
            />
          ) : (
          <input
            autoFocus
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            data-testid={`counter-${editing}-input`}
            className="w-full rounded-2xl border-2 border-neutral-300 px-5 py-4 text-4xl font-bold"
          />
          )
        }
        aside={
          <>
            <FacePrimary
              onClick={saveEditor}
              /* 🔴 任意欄は<b>空のままでも決定できる</b>。必須の氏名だけ空を止める。
                 生年月日は年・月・日が揃うまで押せない —— 入れないときは下の「入れない」（裁定 Q6: 空＝聞いていない） */
              disabled={(editing === 'contactName' || editing === 'contactBirthDate') && draft.trim() === ''}
              testId="counter-contact-save"
            >
              {t('counterTablet.confirm.save')}
            </FacePrimary>

            <FaceBack onClick={() => setEditing(null)} testId="counter-contact-edit-back">
              {t('counterTablet.back')}
            </FaceBack>
          </>
        }
      />
    );
  }

  const activeField = editing ?? (phonePadOpen ? 'contactPhone' : null);
  if (editor) return <div className="h-full min-h-0 w-full" data-testid="counter-contact-editor">{editor}</div>;
  return (
    <div className="counter-profile-screen h-full min-h-0 w-full"
      data-testid="counter-contact-screen" data-active-field={activeField ?? undefined}>
    <div className="h-full min-h-0" hidden={phonePadOpen}>
    <FaceLayout
      title={t('counterTablet.contact.title')}
      main={
        <div ref={rowsHostRef} className="flex h-full min-h-0 flex-col overflow-y-auto">
          <div data-testid="counter-contact-list">
            <ProfileRow
              testId="counter-row-contactName"
              kind="contactName"
              label={t('counterTablet.contact.name.label')}
              value={name}
              onEdit={() => openEditor('contactName')}
              padY={compact ? Math.min(fit.padY, 8) : fit.padY}
              editH={fit.editH}
            />
            <ProfileRow
              testId="counter-row-contactFurigana"
              kind="contactFurigana"
              label={t('counterTablet.contact.furigana.label')}
              value={furigana}
              onEdit={() => openEditor('contactFurigana')}
              padY={compact ? Math.min(fit.padY, 8) : fit.padY}
              editH={fit.editH}
            />
            <ProfileRow
              testId="counter-row-contactBirthDate"
              kind="contactBirthDate"
              label={t('counterTablet.contact.birthDate.label')}
              value={birthDate}
              onEdit={() => openEditor('contactBirthDate')}
              padY={compact ? Math.min(fit.padY, 8) : fit.padY}
              editH={fit.editH}
            />
            <ProfileRow
              testId="counter-row-contactPhone"
              kind="phone"
              label={t('counterTablet.phone.label')}
              value={phone}
              onEdit={() => { setEditing(null); setPhonePadOpen(true); }}
              padY={compact ? Math.min(fit.padY, 8) : fit.padY}
              editH={fit.editH}
            />
          </div>
          {/* 裁定 17-2: 客には打たせない。係員へ言ってもらうだけ */}
          <p className="mt-4 text-xl text-neutral-500" data-testid="counter-contact-invoice-hint">
            <span className="font-bold">{t('counterTablet.contact.invoiceLabel')}</span>
            <span className="ml-3">{t('counterTablet.contact.invoiceHint')}</span>
          </p>
        </div>
      }
      aside={
        <FaceActions
          primary={
            <FacePrimary onClick={onConfirm} disabled={!gate.canGo || Boolean(activeField)} testId="counter-contact-ok">
              {t(gate.messageKey)}
            </FacePrimary>
          }
          back={onBack || activeField ? (
            /* 🔴 1 層だけ戻る（utils/counterBack.ts）。鍵盤が開いていれば、それを閉じるだけ */
            <FaceBack
              onClick={() => {
                if (editing) { setEditing(null); return; }
                if (counterFaceBack(phonePadOpen ? 'phonePad' : null) === 'CLOSE_LAYER') setPhonePadOpen(false);
                else onBack?.();
              }}
              testId="counter-contact-back"
            >
              {t('counterTablet.back')}
            </FaceBack>
          ) : null}
        />
      }
    />
    </div>
    {phonePadOpen && (
      <PhonePad
        value={phone}
        onChange={onChangePhone}
        onClose={() => setPhonePadOpen(false)}
      />
    )}
    </div>
  );
}

/** 携帯電話の頭 3 桁（鍵盤の近道） */
const PHONE_PREFIXES = ['090', '080', '070'] as const;

export function PhonePad({
  value, onChange, onClose, titleKey, onSkip,
}: {
  titleKey?: TranslationKey;
  value: string;
  onChange: (v: string) => void;
  onClose: () => void;
  /** 本人の電話だけ（草稿 v3.2）。「電話がない・とばす」→ 説明の頁 →「このまま進む」で呼ぶ */
  onSkip?: () => void;
}) {
  const { t } = useI18n();
  const [skipAsk, setSkipAsk] = useState(false);
  const check = validateCounterPhone(value);
  /** 灰色の「完了」を押したときの値（押してから 1 字でも変われば一言は消える） */
  const [blockedTapAt, setBlockedTapAt] = useState<string | null>(null);
  const hintKey = counterPhoneHintAfterTap(value, blockedTapAt);
  /**
   * 🔴 <b>鍵盤は「数字の列」だけを触る</b>（③・2026-09-17）。
   *
   * <p>表示には区切りが入る（`080-8888-9999`）が、足し引きの相手は<b>必ず数字だけ</b>。
   * 区切り入りの文字列に対して `slice(0, -1)` を掛けると、⌫ が
   * <b>数字ではなくハイフンを 1 つ消す</b>回が出て、押しても何も減らないように見える。</p>
   */
  const digits = normalizeCounterPhone(value);
  const latestDigits = useRef(digits);
  useLayoutEffect(() => { latestDigits.current = digits; }, [digits]);
  // 時間で連打を捨てない。同じ数字を続けて押す客もいるので、互換 click だけを除く。
  const activePointers = useRef(new Set<number>());
  const pendingCompatibleClick = useRef(new Set<string>());
  // G1（裁定 185）: 鍵盤で打って携帯 11 桁になったら「決定」なしで戻る。開いた時点で埋まっていた番号では閉じない
  const [typed, setTyped] = useState(false);
  const pressDigit = (key: string) => {
    const next = key === 'C' ? '' : key === '⌫' ? latestDigits.current.slice(0, -1) : latestDigits.current + key;
    latestDigits.current = next;
    setTyped(true);
    onChange(next);
  };
  const autoDone = typed && !skipAsk && counterPhoneAutoDone(digits);
  const latestClose = useRef(onClose);
  useLayoutEffect(() => { latestClose.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!autoDone) return;
    const timer = window.setTimeout(() => latestClose.current(), PHONE_AUTO_DONE_MS);
    return () => window.clearTimeout(timer);
  }, [autoDone, digits]);
  /* 削除キーの長押し: 0.5 秒後から 0.1 秒ごとに 1 桁ずつ消す（iOS の削除キーと同じ・大王 10-16 D1）。
     離す・取り消し・捕捉を失う・閉じるで必ず止める */
  const repeatTimer = useRef<number | null>(null);
  const stopRepeat = () => {
    if (repeatTimer.current !== null) { window.clearTimeout(repeatTimer.current); window.clearInterval(repeatTimer.current); repeatTimer.current = null; }
  };
  useEffect(() => stopRepeat, []);
  const startRepeat = () => {
    stopRepeat();
    repeatTimer.current = window.setTimeout(() => {
      repeatTimer.current = window.setInterval(() => {
        if (!latestDigits.current) { stopRepeat(); return; }
        pressDigit('⌫');
      }, REPEAT_PRESS_INTERVAL_MS);
    }, REPEAT_PRESS_DELAY_MS);
  };
  if (skipAsk && onSkip) return (
    /* 「とばす」の後で何が起きるかを言い、出口を 2 つ置く（草稿 v3.2 ③）。z は鍵盤と同じ */
    <div className="fixed inset-x-0 bottom-0 top-[var(--counter-header-h,0px)] z-10 flex flex-col gap-6 overflow-y-auto bg-white px-4 pb-6 pt-6 sm:px-6"
      data-testid="counter-phone-pad">
      <p className="mx-auto w-full max-w-[720px] text-xl font-bold text-neutral-700">{t(titleKey ?? 'counterTablet.phone.label')}</p>
      <p className="mx-auto w-full max-w-[720px] rounded-2xl border-2 border-amber-400 bg-amber-50 p-5 text-2xl font-bold text-amber-900"
        data-testid="counter-phone-skip-notice">{t('counterTablet.phone.skipNotice')}</p>
      <p className="mx-auto w-full max-w-[720px] text-xl text-neutral-700">{t('counterTablet.phone.skipLater')}</p>
      <div className="mx-auto mt-auto w-full max-w-[720px]">
        <FaceActions
          primary={<FacePrimary cue={false} onClick={onSkip} testId="counter-phone-skip-go">{t('counterTablet.phone.skipGo')}</FacePrimary>}
          back={<FaceBack onClick={() => setSkipAsk(false)} testId="counter-phone-skip-back">{t('counterTablet.phone.skipBack')}</FaceBack>}
        />
      </div>
    </div>
  );
  return (
    // ⚠️ z-10。席を離れたときの覆い（z-20）より下に置く —— 覆いの上に鍵盤が出ると、
    //    次の客に前の客の番号が見える
    <div
      /* 2026-09-29: 縦横とも全画面。低い窓では鍵盤内を流し、戻る口を残す。 */
      className="fixed inset-x-0 bottom-0 top-[var(--counter-header-h,0px)] z-10 overflow-y-auto overscroll-contain bg-white px-4 pb-6 pt-4 sm:px-6"
      data-testid="counter-phone-pad"
    >

      {/* 🔴 <b>鍵盤に戻る口を置く</b>（2026-09-16）。それまで閉じる道は「完了」1 つだけで、
          しかも `disabled={!check.ok}`（10〜11 桁でなければ押せない）。背景の覆いも無く、
          鍵盤は `fixed bottom-0` で 横置き 768px の画面の <b>y=212 から下を全部覆う</b> ——
          柱の最下の「係員を呼ぶ」も電話のエラー文も鍵盤の裏。電話を持たない客・
          間違って「入力する」を押した客は、<b>進むことも戻ることも係員を呼ぶこともできなかった</b>
          （契約の最重要条件と `guard-must-offer-an-exit` に正面から反する）。
          ⚠️ 打ちかけの値は<b>捨てない</b>（`phone` に残る）——
          桁が足りなければ確認頁の赤字が理由を言う。
          ⚠️ 背景の押下では閉じない（誤爆で鍵盤が消えるほうが客は混乱する）。 */}
      <div className="mx-auto flex w-full max-w-[720px] items-center justify-between gap-3">
        <p className="text-xl font-bold text-neutral-700">{t(titleKey ?? 'counterTablet.phone.label')}</p>
        <button
          type="button"
          onClick={onClose}
          className="counter-press min-h-[56px] shrink-0 rounded-2xl px-4 text-xl text-neutral-500"
          data-testid="counter-phone-back"
        >
          {t('counterTablet.back')}
        </button>
      </div>
        {/* 番号は鍵盤と同じ幅で左揃え。狭い画面でも戻る釦に幅を奪われない。 */}
        <div className="relative mx-auto w-full max-w-[720px]">
        <p
          className="min-h-[56px] w-full break-all text-left text-[clamp(1.5rem,4vw,3rem)] font-bold leading-tight tracking-wide"
          data-testid="counter-phone-value"
        >
          {/* 🔴 打っている最中も区切りが入る（③・大王の指摘 2026-09-17:
              `08088889999` → `080-8888-9999`）。桁が揃うまでは数字がそのまま並び、
              10 桁目・11 桁目が入った瞬間に区切りが現れる —— 途中で行ったり来たりしない。 */}
          {formatJapanesePhone(digits)
            || <span className="text-neutral-300">{t('counterTablet.phone.placeholder')}</span>}
        </p>
        {/* 携帯の頭 3 桁を 1 回で（大王 2026-12-21・12 押しが 10 押し）。空のときだけ番号の行の右端に浮かべる —— 行を足さないので
            鍵の高さも 1 画面の収まりも変わらない（裁定 111・counterPhonePadFit.ts）。会社の電話には出さない（市外局番が多い） */}
        {!titleKey && digits === '' && (
          <div className="absolute inset-y-0 right-0 flex items-center gap-2" role="group" aria-label={t('counterTablet.phone.prefixes')} data-testid="counter-phone-prefixes">
            {PHONE_PREFIXES.map(prefix => (
              <button key={prefix} type="button" data-testid={`counter-phone-prefix-${prefix}`}
                onClick={() => { if (latestDigits.current === '') pressDigit(prefix); }}
                className="counter-press h-[52px] w-16 rounded-2xl border-2 border-[#0071e3] bg-white text-xl font-bold tabular-nums text-[#0071e3] sm:w-24 sm:text-2xl">
                {prefix}
              </button>
            ))}
          </div>
        )}
        </div>
      {/* 横置きでは幅を使い、低い窓ではキー高を縮める。画面全体のスクロールは残す。 */}
      <div className="mx-auto mt-3 grid w-full max-w-[720px] grid-cols-3 gap-3" data-testid="counter-phone-keys">
        {KEYS.map((k, i) =>
          k === '' ? (
            <span key={`sp-${i}`} />
          ) : (
            <button
              key={k}
              type="button"
              onPointerDown={event => {
                if (event.pointerType === 'mouse') { pendingCompatibleClick.current.delete(k); return; }
                if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
                event.preventDefault();
                if (activePointers.current.has(event.pointerId)) return;
                activePointers.current.add(event.pointerId);
                pendingCompatibleClick.current.add(k);
                // 指がキーの外へ動いても up/cancel を受け、次の押下を止めない。
                try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* 合成イベントは捕捉できない */ }
                pressDigit(k);
                if (k === '⌫') startRepeat();
              }}
              onPointerUp={event => { activePointers.current.delete(event.pointerId); stopRepeat(); }}
              onPointerCancel={event => { activePointers.current.delete(event.pointerId); stopRepeat(); }}
              onLostPointerCapture={event => { activePointers.current.delete(event.pointerId); stopRepeat(); }}
              /* 捕捉中は指が外へ出ても leave が来ない（Pointer Events 仕様）ので、座標で外れを見て連続削除だけ止める */
              onPointerMove={k === '⌫' ? event => {
                const r = event.currentTarget.getBoundingClientRect();
                if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) stopRepeat();
              } : undefined}
              onContextMenu={k === '⌫' ? event => event.preventDefault() : undefined}
              onClick={event => {
                const pointerType = 'pointerType' in event.nativeEvent ? event.nativeEvent.pointerType : undefined;
                if (pointerType === 'touch' || pointerType === 'pen'
                  || (event.detail > 0 && pendingCompatibleClick.current.has(k))) {
                  pendingCompatibleClick.current.delete(k);
                  event.preventDefault(); return;
                }
                // キーボード（detail=0）とマウスは既存 button の click をそのまま使う。
                pendingCompatibleClick.current.delete(k);
                pressDigit(k);
              }}
              aria-label={k === '⌫' ? t('plateQuick.backspace') : k === 'C' ? t('counterTablet.phone.clearAll') : k}
              /* 動く当たりを作らない。touch-action は数字キーだけに限定する。 */
              /* 削除キーは D1（大王 10-16）: 薄い灰の地に塗りの札・字は無し（読み上げ名は aria-label） */
              /* 精修 v2 ③: 数字 30px・機能の鍵（全部消す・⌫）は浅い灰の地で数字と見分ける。高さは 72 を割らない（主釦と同じ） */
              className={`rounded-2xl text-3xl font-bold active:bg-blue-100 ${k === '⌫'
                ? 'grid place-items-center bg-slate-200 text-slate-700 active:bg-slate-300'
                : k === 'C' ? 'border-2 border-neutral-300 bg-slate-100 text-slate-700 active:bg-slate-200'
                : 'border-2 border-neutral-300 bg-white text-slate-900'}`}
              style={{ minHeight: phonePadKeyMinHeight(Boolean(onSkip)), touchAction: 'none', transform: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}
              data-testid={`counter-phone-key-${k === '⌫' ? 'back' : k === 'C' ? 'clear' : k}`}
            >
              {k === '⌫' ? <BackspaceIcon className="h-11 w-16" />
                : k === 'C' ? <span className="text-2xl font-bold text-neutral-600">{t('counterTablet.phone.clearAll')}</span> : k}
            </button>
          )
        )}
      </div>
      {/* 本人の電話の鍵盤だけ「携帯電話も可」を添える（確認頁の行は v3.2 で「未入力・なくても進めます」に替えた） */}
      {onSkip && <p data-no-jump="initial" className="mx-auto mt-3 w-full max-w-[720px] text-xl text-neutral-600" data-testid="counter-phone-entry-hint">{t('counterTablet.phone.entryHint')}</p>}
      {/* 携帯の桁が足りないときだけ一行で頼む（止めない・草稿 v3.2） */}
      <ReservedSlot heightClass="h-11">{autoDone ? (
        <p data-no-jump="reserved" className="mx-auto mt-3 w-full max-w-[720px] text-2xl font-bold text-emerald-700" data-testid="counter-phone-auto-done">
          {t('counterTablet.phone.autoDone', { no: formatJapanesePhone(digits) })}
        </p>
      ) : hintKey && (
        <p data-no-jump="reserved" className="mx-auto mt-3 w-full max-w-[720px] text-2xl font-bold text-amber-700" data-testid="counter-phone-hint">
          {t(hintKey)}
        </p>
      )}</ReservedSlot>
      {/* 完了の条件・戻る際の入力保持は従来どおり。とばす口は本人の電話だけ（橙の点線・草稿 v3.2） */}
      {/* 上の間は mt-3（1 画面に収める内訳は utils/counterPhonePadFit.ts・11-12 本番 iPad で 88px はみ出していた） */}
      <div className="mx-auto mt-3 flex h-[72px] w-full max-w-[720px] gap-3">
        {onSkip && (
          <button type="button" onClick={() => setSkipAsk(true)} data-testid="counter-phone-skip"
            className="counter-press h-full shrink-0 rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 px-5 text-xl font-bold text-amber-800">
            {t('counterTablet.phone.skip')}
          </button>
        )}
        {/* 灰色のまま押されたら予約の行で理由を言う（押せない釦は click を受けないので外側で拾う・3-14） */}
        <div className="min-w-0 flex-1" onPointerDownCapture={() => { if (!check.ok) setBlockedTapAt(value); }}>
          <FacePrimary onClick={onClose} disabled={!check.ok} testId="counter-phone-done">
            {t('counterTablet.phone.done')}
          </FacePrimary>
        </div>
      </div>
    </div>
  );
}

/* ══════════════════ ⑥ お取引の内容 ══════════════════ */

/**
 * 明細を待っている間の<b>表の骨格</b>（裁定 71-10）。
 *
 * <p>🔴 空の表でも回る輪でもなく、<b>実の表頭 ＋ 灰の帯 3 行 ＋ 合計の帯</b>。
 * 客は「ここに表が出る」と判り、数字が入っても<b>版面が 1px も動かない</b>
 * （実測 2026-09-20: 帯のときも数字のときも表頭・行・合計帯・釦の位置が同じ）。</p>
 *
 * <p>⚠️ 帯の幅は<b>わざと不揃い</b>。全部同じ幅にすると表ではなく縞模様に見える。</p>
 */
const SKELETON_ROWS: ReadonlyArray<readonly string[]> = [
  ['46%', '3.4em', '2.8em', '4.2em'],
  ['62%', '2.6em', '2.4em', '3.6em'],
  ['30%', '3em', '2.6em', '4.6em'],
  ['52%', '3.4em', '2.8em', '4em'],
  ['40%', '2.6em', '2.4em', '3.6em'],
  ['34%', '3em', '2.6em', '4.2em'],
  ['58%', '3.4em', '2.8em', '4.6em'],
];

function SkeletonBar({ width, delayMs }: { width: string; delayMs: number }) {
  return (
    <span
      className="counter-skeleton inline-block h-[1.15em] rounded align-middle"
      style={{ width, animationDelay: `${delayMs}ms` }}
    />
  );
}

/**
 * 表頭 5 列（裁定 232〔仮番〕⑥）。総重量・空車重量・ダスト引・重量引は品名の下へ移した（値も名前も全部出る・裁定 90）。
 * 正味・単価・金額は 2 行で揃える（D 稿の磨き 11-24）: 1 行目＝名前（灰・中字）、2 行目＝単位・税の区分（小さく・薄く）。
 * 「税込／税抜」は単価・金額の 2 行目に書く（①）。2 行目は三か国語とも 12px 固定・縮めない・折らない（D 稿 11-24 改）。
 * 入らない狭い柱だけ単価の単位を外して税の区分を残す（`counterDetailsHeadSub`）。
 * No.・品名は 1 行で上下中央。
 */
function DetailsTableHead({ fit, sale, unit }: { fit: CounterDetailsTableFit; sale: boolean; unit: string }) {
  const { t } = useI18n();
  const th = 'sticky top-0 z-[1] overflow-hidden border-b border-[#e8e8ed] bg-[#fafafc] px-1 py-0 font-medium';
  const tax = t(sale ? 'counterTablet.details.headTaxExcl' : 'counterTablet.details.headTaxIncl');
  const priceSub = unit ? t('counterTablet.details.headUnitTax', { unit: t('counterTablet.details.unitPricePer', { unit }), tax }) : tax;
  /* 2 行の見出し。間の空白は読み上げ・textContent 用（縦並びの flex の中では幅を取らない） */
  const twoLine = (name: string, full: string, short: string, colW: number, pad: number, subTestId?: string, testId?: string) => {
    const sub = counterDetailsHeadSub(full, short, colW, pad);
    return (
      <span className="flex flex-col items-end" data-testid={testId}>
        <span className="whitespace-nowrap text-[14px] leading-[15px]">{name}</span>{sub ? ' ' : null}
        <span className="whitespace-nowrap font-normal leading-[13px] text-[#86868b]"
          style={{ fontSize: `${DETAILS_HEAD_SUB_PX}px`, minHeight: '13px' }} data-testid={subTestId ?? 'counter-details-head-sub'}>{sub}</span>
      </span>
    );
  };
  return (
    <>
      <colgroup>
        <col style={{ width: `${fit.widths.no}px` }} />
        <col />
        <col style={{ width: `${fit.widths.net}px` }} />
        <col style={{ width: `${fit.widths.unit}px` }} />
        <col style={{ width: `${fit.widths.amount}px` }} />
      </colgroup>
      <thead>
        <tr className="text-[14px] text-[#6e6e73]" style={{ height: `${DETAILS_TABLE_HEAD_H}px` }}>
          <th className={`${th} whitespace-nowrap text-center`}>{t('counterTablet.details.no')}</th>
          <th className={`${th} whitespace-nowrap`}>{t('counterTablet.details.productBreakdown')}</th>
          <th className={`${th} text-right`} data-testid="counter-details-head-netWeight">
            {twoLine(t('counterTablet.details.weight'), unit, unit, fit.widths.net, CELL_PAD_X, unit ? 'counter-details-head-unit' : undefined)}
          </th>
          <th className={`${th} text-right`}>{twoLine(t('counterTablet.details.unitPrice'), priceSub, tax, fit.widths.unit, CELL_PAD_X)}</th>
          <th className={`${th} !pr-3 text-right`}>{twoLine(t('counterTablet.details.amount'), tax, tax, fit.widths.amount, AMOUNT_PAD_X, undefined, 'counter-details-tax-note')}</th>
        </tr>
      </thead>
    </>
  );
}

/**
 * 備考と赤字の調整（裁定 232〔仮番〕③・合計区の左半）。入り切らない便は行で切って「全文を見る」—— 全文は DOM に在り、浮き層で読める。
 * 大きさは席に従う（字 17px・狭い高さ 16px）ので、長さで周りは動かない（裁定 111）。
 */
function DetailsRemarksCell({ remarks, adjustment, small }: { remarks?: string; adjustment?: string; small: boolean }) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement | null>(null);
  /* 席の大きさは柱を測った後で変わるので、席が変わるたびに測り直す */
  const [measureHost, hostBox] = useMeasuredBox();
  const setHost = useCallback((el: HTMLDivElement | null) => { hostRef.current = el; measureHost(el); }, [measureHost]);
  const [clipLines, setClipLines] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const lineH = small ? 20 : 22;
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const text = host.firstElementChild?.firstElementChild as HTMLElement | null;
    const room = host.clientHeight - 8;
    // 測れない環境（高さ 0）では切らない
    setClipLines(text && room > 0 && text.scrollHeight > room + 1 ? Math.max(1, Math.floor(room / lineH)) : null);
  }, [remarks, adjustment, lineH, hostBox?.width, hostBox?.height]);
  return (
    <>
      {/* 外＝席（高さの上限）、内＝黄色の札（中身の高さ）。短い備考で空の黄色を広げない */}
      <div ref={setHost} className="min-h-[30px] flex-1 overflow-hidden"
        style={{ fontSize: small ? 16 : 17, lineHeight: `${lineH}px` }} data-testid="counter-details-remarks">
        <div className="relative max-h-full overflow-hidden rounded-[10px] bg-amber-50 px-2.5 py-1 text-amber-900">
        <div className="overflow-hidden whitespace-pre-wrap break-words"
          style={clipLines != null ? { maxHeight: clipLines * lineH } : undefined}>
          {adjustment && <span className="block text-red-700" data-testid="counter-details-adjustment">{adjustment}</span>}
          {remarks && <><b className="mr-2 font-bold">{t('counterTablet.details.remarks')}</b>{remarks}</>}
        </div>
        {clipLines != null && (
          <button type="button" onClick={() => setOpen(true)}
            className="absolute bottom-0.5 right-1.5 min-h-[24px] bg-amber-50 pl-1 text-[15px] font-bold text-[#0071e3] shadow-[-10px_0_8px_#fffbeb]"
            data-testid="counter-details-remarks-full">
            {t('counterTablet.details.remarksFull')}
          </button>
        )}
        </div>
      </div>
      {/* 🔴 body へ出す。合計区は送り直しの入場で counter-face-in（＝重なりの層）を持つので、
          中に置くと確定釦より下に閉じ込められ、釦が透けて押せてしまう */}
      {open && createPortal(
        /* 全画面の浮き層。周りは動かない（裁定 111）。外を押しても閉じる */
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-10" onClick={() => setOpen(false)} role="presentation"
          data-no-jump="float" data-testid="counter-details-remarks-sheet">
          <div className="max-h-full w-full max-w-[680px] overflow-auto rounded-[18px] bg-white px-6 py-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h2 className="mb-2.5 text-xl font-bold">{t('counterTablet.details.remarks')}</h2>
            {adjustment && <p className="whitespace-pre-wrap break-words text-xl leading-normal text-red-700">{adjustment}</p>}
            {remarks && <p className="whitespace-pre-wrap break-words text-xl leading-normal">{remarks}</p>}
            <button type="button" onClick={() => setOpen(false)}
              className="mt-4 min-h-[56px] w-full rounded-[14px] bg-[#0071e3] text-xl font-bold text-white"
              data-testid="counter-details-remarks-close">
              {t('counterTablet.details.remarksClose')}
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** 明細の行の 5 つの席（明細の見た目改善 A）: 基線揃え・上の余白は行ごとに測った --details-pad */
const DETAILS_CELL_ALIGN = 'align-baseline py-0';
const DETAILS_CELL_PAD = { paddingTop: 'var(--details-pad, 0px)' } as const;
/**
 * 品名の後ろの点線（改善 F）。品名の席と正味の席の 2 つに分けて引き、継ぎ目なく見せる（D 稿の磨き ②）。
 * 点は背景の縞（点 2px・間 2px）で描き、品名の席は右端・正味の席は左端に縞を揃える —— 継ぎ目で点の間隔が崩れない
 * （border の dotted は箱ごとに点を割り付け直すので、継ぎ目で点が 2 つくっついた）
 */
const DETAILS_LEADER = 'h-[2px] flex-1 bg-[length:4px_2px] bg-repeat-x';
const leaderDots = (anchor: 'right' | 'left') =>
  ({ backgroundImage: 'linear-gradient(to right, #d2d2d7 50%, transparent 0)', backgroundPosition: anchor === 'right' ? 'right bottom' : 'left bottom' });

/**
 * 品名＋内訳の塊を行の中で上下中央へ（明細の見た目改善 A）。基線揃えの表は余りを全部下に置くので、
 * 塊の実高を測って上へ半分を配る。tr の --details-pad に直に書く（再描画を起こさない・React は tr の他の style だけを持つ）。
 */
function useDetailsRowCentering(scrollRef: { current: HTMLDivElement | null }, rowH: number, layoutKey: string) {
  /* 字（ヒラギノ等）が後から届くと塊の高さが変わるので、読み込みが終わったら測り直す（A 審の指摘③）。jsdom 等 document.fonts の無い環境は何もしない */
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts || typeof fonts.addEventListener !== 'function') return;
    const bump = () => setFontsTick((n) => n + 1);
    fonts.addEventListener('loadingdone', bump);
    return () => fonts.removeEventListener('loadingdone', bump);
  }, []);
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    /* 先に全部測ってから全部書く（測る・書くを交互にすると行ごとに組み直しが走る・A 審の指摘②） */
    const rows = [...box.querySelectorAll<HTMLElement>('tr[data-details-row]')];
    const pads = rows.map((tr) => counterDetailsRowPad(rowH, tr.querySelector<HTMLElement>('[data-details-block]')?.getBoundingClientRect().height ?? 0));
    rows.forEach((tr, i) => tr.style.setProperty('--details-pad', `${pads[i]}px`));
  }, [scrollRef, rowH, layoutKey, fontsTick]);
}

/**
 * 内訳の「−」（D 稿の磨き ③）: 欧文の字体の本物の減号（U+2212）を細い空白（U+2009）で挟む。
 * 和文の字体の「−」は全角の幅で太く、前後の空白と合わせて間が空きすぎた。細い空白は改行できるので、折れるのは引き算の所だけのまま。
 * 細い空白だけでは詰まりすぎた（D 11-24）ので、左右に .2em の余白を足して約 .4em ずつにする（`DETAILS_MINUS_GAP`）
 */
const DETAILS_MINUS = '\u2009\u2212\u2009';
const DETAILS_MINUS_FONT = '-apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif';
const DETAILS_MINUS_GAP = '0 .2em';

/** 内訳の上の余白（明細の見た目改善 D）: カード 6・l 3・m 1・s 0 */
const BREAKDOWN_GAP_PX: Record<CounterDetailsTableFit['tier'], number> = { card: 6, l: 3, m: 1, s: 0 };

/**
 * 品名の下の重量の内訳（⑥）。値の無い項目は書かない。
 * 明細の見た目改善 D（大王 11-24）: どの段も同じ一行の算式「総重量 86.0 − 空車重量 0.0 kg」。
 * カードの段の札（上に名・下に数）は「−」が何を引いているのか読めなかったので やめた。名は細く灰、数は中字で濃く。
 */
function DetailsBreakdown({ item, fit }: { item: CounterLineItem; fit: CounterDetailsTableFit }) {
  const { t } = useI18n();
  const { parts, unit } = counterDetailsBreakdown(item);
  if (parts.length === 0) return null;
  const label = (key: string) => t(`counterTablet.details.${key}` as TranslationKey);
  return (
    <span className={`block tabular-nums ${fit.tier === 's' ? 'leading-[1.15]' : 'leading-tight'}`}
      style={{ fontSize: `${fit.px.sub}px`, marginTop: `${BREAKDOWN_GAP_PX[fit.tier]}px` }} data-testid="counter-details-breakdown">
      {parts.map((p, i) => (
        <Fragment key={p.key}>
          {i > 0 && <span className="font-normal text-[#86868b]" style={{ fontFamily: DETAILS_MINUS_FONT, margin: DETAILS_MINUS_GAP }}>{DETAILS_MINUS}</span>}
          {/* 名と数（最後は単位も）を 1 つの塊にして、折れるのは「−」の所だけ（単位だけが次の行へ落ちない・917 幅で見つけた） */}
          <span className="whitespace-nowrap">
            <span className="text-[.84em] font-normal text-[#86868b]">{label(p.key)}</span>
            {' '}<span className="font-medium text-[#424245]">{p.number}</span>
            {unit && i === parts.length - 1 && <>{' '}<span className="text-[.84em] font-normal text-[#86868b]">{unit}</span></>}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/**
 * 明細のご確認の合計区「収据式」（D 草稿 Kcd9tBU3NRDpPAVZWJpvXU 方案 A・大王 2026-10-29 → 4shEoneNmoK4CUJzeJKNCD で 140px へ压矮・10-30）。
 * 右は 3 段: 税込額計 42px → 差し引き（印紙税・ゴミ代）を 1 行の小字 → 黒線の下に渡す額 28px（裁定 152）。
 * 差し引きが無ければ額を二度書かず「差し引きなし・この額を…」の一行。左は重量計・税を 1 行、左下に裁定 72 の小字一行。
 * 何を出すかは {@link counterReceipt} が決める —— ここは並べるだけ。
 */
function DetailsReceipt({ revision, replayEntrance, waiting, total, summary, receipt, layout, remarks }: {
  layout: CounterDetailsPageLayout;
  remarks?: string;
  revision?: string;
  replayEntrance: boolean;
  waiting: boolean;
  total?: string;
  summary?: CounterDetailsSummary;
  receipt: CounterReceipt;
}) {
  const { t } = useI18n();
  /* 下に差し引き・渡す額が続く便は「お支払い額」と呼ばない（合計は支払額ではない） */
  const totalLabel = t(summary?.slipType === 'SALE' ? 'counterTablet.details.saleTotalIncl'
    : summary || receipt.pay || receipt.slots.some(Boolean) ? 'counterTablet.details.totalIncl' : 'counterTablet.details.total');
  const slotItem = (slot: CounterReceiptSlot) => (
    <span key={slot.key} className="flex min-w-0 items-baseline whitespace-nowrap"
      data-testid={slot.key === 'stamp' ? 'counter-details-receipt-stamp' : 'counter-details-receipt-gomi'}>
      <span>{t(slot.key === 'stamp' ? 'counterTablet.details.receipt.stamp' : 'counterTablet.details.receipt.gomi')}</span>
      {slot.key === 'gomi' && (slot.minus ? slot.detail : t('counterTablet.details.receipt.gomiInCash')) && (
        <small className="ml-1 min-w-0 truncate text-[13px] text-neutral-500">
          {slot.minus ? slot.detail : t('counterTablet.details.receipt.gomiInCash')}
        </small>
      )}
      <span className="ml-2 tabular-nums text-neutral-800">{slot.key === 'stamp' || slot.minus ? '−' : ''}{slot.amount}</span>
    </span>
  );
  const note = receipt.note;
  const pay = receipt.pay;
  const payTone = pay?.key === 'collect' ? 'text-[#c93400]' : 'text-neutral-900';
  return (
    <div key={revision}
      className={`grid shrink-0 border-t border-neutral-200 pt-1.5 ${replayEntrance ? 'counter-face-in' : ''}`}
      style={layout.receiptRightW == null
        ? { height: layout.receiptH, gridTemplateColumns: 'minmax(0,1fr)', gridTemplateRows: 'auto minmax(0,1fr)', rowGap: 6 }
        : { height: layout.receiptH, gridTemplateColumns: `minmax(0,1fr) ${layout.receiptRightW}px`, columnGap: 20 }}
      data-testid="counter-details-receipt">
      <div className={`flex min-h-0 min-w-0 flex-col justify-between gap-1 ${layout.receiptRightW == null ? 'order-2' : ''}`}>
        {summary ? (
          <dl className={`flex min-w-0 flex-wrap items-baseline text-neutral-700 ${layout.small || layout.mid ? 'gap-x-3.5 gap-y-0 text-sm' : 'gap-x-[22px] gap-y-0.5 text-base'}`} data-testid="counter-details-summary">
            <div className="flex items-baseline gap-2">
              <dt>{t('counterTablet.details.weightTotal')}</dt>
              <dd className="font-semibold tabular-nums text-neutral-900">{summary.weightTotal ?? ''}</dd>
            </div>
            {summary.slipType === 'SALE' && (
              <div className="flex items-baseline gap-2">
                <dt>{t('counterTablet.details.subtotal')}</dt>
                <dd className="font-semibold tabular-nums text-neutral-900">{summary.subtotal ?? ''}</dd>
              </div>
            )}
            <div className="flex items-baseline gap-2">
              <dt>{t(summary.slipType === 'SALE' ? 'counterTablet.details.taxExcl' : 'counterTablet.details.taxIncl', { rate: summary.taxRate ?? '10' })}</dt>
              <dd className="font-semibold tabular-nums text-neutral-900">{summary.taxAmount ?? ''}</dd>
            </div>
          </dl>
        ) : <span />}
        {!waiting && (remarks || summary?.adjustment) && <DetailsRemarksCell remarks={remarks} adjustment={summary?.adjustment} small={layout.small} />}
        {note && (
          /* 裁定 72 の一文（大王 10-29「留在左下一行小字」）。差し引きのある便だけ・額は PC の字 */
          <p className={`shrink-0 leading-snug text-neutral-500 ${layout.small ? 'text-[13.5px]' : 'text-[14px]'}`} data-testid="counter-details-stamp">
            {note.key === 'stamp' ? t('counterTablet.details.stampLine', { stamp: note.stamp, pay: note.pay })
              : t(`counterTablet.details.receipt.note.${note.key}`, note)}
          </p>
        )}
      </div>
      <div className={`grid min-h-0 min-w-0 ${layout.receiptRightW == null ? 'order-1' : ''}`} style={{ gridTemplateRows: layout.receiptRows }}>
        {waiting ? (
          <div className="flex items-center justify-between gap-3" data-testid="counter-details-total-waiting">
            <span className="shrink-0 text-[17px] font-semibold text-neutral-500">{t('counterTablet.details.total')}</span>
            <span className="text-[42px] font-bold leading-none" aria-hidden>
              {/* 骨格の高さは実の金額と同じ。小さくすると届いた瞬間に行だけ背が伸びる */}
              <span className="counter-skeleton inline-block h-[0.85em] w-[4.5em] rounded align-middle" style={{ animationDelay: '450ms' }} />
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <span className="shrink-0 text-[17px] font-semibold text-neutral-700" data-testid="counter-details-pay-label">
              {totalLabel}
            </span>
            {/* 🔴 大きい字は常に伝票合計（裁定 152〔仮番〕・客に告げる額・税の額）。渡す額は黒線の下で一段小さく */}
            <span className="whitespace-nowrap font-bold leading-none tabular-nums text-neutral-900" data-testid="counter-details-total"
              style={{ fontSize: `${counterDetailsTotalPx(total, totalLabel, layout.receiptRightW)}px` }}>{total}</span>
          </div>
        )}
        {/* 差し引きは 1 行の小字。無い枠は出さないが行の高さは残す（裁定 111） */}
        <div className="flex min-w-0 items-center justify-end gap-[18px] overflow-hidden text-[15px] text-neutral-600">
          {receipt.slots.map((slot) => slot && slotItem(slot))}
        </div>
        {pay && (pay.same ? (
          <div className="flex items-start justify-end border-t border-dashed border-neutral-300 pt-1.5 text-[15px] text-neutral-500" data-testid="counter-details-pay-same">
            {t(pay.key === 'transfer' ? 'counterTablet.details.receipt.sameTransfer' : 'counterTablet.details.receipt.sameCash')}
          </div>
        ) : (
          <div className={`flex items-center justify-between gap-3 border-t border-neutral-900 ${payTone}`}>
            <span className="min-w-0 text-[17px] font-semibold">{t(`counterTablet.details.receipt.${pay.key}`)}</span>
            <span className={`whitespace-nowrap text-[28px] font-bold leading-none tabular-nums ${payTone}`} data-testid="counter-details-actual-payment">
              {pay.amount}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DetailsFace({
  confirmLabelKey = 'counterTablet.details.ok',
  backLabelKey = 'counterTablet.back',
  backArrow = true,
  backDisabled = false,
  topNotice = null,
  items,
  total,
  summary,
  stampLine,
  offSlip,
  paymentMethod,
  closingPay,
  slips,
  remarks,
  revision,
  onConfirm,
  onBack,
  awaitingPc = false,
  autoCloseSeconds = null,
  drinkNotice = null,
  perk = null,
  drinkBigBox = false,
  onDrinkBigBoxClosed,
  forgetReminder = false,
  backToMachine,
  weighingItems,
  reviewUrl = null,
  onReviewShown,
  priceNotify = null,
  withdrawn = false,
  receive = null,
}: {
  /**
   * 「確定する」の後を「お受け取り」画面にする便だけ渡す（大王 2026-12-21・裁定 232／264 の改め）。拆単・販売・古い特典は渡さない／
   * 出さない（判断は utils/counterReceiveView.ts）。firstVisit は後端の答え（分からなければ null）。
   * detailsHeld は特典の頁の「明細を見る」で下を見ている間 —— 釦の字どおり明細の表を出し、戻る釦は特典の側の 1 つだけにする
   */
  receive?: { firstVisit: boolean | null; detailsHeld?: boolean } | null;
  /** 係員が明細を撤回したまま（大王 2026-11-25）。明細が無い間の 2 か所の字を橙の「係員が明細を直しています」へ */
  withdrawn?: boolean;
  /** 主釦の字（拆単 B2 は署名の前に見るので「この内容でご署名へ」） */
  confirmLabelKey?: TranslationKey;
  /** 戻るの席の字（拆単の「違います」）。矢印を付けない・押した後は押せない */
  backLabelKey?: TranslationKey;
  backArrow?: boolean;
  backDisabled?: boolean;
  /** 明細の上の帯（拆単の開き直し）。頁が出たときから在る */
  topNotice?: React.ReactNode;
  items: CounterLineItem[];
  total?: string;
  summary?: CounterDetailsSummary;
  /** 印紙代の一行（出すときだけ・PC が判断して送る） */
  stampLine?: { stampDuty: string; actualPayment: string };
  /**
   * 別収費用（ゴミ代など・裁定 138〔仮番〕・D 草稿 SRLjKLm638AWxJNFJjtcA9 ③）。PC が判断した表示用の字だけ。
   * 現金: 収据の「ゴミ代 −¥X」＋渡す額から引く。現金以外: 引かず「本日 現金でいただきます」
   */
  offSlip?: CounterOffSlipLine;
  /** PC が送った支払方法（CASH／TRANSFER／MONTHLY／PAY_LATER）。収据の最後の行の言い方だけに使う */
  paymentMethod?: string;
  /**
   * 緑の帯 3 段目の「お金も／伝票だけ」。頁が {@code counterDrinkPay(displayJson)} で決めて渡す（p17 のお礼の声と同じ出どころ）。
   * 渡されなければ paymentMethod が CASH かどうかで決める
   */
  closingPay?: CounterDrinkPay;
  /** 続き伝票（BOARD #34）: 2 枚以上なら各枚の最後の行の下に小計を出す */
  slips?: CounterDisplaySlip[];
  remarks?: string;
  /**
   * 客が確認した後、PC を待っている（Q-17・大王 2026-09-26・草稿 E）。明細は出したまま、
   * 元の操作帯で礼と待機を伝える（10-01）。中央を覆わず、再送・戻るの操作も置かない。
   */
  awaitingPc?: boolean;
  /** 印刷が出た後の「あと N 秒で閉じます」（裁定 253〔仮番〕）。null は印刷前＝秒を言わない */
  autoCloseSeconds?: number | null;
  /**
   * 確定した明細が飲み物のご案内の便（判断は utils/counterDrinkPerk.ts・大王 2026-10-25 方案 A）。
   * {@code awaitingPc} の間だけ、下の帯を緑の「確認済み」の代わりに短片＋一文へ差し替える（表は動かさない）
   */
  drinkNotice?: CounterDrinkNotice | null;
  /**
   * 5 万以上の特典（大王 2026-10-25・判断は utils/counterPerkFlow.ts）。{@code awaitingPc} の間だけ、
   * 開場・盆・大きくは表の上に重ね、選んだ後は下の帯を「○○をお持ちします」へ差し替える。{@code drinkNotice} より優先
   */
  perk?: CounterPerkView | null;
  /**
   * 「確定する」の直後に正中の大枠を出している（判断は utils/counterDrinkBigBox.ts・大王 2026-10-26）。
   * 出している間は下の帯の文を隠す（場所は動かさない）。縮み終えたら {@code onDrinkBigBoxClosed}
   */
  drinkBigBox?: boolean;
  onDrinkBigBoxClosed?: () => void;
  /** 今回この台で証件を読んだ客にだけ「お忘れ物はありませんか」を見出しの横に出す（判定は頁・2026-10-16） */
  forgetReminder?: boolean;
  /** 確定の後に「明細を見る」で来た客を機台へ戻す（渡されたときだけ前の席に出す・判断は頁と utils/counterSlotStage） */
  backToMachine?: () => void;
  /**
   * 口コミのお願い（裁定 280〔仮番〕）。渡されて {@code awaitingPc} の間だけ、明細の表の席をその場で差し替える
   * （席の寸法は同じ・下の帯と合計は動かさない・裁定 111）。出すかどうかは頁と utils/counterReviewAsk.ts が決める
   */
  reviewUrl?: string | null;
  /** 裁定 280: お願いの札が画面に 3 秒載ったとき（札の側が数える） */
  onReviewShown?: () => void;
  /**
   * 価格のお知らせ（SMS）の同意（裁定 306〔仮番〕第③便）。kind=card は明細の表の席に重ねるカード（口コミと同じ席・口コミより優先）、
   * chip は見出しの行の空いた右端に「受取中」の札。出すかどうか・スイッチの状態は頁と utils/counterPriceNotify.ts が決める
   */
  priceNotify?: CounterPriceNotifyView | null;
  /** 計量中の品目数（G3・裁定 185 ②）。明細が届く前だけ、副文の席で「係員が計量しています · N 品目」へ差し替える（件数だけ・席は動かさない） */
  weighingItems?: number;
  /**
   * 操作員が送り直すたびに変わる印（＝ `displayJson` そのもの）。
   *
   * <p>🔴 これを key にして、<b>変わった便だけ</b>表と合計帯に入場をもう一度掛ける
   * （2026-09-16）。無音・無動で数字が入れ替わると、客はさっき読んだ額を頭に残したまま
   * 「確認しました」を押し、次は署名 —— 裁定 12 が避けたかった「後から気付く」を
   * 画面の側から作ってしまう。</p>
   */
  revision?: string;
  onConfirm: () => void;
  onBack: (() => void) | null;
}) {
  const { t, locale } = useI18n();
  /* 🔴 入場は<b>初回だけ親に任せる</b>（2026-09-16）。`FaceLayout` の主役の箱と aside は
     既に `counter-face-in counter-stagger-3/4` を持っているので、その中身にも同じ級を
     置くと transform が合成されて <b>translateY(16+16)=32px</b> 下から入り、opacity は
     0×0 で立ち上がりが遅れ、終わりは親の遅延ぶんずれて 520ms に伸びる ——
     この 1 枚だけ「見出し→副文→主役→釦」の一本の流れが二重露光になっていた。
     `revision` が変わった便（＝操作員が数字を送り直した便）だけは、`key` の付け替えで
     再マウントされるので、そこで初めて自前の入場を掛ける（裁定 12 の「後から気付く」を潰す合図）。 */
  const firstRevisionRef = useRef(revision);
  const replayEntrance = revision !== firstRevisionRef.current;
  /**
   * 🔴 <b>行の上下は「いま空いている高さ」から決める</b>（⑧・大王の指摘 2026-09-17:
   * 「明细一屏显示不下、这还是 macbook 的效果」）。
   *
   * <p>それまでは `compact ? 'py-2' : 'py-3'` の 2 段階しか無く、
   * MacBook（主役が 400px 以上ある）でも 7 行が入り切らず最終行が薄く切れていた。
   * 最悪の場合は<b>7 行で有界</b>（`MAX_ITEMS`／`TOTAL_ROWS` とも 7・2026-09-17 実測）なので、
   * 余白を 2〜12px の間で決めれば足りる。</p>
   *
   * <p>⚠️ <b>字の大きさは動かさない</b>（text-xl＝20px は裁定 5-4 の下限そのもの）。
   * 入り切らない便は `fit.shortfallPx` が px で言う —— 黙って縮めない。</p>
   */
  const [tableHostRef, tableBox] = useMeasuredBox();
  /* 🔴 版面は柱の実寸から（裁定 232〔仮番〕）。同じ画面なら場面が変わっても箱は動かない（裁定 111） */
  const [pageRef, pageBox] = useMeasuredBox();
  const layout = counterDetailsPageLayout(pageBox?.width, pageBox?.height);
  /* 訳名の後ろに日本語の原名を同じ行で添える。入らなければ折り返す —— 省略しない（裁定 232〔仮番〕⑧・10-18 の「省く」を置き換え） */
  const itemNames = items.map((it) => counterItemName(it, locale));
  const groupStarts = counterSlipGroupStarts(slips, items.length);
  const isSale = summary?.slipType === 'SALE';
  const fit = fitCounterDetailsTable(tableBox?.height, items.length || SKELETON_ROWS.length, groupStarts.size, layout, locale, items);
  const headUnit = counterDetailsHeadUnit(items);
  /* 下に隠れている行の数（「▼ 下にあと N 品目」）。滾らせた・箱が変わった・送り直したたびに数え直す */
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /* 塊の高さが変わり得るもの（字・列幅・柱の幅・言語・明細）が変わったときだけ測り直す。
     revision も入れる —— 表の器は key={revision} なので、備考・支払方法だけ直した便でも行の DOM は作り直され、
     前の行へ書いた --details-pad が消える（Codex 審 #1862: 明細は同じでも上下中央が上詰めに戻った） */
  useDetailsRowCentering(scrollRef, fit.rowH, JSON.stringify([fit.px, fit.widths, pageBox?.width, locale, items, revision]));
  /* 大きい段（カード・l）だけ点線を引く。高さは品名の字で決め、2 つの席で同じ px にする（字の大きさが違っても線が揃う） */
  const leader = fit.tier === 'card' || fit.tier === 'l';
  const leaderLift = { transform: `translateY(-${Math.round(fit.px.name * 0.22 * 10) / 10}px)` };
  const [hiddenBelow, setHiddenBelow] = useState(0);
  const [tableOverflows, setTableOverflows] = useState(false);
  const countHidden = useCallback(() => {
    const box = scrollRef.current;
    if (!box) { setHiddenBelow(0); setTableOverflows(false); return; }
    /* 下の余白を足す前の高さで数える（余白で「溢れた」と数え直さない） */
    const table = box.querySelector('table');
    setTableOverflows(Boolean(table) && table!.getBoundingClientRect().height > box.clientHeight + 1);
    const top = box.getBoundingClientRect().top;
    const rows = [...box.querySelectorAll<HTMLElement>('tr[data-details-row]')].map((r) => {
      const rect = r.getBoundingClientRect();
      return { top: rect.top - top + box.scrollTop, height: rect.height };
    });
    setHiddenBelow(detailsRowsHiddenBelow(rows, box.scrollTop, box.clientHeight));
  }, []);
  useLayoutEffect(countHidden, [countHidden, fit.rowH, fit.tier, items.length, tableBox?.height, tableBox?.width, revision, locale]);
  const pageDown = () => {
    const box = scrollRef.current;
    if (box) box.scrollBy({ top: Math.max(60, box.clientHeight - 60), behavior: 'smooth' });
  };
  /* 合計を出すか。出さない便（明細がまだ届いていない）は同じ箱に骨格だけ */
  const showTotal = Boolean(total) && items.length > 0;
  // 収据の行（印紙税・ゴミ代・渡す額・裁定 72 の一文）。判断は utils/counterReceipt.ts（額は PC の字のまま）
  const receipt = counterReceipt({ total: showTotal ? total : undefined, slipType: summary?.slipType, stampLine, offSlip, paymentMethod });
  /* 価格のお知らせの札（306③）: 見出しの右端が空いている便だけ・小窓は頁の根に浮かべる */
  const titleAsideTaken = topNotice ?? (forgetReminder ? <CounterForgetStrip showSub={layout.stripSub} showArt={layout.stripArt} /> : undefined);
  const priceChip = priceNotify?.kind === 'chip' && priceNotifyChipSeatFree({ chipOn: true, asideTaken: titleAsideTaken != null });
  const [pricePopOpen, setPricePopOpen] = useState(false);
  const closing = closingPay ?? (paymentMethod === 'CASH' ? 'CASH' : 'SLIP');
  const receiveView = counterReceiveView({
    confirmed: awaitingPc && receive != null, slipType: summary?.slipType, total: showTotal ? total : undefined, receipt, pay: closing, autoCloseSeconds,
    bandTaken: perk != null || backToMachine != null, drink: drinkNotice != null, drinkBigBox,
    priceCard: priceNotify?.kind === 'card', review: reviewUrl != null, firstVisit: receive?.firstVisit ?? null,
  });
  /* 「明細を見る」を押したか。PC が送り直して確定がやり直しになったら最初から */
  const [receiveDetails, setReceiveDetails] = useState<'never' | 'open' | 'closed'>('never');
  useEffect(() => { if (!awaitingPc) setReceiveDetails('never'); }, [awaitingPc]);
  const receiveShown = receiveView != null && receiveDetails !== 'open' && receive?.detailsHeld !== true;
  const closingLine = counterDetailsClosingLine({ autoCloseSeconds, pay: closing, slipType: summary?.slipType });
  return (
    <div ref={pageRef} className="relative h-full min-h-0 w-full">
    {priceChip && pricePopOpen && priceNotify && (
      <CounterPriceNotifyPop phoneMasked={priceNotify.phoneMasked} sw={priceNotify.sw} onToggle={priceNotify.onToggle}
        onClose={() => setPricePopOpen(false)} />
    )}
    <FaceLayout
      title={receiveShown ? `✓ ${t('counterTablet.details.confirmed')}` : t('counterTablet.details.title')}
      titleTestId={receiveShown ? 'counter-details-confirmed' : undefined}
      titleStyle={{ ...(layout.narrow ? { fontSize: 18 } : {}), ...(receiveShown ? { color: '#15803d' } : {}) }}
      titleRowH={layout.headH}
      padY={layout.padY}
      tightGap
      titleAside={titleAsideTaken ?? (priceChip && priceNotify
        ? <CounterPriceNotifyChip sw={priceNotify.sw} open={pricePopOpen} onOpen={() => setPricePopOpen(true)} />
        : undefined)}
      /* 🔴 件数を副文に出す（2026-09-16）。横置きの主役は表を 2 行も載せられず、
         それまで「続きがある」合図が画面に 1 つも無かった（3 品しか無い伝票に見えていた）。
         ⚠️ 旧注釈の「189px」は前回の審査が提案の中で書いた見積りの写しで、どちらの分岐とも
         一致していなかった。<b>計算値（実機未測）・条件つき</b>で置き直す（2026-09-16）:
         1024×768 を Safari のタブで開いた既定構成（100svh≒717・ja・safe-area 20px）だと
         柱の持ち分は 717−81−24−20 = <b>592px</b>。この頁の固定分は
         見出し 60 ＋ 副文行 44 ＋ mt-6 24 ＋ mt-6 24 ＋ 脚 68 ＝ 220 に aside を足した値で、
         aside は 備考あり 284 / 備考なし 232（本便で pt-6→pt-3 と枠まとめにより各 −24）。
         ⇒ 主役は 備考あり 88px / 備考なし 140px だった。
         🔴 <b>2026-09-16 訂正</b>: 下の「148/208」は aside の `gap-3` を 1 つ数え落としていた
         （<b>12px のずれ</b>）。実数は aside ＝ 備考 52 ＋ 12 ＋ 帯 104（border-t-4 4 ＋ pt-3 12 ＋ 釦 88）
         ＋ 12 ＋ 戻る 56 ＝ <b>236</b>（備考なし <b>172</b>）、固定分 456 ⇒ 主役 <b>136px</b>（備考なし <b>200px</b>）。
         sticky thead は 46px なので、見える明細は <b>2 行</b>（備考なし 3 行）。
         `compact` の便だけ備考を py-2 にして 8px を表へ回すが、行数は変わらない。
         🔴 <b>結論を書く</b>（2026-09-16・計算値を並べるだけだと次の人が同じ数を書き写す）:
         compact の thead は 46px なので、<b>88px では明細が 1 行も読めない</b>
         （この頁の存在理由＝裁定 12「署名の前に金額を確かめる」が版面で成立していない）。
         だから本便で<b>合計帯と進む釦を横に並べた</b> —— aside が 備考あり 284→224 /
         備考なし 232→172 になり、主役は <b>148px / 208px</b>＝ thead 46 ＋ 2〜3 行。
         横に並ぶのは<b>釦の帯の中だけ</b>で、柱は 1 本のまま（2 段組にはしていない）。
         それでも 7 行の伝票は必ずスクロールする。だから表頭は貼り付け、件数は副文が数で言う。
         数字なので説明的な一文にならず、DetailsFace だけ副文が無い不揃いも同時に消える。
         ⚠️ 明細が届く前は出さない —— 「全 0 件」は「0 円で終わった」と読まれる。
         🔴 <b>結論（大王へ上げる事項・2026-09-16）</b>: 件数の副文と貼り付けた表頭では
         <b>まだ足りない</b>。裁定 12 が求めたのは「署名の前に客が金額を確かめる」ことで、
         7 行の伝票のうち 5 行がスクロールの下に在るのは確かめたことにならない。
         7 行級を横置きで全部見せるには柱を 642 に戻すしかなく、それは版面の問題ではなく
         <b>この画面がただの Safari のタブで開かれ、タブバーに約 50px 取られている</b>こと
         （`counterFlow.ts` の `COUNTER_COLUMN_DESIGN_PX` の注釈）が原因。
         `index.html` に `apple-mobile-web-app-capable` を入れてホーム画面から起動すれば
         柱は 592→642 になり `compact` 自体が消える。**この 5 ファイルの外なので本便では直せない。** */
      /* 🔴 待っている間は<b>待てと言う</b>（裁定 71-10 の一文）。骨格だけ出して黙ると、
         客は「これで終わりなのか、まだ来るのか」が判らない。副文の席は
         届いた後の「全 N 件」と同じなので、数字に変わるだけで版面は動かない。
         ⚠️ 「全 0 件」は出さない —— 「0 円で終わった」と読まれる（元からの裁定）。 */
      compact
      titleInline={
        /* 🔴 11-01 方案 D の青字を見出しの隣へ（裁定 232〔仮番〕①）。届く前は同じ席の字だけが替わる（裁定 111）。税の区分は表頭 */
        <span className="whitespace-nowrap" style={{ fontSize: layout.narrow ? 13.5 : 18 }}>
          {receiveShown
            ? <span className="font-semibold text-[#1d1d1f]" data-testid="counter-receive-thanks">{t('counterTablet.details.thanks')}</span>
            : items.length > 0
            /* 明細の見た目改善 G（大王 11-24・裁定 172 の青い太字を改める）: 青は「▼」だけ、文は黒の中太 */
            ? <span className="font-semibold text-[#1d1d1f]" data-testid="counter-details-look-here"><span className="text-[#0071e3]">▼ </span>{t('counterTablet.details.lookHere', { n: items.length })}</span>
            : !withdrawn && weighingItems != null && weighingItems > 0
              ? <span className="font-medium text-neutral-500" data-testid="counter-details-weighing">{t('counterTablet.details.weighing', { n: weighingItems })}</span>
              : <span className={withdrawn ? 'font-bold text-[#b45309]' : 'font-medium text-neutral-500'} data-testid="counter-details-waiting-text"
                  data-tone={counterDetailsWaiting(withdrawn).tone}>{t(counterDetailsWaiting(withdrawn).key)}</span>}
        </span>
      }
      /* 🔴 主役に箱の高さそのものを渡す（⑧）。表はこの実寸から行余白を決める */
      mainFill
      main={
        items.length === 0 ? (
          /* 明細がまだ届いていない。<b>表の骨格を出す</b>（裁定 71-10）——
             空の表を出すと客は「0 円で終わった」と読み、1 行の文字だけだと
             柱の大半が真っ白になる（並べ替えで<b>この画面が常態</b>になった） */
          <div ref={tableHostRef} className="h-full min-h-0 overflow-hidden" data-testid="counter-details-waiting">
            <table className="w-full table-fixed text-left text-xl">
              <DetailsTableHead fit={fit} sale={isSale} unit="" />
              <tbody>
                {SKELETON_ROWS.map((widths, row) => (
                  <tr key={row} className="border-b border-neutral-200" style={{ height: `${fit.rowH}px` }}>
                    <td className="py-0 text-center"><SkeletonBar width="1.2em" delayMs={row * 150} /></td>
                    {widths.map((width, col) => (
                      <td key={col} className={col === 0 ? 'py-0' : 'py-0 pr-2 text-right'}>
                        {/* 行ごとに遅らせる ＝ 光が上から下へ流れる ＝「上から打っている」 */}
                        <SkeletonBar width={width} delayMs={row * 150} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          /* 🔴 明細 v2（10-18 D 草稿・大王「可以，就照这个做」）: 上の見出しと下の合計・確認釦は動かさず、
             <b>この箱の中の表だけが滾る</b>。表頭は貼り付く。入らない行は隠さず「▼ 下にあと N 品目」と数で言う
             （6 行しか見えないのに何も出ず、客が 6 品だと思った・D の検収 P1）。 */
          <div className="relative flex h-full min-h-0 flex-col gap-2" inert={receiveShown}>
            {/* 裁定 280〔仮番〕: 待つ間は表の上に同じ寸法で重ねる（表は測ったまま下に居る・外したら元の表がそのまま見える）。
                「お受け取り」画面の便は右の席に出すので、ここでは重ねない（「明細を見る」で表が見えなくなる・表示を 2 回数える） */}
            {awaitingPc && reviewUrl && priceNotify?.kind !== 'card' && receiveView == null && (
              <div className="absolute inset-0 z-[5]"><CounterReviewAskCard url={reviewUrl} narrow={layout.narrow} onShown={onReviewShown} /></div>
            )}
            {/* 裁定 306〔仮番〕第③便: 価格のお知らせのカードも同じ席に同じ寸法で（口コミより優先・表はその下に測ったまま居る） */}
            {priceNotify?.kind === 'card' && receiveView == null && (
              <div className="absolute inset-0 z-[5]">
                <CounterPriceNotifyCard phoneMasked={priceNotify.phoneMasked} sw={priceNotify.sw} covered={priceNotify.covered}
                  onToggle={priceNotify.onToggle} onShown={priceNotify.onShown} />
              </div>
            )}
            <div ref={tableHostRef} className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-[#0071e3]"
              data-testid="counter-details-box">
              {/* 🔴 11-01 方案 D: 青い太枠は箱の内側に重ねる（場所を取らない・裁定 111）。入った時と PC が送り直した時に 2 回光る（key で付け直す） */}
              <div key={`look-${revision}`} aria-hidden className="counter-details-look pointer-events-none absolute inset-0 z-[3] rounded-xl"
                data-testid="counter-details-look-frame" />
              <div
                ref={scrollRef}
                key={revision}
                onScroll={countHidden}
                className={`absolute inset-0 overflow-y-auto overscroll-contain ${replayEntrance ? 'counter-face-in' : ''}`}
                data-testid="counter-details-table"
                data-row-h={fit.rowH}
                data-tier={fit.tier}
                data-font-px={fit.px.net}
                data-scrolls={tableOverflows ? 'yes' : 'no'}
                data-hidden-below={hiddenBelow}
              >
                {/* 🔴 どの幅でも横に流さない（⑤・917 幅で金額が切れていた）。行は箱を行数で割って撑满する（⑦） */}
                <table className="w-full table-fixed text-left" style={{ lineHeight: 1.2 }}>
                  <DetailsTableHead fit={fit} sale={isSale} unit={headUnit} />
                  <tbody>
                    {items.map((it, i) => {
                      const group = groupStarts.get(i);
                      return (
                      <Fragment key={`${it.productName}-${i}`}>
                      {group && (
                        /* 紙の伝票と同じ割り方（PC が後端 continuation-plan で割った slips）。小計はその紙の合計 */
                        <tr className="border-b border-blue-100 bg-blue-50 text-sm font-bold text-blue-900" style={{ height: `${DETAILS_TABLE_GROUP_H}px` }}
                          data-testid="counter-details-slip-group">
                          <td colSpan={5} className="px-3 py-0">
                            <span className="flex items-baseline justify-between gap-3">
                              <span>{t('counterTablet.details.slipGroup', { seq: group.seq, count: slips!.length, n: group.itemCount })}</span>
                              <span className="tabular-nums" data-testid="counter-details-slip-subtotal">{t('counterTablet.details.slipGroupSubtotal', { total: group.total })}</span>
                            </span>
                          </td>
                        </tr>
                      )}
                      {/* 🔴 1 行ずつ現れるのは送り直した便だけ（裁定 71-10・毎回だと読んでいる最中にちらつく） */}
                      {/* 明細の見た目改善 A（大王 11-24）: 5 つの席は<b>品名の 1 行目の基線</b>に揃える（align-baseline）。
                          品名＋内訳の塊を行の中で上下中央に置く余白は {@link useDetailsRowCentering} が測って --details-pad に入れる */}
                      <tr data-details-row className={`border-b border-[#e8e8ed] ${replayEntrance ? 'counter-face-in' : ''}`}
                          style={{ height: `${fit.rowH}px`, ...(replayEntrance ? { animationDelay: `${i * 60}ms` } : {}) }}>
                        {/* No.（大王 10-16 案 A）: 灰の丸に通し番号。改善 E: 薄い灰の丸に黒の字 */}
                        <td className={`${DETAILS_CELL_ALIGN} pr-1`} style={DETAILS_CELL_PAD}>
                          <span className="mx-auto grid place-items-center rounded-full bg-[#e8e8ed] font-bold leading-none tabular-nums text-[#1d1d1f]"
                            style={{ width: `${fit.px.no}px`, height: `${fit.px.no}px`, fontSize: `${Math.round(fit.px.no * 0.5)}px` }}
                            data-testid="counter-details-row-no">{i + 1}</span>
                        </td>
                        <td className={`${DETAILS_CELL_ALIGN} break-words ${leader ? 'pr-0' : 'pr-2'} font-semibold`} style={DETAILS_CELL_PAD}>
                          <div data-details-block>
                            {/* 品名は切らない。入らなければ折り返す（行が伸びた分は箱の中を滾らせ「▼」が数える）。
                                改善 F: 大きい段（カード・l）は品名の後ろに点線を引いて、目を右の数字へ渡す */}
                            <span className={`flex items-baseline ${fit.tier === 's' ? 'leading-[1.15]' : ''}`} style={{ fontSize: `${fit.px.name}px` }} data-testid="counter-details-item-name">
                              <span className="min-w-0">
                                {itemNames[i].main}
                                {itemNames[i].sub && (
                                  <span className="ml-2 text-[.62em] font-normal text-neutral-500" lang="ja" data-testid="counter-details-item-name-ja">{itemNames[i].sub}</span>
                                )}
                              </span>
                              {leader && <span aria-hidden className={`ml-3 min-w-[16px] ${DETAILS_LEADER}`} style={{ ...leaderLift, ...leaderDots('right') }} data-testid="counter-details-leader" />}
                            </span>
                            <DetailsBreakdown item={it} fit={fit} />
                          </div>
                        </td>
                        {/* 改善 B: 正味は中字、単価は細く灰（金額の太字だけが目立つ）。
                            D 稿の磨き ②: 点線は正味の列まで続け、数字の手前 12px で止める（品名の席と継ぎ目なく・高さも同じ） */}
                        <td className={`${DETAILS_CELL_ALIGN} whitespace-nowrap ${leader ? 'pl-0 pr-1' : 'px-1'} text-right font-medium tabular-nums`} style={{ ...DETAILS_CELL_PAD, fontSize: `${fit.px.net}px` }} data-testid="counter-details-net">
                          {leader ? (
                            <span className="flex items-baseline">
                              <span aria-hidden className={`mr-3 min-w-0 ${DETAILS_LEADER}`} style={{ ...leaderLift, ...leaderDots('left') }} data-testid="counter-details-leader-net" />
                              <span>{counterSplitQuantity(it.netWeight ?? '').number}<span className="ml-0.5 text-[.62em]">{counterSplitQuantity(it.netWeight ?? '').unit}</span></span>
                            </span>
                          ) : (
                            <>
                              {counterSplitQuantity(it.netWeight ?? '').number}
                              <span className="ml-0.5 text-[.62em]">{counterSplitQuantity(it.netWeight ?? '').unit}</span>
                            </>
                          )}
                        </td>
                        <td className={`${DETAILS_CELL_ALIGN} whitespace-nowrap px-1 text-right font-normal tabular-nums text-[#6e6e73]`} style={{ ...DETAILS_CELL_PAD, fontSize: `${fit.px.unit}px` }}
                          data-testid="counter-details-unit-price">{it.unitPrice ?? ''}</td>
                        {/* 右端は青い枠（内側）に字が触れないよう右だけ広い */}
                        <td className={`${DETAILS_CELL_ALIGN} whitespace-nowrap pl-1 pr-3 text-right font-bold tabular-nums`} style={{ ...DETAILS_CELL_PAD, fontSize: `${fit.px.amount}px` }}
                          data-testid="counter-details-amount">{it.amount ?? ''}</td>
                      </tr>
                      </Fragment>
                      );
                    })}
                  </tbody>
                </table>
                {/* 明細の見た目改善 H（大王 11-24）: 1〜2 行で行高を抑えた便は、表の終わりを線と数で言う（下の白が「まだ来る」に見えない） */}
                {fit.endLine && (
                  <div className="flex items-center gap-3 pr-4 text-[14px] text-[#86868b]" style={{ height: `${DETAILS_TABLE_END_H}px`, paddingLeft: '56px' }}
                    data-testid="counter-details-end">
                    <span aria-hidden className="flex-1 border-t border-dashed border-[#d2d2d7]" />
                    <span className="whitespace-nowrap">{t('counterTablet.details.endOfList', { n: items.length })}</span>
                    <span aria-hidden className="flex-1 border-t border-dashed border-[#d2d2d7]" />
                  </div>
                )}
                {/* 滾る便は最後の行が「▼」の帯に隠れないよう下に余白 */}
                {tableOverflows && <div aria-hidden style={{ height: '48px' }} />}
              </div>
              {hiddenBelow > 0 && (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-16 items-end justify-center bg-gradient-to-b from-white/0 via-white/80 to-white pb-1.5"
                  data-testid="counter-details-more-fade">
                  <button type="button" onClick={pageDown}
                    className="pointer-events-auto min-h-[40px] rounded-full bg-[#0071e3] px-5 text-base font-bold text-white shadow-[0_2px_8px_rgba(0,113,227,0.35)]"
                    data-testid="counter-details-more">
                    {t('counterTablet.details.moreBelow', { n: hiddenBelow })}
                  </button>
                </div>
              )}
              {hiddenBelow === 0 && tableOverflows && (
                <span className="absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-green-200 bg-white px-3 py-0.5 text-sm font-bold text-green-700"
                  data-testid="counter-details-all-shown">
                  {t('counterTablet.details.allShown', { n: items.length })}
                </span>
              )}
            </div>
          </div>
        )
      }
      aside={
        <>
          {/* 🔴 備考も合計も<b>スクロールする箱の外</b>（2026-09-16）。裁定 12 は金額と備考を
              同じ息で名指ししている（備考に入るのは運賃・ダスト費の控除＝金が動く）のに、
              合計だけ救出して備考を表の 425px 下に置き去りにしていた ——
              合計は正しく出るので事故にはならないが、<b>なぜその額なのかの説明だけが消える</b>。
              ⚠️ 2026-09-16: この 2 つを<b>1 つの枠にまとめた</b>。aside の gap が 1 つ減り（−12）、
              合計帯の pt-6 も pt-3 へ（−12）—— 動かない家具が 310px で主役 133px より
              大きいという逆転を、刻みの中だけで 24px 戻す。
              ⚠️ 枠の中は gap を持たない。罫（border-t-4）が仕切りなので、
              ここに隙間を足すと削った 24px がそのまま帰ってくる。 */}
          {/* 🔴 <b>合計の帯に釦を並べない</b>（実測 2026-09-16）。
              釦を横に置くと、金額が 8 桁（¥12,503,745）になった瞬間に帯が 2 段へ落ち、
              釦が合計の真下・左寄せという<b>どの頁とも違う置き方</b>になる。
              実機で確かめた形: 1250.5kg × ¥9,999 を送ると確かに 2 段になった。
              <b>金額が大きいほど崩れる</b> —— 客がいちばん真剣に見る場面で崩れる版面は採れない。

              だから帯は<b>合計だけ</b>。進む釦は他の 3 枚と同じく aside へ通し幅で置く。
              4 枚とも「主役を見る → 下の通し幅の釦を押す」が同じ形になり、
              桁数がいくつでも折り返しが起きない（1 行に金額しか無いので原理的に折れない）。 */}
          {/* 🔴 合計区は<b>収据 1 枚・高さ 140px 固定</b>（D 草稿 Kcd9tBU3NRDpPAVZWJpvXU 方案 A・大王 2026-10-29 → 4shEoneN で 232→140・10-30）。
              待っている間も同じ箱に骨格を出す（裁定 71-10）。印紙・ゴミの無い便も行の枠は残す ——
              数字が届いても状態が替わっても「確定する」は 1px も動かない（裁定 111） */}
          <DetailsReceipt
            revision={revision}
            replayEntrance={replayEntrance}
            waiting={items.length === 0}
            total={showTotal ? total : undefined}
            summary={summary}
            receipt={receipt}
            layout={layout}
            remarks={remarks}
          />
          {/* 他の頁と同じ席・同じ寸法。桁数に左右されない */}
          <div className="relative" style={{ '--counter-primary-h': `${layout.primaryH}px` } as React.CSSProperties}>
          {/* 飲み物・特典の帯のときは同じ秒読みを帯の右下へ浮かせる（帯の中身は 1px も動かさない・裁定 111） */}
          {awaitingPc && receiveView == null && (perk || drinkNotice) && autoCloseSeconds != null && (
            <span className="pointer-events-none absolute bottom-1.5 right-3 z-10 rounded-full bg-white/90 px-2 text-sm font-semibold tabular-nums text-neutral-700"
                  data-testid="counter-details-closes-in-pill">
              {t('counterTablet.details.closesIn', { n: autoCloseSeconds })}
            </span>
          )}
          <FaceActions
            primary={awaitingPc && perk ? (
              /* 盆が開いている間（開場・盆・大きく）も帯は同じ高さで置いておく —— 重ねた層を閉じたとき表が動かない */
              perk.flow.phase === 'band' ? <CounterPerkBand {...perk} />
                : <div className="rounded-2xl bg-white" style={{ height: COUNTER_DRINK_BAND_HEIGHT }} aria-hidden data-testid="counter-perk-band-slot" />
            ) : receiveView ? (
              /* 「明細を見る」の間の席: 待つ一行（48px）＋戻る釦。席の高さは確定前と同じ（裁定 111）。上に画面が載っている間は空けておく */
              <div className="flex flex-col justify-end" style={{ height: COUNTER_DRINK_BAND_HEIGHT }} data-confirmed-seat>
                {!receiveShown && (<>
                  <p role="status" aria-live="polite" data-testid="counter-details-closing-line"
                    className={`flex h-12 items-center justify-center overflow-hidden text-center font-semibold leading-tight tabular-nums text-neutral-700 ${layout.narrow ? 'text-base' : 'text-xl'}`}>
                    {t(closingLine.key, closingLine.params)}
                  </p>
                  <button type="button" onClick={() => setReceiveDetails('closed')} data-testid="counter-receive-back"
                    className={`counter-press w-full rounded-2xl border-2 border-[#0071e3] bg-white px-3 text-2xl font-bold text-[#0071e3] ${receive?.detailsHeld ? 'invisible' : ''}`}
                    style={{ height: 'var(--counter-primary-h, 72px)' }}>
                    {t('counterTablet.receive.back')}
                  </button>
                </>)}
              </div>
            ) : awaitingPc && drinkNotice ? (
              <CounterDrinkBand notice={drinkNotice} quiet={drinkBigBox} />
            ) : awaitingPc ? (
              /* 🔴 席は確定前の「合図の 1 行 48px ＋ 確定する」と同じ高さ（飲み物の帯と同じ値）。帯は 72px のまま下へ寄せる（264④）。
                 帯の 72px だけを取ると、押した瞬間に表の箱が 48px 伸びて合計が下へ動いた（裁定 111・大王 11-22） */
              <div className="flex flex-col justify-end" style={{ height: COUNTER_DRINK_BAND_HEIGHT }} data-confirmed-seat>
              <div role="status" aria-live="polite" aria-atomic="true"
                   className="flex flex-col justify-center rounded-2xl bg-emerald-50 px-3 text-center text-emerald-800"
                   style={{ minHeight: 'var(--counter-primary-h, 72px)' }}>
                {/* 2 行で 58px。上下の余白を足すと 72 を超え、確定の後で表の箱が 3px 縮む（裁定 111） */}
                <p className="text-2xl font-bold leading-tight" data-testid="counter-details-confirmed">
                  {t('counterTablet.details.confirmed')}
                  <span className="ml-3 text-xl font-normal">{t('counterTablet.details.thanks')}</span>
                </p>
                <p className="text-xl leading-snug tabular-nums text-neutral-700" data-testid="counter-details-closing-line">
                  {t(closingLine.key, closingLine.params)}
                </p>
              </div>
              </div>
            ) : (
              <FacePrimary onClick={onConfirm} disabled={items.length === 0} testId="counter-details-ok"
                reason={counterDetailsWaiting(withdrawn)}>
                {t(confirmLabelKey)}
              </FacePrimary>
            )}
            back={onBack && !awaitingPc ? (
              <FaceBack onClick={onBack} testId="counter-details-back" arrow={backArrow} disabled={backDisabled}>
                {t(backLabelKey)}
              </FaceBack>
            ) : backToMachine ? (
              <FaceBack onClick={backToMachine} testId="counter-slot-back-to-machine" arrow={backArrow}>
                {t('counterTablet.slot.stage.backToMachine')}
              </FaceBack>
            ) : null}
          />
          </div>
        </>
      }
    />
    {receiveShown && receiveView && (
      <CounterReceiveFace view={receiveView} top={layout.padY + layout.headH + 1} colW={pageBox?.width ?? 984} narrow={layout.narrow}
        note={receiveView.amount !== total && receipt.note
          ? (receipt.note.key === 'stamp' ? t('counterTablet.details.stampLine', { stamp: receipt.note.stamp, pay: receipt.note.pay })
            : t(`counterTablet.details.receipt.note.${receipt.note.key}`, receipt.note))
          : undefined}
        pop={receiveDetails === 'never'} drink={drinkNotice} drinkQuiet={drinkBigBox}
        side={receiveView.side === 'price' && priceNotify ? (
          <CounterPriceNotifyCard side phoneMasked={priceNotify.phoneMasked} sw={priceNotify.sw} covered={priceNotify.covered}
            onToggle={priceNotify.onToggle} onShown={priceNotify.onShown} />
        ) : receiveView.side === 'review' && reviewUrl ? (
          <CounterReviewAskCard side url={reviewUrl} narrow={layout.narrow} onShown={onReviewShown} />
        ) : undefined}
        onSeeDetails={() => { setPricePopOpen(false); setReceiveDetails('open'); }} />
    )}
    {awaitingPc && perk && <CounterPerkOverlay {...perk} />}
    {awaitingPc && drinkNotice && drinkBigBox && (
      <CounterDrinkBigBox pay={drinkNotice.pay} onClosed={() => onDrinkBigBoxClosed?.()} />
    )}
    </div>
  );
}


/* ══════════════════ ⑦ ご署名 ══════════════════ */

const SIGN_W = 700;
const SIGN_H = 240;
const SIGN_INK = '#111827';

/** 署名の器を端末の倍率で作り、線の作法を載せる（本描き・仮描きの 2 枚で共用） */
function prepareSignCanvas(canvas: HTMLCanvasElement): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = SIGN_W * dpr;
  canvas.height = SIGN_H * dpr;
  const c = canvas.getContext('2d');
  if (!c) return;
  // 以後は論理座標（700×240）で描けばよい
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = SIGN_INK;
  c.fillStyle = SIGN_INK;
}

export function SignatureFace({
  consentText,
  busy,
  onSubmit,
  onBack,
  quickSummary,
  driverSummary,
  sale = false,
  resignBanner = false,
  onPenUsage,
  familiarQuiet = false,
}: {
  /** 熟客（`isFamiliarQuiet`・大王 10-28 v10）: 入場のお手本を流さない（「お手本を見る」「ペンでも書けます」は押せる） */
  familiarQuiet?: boolean;
  /** 送信の直前に「この署名でペンが一度でも落ちたか」を知らせる（次の頁の「ペンを戻して」の札・D 草稿 二-1） */
  onPenUsage?: (used: boolean) => void;
  /** 前の署名を無効にして署名し直す（D 草稿 2026-10-15 ②-c）。橙の帯を署名欄の外（上）に出す */
  resignBanner?: boolean;
  /** 販売明細の確認署名（大王 2026-10-06）。本人確認ではないので、見出し・説明・送信釦の言葉だけが変わる */
  sale?: boolean;
  consentText: string;
  busy: boolean;
  onSubmit: (data: {
    pngBase64: string;
    strokes: SignatureStroke[];
    summary: SignatureSummary;
    width: number;
    height: number;
  }) => void;
  onBack: (() => void) | null;
  quickSummary?: { companyName: string; plateNo: string };
  /** 司機直接署名: 署名する人（司機名＋所属会社）を見出しに大きく出す（誰の署名かを署名者自身が見て確かめる） */
  driverSummary?: { driverName: string; companyName: string };
}) {
  // 書いている間は画面の録画を丸ごと止める（大王 2026-10-16「签名绝对不能卡」）
  useScreenRecordingPause();
  /* 会社の快签は確認頁を通らないので、車号の「私の車ではありません」はここで出す（大王 2026-10-18・判断は PlateRow と同じ） */
  const [plateDeniedFor, setPlateDeniedFor] = useState<string | null>(null);
  const quickPlate = { region: '', plateClass: '', kana: '', plateNo: quickSummary?.plateNo ?? '' };
  const plateDeny = quickSummary ? counterPlateDenyFace(quickPlate, plateDeniedFor) : 'none';
  const { t } = useI18n();
  /** 署名欄の実寸。主役の箱を測って純関数が決める（⑨・`fitSignatureBox`） */
  const [signHostRef, signHostBox] = useMeasuredBox();
  const signBox = fitSignatureBox(signHostBox);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** 仮描きの層（線の先端と端末の予測点）。毎回消して描き直し、署名の画像には入らない */
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const detachTouchRef = useRef<(() => void) | null>(null);
  const strokesRef = useRef<SignatureStroke[]>([]);
  const currentRef = useRef<SignatureStroke | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const pointerTypeRef = useRef<string | null>(null);
  /** この署名の間に落ちた指／ペンの種類を全部（書き直しても消さない —— 一度取ったペンは戻してもらう） */
  const pointerTypesSeenRef = useRef<string[]>([]);
  /* お手本（D 草稿 AHmg1BUZx5oQRxmDovgBJu A v2・大王 2026-10-30）: 入った時に枠の中で指のお手本を一回（約 2.9 秒）。
     触れたら 0.15 秒で消え、自動ではもう出さない。もう一度は「お手本を見る」（指・枠の中）か
     「ペンでも書けます」（ペン・枠の上の小窓・裁定 130）だけ。8 秒書かなければ案内を強める。判定は signGuideReduce */
  const reducedMotion = usePrefersReducedMotion();
  const [guide, dispatchGuide] = useReducer(signGuideReduce, familiarQuiet, signGuideEnter);
  useEffect(() => {
    if (!guide.demo) return;
    const seq = guide.demo.seq;
    const timer = window.setTimeout(() => dispatchGuide({ type: 'DEMO_DONE', seq }),
      guide.demo.fading ? SIGN_BOX_DEMO_FADE_MS : signDemoTotalMs(guide.demo.kind));
    return () => window.clearTimeout(timer);
  }, [guide.demo]);
  // 一画も無い時間を数える。書けば止まり、書き直して 0 画に戻れば頭から（草稿の注記）
  useEffect(() => {
    if (guide.inked) return;
    const timer = window.setTimeout(() => dispatchGuide({ type: 'NUDGE' }), SIGN_NUDGE_MS);
    return () => window.clearTimeout(timer);
  }, [guide.inked]);
  const [summary, setSummary] = useState<SignatureSummary>(
    () => summarizeSignature([], null)
  );

  const ctx = () => canvasRef.current?.getContext('2d') ?? null;

  /**
   * 🔴 <b>画素の器は端末の倍率で作る</b>（2026-09-16）。
   *
   * <p>iPad の devicePixelRatio は 2。700×240 のまま CSS で引き伸ばすと、
   * 実際には 1400×480 の面に 700×240 の絵を拡大した線になり、階段状ににじむ。
   * <b>筆圧で太さが変わる署名</b>を売りにしている頁で、その線がいちばん粗いのは筋が通らない。
   * 保存する PNG も同じだけ精細になる（紙の署名欄と並べても見劣りしない）。</p>
   *
   * <p>⚠️ 記録する座標は <b>700×240 のまま</b>。{@code point()} は要素の実寸から
   * 逆算するので変換の影響を受けず、{@code strokes} も後端へ渡す width/height も動かない。
   * 変わるのは絵の細かさだけ。</p>
   *
   * <p>⚠️ 倍率は 2 で頭を押さえる。3 倍の端末で素直に掛けると器が 4 倍の面積になり、
   * 廃鉄場の古い iPad では描くたびに引っかかる。</p>
   */
  const attachCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
    detachTouchRef.current?.();
    detachTouchRef.current = null;
    canvasRef.current = canvas;
    if (!canvas) return;
    prepareSignCanvas(canvas);
    // 🔴 スクリブルに筆を渡さない（2026-10-14「总有断档」。`utils/inkStroke.ts` の注記）
    detachTouchRef.current = blockSystemTouchHandling(canvas);
  }, []);
  const attachPreview = useCallback((canvas: HTMLCanvasElement | null) => {
    previewRef.current = canvas;
    if (canvas) prepareSignCanvas(canvas);
  }, []);

  /** 画面上の 1 点を署名の論理座標（700×240）へ。rect は 1 回の事件につき 1 度だけ測る */
  const point = useCallback((s: InkSample, rect: DOMRect, fallbackTs: number): SignaturePoint => {
    // 束ねた点は本体の事件より前の時刻のはず。基準の違う値が来ても未来へは跳ばさない
    const ts = Number.isFinite(s.timeStamp) && s.timeStamp > 0 ? Math.min(s.timeStamp, fallbackTs) : fallbackTs;
    if (startedAtRef.current == null) startedAtRef.current = ts;
    const prev = currentRef.current?.[currentRef.current.length - 1];
    return {
      x: roundInk((s.clientX - rect.left) * SIGN_W / rect.width, 1),
      y: roundInk((s.clientY - rect.top) * SIGN_H / rect.height, 1),
      // 束ねた点の時刻が前後しても記録は逆走させない
      t: Math.max(prev?.t ?? 0, roundInk(ts - startedAtRef.current, 1)),
      // ⚠️ 指だと 0 が来る端末が在る。描く太さには下限を敷くが、<b>記録する値は生のまま</b>
      //    （判定は summarizeSignature が持つ）。桁だけ揃える（点が 4 倍に増えても送信量を抑える）
      p: roundInk(s.pressure, 3),
    };
  }, []);

  const previewCtx = () => previewRef.current?.getContext('2d') ?? null;
  const clearPreview = useCallback(() => { previewCtx()?.clearRect(0, 0, SIGN_W, SIGN_H); }, []);

  /* 🔴 送信の合図は「書き終えて手が止まってから」1 度だけ点け、点いたら書き足しても消さない
     （大王 2026-10-10 動画「确认按钮一直在乱跳」）。一画ごとに点け消しすると、文言と光の輪が
     筆の動きに合わせて明滅する。釦そのものは署名が在れば押せる（合図とは別）。 */
  const [cueSettled, setCueSettled] = useState(false);
  /** 枠に一度でも触れたか。触れた瞬間に書き方の案内を消し、全部消したら（書き直す・一画戻すで 0 画）また出す（草稿 ③） */
  const [inked, setInked] = useState(false);
  const cueTimerRef = useRef<number | null>(null);
  const stopCueTimer = useCallback(() => {
    if (cueTimerRef.current !== null) { window.clearTimeout(cueTimerRef.current); cueTimerRef.current = null; }
  }, []);
  useEffect(() => stopCueTimer, [stopCueTimer]);
  const voiceHushedRef = useRef(false);
  useEffect(() => resetCounterSignInk, []);

  const down = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (busy || activePointerRef.current !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    activePointerRef.current = e.pointerId;
    stopCueTimer();   // まだ書いている —— 点ける前なら待ち直す（点いた後は何もしない）
    // 🔴 第一笔で配音を止める（新客も熟客も・大王 2026-11-06）。書き直しで戻っても言い直さない
    if (!voiceHushedRef.current) { voiceHushedRef.current = true; hushCounterVoiceForSigning(); }
    setInked(true);
    dispatchGuide({ type: 'TOUCH' });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointerTypeRef.current = e.pointerType;
    pointerTypesSeenRef.current.push(e.pointerType);
    currentRef.current = null;
    const p = point(e.nativeEvent, e.currentTarget.getBoundingClientRect(), e.timeStamp);
    currentRef.current = [p];
    // 押した瞬間に点を打つ —— 押して離すだけの画（点・濁点・はね）が消えないように
    const c = ctx();
    if (c) drawInkDot(c, p, signatureInkWidth, SIGN_INK);
  }, [point, busy, stopCueTimer]);

  const move = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = currentRef.current;
    if (!stroke || activePointerRef.current !== e.pointerId) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const c = ctx();
    // 🔴 束ねられた点を全部拾う（Pencil は毎秒 240 点・事件は画面の周期で束ねて届く）。
    //    最後の 1 点だけ使うと、速い画が折れ線になり途切れて見えた（2026-10-14）
    for (const s of coalescedSamples(e.nativeEvent)) {
      stroke.push(point(s, rect, e.timeStamp));
      if (c) drawInkSegment(c, stroke, stroke.length - 1, signatureInkWidth);
    }
    // 線の先端は仮描きの層へ。実際に来た点で止める —— 予測点へ伸ばすと墨が筆先の前へ飛び出して縮む（drawInkTail の注記）
    const pc = previewCtx();
    if (pc) {
      pc.clearRect(0, 0, SIGN_W, SIGN_H);
      drawInkTail(pc, stroke, signatureInkWidth);
    }
  }, [point]);

  const up = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    e.preventDefault();
    clearPreview();
    if (currentRef.current && currentRef.current.length > 0) {
      // 仮描きしていた先端を本描きへ（予測点は入れない）
      const c = ctx();
      if (c) drawInkTail(c, currentRef.current, signatureInkWidth);
      strokesRef.current = [...strokesRef.current, currentRef.current];
    }
    currentRef.current = null;
    activePointerRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setSummary(summarizeSignature(strokesRef.current, pointerTypeRef.current));
    if (strokesRef.current.length > 0) {
      stopCueTimer();
      cueTimerRef.current = window.setTimeout(() => { cueTimerRef.current = null; setCueSettled(true); }, COUNTER_SIGN_CUE_SETTLE_MS);
    }
  }, [stopCueTimer, clearPreview]);

  /** 残っている画を描き直す（「一画戻す」のあと）。書いている最中と同じ式（`drawInkStroke`）を通す */
  const redraw = useCallback((strokes: readonly SignatureStroke[]) => {
    const c = ctx();
    if (!c) return;
    c.clearRect(0, 0, SIGN_W, SIGN_H);
    for (const s of strokes) drawInkStroke(c, s, signatureInkWidth, SIGN_INK);
  }, []);

  /** 🔴 一画戻す（大王 2026-10-10・草稿 v3.2）: 最後の一画だけ消す。全部消すのは「書き直す」 */
  const undoStroke = useCallback(() => {
    if (activePointerRef.current !== null || strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    if (strokesRef.current.length === 0) { startedAtRef.current = null; stopCueTimer(); setCueSettled(false); setInked(false); dispatchGuide({ type: 'CLEAR' }); }
    redraw(strokesRef.current);
    setSummary(summarizeSignature(strokesRef.current, pointerTypeRef.current));
  }, [redraw, stopCueTimer]);

  const clear = useCallback(() => {
    // 書いている途中の押下（掌の誤触）は受け流す。釦の顔は変えない（下の「乱跳」の注記）
    if (activePointerRef.current !== null) return;
    strokesRef.current = [];
    currentRef.current = null;
    activePointerRef.current = null;
    startedAtRef.current = null;
    const c = ctx();
    if (c) c.clearRect(0, 0, SIGN_W, SIGN_H);
    stopCueTimer();
    setCueSettled(false);
    setInked(false);
    dispatchGuide({ type: 'CLEAR' });
    setSummary(summarizeSignature([], pointerTypeRef.current));
  }, [stopCueTimer]);

  const submit = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || activePointerRef.current !== null || busy) return;
    onPenUsage?.(penWasUsed(pointerTypesSeenRef.current));
    onSubmit({
      pngBase64: canvas.toDataURL('image/png'),
      strokes: strokesRef.current,
      summary,
      width: SIGN_W,
      height: SIGN_H,
    });
  }, [onSubmit, onPenUsage, summary, busy]);

  const usable = isSignatureUsable(summary);
  /* 🔴 <b>書いている間も釦の顔を変えない</b>（大王 2026-10-10 動画「签名的过程中，下面的确认按钮一直在乱跳」）。
     以前は送信・一画戻す・書き直す・もどるを `drawing` で disabled にしていたので、一画ごとに
     灰色⇄青が入れ替わり、送信の合図（文言と脈動・CounterNextAction）も一画ごとに出し直していた。
     書いている途中の押下は<b>各処理の冒頭で受け流す</b>（submit・undoStroke・clear・下の back）——
     掌の誤触から守るのは今までどおりで、見た目だけが静かになる。 */
  const back = onBack ? () => { if (activePointerRef.current === null) onBack(); } : null;
  // 小さすぎる署名は灰色の一行で頼むだけ（送信は止めない・草稿 v3.2 M2）。summary が変わるたびに描き直される
  const small = summary.strokeCount > 0 && isSignatureSmall(strokesRef.current);

  return (
    <div className="counter-signature-screen relative h-full min-h-0 overflow-y-auto"
      style={{ userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent' }}>
    {/* 高さが短い窓では頁全体をスクロールし、署名欄を切り取らない。 */}
    <div className="h-full" style={{ minHeight: 520 }}>
    <FaceLayout
      tightGap
      title={driverSummary ? `${driverSummary.driverName} ／ ${driverSummary.companyName}` : t(sale ? 'counterTablet.sale.sign.title' : quickSummary ? 'counterTablet.sign.title' : 'counterTablet.sign.titlePersonal')}
      titleTestId={driverSummary ? 'counter-sign-driver' : undefined}
      /* A（D 草稿 AHmg1BUZx5oQRxmDovgBJu）: 副文は青い大字の案内。会社の快签だけは会社名／車号のまま（誰の伝票かを見せる行） */
      subtitle={quickSummary ? `${quickSummary.companyName} ／ ${quickSummary.plateNo}`
        : <SignGuideLine phase={signLinePhase(guide, cueSettled)}
            submitLabel={t(sale ? 'counterTablet.sale.sign.submit' : 'counterTablet.sign.submit')} clearLabel={t('counterTablet.sign.clear')} />}
      /* 改版 2: 「指で／ペンで」は枠の外（副文の行の右端）。枠の中には字を置かない */
      /* 🔴 小さい署名の案内は<b>この行の右端</b>で「指で／ペンで」と入れ替える（大王 2026-10-14 実機「一碰框就突然变小」）。
         以前は送信釦の上に行を<b>足して</b>いたので、柱が 1 行ぶん低くなり、柱の高さで決まる署名欄が
         触れた瞬間に縮んでいた（最初の一画は必ず小さい）。この行の高さは「指で／ペンで」の札と同じ 40px に揃え、
         入り切らなければ省略して<b>折り返さない</b> —— 行の高さが 1px でも動けば欄の大きさが動く。
         書き始めた客に「指でも書けます」はもう要らないので、入れ替えて失う物は無い。枠の中には置かない（改版 2）。 */
      subtitleAside={small
        ? <p className="h-10 min-w-0 flex-1 truncate text-right text-xl font-bold leading-10 text-neutral-500" data-testid="counter-sign-small"
            title={t('counterTablet.sign.small')}>{t('counterTablet.sign.small')}</p>
        : <SignWays onPen={() => dispatchGuide({ type: 'REPLAY', kind: 'pen' })} />}
      // 2026-09-30: 操作帯を一行へ詰め、署名の実寸を広げる。紙・保存の論理比は維持。
      mainFill
      mainFade={false}
      main={
        <div className="flex h-full min-h-0 w-full flex-col">
        {/* 帯は測る箱の外に置く —— 署名欄の実寸は帯を除いた残りから決まる */}
        {resignBanner && <CounterResignBar notice={{ kind: 'sign' }} />}
        <div ref={signHostRef} className="flex min-h-0 w-full flex-1 items-center justify-center">
          {signBox && (
          <div className="counter-sign-pad" data-pad={inked ? 'inked' : 'empty'} data-nudge={guide.nudge && !inked ? 'yes' : 'no'} data-testid="counter-sign-pad"
            style={{ width: `${signBox.width}px`, height: `${signBox.height}px` }}>
          <canvas
            ref={attachCanvas}
            width={SIGN_W}
            height={SIGN_H}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onLostPointerCapture={up}
            onContextMenu={event => event.preventDefault()}
            // 🔴 `onPointerLeave` は置かない（2026-09-16）。`setPointerCapture` があるので
            //    枠から出ても pointermove は canvas に届き続けるのに、leave で `up` を呼ぶと
            //    `currentRef` が null になり、指を離さずに枠内へ戻っても `move` が冒頭で return する
            //    ——<b>指は動いているのに何も出ない</b>。終了は up / cancel の 2 つで足りる。
            // ⚠️ touch-action を切らないと、指でなぞった瞬間に画面がスクロールして
            //    線が 1 本も引けない（実機でしか判らない形）
            style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none',
              WebkitTapHighlightColor: 'transparent', backgroundColor: '#ffffff', width: `${signBox.width}px`, height: `${signBox.height}px` }}
            className="bg-white"
            data-testid="counter-sign-canvas"
            data-fits={signBox.fits ? 'yes' : 'no'}
            data-shortfall={signBox.shortfallPx}
          />
          {/* 仮描きの層（線の先端）。触れない・署名の画像に入らない */}
          <canvas ref={attachPreview} width={SIGN_W} height={SIGN_H} aria-hidden="true"
            data-testid="counter-sign-preview"
            style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none',
              width: `${signBox.width}px`, height: `${signBox.height}px` }} />
          {/* 書き方の案内（枠の名前・下線・透かし・枠の中の指のお手本）。絵だけで触れない・署名の画像に入らない */}
          <SignaturePadGuide box={signBox} motion={!reducedMotion}
            demo={guide.demo?.kind === 'finger' ? { seq: guide.demo.seq, fading: guide.demo.fading } : null} />
          {/* ペンのお手本の小窓（枠の上に浮く・触れない・canvas には描かない・裁定 3／111／130）。押し直すと key で頭から */}
          {guide.demo?.kind === 'pen' && <CounterSignMiniDemo key={guide.demo.seq} kind="pen" motion={!reducedMotion} />}
          </div>
          )}
        </div>
        </div>
      }
      aside={
        <>
          {/* 会社の快签でもナンバーは直させない（係員が PC で入れる・大王 2026-10-18）。
              違うと言う客には「係員をお呼びください」とだけ出す —— 署名は止めない */}
          {plateDeny === 'offer' && (
            <button type="button" disabled={busy} onClick={() => { setPlateDeniedFor(counterPlateKey(quickPlate)); emitCounterTabletSignal({ kind: 'plateNotMine' }); }}
              className={`counter-press min-h-[56px] self-start rounded-2xl border-2 border-neutral-300 px-4 text-xl font-bold ${DISABLED_LOOK}`}
              data-testid="counter-sign-plate-not-mine">
              {t('counterTablet.plate.notMine')}
            </button>
          )}
          {plateDeny === 'callStaff' && (
            <p data-no-jump="replace" role="status" className="flex min-h-[56px] items-center text-xl font-bold text-neutral-700" data-testid="counter-sign-plate-call-staff">
              {t('counterTablet.plate.callStaff')}
            </p>
          )}
          {/* 利用目的（裁定 15-2: 送信釦の上に固定・勾選箱は置かない）。
              🔴 ここだけは短くしない —— 個人情報保護法の利用目的の明示そのもので、
              文言は大王が裁定 46-1 で選んだ D 案。ADMIN が設定画面で直せる（裁定 64-4）。 */}
          {/* 草稿 v3.2: 利用目的は 20px（18px から）。文言は変えない */}
          {/* 右端の「お手本を見る」はいつも在る（出し入れで行を動かさない・裁定 111）。
              精修 v1 ⑥（大王 11-03）: 「一画戻す」「書き直す」は枠の無い薄い灰字で、書き損じた客が見つけられなかった ——
              「お手本を見る」と同じ列へ寄せ、枠の付いた押せる見た目にする（並び: 一画戻す → 書き直す → お手本を見る） */}
          {/* 大王 11-06（D 草稿 FTATEE7u38ksiW8HifoXca 方案 A）: 同意文は一行まるごと・道具は次の行で左（右半は押せない理由の案内の席） */}
          <p className="text-xl leading-relaxed text-neutral-600" data-testid="counter-sign-consent">
            {sale ? t('counterTablet.sale.sign.hint') : quickSummary ? t('counterTablet.quick.signConsent') : consentText}
          </p>
          <div className="flex items-center gap-3" data-testid="counter-sign-toolrow" style={{ height: 52 }}>
            <div className="flex shrink-0 items-center gap-3" data-testid="counter-sign-tools">
              <button
                type="button"
                onClick={undoStroke}
                disabled={busy || summary.strokeCount === 0}
                className={SIGN_TOOL_CLASS}
                data-testid="counter-sign-undo"
              >
                <span aria-hidden="true">↶</span>{t('counterTablet.sign.undo')}
              </button>
              <button
                type="button"
                onClick={clear}
                disabled={busy}
                /* 9-20「書き直す」は戻るより弱く: 戻るは左下の大きな枠、こちらは道具の列の小さな札 —— 同じ顔にはならない */
                className={`counter-sign-redo ${SIGN_TOOL_CLASS}`}
                /* A: 書き終えて手が止まったら青い輪郭（内側に描くので外寸は変わらない） */
                data-redo={inked && cueSettled ? 'yes' : 'no'}
                data-testid="counter-sign-clear"
              >
                <span aria-hidden="true">⟲</span>{t('counterTablet.sign.clear')}
              </button>
              <ShowExampleChip tall disabled={busy} onClick={() => dispatchGuide({ type: 'REPLAY', kind: 'finger' })} />
            </div>
          </div>
          {/* 🔴 <b>押せない理由を釦そのものに言わせる</b>（2026-09-17・§0.0）。
              署名が無いうちは灰色なのは正しいが、それまで<b>なぜ押せないかは
              どこにも書いていなかった</b> —— 副文の『枠の中にお名前を』は柱の上のほうに在り、
              客の目が最後に通るのは釦。`ProfileFace` が電話で採ったのと同じ形で、
              高さは 1px も増えない。 */}
          <div
            className="relative flex items-stretch gap-5"
            data-testid="counter-actions"
            style={{ minHeight: 'var(--counter-primary-h, 72px)' }}
          >
            {onBack && (
              <div className="w-[30%] max-w-[256px] shrink-0 rounded-2xl border-2 border-slate-300">
                <FaceBack onClick={back!} disabled={busy} testId="counter-sign-back">
                  {t('counterTablet.back')}
                </FaceBack>
              </div>
            )}
            <div className="min-w-0 flex-1">
              <FacePrimary onClick={submit} disabled={!usable || busy} cuePaused={!cueSettled} testId="counter-sign-submit" hintPlacement="toolrow" busyLabelKey={busy ? 'counterTablet.busy.sending' : null}
                cueLabelKey={sale ? 'counterTablet.sale.sign.submit' : undefined}
                /* 草稿 ③（大王 10-11）: 釦は送信の名のまま灰色、押せない理由は上の 1 行に青で（何も間違っていない・次にすること） */
                reason={usable ? null : { key: 'counterTablet.sign.needSignature', tone: 'todo' }}>
                {t(sale ? 'counterTablet.sale.sign.submit' : 'counterTablet.sign.submit')}
              </FacePrimary>
            </div>
          </div>
        </>
      }
    />
    </div>
    </div>
  );
}
