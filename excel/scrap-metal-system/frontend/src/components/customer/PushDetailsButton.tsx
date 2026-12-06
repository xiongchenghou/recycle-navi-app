import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { CounterSession } from '../../api/counter';
import { getApiErrorMessage } from '../../api/client';
import { isCounterCustomerGoneError } from '../../utils/counterCustomerGone';
import { useI18n } from '../../i18n/useI18n';
import { playArrivalChime } from '../../utils/arrivalChime';
import {
  canWithdrawCounterDetails, confirmedClock, customerConfirmedDetailsRevision, formatWaited, pushDetailsEmphasis, resolveCounterStripFace,
  sentDetailsRevision, type CounterPushDetailsGate,
} from '../../utils/counterStrip';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';

interface Props {
  /** 受付条が最後に読んだ受付（受付条は従来どおり読み続け、開単頁へ渡す） */
  session: CounterSession | null;
  gate: CounterPushDetailsGate;
  /** いまの明細の印（送る中身と同じ物から作る `counterDetailsRevision`） */
  revision: string;
  onPush: () => Promise<void>;
  preparingPrint?: boolean;
  /**
   * 明細の撤回（大王 2026-11-25 問答卡「D 确认前随时撤回（推荐）」・D 稿 CgHQss8S ②）。渡したときだけ、
   * 送ってあり客が確定する前の間、釦の右端に「撤回」が入る（外寸は同じ）。printed＝その版をもう刷りに出していた
   */
  onWithdraw?: () => Promise<{ printed: boolean }>;
  /** 表に出ているタブか（快捷键「撤回」を受けるのは表のタブだけ・裁定 234） */
  active?: boolean;
}

/**
 * 「明細を iPad へ送る」—— 開単頁の「品目明細」の行の右端（大王 2026-09-27 問答卡・草稿 push-details）。
 *
 * <ul>
 *   <li>高さ 40px・幅固定の釦 1 つ（大王 2026-10-24 問答卡・D 草稿 R1B8f5b41j1aBAyzCwEsTY で見出し行の加高を認めた ——
 *       09-27「行を足さない・目立たせるのは色」を覆す）。状態の文は釦の 2 段目</li>
 *   <li>押せる条件は「見せる明細が在る」だけ（車号・客名は見ない）。受付が走っている間だけ出す</li>
 *   <li>送った後は押せない「✓ 送信済み」。明細を直すと橙の「もう一度送る」（客は旧い金額を見ているので）</li>
 *   <li>「送信済み」は後端の {@code details.rev} を読む —— 読み直し・別の PC でも失わない</li>
 *   <li>客自身が現在の明細を確認したら、緑の「お客様確認済み」を保持。明細を直したら旧確認を外す</li>
 *   <li>客が明細の頁で 15 秒待ったら光の輪と待ち時間・「チン」1 回（Q-20260926-21 の形を受付条から移した）</li>
 * </ul>
 */
export default function PushDetailsButton({ session, gate, revision, onPush, preparingPrint = false, onWithdraw, active = false }: Props) {
  const { t } = useI18n();
  const face = resolveCounterStripFace(session);
  const onDetailsPage = session?.status === 'IN_PROGRESS' && session?.step === 'DETAILS';
  const [detailsSince, setDetailsSince] = useState<number | null>(null);
  useEffect(() => {
    setDetailsSince(prev => (onDetailsPage ? prev ?? Date.now() : null));
  }, [onDetailsPage]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (detailsSince == null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [detailsSince]);
  const [sentHere, setSentHere] = useState<string | null>(null);
  const sessionId = session?.id ?? null;
  // 受付が替わったら、この画面で送った印は捨てる（前の客の「送信済み」を次の客へ持ち越さない）
  /* この画面で撤回した版。後端の読み直しが届くまでの一瞬も「送信済み」と言わない（届けば後端の withdrawnRev が同じことを言う） */
  const [withdrawnHere, setWithdrawnHere] = useState<string | null>(null);
  useEffect(() => { setSentHere(null); setWithdrawnHere(null); }, [sessionId]);
  const [busy, setBusy] = useState(false);
  const serverSent = sentDetailsRevision(session, sentHere);
  const sentRevision = serverSent != null && serverSent === withdrawnHere ? null : serverSent;

  const emphasis = pushDetailsEmphasis({
    gateReady: gate.ready,
    sentRevision,
    customerConfirmedRevision: customerConfirmedDetailsRevision(session),
    currentRevision: revision,
    customerOnDetailsSince: detailsSince,
    now,
  });
  // 「待っています」へ入った瞬間に 1 回だけ鳴らす（設定で消せる・受付が同じ間は鳴らし直さない）
  const chimedFor = useRef<string | null>(null);
  useEffect(() => {
    if (emphasis.state !== 'waiting' || detailsSince == null) return;
    const key = `${sessionId}:${detailsSince}`;
    if (chimedFor.current === key) return;
    chimedFor.current = key;
    playArrivalChime();
  }, [emphasis.state, sessionId, detailsSince]);

  const state = emphasis.state;
  /* 撤回できるかは「後端に送った版があり、客がまだ確定していない」だけで決める（Codex #1871）。
     いま直している明細が送れる形か（blocked）は問わない —— 最後の行を消した・品名を空にした時こそ、iPad の古い明細を下ろしたい */
  const withdrawable = !!onWithdraw && state !== 'confirmed' && canWithdrawCounterDetails(session)
    && session?.details?.rev !== withdrawnHere;
  const withdraw = async () => {
    if (!onWithdraw || busy) return;
    setBusy(true);
    try {
      const rev = session?.details?.rev ?? sentRevision;
      const { printed } = await onWithdraw();
      setSentHere(null);
      setWithdrawnHere(rev ?? null);
      // 浮いて消える知らせ（3 秒・席を取らない＝111）。刷った後なら紙の破棄も言う（印刷の上の 1 行にも残る）
      toast(t(printed ? 'counterStrip.withdrawnPrinted' : 'counterStrip.withdrawn'), { duration: 3000 });
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  /* 快捷键「撤回」（裁定 234・既定のキーは持たない）。表のタブで、撤回が出ている間だけ効く */
  const withdrawRef = useRef(withdraw);
  withdrawRef.current = withdraw;
  const listenShortcut = active && withdrawable;
  useEffect(() => {
    if (!listenShortcut) return;
    const onShortcut = (e: Event) => { if ((e as CustomEvent).detail === 'withdrawDetails') void withdrawRef.current(); };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [listenShortcut]);

  if (!face?.canPushDetails) return null;

  const send = async () => {
    setBusy(true);
    try {
      const sending = revision;
      await onPush();
      setSentHere(sending);
      setWithdrawnHere(null);
      toast.success(t('counterStrip.detailsSent'));
    } catch (e) {
      // 受付のお客様が消えた知らせ（出口の釦つき）は送り手が出し済み（重ねない）
      if (!isCounterCustomerGoneError(e)) toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // 🔴 10-25 大王「恶心之极」（D 草稿 D2bv9mXGzBMN2TimJok6Fe）: 釦の中は 1 行だけ。旧い 11px の 2 段目はやめ、
  // 主文 1 つ＋後ろに小さな札（待ち時間・確認の時刻）だけ。長い説明は title（印刷の指示は書かない —— 結算条 utils/printCue の役目）
  const shown = pushDetailsFace({ state, preparingPrint, session, waitedMs: emphasis.waitedMs, reasonKey: gate.reasonKey, t, split: withdrawable });
  const title = state === 'waiting' ? t('counterStrip.pushDetailsWaiting', { time: formatWaited(emphasis.waitedMs) })
    : state === 'blocked' && gate.reasonKey ? t(gate.reasonKey)
      : state === 'ready' ? t('counterStrip.pushDetailsHint')
        : shown.label;

  return (
    <span className="flex items-center" data-testid="push-details-slot" role="status" aria-live="polite" aria-atomic="true">
      {/* 🔴 最高指示 111（大王 2026-10-24 問答卡・D 草稿 R1B8f5b41j1aBAyzCwEsTY）: 高さ 40px・幅固定（1280 幅 224px／1680 幅以上 264px）の釦 1 つ。
          6 つの状態は色と字だけが替わり、外の大きさは同じ —— 釦も隣（＋ 行を追加）も動かない。
          旧い左の 15em の文の欄は外し、その文は釦の中の 2 段目へ（長い文は一行・省略、全文は title） */}
      {withdrawable ? (
        /* D 稿 CgHQss8S ②③: 外寸は同じ 224×40（264×40）の 1 枚の中を、左の主釦と右端の小さな「撤回」に分ける。
           隣（✂・行を追加・ゴミ）は 1px も動かない（111）。撤回は確認窓を出さない —— 押し違えたら「送る」で戻る */
        <span className={`${PUSH_DETAILS_SIZE} flex items-center overflow-hidden rounded-[10px] border-2 leading-[1.15] ${PUSH_DETAILS_TONE[state]}`}
          data-testid="push-details-split" data-no-jump="reserved">
          <button
            type="button"
            disabled={busy || state === 'sent' || state === 'blocked'}
            onClick={() => void send()}
            title={title}
            className={`flex h-full min-w-0 flex-1 items-center justify-center px-2 disabled:cursor-default`}
            data-testid="push-details"
            data-emphasis={state}
          >
            <PushDetailsFace state={state} label={shown.label} labelWide={shown.labelWide} chip={null}
              iconWideOnly={state === 'sent'} />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void withdraw()}
            title={t('counterStrip.withdrawTitle')}
            className={`mr-[5px] flex h-7 shrink-0 items-center rounded-[7px] bg-white px-[9px] !text-[14px] font-bold disabled:opacity-60 ${WITHDRAW_TONE[state === 'changed' ? 'changed' : 'sent']}`}
            data-testid="withdraw-details"
          >
            {t('counterStrip.withdraw')}
          </button>
        </span>
      ) : (
      <button
        type="button"
        disabled={busy || state === 'blocked' || state === 'sent' || state === 'confirmed'}
        onClick={() => void send()}
        title={title}
        className={`${PUSH_DETAILS_BOX} disabled:cursor-not-allowed ${
          state === 'sent' || state === 'confirmed' ? 'disabled:cursor-default' : ''} ${PUSH_DETAILS_TONE[state]} ${state === 'waiting' ? 'counter-push-waiting' : ''}`}
        data-testid="push-details"
        data-emphasis={state}
        data-no-jump="reserved"
      >
        <PushDetailsFace state={state} label={shown.label} chip={shown.chip} pending={shown.pending} />
      </button>
      )}
    </span>
  );
}

/** 釦の外寸（6 状態・受付が終わった後の札・撤回入りの 2 分割で同じ。大きさを決める類はここだけに書く） */
const PUSH_DETAILS_SIZE = 'h-10 w-[224px] min-[1680px]:w-[264px] shrink-0';
const PUSH_DETAILS_BOX = `flex ${PUSH_DETAILS_SIZE} items-center justify-center overflow-hidden rounded-[10px] border-2 px-2.5 leading-[1.15]`;
/** 「撤回」の小釦の字と縁（白地。送信済みの淡い地では青の細い縁で釦と分かる形・D 稿 ②） */
const WITHDRAW_TONE = {
  sent: 'text-[#0071e3] ring-[1.5px] ring-inset ring-[#0071e3]',
  changed: 'text-[#e8620c]',
} as const;
/** 塗り・枠・字の色だけを状態で替える（苹果配色・唯一の青 #0071e3）。
 *  押せる状態（送る・もう一度送る）だけが濃い塗りの釦。押せない「送信済み」「確認済み」は淡い地の札（10-25 大王・枠の色＝地の色で枠を見せない） */
const PUSH_DETAILS_TONE: Record<PushState, string> = {
  confirmed: 'border-[#e7f4ea] bg-[#e7f4ea] text-[#1a7f37] dark:border-[#173a22] dark:bg-[#173a22] dark:text-[#4ac26b]',
  sent: 'border-[#eef3fb] bg-[#eef3fb] text-[#1f4f8a] dark:border-[#1d2a3c] dark:bg-[#1d2a3c] dark:text-[#9cc3f5]',
  changed: 'border-[#e8620c] bg-[#e8620c] text-white',
  blocked: 'border-[#d1d1d6] bg-[#f2f2f7] text-[#8e8e93] dark:border-gray-600 dark:bg-gray-700 dark:text-gray-400',
  ready: 'border-[#0071e3] bg-[#0071e3] text-white',
  waiting: 'border-[#0071e3] bg-[#0071e3] text-white',
};
type PushState = 'blocked' | 'ready' | 'waiting' | 'sent' | 'confirmed' | 'changed';

type T = ReturnType<typeof useI18n>['t'];

/** 1 行の中身: 主文と、あれば後ろの小さな札（6 状態・受付後の札で同じ規則） */
function pushDetailsFace({ state, preparingPrint, session, waitedMs, reasonKey, t, split = false }: {
  state: PushState; preparingPrint: boolean; session: { detailsConfirmedAt?: string } | null | undefined;
  waitedMs: number; reasonKey: CounterPushDetailsGate['reasonKey']; t: T;
  /** 「撤回」が右端に入って主文の幅が狭い（D 稿 ③: 224 幅は「もう一度送る」・264 幅は「明細変更・再送する」） */
  split?: boolean;
}): { label: string; labelWide?: string; chip: string | null; pending?: boolean } {
  switch (state) {
    case 'confirmed':
      return preparingPrint ? { label: t('counterStrip.autoPrintPreparing'), chip: null, pending: true }
        : { label: t('counterStrip.pushDetailsConfirmedLabel'), chip: confirmedClock(session?.detailsConfirmedAt) || null };
    case 'sent': return { label: t('counterStrip.pushDetailsSentLabel'), chip: null };
    case 'changed': return split
      ? { label: t('counterStrip.pushDetailsChangedNarrow'), labelWide: t('counterStrip.pushDetailsChangedWide'), chip: null }
      : { label: t('counterStrip.pushDetailsChangedShort'), chip: null };
    case 'waiting':
      return { label: t('counterStrip.pushDetailsShort'), chip: t('counterStrip.pushDetailsWaitingChip', { time: formatWaited(waitedMs) }) };
    case 'blocked': return { label: reasonKey ? t(reasonKey) : t('counterStrip.pushDetails'), chip: null };
    default: return { label: t('counterStrip.pushDetails'), chip: null };
  }
}

/** 釦の中身（絵＋主文＋あれば後ろの札）を 1 行で。外寸は h-10 のまま —— 札が出ても消えても外は動かない */
function PushDetailsFace({ state, label, labelWide, chip, pending = false, iconWideOnly = false }: {
  state: PushState; label: string; chip: string | null; pending?: boolean;
  /** 1680 幅以上で出す長い主文（無ければ label のまま） */
  labelWide?: string;
  /** 絵は 1680 幅以上だけ（224 幅で「撤回」と並ぶと字が切れる・D 稿 ③ 実測） */
  iconWideOnly?: boolean;
}) {
  return (
    <span className="flex max-w-full items-center gap-1.5 whitespace-nowrap !p-0 !text-[15px] min-[1680px]:!text-base font-bold"
      data-testid="push-details-row">
      {state !== 'blocked' && (iconWideOnly
        ? <span className="hidden min-[1680px]:inline-flex" data-testid="push-details-icon-wide"><PushDetailsIcon state={pending ? 'sent' : state} /></span>
        : <PushDetailsIcon state={pending ? 'sent' : state} />)}
      {labelWide ? (
        <span className="truncate" data-testid="push-details-label">
          <span className="min-[1680px]:hidden">{label}</span>
          <span className="hidden min-[1680px]:inline">{labelWide}</span>
        </span>
      ) : <span className="truncate" data-testid="push-details-label">{label}</span>}
      {chip && (
        <span data-testid="push-details-chip" data-no-jump="reserved"
          className={`shrink-0 tabular-nums ${state === 'waiting'
            ? 'ml-1 rounded-full bg-white px-2 !text-[13px] text-[#0071e3]'
            : 'font-medium opacity-75'}`}>
          {chip}
        </span>
      )}
    </span>
  );
}

/**
 * 受付が終わった後の「確認済み／明細が変わった」の札（data-testid="saved-details-receipt"）。
 * 受付中の釦と<b>同じ外寸・色・絵</b> —— 受付が終わった瞬間に大きな釦が小さな札へ縮むと隣が動く（最高指示 111・総司令 10-24）。
 */
export function SavedDetailsReceiptBadge({ receipt, confirmed }: {
  receipt: { detailsConfirmedAt?: string } | null | undefined;
  confirmed: boolean;
}) {
  const { t } = useI18n();
  const state: PushState = confirmed ? 'confirmed' : 'changed';
  return (
    <span data-no-jump="reserved" role="status" aria-live="polite" data-testid="saved-details-receipt" data-emphasis={state}
      className={`${PUSH_DETAILS_BOX} ${PUSH_DETAILS_TONE[state]}`}>
      <PushDetailsFace state={state}
        {...pushDetailsFace({ state, preparingPrint: false, session: receipt, waitedMs: 0, reasonKey: null, t })} />
    </span>
  );
}

/**
 * 受付が無い間の空き席（品目明細の見出し 方案 A・大王 11-07 問答卡）。釦と<b>同じ外寸</b>で常に席を取り、
 * 受付が始まって釦が出ても右の ✂・行を追加・ゴミが 1px も動かない（裁定 111）。押せない —— 灰の破線と字だけ。
 */
export function PushDetailsPlaceholder({ asButton = false }: {
  /** 新しい配置: 灰の<b>押せない本物の釦</b>（D 稿 v2 ④「空いた席に見える」→ 釦と分かる形）。外寸は同じ（111） */
  asButton?: boolean;
} = {}) {
  const { t } = useI18n();
  if (asButton) {
    return (
      <button type="button" disabled data-testid="push-details-placeholder" data-face="disabled-button" data-no-jump="reserved"
        title={t('slip.heading.pushIdleTitle')}
        className={`${PUSH_DETAILS_BOX} cursor-not-allowed gap-2 border-gray-300 bg-gray-100 text-gray-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-400`}>
        <PushDetailsIcon state="idle" />
        <span className="flex min-w-0 flex-col items-start">
          <span className="truncate !text-[14px] min-[1680px]:!text-[15px] font-semibold">{t('counterStrip.pushDetails')}</span>
          <span className="truncate !text-[11px]">{t('slip.heading.pushIdleRail')}</span>
        </span>
      </button>
    );
  }
  return (
    <span data-testid="push-details-placeholder" data-no-jump="reserved" title={t('slip.heading.pushIdleTitle')}
      className={`${PUSH_DETAILS_BOX} flex-col border-dashed border-gray-300 text-gray-500 dark:border-gray-600 dark:text-gray-400`}>
      <span className="!text-[14px] min-[1680px]:!text-[15px] font-semibold">{t('counterStrip.pushDetails')}</span>
      <span className="!text-[11px]">{t('slip.heading.pushIdle')}</span>
    </span>
  );
}

/** 釦の頭の絵（SVG・emoji は字体で幅が変わるので使わない）。送る系は iPad＋矢印、送信済みは回る輪、確認済みは ✓、変わったは ↻ */
function PushDetailsIcon({ state }: { state: string }) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, className: 'shrink-0' };
  if (state === 'sent') {
    return (
      <svg {...common} className="shrink-0 animate-spin [animation-duration:1.4s]" data-icon="pending">
        <path d="M8 2a6 6 0 1 0 6 6" />
      </svg>
    );
  }
  if (state === 'confirmed') {
    return <svg {...common} data-icon="check"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>;
  }
  if (state === 'changed') {
    return <svg {...common} data-icon="resend"><path d="M13 8a5 5 0 1 1-1.6-3.7" /><path d="M13 2.5v3h-3" /></svg>;
  }
  return (
    <svg {...common} data-icon="send">
      <rect x="5" y="1.5" width="9" height="13" rx="1.6" />
      <path d="M1.5 8h6" /><path d="M5.5 5.8L7.7 8 5.5 10.2" />
    </svg>
  );
}
