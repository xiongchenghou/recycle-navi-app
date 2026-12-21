import { CounterSplitDrinkCell, CounterSplitDrinkFace, CounterSplitHandBackFace, CounterSplitNextFace, CounterSplitResignBar, CounterSplitTurnChip } from '../components/counter/CounterSplitFaces';
import { counterDisplayHeld, counterSplitPage, displayDetailsRev, SPLIT_NEXT_TIMEOUT_MS, splitConfirmFailureStays, splitDetailsAwaitsPc, splitMineStillSeen, splitResignOf } from '../utils/slipSplitTurn';
import { SaleDetailsFace } from '../components/counter/SaleDetailsFace';
import { parseCounterInvoiceConfirm, type CounterInvoiceAnswer } from '../utils/counterInvoiceConfirm';
import type { CounterOffSlipLine } from '../utils/counterStampLine';
import { CounterNextActionScope } from '../components/counter/CounterNextAction';
import CounterJoinFace from '../components/counter/CounterJoinFace';
import { counterNextActionBlocked } from '../utils/counterNextAction';
import { resolvedAdvance } from '../utils/counterResolvedAdvance';
import { counterReceptionMode, isCorporateQuick, counterEntryStep, canHydrateCounterPerson, prepareCounterSession, quickDetailsConfirmation } from '../utils/counterReception';
import { counterPcCompanyId, counterRegistrationReady, counterRegistrationPersonChanged, counterRegistrationValue, restoreCounterPcCompanyDisplay } from '../utils/counterRegistrationIdentity';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { I18nContext, type I18nContextValue } from '../i18n/LanguageProvider';
import { translate, type Locale, type TranslateParams, type TranslationKey } from '../i18n';
import { useI18n } from '../i18n/useI18n';
import { useLocaleTable } from '../i18n/useLocaleTable';
import { useCompanySettingsStore } from '../stores/useCompanySettingsStore';
import CounterFaceScan from '../components/counter/CounterFaceScan';
import { agentSplitNotSame,
  getCounterRegistration,
  selectCounterRegistration,
  confirmCounterRegistration,
  resolveCounterDocument,
  type CounterRegistrationState,
  type CounterPartySelection,
  clearCounterCredential,
  confirmCounterSession,
  getCounterCredential,
  getCounterDeviceName,
  getCounterShiftMode,
  isCounterCredentialRejected,
  isCounterPollIdle,
  fetchCurrentCounterSession,
  markCounterStep,
  postCounterCompanyCheck,
  isCompanyCheckStale,
  type CounterCompanyCheckAction,
  pollCounterSession,
  postCounterSignature,
  postSaleDetailConfirmation,
  isSaleConfirmStale,
  isSignatureLocked,
  isCounterManualSourceChanged,
  rejectCounterSession,
  requestCounterIdExit,
  sendCounterTabletNotice,
  saveCounterCredential,
  saveCounterDeclared,
  type ClaimedCounterSession,
  type CounterIdDocumentReading,
  isNoReturningTestCustomer,
  type CounterTestPersona,
} from '../api/counterAgent';
import { fetchCounterPriceNotifyState, markCounterPriceNotifyShown, markCounterReviewShown, probeCounterLockdown, setCounterPriceNotify } from '../api/counterAgent';
import {
  NO_PRICE_NOTIFY, PRICE_NOTIFY_TEXT_VERSION, initialPriceNotifySwitch, latchPriceNotify, priceNotifyCardOn, priceNotifyChipOn, priceNotifyCovered,
  priceNotifyFailed, priceNotifyFor, priceNotifyPressed, priceNotifyResultUnknown, priceNotifySettled, type PriceNotifyLatch, type PriceNotifySwitch,
} from '../utils/counterPriceNotify';
import type { CounterPriceNotifyView } from '../components/counter/CounterPriceNotify';
import DeviceLockdownOverlay from '../components/DeviceLockdownOverlay';
import { NO_REVIEW_ASK, reviewAskFor, reviewBigHoldLeft, reviewDoneOpensBig, reviewOnDetails, reviewOnDone, type ReviewAskState } from '../utils/counterReviewAsk';
import { CounterReviewCorner } from '../components/counter/CounterReviewAsk';
import { greetReturningFor, nextGreetReturning } from '../utils/counterFaceGates';
import { toast } from 'sonner';
import {
  plateBaseline,
  plateChangedByOther,
  plateSlotOf,
  type CanonicalPlate,
} from '../utils/counterPlateSync';
import {
  COUNTER_IDLE_SYNC_MS,
  decideCounterIdleSync,
  nextLastSent,
  nextRejectedDeclared,
} from '../utils/counterIdleSync';
import { nextCompanyBlockedDeclared } from '../utils/counterCompanySelection';
import { decideCounterSessionPoll } from '../utils/counterSessionPoll';
import { createEpochGuard } from '../utils/epochGuard';
import type { CounterShiftMode } from '../utils/counterShift';
import { getApiErrorMessage } from '../api/client';
import { setTNowPageLocale } from '../utils/tNow';
import { counterResignNotice, counterResignSignBanner, isCounterPrintedRefusal, type CounterResignNotice } from '../utils/counterResign';
import {
  parseCounterDisplay,
  resolveCounterFace,
  shouldPlayIdleVideo,
  COUNTER_VEIL_AFTER_MS,
  type CounterIdDocument,
  shownCustomerAddress,
  shownContactBirthDate as shownContactBirthDateFor,
} from '../utils/counterTablet';
import {
  counterProgress,
  counterRouteSegments,
  isCounterCompact,
  isKnownCounterStep,
  previousProfilePage,
  serializeSignature,
  buildSignaturePayload,
  visibleShellHeight,
  visibleShellOffset,
  type CounterProfilePage,
  counterAddressNotice,
} from '../utils/counterFlow';
import { cleanCounterIdName, counterNameNeedsEyeCheck, profilePageAfterScan } from '../utils/counterFlow';
import type { CounterPartyKind, CounterRegistrationKind } from '../utils/counterFlow';
import { counterRescanManualForSelection, type CounterRescanManual } from '../utils/counterRescanManual';
import { ID_DOCUMENT_IS_FAKE, readIdDocument as readFakeIdDocument } from '../utils/counterFakeIdDocument';
import { buildCounterDeclared, counterShownName } from '../utils/counterDeclared';
import { autoCloseOverdue, autoCloseSecondsLeft, nextAutoCloseDeadline, awaitPollDelayMs, endedAction, endedUxEvent, idleStateWhileServing, ignoreClearedSession, nextIdleMs, reopenedForReconfirm, shouldClearForIdle } from '../utils/counterAwaitPc';
import { canConfirmSale, saleConfirmState } from '../utils/counterSaleConfirm';
import { counterBackDestination } from '../utils/counterBack';
import { currentVisitPlate, readingBelongsToScan, returningPhone } from '../utils/counterReturningPrefill';
import { runningEntryAsset, entryAssetOf, shouldSwapCounterBuild, forcedReloadPending, COUNTER_FORCED_RELOAD_DONE_KEY } from '../utils/counterAssetBuild';
import { readIdDocument as readRealIdDocument, readingIsEmpty, captureCounterDocumentSource } from '../utils/counterIdDocument';
import { sendNoIdNotice, type NoIdNoticeState } from '../utils/counterNoIdNotice';
import { readForSession } from '../utils/counterIdRead';
import { noFrameTraceTag, traceScreen } from '../utils/counterScreenTrace';
import { useCounterScanner } from '../hooks/useCounterScanner';
import { useScanPageCameraRetried } from '../hooks/useScanPageCameraRetried';
import { noFrameNextStep } from '../utils/counterScanPicture';
import { resolveCounterIdFace, shouldAdoptServerReading, shouldEnterDeclareFace } from '../utils/counterIdExit';
import { unlockCounterVoice } from '../utils/counterArrivalVoice';
import { counterNoIdNeeded } from '../utils/counterNoIdNeeded';
import { counterScannedIdThisVisit, counterTakeBackCueDue, counterTrayIntakeId, storedFrontIntakeIdOf } from '../utils/counterTakeBack';
import { playCounterTakeBackCue, unlockCounterTakeBackVoice } from '../utils/counterTakeBackVoice';
import { counterVoiceLang, hushCounterVoiceNow, playCounterPressHereCue, unlockCounterPageVoice } from '../utils/counterPageVoice';
import { counterPageCue, counterSplitCue, type CounterPageCueInput } from '../utils/counterPageCue';
import { useCounterPageVoice } from '../hooks/useCounterPageVoice';
import { counterConfirmThanksInput, counterDrinkNotice, counterDrinkPay, DONE_FACE_MS } from '../utils/counterDrinkPerk';
import { sendPerkChoice } from '../api/counterPerks';
import { CounterPerkCell, CounterPerkOverlay } from '../components/counter/CounterPerkTray';
import { useCounterSplitDrinkTimers } from '../hooks/useCounterSplitDrink';
import {
  SPLIT_DRINK_CUE_MS, splitDrinkCell, splitDrinkCueOn, splitDrinkDisplayTier, splitDrinkDrop, splitDrinkDropsOnEnd, splitDrinkEntryDue, splitDrinkHintKey, splitDrinkInviteKey,
  splitDrinkPageNeeded, splitDrinkPerkAutoDue, splitDrinkPerkOpensAtEntry, splitDrinkPreviewKey, splitDrinkPrimaryKey, splitDrinkRole, splitDrinkSubKey,
  splitDrinkMachineAtEntry, splitDrinkTimeoutSendsNotYet, splitSlotPrefetchActive, type SplitDrinkHold,
} from '../utils/counterSplitDrink';
import { useCounterPerk } from '../hooks/useCounterPerk';
import { perkNewAutoCloseDeadline, perkNewIgnoreIdleClosed, perkNewShowKey, type PerkNewIdleClosed } from '../utils/counterPerkNew';
import { CounterPerkNewOverlay } from '../components/counter/CounterPerkNew';
import { counterDoneView, type CounterDoneView } from '../utils/counterDone';
import { CounterDoneFace } from '../components/counter/CounterDoneFace';
import {
  addDrinkBigBoxSeen, counterDrinkBigBoxEligible, counterDrinkBigBoxOpens, readDrinkBigBoxSeen, writeDrinkBigBoxSeen,
} from '../utils/counterDrinkBigBox';
import { isFamiliarQuiet, isFamiliarSilent, setCounterVoiceFamiliar, setCounterVoiceFamiliarReporter } from '../utils/counterVoiceFamiliar';
import { emitSlotCue, slotAlreadyPlayed, slotCueOn, slotDetailsCueDue, slotWaitActive, type SlotResult, type SlotTier } from '../utils/counterSlot';
import { useCounterWaitSlot } from '../hooks/useCounterWaitSlot';
import { useCounterSlotVoice } from '../hooks/useCounterSlotVoice';
import { setCounterSlotSfxOn, unlockCounterSlotSfx } from '../utils/counterSlotSfx';
import { isCounterVoiceCueOn } from '../utils/counterVoiceSwitches';
import { CounterSlotLive, type SlotPhaseListener } from '../components/counter/CounterSlotMachine';
import { CounterDrinkBigBox } from '../components/counter/CounterDrinkBigBox';
import { CounterSlotStage } from '../components/counter/CounterSlotStage';
import { SLOT_STAGE_CAP_MS, slotAfterPerkDone, slotEndDelayMs, slotReturnsAfterConfirm, slotStageEligible, slotStageOn } from '../utils/counterSlotStage';
import { reportVoicePageSeen, toggleCustomerVoice } from '../api/counterVoiceCues';
import CounterVoiceChip from '../components/counter/CounterVoiceChip';
import { applyCounterVoiceChipPress, counterVoicePressStale, counterVoiceBaseline, counterVoiceChipMuted, counterVoiceChipNoticeKey, COUNTER_VOICE_CHIP_NOTICE_MS, type CounterVoiceChipPress } from '../utils/counterVoiceChip';
import { useCounterVoiceSwitchSync } from '../hooks/useCounterVoiceSwitchSync';
import { CounterTakeBackOverlay } from '../components/counter/CounterTakeBack';
import { CounterPenReturnHint } from '../components/counter/CounterPenGuide';
import { PEN_RETURN_HINT_MS, penReturnHintApplies, type PenReturnMark } from '../utils/counterPenGuide';
import { SCAN_MIN_SWEEP_MS, SCAN_READ_OK_HOLD_MS, scanSweepRemainingMs, testScanButton, type ScanPhase } from '../utils/counterScanFace';
import type { CapturedFrame } from '../utils/counterIdDocumentCapture';
import type { CounterStep } from '../api/counter';
import { counterCompanyGate, companyConfirmKey, counterCompanyConfirmed } from '../utils/counterCompanyCheck';
import { CompanyCheckFace, type CompanyCheckResult } from '../components/counter/CompanyCheckFace';
import CounterPortraitNotice from '../components/counter/CounterPortraitNotice';
import { useCounterScreenRecorder } from '../hooks/useCounterScreenRecorder';
import { trackCounterUx, useCounterUxFlusher, useCounterUxPage } from '../hooks/useCounterUx';
import { counterScanRetryControl, counterUxPage, counterUxSessionId } from '../utils/counterUxPage';
import { TABLET_NOTICE_HEARTBEAT_MS, counterTabletNoticeFlags, counterTabletNoticeKey, counterTabletNoticePage, onCounterTabletSignal } from '../utils/counterTabletNotice';
import { blurAfterTap } from '../utils/counterTapFocus';
import { counterLinkUnstable, isAlreadyEnded, NOT_ME_BACKGROUND_RETRY_MS, sendNotMe } from '../utils/counterTabletHonesty';
import { IdleVoiceCredit } from '../components/counter/IdleVoiceCredit';
import { IdleAnimFace } from '../components/counter/IdleAnimFace';
import { counterIdleFaceKind, emitCounterLocalePick } from '../utils/counterIdleAnim';
import { COUNTER_CONSENT_VERSION, COUNTER_QUICK_CONSENT_VERSION } from '../api/counter';
import {
  DetailsFace,
  FaceLayout,
  FacePrimary,
  FaceSecondary,
  ProfileFace,
  ScanFace,
  SignatureFace,
  WaitForOperatorFace,
} from '../components/counter/CounterFaces';
import { CounterOfflineFace, CounterWaitDots } from '../components/counter/CounterWaitFaces';
import DemoBadge from '../components/demo/DemoBadge';

/**
 * カウンター受付端末（iPad）の画面（V93・便 2「骨」）。
 *
 * <h2>🔴 この画面は Layout / PinGate の<b>外</b>に居る</h2>
 *
 * <p>操作員の JWT を持たず、PIN も聞かれない。持っているのは設備資格 1 本だけで、
 * 叩けるのは「この 1 回の接客」に関する 4 つの端点だけ（裁定 B-12）。
 * 端末を持ち去られても<b>顧客を 1 件も引けない</b>のが、この設計の肝。</p>
 *
 * <h2>🔴 言語は日本語で始める（全体の既定は中国語）</h2>
 *
 * <p>アプリ全体の既定は `zh-CN`（大王が使うため）だが、<b>この面を見るのは日本のお客様</b>。
 * だから {@link I18nContext} の上書き口を使って<b>この画面だけ</b> `ja-JP` から始める。
 * 客が切り替えても<b>全体の設定は動かさない</b> —— 同じ iPad を操作員が触ったときに
 * 言語が変わっていると事故になる。</p>
 *
 * <h2>便 2 の範囲</h2>
 *
 * <p>ここで確かめるのは「PC で押した → iPad が光る → 客が答えた → PC に返る」の <b>1 往復</b>だけ。
 * 明細の確認・筆圧つき署名は便 3、証件の読み取りは便 6。</p>
 */
/**
 * 🔴 <b>いま実際に見えている高さ</b>を返す（2026-09-16）。
 *
 * <p>CSS の `100svh` は<b>ソフトキーボードでは縮まない</b>。iOS はキーボードを出しても
 * レイアウトビューポートを変えないので、殻は 768px のまま・キーボードは y≒418 から下を
 * 覆う ——「この内容にする」も「前へもどる」も「係員を呼ぶ」も<b>全部その下</b>になる。
 * 以前は body がスクロールできたので iOS が焦点を寄せる余地があったが、
 * はみ出さない殻（`overflow-hidden`）を入れた結果、<b>頁は 1px も動かせない袋小路</b>に
 * なっていた。客に残る出口は iPad キーボード右下の「隠す」キーだけで、
 * それは困った客が見つける物ではない。</p>
 *
 * <p>だから殻の高さを {@code visualViewport}（＝キーボードを差し引いた実寸）に追わせる。
 * 柱が 768→約 420 に縮み、{@code FaceLayout} の主役（`min-h-0 flex-1`）が差を吸うので、
 * 見出し・釦・脚は<b>今の順と大きさのまま</b>キーボードの上に残る。</p>
 *
 * <p>⚠️ 未対応の端末では null を返し、CSS の `100svh` のままにする（勝手に縮めない）。</p>
 *
 * <p>⚠️ <b>ピンチ拡大でも縮む</b>ので、そのまま書き写さない。判断は
 * {@link visibleShellHeight}（純関数・並行窓口の作法 ⑦）が持つ ——
 * 拡大中は null を返して CSS の `100svh` へ戻す。`scroll` も購読するのは、
 * 拡大したまま指を滑らせている間も倍率が変わるため。</p>
 */
/**
 * 🔴 <b>測れないときは「詰める側」へ倒す</b>（2026-09-16）。
 *
 * <p>以前は {@code visualViewport} が無い／取れない環境で <b>null のまま</b>だった。
 * {@code isCounterCompact(null)} は false ＝<b>広いほうの版面</b>を選ぶので、
 * 実際には狭い端末で署名欄も明細も証件枠も同時に溢れる —— しかも
 * 「測れなかった」ことは画面のどこにも出ないので、誰も気づけない。</p>
 *
 * <p>{@code window.innerHeight} は visualViewport ほど正確ではない（ソフトキーボードや
 * ピンチを反映しない）が、<b>何も測らないよりは必ず良い</b>。安全側＝詰める側へ倒れる。</p>
 */
function useVisibleHeight(): { height: number | null; offset: number } {
  const [height, setHeight] = useState<number | null>(null);
  // キーボードで iOS が窓を下へずらした量（殻をその分下げる・visibleShellOffset）
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) {
      // 退路: 窓の高さで代用する。追従も window の resize で行う
      const fallback = () => setHeight(window.innerHeight || null);
      fallback();
      window.addEventListener('resize', fallback);
      return () => window.removeEventListener('resize', fallback);
    }
    const sync = () => {
      // visibleShellHeight はピンチ拡大中に null を返す。そのときも
      // 「測れない」状態に戻さず、窓の高さへ落とす（広い版面へ跳ね返らせない）
      setHeight(visibleShellHeight(vv, window.innerHeight) ?? window.innerHeight ?? null);
      setOffset(visibleShellOffset(vv));
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, []);
  return { height, offset };
}

export default function CounterTabletPage() {
  // ⚠️ この画面だけの言語。全体の store は触らない
  const [locale, setLocale] = useState<Locale>('ja-JP');
  // React の外の文言（通信エラー等）も客の言語で出す。全体の store へは書かない
  useLayoutEffect(() => {
    setTNowPageLocale(locale);
    return () => setTNowPageLocale(null);
  }, [locale]);
  const { height: visibleHeight, offset: visibleOffset } = useVisibleHeight();
  // 指で押した釦に焦点（青枠）を残さない。キーボードの焦点は残す（blurAfterTap）
  const shellRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onClick = (e: MouseEvent) => blurAfterTap(e, shellRef.current);
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  // B6: 客が中文・英語へ切り替えた瞬間に表が無ければ読み、届いたら描き直す（世代を依存に入れる）
  const tableVersion = useLocaleTable(locale);
  const i18n = useMemo<I18nContextValue>(
    () => {
      void tableVersion;
      return {
        locale,
        // 待機の説明（第 3 版）へ「客が選んだ」を知らせる。同じ言語の押し直し・日本語へ戻すも届く（Codex #1802 P2）
        setLocale: (next: Locale) => { setLocale(next); emitCounterLocalePick(next); },
        t: (key: TranslationKey, params?: TranslateParams) => translate(locale, key, params),
      };
    },
    [locale, tableVersion]
  );

  return (
    <I18nContext.Provider value={i18n}>
      {/* 緊急ロック（裁定 300）: 停止画面を上に被せるだけ。下の画面は外さない＝解除で元の画面へ戻る */}
      <DeviceLockdownOverlay variant="customer" probe={probeCounterLockdown} />
      {/* 演示套件の「デモ」札（D 稿 ②）。殻（transform を持つ）の外に置く —— 中だと fixed が殻に縛られる。押せない・本番は何も描かない */}
      <DemoBadge short />
      {/* 🔴 固定明色。端末の暗色設定に従わない（裁定 5-4） ——
          廃鉄場の窓際で暗色になると、客には何も読めない */}
      {/* 🔴 高さの根拠は<b>ここ 1 つだけ</b>（2026-09-16）。以前は外が `min-h-screen`(100vh)・
          内が `counter-shell`(100svh) で、iPad Safari では 100vh > 100svh なので
          差の約 50px がそのまま body のスクロール量として残っていた ——
          明細を最後まで見た指が頁ごと 50px 持ち上げ、「係員を呼ぶ」が折り目の下へ落ちる。
          ⚠️ PC のブラウザを 1024×768 にしても 100vh==可視なので<b>絶対に再現しない</b>。 */}
      <div
        className="counter-shell overflow-hidden bg-white text-neutral-900"
        /* 🔴 高さだけでなく<b>位置も</b>見えている窓に合わせる（Q-20260927-15・visibleShellOffset）。
           transform は版面の流れを変えないので、頁の高さ（＝スクロール量）は増えない */
        style={visibleHeight != null
          ? { height: `${visibleHeight}px`, ...(visibleOffset > 0 ? { transform: `translateY(${visibleOffset}px)` } : {}) }
          : undefined}
        data-testid="counter-tablet"
        ref={shellRef}
      >
        {/* 🔴 <b>柱の持ち分が版面の前提（663px）に届くか</b>を、ここで 1 度だけ決めて配る
            （2026-09-16）。この画面はただの Safari のタブで開くので、横置きの既定構成では
            100svh ≒ 717 —— 柱は 612px しか無く、署名欄は下 41px が切れ、明細は 2 行も入らない。
            詰めるのは署名欄の最大幅と明細の行の余白だけ。段階は<b>この 1 つ</b>。 */}
        <CounterTabletBody compact={isCounterCompact(visibleHeight)} />
      </div>
      {/* 「顔で探す」: 操作員が PC で押した間だけ、受付の頁の上に顔読み取りの頁を被せる（下の頁は動かさない・裁定 111） */}
      <CounterFaceScan />
      {/* 🔴 縦にされたら全画面で「横にしてください」（裁定 71-18・三語同時）。版面の外に重ねるだけ（裁定 111） */}
      <CounterPortraitNotice />
    </I18nContext.Provider>
  );
}

/** 連続で何回空振りしたらオフラインと言うか。1 回の失敗では言わない（電波は揺れる）。 */
const OFFLINE_AFTER_CONSECUTIVE_FAILURES = 3;

/** 完了画面を出しておく時間（裁定 25-3）。 */
/* 便3 後半（2026-09-20）: 接客中の巡回は<b>長ポーリング</b>になったので
   `SERVING_REFRESH_MS` は消えた。長ポーリングが効かない後端に当たったときの
   落とし所は `utils/counterSessionPoll.ts` の `COUNTER_SESSION_POLL_FALLBACK_MS`。 */

/** 配られた版を見に行く刻み。待機中にしか効かないので、頻繁である必要は無い。 */
const BUILD_LOOK_MS = 120_000;

/** 取消を名乗ってから待機へ戻るまで（裁定 4-3「3 秒後に待機へ」） */
const CANCELLED_FACE_MS = 3_000;

/** 模擬スキャンの「撮った枠」。画像は空 —— 上げずにサーバーが合成の証件を預ける（{@code readIdDocument} の testScan）。 */
const testScanFrame = (): CapturedFrame => ({ cropped: true, imageBase64: '', mime: 'image/jpeg', width: 0, height: 0 });
/** 「テスト用：読めなかった」の「撮った枠」＝何も撮れなかった。本番で台に何も見えない便（NO_FRAME）と同じ道を通す */
const testScanNoFrame = (): CapturedFrame | null => null;

function CounterTabletBody({ compact }: { compact: boolean }) {
  const { t, locale } = useI18n();
  // 会社名とロゴ。`/auth/branding` は公開端点なので JWT の無い iPad でも引ける
  const fetchBranding = useCompanySettingsStore((s) => s.fetch);
  useEffect(() => { void fetchBranding(); }, [fetchBranding]);
  const [credential, setCredential] = useState<string | null>(() => getCounterCredential());
  // 画面を PC へ映す（大王 2026-10-16）。資格がある間だけ・失敗しても業務は止めない
  useCounterScreenRecorder(credential);
  /* 使用統計（大王 2026-10-18「像 google 分析一样」）: 頁・釦・止められた所を裏で束にして送る。失敗は黙って捨てる */
  useCounterUxFlusher(Boolean(credential));
  const [deviceName, setDeviceName] = useState<string | null>(() => getCounterDeviceName());
  /** 入った回の種類（V123）。TEST なら右上に「テスト」を出し続ける */
  const [shiftMode, setShiftMode] = useState<CounterShiftMode | null>(() => getCounterShiftMode());
  const [session, setSession] = useState<ClaimedCounterSession | null>(null);
  /** 客が右上の音声札を押した向き（大王 11-24）。サーバの印が変わるまで・保存に失敗しても、この受付ではこれが効く */
  const [voicePress, setVoicePress] = useState<CounterVoiceChipPress | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<{ key: TranslationKey; at: number } | null>(null);
  const receptionMode = counterReceptionMode(session);
  const quick = isCorporateQuick(session);
  /**
   * 資格が断られた（回が閉じた・無効化された）ときの始末。<b>待機の輪詢と接客中の輪詢の両方がここを呼ぶ</b> ——
   * 片方だけ直すと、もう片方で iPad が戻らなくなる（接客中の側が実際に抜けていた）。
   */
  const dropCredential = () => {
    clearCounterCredential();
    setCredential(null);
    setDeviceName(null);
    setShiftMode(null);
    setSession(null);
  };
  /* 🔴 いま画面が向いている受付（1.3 分診 e）。非同期の読み取りが戻ったとき、始めた受付と
     同じかをこれで確かめる —— 閉包の `session` は読み取りを始めた時点の受付を握ったままなので使えない。 */
  const currentSessionIdRef = useRef<string | null>(null);
  currentSessionIdRef.current = session?.id ?? null;
  const [online, setOnline] = useState(true);
  const [justFinished, setJustFinished] = useState(false);
  /** G4: 完了の面の中身。finish の瞬間の受付から決める（session は finish で null になる） */
  const [doneView, setDoneView] = useState<CounterDoneView>(() => counterDoneView({ sale: false, keyedPhone: false, pay: 'SLIP' }));
  const doneInputRef = useRef<Parameters<typeof counterDoneView>[0]>({ sale: false, keyedPhone: false, pay: 'SLIP' });
  /** A1: 接客中に受付の読み込みが続けて落ちている（見出しの会社名の席を差し替えて知らせる） */
  const [linkUnstable, setLinkUnstable] = useState(false);
  /** A2: 「私ではありません」が届かなかった受付（届くまで裏で送り続け、画面は「送れませんでした」） */
  const [notMeFailedFor, setNotMeFailedFor] = useState<string | null>(null);
  /** 完了画面の統計（p18）に付ける、いま手放した受付（utils/counterUxPage.ts の counterUxSessionId） */
  const [finishedSessionId, setFinishedSessionId] = useState<string | null>(null);
  /**
   * 客が明細を確認した後、PC を待っている（Q-17・大王 2026-09-26「明细页面直到 pc 点击了记入出纳账就返回待机」）。
   * 明細は出したまま。戻ってよいかは後端が答える（{@code utils/counterAwaitPc.ts}）。
   */
  const [awaitingPc, setAwaitingPc] = useState(false);
  /** 正中の飲み物の大枠を出している受付（大王 2026-10-26・判断は utils/counterDrinkBigBox.ts）。「確定する」で送れた瞬間だけ立つ */
  const [drinkBigBoxFor, setDrinkBigBoxFor] = useState<string | null>(null);
  /** 大枠を見せた受付（端末に保存できなくても、この頁の内では覚える） */
  const drinkBigBoxSeenRef = useRef<string[] | null>(null);
  const awaitingPcRef = useRef(false);
  /** 客が確認したときの明細（送り直されて中身が変わったかを見分ける・大王 2026-09-27） */
  const confirmedDisplayRef = useRef<string | null>(null);
  useEffect(() => { awaitingPcRef.current = awaitingPc; }, [awaitingPc]);
  /* 印刷が出た後の「あと N 秒で閉じます」（大王 2026-11-10・裁定 253〔仮番〕）。締切は後端が残りミリ秒で運ぶ（端末の時計を信じない）。
     閉じるのは後端（ended が来る）。通信が切れて ended が届かないときだけ、締切を 3 秒過ぎたら端末が自分で待機へ戻す
     —— 前の客の明細を次の客に見せたままにしない。判断は utils/counterAwaitPc.ts */
  /** 3-10: 以前にも来た客か（後端 /session の greetReturning）。確認頁の挨拶だけに使う・受付が替われば効かない */
  const [greetReturning, setGreetReturning] = useState<{ sessionId: string | null; value: boolean | null }>({ sessionId: null, value: null });
  /** 裁定 280〔仮番〕: 口コミのお願い（後端 /session の reviewAsk・reviewUrl）。受付ごとに持つ */
  const [reviewAsk, setReviewAsk] = useState<ReviewAskState>(NO_REVIEW_ASK);
  /* 裁定 306〔仮番〕第③便: 価格のお知らせ。後端の答え（ASK／CHIP）は受付ごとに最初の 1 つを覚え、スイッチは受付ごとに頁が持つ
     （PC が送り直してカードが退いても、戻ったときに同じ状態で出る） */
  const [priceLatch, setPriceLatch] = useState<PriceNotifyLatch>(NO_PRICE_NOTIFY);
  const [priceSw, setPriceSw] = useState<{ sessionId: string | null; sw: PriceNotifySwitch | null }>({ sessionId: null, sw: null });
  const [priceShownFor, setPriceShownFor] = useState<string | null>(null);
  /** 大きい画面を 3 秒見せた受付（完了の角に同じお願いを重ねない） */
  const [reviewFullShownFor, setReviewFullShownFor] = useState<string | null>(null);
  /** 確定した時の明細の版（送り直された便は表へ戻す） */
  const [confirmedRev, setConfirmedRev] = useState<{ sessionId: string; rev: string | null } | null>(null);
  /** 完了の画面で大きい QR を開いている（完了の画面を少し長く残す） */
  const [reviewBigOpen, setReviewBigOpen] = useState(false);
  /** 終わった受付が販売だったか（完了の角に出さない・後端も NONE を返すので二重の守り） */
  const [finishedSale, setFinishedSale] = useState(false);
  const [autoCloseDeadline, setAutoCloseDeadline] = useState<number | null>(null);
  const [autoCloseNow, setAutoCloseNow] = useState(() => Date.now());
  // PC が明細を開き直したら大枠も下ろす（もう一度「確定する」を押しても、見せた受付なので開かない）
  useEffect(() => { if (!awaitingPc) setDrinkBigBoxFor(null); }, [awaitingPc]);
  /**
   * 販売の「確認＋署名」（大王 2026-10-06）。署名を始めた時点の版・合計を持つ（PC が直せば確認し直し）。
   * saleConfirmedRev は「送った直後の一瞬」だけの印（後端の display が届けば後端の印が正）。
   */
  const [saleSigning, setSaleSigning] = useState<{ rev: string; total: number } | null>(null);
  const [saleConfirmedRev, setSaleConfirmedRev] = useState<string | null>(null);
  const [saleError, setSaleError] = useState<string | null>(null);
  /** 係員が取り消した直後（裁定 4-3）。3 秒だけ名乗ってから待機へ戻る */
  const [justCancelled, setJustCancelled] = useState(false);
  const [idleMs, setIdleMs] = useState(0);
  /** ③（裁定 181）10 分の無操作で画面を片付けた受付。輪詢が同じ受付を持って来ても拾わない */
  const clearedSessionRef = useRef<string | null>(null);
  /** 特典の新版を 2 分の無操作で閉じた受付（版が同じ間は拾わない・utils/counterPerkNew.ts） */
  const perkIdleClosedRef = useRef<PerkNewIdleClosed | null>(null);
  /* 拆単 B2（裁定 194〔仮番〕）: 判断は utils/slipSplitTurn.ts。受付をまたいで「次の方」を出し続ける印 */
  const [splitHold, setSplitHold] = useState(false);
  /* 署名のあとのスロット＋飲み物の頁（裁定 194⑧）。受付が次の人へ移っても第 1 位の分を持ち続ける */
  const [splitDrink, setSplitDrink] = useState<SplitDrinkHold | null>(null);
  const splitDrinkDoneRef = useRef(new Set<string>());
  /** この画面で摇った受付（同じ方でした で署名し直した人に 2 回目の機械を出さない） */
  const splitDrawnRef = useRef(new Set<string>());
  const splitHoldRef = useRef(false);
  splitHoldRef.current = splitHold;
  /** 「自分の分」を見た受付（開き直しの回ごと）と、そのときの明細の修訂（変わったら見直し・A 審 #1320） */
  const [splitMineSeenFor, setSplitMineSeenFor] = useState<{ id: string; rev: string | undefined } | null>(null);
  /** 自動の確定が断られた受付。明細の面で見直して自分で確定する */
  const [splitRecheckFor, setSplitRecheckFor] = useState<string | null>(null);
  const [splitNotSameFor, setSplitNotSameFor] = useState<string | null>(null);
  const [splitNextPressedFor, setSplitNextPressedFor] = useState<string | null>(null);
  const splitAutoFinishRef = useRef<string | null>(null);
  const [splitAutoDoneFor, setSplitAutoDoneFor] = useState<string | null>(null);
  /** 開き直しの段を揃え終えた受付（`受付 id:開き直しの印`） */
  const [splitResignEnteredFor, setSplitResignEnteredFor] = useState<string | null>(null);
  /** 後端が最後に答えた段。手元の session.step は取った時のまま（ループは表示だけを当てる） */
  const serverStepRef = useRef<{ id: string; step: ClaimedCounterSession['step'] } | null>(null);
  /** 明細待ちのスロットが画面に在るか。在る間は無操作を数えない（③・[68fe15] と取り決め） */
  const slotOnScreenRef = useRef(false);
  /* 全屏の機台（大王 2026-11-07）: 確定の後に機台へ戻す受付・その間に明細を見ているか・回している間の締め切り・8 秒で打ち切った受付・抽いた答え */
  const [slotAfterFor, setSlotAfterFor] = useState<string | null>(null);
  const [slotAfterViewing, setSlotAfterViewing] = useState(false);
  const [slotBusyUntil, setSlotBusyUntil] = useState<number | null>(null);
  const slotBusyUntilRef = useRef<number | null>(null);
  const [slotCappedFor, setSlotCappedFor] = useState<string | null>(null);
  const [slotDrawn, setSlotDrawn] = useState<{ id: string; r: { tier: SlotTier; result: SlotResult } } | null>(null);
  /**
   * 誰も接客していない時間（裁定 2026-09-20）。⚠️ 上の {@link idleMs} とは<b>別の計測</b> ——
   * あちらは接客中、こちらは待機中。1 本にまとめると接客中に短片が出る。
   */
  const [deskIdleMs, setDeskIdleMs] = useState(0);
  /** iOS は「人が一度触る」までは音を鳴らせない。待機画面の釦でこれを立てる */
  const [soundArmed, setSoundArmed] = useState(false);
  /** PC の「いま更新」の依頼番号（後端が 10 分配り続ける。果たしたかは sessionStorage が覚える） */
  const [forcedReloadId, setForcedReloadId] = useState<string | null>(null);

  // ── 接客の途中の状態（便 3） ──────────────────────────────────
  /**
   * いまどの段か。<b>後端の値を種にして、進むときは先に手元を進める</b>。
   * 後端の応答を待ってから画面を変えると、客の指の下で 1 テンポ遅れて切り替わる。
   */
  // 既定は PROFILE（＝証明書の頁）。個人の受付はここから始まる（大王の裁定 2026-09-15）。
  // ⚠️ 既定を IDENTITY に戻すと、段が読めなかった瞬間に法人用の「〇〇様ですか」が個人に出る
  const [step, setStep] = useState<string>('PROFILE');
  /** 段・頁の状態がどの受付のものか。受付が替わった最初の 1 描画は前の客の段のまま —— その間は声を出さない */
  const [pageStateFor, setPageStateFor] = useState<string | null>(null);
  /** PROFILE の内側の頁（表には入れない —— 段を増やすたびに移行が要るので） */
  const [profilePage, setProfilePage] = useState<CounterProfilePage>('scan');
  const profilePageRef = useRef(profilePage);
  profilePageRef.current = profilePage;
  const confirmFaceEntryRef = useRef<() => void>(() => {});
  /* 署名が生きている受付（下の「署名し直しの案内」の説明を見よ）。会社名の門が「署名の後は問い直さない」に使うので上で持つ */
  const [liveSignatureFor, setLiveSignatureFor] = useState<string | null>(null);
  /* 🔴 法人の会社名の確認（大王 2026-10-18・草稿 v2）。個人の確認頁へ実際に入った受付（後から会社が挂かっても客を引き戻さない）と、
     「はい、次へ」を押した直後の手元の鍵（poll が CONFIRMED を運ぶまでの隙間・送れなくても営業は止めない）。判断は utils/counterCompanyCheck.ts */
  const [confirmSeenFor, setConfirmSeenFor] = useState<string | null>(null);
  const [companyConfirmedLocally, setCompanyConfirmedLocally] = useState<string | null>(null);
  /** 会社名の面が開いている間に来た「確認頁へ」（証件の自動の入口）。面が閉じたら入る */
  const pendingConfirmFor = useRef<string | null>(null);
  /** 台の上で読んだ証件（便 6 が入るまでは差し込みの偽物） */
  const [idDoc, setIdDoc] = useState<CounterIdDocument | null>(null);
  /* 取り忘れの合図の材料（2026-10-16）。どちらも受付の id ごと —— 次の客へ持ち越さない。
     ① この端末が台の上の証件を撮った受付 ② 後端がこの受付に結び付けている読み取りの預かり番号（再読込の後の側） */
  const [scannedHereFor, setScannedHereFor] = useState<string | null>(null);
  const [serverReadingFor, setServerReadingFor] = useState<{ sessionId: string; intakeId: number } | null>(null);
  // 長ポーリングは受付開始時の閉包を保つ。表示中の写しは最新の受付帰属から判断する。
  const visibleReadingRef = useRef<{ sessionId: string; doc: CounterIdDocument } | null>(null);
  const [reading, setReading] = useState(false);
  const scanAbort = useRef<AbortController | null>(null);
  useEffect(() => () => { scanAbort.current?.abort(); scanAbort.current = null; }, [session?.id]);
  /**
   * 読み取りの段（段 5 の分かれ道）。`reading` は「いま走っているか」だけなので、
   * <b>「読めなかった」を覚えておく所が別に要る</b> —— 無いと、失敗した瞬間に
   * 画面が何事も無かったように段 1 へ戻り、客は同じことを無限に繰り返す。
   */
  const [scanPhase, setScanPhase] = useState<ScanPhase>('IDLE');
  const [scanSourceChanged,setScanSourceChanged]=useState(false);
  /**
   * 読めた直後の約 1.2 秒（✓ と「読み取りました」・大王 10-17 草稿 v2）。受付の id で持つ ——
   * 受付が替われば自然に外れる。間の段は `READING` のまま（撮る釦は塞いだまま・頁の声も鳴らし直さない）。
   */
  const [readOkFor, setReadOkFor] = useState<string | null>(null);
  const readOkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* 🔴 客が確認頁から自分で「戻る」を押して読み取りへ戻った受付（2026-10-18 CI 偶発 #928 で判明）。
     読めた後の登録の答えは遅れて届くことがあり、届いた所で確認頁へ入る —— 戻った客を<b>引き戻していた</b>。
     次に読み取りを始めたら外す（新しい読みの後は従来どおり自分から入る） */
  const backToScanFor = useRef<string | null>(null);
  /**
   * いま台の上で読んでいる受付の id（押してから、光の 1 往復を待ち終えるまで・大王 10-17「最少扫一个来回」）。
   * 見張りが同じ読みを後端から拾って<b>先に確認頁へ入る</b>（光も ✓ も飛ぶ）のを止める ——
   * 読みは読み取りの側も同じ写しを待っているので、待ち終えたらそちらが ✓ を見せてから入れる。
   * ⚠️ 係員待ち（PENDING）で降りた後に届いた読みは、従来どおり見張りが拾う（ここは立っていない）。
   * 🔴 標は<b>読み取りの 1 回ごと</b>（{@code attempt}）に持つ。外すのはその回だけ —— 一時中断（abort → STALE）の後に
   * <b>同じ受付 id</b> で再開すると、id だけの標は外れずに残り、見張りが後端の読みを二度と拾わなかった（Codex #904 P2）。
   */
  const sweepHoldFor = useRef<{ sessionId: string; attempt: object } | null>(null);
  // 受付が替わった・頁を離れたら、待っている「確認頁へ」を捨てる（次の客の頁を動かさない）
  useEffect(() => () => {
    if (readOkTimer.current) clearTimeout(readOkTimer.current);
    readOkTimer.current = null;
  }, [session?.id]);

  /**
   * スキャナの映像を<b>読み取りの頁に居る間だけ</b>客の前へ出す（便6）。
   *
   * <p>🔴 2026-09-25（BOARD #8）から、<b>流そのものは客が替わっても止めない</b>。
   * iPad の Chrome は {@code getUserMedia} を呼ぶたびに許可の窓を出し得て、客 1 人ごとに
   * 許可を押させていた（大王「太耽误业务」）。止めるのは頁を離れた・画面が隠れたときだけ
   * （{@code useCounterScanner}）。開くのは従来どおりスキャナの 1 台だけで、内蔵カメラは開かない。</p>
   *
   * <p>⚠️ 代価: 客の間もスキャナの流は開いている（iPad の状態表示のカメラ印が点いたまま）。
   * 以前「常時開かない」理由だった {@code NotReadableError} は、手元を放して 1 回開き直すことで受ける。</p>
   *
   * <p>⚠️ 偽物で流している間は開かない —— 実機が無い机で内蔵カメラの
   * 許可を求める窓が出ると、検収している人が「壊れた」と読む。</p>
   */
  // 最初の撮影は通常受付を受け取ってから。既存の流はhookが客の間も保持する。
  const companyGate = session == null ? null : counterCompanyGate({
    displayJson: session.displayJson, quick, step: step as CounterStep,
    pastConfirm: confirmSeenFor === session.id || profilePage !== 'scan',
    signed: liveSignatureFor === session.id,
    confirmedLocally: companyConfirmedLocally, sessionId: session.id,
  });
  const companyGateOpenRef = useRef(false);
  companyGateOpenRef.current = companyGate != null;
  // 会社名の面の間はスキャナを開かない（面の裏で読み取りが始まらないように）
  const scanning = session != null && parseCounterDisplay(session.displayJson).mode !== 'SALE' && !quick && step === 'PROFILE' && profilePage === 'scan' && !ID_DOCUMENT_IS_FAKE && companyGate == null;
  const restartCameraSession = parseCounterDisplay(session?.displayJson).restartScanner ? session?.id : undefined;
  const { videoRef, camera, streamVerdict, capture, open: openCamera, recover: recoverCamera } = useCounterScanner(scanning, restartCameraSession);

  /**
   * 🔴 退役した自動標定が端末に残した標本を捨てる（2026-09-18・1 回きり）。
   *
   * <p>読む者はもう居ないので害は無いが、大王の iPad には実際に 9 枚ぶん積まれている。
   * `draftStorage` の `DRAFT_EPOCH` と同じ考え方 ——<b>作法として</b>、
   * 退役した仕掛けの残骸は端末から引き取る。</p>
   */
  useEffect(() => {
    try { localStorage.removeItem('counter_card_ratio_samples'); } catch { /* 取れなくても受付は続く */ }
  }, []);

  /**
   * 「カードを置く所」の破線の大きさ。撮るたびに測った標本の中央値で、
   * 支臂の高さを変えても<b>使っているうちに勝手に合っていく</b>（大王裁定 2026-09-17）。
   * 標本が 3 枚たまるまでは実測して書いた既定値。
   */
  /** 客が直した値。<b>読み取り結果を書き換えない</b>（両方を別々に残す・裁定 C-0） */
  const [editedName, setEditedName] = useState<string | null>(null);
  const [editedAddress, setEditedAddress] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const phoneTouched = useRef(false);
  /** G4: この受付で客が携帯の鍵盤から番号を打ったか（打った便の id）。完了の面の「次回からは、もっと早く終わります」に使う */
  const phoneKeyedFor = useRef<string | null>(null);
  const selectedPersonSelection = useRef<CounterPartySelection | null>(null);
  const rescanManual = useRef<CounterRescanManual | null>(null);
  const [rescanPending, setRescanPending] = useState(false);
  const [contactPhone, setContactPhone] = useState('');
  const [editedCompanyPhone, setEditedCompanyPhone] = useState<{ companyId: number; value: string } | null>(null);
  const contactPhoneTouched = useRef(false);
  /** Late OCR results are accepted only from this upload, including after the 48-second wait. */
  const expectedIntakeId = useRef<number | null>(null);
  const documentReadingRef = useRef<{ sessionId: string; reading: CounterIdDocumentReading } | null>(null);
  /**
   * 🔴 この受付が<b>いま指している写し</b>（読めなかった写しも含む）。次の読み取りで後端へ名乗る番号の出所。
   *
   * <p>`documentReadingRef` は<b>読めた</b>時だけ埋まる。以前はそれだけを名乗っていたので、
   * 1 回目が上がって読めなかった（FAILED・空）受付では、2 回目以降ずっと「写しなし」を名乗り、
   * 後端（受付は 1 回目の写しを指している）が毎回 409 で断っていた —— 客が証件を置き直しても
   * 二度と読めず、PC で取り消して送り直すしかなかった（本番 2026-10-13〜15 に 6 件・全件）。</p>
   */
  const attemptReadingRef = useRef<{ sessionId: string; reading: CounterIdDocumentReading } | null>(null);
  const [returningPlate, setReturningPlate] = useState<CounterIdDocumentReading['returning']>(null);
  // 証件を読めない申告経路の年齢。職業は PC の任意入力だけに残す。
  const [age, setAge] = useState('');
  /* OCR 平板 v3.2 T2a: 客が電話を「とばした」時刻（鍵盤の「電話がない・とばす」→「このまま進む」）。
     押さずに空のまま進んだ欄は、最初に「進む」を押した時刻（skipStampRef）で印を付ける。
     印は欄が空のときだけ申告に載り、後端も同じ条件でしか認めない（A 事前審査 10-10） */
  const [phoneSkippedAt, setPhoneSkippedAt] = useState<string | null>(null);
  /** T2b: 客が住所の頼む頁で「次回にする」を選んだ時刻（1 受付 1 回だけ頼む） */
  const [addressSkippedAt, setAddressSkippedAt] = useState<string | null>(null);
  const skipStampRef = useRef<string | null>(null);
  /* 🔴 法人の便でだけ使う（便5）。⚠️ <b>null = 客は触っていない</b>——
     PC から来た値をそのまま返すと、往復しただけの値で主档を上書きすることになる
     （ナンバーの裁定 71-1 と同じ作法）。 */
  const [editedContactFurigana, setEditedContactFurigana] = useState<string | null>(null);
  const [editedContactBirthDate, setEditedContactBirthDate] = useState<string | null>(null);
  /* 🔴 車号・ナンバーは係員だけが PC で入れる（大王 2026-10-18 問答卡）。客は OCR で入れない・直さない ——
     ここは PC から届いた値を見せるだけで、客の手元の値（以前の editedPlate）も送る口（saveCounterPlate）も持たない */
  /** 前に見た車牌の正本（受付ごと）。受付が替わった最初の 1 回は比べる元を作るだけで、知らせない */
  const prevCanonicalPlateRef = useRef<{ sessionId: string | null; plate: CanonicalPlate | null }>(
    { sessionId: null, plate: null });
  /** 係員が PC で入れたばかりの枠（行に青い縁と一言） */
  const [plateFresh, setPlateFresh] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  /**
   * 「係員を呼ぶ」を押したか（裁定 B-9）。
   *
   * <p>⚠️ 押しても<b>受付は止めない</b> —— 止めると係員が来るまで客は何も
   * できなくなる。多くは「これで合っていますか」の確認なので、呼んだうえで
   * 続きを触れるほうがよい。</p>
   */

  /**
   * 🔴 <b>mount のたびに true へ戻す。</b> `useRef(true)` の初期値だけに頼ると、
   * React 18 の StrictMode（mount → effect → cleanup → effect）で
   * <b>1 回目の cleanup が false にしたまま誰も戻さない</b>。
   * すると輪詢の `while (!stopped && alive.current)` が即座に抜け、
   * <b>要求を 1 本も出さないのに例外もエラーも出ない</b> ——
   * 画面は「待機中」のまま、客を呼んでも永久に光らない。
   *
   * <p>2026-09-15 に実機（実ブラウザ + 実後端）で踏んだ。純関数のテストでは
   * 原理的に見えない（描画しないので effect が走らない）。</p>
   */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const face = resolveCounterFace({
    hasCredential: Boolean(credential),
    online,
    session,
    justFinished,
    justCancelled,
  });

  // ── 長ポーリング ────────────────────────────────────────────────
  // ⚠️ 1 本だけ走らせる。React 18 の StrictMode は effect を 2 回走らせるので、
  //    「走っているか」を ref で持たないと二重に poll して同じ受付を 2 回引き取る
  const polling = useRef(false);
  // 🔴 完了の画面（ありがとう・口コミの大きい QR を 20 秒）の間も聞く。次の受付が来たら完了の画面を閉じてすぐ引き取る
  //    （大王 11-19 問答卡「来单就立刻关完成页」・裁定 294〔仮番〕）。以前は完了の画面が消えるまで聞かず、次の客が最長 20 秒待った
  useEffect(() => {
    if (!credential || session) return;
    if (polling.current) return;
    polling.current = true;
    let stopped = false;
    let failures = 0;

    const loop = async () => {
      while (!stopped && alive.current) {
        try {
          /* 🔴 <b>既存の通路に載せる</b>（⑩・新しい端点は開けない）。`agentNote` は
             後端 `CounterDeviceService.touch` が `counter_devices.agent_note` へ書く欄で、
             端末が名乗る近況のための場所（PII は入れない）。
             ⚠️ ここは<b>係員が読む文字列</b>で、客の画面には 1 文字も出ない。
             ⚠️ 受付条（`CounterSession`）はこの欄を返さないので、PC の帯には出せない
             —— そこへ出すには後端の応答に 1 項目足す必要があり、本便では触っていない。 */
          /* ⚠️ 名乗りは<b>機械の印だけ</b>。人が読む文は端末管理の画面が
             `counterDevice.soundNotArmed` で出す（三言語ある）—— ここに日本語を入れると
             中文・English の係員にも日本語が届き、しかも文が 2 か所に割れる */
          const res = await pollCounterSession(soundArmed ? 'sound:armed' : 'sound:NOT-ARMED');
          failures = 0;
          if (!alive.current || stopped) break;
          setOnline(true);
          if (res.deviceName && res.deviceName !== deviceName) setDeviceName(res.deviceName);
          // PC の受付端末頁の「いま更新」（2026-10-27）。果たすかどうかは入れ替えの効果が決める
          if (res.reloadRequestId) setForcedReloadId(res.reloadRequestId);
          if (res.session && (ignoreClearedSession(clearedSessionRef.current, res.session.id)
              || perkNewIgnoreIdleClosed(perkIdleClosedRef.current, res.session.id, perkNewShowKey(res.session.displayJson)))) {
            // ③ 10 分で片付けた受付がまだ後端で生きている —— 拾わずに少し待って聞き直す（詰めて叩かない）
            await new Promise((r) => setTimeout(r, 5_000));
            continue;
          }
          if (res.session) {
            setJustFinished(false);
            setSession(prepareCounterSession(res.session));
            setIdleMs(0);
            break;
          }
        } catch (err) {
          if (!alive.current || stopped) break;
          if (isCounterCredentialRejected(err)) {
            // 無効化された（裁定 63-4）。資格を捨てて未登録へ戻る
            // 回が閉じた（営業終了・0 時）ときもここ —— つなぐ面（営業開始待ち／自動でつながる）へ戻る（V123・2026-10-19）
            dropCredential();
            break;
          }
          if (isCounterPollIdle(err)) {
            // 🔴 これは異常ではない。25 秒抱えて空で返ってきただけ ——
            //    ここで画面にエラーを出すと、客の前で 25 秒ごとに警告が光る
            failures += 1;
          } else {
            failures += 1;
          }
          if (failures >= OFFLINE_AFTER_CONSECUTIVE_FAILURES) setOnline(false);
          // 詰まった相手を叩き続けない
          await new Promise((r) => setTimeout(r, Math.min(1_000 * failures, 5_000)));
        }
      }
      polling.current = false;
    };
    void loop();

    return () => {
      stopped = true;
      polling.current = false;
    };
  }, [credential, session, deviceName, soundArmed]);

  /**
   * 🔴 <b>音の解錠は「画面のどこかに触れたら」</b>（⑩・大王の指摘 2026-09-17:
   * 「音的准备是啥意思啊？为什么要这行小字？」）。
   *
   * <p>iOS は人が一度触るまで音を鳴らせないので、触ってもらう仕掛けは<b>要る</b>
   * （裁定 28-1: 押しておかないと接客が来ても鳴らない）。だが「音の準備（係員）」は
   * <b>係員向けの技術の話</b>で、客の画面に出す物ではない —— 同じ日に
   * 「係員を呼ぶ」を客の画面から外したのと同じ理由。</p>
   *
   * <p>だから<b>専用の釦を置かず、窓ぜんぶを受け皿にする</b>。係員が朝に板を置く・拭く・
   * 登録コードを打つ、どの動作でも解ける。客が触っても解けるが、客が触るのは
   * 接客が始まってから＝すでに鳴った後なので、害は無い。</p>
   *
   * <p>⚠️ <b>解けていない事実は係員へ流す</b>（`agentNote`・下の輪詢）——
   * 釦を消すだけにすると「誰も触っていない → 客が来ても鳴らない → 誰も理由が判らない」
   * になる（「黙って降格する設計は画面上で嘘になる」）。</p>
   */
  useEffect(() => {
    if (soundArmed) return;
    const arm = () => {
      setSoundArmed(true);
      // 🔴 <b>触ったその場で</b>声の錠を外す（2026-09-20）。状態を立てるだけでは足りない ——
      //    iOS が見ているのは「speak が人の操作の中で呼ばれたか」なので、
      //    後で効果から呼んでも通らない。音量 0 なので客には何も聞こえない。
      unlockCounterVoice();
      // 取り忘れの合図の録音 2 つも同じ一触で錠を外す（iOS の錠は要素ごと・2026-10-16）
      unlockCounterTakeBackVoice();
      // 頁ごとの案内の声（2026-10-16）の録音も同じ一触で
      unlockCounterPageVoice();
      // 明細待ちスロットの効果音（Web Audio・試玩頁 v5）も同じ一触で（裁定 136）
      unlockCounterSlotSfx();
    };
    // ⚠️ `capture` で拾う —— 途中で `stopPropagation` する部品が在っても解ける
    window.addEventListener('pointerdown', arm, { capture: true, once: true });
    window.addEventListener('keydown', arm, { capture: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', arm, { capture: true });
      window.removeEventListener('keydown', arm, { capture: true });
    };
  }, [soundArmed]);

  // ── 無操作の計測（接客中だけ。裁定 62-1） ──────────────────────
  useEffect(() => {
    if (face !== 'serving') return;
    const tick = setInterval(() => setIdleMs((v) => nextIdleMs(v, slotOnScreenRef.current)), 1_000);
    const reset = () => setIdleMs(0);
    window.addEventListener('pointerdown', reset);
    window.addEventListener('keydown', reset);
    return () => {
      clearInterval(tick);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [face]);

  // ── 待機の無操作の計測（裁定 2026-09-20・短片の始動） ──────────
  /**
   * <p>⚠️ <b>1 つ上の「接客中の計測」と混ぜない。</b> `face` が待機以外へ動いた瞬間に
   * この effect は畳まれ、{@link deskIdleMs} は 0 に戻る —— つまり接客が始まれば
   * 短片の条件は構造として成立しなくなる。</p>
   */
  useEffect(() => {
    if (face !== 'idle') { setDeskIdleMs(0); return; }
    const tick = setInterval(() => setDeskIdleMs((v) => v + 1_000), 1_000);
    const reset = () => setDeskIdleMs(0);
    window.addEventListener('pointerdown', reset);
    window.addEventListener('keydown', reset);
    return () => {
      clearInterval(tick);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [face]);

  // 🔴 到着だけの挨拶は鳴らさない（大王 2026-10-18「交给 OCR 后真实出现哪个页面，用哪段配音」）。
  //    客がいつ来るか判らないので、最初の声は<b>実際に最初に出た頁</b>の声 —— 証明書を置く頁なら P03、
  //    確認頁なら P10_CHECK、署名頁なら P16、販売なら S1。決めるのは utils/counterPageCue.ts だけ

  // ── 完了画面から待機へ戻す（裁定 25-3） ────────────────────────
  useEffect(() => {
    // 飲み物のご案内は明細頁へ移った（大王 2026-10-25 方案 A）—— 完了画面はいつも 8 秒
    // 裁定 280: 客が角の QR を大きくしている間はこの時計を止め、下の時計（上限 REVIEW_BIG_HOLD_MS）が引き取る
    if (!justFinished || reviewBigOpen) return;
    const id = setTimeout(() => {
      if (!alive.current) return;
      setJustFinished(false);
    }, DONE_FACE_MS);
    return () => clearTimeout(id);
  }, [justFinished, reviewBigOpen]);

  // 裁定 280: 大きい QR を開いた時から上限 REVIEW_BIG_HOLD_MS で完了画面を閉じる（読み取る間に消えない・次の客を長く待たせない）。
  // 「とじる」を押せば上の 8 秒に戻る。🔴 期限はこの完了画面で<b>最初に</b>開いた時から固定（開閉を繰り返しても延びない・A #1662 ②）
  const reviewBigFirstOpenAt = useRef<number | null>(null);
  useEffect(() => {
    if (!justFinished) { reviewBigFirstOpenAt.current = null; return; }
    if (!reviewBigOpen) return;
    reviewBigFirstOpenAt.current ??= Date.now();
    const id = setTimeout(() => {
      if (!alive.current) return;
      setJustFinished(false);
      setReviewBigOpen(false);
    }, reviewBigHoldLeft(reviewBigFirstOpenAt.current, Date.now()));
    return () => clearTimeout(id);
  }, [justFinished, reviewBigOpen]);

  /**
   * 取り消しを名乗る面は <b>3 秒</b>で畳む（裁定 4-3）。
   *
   * <p>完了の面（8 秒・裁定 25-3）より短いのは、客が読むのが 1 行だけだから。
   * 長く出すと、次の客が来ているのに前の客の取消が画面に残る。</p>
   */
  useEffect(() => {
    if (!justCancelled) return;
    const id = setTimeout(() => { if (alive.current) setJustCancelled(false); }, CANCELLED_FACE_MS);
    return () => clearTimeout(id);
  }, [justCancelled]);

  const display = useMemo(() => parseCounterDisplay(session?.displayJson, receptionMode), [session?.displayJson, receptionMode]);
  const pcCompanyId = quick ? null : counterPcCompanyId(session?.displayJson);
  /** 登録番号の号码块（屋号 PR-B2）。出すかどうかはサーバが渡した時点で決めている */
  const invoiceConfirm = useMemo(() => {
    try { return parseCounterInvoiceConfirm((JSON.parse(session?.displayJson ?? '{}') as { invoiceConfirm?: unknown }).invoiceConfirm); }
    catch { return null; }
  }, [session?.displayJson]);
  /** 客の答えは受付ごと（次の客へ持ち越さない） */
  const [invoiceAnswerOf, setInvoiceAnswerOf] = useState<{ sessionId: string; answer: CounterInvoiceAnswer } | null>(null);
  const invoiceAnswer: CounterInvoiceAnswer = invoiceAnswerOf && invoiceAnswerOf.sessionId === session?.id ? invoiceAnswerOf.answer : 'NONE';
  useEffect(() => { setEditedCompanyPhone(null); }, [session?.id, pcCompanyId]);
  /* 🔴 係員が PC で直した枠を取り込む（最後の一回が勝つ）。客が自分で直した枠でも、その後に係員が書いたなら
     係員の値を見せる。面板が開いている・送信中の枠は取り込まない（黙って上書きしない） */
  useEffect(() => {
    const canon = display.plate ?? null;
    /* 知らせる枠 = 見えている値が係員の書き込みで変わった枠 */
    /* 🔴 比べる元は<b>同じ受付で前に見た値</b>だけ。受付の切り替え（再読込を含む）の 1 回目は元を作るだけ ——
       受付の入れ替えを別の effect で片付けると、宣言の順で「前の空の値と比べて誤って知らせる」
       「片付けが後から元を消して次の変化を黙る」の両方が起きた（実ブラウザ 2026-09-27） */
    const sid = session?.id ?? null;
    const seen = prevCanonicalPlateRef.current;
    const prev = seen.sessionId === sid ? seen.plate : null;
    const fresh = plateChangedByOther(prev, canon, 'CUSTOMER');
    // 窓がまだ使われていなければ、いま見えている値を比べる元にする（最初の 1 回を知らせ損ねない）
    prevCanonicalPlateRef.current = {
      sessionId: sid,
      plate: sid == null ? null : canon ?? plateBaseline({
        plateRegion: display.plateRegion ?? '', plateClass: display.plateClass ?? '', plateKana: display.plateKana ?? '',
      }),
    };
    if (fresh.length > 0) setPlateFresh(fresh.map(plateSlotOf));
  }, [session?.id, display.plate, display.plateRegion, display.plateClass, display.plateKana]);
  // 青い縁は数秒で消す（客が気づけば足りる・残すと「まだ何か起きている」に見える）
  useEffect(() => {
    if (plateFresh.length === 0) return undefined;
    const timer = window.setTimeout(() => setPlateFresh([]), 8000);
    return () => window.clearTimeout(timer);
  }, [plateFresh]);
  /* 🔴 頁の枚数を決める唯一の値（便5）。PC が明示的に送った物だけを見る ——
     「会社名が入っていれば法人」と推し量ると、会社名が空の便で頁数が静かに変わる。 */
  const [registrationKind, setRegistrationKind] = useState<CounterRegistrationKind | null>(null);
  const [registrationState, setRegistrationState] = useState<CounterRegistrationState | null>(null);
  /* 署名し直しの案内（D 草稿 2026-10-15 ②③）。署名が生きている受付の id と、その署名の申告（後端が返した物）。
     🔴 帯の基準（署名した申告）は後端の答え（registration の signed / declared）だけ —— 手元で推し量ると、後端が無効にした署名を
     平板は「そのまま」と言ってしまう。署名を送った直後に手元で印を付けるのは「確認頁へ戻ったら聞き直す」合図だけ */
  const [resignBaseline, setResignBaseline] = useState<{ sessionId: string; declared: unknown } | null>(null);
  /** 確定が「印刷済み」で断られた受付（poll が printed を運んでくる前の隙間を埋める） */
  const [printedRefusedFor, setPrintedRefusedFor] = useState<string | null>(null);
  const adoptSignatureState = useCallback((id: string, state: CounterRegistrationState) => {
    setLiveSignatureFor(state.signed ? id : null);
    setResignBaseline(state.signed ? { sessionId: id, declared: state.declared ?? null } : null);
  }, []);
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const currentChoiceVersionRef = useRef(display.operatorDocumentChoiceVersion);
  currentChoiceVersionRef.current = display.operatorDocumentChoiceVersion;
  const observedChoiceVersionsRef = useRef(new Set<string>());
  const previousChoiceSourceRef = useRef({ sessionId: session?.id, version: display.operatorDocumentChoiceVersion });
  const customerEditedProfileRef = useRef<{ source: string; name?: string; address?: string; phone?: string } | null>(null);
  const currentProfileDocumentSource = () => {
    const source = documentReadingRef.current;
    return source?.reading.intakeId && source.reading.intakeSha256
      ? `${source.sessionId}:${source.reading.intakeId}:${source.reading.intakeSha256}` : null;
  };
  const recordCustomerProfileEdit = (key: 'name' | 'address' | 'phone', value: string) => {
    trackCounterUx('FIELD_EDIT', key);   // 欄の名前だけ（値は送らない）
    const source = currentProfileDocumentSource();
    if (!source) return;
    customerEditedProfileRef.current = { ...(customerEditedProfileRef.current?.source === source ? customerEditedProfileRef.current : {}), source, [key]: value };
  };
  // An editor owns one displayed source, not merely a session ID. Epochs also reject A→B→A.
  const nameEditEpoch = useRef(createEpochGuard()).current;
  const nameEditSourceRef = useRef<string | null>(null);
  const nameSelection = selectedPersonSelection.current;
  const nameEditSource = JSON.stringify([session?.id, currentProfileDocumentSource(),
    display.operatorDocumentChoiceVersion, display.manualSourceSessionId,
    nameSelection?.kind, nameSelection?.personalCustomerId, nameSelection?.companyId,
    nameSelection?.returningPerson?.customerId, nameSelection?.returningPerson?.contactId]);
  if (nameEditSourceRef.current !== nameEditSource) {
    nameEditSourceRef.current = nameEditSource;
    nameEditEpoch.next();
  }
  const nameEditRevision = nameEditEpoch.current();
  const registrationEpoch = useRef(0);
  const registrationInFlight = useRef(false);
  const registrationAutoSession = useRef<string | null>(null);
  const [registrationRestoredFor, setRegistrationRestoredFor] = useState<string | null>(null);
  const [registrationError, setRegistrationError] = useState<string | null>(null);
  useLayoutEffect(() => {
    const previous = previousChoiceSourceRef.current;
    const version = display.operatorDocumentChoiceVersion;
    if (previous.sessionId !== session?.id) observedChoiceVersionsRef.current.clear();
    if (version) observedChoiceVersionsRef.current.add(version);
    previousChoiceSourceRef.current = { sessionId: session?.id, version };
    if (previous.sessionId !== session?.id || previous.version === version) return;
    // The same intake can have a new PC choice. Old confirmation/selection replies no longer own this screen.
    registrationEpoch.current += 1;
    registrationInFlight.current = false;
    registrationAutoSession.current = null;
    setRegistrationBusy(false);
    setRegistrationState(null);
    setRegistrationRestoredFor(null);
    setRegistrationError(null);
    setBusy(false);
    setAwaitingPc(false);
    setStep('PROFILE');
    confirmFaceEntryRef.current();
  }, [session?.id, display.operatorDocumentChoiceVersion]);
  const [manualRestoredFor, setManualRestoredFor] = useState<string | null>(null);
  const [manualSourceConflict, setManualSourceConflict] = useState(false);
  const [manualRestoreRetry, setManualRestoreRetry] = useState(0);
  const manualRestoreContext = `${session?.id ?? ''}:${display.manualSourceSessionId ?? ''}`;
  /** B2: 銅なし 1 万円未満と PC で判っている便は証件を読まない（氏名と署名だけ・大王 2026-10-10／10-11） */
  /* 🔴 大王 2026-10-12（生産で B2 が誤って当たり、新しいお客様が証件を読めず確認頁に止まった）:
     「只有姓名和签字，但新客户没有姓名，不要让他手输，都要扫描才有」—— サーバが NAME_SIGN と判じても証件は必ず読む。
     読み取りを飛ばす道（B2）は止める。2026-10-14 から NAME_SIGN の緩い確認（strictProfile）も止めた（下の strictProfile） */
  const nameSign = false;
  const manualDeclaration = !idDoc && resolveCounterIdFace({ hasIdDoc: false, route: display.idExitRoute, nameSign }) === 'DECLARE';
  const manualRestoreReady = !manualDeclaration || (!manualSourceConflict && manualRestoredFor === manualRestoreContext);
  const partyKind: CounterPartyKind = registrationKind ? (registrationKind === 'CORPORATE' ? 'CORPORATE' : 'INDIVIDUAL')
    : display.partyKind ?? 'INDIVIDUAL';
  /**
   * PC が送った<b>人の名</b>（証件を読まない便の「お名前」の最後の拠り所）。🔴 法人の便の `display.name` は<b>会社名</b>
   * （開単頁の customerName）—— 担当者名に使うと「○○(株)」という担当者が主档に増える（A 審 #881 P1）。法人は担当者の名だけ。
   * 判断は<b>PC が送った形式</b>（`display.partyKind`）で行う —— 客が平板で法人→個人へ切り替えても `display.name` は会社名のまま
   * （Codex 審 #882 P1）。画面の選択（`partyKind`）で決めると、会社名の個人主档ができる
   */
  const pcPersonName = display.partyKind === 'CORPORATE' ? display.contact?.name : display.name;
  /** 印紙代の一行（大王 2026-09-27 朝）。PC が判断して送った 2 つの鍵が揃っているときだけ */
  const detailsStampLine = display.stampDuty && display.actualPayment
    ? { stampDuty: display.stampDuty, actualPayment: display.actualPayment } : undefined;
  const detailsOffSlip: CounterOffSlipLine | undefined = display.offSlipTotal ? {
    offSlipTotal: display.offSlipTotal, offSlipDetail: display.offSlipDetail, offSlipPay: display.offSlipPay,
    offSlipCollectNet: display.offSlipCollectNet, ...(display.offSlipInCash ? { offSlipInCash: true as const } : {}),
  } : undefined;
  const partyKindRef = useRef(partyKind);
  partyKindRef.current = partyKind;
  /** PC が顧客を決めて送ってきたか（読み取りを拾い直す長ポーリングの閉包から読む・#344） */

  // 法人はサービス側が確認した担当者の電話だけを使う。会社電話は本人へ流用しない。

  const adoptReturning = useCallback((reading: CounterIdDocumentReading) => {
    if (reading.status !== 'DONE') return;
    if (partyKindRef.current === 'CORPORATE') {
      /* 🔴 #445 審査 B1: PC が選んだ担当者の電話を読み取り時に入れない。来た運転手が別人なら、
         他人の電話が見え、そのまま新しい担当者の電話として保存される。電話はサービス側の照合
         （select の returningPerson / 照合済み contact）からだけ入る。 */
    } else {
      setPhone((old) => returningPhone(old, phoneTouched.current, reading));
    }
    setReturningPlate(reading.returning ?? null);
  }, []);
  // 2026-09-28: 車号や来店履歴だけで取引名義を決めず、読み取り後に客自身が選ぶ。
  // 登録形式は確認頁の切替釦。独立の登録選択頁を通らない（#427）。
  const firstVisit = true;
  const idleState = idleStateWhileServing(idleMs, awaitingPc);
  /* ③ 10 分の無操作で待機へ戻し、画面の個人資料を消す（裁定 181）。取消の端点は呼ばない ——
     受付の記録は後端に残り、後端の無操作タイムアウトがいつも通り閉じる。PC は「やり直し」で送り直せる */
  const clearForIdle = shouldClearForIdle({ serving: face === 'serving', idleState, sessionId: session?.id ?? null });
  useEffect(() => {
    if (!clearForIdle || !session) return;
    clearedSessionRef.current = session.id;
    setAwaitingPc(false);
    setSession(null);
    setIdleMs(0);
  }, [clearForIdle, session]);

  /**
   * 新しい受付が来たら、前の客の途中経過を<b>全部捨てる</b>。
   *
   * <p>🔴 消し忘れると、次の客の画面に前の客が直した住所が残る —— 人違いより悪い
   * （画面は新しい客の名前を出しているのに、中身が別人）。</p>
   */
  useEffect(() => {
    setScanSourceChanged(false);
    registrationEpoch.current += 1;
    registrationInFlight.current = false;
    setRegistrationBusy(false);
    setRegistrationKind(null);
    registrationAutoSession.current = null;
    setRegistrationRestoredFor(null);
    setManualRestoredFor(null);
    setManualSourceConflict(false);
    setRegistrationError(null);
    setRegistrationState(null);
    setRegistrationBusy(false);
    if (!session) {
      // 終了した受付のエラーや写しを待機面へ持ち越さず、遅着応答の世代も失効させる。
      visibleReadingRef.current = null;
      documentReadingRef.current = null;
      attemptReadingRef.current = null;
      expectedIntakeId.current = null;
      setIdDoc(null);
      setReading(false);
      setScanPhase('IDLE');
      setBusy(false);
      setPageStateFor(null);
      return;
    }
    setStep(counterEntryStep(session));
    setAwaitingPc(parseCounterDisplay(session.displayJson).mode === 'SALE');
    setProfilePage('scan');
    visibleReadingRef.current = null;
    setIdDoc(null);
    setEditedName(null);
    setEditedAddress(null);
    setPhone('');
    phoneTouched.current = false;
    selectedPersonSelection.current = null;
    setContactPhone('');
    setEditedCompanyPhone(null);
    contactPhoneTouched.current = false;
    expectedIntakeId.current = null;
    documentReadingRef.current = null;
    attemptReadingRef.current = null;
    rescanManual.current = null;
    setRescanPending(false);
    setReturningPlate(null);
    setAge('');
    setPhoneSkippedAt(null);
    setAddressSkippedAt(null);
    skipStampRef.current = null;
    setEditedContactFurigana(null);
    setEditedContactBirthDate(null);
    setPlateFresh([]);
    setReading(false);
    // 🔴 前の客の「読み取り中／置き直し／係員待ち」を持ち越さない（1.3 分診 e で見つけた同じ形の穴）
    setScanPhase('IDLE');
    sweepHoldFor.current = null;   // 光の待ちの標も（受付が替わった・中断から戻った —— 見張りを塞いだまま始めない）
    setBusy(false);
    setPageStateFor(session.id);
  }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasRegistrationDocument = idDoc != null;
  useEffect(() => {
    const id = session?.id;
    if (!id || display.mode === 'SALE' || quick || (expectedIntakeId.current === -1 && !manualDeclaration)) return;
    let cancelled = false;
    const epoch = registrationEpoch.current;
    const choiceVersion = display.operatorDocumentChoiceVersion;
    if (manualDeclaration) { setManualRestoredFor(null); setRegistrationError(null); }
    void getCounterRegistration(id).then(state => {
      if (cancelled || epoch !== registrationEpoch.current || currentSessionIdRef.current !== id
        || currentChoiceVersionRef.current !== choiceVersion) return;
      if (choiceVersion && parseCounterDisplay(state.displayJson).operatorDocumentChoiceVersion !== choiceVersion)
        throw new Error(t('counterTablet.registration.failed'));
      if (manualDeclaration) {
        const restoredSource = parseCounterDisplay(state.displayJson).manualSourceSessionId;
        if (restoredSource && restoredSource !== display.manualSourceSessionId) {
          setRegistrationError(t('counterTablet.registration.failed'));
          return;
        }
        setManualRestoredFor(manualRestoreContext);
        // A PC-authorized manual route ends rescan preservation after its own restore succeeds.
        rescanManual.current = null;
        setRescanPending(false);
      }
      setRegistrationError(null);
      setRegistrationState(state);
      adoptSignatureState(id, state);
      setRegistrationRestoredFor(id);
      // getRegistration is the server-owned PC assignment, including after a scan reset the old party.
      // Never infer a company from the driver's document or a plate-history candidate.
      if (counterPcCompanyId(state.displayJson) != null)
        setSession(previous => previous?.id === id ? { ...previous,
          displayJson: restoreCounterPcCompanyDisplay(previous.displayJson, state.displayJson, session.displayJson),
        } : previous);
      if (!state.selection?.kind) return;
      registrationAutoSession.current = id;
      setRegistrationKind(state.selection.kind);
      selectedPersonSelection.current = state.selection;
      partyKindRef.current = state.selection.kind === 'CORPORATE' ? 'CORPORATE' : 'INDIVIDUAL';
      const person = state.selection.person ?? state.declared;
      if (choiceVersion) {
        // Restore authoritative current-person values, preserving only real edits tied to this document.
        const edits = customerEditedProfileRef.current?.source === currentProfileDocumentSource() ? customerEditedProfileRef.current : null;
        setEditedName(edits?.name ?? person?.name ?? null);
        setEditedAddress(edits?.address ?? person?.address ?? null);
        setPhone(edits?.phone ?? person?.phone ?? '');
        phoneTouched.current = edits?.phone !== undefined || typeof person?.phone === 'string';
      }
      if (person && !choiceVersion) {
        if (person.name) setEditedName(old => manualDeclaration ? person.name! : old ?? person.name!);
        if (person.address) setEditedAddress(old => manualDeclaration ? person.address! : old ?? person.address!);
        if (!idDoc && (manualDeclaration || typeof person.age === 'string')) setAge(typeof person.age === 'string' ? person.age : '');
        if ((manualDeclaration || !phoneTouched.current) && person.phone) { setPhone(person.phone); phoneTouched.current = true; }
        if (!contactPhoneTouched.current && person.phone) { setContactPhone(person.phone); contactPhoneTouched.current = true; }
      }
      /* 🔴 2026-10-14 本番: PC の車番で老客が当たった便は、証件を読む前でもサーバが selection.kind を返す。ここで確認の頁へ
         入ると客は読み取りの頁を見ないまま手で打たされた（大王 10-12「没有扫描过的…都要扫描」）。入るのは証件を読んだ後か、
         PC が手入力の道を指したときだけ。旧い写しの再利用は預かりが出来て idDoc が立つので、この効果がもう一度回って入る */
      /* 客が自分で読み取りへ戻った後は引き戻さない（上の backToScanFor）。PC が手入力の道を指した便は PC の判断なので入る */
      if (stepRef.current === 'PROFILE' && (manualDeclaration || (idDoc && backToScanFor.current !== id))) confirmFaceEntryRef.current();
    }).catch(error => {
      if (!cancelled && epoch === registrationEpoch.current && currentSessionIdRef.current === id && (idDoc || manualDeclaration))
        setRegistrationError(getApiErrorMessage(error, t('counterTablet.registration.failed')));
    });
    return () => { cancelled = true; };
  }, [session?.id, hasRegistrationDocument, quick, display.mode, display.idExitRoute, display.manualSourceSessionId, display.operatorDocumentChoiceVersion, manualRestoreRetry]); // eslint-disable-line react-hooks/exhaustive-deps

  /* 🔴 客が「法人」を選んで会社待ち（companySelectionRequired）の間に PC が会社を指定したら（2026-10-10 P0）、登録の状態を
     既存の読み直し（manualRestoreRetry）で読み直す —— 読み直さないと会社の来た受付でも「この内容で進む」が灰色のまま。
     ⚠️ 会社待ちの時だけ。会社 A→B の切替は対象外（上の効果の世代判定を迂回して旧会社の応答を書き込ませない・A 審査 P1） */
  const awaitedCompanyId = registrationState?.selection?.companySelectionRequired ? pcCompanyId ?? null : null;
  useEffect(() => { if (awaitedCompanyId != null) setManualRestoreRetry(value => value + 1); }, [awaitedCompanyId]);

  /* 🔴 #445 審査 B1: 以前はここで PC が選んだ担当者の電話を先に入れていた。証件で本人と照合される前の
     電話は他人のものかもしれないので入れない（#444「証件で認めた老運転手だけ電話を回填」）。 */

  /**
   * 接客中の軽い読み直し（便 3）。<b>2 つの仕事を持つ。</b>
   *
   * <p>① 操作員が接客中に<b>明細を送ってくる</b>ので、見せる内容が変わったかを見に来る。
   * ② PC が<b>取り消した／一時中断した</b>のを拾う。</p>
   *
   * <h2>🔴 ② はこの口しか無い（2026-09-16 に塞いだ穴）</h2>
   *
   * <p>ここには以前 {@code if (!fresh) return; // 取消・期限切れは長ポーリング側が拾う}
   * と書いてあったが、<b>その但し書きは嘘だった</b> —— 長ポーリングは受付を引き取った
   * 時点で止まる（すぐ上の段落が自分でそう言っている）。結果、PC が「取消」を押しても
   * iPad は<b>どの段でも一切反応せず</b>、操作員には画面を片付ける手が 1 つも無かった。
   * 前の客の氏名と住所が、裁定 62-1 の 3 分の覆いが掛かるまで次の客の前に残る。</p>
   *
   * <p>⚠️ <b>取消と一時中断を同じ扱いにしない</b>（裁定 4-3 と 62-5a）——
   * 取消は名乗って内容を捨て、中断は黙って待機へ戻り内容は後端に<b>残る</b>。
   * 1 つにまとめると、客が席を外しただけなのに画面が「取り消しました」と嘘をつく。</p>
   *
   * <p>⚠️ <b>署名の頁でも止めない。</b>止めていたのは「客が線を引いている最中の
   * 再描画で筆が飛ぶ」のを避けるためだったが、それは<b>見せる内容の更新（①）だけ</b>の
   * 話。取消（②）は、拾った時点で画面ごと替わるのが正しい。だから署名中は
   * {@code displayJson} を当てないまま、終了だけを見る。</p>
   */
  /**
   * 🔴 便3 後半: <b>巡回ではなく長ポーリング</b>にした（2026-09-20）。
   *
   * <p>後端に「私が持っているのはこの版です」と名乗ると、<b>中身が変わるまで返さない</b>。
   * 操作員が明細を送った瞬間に返ってくるので、以前の「最大 2 秒遅れて気づく」が消える。</p>
   *
   * <p>⚠️ <b>依存に {@code session.displayJson} を入れてはいけない。</b>
   * 長ポーリングが返る＝内容が変わる＝その依存が動く、なので効果が張り直され、
   * <b>版を忘れた新しいループが即座に走り出す</b>（＝長ポーリングが毎回不成立になり、
   * 倒れた後端へ全速力で叩く形にもなる）。だから直前の内容はループの中の変数で持つ。</p>
   *
   * <p>⚠️ 段（{@code step}）も同じ理由で ref から読む。依存に入れると
   * 段が動くたびに待っている要求を捨てることになる。</p>
   *
   * <p>後端が版を返さない便（＝前端だけ先に配った日）は、
   * {@code decideCounterSessionPoll} が今までどおりの 2 秒巡回へ落とす。</p>
   */
  useEffect(() => {
    if (!session) return;
    const sessionId = session.id;
    let looping = true;
    let version: string | null = null;
    let lastDisplayJson: string | null = session.displayJson ?? null;
    let lastTestMode = session.testMode;
    let lastPrinted = session.printed;
    let consecutiveFailures = 0;
    setLinkUnstable(false);

    const loop = async () => {
      while (looping && alive.current) {
        let failed = false;
        /* Q-17: 待っている間は版を名乗らない（即答させる）—— PC の記入・印刷は受付の版を動かさないので、長ポーリングでは起きない */
        if (awaitingPcRef.current) version = null;
        try {
          const requestedRegistrationEpoch = registrationEpoch.current;
          const { session: fresh, ended, idDocument, version: nextVersion, autoCloseInMs, greetReturning: greet, reviewAsk: ask, reviewUrl, priceNotify } =
            await fetchCurrentCounterSession(sessionId, version);
          if (!looping || !alive.current || currentSessionIdRef.current !== sessionId) return;
          version = nextVersion;
          // 3-10: 確認頁の挨拶。受付ごとに持つ（替われば効かない）。表示だけで流れは変えない
          setGreetReturning(prev => nextGreetReturning(prev, sessionId, greet, ended));
          // 裁定 280: 口コミのお願い。確定の後だけ後端が答える（それ以外は null）。一度もらった答えは同じ受付の間は消さない（古い後端の空振りで消えない）
          // 裁定 306③: 価格のお知らせ。一度もらった ASK／CHIP は同じ受付の間は変えない（判断は utils/counterPriceNotify.ts）
          setPriceLatch(prev => latchPriceNotify(prev, sessionId, priceNotify));
          if (ask != null) setReviewAsk(prev => prev.sessionId === sessionId && prev.ask === ask && prev.url === (reviewUrl ?? null) ? prev : { sessionId, ask, url: reviewUrl ?? null });
          { const at = Date.now(); setAutoCloseNow(at); setAutoCloseDeadline(prev => nextAutoCloseDeadline(prev, autoCloseInMs ?? null, at)); }
          if (fresh?.id === sessionId) serverStepRef.current = { id: sessionId, step: fresh.step };
          if (consecutiveFailures > 0) { consecutiveFailures = 0; setLinkUnstable(false); }
          // 領域は受付作成時に固定されたserver属性。本人資料の世代が古い応答でも、
          // 同じ受付の明示booleanだけ取り込める（氏名・画像・選択は下の世代判定を通す）。
          if (fresh?.id === sessionId && typeof fresh.testMode === 'boolean' && fresh.testMode !== lastTestMode) {
            lastTestMode = fresh.testMode;
            setSession(prev => prev?.id === sessionId ? { ...prev, testMode: fresh.testMode } : prev);
          }
          // 印刷済みも同じ形で運ぶ（後端が版に入れてあるので、PC が刷った瞬間に長ポーリングが返る）。署名中でも当ててよい —— 表示を変えない
          if (fresh?.id === sessionId && typeof fresh.printed === 'boolean' && fresh.printed !== lastPrinted) {
            lastPrinted = fresh.printed;
            setSession(prev => prev?.id === sessionId ? { ...prev, printed: fresh.printed } : prev);
          }

          // ② 終わっていたら画面を片付ける。理由によって名乗り方が違う
          if (ended) {
            /* Q-17: 確認済みで PC を待っている間の答え（居続ける／ありがとう／次の客へ譲る）は純関数が決める */
            const action = endedAction(ended, awaitingPcRef.current);
            if (action === 'THANKS') {
              /* 回している客はリールと結果の声を見届けてから（上限 8 秒・営業を止めない）。🔴 ここで輪を降りるので、待つ間は次の客も見ない（最大 8 秒遅れる） */
              const wait = slotEndDelayMs(slotBusyUntilRef.current, Date.now());
              if (wait > 0) window.setTimeout(() => { if (currentSessionIdRef.current === sessionId) finish(); }, wait);
              else finish();
              return;
            }
            if (action === 'YIELD') {
              // 次のお客様が来た —— 「ありがとう」を出さずにすぐ空ける（端末の長ポーリングが次を引き取る）
              setAwaitingPc(false);
              setSession(null);
              setIdleMs(0);
              return;
            }
            if (action === 'END') {
              // 使用統計: どの頁で取消／期限切れになったか（頁が替わる前に今の頁へ付ける）
              const endedEvent = endedUxEvent(ended);
              if (endedEvent) trackCounterUx(endedEvent);
              if (ended === 'CANCELLED') setJustCancelled(true);   // 裁定 4-3: 名乗って 3 秒
              setSplitHold(false);
              if (splitDrinkDropsOnEnd(ended)) setSplitDrink(null);
              // SUSPENDED（裁定 62-5a）・期限切れ・その他は黙って待機へ。
              // 中断は「次の客を先に捌く」ための動作なので、警告を出すほうが邪魔になる
              setAwaitingPc(false);
              setSession(null);
              setIdleMs(0);
              return;   // 受付が終わった —— ループごと降りる（効果も張り直される）
            }
            // STAY: まだ PC 待ち —— 明細を出したまま次の周へ
          }

          /* 🔴 ここで `continue` してはいけない —— <b>下の待ちを飛ばす</b>ので、
             版を返さない後端（＝前端だけ先に配った便）に当たると
             「まだ引き取り前」を全速力で叩き続けることになる。
             だから抜けるのではなく、当てはまる便だけ中へ入る。 */
          const incomingChoiceVersion = parseCounterDisplay(fresh?.displayJson).operatorDocumentChoiceVersion;
          const choiceVersion = currentChoiceVersionRef.current;
          const newChoice = !!incomingChoiceVersion && incomingChoiceVersion !== choiceVersion
            && !observedChoiceVersionsRef.current.has(incomingChoiceVersion);
          const choiceSourceCurrent = incomingChoiceVersion === choiceVersion || newChoice;
          const partyResponseCurrent = choiceSourceCurrent && (newChoice
            || (requestedRegistrationEpoch === registrationEpoch.current && !registrationInFlight.current));
          if (newChoice && fresh?.id === sessionId) {
            registrationEpoch.current += 1;
            registrationInFlight.current = false;
            setRegistrationBusy(false);
          }
          if (!partyResponseCurrent) version = null; // Re-read the latest snapshot, preserving ended/cancel handling above.
          const applicable = fresh != null && fresh.id === sessionId && partyResponseCurrent
            && counterReceptionMode(fresh) === counterReceptionMode(session);
          /* 🔴 確認の後に明細が直されて送り直された —— 確認の釦を青へ戻し、新しい合計で確認し直してもらう
             （大王 2026-09-27「客人确认的金额必须和最终金额一致」）。判断は counterAwaitPc の純関数 */
          if (applicable && parseCounterDisplay(fresh?.displayJson).mode !== 'SALE' && reopenedForReconfirm({
            awaitingPc: awaitingPcRef.current, sessionId, freshId: fresh?.id,
            freshDisplayJson: fresh ? prepareCounterSession(fresh).displayJson : undefined, confirmedDisplayJson: confirmedDisplayRef.current,
          })) {
            awaitingPcRef.current = false;
            setAwaitingPc(false);
          }
          if (applicable) {

          /* 🔴 <b>読み取りの結果を後端から拾い直す</b>（2026-09-19・本番実測で踏んだ）。
             これが無いと、iPad を<b>再読込した便・中断から戻した便</b>で「客が証件を出した」
             という事実が端末の記憶と一緒に消える —— 画面は 1/4 の読み取りへ戻り、
             そのまま進むと台帳に「未提示・申告および署名」と<b>事実と違う</b>ことが刷られる
             （しかも第④種が要求する職業・年齢は空のまま）。

             後端は最初からこの値を毎回送っていた（`/counter-agent/session` の `idDocument`）——
             <b>誰も読んでいなかっただけ</b>（`last-hop-never-connected` そのもの）。

             ⚠️ 上書きはしない（`prev ?? `）。いま台の上で読んだばかりの値のほうが新しい。 */
          // 取り忘れの合図の材料: 台に置かれた預かりは OCR の成否と無関係に覚える（氏名を戻すかは下の別の問い・Codex 審 #869）
          if (canHydrateCounterPerson(session, fresh) && readingBelongsToScan(idDocument, expectedIntakeId.current)) {
            const trayIntakeId = counterTrayIntakeId(idDocument);
            if (trayIntakeId != null) setServerReadingFor({ sessionId, intakeId: trayIntakeId });
          }
          if (sweepHoldFor.current?.sessionId !== sessionId && parseCounterDisplay(fresh.displayJson).mode !== 'SALE' && canHydrateCounterPerson(session, fresh) && readingBelongsToScan(idDocument, expectedIntakeId.current) &&
              shouldAdoptServerReading({ reading: idDocument, hasLocalReading: visibleReadingRef.current?.sessionId === sessionId })) {
            // Keep the fingerprint of the document actually displayed, not a later unrelated upload.
            if (!documentReadingRef.current) documentReadingRef.current = { sessionId, reading: idDocument };
            const doc = {
              name: idDocument.name ?? undefined,
              address: idDocument.address ?? undefined,
            };
            visibleReadingRef.current = { sessionId, doc };
            // 関数形も残し、直前の読取を上書きしない。受付が替わった便は表示しない。
            setIdDoc((prev) => currentSessionIdRef.current === sessionId ? prev ?? doc : prev);
            // 読めているのに読み取り画面へ留めない。段（step）は動かさない —— 動かすのは客の操作だけ
            // 初回なら登録形式・常連ならご確認（読み終えた直後と同じ判断・#344）。閉包は古いので ref から読む
            if (profilePageRef.current === 'scan') confirmFaceEntryRef.current();
            setScanPhase((prev) => (prev === 'READING' || prev === 'WAITING_STAFF' ? 'IDLE' : prev));
          }
          // Re-read after reload or OCR completion; a customer edit always wins.
          if (parseCounterDisplay(fresh.displayJson).mode !== 'SALE' && canHydrateCounterPerson(session, fresh) && readingBelongsToScan(idDocument, expectedIntakeId.current)) adoptReturning(idDocument);
          // ① 署名中は内容を当てない（筆の下で再描画しない）。
          //    ⚠️ ここで抜けても<b>待ちは続ける</b> —— 止めると署名の間に来た取消を拾えない。
          //    🔴 当てなかった写しは<b>捨てずに預ける</b>（下の heldDisplayRef）。版はもう進んでいるので、
          //    ここで捨てると次の長ポーリングは「もう持っている」扱いで期限（25 秒）まで返らない。
          const safeFresh = prepareCounterSession(fresh);
          if (safeFresh.displayJson !== lastDisplayJson || safeFresh.testMode !== lastTestMode) {
            if (!displayHeldRef.current || newChoice) {
              lastDisplayJson = safeFresh.displayJson ?? null;
              lastTestMode = safeFresh.testMode;
              heldDisplayRef.current = null;
              setSession((prev) => (prev && prev.id === fresh.id ? { ...prev, displayJson: safeFresh.displayJson, testMode: safeFresh.testMode } : prev));
            } else {
              heldDisplayRef.current = { sessionId: fresh.id, displayJson: safeFresh.displayJson, testMode: safeFresh.testMode };
            }
          }
          }
        } catch (err) {
          /* 🔴 接客中に資格が断られた（営業終了・0 時の自動終了・無効化）。待機の輪詢と<b>同じ始末</b>をする ——
             ここで黙って待ち続けると、客の画面を出したまま 401 を叩き続け、iPad は二度と戻らない
             （2026-09-27 浏览器実測で踏んだ）。 */
          if (isCounterCredentialRejected(err)) {
            if (looping && alive.current) dropCredential();
            return;
          }
          // 一度読めなくても画面は変えない（客の前で警告を光らせない）。続けて落ちたら見出しで一言（A1）
          failed = true;
          consecutiveFailures += 1;
          if (looping && alive.current && counterLinkUnstable(consecutiveFailures)) setLinkUnstable(true);
        }
        const awaitDelay = awaitPollDelayMs(awaitingPcRef.current);
        const { delayMs } = awaitDelay != null ? { delayMs: awaitDelay } : decideCounterSessionPoll({ version, failed });
        if (delayMs > 0) {
          await new Promise((r) => { window.setTimeout(r, delayMs); });
        }
      }
    };
    void loop();
    return () => { looping = false; };
  }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = useCallback(() => {
    /* 拆単 B2: 「次の方」の途中で前の人の受付が閉じた。「ありがとう」の頁を挟まず、次の受付を待つ */
    if (splitHoldRef.current) {
      splitAutoFinishRef.current = null;
      setAwaitingPc(false);
      setSession(null);
      setIdleMs(0);
      return;
    }
    setDoneView(counterDoneView(doneInputRef.current));
    setFinishedSale(doneInputRef.current.sale);
    setAwaitingPc(false);
    setFinishedSessionId(currentSessionIdRef.current);
    setSession(null);
    setIdleMs(0);
    setJustFinished(true);
  }, []);

  // 受付が替わったら前の受付の締切を持ち越さない
  useEffect(() => { setAutoCloseDeadline(null); }, [session?.id]);
  /* 印刷後に閉じる時計は特典の新版の後で回す（新版は選ぶまで止め、選んだ時から 30 秒・utils/counterPerkNew.ts） */

  /**
   * 🔴 <b>置きっぱなしの iPad が古い JS を回し続けるのを終わらせる</b>（2026-09-19）。
   *
   * <p>本番で実証された: 前端を配った<b>後</b>に立った受付でも、本便で足した刻印と
   * 申告の相乗りが両方とも効いていなかった —— iPad は開いた瞬間の JS を回し続ける。
   * 前端には版の確認も自動再読込も一つも無かったので、<b>客の前の画面にだけ
   * 直した物が永久に届かない</b>（理由と実測は `counterAssetBuild.ts`）。</p>
   *
   * <p>🔴 <b>入れ替えるのは受付が 1 件も無いときだけ。</b>客が打ちかけた字は
   * 浏览器の中にしか無い（PC へ返るのは頁を移る時と署名の時だけ）ので、
   * 接客中に読み込み直すと<b>客が入れた物が消える</b>。
   * 「段が待機に戻った」では足りない —— 署名の後も明細の頁で操作員を待つ。</p>
   *
   * <p>⚠️ 版の出どころは<b>配られた index.html</b>。後端に持たせると
   * 「前端だけ配った便」で嘘をつく（今日それが起きた）。
   * {@code /counter-agent/poll} には触らない（別窓の改動と撞らないため）。</p>
   */
  useEffect(() => {
    const running = runningEntryAsset(document);
    if (!running) return;   // 開発サーバ等。判らないなら何もしない
    let stop = false;
    let done: string | null = null;
    try { done = sessionStorage.getItem(COUNTER_FORCED_RELOAD_DONE_KEY); } catch { /* 読めない端末 */ }
    const forced = forcedReloadPending(forcedReloadId, done);
    const look = async () => {
      if (stop) return;
      try {
        const res = await fetch(`/?t=${Date.now()}`, { cache: 'no-store' });
        const latest = entryAssetOf(await res.text());
        if (stop) return;
        // 🔴 音を鳴らせる端末は営業中に読み込み直さない（大王 2026-10-27・判断は純関数）
        if (shouldSwapCounterBuild({ running, latest, hasSession: session != null, soundArmed, now: new Date(), forced })) {
          if (forced && forcedReloadId) {
            // 果たした番号を先に残す。残せない端末では読み込み直さない —— 後端は同じ番号を 10 分配るので輪に入る
            try { sessionStorage.setItem(COUNTER_FORCED_RELOAD_DONE_KEY, forcedReloadId); } catch { return; }
          }
          location.reload();
        }
      } catch {
        // 取れなかっただけ。次の刻みで見る（ここで騒ぐと待機画面に赤が出続ける）
      }
    };
    // 「いま更新」は刻みを待たずに見る（客が居なければその場で）
    if (forced) void look();
    const id = setInterval(() => { void look(); }, BUILD_LOOK_MS);
    return () => { stop = true; clearInterval(id); };
  }, [session, soundArmed, forcedReloadId]);

  /** 後端が受け付けた段だけを表示する。失敗したら現在の面で再試行できる。 */
  const advance = useCallback(async (next: CounterStep, declaredJson?: string) => {
    if (!session) return;
    const sessionDisplay = parseCounterDisplay(session.displayJson);
    const choiceVersion = sessionDisplay.operatorDocumentChoiceVersion;
    if (currentChoiceVersionRef.current !== choiceVersion) return;
    /* 司機直接署名の受付は読み取り・申告の頁を通らない（Q-21 (d)）。自動の流れ（登録形式の選択・ご確認の頁）が
       PROFILE へ戻して署名への直行を巻き戻さないよう、この 1 か所で署名以降の段だけを通す */
    if (sessionDisplay.driverDirectSign && next !== 'SIGNATURE' && next !== 'DETAILS') return;
    if (isCorporateQuick(session)) {
      if (next !== 'SIGNATURE' && next !== 'DETAILS') return;
      await markCounterStep(session.id, next);
      if (currentSessionIdRef.current === session.id) setStep(next);
      return;
    }
    try {
      await markCounterStep(session.id, next, declaredJson, ...(choiceVersion ? [choiceVersion] as const : []));
      if (currentSessionIdRef.current === session.id && currentChoiceVersionRef.current === choiceVersion) setStep(next);
    } catch (error) {
      if (currentSessionIdRef.current !== session.id || currentChoiceVersionRef.current !== choiceVersion) return;
      // ③ 印刷済み: 何度送っても同じ答え。「再試行」を出さず灰帯で理由を言う
      if (isCounterPrintedRefusal(error)) { setPrintedRefusedFor(session.id); return; }
      if (isCounterManualSourceChanged(error)) {
        setManualSourceConflict(true);
        setManualRestoredFor(null);
      }
      setRegistrationError(getApiErrorMessage(error, t('counterTablet.registration.failed')));
    }
  }, [session, t]);

  /* 司機直接署名（Q-21 (d)）: PC が司機の旧写しを採用すると、サーバーが印（driverDirectSign）を書く。
     この端末は証件の読み取り・申告の頁へ進まず、1 度だけ署名へ直行する（申告はサーバーが作る）。
     失敗（陈旧画面の 409 など）は理由を出して止める。同じ印で自動再試行しない（連打で閉じ込めない） */
  const directAdvanced = useRef<string | null>(null);
  useEffect(() => {
    const stamp = display.driverDirectSign;
    if (!session || quick || !stamp || step === 'SIGNATURE' || step === 'DETAILS' || step === 'DONE' || busy) return;
    // 法人の会社名を先に確かめる（大王 10-18 ②「直签也先出」）。確かめ終われば同じ印で 1 度だけ進む
    if (companyGateOpenRef.current) return;
    const key = `${session.id}:${stamp.contactId}:${stamp.intakeId}`;
    if (directAdvanced.current === key) return;
    directAdvanced.current = key;
    void advance('SIGNATURE');
  }, [session, quick, display.driverDirectSign, step, busy, advance, companyGate]);

  const retryManualRestoration = useCallback(async () => {
    if (!session || busy) return;
    if (!manualSourceConflict) { setManualRestoreRetry(value => value + 1); return; }
    const id = session.id;
    setBusy(true);
    try {
      const fresh = await fetchCurrentCounterSession(id, null);
      if (currentSessionIdRef.current !== id) return;
      if (!fresh?.session || fresh.session.id !== id) throw new Error(t('counterTablet.registration.failed'));
      const choiceVersion = parseCounterDisplay(fresh.session.displayJson).operatorDocumentChoiceVersion;
      await markCounterStep(id, 'PROFILE', ...(choiceVersion ? [undefined, choiceVersion] as const : []));
      if (currentSessionIdRef.current !== id) return;
      setSession(fresh.session);
      setStep('PROFILE');
      confirmFaceEntryRef.current();
      setManualSourceConflict(false);
      setManualRestoreRetry(value => value + 1);
    } catch (error) {
      if (currentSessionIdRef.current === id)
        setRegistrationError(getApiErrorMessage(error, t('counterTablet.registration.failed')));
    } finally {
      if (currentSessionIdRef.current === id) setBusy(false);
    }
  }, [session, busy, manualSourceConflict, t]);

  const handleYes = useCallback(() => {
    setProfilePage('scan');
    void advance('PROFILE');
  }, [advance]);

  /* OCR 平板 v3.2 T3b ③: 客の「証明書がない」。PC へ知らせるだけ（道は操作員が選ぶ）。受付ごと（id で鍵を持つので次の客へ持ち越さない）。
     🔴 本番 10-17: 送れなかった便を catch で黙って捨てていた（客も PC も気づかない）。押した瞬間に「呼んでいます…」、
     数回送り直してもだめなら「直接お声がけください」（`utils/counterNoIdNotice.ts`） */
  const [noIdNotice, setNoIdNotice] = useState<{ sessionId: string; state: NoIdNoticeState } | null>(null);
  const noIdSendingRef = useRef<string | null>(null);
  const handleNoId = useCallback(async () => {
    if (!session) return;
    const id = session.id;
    if (noIdSendingRef.current === id) return; // 呼んでいる最中の二度押し（釦も押せなくしてある）
    noIdSendingRef.current = id;
    setNoIdNotice({ sessionId: id, state: 'SENDING' });
    try {
      const result = await sendNoIdNotice((timeoutMs) => requestCounterIdExit(id, timeoutMs), {
        alive: () => alive.current && currentSessionIdRef.current === id,
      });
      if (result !== 'ABANDONED') setNoIdNotice({ sessionId: id, state: result });
    } finally {
      if (noIdSendingRef.current === id) noIdSendingRef.current = null;
    }
  }, [session]);

  /* A2（/evolve OCR 受付 v1）: 届かなかったのに「ありがとう」を出さない。送り直しても届かなければ
     「送れませんでした。係員にお声がけください」を出し、届くまで裏で送り続ける（届いたらいつものお礼へ）。
     PC が先に取り消した場合は受付ループの「終わった」がいつもどおり片付ける。 */
  const notMeSendingRef = useRef<string | null>(null);
  const handleNotMe = useCallback(async () => {
    if (!session) return;
    const id = session.id;
    if (notMeSendingRef.current === id) return;
    notMeSendingRef.current = id;
    const stillHere = () => alive.current && currentSessionIdRef.current === id;
    const send = (timeoutMs: number) => rejectCounterSession(id, timeoutMs);
    try {
      let result = await sendNotMe(send, { alive: stillHere });
      if (result === 'FAILED' && stillHere()) setNotMeFailedFor(id);
      while (result === 'FAILED' && stillHere()) {
        await new Promise((r) => { window.setTimeout(r, NOT_ME_BACKGROUND_RETRY_MS); });
        if (!stillHere()) return;
        result = await sendNotMe(send, { alive: stillHere });
      }
      if (result === 'SENT' && stillHere()) finish();
    } finally {
      if (notMeSendingRef.current === id) notMeSendingRef.current = null;
    }
  }, [session, finish]);

  /**
   * 🔴 <b>「ご確認」の頁へ入る唯一の口</b>（大王 2026-09-19 実機で踏んだ）。
   *
   * <p>法定の本人確認時刻（{@code identity_confirmed_at}）は後端の
   * {@code markStep('PROFILE')} でしか書かれない。前回それを
   * {@code goNextProfile(from==='scan')} に掛けたが、<b>実際の流れはそこを通らない</b> ——
   * 証明書を読み終えた画面は {@code setProfilePage('confirm')} で<b>直接</b>飛ぶ。
   * 入口は 4 つ在り、直したのは 1 つだけだった（`fix-the-shape-not-the-callsite`）。</p>
   *
   * <p>本番実測（2026-09-19 18:20・車号 8888）: 証件を読んで確認頁まで来ても
   * {@code identity_confirmed_at} は<b>空</b>、一方 {@code profile_confirmed_at} は入っていた。
   * ＝「{@code markStep} を呼べば偏移口径は働く。呼ばない入口が在ると静かに空く」の実例。
   * 単体検査も跨層の守衛も<b>緑のまま</b>だった —— どちらも掛けた側だけを見ていたから。</p>
   *
   * <p>だから<b>頁を移すことと時刻を刻むことを 1 つにする</b>。
   * 「頁だけ移して刻まない」形が書けなくなる。守衛が
   * {@code setProfilePage('confirm')} をここ以外で禁じている。</p>
   *
   * <p>⚠️ 後端は COALESCE で<b>最初の 1 回だけ</b>残すので、客が戻って来ても
   * 最初に確認した時刻が法定記録として残る。何度呼んでよい。</p>
   */
  /* 法人の会社名がまだ確かめられていない間は確認頁へ入らない（時刻も刻まない）。面が閉じたら下の effect が入れる */
  const deferConfirmForCompany = () => {
    if (companyGateOpenRef.current) { pendingConfirmFor.current = currentSessionIdRef.current; return true; }
    pendingConfirmFor.current = null;
    return false;
  };
  const enterConfirmFace = useCallback(() => {
    if (quick || deferConfirmForCompany()) return;
    setProfilePage('confirm');
    void advance('PROFILE');
    setConfirmSeenFor(currentSessionIdRef.current);
  }, [advance, quick]);
  useEffect(() => {
    if (companyGate != null || !session || pendingConfirmFor.current !== session.id) return;
    pendingConfirmFor.current = null;
    if (stepRef.current === 'PROFILE') enterConfirmFace();
  }, [companyGate, session, enterConfirmFace]);
  useLayoutEffect(() => { confirmFaceEntryRef.current = enterConfirmFace; }, [enterConfirmFace]);

  const registrationAttemptRef = useRef<{sessionId:string;kind:CounterRegistrationKind} | null>(null);
  const chooseRegistration = useCallback(async (kind: CounterRegistrationKind) => {
    const id = currentSessionIdRef.current;
    if (!id || quick || registrationInFlight.current || !manualRestoreReady) return;
    if (display.operatorDocumentChoiceVersion
      && parseCounterDisplay(registrationState?.displayJson).operatorDocumentChoiceVersion !== display.operatorDocumentChoiceVersion) return;
    registrationAutoSession.current = id;
    registrationAttemptRef.current={sessionId:id,kind};
    const previousKind = registrationKind;
    const choiceVersion = display.operatorDocumentChoiceVersion;
    setRegistrationKind(kind);
    if (!idDoc && resolveCounterIdFace({ hasIdDoc: false, route: display.idExitRoute, nameSign }) === 'DECLARE') {
      // 申告経路でも会社は PC 指定だけ。会社が替われば旧担当者の電話を持ち越さない。
      const selection: CounterPartySelection = { kind, ...(kind === 'CORPORATE' ? { companyId: pcCompanyId ?? undefined } : {}) };
      if (counterRegistrationPersonChanged(selectedPersonSelection.current, selection)) {
        setPhone(''); setContactPhone('');
        phoneTouched.current = false; contactPhoneTouched.current = false;
      }
      selectedPersonSelection.current = selection;
      enterConfirmFace(); return;
    }
    registrationInFlight.current = true;
    const epoch = ++registrationEpoch.current;
    setRegistrationBusy(true);
    setRegistrationError(null);
    try {
      const state = await selectCounterRegistration(id, { kind }, ...(choiceVersion ? [choiceVersion] as const : []));
      if (currentSessionIdRef.current !== id || epoch !== registrationEpoch.current
        || currentChoiceVersionRef.current !== choiceVersion) return;
      if (parseCounterDisplay(state.displayJson).operatorDocumentChoiceVersion !== choiceVersion) throw new Error(t('counterTablet.registration.failed'));
      setRegistrationState(state); setRegistrationKind(kind);
      partyKindRef.current = kind === 'CORPORATE' ? 'CORPORATE' : 'INDIVIDUAL';
      setSession(prev => prev?.id === id ? { ...prev, displayJson: state.displayJson } : prev);
      const contact = parseCounterDisplay(state.displayJson).contact;
      const preserved = counterRescanManualForSelection(rescanManual.current, {
        sessionId: id, intakeId: expectedIntakeId.current, plateNo: parseCounterDisplay(state.displayJson).plateNo ?? '', selection: state.selection,
      });
      rescanManual.current = null;
      setRescanPending(false);
      if (preserved) {
        if (preserved.phone !== undefined) { setPhone(preserved.phone); phoneTouched.current = true; }
        if (preserved.contactPhone !== undefined) { setContactPhone(preserved.contactPhone); contactPhoneTouched.current = true; }
      }
      const changedPerson = counterRegistrationPersonChanged(selectedPersonSelection.current, state.selection);
      const returning = state.selection?.returningPerson;
      // 法人: 照合で決まった担当者の電話だけ。照合が無ければ（客が打っていない限り）空にする（B1）。
      const matchedContactPhone = contact?.phone ?? returning?.phone;
      setContactPhone(previous => kind === 'CORPORATE' && !contactPhoneTouched.current && !matchedContactPhone?.trim()
        ? '' : counterRegistrationValue(previous, contactPhoneTouched.current, matchedContactPhone, changedPerson));
      if (kind !== 'CORPORATE') {
        setPhone(previous => counterRegistrationValue(previous, phoneTouched.current, returning?.phone, changedPerson));
      }
      if (changedPerson) {
        phoneTouched.current = false;
        contactPhoneTouched.current = false;
      }
      selectedPersonSelection.current = state.selection ?? null;
      enterConfirmFace();
    } catch (error) {
      if (currentSessionIdRef.current === id && epoch === registrationEpoch.current) {
        setRegistrationKind(previousKind);
        setRegistrationError(getApiErrorMessage(error, t('counterTablet.registration.failed')));
      }
    } finally {
      if (currentSessionIdRef.current === id && epoch === registrationEpoch.current) {
        // Invalidate polls started during this request as well as those started before it.
        registrationEpoch.current += 1;
        registrationInFlight.current = false;
        setRegistrationBusy(false);
      }
    }
  }, [idDoc, display.idExitRoute, nameSign, display.operatorDocumentChoiceVersion, pcCompanyId, registrationKind, registrationState?.displayJson, enterConfirmFace, t, quick, manualRestoreReady]);

  // Select the preselected party once per scan/visit, after restore is known. An error remains explicit, not a retry loop.
  useEffect(() => {
    const id = session?.id;
    if (!id || display.mode === 'SALE' || quick || step !== 'PROFILE' || (profilePage !== 'confirm' && profilePage !== 'contact')
      || (registrationRestoredFor !== id && resolveCounterIdFace({ hasIdDoc: Boolean(idDoc), route: display.idExitRoute, nameSign }) !== 'DECLARE')
      || !manualRestoreReady || registrationInFlight.current || registrationAutoSession.current === id) return;
    if (!idDoc && resolveCounterIdFace({ hasIdDoc: false, route: display.idExitRoute, nameSign }) !== 'DECLARE') return;
    void chooseRegistration(registrationKind ?? (display.partyKind === 'CORPORATE' ? 'CORPORATE' : 'INDIVIDUAL'));
  }, [session?.id, step, profilePage, registrationRestoredFor, idDoc, display.idExitRoute, nameSign, display.partyKind, registrationKind, chooseRegistration, quick, display.mode, manualRestoreReady]);

  /**
   * 証件を読み終えた直後の頁へ入る（初回は登録形式・常連はご確認）。判断は純関数
   * `profilePageAfterScan` / `firstVisitAfterScan`。本人確認の時刻はどちらの頁でも刻む（COALESCE で最初の 1 回）。
   * `returning` は<b>いま読んだ結果</b>を渡す —— state の `firstVisit` はこの時点ではまだ古い。
   */
  const enterAfterScan = useCallback(() => {
    const page = profilePageAfterScan(partyKind, true);
    if (page === 'confirm') { enterConfirmFace(); return; }
    setProfilePage(page);
    void advance('PROFILE');
  }, [partyKind, enterConfirmFace, advance]);

  /**
   * @param test 'NEW'／'RETURNING' ＝模擬スキャン（必ず読める・新しい客／前に来たテストの客・大王 11-02）／'FAIL' ＝「テスト用：読めなかった」。どちらもテスト用の受付だけ（釦の判断は testScanButton）。
   *   🔴 'FAIL' も<b>この関数を通す</b>（Codex #888 P2）—— 頁だけ RETRY へ倒すと、読み直しの前に読めていた証件（idDoc 等）が残り、
   *   PC が「客が書く」を選んでも申告の頁へ移らない。ここの片付けを経て NO_FRAME で終わらせる
   */
  /* 読めなかった回数（同じ受付の中だけ・受付が変われば 0 から）。3 回目からは「係員がご案内します」へ変える
     改版の前に、何回目で止まる人がどれだけ居るかを数える（OCR 改版 2026-11-11 第①便・判断は utils/counterUxPage.ts） */
  const scanFailRef = useRef<{ sessionId: string | null; count: number }>({ sessionId: null, count: 0 });
  /** 同じ回数を描画にも持つ（PC の角標「読めていません」へ知らせる・第②便） */
  const [scanFail, setScanFail] = useState<{ sessionId: string | null; count: number }>({ sessionId: null, count: 0 });
  const noteScanRetry = useCallback((sessionId: string) => {
    const prev = scanFailRef.current;
    const count = prev.sessionId === sessionId ? prev.count + 1 : 1;
    scanFailRef.current = { sessionId, count };
    setScanFail({ sessionId, count });
    const control = counterScanRetryControl(count);
    if (control) trackCounterUx('TAP', control);
  }, []);
  const handleRead = useCallback(async (test: CounterTestPersona | 'FAIL' | null = null) => {
    const testScan = test === 'NEW' || test === 'RETURNING';
    if (!session || quick || reading) return;
    /* 🔴 押した時の受付がもう替わっていたら何もしない（#1159 A/Codex 指摘）。動画からの「読み取る」は新しいコマを最長 600ms 待つので、
       その間に PC が受付を替える・閉じると古い便がここへ来る。下で資料を消して reading を立てる前に止める */
    if (currentSessionIdRef.current !== session.id) return;
    const attempt = attemptReadingRef.current?.sessionId === session.id ? attemptReadingRef.current.reading : null;
    const sourceContext=captureCounterDocumentSource(session.displayJson,documentReadingRef.current?.reading??attempt,session.testMode);
    // 旧応答で領域が不明な採用済み受付は、正式扱いを推測せず安全な再接続へ案内する。
    let requiresSourceContext=false;
    try { requiresSourceContext=JSON.parse(session.displayJson||'{}').storedFrontSourceContextRequired===true; } catch { /* no trusted marker */ }
    if (requiresSourceContext && typeof sourceContext.testMode !== 'boolean') {
      setScanSourceChanged(true);
      return;
    }
    let sourceConflict=false;
    setScanSourceChanged(false);
    // Hide private edits while reading; restore the whitelist only after a new trusted server selection.
    // A failed/empty scan retry keeps the original snapshot, rather than replacing it with cleared fields.
    if (!rescanManual.current) rescanManual.current = {
      sessionId: session.id, plateNo: parseCounterDisplay(session.displayJson).plateNo ?? '', selection: selectedPersonSelection.current,
      ...(phoneTouched.current ? { phone } : {}),
      ...(contactPhoneTouched.current ? { contactPhone } : {}),
      plate: null,
    };
    setRescanPending(true);
    // 戻り印は<b>本当に読み直しを始める所</b>で外す —— 上の検証で引き返す便は、まだ前の読み（idDoc）が残っている
    backToScanFor.current = null;
    expectedIntakeId.current = -1;
    documentReadingRef.current = null;
    registrationAutoSession.current = null;
    setRegistrationRestoredFor(null);
    selectedPersonSelection.current = null;
    registrationEpoch.current += 1;
    registrationInFlight.current = false;
    setRegistrationError(null);
    setRegistrationBusy(false);
    setRegistrationKind(null);
    setRegistrationState(null);
    visibleReadingRef.current = null;
    setIdDoc(null);
    setEditedName(null);
    setEditedAddress(null);
    phoneTouched.current = false;
    contactPhoneTouched.current = false;
    // 読み直しでは本人の電話を一度空にする。法人の担当者電話も照合（select）で決まってから入る（B1）。
    setPhone('');
    setContactPhone('');
    setReturningPlate(null);
    setReading(true);
    setScanPhase('READING');
    // 光が走り始めた時刻。答えが早く返っても、ここから 1 往復（SCAN_MIN_SWEEP_MS）は読み取り中のまま
    const sweepStartedAt = Date.now();
    /* 🔴 読み終えた時点で受付が替わっていたら何も書かない（1.3 分診 e・判断は readForSession）。
       最長 48 秒の間に PC が次の客を送ると、戻った前の客の読みが新しい客の確認頁へ入り、
       写しの番号も前の客のもので上書きされていた。替わった後の片付け（reading 等）は受付切替の効果が済ませる。 */
    const startedFor = session.id;
    const sweepHold = { sessionId: startedFor, attempt: {} };
    sweepHoldFor.current = sweepHold;
    const releaseSweepHold = () => { if (sweepHoldFor.current === sweepHold) sweepHoldFor.current = null; };
    const controller = new AbortController();
    scanAbort.current?.abort(); scanAbort.current = controller;
    const outcome = await readForSession({
      isCurrent: () => alive.current && currentSessionIdRef.current === startedFor
        && scanAbort.current === controller && !controller.signal.aborted,
      fake: ID_DOCUMENT_IS_FAKE && test !== 'FAIL',
      // 実機が無い所で流れを通すための差し込み。画面で名乗っている
      readFake: () => readFakeIdDocument(startedFor),
      // 模擬スキャンは撮らない（サーバーが合成の証件を預ける）。撮影の代わりに空の枠を渡して同じ流れへ載せる
      capture: test === 'FAIL' ? testScanNoFrame : testScan ? testScanFrame : capture,
      readReal: (frame, onUploaded) => readRealIdDocument({
        sourceContext,
        sessionId: startedFor,
        imageBase64: frame.imageBase64,
        mime: frame.mime,
        testScan,
        ...(testScan ? { testPersona: test } : {}),
        onUploaded,
        signal: controller.signal,
      }).catch(error=>{
        sourceConflict=['COUNTER_SOURCE_CHANGED','STORED_DOCUMENT_CHANGED'].includes(error?.response?.data?.code);
        // テストの受付だけ: 前に来たテストの客が居ない。置き直しの頁だけでは理由が判らないので一度だけ言う（浮き層・裁定 111）
        if (isNoReturningTestCustomer(error)) toast.warning(t('counterTablet.scan.testNoReturning'));
        throw error;
      }),
      onUploaded: (intakeId) => { expectedIntakeId.current = intakeId;
        if (rescanManual.current?.sessionId === startedFor) rescanManual.current.targetIntakeId = intakeId;
      },
    });
    // 止められた便（受付替わり・一時中断・「客が書く」）も、この回の標だけは外す —— 同じ id で再開した受付の見張りを塞がない
    if (outcome.kind === 'STALE') releaseSweepHold();
    if (outcome.kind === 'STALE') return;
    /* 🔴 映像が来ていない（NO_IMAGE）便は客のせいではない。光を走らせて「置き直し」と言っても直らないので、
       すぐ読み取り前へ戻してカメラだけ開き直す（枠は「準備しています…」→ 映像が戻れば客がもう一度押す・自動では撮らない 185）。
       開き直しが尽きたら係員の札（UNAVAILABLE）が出る。判断は noFrameNextStep */
    if (outcome.kind === 'NO_FRAME' && noFrameNextStep(outcome.reason, test === 'FAIL') === 'REOPEN_CAMERA' && recoverCamera()) {
      releaseSweepHold();
      if (scanAbort.current === controller) scanAbort.current = null;
      traceScreen(noFrameTraceTag(outcome.reason, false));
      setReading(false);
      setScanPhase('IDLE');
      return;
    }
    /* 🔴 光は最低 1 往復（大王 10-17 問答卡「最少扫一个来回」）。答えが早く返った便は<b>答えを持ったまま</b>残りを待つ ——
       読めた便（✓）も読めなかった便（置き直し・係員待ち）も同じ。待つ間も読み取り中のまま（reading は立てたまま＝撮る釦は塞いだまま）。
       間に受付が替わった・PC が「客が書く」へ移した（scanAbort が abort）便は何もしない —— 片付けはそれぞれの側が済ませている */
    const sweepRest = scanSweepRemainingMs(sweepStartedAt, Date.now(), SCAN_MIN_SWEEP_MS);
    if (sweepRest > 0) await new Promise((resolve) => setTimeout(resolve, sweepRest));
    releaseSweepHold();
    if (sweepRest > 0 && (!alive.current || currentSessionIdRef.current !== startedFor || controller.signal.aborted)) return;
    if (scanAbort.current === controller) scanAbort.current = null;
    setReading(false);
    /* 台の上に札が見えた便（読めた・読めなかったを問わない）は「今回この台で読んだ客」。
       NO_FRAME（台に何も見えない）だけは数えない —— 置いていない客に「お取りください」は言わない */
    if (outcome.kind !== 'NO_FRAME') setScannedHereFor(startedFor);
    /* 読めたら ✓ を約 1.2 秒見せてから確認頁へ（大王 10-17 草稿 v2）。読めなかった便には使わない。
       🔴 読めた中身（idDoc 等）を画面の state へ入れるのも<b>この間の後</b>。idDoc が立つと登録の効果が回り、
       老客は答えが返った所で自分から確認頁へ入る —— 先に入れると ✓ を飛ばして頁が変わる（描画テストで実測）。
       今までの順（中身を入れる → 確認頁へ）はそのまま、時刻だけ 1.2 秒後ろへずらす。
       🔴 間に受付が替わったら何もしない（次の客の頁を動かさない・前の客の中身を入れない）。
       PC が先に別の頁へ移した便は中身だけ入れて頁は動かさない（「客が書く」は enterDeclareFace が待ちごと捨てる） */
    const showReadOkThenEnter = (apply: () => void) => {
      if (readOkTimer.current) clearTimeout(readOkTimer.current);
      setReadOkFor(startedFor);
      readOkTimer.current = setTimeout(() => {
        readOkTimer.current = null;
        setReadOkFor(null);
        if (!alive.current || currentSessionIdRef.current !== startedFor) return;
        apply();
        setScanPhase('IDLE');
        if (profilePageRef.current === 'scan') enterAfterScan();
      }, SCAN_READ_OK_HOLD_MS);
    };
    switch (outcome.kind) {
      case 'FAKE':
        visibleReadingRef.current = { sessionId: startedFor, doc: outcome.doc };
        showReadOkThenEnter(() => setIdDoc(outcome.doc));
        return;
      case 'NO_FRAME':
        /* 🔴 切り抜けなかった便も「置き直し」へ倒す（2026-09-18）。
           切り抜きが空振りするのは<b>黒い台の上に明るい札が見当たらない</b>ときだけ ——
           つまり券面が置かれていないか、外れている。台ごと上げて読ませても、
           残るのは台帳の控えとして見劣りする 1 枚で、しかも
           <b>黙って劣化した</b>ことが誰にも分からない。
           ⚠️ 出口は段 5-a が持っている（読めない日でも「そのまま進む」で先へ行ける）。
           原因（撮れない／切り抜けない／テスト釦）は画面中継の録画へ印で残す（2026-10-17 1.1 依頼） */
        traceScreen(noFrameTraceTag(outcome.reason, test === 'FAIL'));
        noteScanRetry(startedFor);
        setScanPhase('RETRY');
        return;
      case 'FAILED':
        if(sourceConflict){
          // No upload was saved. Re-read the actual server material rather than treating a changed source as bad placement.
          expectedIntakeId.current=null;
          setScanSourceChanged(true);
          /* 🔴 頁の知っている写しが後端とずれていた。後端がいま指している写しを取り直して覚える ——
             取り直せれば、客がもう一度「読み取る」を押したときは正しい番号を名乗るので通る。 */
          void fetchCurrentCounterSession(startedFor).then(latest=>{
            if(!alive.current || currentSessionIdRef.current!==startedFor || !latest.idDocument) return;
            attemptReadingRef.current={sessionId:startedFor,reading:latest.idDocument};
          }).catch(()=>{ /* 取り直せなければ従来どおり（PC の取消・送り直しが出口） */ });
        }
        // 上げる所で落ちた。置き直せば直ることもあるので段 5-a へ
        noteScanRetry(startedFor);
        setScanPhase('RETRY');
        return;
      case 'READ': {
        const result = outcome.reading;
        // 読めても読めなくても、受付はもうこの写しを指している。次の読み取りはこれを名乗る
        if (typeof result.intakeId === 'number') attemptReadingRef.current = { sessionId: startedFor, reading: result };
        // 🔴 `DONE` を「値が在る」と読み替えない。片面だけ読めた等で空は実際に起きる
        if (result.status === 'DONE' && !readingIsEmpty(result)) {
          documentReadingRef.current = { sessionId: startedFor, reading: result };
          const doc = { name: result.name ?? undefined, address: result.address ?? undefined };
          visibleReadingRef.current = { sessionId: startedFor, doc };
          showReadOkThenEnter(() => { setIdDoc(doc); adoptReturning(result); });
          return;
        }
        // 🔴 ここで客に「失敗しました」とは言わない。
        //    `FAILED`（読んだが読めなかった）＝ もう一度置けば直る見込みがある → 段 5-a。
        //    `PENDING`（時間切れ）＝ 機械が答えていない → 段 5-b（客はもう何もしなくてよい）。
        if (result.status !== 'PENDING') noteScanRetry(startedFor);
        setScanPhase(result.status === 'PENDING' ? 'WAITING_STAFF' : 'RETRY');
      }
    }
  }, [session, reading, capture, enterAfterScan, adoptReturning, quick, phone, contactPhone, t, noteScanRetry]);

  /** 読めない日でも先へ進める（`guard-must-offer-an-exit`）。空欄で確認の頁へ。 */
  /**
   * 読み取りを畳んで申告の頁へ移る。
   *
   * <p>🔴 <b>客はこれを起こせない</b>（裁定 2026-09-18）。かつては iPad の
   * 「証明書をお持ちでない方」から呼ばれていた —— 今は PC の受付条で操作員が
   * 「お客様に手で入力していただく」を選んだときだけ、下の効果から呼ばれる。</p>
   */
  const enterDeclareFace = useCallback(() => {
    // PC handover abandons this OCR attempt, including late uploads, reads and reload polls.
    scanAbort.current?.abort();
    scanAbort.current = null;
    if (readOkTimer.current) clearTimeout(readOkTimer.current);
    readOkTimer.current = null;
    setReadOkFor(null);
    sweepHoldFor.current = null;
    expectedIntakeId.current = -1;
    rescanManual.current = null;
    setReading(false);
    setScanPhase('IDLE');
    enterConfirmFace();
  }, [enterConfirmFace]);


  /**
   * 署名の頁の「戻る」→ <b>最後の資料頁</b>（法人は担当者の頁）。1 層だけ戻る（utils/counterBack.ts・大王 2026-09-26）。
   * 以前は常に「ご確認」へ戻り、法人では担当者の頁を飛ばして 2 つ戻っていた。
   * 「ご確認」へ入るのは enterConfirmFace だけ（法定の確認時刻を刻む唯一の口）なので、行き先がそこならそれを通す。
   */
  const backFromSignature = useCallback(() => {
    if (quick) return;
    const to = counterBackDestination({ step: 'SIGNATURE', page: profilePage, kind: partyKind, firstVisit });
    if (!to || to.page === 'confirm') { enterConfirmFace(); return; }
    setProfilePage(to.page);
    void advance('PROFILE');
  }, [profilePage, partyKind, firstVisit, enterConfirmFace, advance, quick]);

  const goBackProfile = useCallback((from: CounterProfilePage) => {
    const prev = previousProfilePage(from, partyKind, firstVisit);
    return prev ? () => {
      if (prev === 'scan') backToScanFor.current = currentSessionIdRef.current;
      setProfilePage(prev);
    } : null;
  }, [partyKind, firstVisit]);

  /* 便5。⚠️ 担当者の既定値は<b>証件から来た氏名</b>も見る —— PC で「はじめての方」を
     選んだ便では contact が空で来るので、いま読んだ証件の名前が入っていれば客は直さずに済む。 */
  const shownCompany = pcCompanyId ? display.company : undefined;
  const currentCompanyPhoneEdit = editedCompanyPhone?.companyId === pcCompanyId ? editedCompanyPhone : null;
  const shownCompanyPhone = currentCompanyPhoneEdit?.value ?? shownCompany?.phone ?? '';
  const shownContactFurigana = editedContactFurigana ?? (pcCompanyId ? display.contact?.furigana : undefined) ?? idDoc?.kana ?? '';
  /* 🔴 担当者の控えの生年月日は出さない —— その場の入力か今回の証件だけ（Q-20・根の裁定表 09-25）。判断は純関数 */
  const shownContactBirthDate = shownContactBirthDateFor(editedContactBirthDate, idDoc?.birthDate);

  /**
   * いま客が確かめている申告。<b>署名便と途中便が同じ物を送る</b>ため 1 か所に寄せる
   * （組み立ての詳細と、なぜ途中でも送るのかは `counterDeclared.ts`）。
   */
  /*
   * 🔴 本人確認が要る便か（大王 2026-10-11）。買取は全部厳格 —— 2026-10-14 本番で銅なし 1 万円未満（NAME_SIGN）の便が
   * 読み直しの後も電話が任意（黄）の頁になった。大王 10-12「不管多少钱…没电话的补电话」。サーバも NAME_SIGN を書かなくなった。
   * 厳格な便では客の「とばした」印を送らない —— 電話・住所の空を通せるのは PC の操作員の放行（`contactWaiver`）と、
   * 主档に住所がある老客だけ。サーバーも同じ規則で断る。
   */
  const strictProfile = display.mode !== 'SALE' && !quick;
  const contactWaiver = display.contactWaiver;
  const addressOnFile = Boolean(returningPlate?.addressOnFile);
  const declaredNow = useCallback(() => buildCounterDeclared({
    // 画面に出している名をそのまま送る（PC の名だけの便でも空にしない・2026-10-17）
    name: counterShownName(editedName, idDoc?.name, pcPersonName),
    address: editedAddress ?? idDoc?.address,
    /* 🔴 「客が直した」＝ edited* が null でない。落とし先が変わるので必ず渡す
       （証件の列へ入れてよいのは、客が直していない＝証件のままの値だけ）。 */
    editedByCustomer: { name: editedName != null, address: editedAddress != null },
    phone: partyKind === 'CORPORATE' ? contactPhone : phone,
    phoneEditedByCustomer: partyKind === 'CORPORATE' ? contactPhoneTouched.current : phoneTouched.current,
    age,
    skipped: strictProfile
      ? { phone: contactWaiver?.phone?.at ?? null, age: idDoc == null ? skipStampRef.current : null,
        address: contactWaiver?.address?.at ?? (addressOnFile ? addressSkippedAt ?? skipStampRef.current : null) }
      : { phone: phoneSkippedAt ?? skipStampRef.current, age: idDoc == null ? skipStampRef.current : null,
        address: addressSkippedAt ?? skipStampRef.current },
    registrationKind,
    invoiceAnswer: invoiceConfirm && invoiceAnswer !== 'NONE' ? invoiceAnswer : undefined,
    corporate: partyKind === 'CORPORATE' ? {
      companyPhone: currentCompanyPhoneEdit?.value,
      companyPhoneEdited: currentCompanyPhoneEdit != null,
      contact: {
        id: pcCompanyId ? display.contact?.id : undefined,
        name: counterShownName(editedName, idDoc?.name, pcPersonName),
        furigana: shownContactFurigana,
        birthDate: shownContactBirthDate,
        phone: contactPhone,
        phoneEditedByCustomer: contactPhoneTouched.current,
      },
    } : null,
  }), [editedName, idDoc, editedAddress, phone, contactPhone, age, phoneSkippedAt, addressSkippedAt, partyKind, registrationKind,
    strictProfile, contactWaiver, addressOnFile, pcPersonName,
       shownContactFurigana,
       shownContactBirthDate, display.contact?.id, pcCompanyId, currentCompanyPhoneEdit, invoiceConfirm, invoiceAnswer]);

  /**
   * 便3: 客が打っている途中の申告を<b>停筆 1 秒でまとめて</b>PC へ返す（裁定 D-4）。
   *
   * <p>いままで申告が上がるのは「頁を離れる時」と「署名の時」の 2 回だけで、
   * その間に客が打った字は<b>この浏览器の中にしか無かった</b>。操作員には見えず、
   * 接客中に前端を入れ替えると消え、iPad が落ちれば丸ごと消える。</p>
   *
   * <p>⚠️ <b>依存は `session?.id` であって `session` ではない。</b>
   * PC が明細を送るたび {@code setSession} が新しい物を作る（:603）ので、
   * 物を依存に置くと 2 秒ごとに効果が走り直し、1 秒の待ちが<b>永久に満了しない</b>。
   * 同じ形で客を頁ごと引き戻した事故が既に在る（{@code lastIdFaceRef} の注釈）。</p>
   *
   * <p>⚠️ <b>送信中かどうかは ref ではなく state。</b>ref だと値が変わっても効果が
   * 走り直さないので、「送信中に客がもう一文字打った」分が<b>誰にも送られないまま</b>残る。</p>
   *
   * <p>いつ送るかの判断は全部 {@code decideCounterIdleSync}（この画面には描画テストが無い）。</p>
   */
  const declarationEnvelope = useCallback((declared: unknown) => ({ declared, manualSourceSessionId: display.manualSourceSessionId, operatorTranscriptionVersion: display.operatorTranscriptionVersion }), [display.manualSourceSessionId, display.operatorTranscriptionVersion]);
  /*
   * 🔴 厳格な便で、確認頁の電話・住所が空のまま客が止まっている（大王 10-11: 客はとばせない）。
   * <b>自動保存の写しにだけ</b>載せて PC の受付条に「電話なし／住所なしで放行」の口を出す —— 読み取り中や、
   * 客がまだ確認頁に来ていない間は出さない（PC が毎回鳴らない）。確認・署名で送る申告には載せない（サーバーが凍結する物に混ぜない）。
   */
  const pendingPhone = (partyKind === 'CORPORATE' ? contactPhone : phone).trim() === '' && !contactWaiver?.phone;
  const pendingAddress = shownCustomerAddress(editedAddress, returningPlate?.address, idDoc?.address).trim() === ''
    && !contactWaiver?.address && !addressOnFile;
  /* 🔴 OCR が氏名を読み違えた（本番「ムヒ」）: 客が書いた全名が証件の読みと別人に見える。客は直せない（直すと読み違いの名を控える）ので、
     PC の操作員が証明書の実物を見て「同じ」と押す口を出す（2026-10-11）。姓だけ（SURNAME_ONLY）は客が直す物なので出さない */
  const pendingName = counterNameNeedsEyeCheck(editedName ?? idDoc?.name ?? display.name ?? '', cleanCounterIdName(idDoc?.name) || null,
    contactWaiver?.name?.name);
  const contactPending: ('name' | 'phone' | 'address')[] = strictProfile && step === 'PROFILE' && profilePage !== 'scan'
    ? [...(pendingName ? ['name' as const] : []), ...(pendingPhone ? ['phone' as const] : []), ...(pendingAddress ? ['address' as const] : [])] : [];
  const declaredJsonNow = session && display.mode !== 'SALE' && !quick && manualRestoreReady && !rescanPending
    ? JSON.stringify(declarationEnvelope(contactPending.length > 0 ? { ...declaredNow(), contactPending } : declaredNow())) : null;
  const lastSentDeclaredRef = useRef<string | null>(null);
  const [declaredInFlight, setDeclaredInFlight] = useState(false);
  /* 🔴 「会社待ち」（COMPANY_SELECTION_REQUIRED）で拒まれた申告。同じ中身は再送しない（以前は毎秒 400・生産 2,567 回）。
     PC が会社を指定したら（pcCompanyId が来たら）消して送り直す。網の失敗・5xx は従来どおり再送（2026-10-10 P0） */
  const [companyBlockedDeclared, setCompanyBlockedDeclared] = useState<string | null>(null);
  const [rejectedDeclared, setRejectedDeclared] = useState<string | null>(null);
  useEffect(() => { setCompanyBlockedDeclared(null); }, [pcCompanyId]);
  /* 受付が変わったら控えを捨てる（次の客の 1 文字目から送り直す） */
  const declarationContextRef = useRef(manualRestoreContext);
  declarationContextRef.current = manualRestoreContext;
  useEffect(() => { lastSentDeclaredRef.current = null; setDeclaredInFlight(false); setCompanyBlockedDeclared(null); setRejectedDeclared(null); }, [manualRestoreContext]);

  const sessionId = session?.id ?? null;
  useEffect(() => {
    const decision = decideCounterIdleSync({
      current: declaredJsonNow,
      lastSent: lastSentDeclaredRef.current,
      hasSession: sessionId != null,
      inFlight: declaredInFlight,
      companyBlocked: companyBlockedDeclared,
      rejected: rejectedDeclared,
    });
    if (decision.kind !== 'send' || sessionId == null) return;
    const payload = decision.payload;
    const context = manualRestoreContext;
    const timer = window.setTimeout(() => {
      if (declarationContextRef.current !== context) return;
      setDeclaredInFlight(true);
      void saveCounterDeclared(sessionId, payload)
        .then(() => {
          if (declarationContextRef.current !== context) return;
          lastSentDeclaredRef.current = nextLastSent(lastSentDeclaredRef.current, payload, true);
          setCompanyBlockedDeclared(previous => nextCompanyBlockedDeclared(previous, payload, null));
          setRejectedDeclared(previous => nextRejectedDeclared(previous, payload, null));
        })
        /* 失敗は控えを進めない（画面は止めない）。網・5xx はもう一度送り、サーバが断った中身は客が直すまで送らない */
        .catch((error: unknown) => {
          if (declarationContextRef.current !== context) return;
          lastSentDeclaredRef.current = nextLastSent(lastSentDeclaredRef.current, payload, false);
          setCompanyBlockedDeclared(previous => nextCompanyBlockedDeclared(previous, payload, error));
          setRejectedDeclared(previous => nextRejectedDeclared(previous, payload, error));
        })
        .finally(() => { if (declarationContextRef.current === context) setDeclaredInFlight(false); });
    }, COUNTER_IDLE_SYNC_MS);
    return () => window.clearTimeout(timer);
  }, [declaredJsonNow, sessionId, declaredInFlight, manualRestoreContext, companyBlockedDeclared, rejectedDeclared]);

  const declarationRoute = !idDoc && resolveCounterIdFace({ hasIdDoc: false, route: display.idExitRoute, nameSign }) === 'DECLARE';
  const documentChoiceReady = !display.operatorDocumentChoiceVersion
    || parseCounterDisplay(registrationState?.displayJson).operatorDocumentChoiceVersion === display.operatorDocumentChoiceVersion;
  const registrationCanConfirm = documentChoiceReady && manualRestoreReady && counterRegistrationReady(registrationKind, registrationState?.selection, declarationRoute, pcCompanyId ?? undefined);
  const companyPending = partyKind === 'CORPORATE' && !registrationCanConfirm;
  const currentDeclaredRef = useRef('');
  currentDeclaredRef.current = JSON.stringify(declaredNow());
  /* 署名し直しの案内（D 草稿 2026-10-15 ②③）。判断は純関数（utils/counterResign.ts）—— JSX に埋めない */
  const resignNotice: CounterResignNotice = !session || quick || display.mode === 'SALE' ? { kind: 'none' }
    : counterResignNotice({
      signedDeclared: resignBaseline?.sessionId === session.id ? resignBaseline.declared : null,
      current: declaredNow(),
      printed: session.printed === true || printedRefusedFor === session.id,
    });
  /* 署名した後に確認頁へ戻ってきた: 署名がまだ生きているか・その申告を後端に聞き直す（明細の段で PC が刷ったかもしれない）。
     聞けなければ帯を出さないだけ（案内なので営業は止めない） */
  const onConfirmFace = !quick && display.mode !== 'SALE' && step === 'PROFILE' && profilePage === 'confirm';
  useEffect(() => {
    const id = session?.id;
    if (!onConfirmFace || !id || liveSignatureFor !== id) return;
    let cancelled = false;
    void getCounterRegistration(id)
      .then(state => { if (!cancelled && currentSessionIdRef.current === id) adoptSignatureState(id, state); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [onConfirmFace, session?.id, liveSignatureFor, adoptSignatureState]);
  /**
   * ③ 印刷済み（D 草稿 2026-10-15）: 内容はもう変えられない。「この内容で進む」は確定を送らずに明細へ戻す ——
   * 署名は紙に刷られた物が正（大王 2026-09-26「印刷后禁止重签」）。確定を送ると後端は 409 を返すだけ。
   * ⚠️ {@link confirmRegistration} の中に置かない（「申告の頁を抜けたら署名へ」を守る counterStepOrder.guard の例外にしない）
   */
  const continueAfterPrinted = async () => {
    if (!session || quick || display.mode === 'SALE' || registrationBusy || registrationInFlight.current) return;
    await advance('DETAILS');
  };
  const confirmRegistration = async () => {
    const id = currentSessionIdRef.current;
    if (!id || quick || display.mode === 'SALE' || registrationBusy || registrationInFlight.current || !registrationCanConfirm) return;
    // 空のまま進む電話・年齢に「とばした」印を付ける時刻（一度決めたら同じ受付では変えない）
    skipStampRef.current ??= new Date().toISOString();
    if (!idDoc && (!registrationKind || resolveCounterIdFace({ hasIdDoc: false, route: display.idExitRoute, nameSign }) === 'DECLARE')) {
      await advance('SIGNATURE', JSON.stringify(declarationEnvelope(declaredNow())));
      return;
    }
    registrationInFlight.current = true;
    const epoch = ++registrationEpoch.current;
    setRegistrationBusy(true);
    setRegistrationError(null);
    const choiceVersion = display.operatorDocumentChoiceVersion;
    const declared = declaredNow();
    const declaredVersion = JSON.stringify(declared);
    const automatic = idDoc != null && partyKind === 'INDIVIDUAL';
    let source = documentReadingRef.current;
    const current = () => currentSessionIdRef.current === id && epoch === registrationEpoch.current
      && currentDeclaredRef.current === declaredVersion && currentChoiceVersionRef.current === choiceVersion;
    try {
      if (automatic) {
        if (source?.sessionId !== id || source.reading.status !== 'DONE' || !source.reading.intakeId)
          throw new Error(t('counterTablet.registration.failed'));
        if (!source.reading.intakeSha256) {
          const latest = await fetchCurrentCounterSession(id);
          if (!current()) return;
          if (latest.session?.id !== id || latest.idDocument.status !== 'DONE'
              || latest.idDocument.intakeId !== source.reading.intakeId || !latest.idDocument.intakeSha256)
            throw new Error(t('counterTablet.registration.failed'));
          source = { sessionId: id, reading: latest.idDocument };
          documentReadingRef.current = source;
        }
      }
      const state = await confirmCounterRegistration(id, declared, ...(choiceVersion ? [choiceVersion] as const : []));
      if (!current()) return;
      if (parseCounterDisplay(state.displayJson).operatorDocumentChoiceVersion !== choiceVersion) throw new Error(t('counterTablet.registration.failed'));
      /* 🔴 署名後に確認頁へ戻り、何も変えずに「進む」: 署名は生きている（サーバーが無効にしていない）。
         引き当てをやり直さず・署名し直さずに明細へ戻る。直していればサーバーが署名を無効にし signed=false で来る
         ＝ 下の通常の道で署名の頁へ（大王 2026-10-14 23:20） */
      adoptSignatureState(id, state);
      if (state.signed) {
        setRegistrationState(state);
        setSession(prev => prev?.id === id ? { ...prev, displayJson: state.displayJson } : prev);
        await advance('DETAILS', JSON.stringify(declarationEnvelope(state.declared)));
        return;
      }
      if (automatic && source) {
        if (documentReadingRef.current !== source) return;
        const resolved = await resolveCounterDocument({ sessionId: id, intakeId: source.reading.intakeId!,
          intakeSha256: source.reading.intakeSha256!, declared: state.declared, currentVisitOnly: true,
          ...(choiceVersion ? { operatorDocumentChoiceVersion: choiceVersion } : {}) });
        if (!current() || documentReadingRef.current !== source) return;
        if (resolved.intakeId !== source.reading.intakeId || resolved.intakeSha256 !== source.reading.intakeSha256)
          throw new Error(t('counterTablet.registration.failed'));
        /* 署名へ進めるかは resolvedAdvance に一本化（🔴 待認 VISIT_PENDING も進む・大王 2026-10-10 08:19「客人先签字」） */
        if (resolved.state !== 'EXISTING' && resolved.state !== 'CREATED' && resolved.state !== 'VISIT_ONLY' && resolved.state !== 'VISIT_PENDING') {
          setRegistrationError(resolved.reason || t('counterTablet.registration.failed'));
          return;
        }
        const advanceKind = resolvedAdvance(resolved);
        if (!advanceKind) throw new Error(t('counterTablet.registration.failed'));
        const visitOnly = advanceKind === 'VISIT_ONLY';
        const pendingIdentity = advanceKind === 'PENDING';
        // Recheck the real current snapshot: PC may have ended or replaced this intake while resolution was in flight.
        const latest = await fetchCurrentCounterSession(id);
        if (!current() || documentReadingRef.current !== source) return;
        const latestDisplay = parseCounterDisplay(latest.session?.displayJson);
        const latestSelection = (JSON.parse(latest.session?.displayJson ?? '{}') as { partySelection?: CounterPartySelection }).partySelection;
        const visitor = JSON.parse(latest.session?.displayJson ?? '{}').currentTransactionVisitor;
        const visitorCurrent = visitOnly && visitor?.version && visitor.sessionId === id && visitor.accountId === resolved.customerId
          && visitor.intakeId === resolved.intakeId && visitor.sha256 === resolved.intakeSha256
          && ['name','address','phone'].every(field => visitor.person?.[field] === (state.declared as Record<string, unknown>)?.[field]);
        if (latest.session?.id !== id || latest.ended || isCorporateQuick(latest.session)
            || latestDisplay.operatorDocumentChoiceVersion !== choiceVersion
            || latestDisplay.mode === 'SALE' || latest.idDocument.status !== 'DONE'
            || latest.idDocument.intakeId !== resolved.intakeId || latest.idDocument.intakeSha256 !== resolved.intakeSha256
            // 待認は顧客がまだ無い（PC が印刷前に決める）。本次の証件・確認済みの申告が受付に残っていることだけ確かめる
            || (visitOnly ? !visitorCurrent : pendingIdentity ? latestSelection?.personalCustomerId != null : latestSelection?.personalCustomerId !== resolved.customerId)
            || !latestSelection?.confirmed
            || latestSelection.kind !== state.selection?.kind)
          throw new Error(t('counterTablet.registration.failed'));
        setRegistrationState({ ...state, selection: !visitOnly && !pendingIdentity && state.selection ? { ...state.selection, personalCustomerId: resolved.customerId ?? undefined } : state.selection,
          displayJson: latest.session.displayJson ?? state.displayJson });
        setSession(prev => prev?.id === id ? { ...prev, displayJson: latest.session!.displayJson } : prev);
        await advance('SIGNATURE', JSON.stringify(declarationEnvelope(state.declared)));
        return;
      }
      setRegistrationState(state);
      setSession(prev => prev?.id === id ? { ...prev, displayJson: state.displayJson } : prev);
      await advance('SIGNATURE', JSON.stringify(declarationEnvelope(state.declared)));
    } catch (error) {
      if (current() && isCounterPrintedRefusal(error)) setPrintedRefusedFor(id);
      else if (current()) setRegistrationError(getApiErrorMessage(error, t('counterTablet.registration.failed')));
    } finally {
      if (currentSessionIdRef.current === id && epoch === registrationEpoch.current) {
        // Invalidate polls started during this request as well as those started before it.
        registrationEpoch.current += 1;
        registrationInFlight.current = false;
        setRegistrationBusy(false);
      }
    }
  };

  /**
   * 段を進める。
   *
   * <p>🔴 <b>「ご確認」を抜けるときは申告も一緒に送る</b>（大王 2026-09-19 実機）。
   * 以前は署名の瞬間にしか上がらず、PC は顧客名を得られないまま
   * 「明細を送る」が押せず、客は明細を確認できず署名に辿り着けない ——
   * <b>閉じた死鎖</b>だった。詳細は `counterDeclared.ts`。</p>
   */
  /* ── 身分証が出せない便（裁定 2026-09-18）。道を決めるのは PC の操作員で、
        iPad はその結果に従うだけ。判断そのものは純関数が持つ（JSX に書かない）。 ── */
  const idFace = resolveCounterIdFace({ hasIdDoc: idDoc != null, route: display.idExitRoute, nameSign });

  /* ── 証件の取り忘れの合図（大王 2026-10-16 問答卡・草稿 v4） ─────────────────
     今回この台で証件を読んだ客にだけ: 署名頁が開いたら 6 秒の覆い＋声、明細頁で「お忘れ物はありませんか」＋声。
     判定は純関数（並行窓口の作法 ⑥）。合図だけで、どの操作も止めず、署名・証件・台帳には触れない。 */
  const takeBackApplies = counterScannedIdThisVisit({
    mode: display.mode,
    quick,
    driverDirectSign: Boolean(display.driverDirectSign),
    scannedHere: session != null && scannedHereFor === session.id,
    readingIntakeId: session != null && serverReadingFor?.sessionId === session.id ? serverReadingFor.intakeId : null,
    storedFrontIntakeId: storedFrontIntakeIdOf(session?.displayJson),
  });
  /* 今回は証明書が要らない客（大王 2026-11-27・D 稿 SH3rsGDV3irvbcfnsK31Sj）: 確認頁の上の帯と声 P10_NOID。判定は utils/counterNoIdNeeded.ts */
  const noIdDeclaration = idDoc == null && !(nameSign && !display.idExitRoute);
  const noIdNeeded = counterNoIdNeeded({
    mode: display.mode,
    quick,
    hasIdDoc: idDoc != null,
    scannedHere: takeBackApplies,
    storedFrontIntakeId: storedFrontIntakeIdOf(session?.displayJson),
    declaration: noIdDeclaration,
  });
  const [takeBackOpenFor, setTakeBackOpenFor] = useState<string | null>(null);
  /* ペンで署名した客にだけ、次の「お取引の内容」で「ペンを iPad の上に戻してください」を約 8 秒（D 草稿 二-1・大王 10-25）。
     声は足さない。判断は utils/counterPenGuide.ts */
  const [penReturnMark, setPenReturnMark] = useState<PenReturnMark | null>(null);
  const showPenReturn = penReturnHintApplies({ step, sessionId: session?.id, mark: penReturnMark });
  useEffect(() => {
    if (!showPenReturn) return;
    const timer = window.setTimeout(() => setPenReturnMark(null), PEN_RETURN_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [showPenReturn]);
  /* 頁ごとの案内の声（大王 2026-10-16）。確認頁の内側は ProfileFace が自分で言う。
     署名・明細は取り忘れの合図の声が先に鳴る便では重ねない（判断は utils/counterPageCue.ts） */
  // 🔴 次の客が来た最初の 1 描画は step が前の客の DETAILS のまま —— そのまま判定すると
  //    スキャン頁で p17 が鳴り、到着の挨拶を切る（2026-10-17 本地の連続受付で実測）。
  //    段を新しい受付へ揃え終わるまで声を出さない（使用統計の頁も同じ門）
  const pageStateCurrent = (session?.id ?? null) === pageStateFor;
  const splitTurn = session ? display.splitTurn ?? null : null;
  /* 🔴 新しい受付が届いた最初の描画では step がまだ前の人の DETAILS（段は effect で揃う）。
     揃う前の値で判断すると、次の人の受付を署名なしで確定してしまう（11-04 本地で実測） */
  const splitResign = session ? splitResignOf(session.displayJson) : null;
  /* 開き直すたびに「見た」「押した」を数え直す（同じ受付の前回の印を持ち越さない） */
  const splitSeenKey = session ? (splitResign ? `${session.id}:${splitResign.key}` : session.id) : null;
  /* 🔴 iPad が同じ受付のまま開き直されると id が変わらず、入口の効果が走らない。段を揃え終わるまで前の DETAILS で判断しない（A 審 #1323 F1） */
  const splitStep = pageStateCurrent && (!splitResign || splitResignEnteredFor === splitSeenKey) ? step : null;
  useEffect(() => {
    if (!session || !splitResign || !pageStateCurrent || splitResignEnteredFor === splitSeenKey) return;
    splitAutoFinishRef.current = null;
    setSplitAutoDoneFor(null);
    awaitingPcRef.current = false;
    setAwaitingPc(false);
    const server = serverStepRef.current;
    setStep(counterEntryStep(server?.id === session.id && server.step ? { ...session, step: server.step } : session));
    setSplitResignEnteredFor(splitSeenKey);
  }, [session, splitResign, pageStateCurrent, splitResignEnteredFor, splitSeenKey]);
  const splitPage = counterSplitPage({ resign: splitResign?.kind, turn: splitTurn, step: splitStep, mineSeen: splitMineStillSeen(splitMineSeenFor, splitSeenKey ?? undefined, displayDetailsRev(session?.displayJson)), recheck: splitRecheckFor === splitSeenKey, nextPressed: splitNextPressedFor === splitSeenKey });
  /** 確定した後、下の帯を飲み物のご案内へ差し替える便か（大王 2026-10-25 方案 A・判断は utils/counterDrinkPerk.ts）。スロット頁の間は第 1 位の分 */
  const splitDrinkSessionId = splitDrink?.sessionId ?? session?.id ?? null;
  const { view: perkView, holdsBand: perkHoldsBand, cue: perkCue, cueJaUrl: perkCueJaUrl, specialMinYen: perkSpecialMin, tier: perkTier, allDrink: perkAllDrink, newView: perkNewCore, newPending: perkNewPending } = useCounterPerk(
    splitDrinkSessionId, splitDrink ? splitDrink.displayJson : session?.displayJson, quick, splitDrink ? splitDrink.perkArmed : awaitingPc);
  /* 特典の新版（大王 2026-12-09 ⑥）: 出ている間は選ぶまで時計を止め、選んだ（結構です）時から 30 秒を数え直す */
  const autoCloseAt = perkNewAutoCloseDeadline(autoCloseDeadline, perkNewCore != null, perkNewCore?.state ?? null);
  useEffect(() => {
    if (autoCloseAt == null || !awaitingPc) return;
    const tick = () => {
      const at = Date.now();
      setAutoCloseNow(at);
      if (autoCloseOverdue(autoCloseAt, at) && awaitingPcRef.current) finish();
    };
    const timer = window.setInterval(tick, 1_000);
    return () => window.clearInterval(timer);
  }, [autoCloseAt, awaitingPc, finish]);
  const autoCloseSeconds = awaitingPc && autoCloseAt != null ? autoCloseSecondsLeft(autoCloseAt, autoCloseNow) : null;
  /* 特典の新版（大王 2026-12-10 卡答 N2）: 出た時か最後に触れた時から 2 分だれも触らなければ閉じて待機へ。
     秒読み・催促は出さない。選ぶ前なら「未選択」を送る（結構ですと同じ扱い・PC は「未選択」） */
  const perkIdleDeadline = !splitDrink && awaitingPc ? perkNewCore?.idleDeadline ?? null : null;
  const perkIdleChoice = perkNewCore?.idleChoice ?? null;
  const perkIdleSession = session?.id ?? null;
  const perkIdleRev = perkNewShowKey(session?.displayJson);
  useEffect(() => {
    if (perkIdleDeadline == null || perkIdleSession == null) return;
    const id = window.setTimeout(() => {
      if (!awaitingPcRef.current || currentSessionIdRef.current !== perkIdleSession) return;
      if (perkIdleChoice) void sendPerkChoice(perkIdleSession, perkIdleChoice).catch(() => undefined);
      trackCounterUx('TAP', 'perk-new-idle-close');
      /* 後端の常駐（明細の確認）は PC が閉じる・印刷・次の受付まで生きている —— 空きの輪詢が同じ受付を拾い直して
         特典の画面がすぐ戻らないよう、閉じた受付と明細の版を覚える。PC が明細を直して送り直す・「再表示」を押すと印が変わり、また出る */
      perkIdleClosedRef.current = { id: perkIdleSession, rev: perkIdleRev };
      finish();
    }, Math.max(0, perkIdleDeadline - Date.now()));
    return () => window.clearTimeout(id);
  }, [perkIdleDeadline, perkIdleChoice, perkIdleSession, perkIdleRev, finish]);
  /* 機械の有無は署名の前から聞いておく（入った瞬間に決めて、後から届いた答えで機械を出さない・111） */
  const splitSlot = useCounterWaitSlot(splitDrinkSessionId, splitSlotPrefetchActive({ pageStateCurrent, step, turn: splitTurn, resign: splitResign != null, holding: splitDrink != null }));
  const splitRecheck = splitRecheckFor != null && splitRecheckFor === splitSeenKey;
  const splitRole = splitDrinkRole({ turn: splitTurn, resign: splitResign != null });
  if (splitDrink) {
    if (splitDrinkDrop({ role: splitDrink.role, holdId: splitDrink.sessionId, holdKey: splitDrink.key, sessionId: session?.id ?? null, seenKey: splitSeenKey,
      resign: splitResign != null, inSplit: splitTurn != null || splitResign != null, recheck: splitRecheck })) setSplitDrink(null);
  } else if (session && splitSeenKey && splitRole && splitDrinkEntryDue({ role: splitRole, step: splitStep, splitPage,
    autoDone: splitAutoDoneFor === session.id, awaitingPc, doneAlready: splitDrinkDoneRef.current.has(splitSeenKey) })) {
    const machine = splitDrinkMachineAtEntry({ show: splitSlot.show, initial: splitSlot.initial, drawnHere: splitDrawnRef.current.has(session.id) });
    splitDrinkDoneRef.current.add(splitSeenKey);
    if (splitDrinkPageNeeded(machine, perkTier)) {
      setSplitDrink({ sessionId: session.id, key: splitSeenKey, displayJson: session.displayJson, role: splitRole, turn: splitTurn, machine,
        perkArmed: splitDrinkPerkOpensAtEntry(machine, perkTier), phase: 'ready', slotTier: null, slotResult: null });
    }
  }
  const splitDrinkPerkDone = splitDrink != null && perkView?.flow.phase === 'band';
  const splitDrinkCellKind = splitDrinkCell(perkTier, splitDrinkPerkDone);
  const leaveSplitDrink = useCallback(() => setSplitDrink(null), []);
  /* 時計の中から今の頁を読む（更新関数の中で通信しない・StrictMode で 2 回走る） */
  const splitDrinkNow = useRef({ hold: splitDrink, cell: splitDrinkCellKind });
  splitDrinkNow.current = { hold: splitDrink, cell: splitDrinkCellKind };
  const splitDrinkTimeout = useCallback(() => {
    const { hold, cell } = splitDrinkNow.current;
    if (hold && splitDrinkTimeoutSendsNotYet(hold.role, cell)) void sendPerkChoice(hold.sessionId, null).catch(() => undefined);
    setSplitDrink(null);
  }, []);
  const armSplitDrinkPerk = useCallback(() => setSplitDrink((hold) => (hold ? { ...hold, perkArmed: true } : hold)), []);
  const splitDrinkTimers = useCounterSplitDrinkTimers({
    pageKey: splitDrink?.key ?? null,
    overlayOpen: splitDrink != null && perkView != null && perkView.flow.phase !== 'band',
    perkAutoDue: splitDrink != null && splitDrink.phase === 'done' && splitDrinkPerkAutoDue({ tier: splitDrink.slotTier, result: splitDrink.slotResult, perkArmed: splitDrink.perkArmed, perkDone: splitDrinkPerkDone, perkTier }),
    onIdleTimeout: splitDrinkTimeout,
    onOpenPerk: armSplitDrinkPerk,
  });
  const onSplitSlotPhase = useCallback<SlotPhaseListener>((phase, tier, result) => {
    if (phase !== 'ready' && splitDrinkNow.current.hold) splitDrawnRef.current.add(splitDrinkNow.current.hold.sessionId);
    setSplitDrink((hold) => (!hold || hold.phase === phase ? hold
      : { ...hold, phase, slotTier: phase === 'ready' ? hold.slotTier : tier, slotResult: phase === 'ready' ? hold.slotResult : result }));
  }, []);
  const showSplitDrink = splitDrink != null;
  /* 受付が無い間（前の人が閉じて次の人が届くまで）も「次の方」のまま。分けていない受付が来たら普通に戻る */
  const showSplitNext = !showSplitDrink && ((face === 'serving' && splitPage === 'next') || (splitHold && !session && face === 'idle'));
  const showSplitHandback = face === 'serving' && splitPage === 'handback';
  /* まとめ直した明細が届くまで「確認する」を押させない（サーバが版を消している） */
  const splitHandbackReady = displayDetailsRev(session?.displayJson) !== undefined;
  const splitNextReady = !!session && splitTurn != null && splitStep != null && splitStep !== 'DETAILS';
  useEffect(() => {
    if (splitPage === 'next' && splitStep === 'DETAILS') setSplitHold(true);
    else if (session && !splitTurn) setSplitHold(false);
  }, [splitPage, splitStep, session, splitTurn]);
  /* 誰も押さないまま 3 分: 黙って待機へ（第 1 位の署名は残る・PC の細帯に出す） */
  useEffect(() => {
    if (!showSplitNext) return undefined;
    const timer = window.setTimeout(() => {
      setSplitHold(false);
      const id = currentSessionIdRef.current;
      if (id) clearedSessionRef.current = id;
      setAwaitingPc(false);
      setSession(null);
      setIdleMs(0);
    }, SPLIT_NEXT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [showSplitNext]);
  /* 分けた伝票の頁は自分の声だけ。署名後に明細へ残る間は既存の頁の声を重ねない */
  const splitSilent = (splitTurn != null || splitResign != null) && splitStep === 'DETAILS';
  /** 買いの明細が届いた（届く前は「確定する」を言わない。頁の声・明細の合図の声とも） */
  const detailsReady = (display.items?.length ?? 0) > 0;
  /* 5 万以上で盆が出せるときは特典が帯を持つ（盆が空・取れないときは #1103 の飲み物の帯へ退く） */
  const drinkNotice = awaitingPc && !perkHoldsBand ? counterDrinkNotice(session?.displayJson, quick) : null;
  /** 明細待ちスロット（大王 10-31 試玩頁 v5・11-02 配線）。明細待ちの頁でサーバが「出す」と言ったときだけ・明細が届いたら外す（規則 三） */
  const waitSlotState = useCounterWaitSlot(session?.id ?? null, slotWaitActive({ pageStateCurrent, step, splitTurn: display.splitTurn, splitResign: splitResign != null }));
  const slotEligible = slotStageEligible({ show: waitSlotState.show, sale: display.mode === 'SALE', splitTurn: display.splitTurn, splitResign: splitResign != null });
  const slotStageVisible = slotStageOn({
    pageStateCurrent, step, eligible: slotEligible, detailsReady, awaitingPc,
    spinning: slotBusyUntil != null, capped: session != null && slotCappedFor === session.id,
    afterHere: session != null && slotAfterFor === session.id && slotAfterPerkDone(perkTier, perkView?.flow.phase ?? null), viewingDetails: slotAfterViewing,
  });
  const waitSlot = slotStageVisible ? waitSlotState : null;
  /* 裁定 280〔仮番〕: 確定して係員を待つ間、明細の表の席を口コミのお願いへ（判断は utils/counterReviewAsk.ts） */
  const reviewHere = reviewAskFor(reviewAsk, session?.id);
  /* 裁定 306〔仮番〕第③便: 価格のお知らせのカード／札（判断は utils/counterPriceNotify.ts）。カードが出る受付は口コミの大きい画面を出さない */
  const detailsAwaitPc = splitDetailsAwaitsPc({ awaitingPc, turn: splitTurn, resign: splitResign != null, autoDone: splitAutoDoneFor === session?.id });
  const priceHere = priceNotifyFor(priceLatch, session?.id);
  const pricePlace = { latch: priceHere, awaitingPc: detailsAwaitPc, sale: display.mode === 'SALE' };
  const priceCard = priceNotifyCardOn(pricePlace);
  const priceChip = priceNotifyChipOn(pricePlace);
  const priceSwHere = priceSw.sessionId != null && priceSw.sessionId === session?.id && priceSw.sw != null
    ? priceSw.sw : initialPriceNotifySwitch(priceHere.serverState);
  const priceSwRef = useRef(priceSwHere);
  priceSwRef.current = priceSwHere;
  const priceSessionId = priceCard || priceChip ? session?.id ?? null : null;
  const togglePriceNotify = useCallback(() => {
    const id = priceSessionId;
    if (id == null) return;
    const before = priceSwRef.current;
    const pressed = priceNotifyPressed(before);
    if (!pressed) return;
    const put = (sw: PriceNotifySwitch) => {
      if (sw.phase === 'fail') trackCounterUx('TAP', 'price-notify-save-fail');
      setPriceSw(prev => (prev.sessionId === id ? { sessionId: id, sw } : prev));
    };
    setPriceSw({ sessionId: id, sw: pressed.next });
    void (async () => {
      try {
        const res = await setCounterPriceNotify(id, pressed.want, PRICE_NOTIFY_TEXT_VERSION);
        put(priceNotifySettled(pressed.want, res?.state));
      } catch (err) {
        /* 結果が分からない（時間切れ・繋がらない）ときだけ 1 回読み直す。読めなければ書けなかった扱い（押す前のまま・赤い一行） */
        if (priceNotifyResultUnknown(err)) {
          trackCounterUx('TAP', 'price-notify-unknown');
          try {
            const res = await fetchCounterPriceNotifyState(id);
            put(priceNotifySettled(pressed.want, res?.state));
            return;
          } catch { /* 下へ */ }
        }
        put(priceNotifyFailed(before, pressed.want));
      }
    })();
  }, [priceSessionId]);
  /* 「聞いた」はカードが隠れずに 5 秒載ったとき 1 回（数えるのはカードの側）。失敗しても営業は止めない */
  const handlePriceShown = useCallback(() => {
    if (!priceCard || priceSessionId == null || priceShownFor === priceSessionId) return;
    const id = priceSessionId;
    setPriceShownFor(id);
    trackCounterUx('TAP', 'price-notify-shown');
    void markCounterPriceNotifyShown(id).catch(() => undefined);
  }, [priceCard, priceSessionId, priceShownFor]);
  const priceView: CounterPriceNotifyView | null = priceCard || priceChip ? {
    kind: priceCard ? 'card' : 'chip',
    phoneMasked: priceHere.phoneMasked,
    sw: priceSwHere,
    covered: priceNotifyCovered({
      perkOverlayOpen: perkView != null && perkView.flow.phase !== 'band',
      slotStageVisible,
      drinkBigBox: !slotStageVisible && session != null && drinkBigBoxFor === session.id,
    }),
    onToggle: togglePriceNotify,
    onShown: handlePriceShown,
  } : null;
  const reviewCard = reviewOnDetails({
    priceNotifyCard: priceCard,
    ask: reviewHere, awaitingPc, sale: display.mode === 'SALE', drinkOrPerk: perkView != null || perkNewCore != null || drinkNotice != null,
    slotStageVisible, sameRevisionAsConfirmed: session != null && confirmedRev?.sessionId === session.id && confirmedRev.rev === (session.displayJson ?? null),
  }) ? reviewHere.url : null;
  const reviewDone = reviewAskFor(reviewAsk, finishedSessionId);
  const reviewDoneUrl = reviewOnDone(reviewDone, finishedSale) ? reviewDone.url : null;
  const reviewDoneBig = reviewDoneOpensBig(reviewDone, reviewFullShownFor != null && reviewFullShownFor === finishedSessionId, finishedSale);
  /* 確定した時の明細の版を控える（その後 PC が送り直したら表へ戻す） */
  useEffect(() => {
    if (!awaitingPc || !session) return;
    const id = session.id;
    const rev = session.displayJson ?? null;
    setConfirmedRev(prev => prev?.sessionId === id ? prev : { sessionId: id, rev });
  }, [awaitingPc, session]);
  /* 大きい画面が実際に 3 秒載ったら後端へ（一度だけ数える・数えるのは札の側＝描かれていない便は数えない）。失敗しても営業は止めない */
  const reviewCardSession = reviewCard != null ? session?.id ?? null : null;
  const handleReviewShown = useCallback(() => {
    if (reviewCardSession == null || reviewFullShownFor === reviewCardSession) return;
    const id = reviewCardSession;
    setReviewFullShownFor(id);
    trackCounterUx('TAP', 'review-full-shown');
    void markCounterReviewShown(id).catch(() => undefined);
  }, [reviewCardSession, reviewFullShownFor]);
  /* 特典の新版の口コミの面: 後端が FULL と答えた客だけ QR（最多 3 回の数え方は明細の席の大きい画面と同じ） */
  const perkNewReviewUrl = reviewHere.ask === 'FULL' && display.mode !== 'SALE' ? reviewHere.url ?? null : null;
  const perkNewSession = perkNewCore != null && perkNewReviewUrl != null ? session?.id ?? null : null;
  const handlePerkNewReviewShown = useCallback(() => {
    if (perkNewSession == null || reviewFullShownFor === perkNewSession) return;
    const id = perkNewSession;
    setReviewFullShownFor(id);
    trackCounterUx('TAP', 'review-full-shown');
    void markCounterReviewShown(id).catch(() => undefined);
  }, [perkNewSession, reviewFullShownFor]);
  const slotOnScreen = waitSlot != null || showSplitDrink;
  const noteSlotBusy = useCallback((until: number | null) => { slotBusyUntilRef.current = until; setSlotBusyUntil(until); }, []);
  /* 明細が届いても転びは見届ける。ただし 8 秒で必ず明細へ（裁定 10-28 の「すぐ譲る」を上限つきで覆す） */
  const slotHolding = detailsReady && !awaitingPc && slotBusyUntil != null && session != null;
  useEffect(() => {
    if (!slotHolding || !session) return;
    const id = session.id;
    const timer = window.setTimeout(() => setSlotCappedFor(id), SLOT_STAGE_CAP_MS);
    return () => window.clearTimeout(timer);
  }, [slotHolding, session?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { slotOnScreenRef.current = slotOnScreen; }, [slotOnScreen]);
  const slotEligibleRef = useRef(slotEligible);
  slotEligibleRef.current = slotEligible;
  const slotPlayedRef = useRef(false);
  slotPlayedRef.current = waitSlotState.initial != null;
  /* スロットの声を鳴らす・機械が外れたら止める（大王 10-28 裁定 150 卡 4・熟客も流す） */
  useCounterSlotVoice(slotOnScreen, splitDrinkSessionId);
  const slotShownFor = useRef<string | null>(null);
  /** 販売の確定の状態（声のお礼と署名頁の両方が読む。下の効果より先に置く） */
  const saleState = useMemo(() => saleConfirmState(display, saleConfirmedRev), [display, saleConfirmedRev]);
  /** 会社名の確認を送る。「はい」は送れなくても進ませる（宁可记错也不能挡营业）—— 「違います」と「直す」は送れたときだけ */
  const sendCompanyCheck = async (action: CounterCompanyCheckAction, name?: string): Promise<CompanyCheckResult> => {
    if (!session || !companyGate) return 'failed';
    const id = session.id;
    const key = companyConfirmKey(id, session.displayJson, quick);
    try {
      await postCounterCompanyCheck(id, action, companyGate.name, name);
    } catch (error) {
      if (action === 'CONFIRM') { if (currentSessionIdRef.current === id) setCompanyConfirmedLocally(key); return 'ok'; }
      return isCompanyCheckStale(error) ? 'stale' : 'failed';
    }
    if (action !== 'DISPUTE' && currentSessionIdRef.current === id) setCompanyConfirmedLocally(key);
    return 'ok';
  };
  /** この受付で読めなかった回数（PC へ赤で知らせる・3 回目から画面の句と声も変える＝第②③便は同じ数を見る） */
  const scanRetryCount = scanFail.sessionId === (session?.id ?? null) ? scanFail.count : 0;
  const onScanPage = !quick && step === 'PROFILE' && profilePage === 'scan' && idFace !== 'WAIT';
  /** カメラの案内を押して試し直した受付（画面の「このままお待ちください」と声の p07_again が同じ印を読む）。読み取りの頁を離れたら消す（守りは hook の試験） */
  const { retried: cameraRetried, markRetried: markCameraRetried } = useScanPageCameraRetried(onScanPage, session?.id ?? null);
  const pageCueInput: CounterPageCueInput = {
    face, sale: display.mode === 'SALE', saleSigning: saleSigning != null, saleItemsReady: (display.items?.length ?? 0) > 0,
    quick, step, profilePage, idFace,
    scanPhase: reading ? 'READING' : scanPhase, camera: ID_DOCUMENT_IS_FAKE ? 'READY' : camera, streamVerdict,
    // 「係員に連絡しました」の声は届いた（SENT）ときだけ。呼んでいる間・届かなかったときは言わない
    noIdSent: session != null && noIdNotice?.sessionId === session.id && noIdNotice.state === 'SENT', takeBackApplies,
    detailsReady, awaitingPc, companyFace: companyGate?.face ?? null, drinkCue: drinkNotice?.cue ?? null, perkCue,
    scanRetryCount, cameraRetried,
    // 飲み物の便でない客の「確定する」直後のお礼（大王 2026-10-26）。販売は確定（署名まで）した後だけ
    ...counterConfirmThanksInput({
      displayJson: session?.displayJson, sale: display.mode === 'SALE', saleConfirmed: saleState.confirmed, awaitingPc, perkHoldsBand,
    }),
  };
  // 会社設定で切った句は黙る（大王 2026-10-19）。受付が替わるたび・30 秒ごとに拾い直す
  useCounterVoiceSwitchSync(session?.id ?? null, Boolean(credential));
  // 熟客（熟練モード）は案内を黙る（大王 2026-10-28 草稿 v10）。印はサーバが受付の display に書く・聞いた頁はサーバへ控える
  // 🔴 effect ではなく描画の中で入れる —— 子（ProfileFace）の声の effect は親の effect より先に走るので、
  //    effect だと新しい受付の最初の 1 句が前の客の印で判断される（同じ値を入れ直すだけなので何度呼んでも同じ）
  // 客が右上の札で選んだ向きを重ねる（大王 11-24）。サーバの印が押した時から変われば（保存できた・PC が後で押した）サーバを信じる
  const voiceDisplay = applyCounterVoiceChipPress(session?.displayJson, session?.id, voicePress);
  // サーバの印が一度でも変わったら押した向きを捨てる（後で PC が元の形へ戻しても古い向きを蘇らせない）
  const voicePressStale = counterVoicePressStale(session?.displayJson, session?.id, voicePress);
  useEffect(() => { if (voicePressStale) setVoicePress(null); }, [voicePressStale]);
  setCounterVoiceFamiliar(session?.id, voiceDisplay);
  // 🔴 刻意の静音（PC の喇叭）は効果音も止め、途中で押されたら今の声もその場で止める（大王 2026-11-06）
  const voiceSilenced = isFamiliarSilent(voiceDisplay);
  const voiceChipMuted = counterVoiceChipMuted(voiceDisplay);
  const toggleVoiceChip = () => {
    if (!session) return;
    const muted = !voiceChipMuted;
    const sessionId = session.id;
    // 押した瞬間に効かせる（「なし」なら今の声もこの描画で止まる）。保存の返事は待たない
    setVoicePress({ sessionId, muted, baseline: counterVoiceBaseline(session.displayJson) });
    const show = (remembered: boolean) => setVoiceNotice({ key: counterVoiceChipNoticeKey(muted, remembered), at: Date.now() });
    // 保存できなかったら、この iPad は押した向きのまま・一言は「今回は」（D 稿 ⑦）
    toggleCustomerVoice(sessionId, muted).then(r => show(r.remembered), () => show(false));
  };
  useEffect(() => {
    if (!voiceNotice) return undefined;
    const id = window.setTimeout(() => setVoiceNotice(null), COUNTER_VOICE_CHIP_NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [voiceNotice]);
  useEffect(() => {
    setCounterSlotSfxOn(!voiceSilenced);
    if (voiceSilenced) hushCounterVoiceNow();
  }, [voiceSilenced]);
  useEffect(() => {
    if (!credential) return undefined;
    setCounterVoiceFamiliarReporter((sid, page, version) => { void reportVoicePageSeen(sid, page, version).catch(() => undefined); });
    return () => setCounterVoiceFamiliarReporter(null);
  }, [credential]);
  const splitStepPending = !!session && splitStep == null;
  /* 段まで分かった上で「次の方」に入った。次の人が届いた最初の描画は段が未同期でも同じ頁のまま（声を切らない） */
  const splitNextEntered = useRef(false);
  if (!showSplitNext) splitNextEntered.current = false;
  else if (!splitStepPending) splitNextEntered.current = true;
  const splitCue = counterSplitCue({ next: showSplitNext, stepPending: splitStepPending, nextEntered: splitNextEntered.current, handback: showSplitHandback, mine: face === 'serving' && splitPage === 'mine', resign: splitResign?.kind });
  /* 「次の方」は前の人の受付が閉じて次の人が届く間も同じ頁。受付番号で数えると 1 回の交代に最大 3 回言うので、頁に入った時の受付で覚える */
  const splitNextVoiceScope = useRef<string | null>(null);
  if (!showSplitNext) splitNextVoiceScope.current = null;
  else splitNextVoiceScope.current ??= `split-next:${session?.id ?? ''}`;
  /* スロット頁は機械の声と特典の声だけ。明細へ戻った後の分けた伝票も特典の声は言う（盆が開くのに黙らない） */
  const pageCue = showSplitDrink ? perkCue ?? null
    : splitCue != null ? splitCue : !pageStateCurrent ? null : splitSilent ? perkCue ?? null : counterPageCue(pageCueInput);
  /* 開き直すたびに言い直す（同じ受付でも前回の「言った」を持ち越さない）。他の頁は今まで通り 1 受付に 1 回 */
  /* 看板娘（V225）: 特典の句だけ日本語は看板娘本人の録音で言う（句の id・開関・熟客の扱いは同じ） */
  useCounterPageVoice(pageCue, showSplitDrink ? `split-drink:${splitDrink?.key ?? ''}` : splitCue === 'split_next' ? splitNextVoiceScope.current ?? '' : splitCue ? splitSeenKey ?? '' : session?.id ?? '',
    pageCue != null && pageCue === perkCue ? perkCueJaUrl : null);
  /* スロットを出していた受付に明細が届いたら「明細ができたよ」の時刻を配音へ渡す（転び途中でも外す）。
     言うかどうかは slotDetailsCueDue（拉杆した客だけ・頁の声と切り合わせない）。頁の声の判断が要るのでここに置く */
  useEffect(() => {
    const id = session?.id ?? null;
    if (waitSlot != null && id != null) slotShownFor.current = id;
    else if (detailsReady && !awaitingPc && id != null && slotShownFor.current === id) {
      slotShownFor.current = null;
      if (slotDetailsCueDue({ pulled: slotAlreadyPlayed(id), pageCue, takeBackApplies, splitSilent, displayJson: session?.displayJson })) emitSlotCue('slot_details');
    }
  }, [waitSlot, detailsReady, awaitingPc, session?.id, session?.displayJson, pageCue, takeBackApplies, splitSilent]);
  /* PC のタブの角標の材料（OCR iPad 流程改版 第②便）: 頁・読めなかった 3 回・カメラ不可・電話住所の欠け・車が違う。
     🔴 客を止めない —— 送るのは変わったときだけ、届かなければ黙って 1 回だけ送り直す。判断は utils/counterTabletNotice.ts */
  const [tabletSignals, setTabletSignals] = useState<{ sessionId: string | null; plateNotMine: boolean; contactMissing: boolean }>(
    { sessionId: null, plateNotMine: false, contactMissing: false });
  const signalSessionId = session?.id ?? null;
  useEffect(() => onCounterTabletSignal((signal) => {
    setTabletSignals((prev) => {
      const base = prev.sessionId === signalSessionId ? prev : { sessionId: signalSessionId, plateNotMine: false, contactMissing: false };
      if (signal.kind === 'plateNotMine') return base.plateNotMine ? base : { ...base, plateNotMine: true };
      return base.contactMissing === signal.missing ? base : { ...base, contactMissing: signal.missing };
    });
  }), [signalSessionId]);
  const mySignals = tabletSignals.sessionId === signalSessionId ? tabletSignals : { plateNotMine: false, contactMissing: false };
  const noticePage = counterTabletNoticePage(pageCueInput);
  const noticeFlags = counterTabletNoticeFlags({ page: noticePage, scanPhase: pageCueInput.scanPhase,
    scanFailCount: scanRetryCount, camera: pageCueInput.camera, streamVerdict: pageCueInput.streamVerdict,
    contactMissing: mySignals.contactMissing });
  const noticeKey = counterTabletNoticeKey(signalSessionId, noticePage, noticeFlags, mySignals.plateNotMine);
  const noticeBody = useRef<{ page: string; flags: string[]; plateNotMine: boolean } | null>(null);
  noticeBody.current = noticePage ? { page: noticePage, flags: noticeFlags, plateNotMine: mySignals.plateNotMine } : null;
  useEffect(() => {
    if (!noticeKey || !signalSessionId || !noticeBody.current) return;
    const body = noticeBody.current;
    let cancelled = false;
    // 同じ頁に留まっている間も {@link TABLET_NOTICE_HEARTBEAT_MS} ごとに送り直す（A #1537 意見①）:
    // 後端は知らせを内存に持つので、営業中の配布で再起動すると、客が頁を変えるまで赤い角標が消えたままになる。
    // 後端は同じ頁なら最初の時刻を保つので、送り直しで「停太久」の秒は巻き戻らない
    const beat = window.setInterval(() => {
      const now = noticeBody.current;
      if (!cancelled && now) void sendCounterTabletNotice(signalSessionId, now, 8000)
        .catch((error) => { if (isAlreadyEnded(error)) stop(); /* ほかは次の拍で送り直す */ });
    }, TABLET_NOTICE_HEARTBEAT_MS);
    const stop = () => { cancelled = true; window.clearInterval(beat); };
    void (async () => {
      for (let attempt = 0; attempt < 2 && !cancelled; attempt++) {
        try { await sendCounterTabletNotice(signalSessionId, body, 8000); return; }
        catch (error) {
          // 後端ではもう終わった受付（確認の後・中断中）。この頁では送り直さない（頁が変わればまた 1 回だけ試す）
          if (isAlreadyEnded(error)) { stop(); return; }
          if (attempt === 0) await new Promise((r) => { window.setTimeout(r, NOT_ME_BACKGROUND_RETRY_MS); });
        }
      }
    })();
    return stop;
  }, [noticeKey, signalSessionId]);
  // 使用統計の頁（声の黙る頁にも名前を付ける・確認頁の内側は ProfileFace が持つ。判断は utils/counterUxPage.ts）
  useCounterUxPage('outer', !pageStateCurrent ? null : counterUxPage(pageCueInput),
    counterUxSessionId(face, session?.id, finishedSessionId));
  // 覆い・明細の声は 1 受付に 1 回だけ（署名⇄明細を行き来しても繰り返さない）
  const takeBackShownFor = useRef<string | null>(null);
  const takeBackSpokenFor = useRef<string | null>(null);
  const forgetSpokenFor = useRef<string | null>(null);
  useEffect(() => {
    /* 分けた伝票は段が SIGNATURE でも「自分の分」を見ている間は覆いを出さない（出す前に声が鳴って split_mine を切る） */
    if (!session || face !== 'serving' || splitStep !== 'SIGNATURE' || splitPage === 'mine' || splitPage === 'handback' || !takeBackApplies) return;
    if (takeBackShownFor.current === session.id) return;
    takeBackShownFor.current = session.id;
    setTakeBackOpenFor(session.id);
  }, [session, face, splitStep, splitPage, takeBackApplies]);
  // 声は錠が外れてから（読み込み直した直後は客が触るまで鳴らせない）。覆いが出ている間だけ
  useEffect(() => {
    const id = session?.id;
    if (!counterTakeBackCueDue({ sessionId: id, active: takeBackOpenFor != null && takeBackOpenFor === id, soundArmed, playedFor: takeBackSpokenFor.current })) return;
    takeBackSpokenFor.current = id ?? null;
    playCounterTakeBackCue('takeBack', undefined, undefined, counterVoiceLang(locale));
  }, [session?.id, takeBackOpenFor, soundArmed, locale]);
  useEffect(() => {
    const id = session?.id;
    if (!counterTakeBackCueDue({ sessionId: id, active: face === 'serving' && !showSplitNext && !showSplitDrink && takeBackApplies && detailsReady && !awaitingPc && step === 'DETAILS', soundArmed, playedFor: forgetSpokenFor.current })) return;
    forgetSpokenFor.current = id ?? null;
    playCounterTakeBackCue('forget', undefined, undefined, counterVoiceLang(locale));
  }, [session?.id, face, showSplitNext, showSplitDrink, step, takeBackApplies, detailsReady, awaitingPc, soundArmed, locale]);

  /**
   * 🔴 <b>道が「申告」へ変わったその一度だけ</b>頁を移す
   *   （大王 2026-09-19 本番実測「这个明细我也传不过去」の真因）。
   *
   * <p>以前は {@code if (idFace === 'DECLARE') enterDeclareFace()} と書いてあり、
   * 依存の {@code enterDeclareFace} は {@code advance} → {@code session} に連なる。
   * PC が明細を送ると {@code displayJson} が変わって {@code session} が新しい物になり、
   * <b>効果がもう一度走って客を 2/4 へ引き戻していた</b>（後端の段も PROFILE へ後退）。
   * ＝ 操作員が「明細を送る」を押すほど、客は明細を見られなくなる。</p>
   *
   * <p>判断は純関数（{@code shouldEnterDeclareFace}）。「いま DECLARE か」ではなく
   * 「<b>DECLARE へ変わったか</b>」を見るので、効果が何度走っても値が同じ限り何も起きない。</p>
   */
  /**
   * 便3 後半: 長ポーリングのループから<b>いまの段</b>を読むための写し。
   *
   * <p>効果の依存に `step` を入れると、段が動くたびに待っている要求を捨てて
   * 張り直すことになる（客 1 人につき 4〜5 回）。ref なら待ちを切らずに
   * 最新の値が読める。</p>
   */
  const stepRef = useRef(step);
  useEffect(() => { stepRef.current = step; }, [step]);
  /* 筆の下で再描画しない。拆単の「自分の分を見る」頁は段が SIGNATURE でもまだ書いていないので当てる（Codex #1320 P1） */
  const displayHeldRef = useRef(false);
  useEffect(() => { displayHeldRef.current = counterDisplayHeld(step, splitPage, splitTurn != null || splitResign != null); }, [step, splitPage, splitTurn, splitResign]);

  /**
   * 署名中に届いて、まだ当てていない写し（大王 2026-10-10「pc明细录完点击发送后…25秒左右等待」）。
   *
   * <p>本番の形: 客が署名している間に PC が明細を送る → ループは筆の下で再描画しないよう当てないが、
   * 版は進める → 署名を終えて明細の頁へ入っても、次の長ポーリングは「もう持っている」扱いで
   * 期限（25 秒）まで返らない。客はその間、空の明細の頁を見ていた。
   * 署名の直後に後端が段を進めた知らせ（markStep の起こし）が {@code setStep} より先に着いた便も同じ形になる。</p>
   *
   * <p>だから預かっておき、<b>署名の頁を離れた瞬間に</b>当てる。次の答えは待たない。</p>
   */
  const heldDisplayRef = useRef<{ sessionId: string; displayJson: ClaimedCounterSession['displayJson']; testMode: ClaimedCounterSession['testMode'] } | null>(null);
  useEffect(() => {
    if (counterDisplayHeld(step, splitPage, splitTurn != null || splitResign != null)) return;
    const held = heldDisplayRef.current;
    if (!held) return;
    heldDisplayRef.current = null;
    if (held.sessionId !== session?.id) return;
    setSession((prev) => (prev && prev.id === held.sessionId
      && (prev.displayJson !== held.displayJson || prev.testMode !== held.testMode)
      ? { ...prev, displayJson: held.displayJson, testMode: held.testMode } : prev));
  }, [step, splitPage, splitTurn, splitResign, session?.id]);

  const lastIdFaceRef = useRef<'SCAN' | 'DECLARE' | 'WAIT' | null>(null);
  useEffect(() => { lastIdFaceRef.current = null; }, [session?.id]);
  useEffect(() => {
    // 🔴 効果の中で<b>段は進めない</b>（`advance` を呼ばない）。ここがやるのは
    //    「読み取りの頁を畳んで、同じ PROFILE の中の申告の頁へ移す」だけ。
    //    段まで動かすと、操作員が道を決めた瞬間に署名まで走り得る。
    if (quick) { lastIdFaceRef.current = null; return; }
    // B2: 道の無い「氏名と署名だけ」の便は「〇〇様ですか」の頁を飛ばさない。客が「はい」で PROFILE へ来てから移す
    if (idFace === 'DECLARE' && !display.idExitRoute && step !== 'PROFILE') return;
    // B2: 後から明細が変わって本人確認が要る便になった（銅が足された等）→ 証件を読まないまま署名へ進ませない。読み取りの頁へ戻す
    if (idFace === 'SCAN' && lastIdFaceRef.current === 'DECLARE' && !idDoc && !display.idExitRoute && step === 'PROFILE') {
      lastIdFaceRef.current = idFace;
      expectedIntakeId.current = null;   // 畳んだ読み取りの印（-1）を外す。これから読む証件を受け取れるように
      setProfilePage('scan');
      return;
    }
    const move = shouldEnterDeclareFace(idFace, lastIdFaceRef.current);
    lastIdFaceRef.current = idFace;
    if (move) enterDeclareFace();
  }, [idFace, enterDeclareFace, quick, display.idExitRoute, step, idDoc]);

  /* ── 販売の確認＋署名（大王 2026-10-06）。判断は utils/counterSaleConfirm.ts の純関数 ── */
  // 別の受付へ替わったら、前の客の途中経過を持ち越さない
  useEffect(() => { setSaleSigning(null); setSaleConfirmedRev(null); setSaleError(null); }, [session?.id]);
  // 署名中に PC が明細を直した（版が変わった）: 客が見ていない金額に署名させない。確認し直し
  useEffect(() => {
    if (saleSigning && saleState.rev !== saleSigning.rev) {
      setSaleSigning(null);
      setSaleError(t('counterTablet.sale.mismatch'));
    }
  }, [saleSigning, saleState.rev, t]);
  /* 確認済みの間は、PC が閉じるまで明細を出し続ける（無操作の覆いも出さない）。
     販売は受付が替わった時に既に「待ち」へ入る（上の setAwaitingPc(mode==='SALE')）ので、ここは買取だけ:
     iPad を再読込・再接続すると画面の記憶（awaitingPc）は消えるが、後端が控えた確認の印は残っている —— そこから常駐へ戻す。 */
  useEffect(() => {
    if (display.mode === 'SALE') {
      /* 送れた応答が落ちても後端は控えている —— 後端の印が「確認済み」なら署名の頁に居座らない（A の査読 #594） */
      if (saleState.confirmed) { setSaleError(null); setRegistrationError(null); setSaleSigning(null); }
      return;
    }
    if (saleState.confirmed && !awaitingPcRef.current) { awaitingPcRef.current = true; setAwaitingPc(true); }
  }, [display.mode, saleState.confirmed]);
  const handleSaleConfirmStart = useCallback(() => {
    if (!canConfirmSale(display, saleState) || saleState.rev == null || saleState.total == null) return;
    setSaleError(null);
    setSaleSigning({ rev: saleState.rev, total: saleState.total });
  }, [display, saleState]);
  const handleSaleSign = useCallback(async (data: {
    pngBase64: string;
    summary: { pointCount: number; strokeCount: number };
    width: number;
    height: number;
  }) => {
    if (!session || busy || !saleSigning) return;
    const sessionId = session.id;
    setBusy(true);
    setSaleError(null);
    setRegistrationError(null);
    try {
      await postSaleDetailConfirmation({
        sessionId, rev: saleSigning.rev, total: saleSigning.total,
        imagePngBase64: data.pngBase64, imageWidth: data.width, imageHeight: data.height,
        pointCount: data.summary.pointCount, strokeCount: data.summary.strokeCount,
      });
      if (currentSessionIdRef.current !== sessionId) return;
      setSaleConfirmedRev(saleSigning.rev);
      setSaleSigning(null);
    } catch (e) {
      if (currentSessionIdRef.current !== sessionId) return;
      if (isSaleConfirmStale(e)) { setSaleSigning(null); setSaleError(t('counterTablet.sale.mismatch')); }
      else setRegistrationError(t('counterTablet.sale.sendFailed'));   // 署名の頁のまま・理由は頁の上に出す・もう一度書ける
    }
    if (currentSessionIdRef.current === sessionId) setBusy(false);
  }, [session, busy, saleSigning, t]);

  const handleSign = useCallback(async (data: {
    pngBase64: string;
    strokes: Parameters<typeof serializeSignature>[0];
    summary: { pointCount: number; strokeCount: number; durationMs: number; hasPressure: boolean; inputKind: string };
    width: number;
    height: number;
  }) => {
    if (!session || busy || !manualRestoreReady) return;
    const choiceVersion = parseCounterDisplay(session.displayJson).operatorDocumentChoiceVersion;
    if (choiceVersion !== currentChoiceVersionRef.current) return;
    setBusy(true);
    setRegistrationError(null);
    let signed = false;
    try {
      // ① 署名そのものを残す。②と分けてあるのは、「署名は保存できたが
      //    受付が終わらなかった」ときにどちらが起きたか判るようにするため
      // この釦が「同意して送信」。いま画面に出している文案の版を添える（後端が版と時刻を控える）
      await postCounterSignature(buildSignaturePayload({
        sessionId: session.id,
        displayJson: session.displayJson,
        consentVersion: quick ? COUNTER_QUICK_CONSENT_VERSION : COUNTER_CONSENT_VERSION,
        data,
      }));
      signed = true;
      setLiveSignatureFor(session.id);
    } catch (e) {
      /* 🔴 大王 2026-09-26「印刷后禁止重签」: 伝票に結び付いた後の書き直しは後端が断る。
         紙に刷られた<b>元の署名が正</b>なので、そのまま明細へ進む（署名の頁で黙って止めない）。
         それ以外の失敗は従来どおり進めない（署名が残っていないかもしれない）。 */
      signed = isSignatureLocked(e);
      if (!signed && currentSessionIdRef.current === session.id && currentChoiceVersionRef.current === choiceVersion) {
        if (isCounterManualSourceChanged(e)) {
          setManualSourceConflict(true);
          setManualRestoredFor(null);
        }
        setRegistrationError(getApiErrorMessage(e, t('counterTablet.quick.sendFailed')));
      }
    }
    if (currentSessionIdRef.current !== session.id || currentChoiceVersionRef.current !== choiceVersion) return;
    if (!signed) {
      // 送れなくても客を待たせない（画面は署名の頁のまま、もう一度書ける）
      if (quick) setRegistrationError(t('counterTablet.quick.sendFailed'));
      setBusy(false);
      return;
    }
    try {
      /* ② <b>受付はまだ終えない</b>（2026-09-20 の並べ替え・§7.2d-2）。
            署名の次は明細の確認で、そこが最後の段になった。
            ここでは段を DETAILS へ進めるだけ —— 後端は「DETAILS へ入る＝署名が済んだ」で
            `signed_at` を刻む（偏移口径・`CounterStep.enteredColumn`）。
         🔴 申告も一緒に載せる。ここで載せないと、客が明細の頁で待っている間
            PC は氏名を得られない（2026-09-19 に踏んだ閉じた死鎖と同じ形）。 */
      if (currentSessionIdRef.current !== session.id || currentChoiceVersionRef.current !== choiceVersion) return;
      await advance('DETAILS', quick ? undefined : JSON.stringify({
        identityConfirmed: idDoc ? true : undefined,
        idDocument: idDoc ?? undefined,
        ...declarationEnvelope(declaredNow()),
      }));
    } catch (error) {
      if (quick && currentSessionIdRef.current === session.id && currentChoiceVersionRef.current === choiceVersion)
        setRegistrationError(getApiErrorMessage(error, t('counterTablet.quick.sendFailed')));
    }
    if (currentSessionIdRef.current === session.id && currentChoiceVersionRef.current === choiceVersion) setBusy(false);
    // 🔴 申告の材料は<b>1 つも並べない</b> —— `declaredNow` が同じ 14 値を既に依存に持っており、
    //    ここへ書き写すと「片方にだけ足す」が作れてしまう。実際それを手書きの注意書きで
    //    防ごうとしていた（客が直した会社名が<b>1 つ前の値のまま</b>送られ、画面は直って
    //    見えるので誰も気づかない形）。指す先を 1 つにすれば、その間違いは作れない。
  }, [session, busy, idDoc, advance, declaredNow, declarationEnvelope, quick, manualRestoreReady, t]);

  /**
   * 明細を確かめた ＝ <b>受付の終わり</b>（2026-09-20 の並べ替えで最後の段になった）。
   *
   * <p>🔴 {@code confirm} は status を COMPLETED にする<b>唯一の口</b>。段は `'DETAILS'`
   * ——「たった今終わった段」の口径なので、後端は `details_confirmed_at` を刻む。</p>
   *
   * <p>⚠️ 送れなくても客は帰す。署名は既に後端に在り、<b>受け取りの門は署名</b>なので
   * （大王裁定 2026-09-20）、ここが落ちても操作員は伝票を仕上げられる。</p>
   */
  const finishAfterDetails = useCallback(async () => {
    if (!session || busy) return;
    const choiceVersion = parseCounterDisplay(session.displayJson).operatorDocumentChoiceVersion;
    if (choiceVersion !== currentChoiceVersionRef.current) return;
    setBusy(true);
    if (quick) setRegistrationError(null);
    let sent = false;
    let failure = '';
    confirmedDisplayRef.current = session.displayJson ?? null;
    /* 拆単: 見た版を添える。見直しの面で押したなら今出ている版 */
    const seenDetailsRev = !splitTurn && !splitResign ? undefined
      : splitRecheckFor === splitSeenKey ? displayDetailsRev(session.displayJson)
        : splitMineSeenFor?.id === splitSeenKey ? splitMineSeenFor.rev : undefined;
    try {
      await confirmCounterSession(
        session.id,
        quick ? quickDetailsConfirmation(session.displayJson) : JSON.stringify({
          identityConfirmed: idDoc ? true : undefined,
          idDocument: idDoc ?? undefined,
          ...declarationEnvelope(declaredNow()),
        }),
        'DETAILS',
        ...((perkNewPending && splitDrinkSessionId === session.id ? [choiceVersion || undefined, seenDetailsRev, true] as const
          : seenDetailsRev !== undefined ? [choiceVersion || undefined, seenDetailsRev] as const
          : choiceVersion ? [choiceVersion] as const : []) as readonly [string?, string?, boolean?])
      );
      sent = true;
    } catch (error) {
      failure = getApiErrorMessage(error, '');
      if (quick && currentSessionIdRef.current === session.id && currentChoiceVersionRef.current === choiceVersion)
        setRegistrationError(getApiErrorMessage(error, t('counterTablet.quick.sendFailed')));
    }
    if (currentSessionIdRef.current !== session.id || currentChoiceVersionRef.current !== choiceVersion) return;
    setBusy(false);
    /* 拆単: 断られたら受付を閉じず、明細の面で見直して自分で確定（A 審 #1320）。
       見直しても別の理由で送れないなら今まで通り帰す（署名は後端に在り、PC は仕上げられる） */
    if (!sent && (splitTurn || splitResign) && splitConfirmFailureStays(splitRecheckFor === splitSeenKey, failure)) { setSplitRecheckFor(splitSeenKey); return; }
    if (sent) setSplitRecheckFor(null);
    /* 🔴 Q-17: 送れたら明細を出したまま PC を待つ（戻る合図は後端の答え）。送れなかったら従来どおり帰す */
    if (sent) {
      setAwaitingPc(true);
      /* 遊んでいない客は機台へ戻す（大王 2026-11-07・10-01「明細を隠さない」と 09-26「確定後は明細に留まる」を覆す）。1 伝票 1 回 */
      setSlotAfterViewing(false);
      setSlotAfterFor(slotReturnsAfterConfirm({ eligible: slotEligibleRef.current, played: slotAlreadyPlayed(session.id) || slotPlayedRef.current })? session.id : null);
      // 押したその時だけ開く —— 再読み込み・つなぎ直しは押されないので帯だけ。見せた受付は二度と開かない
      const seen = drinkBigBoxSeenRef.current ?? readDrinkBigBoxSeen();
      /* 分けた伝票は署名のあとの頁で案内する（大枠を重ねない・裁定 194⑧） */
      if (!splitTurn && !splitResign && counterDrinkBigBoxOpens({ eligible: counterDrinkBigBoxEligible(session.displayJson, quick, perkSpecialMin), sessionId: session.id, seen })) {
        drinkBigBoxSeenRef.current = addDrinkBigBoxSeen(seen, session.id);
        writeDrinkBigBoxSeen(drinkBigBoxSeenRef.current);
        setDrinkBigBoxFor(session.id);
      }
    } else if (!quick) finish();
  }, [session, busy, idDoc, finish, declaredNow, declarationEnvelope, quick, perkSpecialMin, perkNewPending, splitDrinkSessionId, t, splitTurn, splitResign, splitSeenKey, splitRecheckFor, splitMineSeenFor]);

  /* 拆単 B2: 署名の前に明細を見ているので、署名したら「確定する」をもう一度押させない */
  useEffect(() => {
    if (!session || (!splitTurn && !splitResign) || splitStep !== 'DETAILS' || awaitingPc || awaitingPcRef.current || busy) return;
    if (splitAutoFinishRef.current === session.id) return;
    splitAutoFinishRef.current = session.id;
    const id = session.id;
    /* 再読み込み等で見た版の控えが無ければ、自動で確定しない（見直しの面へ） */
    if (splitMineSeenFor?.id !== splitSeenKey) { setSplitRecheckFor(splitSeenKey); setSplitAutoDoneFor(id); return; }
    void finishAfterDetails().finally(() => setSplitAutoDoneFor(id));
  }, [session, splitTurn, splitResign, splitStep, awaitingPc, busy, finishAfterDetails, splitMineSeenFor, splitSeenKey]);

  /**
   * いま画面に出すナンバー四項。<b>客が直した枠が主档の値に勝つ</b>。
   * 尾号は PC からしか来ない（客は触らない）。
   */
  const shownPlate = currentVisitPlate(display, null, quick ? null : returningPlate);
  const shownName = counterShownName(editedName, idDoc?.name, pcPersonName);
  /* 🔴 ご住所: 客が選んだ値 → <b>証件で一意に当たった老客の主档</b>（後端の照合結果・客が直せる）→ 今回の証件
     （大王 2026-09-26 問答卡「带出上次的住址，客人可改（09-18 说法）」）。PC が手で選んだ客・証件を出せない客には
     主档の住所を出さない（Q-20「住址、生日不显示」）—— PC の displayJson は住所を運ばない。判断は純関数 `shownCustomerAddress`。 */
  const shownAddress = shownCustomerAddress(editedAddress, returningPlate?.address, idDoc?.address);
  /* 🔴 「係員を呼ぶ」は<b>全系統から消した</b>（裁定 71-7・2026-09-20）。
     発端は大王の原話:「操作员就在客人面前约 50 厘米、面对面，有问题直接说话，按按钮反而多此一举」。
     2026-09-17 に iPad の釦だけを外し、後端と受付条の表示を残していたが、
     残りも同便で片付けた —— `/counter-agent/help`・`/help/clear`・`requestHelp`・`clearHelp`・
     受付条の琥珀の帯・三言語の文言・`footer` の受け口。
     ⚠️ <b>DB の列 `counter_sessions.help_requested_at` だけは残す</b>（適用済み移行は触らない）。
     裁定 B-9（客の出口は 2 つ）は「私ではありません」だけになった。 */

  const progress = counterProgress(step, profilePage, partyKind, firstVisit, receptionMode);
  /* スロット頁は第 1 位の受付が閉じた後も段の札を出したまま（札が消えると頁が変わって見える） */
  const splitDrinkProgress = useRef(progress);
  if (!splitDrink || session?.id === splitDrink.sessionId) splitDrinkProgress.current = progress;
  // G4: 受付が生きている間だけ写す（finish で session が null になった後も最後の便の値が残る）
  if (session) doneInputRef.current = { sale: display.mode === 'SALE', keyedPhone: phoneKeyedFor.current === session.id, pay: counterDrinkPay(session.displayJson) };

  /* 🔴 未登録の面も<b>同じ外枠の中</b>へ入れた（2026-09-16）。ここで早退していたので
     この面だけヘッダごと差し替わり、<b>言語釦が 1 つも無かった</b>（裁定 B-7:
     毎ページ右上に三言語）—— 既定 ja のまま、中国語話者は切り替えられなかった。 */
  const handleRegistered = (code: string, name?: string | null, mode?: CounterShiftMode | null) => {
    saveCounterCredential(code, name, mode);
    setCredential(code);
    setDeviceName(name ?? null);
    setShiftMode(mode ?? null);
    setOnline(true);
  };

  const cueRootRef = useRef<HTMLDivElement | null>(null);
  /* スロット頁は受付の状態と別物（第 1 位の受付が閉じた後も釦はこの人のもの） */
  const cueBlocked = !showSplitDrink && counterNextActionBlocked({
    serving: face === 'serving', active: idleState === 'active', busy, registrationBusy,
    hasError: Boolean(registrationError), sourceConflict: scanSourceChanged || manualSourceConflict,
    restoring: manualDeclaration && !manualRestoreReady,
  });

  // 青い釦の合図の便（頁・確認頁の内側が替われば新しい便）。16 秒の一言は便×釦に 1 回
  const cueScopeKey = splitDrink ? `split-drink:${splitDrink.key}` : `${session?.id ?? ''}:${step}:${profilePage}:${display.operatorDocumentChoiceVersion ?? ''}`;
  return (
    <CounterNextActionScope rootRef={cueRootRef} blocked={cueBlocked}
      scopeKey={cueScopeKey}
      onCueVoice={target => { playCounterPressHereCue(counterVoiceLang(locale), `${cueScopeKey}:${target}`); }}>
    {/* 🔴 高さは<b>親（`counter-shell`）から貰う</b>（2026-09-16）。ここで 100svh を
       もう一度名乗ると、親がソフトキーボードに合わせて縮んだときに中だけ伸びて
       元の袋小路が戻る。はみ出しは FaceLayout の主役の箱の中だけで吸う。 */}
    <div ref={cueRootRef} className="relative flex h-full flex-col overflow-hidden bg-slate-50">
      <TabletHeader
        deviceName={deviceName}
        splitChip={splitDrink ? (splitDrink.turn ? <CounterSplitTurnChip turn={splitDrink.turn} /> : null) : face === 'serving' && !showSplitNext && splitTurn ? <CounterSplitTurnChip turn={splitTurn} /> : null}
        linkNotice={face === 'serving' && linkUnstable ? t('counterTablet.linkUnstable') : null}
        testMode={shiftMode === 'TEST'}
        voiceChip={face === 'serving' && session ? { muted: voiceChipMuted, onToggle: toggleVoiceChip } : null}
        voiceNotice={face === 'serving' && voiceNotice ? t(voiceNotice.key) : null}
        /* 進度は接客中だけ。本人確認（法人の 1 枚目）はまだ「始まった」段ではない。
           🔴 <b>知らない段では出さない</b>（2026-09-16）。`counterProgress` の既定は
           {@code {current: 4, total: 4}} なので、受け皿の面（後端が 'DONE' を返した便・
           値が化けた便）でヘッダが「4 / 4」と<b>満タンの青い棒</b>を出したまま、
           本文が「ただいま接続できません」と言っていた ——
           客の目には「全部終わった」と「進められない」が同時に光る。
           ⚠️ 純関数の既定値そのものを倒すのは検査を触れる便で（この 1 行はそのままでよい）。 */
        progress={
          splitDrink ? splitDrinkProgress.current
            : face === 'serving' && display.mode !== 'SALE' && step !== 'IDENTITY' && isKnownCounterStep(step) ? progress : null
        }
      />

      {/* 🔴 横置き(1024×768)は高さが 768 しかない。ヘッダは lg で 81px
          （言語釦 56 + py-3 の 24 + 境界線 1。⚠️ 以前ここに「64px」と書いていたのは
          <b>実測ではなく見積り</b>で、実際は py-4 のとき 89px あった —— その 25px の
          取り違えが 4 枚全部のはみ出しに効いていた。2026-09-16 に lg:py-2(8) を
          刻みの 12 へ直したので 73→81px）。
          ⚠️ 2026-09-16: 縦置き側の py-4 も 12 へ揃えたので、<b>ヘッダは両向きとも 81px</b>。
          残り = 768 − 81 − py-3 の 24 = 663px が柱の持ち分 —— <b>ただしこれは「全画面で
          768px 使えたら」の数で、実機の既定構成では成立しない</b>（2026-09-16 に判明）:
          ① この画面はただの Safari のタブで開く（`index.html` に
             `apple-mobile-web-app-capable` も manifest も無い）ので、横置きのタブバー約 50px を
             引いた <b>100svh ≒ 717</b> → 柱は 612px
          ② `.counter-shell` の `padding-bottom: env(safe-area-inset-bottom)`（横置き iPad 実測 20px）
             がさらに引かれる → <b>592px</b>
          だから収まりは 663 を前提にせず、{@code isCounterCompact} が「届かない便」を判定して
          署名欄と明細の行を<b>1 段だけ</b>詰める。収まらない分は main を縮めて主役の中で
          スクロールさせる（body は動かさない）。 */}
      {/* 🔴 <b>既定は左揃え</b>（2026-09-16）。ここに `text-center` が在り、接客の柱だけが
          `text-left` で打ち消していたので、<b>中央が既定・左が例外</b>という契約と逆の形になり、
          打ち消し忘れた面（未登録）が中央揃えのまま残っていた。中央揃えにしてよいのは
          寸法の決まった物だけ —— 必要な面（待機・完了・覆い）が自分で `text-center` を名乗る。 */}
      <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-3 py-3 md:px-5">
        {/* 送れなかった赤い札は<b>主役の上に浮かせる</b>（/evolve OCR 受付 v1 B1・裁定 111）。以前は見出しと主役の間へ差し込み、
            出るたびに頁全体を押し下げていた */}
        {registrationError && <div role="alert" data-no-jump="float" className="absolute inset-x-3 top-3 z-30 rounded-[20px] border border-red-300 bg-red-50 p-3 text-xl text-red-700 shadow-lg">
          <p>{registrationError}</p>
          {manualDeclaration && !manualRestoreReady && <button type="button" className="mt-2 rounded-2xl border border-red-700 px-3 py-2"
            disabled={busy} onClick={() => void retryManualRestoration()}>{t('common.retry')}</button>}
          {idDoc && !quick && display.mode !== 'SALE' && <button type="button" className="mt-2 rounded-2xl border border-line px-3 py-2 hover:bg-surface-hover"
            disabled={registrationBusy} onClick={() => {
              if(registrationCanConfirm) void confirmRegistration();
              else {
                const previous=registrationAttemptRef.current;
                const kind=registrationKind ?? (previous?.sessionId===currentSessionIdRef.current?previous.kind:null);
                if(kind) void chooseRegistration(kind);
              }
            }}>{t('common.retry')}</button>}
        </div>}
        {face === 'unregistered' && <CounterJoinFace onRegistered={handleRegistered} />}

        {/* 🔴 オフラインも<b>受け皿の面と同じ物</b>（2026-09-16）。同じ
            `counter.offline.*` を、片方は中央揃え・出口なしの `FaceMessage`、
            もう片方は左揃え・「係員を呼ぶ」つきの `FaceLayout` で出していた ——
            客から見れば同じ「ただいま接続できません」が日によって別の形で現れる。
            文言の流用だけでなく<b>版面も流用する</b>。
            ⚠️ 2026-09-17〜20: ここに在った「係員を呼ぶ」は外した（裁定 71-7）。 */}
        {face === 'offline' && (
          /* 精修 v2 ⑦: 待機と同じ中央の版式＋「自動でつなぎ直しています」（つなぎ直しは元から自動・言っていなかっただけ） */
          <CounterOfflineFace retrying />
        )}

        {face === 'idle' && !showSplitNext && !showSplitDrink && (
          /* 大王 11-23: 第 3 版の程序動画をやめ、暫定で旧い AI の短片へ戻した。どちらを出すかは counterIdleFaceKind() 1 か所 */
          shouldPlayIdleVideo(face, deskIdleMs) ? (counterIdleFaceKind() === 'video' ? <IdleVideoFace /> : <IdleAnimFace />) : <IdleFace />
        )}
        {/* VOICEVOX の署名は待機画面だけ（D v1）。席は待機の間ずっと在り、字だけが出入りする */}
        {face === 'idle' && !showSplitNext && !showSplitDrink && <IdleVoiceCredit />}
        {splitDrink && (
          <CounterSplitDrinkFace
            machine={splitDrink.machine ? (
              <CounterSlotLive key={splitDrink.sessionId} sessionId={splitDrink.sessionId} initial={null} draw={splitSlot.draw}
                onUnavailable={() => setSplitDrink((hold) => (hold ? { ...hold, machine: false } : hold))}
                cueOn={(cue) => slotCueOn(cue, parseCounterDisplay(splitDrink.displayJson), isCounterVoiceCueOn)} onCue={emitSlotCue}
                displayTier={splitDrinkDisplayTier(splitDrink.slotTier, splitDrinkPerkDone, perkTier)} onPhase={onSplitSlotPhase} />
            ) : null}
            firstCell={splitDrinkCellKind === 'drink' ? (
              <CounterSplitDrinkCell tone="drink" titleKey="counterTablet.split.drink.drinkTitle" subKey={splitDrinkSubKey(splitDrink.role, counterDrinkPay(splitDrink.displayJson))} />
            ) : splitDrinkCellKind === 'perkPreview' ? (
              <CounterSplitDrinkCell tone="preview" titleKey={splitDrinkPreviewKey(perkAllDrink)} subKey={null} />
            ) : splitDrinkCellKind === 'perkChosen' && perkView ? <CounterPerkCell {...perkView} /> : null}
            invite={(() => {
              const keys = splitDrinkInviteKey({ phase: splitDrink.phase, tier: perkTier, slotTier: splitDrinkDisplayTier(splitDrink.slotTier, splitDrinkPerkDone, perkTier) ?? splitDrink.slotTier, slotResult: splitDrink.slotResult });
              return { title: t(keys.title), sub: t(keys.sub) };
            })()}
            hintKey={splitDrinkHintKey(splitDrink.role, splitDrinkCellKind, perkAllDrink)}
            primaryKey={splitDrinkPrimaryKey(splitDrink.role, splitDrinkCellKind, perkAllDrink)}
            cue={splitDrinkCueOn({ machine: splitDrink.machine, slotDone: splitDrink.phase === 'done', waitedMs: splitDrinkTimers.cueWaited ? SPLIT_DRINK_CUE_MS : 0 })}
            onPrimary={splitDrinkCellKind === 'perkPreview' ? armSplitDrinkPerk : leaveSplitDrink}
            onTouch={splitDrinkTimers.touch}
          />
        )}
        {splitDrink && perkView && <CounterPerkOverlay {...perkView} backLabelKey="counterTablet.split.drink.perkBack" />}
        {!splitDrink && awaitingPc && perkNewCore && (
          <CounterPerkNewOverlay {...perkNewCore} reviewUrl={perkNewReviewUrl} muted={voiceSilenced}
            closeSeconds={autoCloseSeconds} onReviewShown={handlePerkNewReviewShown} />
        )}
        {showSplitNext && (
          <CounterSplitNextFace ready={splitNextReady} onStart={() => {
            setSplitNextPressedFor(splitSeenKey);
            setSplitHold(false);
          }} />
        )}
        {showSplitHandback && <CounterSplitHandBackFace ready={splitHandbackReady} onStart={() => setSplitNextPressedFor(splitSeenKey)} />}

        {face === 'done' && <CounterDoneFace view={doneView} />}
        {face === 'done' && reviewDoneUrl && <CounterReviewCorner key={finishedSessionId ?? ''} url={reviewDoneUrl} openAtStart={reviewDoneBig} onOpenChange={setReviewBigOpen} />}

        {/* 裁定 4-3: 係員が取り消したら<b>名乗ってから</b>待機へ戻る（3 秒）。
            黙って消すと、客は自分の操作で消したのかと思って係員を呼ぶ。
            tone は 'ok' ではない —— 完了と同じ顔をさせない。 */}
        {face === 'cancelled' && (
          <FaceMessage
            title={t('counter.cancelled.title')}
            body={t('counter.cancelled.body')}
            tone="warn"
          />
        )}

        {/* 🔴 接客中は<b>縦横とも 1 本の柱</b>（大王 2026-09-15:「排版十分不专业」）。
            進度条・見出し・副文・主役・釦・「係員を呼ぶ」が<b>全部同じ左端</b>に乗り、
            柱は画面の横にも縦にも中央。頁ごとに揃え方と幅が違ったのが、
            「乱排乱放」に見えた原因 —— 版式は 1 つだけにする。 */}
        {face === 'serving' && notMeFailedFor != null && notMeFailedFor === session?.id && (
          <FaceMessage title={t('counterTablet.notMe.failedTitle')} body={t('counterTablet.notMe.failedBody')} tone="warn" />
        )}

        {face === 'serving' && !showSplitNext && !showSplitDrink && !showSplitHandback && !(notMeFailedFor != null && notMeFailedFor === session?.id) && (
          /* ⚠️ 外側の幅も内側（FaceLayout）と<b>同じ段階</b>にする ——
             外だけ 2xl のままだと内側の lg:max-w-3xl が効かず、
             住所が 15px 足りずに 2 行へ折れる（実測 2026-09-15）。 */
          <div className="mx-auto flex h-full w-full max-w-5xl flex-col items-stretch text-left">
            {display.mode === 'SALE' ? (saleSigning
              ? <SignatureFace sale consentText="" busy={busy} onSubmit={data => void handleSaleSign(data)}
                  onBack={() => setSaleSigning(null)} />
              : <SaleDetailsFace display={display} confirmed={saleState.confirmed} canConfirm={canConfirmSale(display, saleState)}
                  busy={busy} error={saleError} onConfirm={handleSaleConfirmStart} autoCloseSeconds={autoCloseSeconds} />) : companyGate ? (
              /* 🔴 法人は個人の確認より先に会社名（大王 2026-10-18・草稿 v2）。名前が変われば面を作り直す（打ちかけを古い名前に残さない） */
              <CompanyCheckFace
                key={`${session?.id}:${companyGate.name}`}
                gate={companyGate}
                phone={pcCompanyId ? shownCompanyPhone : companyGate.phone}
                onChangePhone={pcCompanyId ? value => { trackCounterUx('FIELD_EDIT', 'company_phone'); setEditedCompanyPhone({ companyId: pcCompanyId, value }); } : undefined}
                onConfirm={() => sendCompanyCheck('CONFIRM')}
                onDispute={() => sendCompanyCheck('DISPUTE')}
                onEdit={name => sendCompanyCheck('EDIT', name)}
              />
            ) : <>
            {!quick && step === 'IDENTITY' && (
              <ServingFace
                name={display.name}
                plateNo={display.plateNo}
                onYes={handleYes}
                onNotMe={handleNotMe}
              />
            )}

            {/* 🔴 操作員が「代わりに打つ」を選んだ間は<b>待ち顔</b>。読み取り画面のまま
                固めると、客には壊れたようにしか見えない（`degrade-silently-is-a-lie-on-screen`）。 */}
            {!quick && step === 'PROFILE' && profilePage === 'scan' && idFace === 'WAIT' && (
              <WaitForOperatorFace />
            )}

            {!quick && step === 'PROFILE' && profilePage === 'scan' && idFace !== 'WAIT' && (
              <>
              {scanSourceChanged&&<p role="alert" data-no-jump="float" className="accent-amber-text absolute inset-x-3 top-3 z-20 rounded-[20px] bg-amber-50 px-4 py-2 text-xl shadow-lg">{t('storedFront.sourceChanged')}</p>}
              <ScanFace
                phase={reading ? 'READING' : scanPhase}
                camera={ID_DOCUMENT_IS_FAKE ? 'READY' : camera}
                streamVerdict={streamVerdict}
                retryCount={scanRetryCount}
                cameraRetried={cameraRetried}
                onCameraRetried={markCameraRetried}
              onRetryCamera={() => void openCamera()}
                videoRef={videoRef}
                testMode={ID_DOCUMENT_IS_FAKE}
                onRead={() => void handleRead()}
                onTestScan={(() => {
                  // 🔴 テスト用の受付だけ（判断は testScanButton・営業の受付は釦を渡さない）
                  const b = testScanButton(session?.testMode, reading ? 'READING' : scanPhase);
                  return b === 'hidden' ? undefined : { onClick: () => void handleRead('NEW'), disabled: b === 'disabled' };
                })()}
                onTestScanReturning={(() => {
                  // 「前に来た客」も同じ判断（テスト用の受付だけ）。サーバーはテストの印の客だけから選ぶ
                  const b = testScanButton(session?.testMode, reading ? 'READING' : scanPhase);
                  return b === 'hidden' ? undefined : { onClick: () => void handleRead('RETURNING'), disabled: b === 'disabled' };
                })()}
                onTestScanFail={(() => {
                  /* 「テスト用：読めなかった」（総司令 10-17 実測・1.0 経由）。模擬スキャンは必ず読めるので、
                     テスト用の平板（カメラもスキャナも無い）では「証明書がない」が出る置き直しの頁へ入れなかった。
                     出す・押せるは模擬スキャンと同じ判断（営業の受付には釦が無い）。撮らない・上げない ——
                     本番で「台に何も見えない」（NO_FRAME）ときと同じ道を handleRead の中で通す（前の読みの片付けも同じ） */
                  const b = testScanButton(session?.testMode, reading ? 'READING' : scanPhase);
                  return b === 'hidden' ? undefined : { onClick: () => void handleRead('FAIL'), disabled: b === 'disabled' };
                })()}
                onNoId={() => void handleNoId()}
                noIdNotice={noIdNotice && noIdNotice.sessionId === session?.id ? noIdNotice.state : null}
                readOk={session != null && readOkFor === session.id}
                familiarQuiet={isFamiliarQuiet(display)}
              />
              </>
            )}

            {/* #427: registered party toggle and company selection stay on the confirmation screen. */}
            {!quick && step === 'PROFILE' && (profilePage === 'confirm' || profilePage === 'contact') && (
              <ProfileFace
                greetReturning={greetReturningFor(greetReturning, session?.id)}
                resignNotice={resignNotice}
                invoiceConfirm={invoiceConfirm}
                invoiceAnswer={invoiceAnswer}
                onInvoiceAnswer={answer => setInvoiceAnswerOf({ sessionId: session?.id ?? '', answer })}
                sessionId={session?.id ?? ''}
                voiceSuspended={!pageStateCurrent}
                nameEditRevision={nameEditRevision}
                registrationKind={registrationKind ?? (display.partyKind === 'CORPORATE' ? 'CORPORATE' : 'INDIVIDUAL')}
                onPickRegistrationKind={kind => { void chooseRegistration(kind); }}
                registrationBusy={registrationBusy}
                registrationCanConfirm={registrationCanConfirm}
                companyPending={companyPending}
                companySummary={partyKind === 'CORPORATE' ? shownCompany : undefined}
                companyConfirmed={session != null && counterCompanyConfirmed(session.displayJson, pcCompanyId, companyConfirmedLocally, session.id)}
                companyPhone={shownCompanyPhone}
                onChangeCompanyPhone={value => { trackCounterUx('FIELD_EDIT', 'company_phone'); if (pcCompanyId) setEditedCompanyPhone({ companyId: pcCompanyId, value }); }}
                name={shownName}
                address={shownAddress}
                phone={partyKind === 'CORPORATE' ? contactPhone : phone}
                fromIdDoc={idDoc != null}
                idScannedHere={takeBackApplies}
                declaration={noIdDeclaration}
                noIdNeeded={noIdNeeded}
                age={age}
                compact={compact}
                onChangeName={value => {
                  if (!nameEditEpoch.isCurrent(nameEditRevision)) return;
                  recordCustomerProfileEdit('name', value); setEditedName(value);
                }}
                onChangeAddress={value => { recordCustomerProfileEdit('address', value); setEditedAddress(value); }}
                onChangePhone={(value) => { if (partyKind === 'CORPORATE') { contactPhoneTouched.current = true; setContactPhone(value); } else { recordCustomerProfileEdit('phone', value); phoneTouched.current = true; setPhone(value); } if (value.trim()) phoneKeyedFor.current = session?.id ?? null; if (value.trim()) setPhoneSkippedAt(null); }}
                onSkipPhone={() => setPhoneSkippedAt(new Date().toISOString())}
                onNotMe={handleNotMe}
                nameEdited={editedName != null}
                onSkipAddress={() => setAddressSkippedAt(current => current ?? new Date().toISOString())}
                addressSkipped={addressSkippedAt != null}
                addressNotice={counterAddressNotice(returningPlate)}
                strict={strictProfile}
                idName={cleanCounterIdName(idDoc?.name) || null}
                readName={cleanCounterIdName(idDoc?.name) || undefined}
                released={{ phone: Boolean(contactWaiver?.phone), address: Boolean(contactWaiver?.address), name: contactWaiver?.name?.name ?? null }}
                onUseIdName={idDoc?.name ? () => {
                  // 「証明書のお名前にする」: 申告の氏名を今回の証件の氏名にする（客が押した＝客の直し）
                  const fromId = cleanCounterIdName(idDoc?.name);
                  if (!nameEditEpoch.isCurrent(nameEditRevision) || !fromId) return;
                  recordCustomerProfileEdit('name', fromId); setEditedName(fromId);
                } : undefined}
                onChangeAge={value => { trackCounterUx('FIELD_EDIT', 'age'); setAge(value); }}
                plate={shownPlate}
                plateFresh={plateFresh}
                onConfirm={() => { void (resignNotice.kind === 'printed' ? continueAfterPrinted() : confirmRegistration()); }}
                /* 読み直しの出口（確認頁の常駐・大王 10-12）。PC が「証件なし」の道を選んだ便は読む証件が無いので出さない */
                onBack={display.idExitRoute && !idDoc ? null : goBackProfile('confirm')}
              />
            )}

            {step === 'DETAILS' && (
              <DetailsFace
                items={display.items ?? []}
                total={display.total}
                summary={display.summary}
                stampLine={detailsStampLine}
                slips={display.slips}
                remarks={display.remarks}
                /* 操作員が打ち直して送り直した便だけ、表と合計帯に入場をもう一度掛ける印 */
                revision={session?.displayJson ?? undefined}
                forgetReminder={takeBackApplies}
                onConfirm={() => void finishAfterDetails()}
                withdrawn={Boolean(display.details?.withdrawnRev)}
                offSlip={detailsOffSlip}
                paymentMethod={display.paymentMethod}
                closingPay={counterDrinkPay(session?.displayJson)}
                onBack={() => { void advance('SIGNATURE').catch(error => {
                  if (quick) setRegistrationError(getApiErrorMessage(error, t('counterTablet.quick.sendFailed')));
                }); }}
                autoCloseSeconds={autoCloseSeconds}
                awaitingPc={splitDetailsAwaitsPc({ awaitingPc, turn: splitTurn, resign: splitResign != null, autoDone: splitAutoDoneFor === session?.id })}
                drinkNotice={drinkNotice}
                perk={perkView}
                drinkBigBox={!slotStageVisible && session != null && drinkBigBoxFor === session.id}
                onDrinkBigBoxClosed={() => setDrinkBigBoxFor(null)}
                weighingItems={display.weighingItems}
                backToMachine={awaitingPc && session != null && slotAfterFor === session.id && slotAfterViewing ? () => setSlotAfterViewing(false) : undefined}
                reviewUrl={reviewCard}
                onReviewShown={handleReviewShown}
                /* 「お受け取り」画面（大王 2026-12-21）。本当に確定した便だけ・拆単は今までの帯のまま */
                receive={awaitingPc && splitTurn == null && splitResign == null
                  ? { firstVisit: (r => r == null ? null : !r)(greetReturningFor(greetReturning, session?.id)), detailsHeld: perkNewCore?.state.sheet === true } : null}
                priceNotify={priceView}
              />
            )}
            {showPenReturn && !slotStageVisible && <CounterPenReturnHint />}
            {waitSlot != null && session != null && (
              /* 全屏の機台（大王 2026-11-07・D 草稿 Kxt825）。後ろの明細の頁はそのまま。拆単は別の機械 */
              <CounterSlotStage key={session.id} sessionId={session.id}
                initial={waitSlot.initial ?? (slotDrawn?.id === session.id ? slotDrawn.r : null)}
                draw={async () => {
                  const id = session.id;
                  const r = await waitSlot.draw();
                  if (r) setSlotDrawn({ id, r });
                  return r;
                }}
                onUnavailable={waitSlot.hide}
                cueOn={(cue) => slotCueOn(cue, display, isCounterVoiceCueOn)} onCue={emitSlotCue}
                record={waitSlot.record}
                pageCue={pageCue}
                after={awaitingPc ? { total: display.total ?? null, drinkKey: drinkNotice ? 'counterTablet.details.drinkBigLine1' : null } : null}
                onBack={awaitingPc ? null : () => { void advance('SIGNATURE').catch(error => {
                  if (quick) setRegistrationError(getApiErrorMessage(error, t('counterTablet.quick.sendFailed')));
                }); }}
                onViewDetails={() => setSlotAfterViewing(true)}
                onBusy={noteSlotBusy}
                overlay={<>
                  {showPenReturn && <CounterPenReturnHint />}
                  {awaitingPc && drinkNotice && drinkBigBoxFor === session.id && <CounterDrinkBigBox pay={drinkNotice.pay} onClosed={() => setDrinkBigBoxFor(null)} />}
                </>}
              />
            )}

            {/* 署名欄の<b>外</b>に重ねる（canvas には描かない・裁定 #3）。最初の一触で閉じるだけ */}
            {splitPage === 'mine' && (
              /* 拆単 B2: 署名の前に自分の分だけを見る（規格 6・23。相手の名前と金額は届いていない） */
              <DetailsFace
                items={display.items ?? []}
                total={display.total}
                summary={display.summary}
                stampLine={detailsStampLine}
                slips={display.slips}
                remarks={display.remarks}
                revision={session?.displayJson ?? undefined}
                offSlip={detailsOffSlip}
                paymentMethod={display.paymentMethod}
                closingPay={counterDrinkPay(session?.displayJson)}
                confirmLabelKey="counterTablet.split.toSign"
                onConfirm={() => setSplitMineSeenFor(splitSeenKey ? { id: splitSeenKey, rev: displayDetailsRev(session?.displayJson) } : null)}
                topNotice={splitResign ? <CounterSplitResignBar kind={splitResign.kind} /> : null}
                backLabelKey={splitResign?.kind === 'same' ? (splitNotSameFor === splitSeenKey ? 'counterTablet.split.notSameSent' : 'counterTablet.split.notSame') : 'counterTablet.back'}
                backArrow={splitResign?.kind !== 'same'}
                backDisabled={splitResign?.kind === 'same' && splitNotSameFor === splitSeenKey}
                onBack={splitResign?.kind === 'same' ? () => {
                  const id = session?.id;
                  if (!id) return;
                  setSplitNotSameFor(splitSeenKey);
                  void agentSplitNotSame(id).catch(() => setSplitNotSameFor(null));
                } : splitResign ? null : backFromSignature}
                weighingItems={display.weighingItems}
              />
            )}
            {step === 'SIGNATURE' && splitPage !== 'mine' && splitPage !== 'handback' && session != null && takeBackOpenFor === session.id && (
              <CounterTakeBackOverlay onClosed={() => setTakeBackOpenFor(null)} />
            )}
            {step === 'SIGNATURE' && splitPage !== 'mine' && splitPage !== 'handback' && (
              <SignatureFace
                key={session?.id}
                consentText={t(quick ? 'counterTablet.quick.signConsent' : 'counterTablet.sign.consent')}
                quickSummary={quick ? { companyName: display.company?.name ?? '', plateNo: display.plateNo ?? '' } : undefined}
                driverSummary={display.driverDirectSign ? { driverName: display.driverDirectSign.driverName, companyName: display.driverDirectSign.companyName } : undefined}
                busy={busy || !manualRestoreReady}
                onSubmit={(d) => void handleSign(d)}
                onPenUsage={used => setPenReturnMark(used && session ? { sessionId: session.id, at: Date.now() } : null)}
                familiarQuiet={isFamiliarQuiet(display)}
                onBack={quick || display.driverDirectSign ? null : splitTurn || splitResign ? () => setSplitMineSeenFor(null) : backFromSignature}
                resignBanner={!quick && counterResignSignBanner(session?.displayJson, liveSignatureFor === session?.id)}
              />
            )}

            {/* 🔴 <b>最後の受け皿</b>（2026-09-16）。上の 5 つに当たらない段
                （後端が 'DONE' を返した便・段を 1 つ増やした便・値が化けた便）では、
                柱が何も描かず<b>客の前が真っ白</b>になっていた ——
                見出しも釦も「係員を呼ぶ」も全部 face の中に居るので、脚だけ残ることすら無い。
                同じ版面に載せて、出口（係員を呼ぶ）だけは必ず残す。
                ⚠️ 文言は既存の `counter.offline.*` を流用する（鍵を増やさない）——
                客から見れば「いま進められない」で、原因の別は意味を持たない。 */}
            {!isKnownCounterStep(step) && (
              /* オフラインと同じ版面（精修 v2 ⑦）。こちらはつなぎ直していないので「自動でつなぎ直しています」は言わない */
              <CounterOfflineFace retrying={false} titleTestId="counter-unknown-step" />
            )}
            </>}
          </div>
        )}
      </main>

      {/* 🔴 客が席を離れたら覆う（裁定 62-1）。消さない —— 戻ってきたら続きから */}
      {face === 'serving' && !showSplitNext && !showSplitDrink && !showSplitHandback && idleState !== 'active' && (
        <div
          /* 🔴 覆いは<b>淡入だけ</b>（2026-09-16）。50〜60cm で全面 768×1024 の白が
             一瞬で入ると閃光のように見える。上へ動かす（counter-face-in）と
             白い板が飛んでくるので、opacity だけの `.counter-veil-in` を使う。 */
          /* ⚠️ px-6（24・刻み内）。px-8(32) は契約の 40/24/12/0 に無い数（2026-09-16） */
          className="counter-veil-in absolute inset-0 z-20 bg-white flex flex-col items-center justify-center px-6 text-center"
          data-testid="counter-veil"
          onPointerDown={() => setIdleMs(0)}
        >
          {/* 見出しは接客 4 枚と同じ段（text-5xl）。同じ iPad の同じ位置で大きさが 2 種類あると散って見える */}
          <p className="counter-face-in counter-stagger-1 text-5xl font-bold leading-tight">{t('counter.veil.title')}</p>
          <p className="counter-face-in counter-stagger-2 mt-6 text-2xl text-neutral-600">{t('counter.veil.body')}</p>
        </div>
      )}
    </div>
    </CounterNextActionScope>
  );
}

/** 端末名と言語切替。<b>どの面にも常駐する</b>（裁定 B-7: 毎ページ右上に三言語）。 */
/**
 * 🔴 <b>進度は外枠に置く</b>（iOS のナビゲーションバーと同じ考え）。
 *
 * <p>柱の中に置いていたとき、進度条だけで <b>94px</b> を食い、
 * 横置き（768px）では本文が入り切らなかった。進度は「いま何処に居るか」という
 * <b>画面そのものの情報</b>で、客が読む内容ではない —— 外枠が持つのが正しい。
 * 移した結果、本文は 4 頁とも 1 本の柱のまま横置きに収まる。</p>
 */
function TabletHeader({
  deviceName,
  splitChip,
  linkNotice,
  testMode,
  progress,
  voiceChip,
  voiceNotice,
}: {
  deviceName: string | null;
  /** 拆単の「1 人目 ／ 2 人」。在るときは端末名の席へ差し替える */
  splitChip?: ReactNode;
  /** A1: 接客中の通信不安定。会社名・端末名の席を<b>その場で差し替える</b>（裁定 111：新しい席を作らない・言語釦は動かさない） */
  linkNotice?: string | null;
  /** テストの回に入っている（V123）。客にも係員にも一目で判るよう右上に出し続ける */
  testMode?: boolean;
  /** 接客中だけ。null = 待機・完了・オフライン */
  progress?: { current: number; total: number } | null;
  /** 客が自分で押す音声の札（大王 11-24）。接客中だけ。待機画面には出さない */
  voiceChip?: { muted: boolean; onToggle: () => void } | null;
  /** 札を押した後の一言。頁頭の下へ浮かせる（下を押し下げない・裁定 111） */
  voiceNotice?: string | null;
}) {
  const { t, locale, setLocale } = useI18n();
  const companyName = useCompanySettingsStore((s) => s.settings?.companyName);
  /* 精修 v2 ③（大王 11-03）: 頂栏の実高を殻へ配る。電話の鍵盤はこの下から出る —— 鍵盤が頂栏ごと覆うと、
     開閉のたびに進度と言語釦が消えては戻る（全頁の跳動・111）。通信不安定で 2 行になっても追従する */
  const headerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = headerRef.current;
    const shell = el?.closest<HTMLElement>('.counter-shell');
    if (!el || !shell) return;
    const sync = () => shell.style.setProperty('--counter-header-h', `${Math.round(el.getBoundingClientRect().height)}px`);
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => { ro.disconnect(); shell.style.removeProperty('--counter-header-h'); };
  }, []);
  /**
   * ⚠️ 幅の狭い端末では<b>短い綴り</b>にする。
   *
   * <p>375px の実機で測ると、88px の釦 3 つ（＋隙間）で 280px を使い切り、
   * 会社名が「仁…」まで潰れた（2026-09-15 実測）。カウンターの iPad は 768px 以上なので
   * 通常は起きないが、手機で確かめる場面が実際にある。</p>
   *
   * <p>🔴 <b>釦を減らさない</b>（裁定 B-7: 毎ページに三言語）。綴りを縮めるだけ。</p>
   */
  const options: Array<{ value: Locale; long: string; short: string }> = [
    { value: 'ja-JP', long: '日本語', short: '日' },
    { value: 'zh-CN', long: '中文', short: '中' },
    { value: 'en-US', long: 'English', short: 'EN' },
  ];
  return (
    /* ⚠️ 上下は 12（刻み内）。釦の 56px は裁定 5-4 の下限なので触らない。
       ⚠️ 2026-09-16: 縦置き側に残っていた py-4(16) を 12 へ揃えた（89px → 81px）。
       これで<b>両向きともヘッダは 81px</b>になり、頁の収まりの計算が 1 本になる
       （縦は 1024px あるので他の計算には影響しない）。 */
    /* 🔴 <b>横置きだけ上下を 4 へ潰す</b>（④・大王の指摘 2026-09-17:
       「横屏时顶部占太高、而横屏本来上下就不宽裕」）。
       ヘッダの高さを決めているのは言語釦の 56px（裁定 5-4 の下限・<b>触らない</b>）なので、
       縮められるのは padding だけ: 56 ＋ 12×2 ＋ 罫 1 = <b>81px</b> → 56 ＋ 4×2 ＋ 1 = <b>65px</b>。
       ⚠️ <b>言語釦は 1 つも減らさない・隠さない</b>（裁定 B-7 / 28-3: 毎ページ右上に三言語）。
       ⚠️ 縦置き（1024px 分の高さがある）は py-3 のまま —— 詰める理由が無い。
       この 16px は `counterFlow.ts` の {@code COUNTER_CHROME_PX} と対。片方だけ変えないこと。 */
    <header ref={headerRef} className="relative flex items-center justify-between border-b border-slate-200 bg-white px-3 py-1 md:px-5">
      {/* 🔴 横置きでは会社名と端末名を<b>1 行</b>に並べる（④）。積むと 55px 使い、
          言語釦の 56px とほぼ同じ高さになって「潰した」効果が名前の側から戻ってくる。
          縦置きは従来どおり 2 行（幅が 768px しか無く、並べると会社名が潰れる）。 */}
      {linkNotice ? (
        <p role="status" className="line-clamp-2 min-w-0 text-xl font-bold leading-snug text-amber-700" data-testid="counter-link-unstable">
          {linkNotice}
        </p>
      ) : (
      <div className="flex min-w-0 items-baseline gap-2 max-lg:block">
        <p className="truncate text-xl font-bold">{companyName ?? ''}</p>
        {/* ⚠️ 端末名は text-xl（20px・G6 の字阶のいちばん下）。以前の text-sm(14px) は字阶のいちばん下より
            小さく、画面でいちばん小さい文字が客にとっていちばん意味の無い情報になっていた */}
        {splitChip ?? (deviceName && <p className="truncate text-xl text-neutral-500">{deviceName}</p>)}
      </div>
      )}
      {/* 🔴 進度は<b>流れの中</b>に置く（実測 2026-09-16・768×1024）。`absolute left-1/2` で真ん中に置くと
          縦置き 768px で言語の釦（3 つで 288px）と重なった —— 会社名の隣へ流し込めば押し出されるだけで重ならない。
          G5（/evolve OCR 受付 v2）: 「2 / 4」をやめて名前つきの帯「証明書 · 確認 · 署名 · 明細」。
          済んだ段＝淡い青・いまの段＝青・この先＝灰。高さは固定（h-10）で、段が替わっても色が替わるだけ（裁定 111）。
          ⚠️ 太さを状態で変えない —— 字幅が変わって隣の段が動く。
          読み上げない（声の台本は増やさない）。 */}
      {progress && (
        <ol className="ml-6 flex h-10 shrink-0 items-center gap-1.5"
            data-testid="counter-progress" data-step={progress.current} aria-label={t('counterTablet.route.label')}>
          {counterRouteSegments(progress).map(seg => (
            <li key={seg.key} data-route-state={seg.state}
                aria-current={seg.state === 'current' ? 'step' : undefined}
                className={`flex h-10 items-center whitespace-nowrap rounded-full px-3 text-xl font-semibold leading-none ${
                  seg.state === 'current' ? 'bg-[#0071e3] text-white'
                    : seg.state === 'done' ? 'bg-blue-100 text-[#0071e3]'
                    : 'bg-slate-100 text-slate-400'}`}>
              {t(`counterTablet.route.${seg.key}`)}
            </li>
          ))}
        </ol>
      )}
      {/* ⚠️ 隙間は 12（刻み内）。3 釦で 88×3+24=288 なので 768 幅でも余る */}
      {testMode && (
        <span
          /* 11-24: D 稿は 14px へ縮めていたが、G6 の字阶（20 が下限・g6Scale.guard）に従い 20px のまま。
             音声の札の分は会社名が先に省略される（テストの回だけ・客は見ない） */
          className="ml-auto mr-3 shrink-0 rounded-full bg-orange-500 px-4 py-1 text-xl font-bold text-white"
          data-testid="counter-test-badge"
        >
          {t('counter.testBadge')}
        </span>
      )}
      {voiceChip && (
        <CounterVoiceChip muted={voiceChip.muted} onToggle={voiceChip.onToggle}
          className={testMode ? 'mr-3' : 'ml-auto mr-3'} />
      )}
      {voiceNotice && (
        <p role="status" data-testid="counter-voice-notice"
           className="pointer-events-none absolute right-3 top-full z-40 mt-2 whitespace-nowrap rounded-2xl bg-neutral-800/90 px-5 py-3 text-xl font-bold text-white shadow-lg md:right-5">
          {voiceNotice}
        </p>
      )}
      <nav className={`${testMode || voiceChip ? '' : 'ml-auto '}flex shrink-0 gap-3`} aria-label="language">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => setLocale(o.value)}
            aria-pressed={locale === o.value}
            /* 56px 下限（裁定 5-4）。客は立ったまま片手で押す */
            /* 高さは 56px を割らない（裁定 5-4）。幅だけ狭い端末で詰める。
               ⚠️ PC/iPad は text-xl（20px）—— 触る物なのに戻る釦（text-xl）より
               小さかった（2026-09-16）。幅は min-w-[88px] のままで足りる
               ⚠️ 狭い端末側も刻みと字阶へ戻した（2026-09-16）: px-2(8)→px-3(12)、
                  text-base(16px)→text-lg(18px)。触る物の文字が本文の下限を割っていた */
            /* ⚠️ 2026-09-16: 角丸は他の 16 箇所と同じ rounded-2xl（16）へ。ヘッダに常駐する
               ＝毎ページ見える物なので、ここだけ角が違うと目に付く。
               幅の下限も 52→56（触る物の下限と同じ数。端数を残すと次の調整でまた増える） */
            /* ⚠️ 2026-09-16: `md:px-4`(16) → `md:px-6`(24)。弱い文字釦の横の当たりを
               24 へ揃えた掃除（CounterFaces の「戻る」「書き直す」「係員を呼ぶ」）から
               <b>ここだけ漏れていた</b> —— しかも毎ページ右上に常駐する唯一の釦。
               ⚠️ `counter-press` も同便で追加。他の釦は全て沈むのに、
               <b>客が最初に触る可能性がいちばん高いこの釦だけ手応えが返らなかった</b>。 */
            className={`counter-press min-h-[56px] rounded-2xl border-2 font-bold
              max-md:min-w-[56px] max-md:px-3 max-md:text-xl
              md:min-w-[88px] md:px-6 md:text-xl ${
              locale === o.value
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-neutral-300 bg-white text-neutral-700'
            }`}
          >
            <span className="md:hidden">{o.short}</span>
            <span className="max-md:hidden">{o.long}</span>
          </button>
        ))}
      </nav>
    </header>
  );
}

/**
 * 待機画面。<b>顧客データを 1 文字も出さない</b>（裁定 5-1）。
 *
 * <h2>🔴 これは「接客の 1 枚目」ではない（大王の裁定 2026-09-15）</h2>
 *
 * <p>大王の原話「いらっしゃいませ这个画面没必要……在pc端发指令，直接到扫描证件画面最好」。
 * PC が押された瞬間、iPad は<b>証明書の頁</b>へ飛ぶ ——
 * 客がこの画面で何かを押して接客が始まる、という形にはしない。</p>
 *
 * <p>だから<b>挨拶はここに置かない</b>。挨拶は声からも外した（大王 2026-10-18 —— 最初の声は
 * 実際に最初に出た頁の案内、P03 は「証明書を、左の台の赤い矢印のところに置いて…」から始まる）。誰も居ない時間に
 * 机の上で光っている板が言うべきことは「まだあなたの番ではありません」だけ。</p>
 *
 * <h2>🔴 <b>音の準備の釦は客の前から外した</b>（⑩・大王の指摘 2026-09-17）</h2>
 *
 * <p>大王:「音的准备是啥意思啊？为什么要这行小字？」。iOS は人が一度触るまで音を鳴らせないので、
 * 触ってもらう仕掛け自体は<b>要る</b>（裁定 28-1: 押しておかないと接客が来ても鳴らない）。
 * だが「音の準備（係員）」は<b>係員向けの技術の話</b>で、客の画面に出す物ではない ——
 * 同じ日に「係員を呼ぶ」を客の画面から外したのと同じ理由。</p>
 *
 * <p>直し方は<b>画面ぜんぶを受け皿にする</b>こと。係員が朝に板を置く・拭く・
 * 登録コードを打つ、どの動作でも触れるので、専用の釦を出す必要が無い。
 * ⚠️ <b>釦を消すだけにしない</b>（「黙って降格する設計は画面上で嘘になる」）——
 * 準備できていない事実は {@code agentNote} に載せて係員側へ流す（`CounterTabletBody`）。</p>
 */
function IdleFace() {
  const { t } = useI18n();
  const logo = useCompanySettingsStore((s) => s.settings?.logoImage);
  const companyName = useCompanySettingsStore((s) => s.settings?.companyName);
  return (
    <>
      {/* ⚠️ 入場は接客 4 枚と同じ（2026-09-16）。ここだけ瞬間で切り替わると、
          同じ台の上に動きの作法が 2 種類あることになる */}
      {logo && <img src={logo} alt="" className="counter-face-in counter-stagger-1 mb-10 max-h-32 object-contain" />}
      {/* 精修 v2 ⑦（大王 11-03）: 灰字 1 行では「読み込みが終わっていない」に見えた —— 社名 → 大字 → 息をする点 3 つ。
          「いらっしゃいませ」は足さない（大王 11-03 卡「不加」・裁定 94） */}
      {companyName && <p className="counter-face-in counter-stagger-1 mb-5 text-center text-2xl font-bold tracking-wide text-slate-900" data-testid="counter-idle-company">{companyName}</p>}
      {/* 字阶は接客 4 枚と揃える（見出し text-5xl）。ここだけ小さいと、同じ台の上で大きさが 2 種類になる */}
      {/* ⚠️ 中央揃えはこの面が自分で名乗る（2026-09-16・`<main>` の既定は左揃え） */}
      <p className="counter-face-in counter-stagger-2 text-center text-5xl font-bold leading-tight text-slate-900">{t('counter.idle.wait')}</p>
      <span className="counter-face-in counter-stagger-3 mt-6"><CounterWaitDots testId="counter-idle-dots" /></span>
    </>
  );
}

/**
 * 誰も居ない机の上で流す説明の短片（裁定 2026-09-20）。
 *
 * <h2>🔴 必ず {@code muted}</h2>
 * <p>iOS は「人が一度触る」までは音の出る動画を<b>自動では流さない</b>。
 * {@code muted} を外すと、触られていない朝の板では<b>一度も始まらない</b> ——
 * 画面は待機の字のまま、なぜ出ないのか誰にも分からなくなる。
 * 大王の裁定も「一律に消音」（2026-09-20）。字幕は焼き込み済みなので音は要らない。</p>
 *
 * <h2>🔴 単が届いたら、止める処理は書かない</h2>
 * <p>PC が受付を送れば {@code face} が {@code 'idle'} を外れ、この要素ごと外れる。
 * 「止めてから切り替える」形にすると、止め忘れ・止める前に切り替わる、の 2 つの穴が開く。
 * 消えることで止まる形にしておけば、穴は原理的に無い。</p>
 */
function IdleVideoFace() {
  return (
    <video
      data-testid="counter-idle-video"
      className="absolute inset-0 h-full w-full bg-black object-contain"
      src="/counter-idle.mp4"
      autoPlay
      loop
      muted
      playsInline
      preload="auto"
      controls={false}
      disablePictureInPicture
    />
  );
}

/**
 * 「〇〇様ですか？」の頁（裁定 5-2）。
 *
 * <h2>🔴 個人のお客様はもうここを通らない（大王の裁定 2026-09-15）</h2>
 *
 * <p>大王の原話「扫描过后才能确认客户啊，我们在pc端输入车号后，就应该让客户拿证件扫描」——
 * 誰なのかは<b>証件を読んでから</b>判ることなので、読む前に名前を見せて頷かせる頁は
 * 情報を 1 つも生まない。個人の 1 枚目は {@code ScanFace}（証明書）になった。</p>
 *
 * <h2>⚠️ これは死にコードではない —— 便 5（法人分叉）が使う</h2>
 *
 * <p>大王:「如果认定是法人客户的话……在ipad上显示是哪个公司，或公司的谁谁谁，
 * 客户可以选择是我，或不是我，然后再输入他的个信息，<b>不需要证件扫描认证</b>」。
 * つまり法人はこの頁が 1 枚目になり、証明書の頁を通らない。
 * 後端の {@code counter_sessions.step} も {@code IDENTITY} をその席として空けてある
 * （{@code CounterSessionService.OPENING_STEP} の注釈参照）。
 * <b>「呼び出しが無いから」と消さないこと。</b></p>
 *
 * <p>出してよいのは<b>姓・車号・前回ご来店</b>だけ。住所も電話も生年月日もここには出ない
 * （人違いのまま他人の情報を見せないため。裁定 B-5）。</p>
 *
 * <p>客側の出口は<b>2 つだけ</b>（裁定 B-9）。「入力しない」「あとで」は置かない ——
 * 断るかどうかは操作員が客と話して決める。</p>
 */
function ServingFace({
  name,
  plateNo,
  onYes,
  onNotMe,
}: {
  name?: string;
  plateNo?: string;
  onYes: () => void;
  onNotMe: () => void;
}) {
  const { t } = useI18n();
  /* 🔴 この頁も版面（FaceLayout）に載せる（2026-09-16）。
     法人のお客様にとってこれは紛れもなく<b>1 枚目</b>なのに、柱幅（448px）も
     見出しの位置も釦の寸法も他の 4 枚と違い、「係員を呼ぶ」は押せない `<p>` だった。
     温存する（裁定どおり削らない）＝放置してよい、ではない ——
     便 5 で法人分岐を作る日に「1 枚目だけ版面が違う」が本番へ出る。
     文言も `counterTablet.callStaff` へ一本化した（専用の言い回しは 3 言語とも削除）。 */
  return (
    /* 精修 v1 ③（大王 11-03）: この頁が問うのは「あなたですか」の 1 つだけ。名前 24px が左上に寄り
       真ん中の 6 割が白かった —— 問いを見出しへ上げ、名前（60px）と車号（ナンバープレート風）を真ん中に。釦・文言は不変 */
    <FaceLayout
      title={t('counter.identity.question')}
      mainFill
      main={
        <div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-6 text-center">
          <p className="break-words text-6xl font-bold leading-tight text-slate-900" data-testid="counter-name">
            {name ? t('counter.identity.name', { name }) : t('counter.identity.nameUnknown')}
          </p>
          {plateNo && (
            <p className="inline-flex items-center rounded-[20px] border-4 border-slate-800 bg-white px-6 py-2 text-4xl font-bold leading-tight text-emerald-900 shadow-[inset_0_0_0_3px_#fff,inset_0_0_0_5px_rgb(6_78_59_/_0.2)]" data-testid="counter-plate">
              {t('counter.identity.plate', { plateNo })}
            </p>
          )}
        </div>
      }
      aside={
        <>
          <FacePrimary onClick={onYes} testId="counter-yes">
            {t('counter.identity.yes')}
          </FacePrimary>
          {/* 客側の出口はこの 2 つだけ（裁定 B-9）。「入力しない」「あとで」は置かない */}
          <FaceSecondary onClick={onNotMe} testId="counter-not-me">
            {t('counter.identity.notMe')}
          </FaceSecondary>
        </>
      }
    />
  );
}

function FaceMessage({ title, body, tone }: { title: string; body: string; tone: 'ok' | 'warn' }) {
  return (
    <section className="mx-auto w-full max-w-5xl rounded-[20px] border border-slate-200 bg-white p-6 shadow-sm md:p-10">
      {/* 見出しは接客 4 枚と同じ段（text-5xl）。本文は副文（text-2xl）。
          ⚠️ 入場も 4 枚と同じ（2026-09-16）—— 署名を送った直後の「ありがとうございます」が
          瞬間に切り替わるのは、ここだけ動きの作法が違うということ */}
      {/* ⚠️ 中央揃えは<b>この面が自分で名乗る</b>（2026-09-16）。`<main>` の既定は左揃えへ戻した */}
      <p className={`counter-face-in counter-stagger-1 text-center text-3xl font-bold leading-tight md:text-4xl ${tone === 'warn' ? 'text-amber-700' : 'text-blue-900'}`}>{title}</p>
      <p className="counter-face-in counter-stagger-2 mt-4 text-center text-xl text-neutral-600">{body}</p>
    </section>
  );
}

export { COUNTER_VEIL_AFTER_MS };
