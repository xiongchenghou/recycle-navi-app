import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { counterAwaitsPcCompany } from '../../utils/counterCompanySelection';
import { COUNTER_CANCEL_SOURCE, type CounterCancelSource } from '../../utils/counterCancelSource';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { isCounterCustomerGoneError } from '../../utils/counterCustomerGone';
import {
  cancelCounterSession,
  collectCounterSession,
  getCounterSession,
  getCounterSignature,
  recordCounterContactWaiver,
  recordIpadUnavailable,
  registerCounterDeclaredAddress,
  resumeCounterSession,
  suspendCounterSession,
  transcribeCounterOperatorDeclaration,
  type CounterSession,
  type CounterSignature,
} from '../../api/counter';
import { compactCounterDetails, counterStepKey, resolveCounterStripFace, counterSignatureStranded, counterStripActions, counterStripNotices } from '../../utils/counterStrip';
import Modal from '../ui/Modal';
import CounterIpadConfirmBar from './CounterIpadConfirmBar';
import { IdExitDialog } from '../counter/IdExitDialog';
import OperatorTranscribeDialog from '../counter/OperatorTranscribeDialog';
import CounterContactInfoDialog from '../counter/CounterContactInfoDialog';
import { openOcrScreenWindow } from '../counter/WatchOcrScreenButton';
import { readOperatorInputState } from '../../utils/counterOperatorTranscribe';
import type { CounterIdExitRoute } from '../../utils/counterIdExit';
import { useNoIdCueStore } from '../../stores/useNoIdCueStore';
import { noIdCueEffect } from '../../utils/counterNoIdCue';
import type { CounterCancelPhase } from '../../utils/counterCancelGuard';
import { scannerAgentApi } from '../../api/idDocuments';
import { ambiguousCandidateIds, currentDocumentChoice, documentChoiceCandidateIds, canUndoAutoRecognition, identityBanner, legacyCandidateIds, parseIdentityResolution , type UndoAutoRecognitionTarget } from '../../utils/counterIdentityResolution';
import { invalidateCounterIdThumbCache, useCounterIdThumb } from '../../hooks/useCounterIdThumb';
import { customerApi } from '../../api/customers';
import CounterCandidatePicker from './CounterCandidatePicker';
import CounterIpadBypassDialog from '../counter/CounterIpadBypassDialog';
import type { IpadBypassReason } from '../../utils/counterIpadBypass';
import type { Customer } from '../../types';
import EntryStatusDetails from './EntryStatusDetails';
import ReservedSlot from '../ui/ReservedSlot';
import { counterSwapFace, type CounterCustomerSwap } from '../../utils/counterCustomerSwap';

/** 区（zoneLayout）の主釦に載せる知らせの短い字（T3a）。文と出口は詳細の中 */
const NOTICE_SHORT = {
  NAME_PENDING: 'counterStrip.notice.short.namePending',
  NAME_SIGN_ONLY: 'counterStrip.notice.short.nameSignOnly',
  NOT_ME: 'counterStrip.notice.short.notMe',
  SKIPPED: 'counterStrip.notice.short.skipped',
  ADDRESS_WRITTEN: 'counterStrip.notice.short.addressWritten',
  CONTACT_PENDING: 'counterStrip.notice.short.contactPending',
  CONTACT_RELEASED: 'counterStrip.notice.short.contactReleased',
  NAME_NOT_ID: 'counterStrip.notice.short.nameNotId',
  NAME_EYE_CHECKED: 'counterStrip.notice.short.nameEyeChecked',
  ID_EXIT_REQUESTED: 'counterStrip.notice.short.idExitRequested',
  RESIGNING: 'counterStrip.notice.short.resigning',
  INVOICE_DENIED: 'counterStrip.notice.short.invoiceDenied',
} as const;

/** PC の受付条が読み直す間隔。V74 のスキャン帯と同じ（裁定 35-2）。 */
const POLL_MS = 1_500;

const TONE_CLASS: Record<string, string> = {
  running: 'border-blue-400 bg-blue-50 dark:bg-blue-950/30',
  paused: 'border-amber-400 bg-amber-50 dark:bg-amber-950/30',
  ready: 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30',
  ended: 'border-line bg-surface-alt',
};

/**
 * 受付 1 件の帯（V93・便 2）。<b>伝票の中に流し込まれるただの行</b>。
 *
 * <h2>🔴 塞がない・覆わない・焦点を奪わない</h2>
 *
 * <p>客が iPad を触っている間も、操作員は品目を打ち、保存し、印刷し、タブを移れる。
 * ⚠️ <b>autoFocus / scrollIntoView / alert を書かないこと</b>
 * （`IdScanBanner` と同じ規矩。伝票を打っている最中に焦点が飛ぶのは、
 * この機能が防ごうとしている事故より高い頻度で実害を出す）。</p>
 *
 * <h2>🔴 進行中は「段の名前」だけ。中身は出さない（裁定 3-3）</h2>
 *
 * <p>客が入力している内容は送信されるまで見えない。覗けると、
 * 操作員が肩越しに読んでいるのと変わらない。</p>
 *
 * <h2>🔴 宛先を名乗る</h2>
 *
 * <p>伝票画面の顧客は<b>走っている最中に変わる</b>（客が「車号が違う」と言い、
 * 操作員が名前を打ち替える）。帯はそれでも消えず、<b>押した時点の宛先を名乗ったまま</b>残る
 * —— 消すと、走っている受付が画面のどこからも到達不能になる。</p>
 */
/**
 * 区には状態の文字枠を置かない（大王 2026-10-08 最終指示・D v10）。代わりに:
 * ①右区の hover 説明（{@code onText}）②状態が<b>変わった瞬間に 1 回</b>だけ右上の toast（4 秒）。
 * 手を動かす状態（attention）は初回表示でも知らせ、ふつうの進行は初回（再読込・復元）では出さない。
 */
function ZoneStatusReporter({ text, attention, onText }: { text: string; attention: boolean; onText?: (text: string) => void }) {
  const first = useRef(true);
  useEffect(() => { onText?.(text); }, [text, onText]);
  useEffect(() => {
    const wasFirst = first.current;
    first.current = false;
    if (wasFirst && !attention) return;
    (attention ? toast.warning : toast.info)(text, { duration: 4000 });
  }, [text, attention]);
  return null;
}

/** 名前だけを省略し、「換成」「様に切替」は必ず残す */
function SwapLabel({ face }: { face: { head: string; name: string; tail: string } }) {
  return <>
    {face.head && <span className="shrink-0 whitespace-pre">{face.head}</span>}
    <span className="min-w-0 truncate">{face.name}</span>
    {face.tail && <span className="shrink-0 whitespace-pre">{face.tail}</span>}
  </>;
}

export default function CounterSessionStrip({
  sessionId,
  who,
  shownName,
  onCollected,
  onDismiss,
  onOperatorCancel,
  onPickIdExit,
  onUseStoredCopy,
  onReuseDeclaration,
  slipFinished = false,
  onIpadBypassed,
  managementOnly = false,
  onSessionRead,
  savedSlipId,
  onPickCandidate,
  onConfirmDocumentCandidate,
  onUndoAutoRecognition,
  selectedCustomerId,
  onDeclineLegacy,
  legacyDeclined = false,
  masterAddressBlank,
  onAddressRegistered,
  onResendAfterNotMe,
  swap,
  compact = false,
  actionsHost,
  zoneLayout = false,
  primaryHost,
  confirmChipHost,
  onStatusText,
  autoCollectHold = false,
}: {
  sessionId: string;
  compact?: boolean;
  /**
   * 客人確認の区（D v4・Q-20261008-09）の中へ置くとき true。状態文字框の高さは固定なので、
   * 確認帯・署名の小図・「閉じる」は帯の中ではなく「更多」（actionsHost）へ描く。手機・その他は従来どおり帯の中。
   */
  zoneLayout?: boolean;
  /** 区の主釦の置き場（「接着上次」だけがここへ来る。D v5: 往前走の釦は主釦、他は「更多」）。null/undefined は置かない */
  primaryHost?: HTMLElement | null;
  /** 販売の「お客様確認・署名済」の小札を出す客名の行（大王 2026-10-14・RULINGS 92 ③）。null/undefined は出さない */
  confirmChipHost?: HTMLElement | null;
  /** 区の hover 説明（状態の説明文）を親へ渡す。区には文字枠を置かないので、ここが唯一の言葉の置き場 */
  onStatusText?: (text: string) => void;
  /** 自動収下が「人に見せる」異常で止まっているか（`counterAutoCollect`＝HOLD）。区で「収下」を主釦にしてよいのはこのときだけ */
  autoCollectHold?: boolean;
  /** 渡すと、受付の操作釦（拿不出证件・中断・iPad 使えない・取消）をこの箱へ描く。undefined は帯の中に描く */
  actionsHost?: HTMLElement | null;
  /** 切替前の遅延 POST。取消・中断以外の業務へ使わない。 */
  managementOnly?: boolean;
  /** 押した時点の宛先。走っている最中に伝票の顧客が変わっても、ここは変えない */
  who: string;
  /** ② 平板へ渡した名前（伝票のお客様名）。🔴 who は車号のことがある（受付の復元）ので「表示していた名前」には使わない */
  shownName?: string;
  /** 受け取った（主档へ書く資格ができた）。中身は `submittedJson` */
  onCollected: (session: CounterSession) => void;
  onDismiss: () => void;
  /** 操作員が受付の取消を押した・通った・送れなかった（待っている保存を止める・utils/counterCancelGuard.ts） */
  onOperatorCancel?: (sessionId: string, phase: CounterCancelPhase) => void;
  /**
   * 読み直すたびに<b>いまの受付そのもの</b>を親へ渡す（大王 2026-09-19）。
   *
   * <p>🔴 親（伝票画面）は受付の {@code id} と宛先しか持っていない ——
   * 状態を持っているのはこの帯だけ。そのため親の「渡す」釦は
   * <b>受付が在るかどうか</b>でしか灰色を決められず、<b>作廃した受付でも永久に灰色</b>
   * のままだった（本番で詰まった）。状態はここから渡す。</p>
   *
   * <p>⚠️ 判断はここでしない —— 「まだ占めているか」は
   * {@code counterSessionHoldsDevice} が 1 か所で持つ。</p>
   */
  onSessionRead?: (session: CounterSession) => void;
  /**
   * この伝票タブが保存済みなら its id。<b>署名が伝票へ届かない状態</b>を言うために要る
   * （判断は `counterSignatureStranded`）—— 帯は自分では伝票の存在を知らない。
   */
  savedSlipId?: number | null;
  /**
   * 「身分証が出せない」で選んだ道を iPad へ伝える（裁定 2026-09-18）。
   *
   * <p>🔴 <b>この釦が PC にしか無いことが裁定の本体</b> —— 客が自分で
   * 「今日は出さない」を選べた iPad 側の釦は、同じ便で撤去してある。</p>
   *
   * <p>⚠️ 渡されない画面では釦を出さない（明細を送るのと同じ作法）。</p>
   */
  onPickIdExit?: (route: CounterIdExitRoute) => Promise<void> | void;
  /** 「証明書がない」の札で「前回の写しを使う」が選ばれた。親が旧写しの帯を出し直す（大王 2026-10-17 草稿 v2） */
  onUseStoredCopy?: () => void;
  onReuseDeclaration?: (sourceSessionId: string) => Promise<void>;
  /**
   * この伝票が済んだ（印刷済・記入済・作廃・{@code counterSlipFinished}）。済んだら「閉じる」と
   * 「身分証が出せない」を引っ込める（BOARD #40）。判断は開単頁が純関数で出して渡す。
   */
  slipFinished?: boolean;
  /**
   * 「iPad が使えないので署名なしで進める」を記録した（受付は畳まれる）。保存前の伝票だった（`slipRecorded=false`）ときは、
   * 開単頁が保存の後に伝票番号つきの監査行を足す。
   */
  onIpadBypassed?: (info: { reason: IpadBypassReason; note: string; slipRecorded: boolean }) => void;
  /**
   * 証件で複数の顧客に当たった（AMBIGUOUS）とき、並べた候補から操作員が選んだ（大王 2026-09-29）。
   * 開単頁の通常の顧客選択へ渡す。渡されない画面では候補を並べない。
   */
  onPickCandidate?: (customer: Customer) => Promise<void> | void;
  /** 本次証件を見比べた操作員の確認。普通の顧客選択へ回退しない。 */
  onConfirmDocumentCandidate?: (customer: Customer, session: CounterSession) => Promise<void>;
  /** 「別の人」（車号＋姓の自動認定の取消）。親が API・伝票タブの顧客解除・受付の読み直しまで行う */
  onUndoAutoRecognition?: (session: CounterSession, target: UndoAutoRecognitionTarget) => Promise<void>;
  /** いま伝票で選ばれている顧客（並べた候補のどれが選択中かを示すため） */
  selectedCustomerId?: number | null;
  /**
   * 同じ車号の以前のお客様を並べたとき、「別の方（新規登録）」を押した（大王 2026-09-29）。
   * 押すと保存は従来どおり新しい顧客を作る。
   */
  onDeclineLegacy?: () => void;
  /** 「別の方」を押した後か（並べるのを止める） */
  legacyDeclined?: boolean;
  /** 伝票の客の主档に住所が無い（v3.2 T3a ⑥: 客が書いた住所を「顧客マスタに登録する」を出すか） */
  masterAddressBlank?: boolean;
  /** ⑥ で主档へ登録できた住所（伝票の表示を合わせる） */
  onAddressRegistered?: (address: string) => void;
  /** ② 「私ではありません」の後の送り直し。PICK＝別のお客様を選んでから／NONE＝お客様を選ばずにすぐ */
  onResendAfterNotMe?: (mode: 'PICK' | 'NONE') => void;
  /**
   * 署名の前に PC のお客様・区分・司機が変わった（大王 2026-12-21「換客人不用取消重来」）。
   * 出ている間は主釦の位置が「○○ 様に切り替える」の 1 つになり、押すと取り消さずに iPad が切り替わる。
   * 勧めるかの判断は開単頁（`utils/counterCustomerSwap`）。勧めるだけで、他の操作は止めない。
   */
  swap?: (CounterCustomerSwap & { busy: boolean; onSwap: () => void }) | null;
}) {
  const { t } = useI18n();
  /* 身分証が出せない便の道（裁定 2026-09-18）。読み取り機の生死は<b>窓を開けた時だけ</b>
     聞く —— 受付条は 1.5 秒ごとに回っているので、常時聞くと無駄に叩き続ける。 */
  const [idExitOpen, setIdExitOpen] = useState(false);
  /** 署名の小図を大きく見る（証件の小図と同じ出し方・BOARD #40） */
  const [signatureOpen, setSignatureOpen] = useState(false);
  /** ④ 客户资料弹窗（大王 10-08 ⑦） */
  const [contactInfoOpen, setContactInfoOpen] = useState(false);
  const [scannerOnline, setScannerOnline] = useState(false);
  const [session, setSession] = useState<CounterSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [documentReview, setDocumentReview] = useState<{ customer: Customer; session: CounterSession; sha: string } | null>(null);
  const [documentReviewError, setDocumentReviewError] = useState<string | null>(null);
  const [documentImageFailed, setDocumentImageFailed] = useState(false);
  const [documentImageRevision, setDocumentImageRevision] = useState(0);
  const documentReviewFlight = useRef(false);
  const imageFailed = useCallback(() => setDocumentImageFailed(true), []);
  const documentImage = useCounterIdThumb(documentReview?.session.intakeId, documentImageRevision, imageFailed);
  const identityResolution = parseIdentityResolution(session?.mode === 'SALE' ? null : session?.identityResolution);
  const pendingDocument = currentDocumentChoice(identityResolution, session?.intakeId);
  const documentSourceKey = `${sessionId}:${session?.intakeId ?? ''}:${pendingDocument?.intakeSha256 ?? ''}`;
  const currentDocumentSource = useRef(documentSourceKey);
  useEffect(() => {
    currentDocumentSource.current = documentSourceKey;
    setDocumentReview(null); setDocumentReviewError(null); setDocumentImageFailed(false);
  }, [documentSourceKey]);
  /** 取消は不可逆（内容を捨てる）。confirm で焦点を奪わず、2 段で聞く */
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  /** 主釦の位置の「取消」の確認（浮層・D 草稿 v6）。外を押すと閉じる */
  const [trioConfirm, setTrioConfirm] = useState(false);
  const trioCancelRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!trioConfirm) return;
    const away = (e: MouseEvent) => {
      if (trioCancelRef.current && !trioCancelRef.current.contains(e.target as Node)) setTrioConfirm(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [trioConfirm]);
  const [ipadBypassOpen, setIpadBypassOpen] = useState(false);
  /** 「我们代为输入」の入力窓。道を選んだ直後に開き、その後は釦から開き直せる */
  const [operatorInputOpen, setOperatorInputOpen] = useState(false);
  /** 客が書いた署名。受け取ったあとに一度だけ引く */
  const [signatureRecord, setSignatureRecord] = useState<{ sessionId: string; signedAt: string; revision: string; data: CounterSignature } | null>(null);
  const signatureRequest = useRef({ epoch: 0, revision: '', pending: false, lastReadAt: 0 });
  const signature = session?.id === sessionId && session.mode !== 'SALE'
    && signatureRecord?.sessionId === sessionId && signatureRecord.signedAt === session.signedAt
    ? signatureRecord.data : null;
  useEffect(() => {
    signatureRequest.current.epoch += 1;
    signatureRequest.current.pending = false;
    setSignatureRecord(null);
    setSignatureOpen(false);
  }, [sessionId]);
  const alive = useRef(true);
  const currentSessionId = useRef(sessionId);
  currentSessionId.current = sessionId;
  const readSequence = useRef({ next: 0, applied: 0 });

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const read = useCallback(async () => {
    const sequence = ++readSequence.current.next;
    try {
      const s = await getCounterSession(sessionId);
      // 後発の確認済み応答を、遅れて戻った未確認応答で巻き戻さない。
      // まだ適用していない先発応答は受け取る（遅い回線で全応答を捨て続けない）。
      if (alive.current && sequence > readSequence.current.applied) {
        readSequence.current.applied = sequence;
        setSession(s);
        onSessionRead?.(s);
      }
    } catch {
      // 読めなかっただけ。帯は消さない（消すと到達不能になる）
    }
  }, [sessionId, onSessionRead]);

  useEffect(() => {
    const reads = readSequence.current;
    void read();
    const id = setInterval(() => { void read(); }, POLL_MS);
    return () => {
      clearInterval(id);
      // 受付や読取先が替わった後は旧要求から親へ通知しない。
      reads.applied = ++reads.next;
    };
  }, [read]);

  /**
   * 署名を引く。<b>署名し終わってから</b>一度だけ。
   *
   * <p>⚠️ 404 は異常ではない —— 「客がまだ書いていない」。ここで警告を出すと、
   * 本人確認だけの便（署名まで行かない）で毎回赤くなる。</p>
   */
  useEffect(() => {
    if (session?.id !== sessionId || !session.signedAt || session.mode === 'SALE') return;
    const signedAt = session.signedAt;
    const revision = `${sessionId}:${signedAt}:${session.step}:${session.expiresAt ?? ''}:${session.collectedAt ?? ''}`;
    const request = signatureRequest.current;
    // 伝票に結び付く前の同じ受付では、短時間の書き直しをpollが見逃す場合もある。
    // 変更できる署名だけ5秒ごとに再読込。確定済みの画像は繰り返し取りに行かない。
    const mutableRefresh = session.status === 'IN_PROGRESS' && !session.collectedAt && !session.slipId
      && Date.now() - request.lastReadAt >= 5000;
    if ((signatureRecord?.revision === revision && !mutableRefresh) || (request.pending && request.revision === revision)) return;
    const epoch = ++request.epoch;
    request.revision = revision;
    request.pending = true;
    void getCounterSignature(sessionId).then(data => {
      if (alive.current && request.epoch === epoch && data.meta.sessionId === sessionId) {
        request.lastReadAt = Date.now();
        setSignatureRecord({ sessionId, signedAt, revision, data });
      }
    }).catch(() => {
      // 次の通常の受付pollで再試行する。旧受付の画像は表示しない。
    }).finally(() => {
      if (request.epoch === epoch) request.pending = false;
    });
  }, [session, sessionId, signatureRecord]);

  const face = resolveCounterStripFace(session);
  /* 大王 2026-09-26 10:5x 承認（草稿 A「只看正面就行」）: 受け取る前に、目の前の客と証件の表を見比べる。
     出すか出さないかは純関数（受け取れる間だけ）、画像は 1 受付 1 回だけ取る（閲覧監査つき・#304 と同じ串図の守り） */
  // 証件の小図は開単頁の顧客名の格へ移した（大王 2026-09-27 草稿 push-details ④・CustomerIdThumb）

  /* 「明細を送る」は開単頁の「品目明細」の行へ移した（大王 2026-09-27・PushDetailsButton）。
     この帯は受付を読み続けて onSessionRead で渡す —— 釦はその受付を見て「送信済み」などを決める */

  /* 「証明書がない」の札で選ばれた道を、この受付のぶんだけ 1 回受け取る（大王 2026-10-17 草稿 v2）。
     送り方は「拿不出证件」の窓と同じ 1 本（onPickIdExit）。何をするかは noIdCueEffect が決める。
     帯が出ていない間（face が無い）は受け取らない —— 受け取って送れずに捨てると、押した道が黙って消える */
  const noIdPending = useNoIdCueStore((s) => s.pending);
  const noIdRun = useRef<{
    run?: (fn: () => Promise<unknown>, okKey?: Parameters<typeof t>[0]) => Promise<void>;
    onPickIdExit?: (route: CounterIdExitRoute) => Promise<void> | void;
    onUseStoredCopy?: () => void;
  }>({});
  const faceShown = face != null;
  useEffect(() => {
    if (!faceShown || !noIdPending || noIdPending.sessionId !== sessionId || managementOnly) return;
    const { run: go, onPickIdExit: pick, onUseStoredCopy: reuseCopy } = noIdRun.current;
    if (!go) return;
    const action = useNoIdCueStore.getState().take(sessionId);
    if (!action) return;
    const effect = noIdCueEffect(action);
    if (effect.storedCopy) { reuseCopy?.(); return; }
    const route = effect.route;
    if (!route || !pick) return;
    void go(async () => {
      await pick(route);
      if (effect.openOperatorInput) setOperatorInputOpen(true);
    }, 'counterIdExit.sent');
  }, [noIdPending, sessionId, managementOnly, faceShown]);

  if (!face) return null;

  const stepKey = face.tone === 'running' ? counterStepKey(session?.step) : null;
  const stranded = !managementOnly && counterSignatureStranded(session, savedSlipId);
  const saleDisplay = session?.mode === 'SALE';
  const canCollect = !managementOnly && !saleDisplay && face.canCollect;
  // 済んだ伝票で引っ込める操作（判断は純関数 1 か所・BOARD #40）
  const actions = counterStripActions({
    canDismiss: face?.canDismiss ?? false, idExitAvailable: !managementOnly && !saleDisplay && Boolean(onPickIdExit), slipFinished,
    status: session?.status, cancelReason: session?.cancelReason, collected: Boolean(session?.collectedAt),
  });

  const place = (node: ReactNode) => (actionsHost === undefined ? node : actionsHost ? createPortal(node, actionsHost) : null);
  // 区の中では固定の高さを守るため、帯に居座る物も「更多」へ回す（区の外では今までどおり帯の中）
  const placeExtra = (node: ReactNode) => (zoneLayout ? place(node) : node);

  const run = async (fn: () => Promise<unknown>, okKey?: Parameters<typeof t>[0]) => {
    setBusy(true);
    try {
      await fn();
      if (okKey) toast.success(t(okKey));
      await read();
    } catch (e) {
      // 受付のお客様が消えた知らせ（出口の釦つき）は送り手が出し済み。重ねると釦の無い一文に押しのけられる
      if (!isCounterCustomerGoneError(e)) toast.error(getApiErrorMessage(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  noIdRun.current = { run, onPickIdExit, onUseStoredCopy };

  /** 受付の取消（「更多」の確認と主釦の位置の確認の両方がここを呼ぶ。中身を 2 か所に書かない） */
  const cancelSession = (source: CounterCancelSource) => void run(async () => {
    const target = sessionId;
    onOperatorCancel?.(target, 'start');
    try { await cancelCounterSession(target, source); }
    catch (e) { onOperatorCancel?.(target, 'failed'); throw e; }
    onOperatorCancel?.(target, 'done');
    // 取消の応答を待つ間に画面を離れた・別の受付へ替わったなら、いまの受付を畳まない（A 審 P3）
    if (!alive.current || currentSessionId.current !== target) return;
    // 操作員が自分で取り消した受付は、成功したらそのまま畳む（「已取消…関閉」を残さない・大王 Q-20261006-08）。
    // 失敗したら畳まない（run が例外を拾って受付条を残す）。客の「私ではありません」の取消は別経路でここを通らない
    onDismiss();
  });

  /* v3.2 T3a: 帯の知らせ（判断は純関数 counterStripNotices） */
  const notices = counterStripNotices(session, { masterAddressBlank: Boolean(masterAddressBlank), shownName: shownName ?? '' });
  /** 帯に出す知らせ（管理専用・伝票の終わった受付には出さない）。区（zoneLayout）では主釦の字にも使う */
  const shownNotices = !managementOnly && !slipFinished ? notices : [];
  /* 便1: 証件からの引き当て結果。判断は純関数 1 か所に置く（画面で JSON.parse しない） */
  const identity = identityBanner(identityResolution, session?.intakeId, t, counterAwaitsPcCompany(session));
  const undoTarget = onUndoAutoRecognition && !managementOnly && !slipFinished ? canUndoAutoRecognition(session, identityResolution) : null;
  const undoAutoRecognition = async () => {
    if (!undoTarget || !session || !onUndoAutoRecognition || busy) return;
    setBusy(true);
    try {
      await onUndoAutoRecognition(session, undoTarget);
      toast.success(t('counterStrip.undoAuto.done'));
      await read();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('counterStrip.undoAuto.failed')));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const operatorInput = readOperatorInputState(session);
  const documentCandidates = onConfirmDocumentCandidate && !managementOnly && !slipFinished
    && session?.status === 'IN_PROGRESS' && session.step === 'PROFILE' && !session.signedAt && !session.collectedAt && !session.slipId
    && session.receptionMode !== 'CORPORATE_QUICK' ? documentChoiceCandidateIds(identityResolution, session.intakeId) : [];
  const reviewCurrent = documentReview && session?.id === documentReview.session.id
    && session.intakeId === documentReview.session.intakeId && pendingDocument?.intakeSha256 === documentReview.sha
    && documentCandidates.includes(documentReview.customer.id);
  const confirmDocumentReview = async () => {
    if (!reviewCurrent || !documentReview || !onConfirmDocumentCandidate || !documentImage || documentImageFailed || documentReviewFlight.current) return;
    const sourceKey = documentSourceKey;
    documentReviewFlight.current = true; setBusy(true); setDocumentReviewError(null);
    try {
      await onConfirmDocumentCandidate(documentReview.customer, documentReview.session);
      if (!alive.current || currentDocumentSource.current !== sourceKey) return;
      setDocumentReview(null); toast.success(t('counterStrip.documentChoice.sent')); await read();
    } catch (error) {
      if (alive.current && currentDocumentSource.current === sourceKey) setDocumentReviewError(getApiErrorMessage(error));
    } finally {
      documentReviewFlight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  /* 「候補が N 人」の N 人を並べる（大王 2026-09-29）。人数だけ言って誰かを出さないと、選べと言われても選べない */
  const candidateIds = onPickCandidate && !managementOnly && !slipFinished ? ambiguousCandidateIds(identityResolution) : [];
  /* 誰にも当たらなかったが、同じ車号に姓だけの以前のお客様が居る（大王 2026-09-29「PC 上点一下确认」） */
  const legacyIds = onPickCandidate && !managementOnly && !slipFinished && !legacyDeclined
    ? legacyCandidateIds(identityResolution) : [];

  /* 🔴 区（zoneLayout）には<b>文字の枠を置かない</b>（大王 2026-10-08 最終指示）。状態は主釦そのものが担う:
     候補の確認／署名が伝票へ届いていない／iPad が応答していない／管理専用 → 主釦が「詳細を開く」釦に変わり、
     手で受け取る場面 → 主釦が「受け取る」に変わる。それ以外の進行中の知らせは出さない（帯ごと隠す）。 */
  const needReview = candidateIds.length > 0 || documentCandidates.length > 0 || legacyIds.length > 0;
  const zonePrimary: 'details' | 'collect' | 'pending' | null = !zoneLayout ? null
    : needReview ? 'details'
    : canCollect ? (autoCollectHold ? 'collect' : 'pending')
    : (Boolean(stranded) || managementOnly || face.deviceOffline) ? 'details'
    /* v3.2 T3a: 帯の知らせ（②④⑤⑥）も区では主釦が担う —— 押せば詳細（知らせの文と出口の釦）が開く。区の高さは変えない */
    : shownNotices.length > 0 ? 'details'
    : null;
  /* 🔴 証件の読み取り後に「この客か」を確かめる候補が 1 人だけ（NEEDS_CHOICE・大王の本番画面で枠に切れて押せなかった形）:
     主釦を押すと詳細の一覧を挟まず<b>そのまま核対の窓</b>が開く（1 クリック）。複数なら詳細（一覧）を開く */
  const directReviewId = zoneLayout && documentCandidates.length === 1 && candidateIds.length === 0 && legacyIds.length === 0
    && pendingDocument && session && !shownNotices.some(n => n.kind === 'CONTACT_PENDING' || n.kind === 'NAME_NOT_ID') ? documentCandidates[0] : null;
  /* label＝主釦の字（短い動作）、title／summary＝hover とダイアログ・toast の説明 */
  const zoneSay: { label: string; title: string; summary?: string } | null = !zoneLayout ? null
    : needReview ? { label: t('counterStrip.reviewShort'), title: t('counterStrip.needReview'), summary: identity?.text }
    : stranded ? { label: t('counterStrip.reconnectSignature'), title: t('counterStrip.signatureStranded'), summary: t('counterStrip.signatureStrandedHint') }
    : managementOnly ? { label: t('counterStrip.viewVisit'), title: t('counterHandoff.managementOnly') }
    : face.deviceOffline ? { label: t('counterStrip.checkOcr'), title: t('counterStrip.deviceOffline'), summary: t('counterStrip.deviceOfflineHint') }
    : shownNotices.length > 0 ? { label: t(NOTICE_SHORT[shownNotices[0]!.kind]),
      /* 署名し直しだけは短い字では何が起きたか判らない（作廃した・いま書き直している）—— hover と toast は全文で言う */
      title: shownNotices.map(n => t(n.kind === 'RESIGNING' ? 'counterStrip.notice.resigning' : NOTICE_SHORT[n.kind])).join(' / ') }
    : null;
  /* 区の hover 説明（文字の枠が無いので、言葉はここだけ）。状態が変わった瞬間の toast も同じ文 */
  /* 🔴 受付中の主釦の位置（D 草稿 v6・大王 2026-10-23「按第 6 版改」）: 主釦の枠を<b>同じ大きさのまま</b>
     「看 iPad 画面」「暂停」「取消」の 3 つの大きい釦に置き換える（10-25 大王: 3 つとも SVG の絵＋1 行・2 段目の小字なし）。枠に釦を<b>足して</b>主釦を潰さない（最高指示 111）。
     主釦が別の役（詳細・受け取り・接着上次）のときはそちらが優先で、暂停・取消は「更多」に残る（更多の中身は減らさない） */
  const zoneFree = zoneLayout && primaryHost != null && zonePrimary == null && directReviewId == null
    && !face.canResume && face.canCancel && !managementOnly;
  /* 切り替えを勧めている間は、3 つの釦と同じ枠・同じ大きさの 1 つに置き換える（暂停・取消・看屏は「更多」に残っている） */
  const swapFace = swap && session?.id === sessionId ? counterSwapFace(swap, t) : null;
  const showTrio = zoneFree && !swapFace;
  const statusFolded = zoneLayout || compactCounterDetails({ compact, managementOnly, stranded, candidateCount: candidateIds.length + documentCandidates.length,
    legacyCount: legacyIds.length, identityTone: identity?.tone, noticeCount: shownNotices.length });
  /** 手機（区の外）の切り替え。状態の釦と<b>同じ枠</b>に入れ替える（行を足すと下の釦が動く・裁定 111） */
  const stripSwap = swapFace && swap && !zoneLayout && face.canCancel ? { face: swapFace, disabled: busy || swap.busy, onSwap: swap.onSwap } : null;
  const zoneStatusText = zoneFree && swapFace ? swapFace.status : zoneSay ? (zoneSay.summary ? `${zoneSay.title}：${zoneSay.summary}` : zoneSay.title)
    : `${t(face.titleKey)}${stepKey ? ` — ${t(stepKey)}` : ''}`;

  return (
    <div
      className={`${compact ? 'entry-session-compact' : ''} ${zoneLayout ? 'hidden' : ''} rounded-lg border px-3 py-2 text-sm empty:hidden flex flex-wrap items-center gap-x-3 gap-y-2 ${TONE_CLASS[face.tone] ?? TONE_CLASS.ended}`}
      data-testid="counter-strip"
      data-tone={face.tone}
    >
      {/* 🔴 手機では見出しを<b>一行まるごと</b>にする（`max-md:basis-full`）。
          375px でこれを釦と同じ行に置くと、`flex-1` の残り幅が 40px ほどしか無く、
          「客人正在 iPad 上確認」が<b>1 文字ずつの縦書き</b>に潰れる（実測）。
          PC は従来どおり釦と同じ行（幅が余っている）。
          🔴 <b>PC でも `flex-1`（基準幅 0）＋ `min-w-0` にしない</b>（大王の実物スクショ 2026-09-25）。
          基準幅 0 の箱は折り返しの判定で<b>幅 0 扱い</b>になり次の行へ送られず、釦（取消の確認を
          開くと 6 個＋署名）が取った残りへ押し込まれて 1 文字 1 行になる —— 帯の幅 900〜1160px
          （1280px 幅の PC）で実測 1px・高さ 864px。基準幅と最小幅を持たせれば、置けないときは
          箱ごと次の行へ回る。守衛は `CounterSessionStrip.layout.guard.test.ts`。 */}
      {/* 区（zoneLayout）の中では、状態の文字は<b>帯の中（状態文字框）</b>に出す。操作釦だけが「更多」へ行く */}
      {(zoneLayout ? (node: ReactNode) => (zonePrimary === 'details' && directReviewId == null && primaryHost ? createPortal(node, primaryHost) : null) : place)(<EntryStatusDetails key={sessionId} buttonClassName={zoneLayout ? 'entry-zone-c__primary-btn entry-zone-c__primary-btn--attention' : undefined} hideSummary={zoneLayout} buttonLabel={zoneSay?.label} compact={statusFolded}
        takeover={stripSwap && { label: <SwapLabel face={stripSwap.face} />, title: stripSwap.face.title, testId: 'counter-strip-swap', disabled: stripSwap.disabled, onClick: stripSwap.onSwap }}
        title={zoneSay ? zoneSay.title : t(face.titleKey)}
        /* 区の中は、手を動かす状態だけ具体的に言う（zoneSay）。それ以外は従来の段の名前 */
        summary={zoneSay ? zoneSay.summary : stepKey ? t(stepKey) : undefined}
        tone={zoneSay ? (face.deviceOffline || stranded || managementOnly ? 'paused' : 'running') : face.tone} testId="counter-strip-details-open">
      <div className="min-w-[min(16rem,100%)] flex-[1_1_20rem] max-md:basis-full">
        <p className="font-bold" data-testid="counter-strip-title">
          {t(saleDisplay && (face.tone === 'running' || face.tone === 'ready') ? 'counterStrip.saleDisplaying' : face.titleKey)}
          {!saleDisplay && stepKey && <span className="ml-2 font-normal">— {t(stepKey)}</span>}
        </p>
        {/* 🔴 客は署名したのに、その署名がこの伝票に載らない（生産で 10 件中 4 件）。
            機械は 3 つの事実を全部持っているのに黙っていた。出口（「受け取る」）は右に在る。 */}
        {managementOnly && <span role="alert" className="text-amber-700 dark:text-amber-300">{t('counterHandoff.managementOnly')}</span>}
        {!zoneLayout && face.deviceOffline && <p role="alert" className="mt-1 text-sm text-amber-700 dark:text-amber-300" data-testid="counter-strip-device-offline">{t('counterStrip.deviceOffline')} — {t('counterStrip.deviceOfflineHint')}</p>}
        {!zoneLayout && !face.deviceOffline && face.deviceSoundOff && <p role="alert" className="mt-1 text-sm text-amber-700 dark:text-amber-300" data-testid="counter-strip-sound-off">{t('counterStrip.soundOff')} — {t('counterStrip.soundOffHint')}</p>}
        {stranded && (
          <p className="mt-1 font-bold text-amber-700 dark:text-amber-400"
             data-testid="counter-strip-signature-stranded">
            {t('counterStrip.signatureStranded')}
            <span className="ml-1 block font-normal text-sm">
              {t('counterStrip.signatureStrandedHint')}
            </span>
          </p>
        )}
        {/* 🔴 <b>便1: 証件から誰を引き当てたか、そして「なぜ」</b>（2026-09-20）。
            当たれば顧客名が勝手に変わる —— 理由を書かないと、操作員は
            <b>誰が決めたのか判らないまま</b>先へ進むことになる（裁定）。
            当たらなかった・複数当たったときこそ出す。黙ると「なぜ名前が出ないのか」を
            画面が言えず、操作員は結局口で訊く ―― それではこの機能を作った意味が無い。 */}
        {identity && (
          <p
            className={`mt-1 text-sm ${
              identity.tone === 'ok' ? 'font-bold text-emerald-700 dark:text-emerald-400'
                : identity.tone === 'ask' ? 'font-bold text-amber-700 dark:text-amber-400'
                : 'text-content-secondary'}`}
            data-testid="counter-strip-identity"
          >
            {pendingDocument && <span>{t('counterStrip.documentChoice.blocked')} </span>}{identity.text}
            {undoTarget && <button type="button" data-testid="counter-strip-undo-auto" disabled={busy} onClick={() => void undoAutoRecognition()}
              className="ml-2 rounded border border-line px-2 py-0.5 text-sm font-bold max-md:min-h-touch">{t('counterStrip.undoAuto.button')}</button>}
          </p>
        )}
        {candidateIds.length > 0 && onPickCandidate && (
          <CounterCandidatePicker
            candidateIds={candidateIds}
            selectedCustomerId={selectedCustomerId}
            onPick={onPickCandidate}
            disabled={busy}
          />
        )}
        {documentCandidates.length > 0 && session && pendingDocument && (
          <CounterCandidatePicker mode="document" candidateIds={documentCandidates} selectedCustomerId={selectedCustomerId}
            disabled={busy} onPick={customer => {
              invalidateCounterIdThumbCache(pendingDocument.intakeId);
              setDocumentImageRevision(n => n + 1);
              setDocumentReviewError(null); setDocumentImageFailed(false);
              setDocumentReview({ customer, session, sha: pendingDocument.intakeSha256 });
            }} />
        )}
        {pendingDocument && identityResolution?.operatorChoiceCandidateIds?.length === 0 && (
          <p role="alert" data-testid="counter-strip-document-no-eligible" className="mt-1 text-sm text-amber-700 dark:text-amber-300">
            {t('counterStrip.documentChoice.noEligible')}
          </p>
        )}
        {/* OCR 平板 v3.2 T3a（草稿 第六節 ⑤⑥）: 一行の知らせ。光標を奪わない・跳ばない・印刷を止めない。押せば既存の道へ */}
        {!managementOnly && !slipFinished && notices.map(notice => notice.kind === 'NOT_ME' ? (
          /* ② 客は平板で受付を終えた。読み取り結果は PC に残り、別の客の名前へは結び付かない（裁定 28-2） */
          <div key="not-me" className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid="counter-strip-notice-not-me">
            <span className="font-bold text-amber-700 dark:text-amber-300">
              {notice.name ? t('counterStrip.notice.notMeNamed', { name: notice.name }) : t('counterStrip.notice.notMe')}
            </span>
            {onResendAfterNotMe && <>
              <button type="button" disabled={busy} data-testid="counter-strip-notice-not-me-pick"
                className="rounded border border-blue-500 bg-blue-600 px-2 py-0.5 text-sm font-bold text-white max-md:min-h-touch"
                onClick={() => onResendAfterNotMe('PICK')}>{t('counterStrip.notice.resendPick')}</button>
              <button type="button" disabled={busy} data-testid="counter-strip-notice-not-me-none"
                className="rounded border border-line px-2 py-0.5 text-sm font-bold max-md:min-h-touch"
                onClick={() => onResendAfterNotMe('NONE')}>{t('counterStrip.notice.resendNone')}</button>
            </>}
          </div>
        ) : notice.kind === 'NAME_NOT_ID' ? (
          /* 🔴 本人確認が要る便（大王 10-11）: 客の全名が証件の読みと合わず平板が止まっている（OCR の読み違い）。
             操作員が証明書の実物を見て同じなら押す（PC に出ている申告の氏名を確かめた印・誰がいつをサーバーが控える） */
          <div key="name-not-id" className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid="counter-strip-notice-name-not-id">
            <span className="font-bold text-red-700 dark:text-red-300">{t('counterStrip.notice.nameNotId', { name: notice.name })}</span>
            <button type="button" disabled={busy || !session} data-testid="counter-strip-confirm-name"
              className="rounded border border-red-600 px-2 py-0.5 text-sm font-bold text-red-700 max-md:min-h-touch dark:text-red-300"
              onClick={() => session && void run(() => recordCounterContactWaiver(session.id, 'NAME', notice.name),
                'counterStrip.notice.nameEyeCheckedDone')}>
              {t('counterStrip.notice.confirmNameByEye')}
            </button>
          </div>
        ) : notice.kind === 'NAME_SIGN_ONLY' ? (
          <p key="name-sign-only" className="mt-1 text-sm text-ink-muted" data-testid="counter-strip-notice-name-sign-only">
            {t('counterStrip.notice.nameSignOnly')}
          </p>
        ) : notice.kind === 'NAME_EYE_CHECKED' ? (
          <p key="name-eye-checked" className="mt-1 text-sm text-ink-muted" data-testid="counter-strip-notice-name-eye-checked">
            {t('counterStrip.notice.nameEyeChecked', { by: notice.by || '—' })}
          </p>
        ) : notice.kind === 'CONTACT_PENDING' ? (
          /* 🔴 本人確認が要る便（大王 10-11）: 客は平板で電話・住所をとばせない。本当に無い客だけ、ここで放行（誰がいつを控える） */
          <div key="contact-pending" className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid="counter-strip-notice-contact-pending">
            <span className="font-bold text-red-700 dark:text-red-300">
              {t(notice.fields.length === 2 ? 'counterStrip.notice.contactPendingBoth'
                : notice.fields[0] === 'phone' ? 'counterStrip.notice.contactPendingPhone' : 'counterStrip.notice.contactPendingAddress')}
            </span>
            {notice.fields.map(field => (
              <button key={field} type="button" disabled={busy || !session} data-testid={`counter-strip-release-${field}`}
                className="rounded border border-red-600 px-2 py-0.5 text-sm font-bold text-red-700 max-md:min-h-touch dark:text-red-300"
                onClick={() => session && void run(() => recordCounterContactWaiver(session.id, field === 'phone' ? 'PHONE' : 'ADDRESS'),
                  'counterStrip.notice.released')}>
                {t(field === 'phone' ? 'counterStrip.notice.releasePhone' : 'counterStrip.notice.releaseAddress')}
              </button>
            ))}
          </div>
        ) : notice.kind === 'CONTACT_RELEASED' ? (
          <p key="contact-released" className="mt-1 text-sm text-ink-muted" data-testid="counter-strip-notice-contact-released">
            {t('counterStrip.notice.contactReleased', {
              fields: notice.fields.map(f => t(f === 'phone' ? 'counterStrip.notice.fieldPhone' : 'counterStrip.notice.fieldAddress')).join('・'),
              by: notice.by || '—' })}
          </p>
        ) : notice.kind === 'SKIPPED' ? (
          /* ④ 客がとばした。印刷は止めない。代わりに入れるなら客户资料弹窗（主档・訂正層・留痕＝⑦） */
          <p key="skipped" className="mt-1 flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-300"
            data-testid="counter-strip-notice-skipped">
            {t(notice.fields.length === 2 ? 'counterStrip.notice.skippedBoth'
              : notice.fields[0] === 'address' ? 'counterStrip.notice.skippedAddress' : 'counterStrip.notice.skippedPhone')}
            <button type="button" disabled={busy} data-testid="counter-strip-notice-skipped-action"
              className="rounded border border-amber-500 px-2 py-0.5 text-sm font-bold max-md:min-h-touch"
              onClick={() => setContactInfoOpen(true)}>{t('counterStrip.notice.operatorTypes')}</button>
          </p>
        ) : notice.kind === 'ID_EXIT_REQUESTED' ? (
          <p key="id-exit-requested" className="mt-1 flex flex-wrap items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-300"
            data-testid="counter-strip-notice-id-exit-requested">
            {t('counterStrip.notice.idExitRequested')}
            {/* 今までの 4 つの道の窓を開くだけ（客は道を選ばない）。「拿不出证件」釦と同じ窓 */}
            {onPickIdExit && <button type="button" disabled={busy} data-testid="counter-strip-notice-id-exit-requested-action"
              className="rounded border border-amber-500 px-2 py-0.5 text-sm font-bold max-md:min-h-touch"
              onClick={() => setIdExitOpen(true)}>{t('counterStrip.notice.pickIdExit')}</button>}
          </p>
        ) : notice.kind === 'INVOICE_DENIED' ? (
          /* 客が iPad で「番号が違います」（D 草稿 v2 ③）。この伝票は番号なしで印刷・知らせるだけ */
          <p key="invoice-denied" className="mt-1 text-sm" data-testid="counter-strip-notice-invoice-denied">
            <span className="rounded-md border border-[#e0b100] bg-[#fff4c2] px-2 py-0.5 font-bold text-[#5c4400] dark:border-amber-600 dark:bg-amber-900/40 dark:text-amber-200">
              {t('counterTablet.invoice.pcDenied')}
            </span>
          </p>
        ) : notice.kind === 'RESIGNING' ? (
          /* 署名し直し中（D 草稿 ①）。知らせるだけ —— 印刷・保存は止めない */
          <p key="resigning" className="mt-1 text-sm font-bold text-amber-700 dark:text-amber-300" data-testid="counter-strip-notice-resigning">
            {t('counterStrip.notice.resigning')}
          </p>
        ) : notice.kind === 'NAME_PENDING' ? (
          <p key="name-pending" className="mt-1 flex flex-wrap items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-300"
            data-testid="counter-strip-notice-name-pending">
            {t('counterStrip.notice.namePending')}
            {onPickIdExit && <button type="button" disabled={busy} data-testid="counter-strip-notice-name-pending-action"
              className="rounded border border-amber-500 px-2 py-0.5 text-sm font-bold max-md:min-h-touch"
              onClick={() => void run(async () => { await onPickIdExit('OPERATOR_INPUT'); })}>
              {t('counterStrip.notice.operatorTypes')}</button>}
          </p>
        ) : (
          <p key="address-written" className="mt-1 flex flex-wrap items-center gap-2 text-sm text-content"
            data-testid="counter-strip-notice-address-written">
            <span>{t('counterStrip.notice.addressWritten', { address: notice.address })}</span>
            <button type="button" disabled={busy} data-testid="counter-strip-notice-address-written-action"
              className="rounded border border-line px-2 py-0.5 text-sm font-bold max-md:min-h-touch"
              onClick={() => void run(async () => {
                const saved = await registerCounterDeclaredAddress(sessionId);
                onAddressRegistered?.(saved.address ?? notice.address);
              }, 'counterStrip.notice.addressRegistered')}>
              {t('counterStrip.notice.registerAddress')}</button>
          </p>
        ))}
        {legacyIds.length > 0 && onPickCandidate && (
          <CounterCandidatePicker
            mode="legacy"
            candidateIds={legacyIds}
            selectedCustomerId={selectedCustomerId}
            onPick={onPickCandidate}
            onDecline={onDeclineLegacy}
            disabled={busy}
          />
        )}
      </div></EntryStatusDetails>)}
      {/* 宛先は画面に出さない（大王 2026-10-07「废话」）。押した時点の宛先を名乗る約束は読み上げ用に残す */}
      <p className="sr-only" data-testid="counter-strip-who">{t('counterStrip.for', { who })}</p>

      {contactInfoOpen && createPortal(
        <CounterContactInfoDialog sessionId={sessionId} onClose={() => setContactInfoOpen(false)}
          onSaved={() => { setContactInfoOpen(false); void read(); }} />,
        document.body)}
      {reviewCurrent && documentReview && createPortal(
        <Modal title={t('counterStrip.documentChoice.title')} onClose={() => { if (!busy) setDocumentReview(null); }} maxWidth="max-w-2xl">
          <div className="p-4 space-y-3">
            <p>{t('counterStrip.documentChoice.hint')}</p>
            <div className="rounded border border-line bg-surface-alt p-3">
              <strong>{documentReview.customer.name}</strong><span className="ml-2">No.{documentReview.customer.id}</span>
              <p>{documentReview.customer.address || t('counterStrip.candidates.noAddress')}</p>
            </div>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Native image loading failures are not interactive input. */}
            {documentImage && !documentImageFailed ? <img src={documentImage} alt={t('counterStrip.idThumb.alt')}
              className="w-full rounded border border-line" onError={imageFailed} /> : <p role="status">{t('counterStrip.documentChoice.imageUnavailable')}</p>}
            {documentImageFailed && <button type="button" className="rounded border border-line px-3 py-2"
              onClick={() => { invalidateCounterIdThumbCache(documentReview.session.intakeId!); setDocumentImageFailed(false); setDocumentImageRevision(n => n + 1); }}>{t('intakeOcr.retry')}</button>}
            <ReservedSlot heightClass="h-6">{documentReviewError && <p data-no-jump="reserved" role="alert" className="text-red-700 dark:text-red-300">{documentReviewError}</p>}</ReservedSlot>
            <div className="flex gap-3 justify-end">
              <button type="button" className="rounded border border-line px-4 py-2" disabled={busy} onClick={() => setDocumentReview(null)}>{t('ui.dialog.cancel')}</button>
              <button type="button" data-testid="counter-document-choice-confirm" disabled={busy || !documentImage || documentImageFailed}
                className="rounded bg-blue-600 px-4 py-2 font-bold text-white disabled:opacity-50" onClick={() => void confirmDocumentReview()}>{t('counterStrip.documentChoice.confirm')}</button>
            </div>
          </div>
        </Modal>, document.body)}

      {place(
        <div className="grid grid-cols-[auto_auto] items-stretch gap-1.5" data-testid="counter-strip-actions">
        {/* 🔴 <b>出口はここにしか無い</b>（裁定 2026-09-18）。iPad 側の
            「証明書をお持ちでない方」は同じ便で撤去した —— 客が自分で
            「今日は出さない」を決められる形だったため。道は減っていない。 */}
        {actions.showIdExit && onPickIdExit && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setIdExitOpen(true);
              // 生死が取れない便は「居ない」に倒す（灰色＋理由が出る）——
              // 取れないのに押せると、押した先で黙って何も起きない
              void scannerAgentApi.status()
                .then((r) => setScannerOnline(r.data?.online === true))
                .catch(() => setScannerOnline(false));
            }}
            className="min-h-8 rounded border-2 border-amber-600 bg-amber-100 px-3 py-1 text-sm font-bold text-amber-900 max-md:min-h-touch disabled:opacity-50 dark:border-amber-500 dark:bg-amber-950/40 dark:text-amber-200"
            data-testid="counter-strip-id-exit"
          >
            {t('counterIdExit.open')}
          </button>
        )}

        {/* 帯の中身を広げている場面（証件の候補など）には入れ替える枠が無いので、並びの最後に出す */}
        {stripSwap && !statusFolded && (
          <button
            type="button"
            disabled={stripSwap.disabled}
            onClick={stripSwap.onSwap}
            title={stripSwap.face.title}
            className="order-last col-span-full flex min-h-8 w-full items-center justify-center rounded bg-[#0071e3] px-3 py-1 text-sm font-bold text-white max-md:min-h-touch disabled:opacity-50"
            data-testid="counter-strip-swap"
          >
            <SwapLabel face={stripSwap.face} />
          </button>
        )}

        {/* 🔴 「我们代为输入」を選んだ受付だけ。署名・収下の後は readOperatorInputState が閉じる（置き換えられない） */}
        {operatorInput.active && !managementOnly && !slipFinished && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setOperatorInputOpen(true)}
            className="min-h-8 w-full rounded border border-blue-400 bg-blue-50 px-3 py-1 text-sm font-bold text-blue-800 max-md:min-h-touch disabled:opacity-50 dark:bg-blue-950/30 dark:text-blue-300"
            data-testid="counter-strip-operator-input"
          >
            {t(operatorInput.transcribed ? 'counterOperatorInput.openSent' : 'counterOperatorInput.open')}
          </button>
        )}

        {face.canSuspend && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => suspendCounterSession(sessionId))}
            title={t('counterStrip.suspendHint')}
            className="min-h-8 w-full rounded border border-line px-3 py-1 text-sm max-md:min-h-touch disabled:opacity-50"
            data-testid="counter-strip-suspend"
          >
            {t('counterStrip.suspend')}
          </button>
        )}

        {face.canResume && !zoneLayout && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => resumeCounterSession(sessionId))}
            className="min-h-8 w-full rounded border border-line px-3 py-1 text-sm max-md:min-h-touch disabled:opacity-50"
            data-testid="counter-strip-resume"
          >
            {t('counterStrip.resume')}
          </button>
        )}

        {/* 🔴 買取で iPad が使えない（故障・電池切れ）とき、署名なしで進める（総司令 2026-10-06）。理由を必ず記録し、
            受付に印を押して畳む。販売の受付（明細表示のみ）・管理専用の帯には出さない */}
        {face.canCancel && !managementOnly && !saleDisplay && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setIpadBypassOpen(true)}
            className="min-h-8 w-full rounded border border-line px-3 py-1 text-sm max-md:min-h-touch disabled:opacity-50"
            data-testid="counter-strip-ipad-bypass"
          >
            {t('counterIpad.title')}
          </button>
        )}

        {/* 🔴 取消は署名前の内容を捨てる（裁定 4-3。署名済みの申告は #267 で残る）。alert / confirm は焦点を奪うので 2 段で聞く。
            確認は<b>行を増やさず</b>釦の下の小さな浮層に出す（大王 2026-10-07「条が高くなって下が押し下がる」）。出口は「戻る」 */}
        {face.canCancel && (
          <span className="relative">
            <button
              type="button"
              disabled={busy}
              aria-expanded={confirmingCancel}
              onClick={() => setConfirmingCancel(true)}
              className="min-h-8 w-full rounded border border-line px-3 py-1 text-sm max-md:min-h-touch disabled:opacity-50"
              data-testid="counter-strip-cancel"
            >
              {t('counterStrip.cancel')}
            </button>
            {confirmingCancel && (
              <span role="group" className="absolute right-0 top-full z-30 mt-1 flex w-max max-w-[18rem] flex-wrap items-center gap-2 rounded-md border border-line bg-surface-card p-2 shadow-lg"
                    data-testid="counter-strip-cancel-confirm">
                <span className="text-sm text-content-secondary">{t('counterStrip.cancelConfirm')}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => cancelSession(COUNTER_CANCEL_SOURCE.strip)}
                  className="rounded bg-red-600 px-3 py-1 font-bold text-white max-md:min-h-touch disabled:opacity-50"
                  data-testid="counter-strip-cancel-yes"
                >
                  {t('counterStrip.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingCancel(false)}
                  className="rounded border border-line px-3 py-1 max-md:min-h-touch"
                  data-testid="counter-strip-cancel-no"
                >
                  {t('common.back')}
                </button>
              </span>
            )}
          </span>
        )}

        </div>
      )}


      {zoneFree && swapFace && swap && primaryHost && createPortal(
        <button type="button" data-testid="zone-swap" disabled={busy || swap.busy} title={swapFace.title}
          onClick={swap.onSwap} className="entry-zone-c__primary-btn">
          <SwapLabel face={swapFace} />
        </button>, primaryHost)}

      {showTrio && primaryHost && createPortal(
        <div className="entry-zone-c__trio" data-testid="zone-trio">
          <button type="button" data-testid="zone-trio-watch" title={t('counterScreen.watchHint')} onClick={openOcrScreenWindow}
            className="entry-zone-c__trio-btn entry-zone-c__trio-btn--main">
            <TrioIcon kind="watch" /><span>{t('counterStrip.trio.watch')}</span>
          </button>
          <button type="button" data-testid="zone-trio-suspend" disabled={busy || !face.canSuspend} title={t('counterStrip.suspendHint')}
            onClick={() => void run(() => suspendCounterSession(sessionId))}
            className="entry-zone-c__trio-btn">
            <TrioIcon kind="suspend" /><span>{t('counterStrip.trio.suspend')}</span>
          </button>
          <span ref={trioCancelRef} className="entry-zone-c__trio-cell">
            <button type="button" data-testid="zone-trio-cancel" disabled={busy} aria-expanded={trioConfirm}
              onClick={() => setTrioConfirm(v => !v)}
              className={`entry-zone-c__trio-btn entry-zone-c__trio-btn--cancel ${trioConfirm ? 'is-on' : ''}`}>
              <TrioIcon kind="cancel" /><span>{t('counterStrip.trio.cancel')}</span>
            </button>
            {/* 確認は釦の下の浮層（明細表の上に重なる・何も押し下げない）。暂停は捨てないので確認しない */}
            {trioConfirm && (
              <span role="group" data-testid="zone-trio-cancel-confirm"
                className="absolute right-0 top-full z-40 mt-1 w-64 rounded-lg border border-line bg-surface-card p-3 text-left shadow-lg">
                <span className="block text-sm font-bold text-content">{t('counterStrip.trio.cancelAsk')}</span>
                <span className="mt-0.5 block text-xs text-content-secondary">{t('counterStrip.trio.cancelNote')}</span>
                <span className="mt-2 flex gap-2">
                  <button type="button" disabled={busy} data-testid="zone-trio-cancel-yes"
                    onClick={() => { setTrioConfirm(false); cancelSession(COUNTER_CANCEL_SOURCE.zone); }}
                    className="flex-1 rounded bg-red-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">
                    {t('counterStrip.trio.cancelYes')}
                  </button>
                  <button type="button" data-testid="zone-trio-cancel-no" onClick={() => setTrioConfirm(false)}
                    className="flex-1 rounded border border-line px-3 py-1.5 text-sm">
                    {t('common.back')}
                  </button>
                </span>
              </span>
            )}
          </span>
        </div>, primaryHost)}

      {/* 区の主釦（D v5）: 暫停中の「接着上次」は「更多」ではなく主釦の位置に出す（往前走の道を埋めない） */}
      {face.canResume && zoneLayout && primaryHost && createPortal(
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => resumeCounterSession(sessionId))}
          className="entry-zone-c__primary-btn"
          data-testid="counter-strip-resume"
        >
          {t('counterStrip.resume')}
        </button>, primaryHost)}

      {/* 🔴 窓は body へ出す。PC（zoneLayout）では帯の根が display:none なので、根の中に描くと開いても見えない
          （10-09 から「拿不出证件」「不签名继续」「代为输入」が無反応だった・2026-10-23 大王報告） */}
      {idExitOpen && onPickIdExit && createPortal(
        <IdExitDialog
          sessionId={sessionId} customerId={selectedCustomerId} onReuse={onReuseDeclaration}
          scannerOnline={scannerOnline}
          onClose={() => setIdExitOpen(false)}
          onPick={(route) => void run(async () => {
            await onPickIdExit(route);
            if (route === 'OPERATOR_INPUT') setOperatorInputOpen(true);
          }, 'counterIdExit.sent')}
        />, document.body,
      )}

      {operatorInputOpen && operatorInput.active && createPortal(
        <OperatorTranscribeDialog
          state={operatorInput}
          onClose={() => setOperatorInputOpen(false)}
          onSubmit={async (body) => {
            try {
              await transcribeCounterOperatorDeclaration(sessionId, body);
            } catch (e) {
              toast.error(getApiErrorMessage(e));
              return;
            }
            setOperatorInputOpen(false);
            toast.success(t('counterOperatorInput.sent'));
            await read();
          }}
        />, document.body,
      )}


      {canCollect && !zoneLayout && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(async () => {
            const s = await collectCounterSession(sessionId);
            onCollected(s);
          })}
          className="rounded bg-emerald-600 px-3 py-1 font-bold text-white max-md:min-h-touch disabled:opacity-50"
          data-testid="counter-strip-collect"
        >
          {t('counterStrip.collect')}
        </button>
      )}
      {directReviewId != null && primaryHost && pendingDocument && session && createPortal(
        <button type="button" disabled={busy} data-testid="counter-strip-details-open" title={t('counterStrip.documentChoice.hint')}
          className="entry-zone-c__primary-btn entry-zone-c__primary-btn--attention"
          onClick={() => void run(async () => {
            const { data } = await customerApi.getById(directReviewId);
            invalidateCounterIdThumbCache(pendingDocument.intakeId);
            setDocumentImageRevision(n => n + 1);
            setDocumentReviewError(null); setDocumentImageFailed(false);
            setDocumentReview({ customer: data, session, sha: pendingDocument.intakeSha256 });
          })}>
          {t('counterStrip.reviewShort')}
        </button>, primaryHost)}
      {/* 区: 手で受け取る場面は主釦が「受け取る」になる。署名が伝票に届いていないときは、その理由を hover の説明に載せる */}
      {zonePrimary === 'collect' && primaryHost && createPortal(
        <button
          type="button"
          disabled={busy}
          title={zoneSay?.summary ?? undefined}
          onClick={() => void run(async () => {
            const s = await collectCounterSession(sessionId);
            onCollected(s);
          })}
          className="entry-zone-c__primary-btn entry-zone-c__primary-btn--collect"
          data-testid="counter-strip-collect"
        >
          {stranded ? t('counterStrip.reconnectSignature') : t('counterStrip.collect')}
        </button>, primaryHost)}
      {/* 🔴 自動で受け取る場面（署名後／法人は明細確認の完了後）に緑の「収下」を主釦にしない（大王 2026-10-09
          「非要出现让我点击才算数吗？」）。主釦は押せない文字だけ、手で受け取る道は「更多」の中に残す（出口を消さない） */}
      {zonePrimary === 'pending' && primaryHost && createPortal(
        <button type="button" disabled data-testid="counter-strip-collect-pending"
          className="entry-zone-c__primary-btn entry-zone-c__primary-btn--busy" title={t('counterStrip.autoCollectPending')}>
          {t('counterStrip.autoCollectPending')}
        </button>, primaryHost)}
      {zonePrimary === 'pending' && placeExtra(
        <button type="button" disabled={busy} data-testid="counter-strip-collect-manual"
          onClick={() => void run(async () => { const s = await collectCounterSession(sessionId); onCollected(s); })}>
          {t('counterStrip.collect')}
        </button>)}
      {/* 区: 状態が変わった瞬間に 1 回だけ知らせる（文字の枠は置かない）。署名が届いていない等の重要な知らせを黙らせない */}
      {zoneLayout && <ZoneStatusReporter text={zoneStatusText} attention={zonePrimary != null} onText={onStatusText} />}


      {ipadBypassOpen && createPortal(
        <CounterIpadBypassDialog
          variant="session"
          onClose={() => setIpadBypassOpen(false)}
          onSubmit={async (reason, note) => {
            try {
              await recordIpadUnavailable(sessionId, reason, note, savedSlipId ?? null);
            } catch (e) {
              toast.error(getApiErrorMessage(e));
              return;
            }
            setIpadBypassOpen(false);
            toast.success(t(savedSlipId != null ? 'counterIpad.done' : 'counterIpad.donePending'));
            onIpadBypassed?.({ reason, note, slipRecorded: savedSlipId != null });
            onDismiss();
          }}
        />, document.body,
      )}


      {!managementOnly && placeExtra(<CounterIpadConfirmBar sessionId={sessionId} session={session} onClosed={() => void read()} chipHost={confirmChipHost} />)}

      {signature && placeExtra(
        <span className="flex items-center gap-2" data-testid="counter-strip-signature">
          {/* 🔴 「筆圧あり」を名乗れるのは、実際にばらついたときだけ。指で書いた署名を黙って「筆圧あり」にすると、
              争いになった日に「比較したが一致しない」ではなく「比較できる物が無かった」に化ける。
              2026-10-07 主画面の文字から外し、小図の title（hover）へ移した（情報は消していない） */}
          {/* 小図は押すと大きく見られる（証件の小図と同じ形。hover だけだとタッチ端末で開けない） */}
          <button type="button" onClick={() => setSignatureOpen(true)} title={`${t('counterStrip.idThumb.enlarge')} · ${signature.meta.hasPressure ? t('counterStrip.signaturePressure') : t('counterStrip.signatureFlat')}`}
                  className="shrink-0 rounded p-0 max-md:min-h-touch" data-testid="counter-strip-signature-thumb">
            <img
              src={`data:image/png;base64,${signature.pngBase64 ?? ''}`}
              alt={t('counterStrip.signature')}
              className="block h-10 rounded border border-line bg-white"
            />
          </button>
        </span>
      )}

      {signatureOpen && signature && createPortal(
        <Modal
          title={t('counterStrip.signature')}
          ariaLabel={t('counterStrip.signature')}
          onClose={() => setSignatureOpen(false)}
          maxWidth="max-w-2xl"
        >
          <div className="p-4">
            <img src={`data:image/png;base64,${signature.pngBase64 ?? ''}`} alt={t('counterStrip.signature')}
                 className="w-full rounded border border-line bg-white" data-testid="counter-strip-signature-large" />
          </div>
        </Modal>, document.body
      )}

      {actions.showDismiss && placeExtra(
        <button
          type="button"
          onClick={onDismiss}
          className="rounded border border-line px-3 py-1 max-md:min-h-touch"
          data-testid="counter-strip-dismiss"
        >
          {t('counterStrip.dismiss')}
        </button>
      )}
    </div>
  );
}

/** 受付中の 3 つの釦の絵（SVG。字体の ▣ ⏸ ✕ は Windows で太さ・幅・基線が揃わない —— 10-25 大王「恶心之极」） */
function TrioIcon({ kind }: { kind: 'watch' | 'suspend' | 'cancel' }) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true, className: 'entry-zone-c__trio-icon', 'data-icon': kind };
  if (kind === 'watch') {
    return <svg {...common} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round"><rect x="3" y="1.5" width="10" height="13" rx="1.8" /><path d="M6.5 12h3" /></svg>;
  }
  if (kind === 'suspend') {
    return <svg {...common} fill="currentColor"><rect x="3.5" y="2.5" width="3" height="11" rx="1" /><rect x="9.5" y="2.5" width="3" height="11" rx="1" /></svg>;
  }
  return <svg {...common} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>;
}
