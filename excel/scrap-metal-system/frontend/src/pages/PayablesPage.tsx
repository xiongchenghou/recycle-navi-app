import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  Payable,
  PayableStatus,
  PayableSummary,
  PayablePayment,
  CreatePayablePaymentRequest,
} from '../types';
import { payableApi } from '../api/payables';
import { cashApi } from '../api/cashManagement';
import { selectPendingSlips, pendingSlipHref, type PendingSlipRow } from '../utils/cashLedgerPending';
import { useCashCommandKey } from '../hooks/useCashCommandKey';
import { useCashBusinessContext } from '../hooks/useCashBusinessContext';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import {
  ACCOUNT_TYPES, EMPTY_TRANSFER_ACCOUNT, transferAccountFromLast, transferAccountText, transferAccountProblems, transferAccountRequest,
  type TransferAccountForm,
} from '../utils/transferAccount';
import { parsePositiveYen } from '../utils/money';
import { validateAllocations, isDetachedPayable, selectPayableTargets } from '../utils/payables';
import { buildSchedule, scheduleTotal, scheduleToCsv, checkFullPayment } from '../utils/paymentSchedule';
import { toast } from 'sonner';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../api/client';
import { Badge, Skeleton } from '../components/ui';
import ConfirmDialog from '../components/ConfirmDialog';
import PageHeader from '../components/PageHeader';
import CashReturnDialog from '../components/cash/CashReturnDialog';
import BankReconciliationPanel from '../components/payables/BankReconciliationPanel';
import { useCashCommandOutcomeGuard } from '../components/cash/useCashCommandOutcomeGuard';
import ReservedSlot from '../components/ui/ReservedSlot';
import FloatingNotice from '../components/ui/FloatingNotice';
import LoadGate from '../components/ui/LoadGate';
import LoadNoticeSlot from '../components/ui/LoadNoticeSlot';
import LoadCheckFailed from '../components/ui/LoadCheckFailed';
import { DateField } from '../components/ui';
import UnknownValue from '../components/ui/UnknownValue';
import StaleNotice from '../components/ui/StaleNotice';
import LoadFailedPanel from '../components/ui/LoadFailedPanel';
import SelectField from '../components/ui/SelectField';

// ========== Helpers ==========

function localDateStr(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function yen(n: number | undefined | null): string {
  return `¥${(n ?? 0).toLocaleString()}`;
}

type StatusFilter = '' | 'UNPAID' | 'PARTIAL' | 'PAID';

function PayableStatusBadge({ status }: { status: PayableStatus }) {
  const { t } = useI18n();
  switch (status) {
    case 'UNPAID':
      return <Badge variant="orange">{t('payables.status.unpaid')}</Badge>;
    case 'PARTIAL':
      return <Badge variant="blue">{t('payables.status.partial')}</Badge>;
    case 'PAID':
      return <Badge variant="emerald">{t('payables.status.paid')}</Badge>;
    case 'CANCELLED':
      return <Badge variant="gray" className="line-through">{t('payables.status.cancelled')}</Badge>;
    default:
      return <Badge variant="gray">-</Badge>;
  }
}

// ========== Summary Card ==========

function SummaryCard({ label, count, amount, accent, unknown = false }: {
  label: string;
  count: number;
  amount: number;
  /** 読めなかった（0 と見せない） */
  unknown?: boolean;
  accent?: 'red' | 'amber';
}) {
  const { t } = useI18n();
  const border =
    accent === 'red' ? 'border-red-500/30' : accent === 'amber' ? 'border-amber-500/30' : 'border-line';
  const amountColor =
    accent === 'red' ? 'accent-red' : accent === 'amber' ? 'accent-amber' : 'text-content-heading';
  return (
    <div className={`bg-surface-card rounded-xl shadow-sm border ${border} p-4`}>
      <div className="system-caption text-2xs font-semibold uppercase tracking-[0.1em] text-content-secondary mb-2">
        {label}
      </div>
      <div className="flex items-baseline gap-2">
        {unknown ? (
          <span className="system-number text-xl font-bold tabular-nums"><UnknownValue prefix="¥" /></span>
        ) : (
          <>
            <span className={`system-number text-xl font-bold tabular-nums ${amountColor}`}>{yen(amount)}</span>
            <span className="system-caption system-number text-xs text-content-tertiary tabular-nums">{t('payables.count.entries', { count })}</span>
          </>
        )}
      </div>
    </div>
  );
}

// ========== Main Component ==========

/** 一覧の表の形の骨架（フィルタを替えた読み直しでも使う） */
function PayablesListRowsSkeleton() {
  return (
    <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
      <div className="bg-surface-alt px-4 py-3 border-b border-line">
        <Skeleton className="h-4 w-48" />
      </div>
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3.5 border-b border-line last:border-b-0">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 flex-1" />
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-16" />
        </div>
      ))}
    </div>
  );
}

/** 最高指示 111 ④: 開いた直後のサマリー 4 枚・前払残高の 1 行・警告の 1 行の骨架 */
function PayablesTopSkeleton() {
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-2">
        {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 rounded-xl" />)}
      </div>
      <div className="mb-4 flex justify-end"><Skeleton className="h-4 w-40" /></div>
      <Skeleton className="mb-4 h-10 w-full rounded-xl" />
    </>
  );
}

/** 最高指示 111 ④: 一覧の骨架（開いた直後） */
function PayablesListSkeleton() {
  return <PayablesListRowsSkeleton />;
}

export default function PayablesPage() {
  const { t } = useI18n();
  const statusChips: { value: StatusFilter; label: string }[] = [
    { value: '', label: t('payables.filter.all') },
    { value: 'UNPAID', label: t('payables.status.unpaid') },
    { value: 'PARTIAL', label: t('payables.status.partial') },
    { value: 'PAID', label: t('payables.status.paid') },
  ];
  const navigate = useNavigate();
  const role = useAuthStore(s => s.role);
  const operatorName = useAuthStore(s => s.operatorName);

  /** 印刷済み・未記帳の非現金仕入（= まだ買掛金が立っていない債務の候補）。
      債務は「出納帳へ記入」で初めて生まれるので、記入を忘れた月結・振込の伝票は
      この画面のどこにも現れない — その盲点をここで名指しする（2026-09-01 実測 F-04）。
      口径は /ledger 統計区の pending と同じ（floor はサーバー設定）＋非現金絞り。 */
  const [unledgeredNonCash, setUnledgeredNonCash] = useState<PendingSlipRow[]>([]);
  /**
   * 未記帳の検査の状態。🔴 最高指示 111 ④: 返るまで頁を骨架のままにし（後から横幅が差し込まれて一覧が下がらない）、
   * 失敗は警告の場所に「確認できませんでした・再確認」（本体機能は止めない）
   */
  const [unledgeredState, setUnledgeredState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const unledgeredAlive = useRef(true);
  useEffect(() => { unledgeredAlive.current = true; return () => { unledgeredAlive.current = false; }; }, []);
  const loadUnledgered = useCallback(() => {
    setUnledgeredState('loading');
    cashApi.getLedgerPending(true)
      .then((res) => {
        // 24h 閾値は跨日の実務猶予（/ledger と同じ純関数）。同日の印刷直後はまだ騒がない
        if (!unledgeredAlive.current) return;
        setUnledgeredNonCash(selectPendingSlips(res.data, new Date()));
        setUnledgeredState('ok');
      })
      .catch(() => { if (unledgeredAlive.current) setUnledgeredState('failed'); });
  }, []);
  useEffect(() => { loadUnledgered(); }, [loadUnledgered]);
  const cashOperatorKnown = operatorName != null && operatorName.trim() !== '';
  const isAdmin = role === 'ADMIN';
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const {
    context: cashContext,
    loading: cashContextLoading,
    refreshing: cashContextRefreshing,
    error: cashContextError,
    refetch: refetchCashContext,
  } = useCashBusinessContext();
  const canRecordCashPayable = cashContextError == null
    && !cashContextLoading
    && !cashContextRefreshing
    && cashContext?.allowedActions.includes('RECORD_PAYABLE_CASH') === true;

  // ---- 一覧 + サマリー ----
  const [payables, setPayables] = useState<Payable[]>([]);
  const [summary, setSummary] = useState<PayableSummary | null>(null);
  /** サマリーの読み込み中（初回と、支払・取消の後の読み直し）／最後の読み込みが失敗したか（summary の null だけでは区別できない） */
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [customerText, setCustomerText] = useState('');
  const [dueFrom, setDueFrom] = useState('');
  const [dueTo, setDueTo] = useState('');
  const queryKey = `${statusFilter}\u001f${dueFrom}\u001f${dueTo}`;
  const [displayedQueryKey, setDisplayedQueryKey] = useState<string | null>(null);
  const requestEpoch = useRef(0);
  const visiblePayables = useMemo(
    () => displayedQueryKey === queryKey ? payables : [],
    [displayedQueryKey, queryKey, payables],
  );
  // 締日が来たときに見たいのは「どの取引先へ、いつ、いくら振り込むか」の一枚。
  // 伝票1枚=1行の一覧（実勢 月380件）では紙より遅い。
  const [viewMode, setViewMode] = useState<'schedule' | 'slips' | 'bank'>('schedule');
  const [expandedLine, setExpandedLine] = useState<string | null>(null);
  const schedule = useMemo(() => buildSchedule(visiblePayables, localDateStr()), [visiblePayables]);
  const scheduleSum = useMemo(() => scheduleTotal(schedule), [schedule]);

  const downloadSchedule = useCallback(() => {
    const blob = new Blob([scheduleToCsv(schedule)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `支払予定_${localDateStr()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [schedule]);

  /** 支払明細書PDF — 取引先へ渡す紙（取引先 × 支払期日で1枚） */
  const downloadStatement = useCallback(async (customerId: number, customerName: string, dueDate: string) => {
    try {
      const res = await payableApi.getStatementPdf(customerId, dueDate);
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `支払明細書_${customerName}_${dueDate}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('payables.statement.failed')));
    }
  }, [t]);

  const loadPayables = useCallback(async () => {
    const epoch = ++requestEpoch.current;
    setLoading(true);
    setLoadError(null);
    setPayables([]);
    setDisplayedQueryKey(null);
    try {
      const res = await payableApi.getPayables({
        status: statusFilter || undefined,
        dueFrom: dueFrom || undefined,
        dueTo: dueTo || undefined,
      });
      if (epoch !== requestEpoch.current) return;
      setPayables(res.data);
      setDisplayedQueryKey(queryKey);
    } catch (err) {
      if (epoch !== requestEpoch.current) return;
      setLoadError(getApiErrorMessage(err, t('payables.loadFailed')));
      setDisplayedQueryKey(queryKey);
    } finally {
      if (epoch === requestEpoch.current) setLoading(false);
    }
  }, [statusFilter, dueFrom, dueTo, queryKey, t]);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const res = await payableApi.getSummary();
      setSummary(res.data);
      setSummaryFailed(false);
    } catch {
      setSummary(null);
      setSummaryFailed(true);
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => { loadPayables(); }, [loadPayables]);
  useEffect(() => { loadSummary(); }, [loadSummary]);
  /**
   * 🔴 最高指示 111 ④「等齐再画」: 一覧・サマリー（根拠を失った買掛金の横幅を決める）・未記帳の検査の 3 つが
   * 全部返るまで、サマリー〜一覧を頁の形の骨架で出し、揃ったら一度で画く（LoadGate は一度真になったら以後は中身のまま）
   */
  const firstScreenSettled = !loading && displayedQueryKey === queryKey && !summaryLoading && unledgeredState !== 'loading';

  // 顧客名フィルタ（client-side）
  const filteredPayables = useMemo(() => {
    const q = customerText.trim();
    if (!q) return visiblePayables;
    return visiblePayables.filter(p => p.customerName?.includes(q));
  }, [visiblePayables, customerText]);

  // ---- 支払履歴 ----
  const [payments, setPayments] = useState<PayablePayment[]>([]);
  const [paymentsFailed, setPaymentsFailed] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [returnPayoutEventId, setReturnPayoutEventId] = useState<number | null>(null);
  const [voidTarget, setVoidTarget] = useState<PayablePayment | null>(null);
  const [voiding, setVoiding] = useState(false);

  const loadPayments = useCallback(async (): Promise<boolean> => {
    try {
      const res = await payableApi.getPayments();
      setPayments(res.data);
      setPaymentsFailed(false);
      return true;
    } catch {
      // 今の行は消さない。読めていないのに「0 件」と言わない
      setPaymentsFailed(true);
      return false;
    }
  }, []);

  useEffect(() => { loadPayments(); }, [loadPayments]);

  const handleVoidPayment = useCallback(async () => {
    if (!voidTarget || voiding) return;
    if (voidTarget.cashFactImmutable) {
      toast.error(t('payables.void.cashImmutable'));
      setVoidTarget(null);
      return;
    }
    setVoiding(true);
    try {
      await payableApi.voidPayment(voidTarget.id);
      toast.success(t('payables.void.success', { amount: yen(voidTarget.amount) }));
      setVoidTarget(null);
      loadPayments();
      loadPayables();
      loadSummary();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('payables.void.failed')));
    } finally {
      setVoiding(false);
    }
  }, [voidTarget, voiding, loadPayments, loadPayables, loadSummary, t]);

  // ---- 支払登録モーダル ----
  const [modalOpen, setModalOpen] = useState(false);
  const [openPayables, setOpenPayables] = useState<Payable[]>([]);
  const [openPayablesFailed, setOpenPayablesFailed] = useState(false);
  const [openPayablesLoading, setOpenPayablesLoading] = useState(false);
  const openPayablesRequest = useRef(0);
  const loadOpenPayables = useCallback(async () => {
    // フィルタに依存しない全量から未払/一部支払を取得。
    // P1: 元伝票が作廃・削除された「幽霊行」はここで落とす。残すと、おまかせ充当
    // （期日の古い順）で幽霊が先に食い、正しく切り直した伝票を払ったつもりの金が
    // 根拠の無い債務に消える。
    const request = ++openPayablesRequest.current;
    setOpenPayablesLoading(true);
    setOpenPayablesFailed(false);
    try {
      const res = await payableApi.getPayables();
      if (request !== openPayablesRequest.current) return;
      setOpenPayables(selectPayableTargets(res.data));
    } catch {
      if (request !== openPayablesRequest.current) return;
      // 読めないのを「未払いなし」と見せない（理由を言って再読み込みを出す）
      setOpenPayables([]);
      setOpenPayablesFailed(true);
    } finally {
      if (request === openPayablesRequest.current) setOpenPayablesLoading(false);
    }
  }, []);
  const [payCustomerId, setPayCustomerId] = useState<number | ''>('');
  const [payDate, setPayDate] = useState(localDateStr());
  const [payDateError, setPayDateError] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'TRANSFER'>('CASH');
  // 振込先（BOARD #42・V127）: 5 欄とも必須。同じ客の 2 回目は前回の振込先を初期値に（大王 2026-09-27「可改」）
  const [payTransfer, setPayTransfer] = useState<TransferAccountForm>(EMPTY_TRANSFER_ACCOUNT);
  /** 前回の振込先を入れたときの、その支払日（「前回の振込先を入れました」の案内に出す）。入れていなければ null */
  const [payTransferPrefilledFrom, setPayTransferPrefilledFrom] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [payUsePrepaid, setPayUsePrepaid] = useState(false);
  const [payCashConfirmationAmount, setPayCashConfirmationAmount] = useState('');
  const [payCashDelivered, setPayCashDelivered] = useState(false);
  const [payCashPin, setPayCashPin] = useState('');
  const [allocMode, setAllocMode] = useState<'auto' | 'manual'>('auto');
  const [allocInputs, setAllocInputs] = useState<Record<number, string>>({});
  // 手動へ切り替えた人に、押せない理由と出口を見せる（弹窗は 1280×800 だと折り返しの下に隠れる・実測）
  const allocSectionRef = useRef<HTMLDivElement>(null);
  const manualBlocked = modalOpen && allocMode === 'manual' && (openPayablesLoading || openPayablesFailed);
  useEffect(() => {
    if (manualBlocked) allocSectionRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [manualBlocked]);
  // 押した出口の釦は消えるので、光標は充当方法の枠へ移す（弹窗の外へ落とさない）
  const switchToAutoAllocation = () => {
    allocSectionRef.current?.focus();
    setAllocMode('auto');
  };
  const [paySaving, setPaySaving] = useState(false);
  const [payCashOutcomeUncertain, setPayCashOutcomeUncertain] = useState(false);
  const [payCashCommandRecorded, setPayCashCommandRecorded] = useState(false);
  const [payCashSafetyMessage, setPayCashSafetyMessage] = useState<string | null>(null);
  useCashCommandOutcomeGuard(payCashOutcomeUncertain);

  // 振込で客を選んだら、前回の振込先を初期値に（直せる）。客を替えたら入れ直す（別の客の口座を残さない）
  useEffect(() => {
    if (!modalOpen || payMethod !== 'TRANSFER' || payCustomerId === '') return;
    let alive = true;
    setPayTransfer(EMPTY_TRANSFER_ACCOUNT);
    setPayTransferPrefilledFrom(null);
    payableApi.getLastTransferAccount(payCustomerId)
      .then(res => {
        if (!alive || !res.data) return;
        setPayTransfer(transferAccountFromLast(res.data));
        setPayTransferPrefilledFrom(res.data.paymentDate ?? '');
      })
      // 取れなければ空の欄のまま（打てば払える）
      .catch(() => {});
    return () => { alive = false; };
  }, [modalOpen, payMethod, payCustomerId]);
  /** 予定表の行から開いたときの、その期日ぶんの額（全額チェックの基準の1つ） */
  const [payPreset, setPayPreset] = useState<number | null>(null);
  /** 全額でない額を一度確認したか（オーナー運用は必ず全額） */
  const [payAmountAcked, setPayAmountAcked] = useState(false);

  const openPaymentModal = useCallback(async (preset?: { customerId: number; amount: number }) => {
    discardDraft();
    setPayPreset(preset?.amount ?? null);
    setPayAmountAcked(false);
    setPayCustomerId(preset?.customerId ?? '');
    setPayDate(localDateStr());
    // 月結の支払は銀行振込が通常（オーナー確認）。予定表から開いたときは振込を既定にする
    setPayMethod(preset ? 'TRANSFER' : 'CASH');
    setPayTransfer(EMPTY_TRANSFER_ACCOUNT);
    setPayTransferPrefilledFrom(null);
    setPayAmount(preset ? String(preset.amount) : '');
    setPayNote('');
    setPayUsePrepaid(false);
    setPayCashConfirmationAmount('');
    setPayCashDelivered(false);
    setPayCashPin('');
    setAllocMode('auto');
    setAllocInputs({});
    setPayCashOutcomeUncertain(false);
    setPayCashCommandRecorded(false);
    setPayCashSafetyMessage(null);
    setModalOpen(true);
    await loadOpenPayables();
  }, [discardDraft, loadOpenPayables]);

  const closePaymentModal = useCallback(() => {
    if (paySaving || payCashOutcomeUncertain) return;
    discardDraft();
    setModalOpen(false);
  }, [discardDraft, payCashOutcomeUncertain, paySaving]);

  // モーダル用: 未払残がある顧客の distinct リスト
  const modalCustomers = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of openPayables) {
      if (!map.has(p.customerId)) map.set(p.customerId, p.customerName);
    }
    // 予定の「この分を支払う」で決まった顧客は、未払いの一覧が読めなくても欄に名前を出す（空欄に見せたまま送らせない）
    if (payCustomerId !== '' && !map.has(payCustomerId)) {
      const known = payables.find(p => p.customerId === payCustomerId);
      if (known) map.set(known.customerId, known.customerName);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [openPayables, payCustomerId, payables]);

  // 選択顧客の未払/一部支払（期日昇順）
  const customerOpenPayables = useMemo(() => {
    if (payCustomerId === '') return [];
    return openPayables
      .filter(p => p.customerId === payCustomerId)
      .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  }, [openPayables, payCustomerId]);

  const payAmountNum = parsePositiveYen(payAmount) ?? 0;
  const payCashConfirmationNum = parsePositiveYen(payCashConfirmationAmount);
  const cashConfirmationMatches = payCashConfirmationNum !== null
    && Number.isSafeInteger(payCashConfirmationNum)
    && payCashConfirmationNum === payAmountNum;
  const payCashDraftLocked = payMethod === 'CASH'
    && (payCashOutcomeUncertain || payCashCommandRecorded);
  const payBusinessFieldsLocked = paySaving || payCashDraftLocked;

  /** 選択顧客の未払残高（全期日の合計）— 「全額」の基準 */
  const customerRemaining = useMemo(
    () => customerOpenPayables.reduce((s, p) => s + (p.remaining ?? 0), 0),
    [customerOpenPayables]
  );

  // オーナー運用は「必ず全額」。一致しない額はほぼ打ち間違いなので、一度見せて確認させる
  const amountCheck = useMemo(
    () => checkFullPayment(payAmountNum, customerRemaining, payPreset ?? undefined),
    [payAmountNum, customerRemaining, payPreset]
  );
  const amountWarning = amountCheck.warning
    ? payAmountNum > customerRemaining
      ? t('payables.payment.overAmount', { balance: yen(customerRemaining), difference: yen(payAmountNum - customerRemaining) })
      : t('payables.payment.shortAmount', { balance: yen(customerRemaining), difference: yen(customerRemaining - payAmountNum) })
    : null;

  // 前払プール: 「前払残高を使用」時は 支払金額 + 前払残高 まで充当可能
  const prepaidPool = payUsePrepaid ? (summary?.prepaidTotal ?? 0) : 0;

  // 手動充当バリデーション
  const allocValidation = useMemo(() => {
    if (allocMode !== 'manual') return null;
    return validateAllocations(
      payAmountNum,
      customerOpenPayables.map(p => ({
        payableId: p.id,
        remaining: p.remaining,
        input: allocInputs[p.id] ?? '',
      })),
      prepaidPool,
      t('payables.payment.amount'),
      {
        invalidNumber: t('receivables.allocation.invalidNumber'),
        nonNegative: t('receivables.allocation.nonNegative'),
        integer: t('receivables.allocation.integer'),
        overBalance: t('receivables.allocation.overBalance'),
        overCap: (label) => t('receivables.allocation.overCap', { label }),
        overCapWithPrepaid: (label) => t('receivables.allocation.overCapWithPrepaid', { label }),
      }
    );
  }, [allocMode, payAmountNum, customerOpenPayables, allocInputs, prepaidPool, t]);

  const canSubmitPayment =
    payCustomerId !== '' &&
    payAmountNum > 0 &&
    !paySaving &&
    // 支払日の字が読めないと欄は直前の有効値のまま。そのまま送ると古い日付で金が動く
    !payDateError &&
    !payCashCommandRecorded &&
    (payMethod !== 'CASH' || cashOperatorKnown) &&
    (payMethod !== 'TRANSFER' || transferAccountProblems(payTransfer).length === 0) &&
    // 一覧が読めないと手動の内訳は空に見え、そのまま送ると全額が前払いへ化ける（大王 11-07。おまかせは後端が充当するので止めない）
    (allocMode === 'auto' || (!openPayablesLoading && !openPayablesFailed && (allocValidation?.valid ?? false))) &&
    (!amountCheck.needsConfirm || payAmountAcked) &&
    (payMethod !== 'CASH' || (
      (canRecordCashPayable || payCashOutcomeUncertain) &&
      cashConfirmationMatches &&
      payCashDelivered &&
      payCashPin.length === 4
    ));

  const handleCreatePayment = useCallback(async () => {
    if (payCustomerId === '') { toast.error(t('payables.payment.selectCustomerError')); return; }
    if (payAmountNum <= 0) { toast.error(t('payables.payment.amountError')); return; }
    if (payMethod === 'TRANSFER' && transferAccountProblems(payTransfer).length > 0) {
      toast.error(t('payables.payment.transferError'));
      return;
    }
    if (payMethod === 'CASH') {
      if (!canRecordCashPayable && !payCashOutcomeUncertain) {
        toast.error(t('payables.payment.cashUnavailable'));
        return;
      }
      if (!cashConfirmationMatches || payCashConfirmationNum === null) {
        toast.error(t('payables.payment.cashAmountMismatch'));
        return;
      }
      if (!payCashDelivered) {
        toast.error(t('payables.payment.cashDeliveryRequired'));
        return;
      }
      if (!cashOperatorKnown) {
        toast.error(t('payables.payment.operatorMissing'));
        return;
      }
      if (payCashPin.length !== 4) {
        toast.error(t('payables.payment.pinError'));
        return;
      }
    }
    if (amountCheck.needsConfirm && !payAmountAcked) {
      toast.error(t('payables.payment.confirmAmount'));
      return;
    }
    // 後端契約: allocations キー無し（undefined）→ 期日の古い順に自動充当。
    //           allocations あり（空配列 [] を含む）→ 明示プラン（[] = 充当なし、余り → 前払）。
    // おまかせ: キーを送らない / 手動: 空でも必ず配列を送る。
    let allocations: { payableId: number; amount: number }[] | undefined;
    if (allocMode === 'manual') {
      if (!allocValidation?.valid) { toast.error(t('payables.payment.checkAllocation')); return; }
      allocations = customerOpenPayables
        .map(p => ({ payableId: p.id, amount: parseInt(toHalfWidthNum(allocInputs[p.id] ?? ''), 10) || 0 }))
        .filter(a => a.amount > 0);
    }
    setPaySaving(true);
    setPayCashSafetyMessage(null);
    let cashRecorded = false;
    try {
      const request: CreatePayablePaymentRequest = {
        customerId: payCustomerId,
        paymentDate: payDate,
        method: payMethod,
        ...(payMethod === 'TRANSFER' ? transferAccountRequest(payTransfer) : {}),
        amount: payAmountNum,
        note: payNote.trim() || undefined,
        usePrepaid: payUsePrepaid || undefined,
        allocations,
        ...(payMethod === 'CASH' && payCashConfirmationNum !== null
          ? {
              cashHandover: {
                confirmationAmount: payCashConfirmationNum,
                handoverState: 'CASH_DELIVERED' as const,
                pin: payCashPin.trim(),
              },
            }
          : {}),
      };
      const res = payMethod === 'CASH'
        ? await payableApi.createPayment(request, getKey())
        : await payableApi.createPayment(request);
      if (payMethod === 'CASH') {
        cashRecorded = true;
        markSucceeded();
        setPayCashCommandRecorded(true);
        setPayCashOutcomeUncertain(false);
        setPayCashPin('');
      }
      const prepaidAdded = res.data?.prepaidAdded || 0;
      toast.success(res.data.cashCommandDisposition === 'REPLAYED_SNAPSHOT'
        ? t('cashBusiness.replayed')
        : prepaidAdded > 0
          ? t('payables.payment.savedWithPrepaid', { amount: yen(prepaidAdded) })
          : t('payables.payment.saved')
      );
      void loadPayables();
      void loadSummary();
      if (payMethod === 'CASH') {
        const [paymentsRefreshed, workspaceRefreshed] = await Promise.all([
          loadPayments(),
          refetchCashContext(),
        ]);
        if (!paymentsRefreshed || !workspaceRefreshed) {
          setPayCashSafetyMessage(
            t('payables.payment.refreshAfterCashFailed'),
          );
          return;
        }
      } else {
        void loadPayments();
      }
      setModalOpen(false);
    } catch (err) {
      if (payMethod === 'CASH') {
        setPayCashPin('');
        if (cashRecorded) {
          const message = t('payables.payment.refreshAfterCashFailed');
          setPayCashSafetyMessage(message);
          toast.error(message);
          return;
        }
        if (isCashCommandOutcomeUncertain(err)) {
          setPayCashOutcomeUncertain(true);
          const message = t('payables.payment.uncertain');
          setPayCashSafetyMessage(message);
          toast.error(message);
          return;
        }
      }
      toast.error(getApiErrorMessage(err, t('payables.payment.saveFailed')));
    } finally {
      setPaySaving(false);
    }
  }, [
    payCustomerId, payAmountNum, payMethod, payTransfer, payDate, payNote, payUsePrepaid,
    allocMode, allocValidation, customerOpenPayables, allocInputs,
    amountCheck, payAmountAcked,
    canRecordCashPayable, cashConfirmationMatches, payCashConfirmationNum,
    payCashDelivered, payCashPin, getKey, markSucceeded, cashOperatorKnown,
    payCashOutcomeUncertain,
    loadPayables, loadSummary, loadPayments, refetchCashContext, t,
  ]);

  // ========== Render ==========

  const headerActions = (
    <>
      {viewMode === 'schedule' && schedule.length > 0 && (
        <button
          onClick={downloadSchedule}
          title={t('payables.export.hint')}
          className="system-action px-3 py-2.5 rounded-xl text-sm font-semibold border border-line text-content-secondary hover:bg-surface-hover transition-colors md:min-h-[44px] max-md:min-h-touch"
        >
          CSV
        </button>
      )}
      <button
        onClick={() => openPaymentModal()}
        className="system-action px-4 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors md:min-h-[44px] max-md:min-h-touch"
      >
        {t('payables.payment.title')}
      </button>
    </>
  );

  return (
    <div className="system-page" data-system-page="PayablesPage">
      <PageHeader title={t('payables.title')} actions={headerActions} />
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1400px]">
      {/* 表示の切替 — 締めるときは予定表、1枚ずつ追うときは伝票別 */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {([
          { v: 'schedule' as const, label: t('payables.view.schedule'), hint: t('payables.view.scheduleHint') },
          { v: 'slips' as const, label: t('payables.view.slips'), hint: t('payables.view.slipsHint') },
          { v: 'bank' as const, label: t('payables.view.bank'), hint: t('payables.view.bankHint') },
        ]).map((t) => (
          <button
            key={t.v}
            type="button"
            onClick={() => setViewMode(t.v)}
            title={t.hint}
            className={`system-action px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              viewMode === t.v
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-line bg-surface-card text-content-secondary hover:bg-surface-hover'
            }`}
          >
            {t.label}
          </button>
        ))}
        {viewMode === 'schedule' && schedule.length > 0 && (
          <span className="system-caption ml-auto text-xs text-content-secondary">
            {t('payables.schedule.total')} <span className="system-number font-bold text-content tabular-nums">{yen(scheduleSum)}</span>
          </span>
        )}
      </div>

      {viewMode === 'bank' && <BankReconciliationPanel />}

      {viewMode !== 'bank' && <>

      <LoadGate settled={firstScreenSettled} skeleton={<PayablesTopSkeleton />} testId="payables-top-skeleton">
      {/* ===== サマリーカード ===== */}
      {summary === null && loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-2">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 rounded-xl" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-2">
          <SummaryCard label={t('payables.status.unpaid')} count={summary?.unpaidCount ?? 0} amount={summary?.unpaidAmount ?? 0} unknown={summaryFailed && !summary} />
          <SummaryCard label={t('payables.status.partial')} count={summary?.partialCount ?? 0} amount={summary?.partialAmount ?? 0} unknown={summaryFailed && !summary} />
          <SummaryCard label={t('payables.kpi.overdue')} count={summary?.overdueCount ?? 0} amount={summary?.overdueAmount ?? 0} accent="red" unknown={summaryFailed && !summary} />
          <SummaryCard label={t('payables.kpi.dueToday')} count={summary?.dueTodayCount ?? 0} amount={summary?.dueTodayAmount ?? 0} accent="amber" unknown={summaryFailed && !summary} />
        </div>
      )}
      <div className="system-caption text-xs text-content-tertiary mb-4 text-right">
        {t('payables.kpi.prepaid')}{t('common.colon')}<span className="system-number tabular-nums font-medium">{summaryFailed && !summary ? <UnknownValue prefix="¥" /> : yen(summary?.prepaidTotal)}</span>
      </div>

      {/*
        警告の場所（最高指示 111）: 支払・取消の後にサマリーを読み直すので、根拠を失った買掛金の告知が後から出たり消えたりし得る。
        1 枠を常に取り、読み直し中は「確認中…」、返ったら警告か「問題なし」へ同じ場所で置き換える（下のフィルタ・一覧を動かさない）
      */}
      <LoadNoticeSlot loading={summaryLoading} className="mb-4" testId="payables-notice-slot">
      {summaryFailed && (
        <LoadCheckFailed message={t('payables.summaryFailed')} onRetry={() => { void loadSummary(); }} testId="payables-summary-failed" />
      )}
      {unledgeredState === 'failed' && (
        <LoadCheckFailed message={t('payables.unledgeredFailed')} onRetry={loadUnledgered} testId="payables-unledgered-failed" />
      )}
      {/* P1: 根拠を失った買掛金の告知。ここが「消えた金に気づける場所」 */}
      {(summary?.detachedCount ?? 0) > 0 && (
        <div data-no-jump="reserved" className="rounded-xl border border-red-500/40 bg-red-500/10 p-3" role="alert">
          <div className="text-sm font-semibold accent-red">
            {t('payables.detached.title', { count: summary?.detachedCount ?? 0 })}
          </div>
          <div className="system-caption system-number mt-1 text-xs text-content-secondary tabular-nums">
            {t('payables.detached.amounts', { remaining: yen(summary?.detachedAmount), paid: yen(summary?.detachedPaidAmount) })}
          </div>
          <div className="system-caption mt-1 text-xs text-content-secondary">
            {t('payables.detached.hint')}
          </div>
        </div>
      )}

      {/* 印刷済み・未記帳の非現金仕入 — 記入するまで買掛金がこの世に存在しない伝票たち。
          出納帳統計区にしか出ていなかった提醒を、債務の発生地であるこの画面に常駐させる（F-04） */}
      {unledgeredNonCash.length > 0 && (
        <div data-no-jump="reserved" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3" role="alert">
          <div className="text-sm font-semibold text-amber-600 dark:text-amber-400">
            {t('payables.unledgered.title', { count: unledgeredNonCash.length, amount: yen(unledgeredNonCash.reduce((n, r) => n + (r.totalAmount ?? 0), 0)) })}
          </div>
          <div className="system-caption mt-1 text-xs text-content-secondary">
            {t('payables.unledgered.hint')}
            {unledgeredNonCash.slice(0, 6).map((r) => (
              <button
                key={r.slipId}
                onClick={() => navigate(pendingSlipHref(r))}
                className="system-action ml-1.5 underline text-amber-700 dark:text-amber-300 hover:no-underline"
              >
                No.{r.slipNo}
              </button>
            ))}
            {unledgeredNonCash.length > 6 && <span className="ml-1">{t('payables.unledgered.more', { count: unledgeredNonCash.length - 6 })}</span>}
          </div>
        </div>
      )}
      </LoadNoticeSlot>
      </LoadGate>

      {/* ===== フィルタ ===== */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="system-panel flex items-center bg-surface-card border border-line rounded-lg overflow-hidden">
          {statusChips.map(chip => (
            <button
              key={chip.value}
              onClick={() => setStatusFilter(chip.value)}
              className={`system-action px-3 py-1.5 text-sm font-medium transition-colors min-h-[36px] ${
                statusFilter === chip.value
                  ? 'bg-blue-600 text-white'
                  : 'text-content-secondary hover:bg-surface-hover'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={customerText}
          onChange={e => setCustomerText(e.target.value)}
          className="system-field border border-line rounded-lg px-3 py-1.5 text-sm bg-surface-input text-content    min-h-[36px] w-40"
          placeholder={t('payables.filter.customer')}
          aria-label={t('payables.filter.customer')}
        />
        <DateField kind="range" allowOpen from={dueFrom} to={dueTo} className="h-10 max-md:h-auto"
          ariaLabelFrom={t('payables.filter.dueFrom')} ariaLabelTo={t('payables.filter.dueTo')}
          onChange={r => { setDueFrom(r.from); setDueTo(r.to); }} />
      </div>

      {/* ===== 一覧 =====（上のサマリーと同じ条件で一度に画く・最高指示 111 ④） */}
      <LoadGate settled={firstScreenSettled} skeleton={<PayablesListSkeleton />} testId="payables-list-skeleton">
      <FloatingNotice>{loadError && visiblePayables.length > 0 && (
        <div data-no-jump="float" role="alert" className="system-panel mb-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4">
          <p className="text-sm font-semibold accent-red">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadPayables()}
            className="system-action mt-3 min-h-touch rounded-lg border border-line bg-surface-card px-4 text-sm font-semibold text-content-secondary hover:bg-surface-hover"
          >
            {t('common.retry')}
          </button>
        </div>
      )}</FloatingNotice>
      {loadError && visiblePayables.length === 0 ? (
        <LoadFailedPanel className="system-panel rounded-xl bg-surface-card" testId="payables-load-failed" message={loadError} onRetry={() => void loadPayables()} />
      ) : (loading || displayedQueryKey !== queryKey) && visiblePayables.length === 0 ? (
        <PayablesListRowsSkeleton />
      ) : filteredPayables.length === 0 ? (
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line py-16 text-center">
          <svg className="w-16 h-16 text-content-tertiary mx-auto mb-4" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 0 1-1.043 3.296 3.745 3.745 0 0 1-3.296 1.043A3.745 3.745 0 0 1 12 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 0 1-3.296-1.043 3.745 3.745 0 0 1-1.043-3.296A3.745 3.745 0 0 1 3 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 0 1 1.043-3.296 3.746 3.746 0 0 1 3.296-1.043A3.746 3.746 0 0 1 12 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 0 1 3.296 1.043 3.745 3.745 0 0 1 1.043 3.296A3.745 3.745 0 0 1 21 12Z" />
          </svg>
          <h3 className="text-lg font-medium text-content-secondary mb-2">{t('payables.empty')}</h3>
          <p className="text-sm text-content-tertiary">{t('payables.emptyHint')}</p>
        </div>
      ) : viewMode === 'schedule' ? (
        /* ===== 支払予定表: 取引先 × 期日 =====
           締日が来たときに見る一枚。伝票1枚=1行の一覧では取引先ごとの合計を
           目で足すことになり、紙より遅い。 */
        <div className="space-y-4">
          {schedule.length === 0 ? (
            <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line py-12 text-center">
              <p className="text-sm text-content-secondary">{t('payables.schedule.empty')}</p>
              <p className="system-note text-xs text-content-tertiary mt-1">
                {t('payables.schedule.emptyHint')}
              </p>
            </div>
          ) : (
            schedule.map((g) => (
              <div key={g.dueDate || 'none'} className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
                <div className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-line ${g.overdue ? 'accent-red-bg' : 'bg-surface-alt'}`}>
                  <div className="flex items-center gap-2">
                    <span className={`text-sm font-bold ${g.overdue ? 'accent-red' : 'text-content'}`}>
                      {t('payables.schedule.dueDate', { date: g.dueDate || t('payables.schedule.noDueDate') })}
                    </span>
                    {g.overdue && (
                      <span className="system-caption text-[11px] font-semibold accent-red px-2 py-0.5 rounded-full border accent-red-border">
                        {t('payables.kpi.overdue')}
                      </span>
                    )}
                  </div>
                  <span className="system-number text-sm font-bold text-content tabular-nums">{yen(g.remaining)}</span>
                </div>
                <div className="divide-y divide-line">
                  {g.lines.map((line) => {
                    const key = `${line.dueDate}#${line.customerId}`;
                    const open = expandedLine === key;
                    return (
                      <div key={key}>
                        <div className="system-payable-line px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setExpandedLine(open ? null : key)}
                            className="system-action flex-1 min-w-0 text-left group"
                          >
                            <span className="block text-sm font-semibold text-content truncate">
                              {line.customerName}
                            </span>
                            <span className="system-caption block text-xs text-content-tertiary">
                              {t('payables.count.entries', { count: line.items.length })}
                              {line.amount !== line.remaining && t('payables.schedule.billedPaid', { billed: yen(line.amount), paid: yen(line.amount - line.remaining) })}
                              {line.hasVoidedSlip && (
                                <span className="ml-2 accent-red font-semibold">
                                  {t('payables.schedule.detachedExcluded', { amount: yen(line.detachedRemaining) })}
                                </span>
                              )}
                              <span className="ml-2 opacity-60 group-hover:opacity-100">{open ? t('payables.schedule.closeDetail') : t('payables.schedule.viewDetail')}</span>
                            </span>
                          </button>
                          <span className="system-number text-base font-bold text-content tabular-nums shrink-0">
                            {yen(line.remaining)}
                          </span>
                          {line.dueDate && (
                            <button
                              type="button"
                              onClick={() => downloadStatement(line.customerId, line.customerName, line.dueDate)}
                              className="system-action shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border border-line text-content-secondary hover:bg-surface-hover transition-colors"
                              title={t('payables.statement.hint')}
                            >
                              {t('payables.statement.button')}
                            </button>
                          )}
                          {/*
                            渡すのは payableRemaining（＝元伝票が生きている分だけ）。
                            remaining をそのまま渡すと、後端は幽霊行に配分できないので
                            差額がまるごと前払残高に化ける。エラーも通知も出ないまま金が
                            消えるので、画面側の額を後端の配分口径に合わせる。
                          */}
                          {(role === 'ADMIN' || role === 'OPERATOR') && line.payableRemaining > 0 && (
                            <button
                              type="button"
                              onClick={() => openPaymentModal({ customerId: line.customerId, amount: line.payableRemaining })}
                              className="system-action shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                              title={line.hasVoidedSlip
                                ? t('payables.schedule.detachedPaymentHint', { detached: yen(line.detachedRemaining), amount: yen(line.payableRemaining) })
                                : undefined}
                            >
                              {line.hasVoidedSlip ? t('payables.schedule.payAmount', { amount: yen(line.payableRemaining) }) : t('payables.schedule.payThis')}
                            </button>
                          )}
                        </div>
                        {open && (
                          <div className="system-data-region px-4 pb-3 overflow-x-auto">
                            <table className="system-table w-full text-xs min-w-[420px]">
                              <thead>
                                <tr className="text-content-tertiary">
                                  <th className="text-left font-medium py-1">{t('payables.table.slipNo')}</th>
                                  <th className="text-left font-medium py-1">{t('payables.table.due')}</th>
                                  <th className="text-right font-medium py-1">{t('payables.table.billed')}</th>
                                  <th className="text-right font-medium py-1">{t('payables.table.balance')}</th>
                                  <th className="text-left font-medium py-1 pl-3">{t('payables.table.status')}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {line.items.map((it) => (
                                  <tr key={it.id} className="border-t border-line">
                                    <td className="py-1.5 font-mono text-content">{it.slipNo}</td>
                                    <td className="py-1.5 text-content-secondary">{it.dueDate}</td>
                                    <td className="system-number py-1.5 text-right text-content-secondary tabular-nums">{yen(it.amount)}</td>
                                    <td className="system-number py-1.5 text-right text-content font-semibold tabular-nums">{yen(it.remaining)}</td>
                                    <td className="py-1.5 pl-3"><PayableStatusBadge status={it.status} /></td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="system-panel hidden md:block bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
            <table className="system-table w-full text-sm">
              <thead>
                <tr className="bg-surface-alt border-b border-line">
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.table.slipNo')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.table.customer')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.table.due')}</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold text-content-secondary">{t('payables.table.amount')}</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold text-content-secondary">{t('payables.table.paid')}</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold text-content-secondary">{t('payables.table.balance')}</th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary">{t('payables.table.status')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayables.map(p => {
                  const detached = isDetachedPayable(p);
                  return (
                    <tr
                      key={p.id}
                      className={`border-b border-line transition-colors ${
                        detached
                          ? 'bg-red-500/15 hover:bg-red-500/20'
                          : p.overdue
                            ? 'bg-red-500/5 hover:bg-red-500/10'
                            : 'hover:bg-surface-hover'
                      }`}
                    >
                      <td className="px-3 py-2 font-mono text-content">
                        <span className="inline-flex items-center gap-1.5 flex-wrap">
                          {p.slipNo}
                          {detached && <Badge variant="red" size="sm">{t('payables.badge.detached')}</Badge>}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-medium text-content">{p.customerName}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex items-center gap-1.5 ${p.overdue ? 'accent-red font-medium' : 'text-content-secondary'}`}>
                          {p.dueDate}
                          {p.overdue && <Badge variant="red" size="sm">{t('payables.badge.overdue')}</Badge>}
                        </span>
                      </td>
                      <td className="system-number px-3 py-2 text-right tabular-nums text-content">{yen(p.amount)}</td>
                      <td className="system-number px-3 py-2 text-right tabular-nums text-content-secondary">{yen(p.paidAmount)}</td>
                      <td className="system-number px-3 py-2 text-right tabular-nums font-medium text-content">{yen(p.remaining)}</td>
                      <td className="px-3 py-2 text-center"><PayableStatusBadge status={p.status} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2">
            {filteredPayables.map(p => {
              const detached = isDetachedPayable(p);
              return (
                <div
                  key={p.id}
                  className={`bg-surface-card rounded-xl border p-3 space-y-1 ${
                    detached
                      ? 'border-red-500/60 bg-red-500/10'
                      : p.overdue
                        ? 'border-red-500/40 bg-red-500/5'
                        : 'border-line'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-content text-sm">{p.customerName}</span>
                    <span className="system-number text-sm font-bold tabular-nums text-content">{yen(p.remaining)}</span>
                  </div>
                  <div className="system-caption flex items-center gap-2 text-xs flex-wrap">
                    <span className="font-mono text-content-secondary">No.{p.slipNo}</span>
                    <span className={p.overdue ? 'accent-red font-medium' : 'text-content-secondary'}>
                      {t('payables.schedule.dueDate', { date: p.dueDate })}
                    </span>
                    {detached && <Badge variant="red" size="sm">{t('payables.badge.detached')}</Badge>}
                    {p.overdue && <Badge variant="red" size="sm">{t('payables.badge.overdue')}</Badge>}
                    <PayableStatusBadge status={p.status} />
                  </div>
                  <div className="system-caption system-number flex items-center gap-3 text-xs text-content-tertiary tabular-nums">
                    <span>{t('payables.mobile.amount', { amount: yen(p.amount) })}</span>
                    <span>{t('payables.mobile.paid', { amount: yen(p.paidAmount) })}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* ===== 支払履歴（折りたたみ） ===== */}
      <div className="system-panel mt-6 bg-surface-card rounded-xl border border-line overflow-hidden">
        <button
          onClick={() => setHistoryOpen(o => !o)}
          className="system-action w-full px-4 py-3 flex items-center justify-between text-left hover:bg-surface-hover transition-colors md:min-h-[44px] max-md:min-h-touch"
          aria-expanded={historyOpen}
        >
          <h3 className="system-section-title text-sm font-bold text-content">{t('payables.history.title')}</h3>
          <span className="system-caption flex items-center gap-2 text-xs text-content-secondary">
            {paymentsFailed && payments.length === 0 ? <UnknownValue className="text-right" /> : t('payables.count.entries', { count: payments.length })}
            <svg
              className={`w-4 h-4 transition-transform ${historyOpen ? 'rotate-180' : ''}`}
              fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
            </svg>
          </span>
        </button>
        <StaleNotice show={historyOpen && paymentsFailed && payments.length > 0} onRetry={() => { void loadPayments(); }} testId="payables-history-stale" />
        {historyOpen && (
          paymentsFailed && payments.length === 0 ? (
            <LoadFailedPanel className="border-t border-line" testId="payables-history-load-failed" onRetry={() => { void loadPayments(); }} />
          ) : payments.length === 0 ? (
            <div className="py-8 text-center border-t border-line">
              <p className="text-content-secondary text-sm">{t('payables.history.empty')}</p>
            </div>
          ) : (
            <div className="system-data-region border-t border-line overflow-x-auto">
              <table className="system-table w-full text-sm min-w-[720px]">
                <thead>
                  <tr className="bg-surface-alt border-b border-line">
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.history.date')}</th>
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.table.customer')}</th>
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.history.method')}</th>
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.history.bank')}</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold text-content-secondary">{t('payables.table.amount')}</th>
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.history.note')}</th>
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('payables.history.operator')}</th>
                    <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary">{t('payables.table.status')}</th>
                    <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary">{t('payables.history.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map(pm => {
                    const voided = pm.status === 'VOIDED';
                    return (
                      <tr key={pm.id} className={`border-b border-line ${voided ? 'opacity-60' : ''}`}>
                        <td className={`px-3 py-2 text-xs text-content-secondary ${voided ? 'line-through' : ''}`}>{pm.paymentDate}</td>
                        <td className={`px-3 py-2 text-content ${voided ? 'line-through' : ''}`}>{pm.customerName}</td>
                        <td className={`px-3 py-2 text-xs text-content-secondary ${voided ? 'line-through' : ''}`}>
                          {pm.method === 'CASH' ? t('payables.method.cash') : t('payables.method.transfer')}
                        </td>
                        <td className={`px-3 py-2 text-xs text-content-secondary ${voided ? 'line-through' : ''}`}>{transferAccountText(pm) || '-'}</td>
                        <td className={`system-number px-3 py-2 text-right font-medium tabular-nums ${voided ? 'line-through text-content-tertiary' : 'text-content'}`}>
                          {yen(pm.amount)}
                        </td>
                        <td className={`px-3 py-2 text-xs text-content-secondary ${voided ? 'line-through' : ''}`}>{pm.note || '-'}</td>
                        <td className={`px-3 py-2 text-xs text-content-secondary ${voided ? 'line-through' : ''}`}>{pm.operatorName}</td>
                        <td className="px-3 py-2 text-center">
                          {voided
                            ? <Badge variant="red" size="sm">{t('payables.history.voided')}</Badge>
                            : <Badge variant="emerald" size="sm">{t('payables.history.active')}</Badge>}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {pm.cashFactImmutable ? (
                            <div className="flex flex-col items-center gap-2">
                              <Badge variant="blue" size="sm">
                                {pm.cashReturnEventId ? t('payables.history.cashReturned') : t('payables.history.cashRecorded')}
                              </Badge>
                              {pm.cashPayoutEventId != null && (
                                <button
                                  type="button"
                                  onClick={() => setReturnPayoutEventId(pm.cashPayoutEventId ?? null)}
                                  className="system-action min-h-10 rounded-lg border border-line bg-surface-alt px-3 text-xs font-semibold text-content hover:bg-surface-hover   "
                                >
                                  {t('payables.history.reviewCash')}
                                </button>
                              )}
                            </div>
                          ) : isAdmin && !voided ? (
                            <button
                              onClick={() => setVoidTarget(pm)}
                              className="system-action text-xs text-red-500 hover:text-red-600 hover:underline"
                            >
                              {t('payables.status.cancelled')}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
      </LoadGate>
      </>}

      {/* ===== 支払登録モーダル ===== */}
      <FloatingNotice testId="payables-open-targets-failed">
        {modalOpen && openPayablesFailed && allocMode === 'auto' && <LoadCheckFailed message={t('payables.payment.targetsFailed')} onRetry={() => { void loadOpenPayables(); }} />}
      </FloatingNotice>
      {modalOpen && (
        <div
          role="presentation"
          className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
          onClick={(e) => { if (e.target === e.currentTarget) closePaymentModal(); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('payables.payment.title')}
            className="system-panel bg-surface-card rounded-none md:rounded-2xl shadow-2xl w-full md:w-[600px] h-full md:h-auto md:max-h-[90vh] overflow-hidden flex flex-col"
          >
            {/* ヘッダー */}
            <div className="px-6 py-4 bg-surface-alt border-b border-line flex items-center justify-between shrink-0">
              <h3 className="text-lg font-bold text-content">{t('payables.payment.title')}</h3>
              <button
                onClick={closePaymentModal}
                disabled={paySaving || payCashOutcomeUncertain}
                className="system-action text-content-tertiary hover:text-content transition-colors"
                aria-label={t('payables.common.close')}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* 本体 */}
            <div className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="payables-customer" className="system-label text-xs text-content-secondary mb-1 block">{t('payables.payment.customerRequired')}</label>
                  <SelectField
                    id="payables-customer"
                    value={payCustomerId}
                    disabled={payBusinessFieldsLocked}
                    onChange={e => {
                      setPayCustomerId(e.target.value === '' ? '' : Number(e.target.value));
                      setAllocInputs({});
                      // 相手が変われば金額の意味も変わる。前の顧客で押した確認と、
                      // 前の顧客の期日ぶんの免除額をここで捨てないと、
                      // 「一度は必ず立ち止まらせる」が顧客をまたいだ瞬間に効かなくなる。
                      setPayAmountAcked(false);
                      setPayPreset(null);
                      // 現金の確認も支払先にひもづく。相手を変えたら、前の相手に対する
                      // 金額再入力・手渡し確認・PINを絶対に持ち越さない。
                      setPayCashConfirmationAmount('');
                      setPayCashDelivered(false);
                      setPayCashPin('');
                      discardDraft();
                    }}
                    className="system-field w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content    min-h-[44px]"
                  >
                    <option value="">{t('payables.payment.selectCustomer')}</option>
                    {modalCustomers.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </SelectField>
                </div>
                <div>
                  <label htmlFor="payables-date" className="system-label text-xs text-content-secondary mb-1 block">{t('payables.payment.date')}</label>
                  <DateField id="payables-date" size="l" full value={payDate} disabled={payBusinessFieldsLocked} onChange={setPayDate} onErrorChange={setPayDateError} />
                </div>
                <div>
                  <span className="system-caption text-xs text-content-secondary mb-1 block">{t('payables.history.method')}</span>
                  <div className="inline-flex rounded-lg border border-line overflow-hidden">
                    {(['CASH', 'TRANSFER'] as const).map(m => (
                      <button
                        key={m}
                        type="button"
                        disabled={payBusinessFieldsLocked}
                        onClick={() => {
                          setPayMethod(m);
                          setPayCashConfirmationAmount('');
                          setPayCashDelivered(false);
                          setPayCashPin('');
                          discardDraft();
                        }}
                        className={`system-action px-4 py-2 text-sm font-medium md:min-h-[44px] max-md:min-h-touch transition-colors ${
                          payMethod === m
                            ? 'bg-blue-600 text-white'
                            : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'
                        }`}
                      >
                        {m === 'CASH' ? t('payables.method.cash') : t('payables.method.transfer')}
                      </button>
                    ))}
                  </div>
                </div>
                {payMethod === 'TRANSFER' && (
                  <fieldset className="space-y-2" aria-label={t('payables.payment.transferTitle')}>
                    {payTransferPrefilledFrom !== null && (
                      <p className="rounded-md bg-emerald-500/10 px-2 py-1 text-xs text-emerald-700 dark:text-emerald-300" data-testid="transfer-prefilled">
                        {t('payables.payment.transferPrefilled', { date: payTransferPrefilledFrom })}
                      </p>
                    )}
                    {/* 支払日の下の狭い列に入るので、1 行に 2 欄まで（3 欄だと支店名・種別が切れた・実画面で確認） */}
                    <div className="grid grid-cols-2 gap-2">
                      {([['bankName', 'payables-bank', 'bankRequired', 'bankPlaceholder'],
                        ['bankBranch', 'payables-branch', 'branchRequired', 'branchPlaceholder']] as const).map(([field, id, label, ph]) => (
                        <div key={field} className="min-w-0">
                          <label htmlFor={id} className="system-label text-xs text-content-secondary mb-1 block">{t(`payables.payment.${label}`)}</label>
                          <input id={id} type="text" value={payTransfer[field]} disabled={payBusinessFieldsLocked}
                            onChange={e => setPayTransfer(f => ({ ...f, [field]: e.target.value }))}
                            className="system-field w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content min-h-[44px]"
                            placeholder={t(`payables.payment.${ph}`)} />
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2">
                      <div>
                        <label htmlFor="payables-account-type" className="system-label text-xs text-content-secondary mb-1 block">{t('payables.payment.accountTypeRequired')}</label>
                        <SelectField id="payables-account-type" value={payTransfer.accountType} disabled={payBusinessFieldsLocked}
                          onChange={e => setPayTransfer(f => ({ ...f, accountType: e.target.value as TransferAccountForm['accountType'] }))}
                          className="system-field w-full border border-line rounded-lg px-2 py-2 text-sm bg-surface-input text-content min-h-[44px]">
                          {ACCOUNT_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                        </SelectField>
                      </div>
                      <div className="min-w-0">
                        <label htmlFor="payables-account-number" className="system-label text-xs text-content-secondary mb-1 block">{t('payables.payment.accountNumberRequired')}</label>
                        <input id="payables-account-number" type="text" inputMode="numeric" value={payTransfer.accountNumber}
                          disabled={payBusinessFieldsLocked}
                          onChange={e => setPayTransfer(f => ({ ...f, accountNumber: e.target.value }))}
                          className="system-field w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content min-h-[44px] tabular-nums"
                          placeholder="1234567" />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="payables-account-holder" className="system-label text-xs text-content-secondary mb-1 block">{t('payables.payment.accountHolderRequired')}</label>
                      <input id="payables-account-holder" type="text" value={payTransfer.accountHolder}
                        disabled={payBusinessFieldsLocked}
                        onChange={e => setPayTransfer(f => ({ ...f, accountHolder: e.target.value }))}
                        className="system-field w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content min-h-[44px]"
                        placeholder={t('payables.payment.accountHolderPlaceholder')} />
                    </div>
                  </fieldset>
                )}
                <div>
                  <div className="flex items-baseline justify-between mb-1">
                    <label htmlFor="payables-amount" className="system-label text-xs text-content-secondary">{t('payables.payment.amountRequired')}</label>
                    {customerRemaining > 0 && (
                      <button
                        type="button"
                        disabled={payBusinessFieldsLocked}
                        onClick={() => {
                          setPayAmount(String(customerRemaining));
                          setPayAmountAcked(false);
                          setPayCashConfirmationAmount('');
                          setPayCashDelivered(false);
                          setPayCashPin('');
                          discardDraft();
                        }}
                        className="system-action text-xs font-semibold text-blue-600 hover:underline"
                      >
                        {t('payables.payment.fullAmount', { amount: yen(customerRemaining) })}
                      </button>
                    )}
                  </div>
                  <input
                    id="payables-amount"
                    type="text"
                    inputMode="numeric"
                    value={payAmount}
                    disabled={payBusinessFieldsLocked}
                    onChange={e => {
                      setPayAmount(toHalfWidthNum(e.target.value));
                      setPayAmountAcked(false);
                      setPayCashConfirmationAmount('');
                      setPayCashDelivered(false);
                      setPayCashPin('');
                      discardDraft();
                    }}
                    className="system-field system-number w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content text-right tabular-nums    min-h-[44px]"
                    placeholder="0"
                  />
                </div>
                <div className={payMethod === 'TRANSFER' ? '' : 'md:col-span-1'}>
                  <label htmlFor="payables-note" className="system-label text-xs text-content-secondary mb-1 block">{t('payables.history.note')}</label>
                  <input
                    id="payables-note"
                    type="text"
                    value={payNote}
                    disabled={payBusinessFieldsLocked}
                    onChange={e => setPayNote(e.target.value)}
                    className="system-field w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content    min-h-[44px]"
                    placeholder={t('payables.payment.notePlaceholder')}
                  />
                </div>
              </div>

              {/* 全額でない額は打ち間違いの可能性が高い。止めはしないが、一度確認させる */}
              {amountWarning && (
                <div className="rounded-lg border accent-amber-border accent-amber-bg px-3 py-2.5 space-y-2">
                  <p className="system-note text-xs accent-amber font-semibold">{amountWarning}</p>
                  <label className="system-label system-choice flex items-center gap-2 text-xs text-content cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={payAmountAcked}
                      disabled={payBusinessFieldsLocked}
                      onChange={e => setPayAmountAcked(e.target.checked)}
                      className="w-4 h-4 rounded border-line"
                    />
                    {t('payables.payment.amountAck')}
                  </label>
                </div>
              )}

              {payMethod === 'CASH' && (
                <section className="rounded-xl border border-line bg-surface-alt p-4 space-y-3" aria-label={t('payables.payment.cashHandover')}>
                  <div>
                    <h4 className="text-sm font-bold text-content">{t('payables.payment.cashHandover')}</h4>
                    <p className="system-note mt-1 text-xs leading-relaxed text-content-secondary">
                      {t('payables.payment.cashHandoverHint')}
                    </p>
                  </div>

                  <div className="system-caption rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs leading-relaxed text-content">
                    <strong>{t('payables.payment.signedInAs', { name: operatorName ?? t('payables.payment.unknownOperator') })}</strong>
                    <span className="mt-1 block text-content-secondary">
                      {t('payables.payment.operatorHint')}
                    </span>
                  </div>

                  <ReservedSlot heightClass="h-12">{payCashSafetyMessage && (
                    <div data-no-jump="reserved" role="alert" className={`system-caption rounded-lg border px-3 py-2 text-xs font-semibold ${
                      payCashOutcomeUncertain
                        ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                    }`}>
                      {payCashSafetyMessage}
                    </div>
                  )}</ReservedSlot>

                  {/*
                    現金の業務状態は窓へ戻るたびに読み直す（useCashBusinessContext）。最高指示 111: 「確認中／読めません」の場所を
                    先に取り、出ても消えても下の金額欄を動かさない（確認中は同じ枠で置き換え・問題なければ空）
                  */}
                  <ReservedSlot heightClass="h-12" testId="payables-cash-context-slot">{!payCashOutcomeUncertain && (
                    cashContextLoading || cashContextRefreshing ? (
                      <div data-no-jump="reserved" role="status" className="system-caption flex h-12 items-center rounded-lg border accent-amber-border accent-amber-bg px-3 text-xs font-semibold accent-amber">
                        {t('cashBusiness.checking')}
                      </div>
                    ) : !canRecordCashPayable ? (
                      <div data-no-jump="reserved" role="alert" className="system-caption flex flex-wrap items-center gap-2 rounded-lg border accent-amber-border accent-amber-bg px-3 py-1 text-xs font-semibold accent-amber">
                        <span className="min-w-0 flex-1">{t(cashContextError ? 'cashBusiness.readFailed' : 'cashBusiness.unavailable')}</span>
                        <button type="button" className="system-button min-h-10 rounded-lg border border-line px-3 text-sm text-content"
                          onClick={() => { void refetchCashContext(); }}>{t('cashBusiness.retry')}</button>
                      </div>
                    ) : null
                  )}</ReservedSlot>

                  <label className="block">
                    <span className="system-caption text-xs font-semibold text-content-secondary">{t('payables.payment.cashAmountRequired')}</span>
                    <input
                      id="payables-cash-confirmation-amount"
                      aria-label={t('payables.payment.cashAmountRequired')}
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={payCashConfirmationAmount}
                      disabled={payBusinessFieldsLocked}
                      onChange={(event) => setPayCashConfirmationAmount(
                        toHalfWidthNum(event.target.value),
                      )}
                      className="system-field system-number mt-1 min-h-[44px] w-full rounded-lg border border-line bg-surface-input px-3 text-right text-base font-bold tabular-nums text-content   "
                      placeholder={t('payables.payment.cashAmountPlaceholder')}
                    />
                  </label>

                  <ReservedSlot heightClass="h-10">{payCashConfirmationAmount !== '' && !cashConfirmationMatches && (
                    <div data-no-jump="reserved" role="alert" className="system-caption rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-xs font-semibold accent-red">
                      {t('payables.payment.cashAmountMismatch')}
                    </div>
                  )}</ReservedSlot>

                  <label className="system-label system-choice flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border border-line bg-surface-card px-3 py-2 text-sm font-semibold text-content">
                    <input
                      type="checkbox"
                      aria-label={t('payables.payment.cashDelivered')}
                      checked={payCashDelivered}
                      disabled={payBusinessFieldsLocked}
                      onChange={(event) => setPayCashDelivered(event.target.checked)}
                      className="h-5 w-5 shrink-0 accent-blue-600"
                    />
                    <span>{t('payables.payment.cashDelivered')}</span>
                  </label>

                  <label className="block">
                    <span className="system-caption text-xs font-semibold text-content-secondary">{t('payables.payment.pinRequired')}</span>
                    <input
                      aria-label={t('payables.payment.pinRequired')}
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={payCashPin}
                      disabled={paySaving || payCashCommandRecorded || !cashOperatorKnown}
                      onChange={(event) => setPayCashPin(
                        toHalfWidthNum(event.target.value).replace(/[^0-9]/g, '').slice(0, 4),
                      )}
                      className="system-field mt-1 min-h-[44px] w-full rounded-lg border border-line bg-surface-input px-3 text-content   "
                      placeholder={t('payables.payment.pinPlaceholder')}
                    />
                  </label>
                </section>
              )}

              <label className="system-label system-choice flex items-center gap-2 text-sm text-content cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={payUsePrepaid}
                  disabled={payBusinessFieldsLocked}
                  onChange={e => setPayUsePrepaid(e.target.checked)}
                  className="w-4 h-4 rounded border-line"
                />
                {t('payables.payment.usePrepaid')}
                <span className="system-caption text-xs text-content-tertiary">{t('payables.payment.currentPrepaid', { amount: summaryFailed && !summary ? '¥—' : yen(summary?.prepaidTotal) })}</span>
              </label>

              {/* ── 充当モード ── */}
              <div ref={allocSectionRef} tabIndex={-1} className="space-y-2 outline-none">
                <span className="system-caption text-xs font-semibold text-content-secondary block">{t('payables.payment.allocationMethod')}</span>
                <div className="flex flex-col md:flex-row gap-2">
                  <label className="system-label system-choice flex items-center gap-2 text-sm text-content cursor-pointer select-none">
                    <input
                      type="radio"
                      name="alloc-mode"
                      checked={allocMode === 'auto'}
                      disabled={payBusinessFieldsLocked}
                      onChange={() => setAllocMode('auto')}
                      className="w-4 h-4"
                    />
                    {t('payables.payment.autoAllocation')}
                  </label>
                  <label className="system-label system-choice flex items-center gap-2 text-sm text-content cursor-pointer select-none">
                    <input
                      type="radio"
                      name="alloc-mode"
                      checked={allocMode === 'manual'}
                      disabled={payBusinessFieldsLocked}
                      onChange={() => setAllocMode('manual')}
                      className="w-4 h-4"
                    />
                    {t('payables.payment.manualAllocation')}
                  </label>
                </div>

                {allocMode === 'manual' && (
                  openPayablesLoading ? (
                    <div role="status" data-no-jump="initial" data-testid="payables-manual-targets-loading"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-alt px-3 py-2 text-sm text-content-secondary">
                      <span>{t('ui.loadGate.slow')}</span>
                      <button type="button" onClick={switchToAutoAllocation}
                        className="rounded-md border border-current px-3 py-1 text-sm font-semibold hover:bg-surface-hover">
                        {t('payables.payment.switchToAuto')}
                      </button>
                    </div>
                  ) : openPayablesFailed ? (
                    <LoadCheckFailed
                      testId="payables-manual-targets-failed"
                      message={t('payables.payment.manualNeedsTargets')}
                      onRetry={() => { allocSectionRef.current?.focus(); void loadOpenPayables(); }}
                      extraAction={{ label: t('payables.payment.switchToAuto'), onClick: switchToAutoAllocation }}
                    />
                  ) : payCustomerId === '' ? (
                    <p className="system-note text-xs text-content-tertiary">{t('payables.payment.selectCustomerFirst')}</p>
                  ) : customerOpenPayables.length === 0 ? (
                    <p className="system-note text-xs text-content-tertiary">
                      {t('payables.payment.noOpenPayables')}
                    </p>
                  ) : (
                    <div className="rounded-lg border border-line overflow-hidden">
                      <table className="system-table w-full text-xs">
                        <thead>
                          <tr className="bg-surface-alt border-b border-line">
                            <th className="px-2 py-1.5 text-left font-semibold text-content-secondary">{t('payables.table.slipNo')}</th>
                            <th className="px-2 py-1.5 text-left font-semibold text-content-secondary">{t('payables.table.due')}</th>
                            <th className="px-2 py-1.5 text-right font-semibold text-content-secondary">{t('payables.table.balance')}</th>
                            <th className="px-2 py-1.5 text-right font-semibold text-content-secondary w-32">{t('payables.payment.allocationAmount')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {customerOpenPayables.map(p => {
                            const err = allocValidation?.rowErrors[p.id];
                            return (
                              <tr key={p.id} className="border-b border-line last:border-b-0">
                                <td className="px-2 py-1.5 font-mono text-content">{p.slipNo}</td>
                                <td className={`px-2 py-1.5 ${p.overdue ? 'accent-red' : 'text-content-secondary'}`}>{p.dueDate}</td>
                                <td className="system-number px-2 py-1.5 text-right tabular-nums text-content">{yen(p.remaining)}</td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={allocInputs[p.id] ?? ''}
                                    disabled={payBusinessFieldsLocked}
                                    onChange={e =>
                                      setAllocInputs(prev => ({
                                        ...prev,
                                        [p.id]: toHalfWidthNum(e.target.value).replace(/[^0-9]/g, ''),
                                      }))
                                    }
                                    aria-label={t('payables.payment.allocationRow', { no: p.slipNo })}
                                    className={`system-field system-number w-full border rounded px-2 py-1 text-right tabular-nums bg-surface-input text-content    ${
                                      err ? 'border-red-500' : 'border-line'
                                    }`}
                                    placeholder="0"
                                  />
                                  {err && <p className="system-note text-[10px] text-red-500 mt-0.5 text-right">{err}</p>}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <div className="system-caption px-3 py-2 bg-surface-alt border-t border-line space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className={allocValidation?.totalError ? 'text-red-500 font-medium' : 'text-content-secondary'}>
                            {allocValidation?.totalError
                              ? allocValidation.totalError
                              : t('payables.payment.allocationTotal', { amount: yen(allocValidation?.totalAllocated) })}
                          </span>
                          {/* 充当可能プールの内訳（前払使用時は 支払 + 前払 の合算） */}
                          <span className="system-number text-content-tertiary tabular-nums">
                            {t('payables.payment.allocatable', { amount: yen(payAmountNum + prepaidPool) })}
                            {prepaidPool > 0 && (
                              <>{t('payables.payment.poolBreakdown', { payment: yen(payAmountNum), prepaid: yen(prepaidPool) })}</>
                            )}
                          </span>
                        </div>
                        {/* 全行空欄 → 明示的な「充当なし」プランであることを警告 */}
                        {allocValidation?.valid && allocValidation.totalAllocated === 0 && payAmountNum > 0 && (
                          <p className="accent-amber font-medium">
                            {t('payables.payment.noAllocationWarning')}
                          </p>
                        )}
                        {allocValidation?.valid && allocValidation.totalAllocated > 0 && (allocValidation?.remainder ?? 0) > 0 && (
                          <p className="text-content-secondary text-right">
                            {t('payables.payment.remainderToPrepaid', { amount: yen(allocValidation?.remainder) })}
                          </p>
                        )}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>

            {/* フッター */}
            <div className="px-6 py-4 border-t border-line flex justify-end gap-3 shrink-0">
              <button
                onClick={closePaymentModal}
                disabled={paySaving || payCashOutcomeUncertain}
                className="system-action px-5 py-2.5 rounded-xl text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors md:min-h-[44px] max-md:min-h-touch"
              >
                {t('payables.common.cancel')}
              </button>
              <button
                onClick={handleCreatePayment}
                disabled={!canSubmitPayment}
                className="system-action px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 md:min-h-[44px] max-md:min-h-touch"
              >
                {paySaving ? t('payables.payment.saving') : t('payables.payment.title')}
              </button>
            </div>
          </div>
        </div>
      )}

      {returnPayoutEventId != null && (
        <CashReturnDialog
          payoutEventId={returnPayoutEventId}
          onClose={() => setReturnPayoutEventId(null)}
          onCompleted={async () => {
            const [paymentsRefreshed, workspaceRefreshed] = await Promise.all([
              loadPayments(),
              refetchCashContext(),
            ]);
            if (!paymentsRefreshed || !workspaceRefreshed) {
              throw new Error('cash return refresh failed');
            }
          }}
        />
      )}

      {/* ===== 支払取消確認 ===== */}
      <ConfirmDialog
        open={voidTarget !== null}
        onConfirm={handleVoidPayment}
        onCancel={() => setVoidTarget(null)}
        title={t('payables.void.title')}
        message={
          voidTarget
            ? t('payables.void.message', { name: voidTarget.customerName, amount: yen(voidTarget.amount), date: voidTarget.paymentDate })
            : ''
        }
        variant="error"
        confirmText={t('payables.void.confirm')}
      />
      </div>
    </div>
  );
}
