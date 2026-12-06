import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type {
  TaxReportStatus,
  TaxReportPreflightResult,
  TaxReportBackfillResult,
  TaxReportFile,
  TaxReportFileType,
  TaxReportMailDraft,
  TaxReportHistoryEntry,
} from '../types';
import { taxReportApi } from '../api/taxReports';
import { useAuthStore } from '../stores/useAuthStore';
import { AccessDenied } from '../components/RequireRole';
import {
  TAX_REPORT_STATUS_BADGES,
  TAX_REPORT_FILE_ORDER,
  previousYearMonth,
  parseTaxReportMonth,
  generateNeedsReason,
  hasSaleCorrectedAfterReport,
  isCorrectionPhase,
  resolveGenerateButton,
  hasSaleMissingFromReport,
  buildMailtoUrl,
  parseContentDispositionFileName,
  fallbackFileName,
  sampleSlipNosOf,
  slipHistoryUrl,
  formatBytes,
  toggleExpandedCode,
  zipMemberCount,
  warnsStaleZipOnDownload,
} from '../utils/taxReport';
import { createEpochGuard } from '../utils/epochGuard';
import { archivedMonthState } from '../utils/taxReportArchivedMonth';
import {
  backfillPreviewOutcome,
  confirmedSlipIds,
  backfillDoneMessage,
} from '../utils/taxReportBackfill';
import { formatYen } from '../utils/money';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { Alert, Badge, Skeleton } from '../components/ui';
import Modal from '../components/ui/Modal';
import TaxMaterialUnconfirmedDialog from '../components/product/TaxMaterialUnconfirmedDialog';
import ConfirmDialog from '../components/ConfirmDialog';
import PageHeader from '../components/PageHeader';
import ExpenseOpeningCard from '../components/taxReport/ExpenseOpeningCard';
import { useI18n } from '../i18n/useI18n';
import type { TranslateParams, TranslationKey } from '../i18n';
import MonthButton from '../components/ui/MonthButton';

type TaxReportTranslate = (key: TranslationKey, params?: TranslateParams) => string;

const MIN_REPORT_MONTH_INDEX = 2000 * 12;
const MAX_REPORT_MONTH_INDEX = 2100 * 12 + 11;

// ========== Helpers ==========

/** ISO 日時 → 'YYYY-MM-DD HH:mm'（null は '—'） */
function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  return s.replace('T', ' ').slice(0, 16);
}

function statusLabel(status: TaxReportStatus['status'], t: TaxReportTranslate): string {
  const key = `taxReport.status.${status}` as TranslationKey;
  return t(key);
}

function fileLabel(fileType: TaxReportFileType, t: TaxReportTranslate): string {
  const key = `taxReport.file.${fileType}` as TranslationKey;
  return t(key);
}

/** 支払方法の表示名。未知値はそのまま出す */
function paymentLabel(value: string | null | undefined, t: TaxReportTranslate): string {
  if (!value) return '—';
  if (value === 'CASH') return t('taxReport.payment.cash');
  if (value === 'MONTHLY') return t('taxReport.payment.monthly');
  if (value === 'TRANSFER') return t('taxReport.payment.transfer');
  return value;
}

function StatusBadge({ status, t }: { status: TaxReportStatus['status']; t: TaxReportTranslate }) {
  return <Badge variant={TAX_REPORT_STATUS_BADGES[status]}>{statusLabel(status, t)}</Badge>;
}

// ========== Data status tile ==========

function DataTile({ label, text, tone }: {
  label: string;
  text: string;
  tone?: 'amber' | 'red';
}) {
  const border =
    tone === 'red' ? 'border-red-500/40' : tone === 'amber' ? 'border-amber-500/40' : 'border-line';
  const valueColor =
    tone === 'red' ? 'accent-red' : tone === 'amber' ? 'accent-amber' : 'text-content-heading';
  return (
    <div className={`bg-surface-card rounded-xl shadow-sm border ${border} p-3`}>
      <div className="system-caption text-2xs font-semibold uppercase tracking-[0.08em] text-content-secondary mb-1.5">
        {label}
      </div>
      <div className={`system-number text-sm font-bold tabular-nums ${valueColor}`}>{text}</div>
    </div>
  );
}

// ========== Copy button ==========

function CopyButton({ text, label, t }: { text: string; label: string; t: TaxReportTranslate }) {
  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('taxReport.copy.success', { label }));
    } catch {
      toast.error(t('taxReport.copy.failed'));
    }
  }, [label, t, text]);
  return (
    <button
      type="button"
      onClick={handleCopy}
      title={t('taxReport.copy.title', { label })}
      className="system-action shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium text-content-secondary bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[36px]"
    >
      {t('taxReport.copy.action')}
    </button>
  );
}

// ========== Main Component ==========

export default function TaxReportPage() {
  const role = useAuthStore(s => s.role);
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  const translateRef = useRef(t);
  localeRef.current = locale;
  translateRef.current = t;
  const isAdmin = role === 'ADMIN';

  // ---- 年月選択（URL が正本。確認画面・ブラウザ履歴からも同月を復元する） ----
  const [query, setQuery] = useSearchParams();
  const requestedMonth = query.get('month');
  const { year, month } = useMemo(
    () => parseTaxReportMonth(requestedMonth) ?? previousYearMonth(),
    [requestedMonth],
  );
  const selectMonth = useCallback((value: string) => {
    if (!parseTaxReportMonth(value)) return;
    setQuery(current => {
      const next = new URLSearchParams(current);
      next.set('month', value);
      return next;
    }, { replace: true });
  }, [setQuery]);

  // ---- 非同期陳腐化ガード ----
  // 対象月エポック: (year, month) 変更ごとに進み、旧月の未着レスポンスを破棄する
  const monthEpochRef = useRef(createEpochGuard());
  // ステータス取得順序: 最新の refreshStatus 呼び出しのみが状態を書き込む
  const statusSeqRef = useRef(createEpochGuard());
  // 二重送信防止（state 再レンダーの遅延に依存しない同期ガード）
  const generatingRef = useRef(false);
  // 実行中 preflight の開始エポック（null = 非実行）。同月内の二重実行のみブロック
  const preflightEpochRef = useRef<number | null>(null);
  // preflight の取得順序: 最新の実行だけが状態を書き込む。
  // 補完直後の追い撃ち（force）で 2 本並ぶことがあり、古い方の応答が後着すると
  // 「直したのに直っていない検査結果」が残ってしまう
  const preflightSeqRef = useRef(createEpochGuard());

  // ---- ステータス ----
  const [statusInfo, setStatusInfo] = useState<TaxReportStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  // 最高指示 111 ⑦: どの月の状態が返り終わったか。月を変えた直後は前の月の状態が残っているので、
  // 「生成」欄の退避の警告と釦はこの月の状態が返るまで骨架にする（後から差し込んで釦を押し下げない）
  const [statusDoneMonth, setStatusDoneMonth] = useState<string | null>(null);
  const [statusError, setStatusError] = useState(false);
  // ダウンロード対象の版。ステータス応答と生成応答の両方から更新される
  //（生成応答が先に反映され、次のステータス応答が来るまで勝つ — FIX C）
  const [currentVersion, setCurrentVersion] = useState(0);

  // ---- 事前チェック / 生成 ----
  const [preflight, setPreflight] = useState<TaxReportPreflightResult | null>(null);
  const [preflightRunning, setPreflightRunning] = useState(false);
  const [preflightError, setPreflightError] = useState(false);
  // 通常は要約だけを見せる。14項目の一覧は利用者が必要な時だけ開く。
  const [preflightChecksOpen, setPreflightChecksOpen] = useState(false);
  const [materialDialogOpen, setMaterialDialogOpen] = useState(false);
  // 展開時も問題行だけを優先し、0件項目は監査目的で明示的に求められた時だけ見せる。
  const [showAllPreflightChecks, setShowAllPreflightChecks] = useState(false);
  // 対象伝票番号リストを展開中のチェックコード
  const [expandedCodes, setExpandedCodes] = useState<string[]>([]);
  const [correctionReason, setCorrectionReason] = useState('');
  const [generating, setGenerating] = useState(false);
  const [warnConfirmOpen, setWarnConfirmOpen] = useState(false);
  const [lastFiles, setLastFiles] = useState<TaxReportFile[] | null>(null);

  // ---- 派生出荷の補完（預検12 の実行体。ハンドラーは runPreflight の後で定義する） ----
  // 状態だけ先に置く: 年月切替の useEffect が「開いている補完ダイアログを捨てる」ために触る
  const [backfillPreview, setBackfillPreview] = useState<TaxReportBackfillResult | null>(null);
  const [backfillBusy, setBackfillBusy] = useState(false);

  // ---- メール下書き / 送付済 ----
  const [mailOpen, setMailOpen] = useState(false);
  const [mailDraft, setMailDraft] = useState<TaxReportMailDraft | null>(null);
  const [mailLoading, setMailLoading] = useState(true);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [recipientInput, setRecipientInput] = useState('');
  const [recipientLoading, setRecipientLoading] = useState(true);
  const [recipientError, setRecipientError] = useState(false);
  const [recipientEditing, setRecipientEditing] = useState(false);
  const [savingRecipient, setSavingRecipient] = useState(false);
  const [sentConfirmOpen, setSentConfirmOpen] = useState(false);
  const [markingSent, setMarkingSent] = useState(false);

  // ---- 履歴 ----
  const [history, setHistory] = useState<TaxReportHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  // 一覧は当月の判断だけを先に見せ、生成・検査・履歴は必要な時だけ開く。
  const [detailsOpen, setDetailsOpen] = useState(false);
  const currentMonthIndex = year * 12 + month - 1;

  const changeMonth = useCallback((delta: number) => {
    const nextMonthIndex = Math.min(
      MAX_REPORT_MONTH_INDEX,
      Math.max(MIN_REPORT_MONTH_INDEX, currentMonthIndex + delta),
    );
    if (nextMonthIndex === currentMonthIndex) return;
    selectMonth(`${Math.floor(nextMonthIndex / 12)}-${String(nextMonthIndex % 12 + 1).padStart(2, '0')}`);
  }, [currentMonthIndex, selectMonth]);

  const openDetails = useCallback((targetId = 'tax-report-details') => {
    setDetailsOpen(true);
    window.requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    });
  }, []);

  const refreshStatus = useCallback(async () => {
    const monthEpoch = monthEpochRef.current.current();
    const seq = statusSeqRef.current.next();
    // 月が切り替わっていない かつ 自分より新しいステータス取得が始まっていない場合のみ書き込む
    const isCurrent = () =>
      monthEpochRef.current.isCurrent(monthEpoch) && statusSeqRef.current.isCurrent(seq);
    setStatusLoading(true);
    try {
      const res = await taxReportApi.getStatus(year, month);
      if (!isCurrent()) return; // 陳腐化レスポンスは破棄（FIX B）
      setStatusInfo(res.data);
      setCurrentVersion(res.data.version);
      setStatusError(false);
    } catch {
      if (!isCurrent()) return;
      // 後端未デプロイの可能性 — カード内でリトライ導線を表示
      setStatusInfo(null);
      setStatusError(true);
    } finally {
      if (isCurrent()) {
        setStatusLoading(false);
        setStatusDoneMonth(`${year}-${month}`);
      }
    }
  }, [year, month]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await taxReportApi.getHistory(24);
      setHistory(res.data);
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // 年月変更 → エポックを進めて旧月の未着レスポンスを無効化し、月依存の状態をリセットして再取得
  useEffect(() => {
    if (!isAdmin) return;
    monthEpochRef.current.next(); // FIX A/B: 旧月の in-flight レスポンスをすべて破棄
    setPreflight(null);
    setPreflightRunning(false);
    setPreflightError(false);
    setPreflightChecksOpen(false);
    setShowAllPreflightChecks(false);
    // 旧月の補完ダイアログを残さない（新しい月の見出しで旧月の一覧が開くのを防ぐ）
    setBackfillPreview(null);
    setBackfillBusy(false);
    setExpandedCodes([]);
    setCorrectionReason('');
    setLastFiles(null);
    setMailDraft(null);
    setMailLoading(true);
    setCurrentVersion(0);
    setWarnConfirmOpen(false);
    refreshStatus();
  }, [refreshStatus, isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    loadHistory();
  }, [loadHistory, isAdmin]);

  const loadRecipient = useCallback(async () => {
    setRecipientLoading(true);
    setRecipientError(false);
    try {
      const res = await taxReportApi.getTaxReportRecipient();
      setRecipientEmail(res.data.email ?? '');
      setRecipientInput(res.data.email ?? '');
    } catch {
      setRecipientError(true);
    } finally {
      setRecipientLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void loadRecipient();
  }, [isAdmin, loadRecipient]);

  useEffect(() => {
    if (!isAdmin || !statusInfo || statusInfo.version === 0 || statusInfo.contentStale) {
      setMailDraft(null);
      setMailLoading(false);
      return;
    }
    let active = true;
    setMailDraft(null);
    setMailLoading(true);
    taxReportApi.getMailDraft(year, month)
      .then((res) => { if (active) setMailDraft(res.data); })
      .catch(() => {
        if (!active) return;
        setMailDraft(null);
      })
      .finally(() => { if (active) setMailLoading(false); });
    return () => { active = false; };
  }, [isAdmin, statusInfo, year, month]);

  const saveRecipient = useCallback(async () => {
    if (savingRecipient) return;
    setSavingRecipient(true);
    try {
      const res = await taxReportApi.saveTaxReportRecipient({ email: recipientInput.trim() });
      const savedEmail = res.data.email ?? '';
      setRecipientEmail(savedEmail);
      setRecipientInput(savedEmail);
      setRecipientEditing(false);
      setMailDraft((current) => current ? { ...current, to: savedEmail } : current);
      toast.success(t('taxReport.toast.recipientSaved'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('taxReport.error.recipientSave')));
    } finally {
      setSavingRecipient(false);
    }
  }, [recipientInput, savingRecipient, t]);


  // ---- 事前チェック ----
  const lastPreflightAtRef = useRef<number>(0);
  const [lastPreflightLabel, setLastPreflightLabel] = useState<string | null>(null);

  /**
   * @param force 同月内に既に走っている検査を待たずに追い撃つ（補完直後の再検査用）。
   *   古い方の応答は preflightSeqRef で捨てられるので、結果が入れ替わることはない。
   */
  const runPreflight = useCallback(async (force = false): Promise<TaxReportPreflightResult | null> => {
    const epoch = monthEpochRef.current.current();
    if (!force && preflightEpochRef.current === epoch) return null; // 同月内の二重実行を防止
    preflightEpochRef.current = epoch;
    const seq = preflightSeqRef.current.next();
    // 月が切り替わっていない かつ 自分より新しい検査が始まっていない場合のみ書き込む
    const isCurrent = () =>
      monthEpochRef.current.isCurrent(epoch) && preflightSeqRef.current.isCurrent(seq);
    // 再検査中・失敗後に、前回結果を現在の検査結果として見せない。
    setPreflight(null);
    setPreflightChecksOpen(false);
    setShowAllPreflightChecks(false);
    setExpandedCodes([]);
    setLastPreflightLabel(null);
    setPreflightRunning(true);
    setPreflightError(false);
    try {
      const res = await taxReportApi.runPreflight(year, month);
      if (!isCurrent()) return null; // FIX A: 旧月・追い越された結果は破棄
      setPreflight(res.data);
      lastPreflightAtRef.current = Date.now();
      setLastPreflightLabel(new Date().toLocaleTimeString(localeRef.current, { hour: '2-digit', minute: '2-digit' }));
      return res.data;
    } catch (err) {
      if (!isCurrent()) return null;
      setPreflightError(true);
      toast.error(getApiErrorMessage(err, translateRef.current('taxReport.error.preflight')));
      return null;
    } finally {
      // 追い越された古い実行は「実行中」印を触らない（新しい実行の印を消してしまうため）
      if (preflightSeqRef.current.isCurrent(seq)) {
        if (preflightEpochRef.current === epoch) preflightEpochRef.current = null;
        if (monthEpochRef.current.isCurrent(epoch)) setPreflightRunning(false);
      }
    }
  }, [month, year]);

  // ---- 派生出荷の補完（預検12 SALE_NOT_IN_REPORT の実行体） ----
  // 二段構え: まず dryRun で対象一覧（支払方法込み）を出し、人が見てから実行する。
  // 現金売りは補完後に売掛金での消込が要るため、確認なしの一発実行にはしない。
  //
  // 月エポック契約の内側に居ること: 7月の dryRun が飛んでいる間に6月へ切り替わると、
  // 「6月」の見出しで7月の一覧が開き、実行は今の年月で飛ぶ — 誰も見ていない伝票が
  // まとめて売掛金台帳に載る。取得も実行もエポックで縛る。

  const openBackfillPreview = useCallback(async () => {
    const epoch = monthEpochRef.current.current();
    setBackfillBusy(true);
    try {
      const res = await taxReportApi.backfillShipments(year, month, true);
      if (!monthEpochRef.current.isCurrent(epoch)) return; // 旧月の一覧は開かない
      const outcome = backfillPreviewOutcome(res.data, t);
      if (outcome.action === 'notice') {
        toast.info(outcome.message);
        return;
      }
      setBackfillPreview(res.data);
    } catch (err) {
      if (!monthEpochRef.current.isCurrent(epoch)) return;
      toast.error(getApiErrorMessage(err, t('taxReport.error.backfillPreview')));
    } finally {
      if (monthEpochRef.current.isCurrent(epoch)) setBackfillBusy(false);
    }
  }, [month, t, year]);

  const executeBackfill = useCallback(async (preview: TaxReportBackfillResult) => {
    const epoch = monthEpochRef.current.current();
    setBackfillBusy(true);
    try {
      // 人が確認した集合を添える。後端は実行時に引き直すので、
      // 集合が変わっていれば 409 で止まり 1 件も書かれない
      const res = await taxReportApi.backfillShipments(year, month, false, confirmedSlipIds(preview));
      if (!monthEpochRef.current.isCurrent(epoch)) return; // 旧月の実行結果は反映しない
      const msg = backfillDoneMessage(res.data, t);
      if (msg.tone === 'warning') toast.warning(msg.text);
      else toast.success(msg.text);
      setBackfillPreview(null);
      lastPreflightAtRef.current = 0; // 直後の再検査を staleness ガードに阻ませない
      runPreflight(true); // in-flight の検査に飲まれず追い撃つ
    } catch (err) {
      if (!monthEpochRef.current.isCurrent(epoch)) return;
      // 409 = 対象集合が確認時から変わった。一覧を閉じて取り直させる
      setBackfillPreview(null);
      toast.error(getApiErrorMessage(err, t('taxReport.error.backfill')));
      runPreflight(true);
    } finally {
      if (monthEpochRef.current.isCurrent(epoch)) setBackfillBusy(false);
    }
  }, [month, runPreflight, t, year]);

  // 検査は「押すもの」ではなく「常に見えているもの」（2026-07-31 業主フィードバック）
  // ページを開いた時・年月を切り替えた時に自動実行する
  useEffect(() => {
    if (!isAdmin) return;
    runPreflight();
  }, [isAdmin, runPreflight]);

  // 別タブで伝票を直して戻ってきたら検査を静かに更新する（>10秒間隔）。
  // 番号チップは新規タブで開くので、このページの結果は消えない — 戻った瞬間に最新化される
  useEffect(() => {
    if (!isAdmin) return;
    const refreshIfStale = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastPreflightAtRef.current < 10_000) return;
      runPreflight();
    };
    window.addEventListener('focus', refreshIfStale);
    document.addEventListener('visibilitychange', refreshIfStale);
    return () => {
      window.removeEventListener('focus', refreshIfStale);
      document.removeEventListener('visibilitychange', refreshIfStale);
    };
  }, [isAdmin, runPreflight]);

  // ---- 生成 ----
  const correction = isCorrectionPhase(statusInfo?.status ?? null, statusInfo?.correctionRequired ?? false);
  // 送付前でも、前の版の後に売鉄伝票を直していれば理由が要る（預検 19・裁定 261）。釦の名前と完了の文は correction のまま
  const reasonNeeded = generateNeedsReason(statusInfo?.status ?? null, statusInfo?.correctionRequired ?? false, preflight);

  const btnState = useMemo(
    () =>
      resolveGenerateButton({
        status: statusInfo?.status ?? null,
        correctionRequired: statusInfo?.correctionRequired ?? false,
        preflight,
        correctionReason,
        generating,
      }, t),
    [correctionReason, generating, preflight, statusInfo, t]
  );

  const doGenerate = useCallback(async (force: boolean) => {
    if (generatingRef.current) return; // 二重送信防止: リクエスト発火前の同期チェック（FIX 4）
    if (reasonNeeded && correctionReason.trim() === '') {
      toast.error(t('taxReport.generate.reasonRequired'));
      return;
    }
    generatingRef.current = true;
    const epoch = monthEpochRef.current.current();
    setGenerating(true);
    try {
      const res = await taxReportApi.generate(year, month, {
        force: force || undefined,
        correctionReason: reasonNeeded ? correctionReason.trim() : undefined,
      });
      if (monthEpochRef.current.isCurrent(epoch)) {
        setLastFiles(res.data.files);
        // FIX C: 生成応答の版を即時反映 — 直後のダウンロードは新版を取得する
        setCurrentVersion(res.data.version);
        setCorrectionReason('');
      }
      toast.success(
        correction
          ? t('taxReport.toast.correctionGenerated', { version: res.data.version })
          : t('taxReport.toast.generated')
      );
      loadHistory();
      // FIX C: busy 解除前に最新ステータスを待つ（statusSeq が進み、旧応答は破棄される）
      if (monthEpochRef.current.isCurrent(epoch)) await refreshStatus();
      // 「前の版の後に直した売鉄伝票」は作った版が基準になるので、作った後は古い。預検をやり直して、もう要らない理由の欄を残さない
      if (hasSaleCorrectedAfterReport(preflight) && monthEpochRef.current.isCurrent(epoch)) void runPreflight(true);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('taxReport.error.generate')));
      // 理由を付けずに送って 400 で断られたら預検をやり直す: 画面の預検が古いと、後端に「訂正理由を書いてから」と
      // 言われても理由の欄が出ないまま（預検の後で誰かが売鉄伝票を直した時）。やり直せば欄が出て、書いて作成できる
      const refused = (err as { response?: { status?: number } } | null)?.response?.status === 400;
      if (refused && !reasonNeeded && monthEpochRef.current.isCurrent(epoch)) void runPreflight(true);
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  }, [correction, correctionReason, loadHistory, month, preflight, reasonNeeded, refreshStatus, runPreflight, t, year]);

  const handleGenerateClick = useCallback(async () => {
    if (generating || btnState.disabled) return;
    // 事前チェック未実行なら先に実行してから判定
    let pf = preflight;
    if (!pf) {
      pf = await runPreflight();
      if (!pf) return;
    }
    if (hasSaleMissingFromReport(pf)) {
      setPreflightChecksOpen(true);
      return;
    }
    // 問題があっても生成は止めない（業主決定）。確認ダイアログで内容を見せてから生成
    if (pf.checks.some(c => c.count > 0)) {
      setWarnConfirmOpen(true);
      return;
    }
    doGenerate(false);
  }, [generating, btnState.disabled, preflight, runPreflight, doGenerate]);

  const warningChecks = useMemo(
    () => (preflight?.checks ?? []).filter(c => c.count > 0),
    [preflight]
  );
  const warningTargetCount = useMemo(
    () => warningChecks.reduce((sum, check) => sum + check.count, 0),
    [warningChecks]
  );
  const displayedPreflightChecks = useMemo(
    () => (showAllPreflightChecks ? (preflight?.checks ?? []) : warningChecks),
    [preflight, showAllPreflightChecks, warningChecks]
  );
  const hasErrorCheck = warningChecks.some(check => check.severity === 'ERROR');

  // ---- ダウンロード ----
  const handleDownload = useCallback(async (fileType: TaxReportFileType) => {
    try {
      const res = await taxReportApi.downloadFile(
        year, month, fileType,
        // FIX C: statusInfo.version ではなく currentVersion（生成応答で先行更新される）
        currentVersion > 0 ? currentVersion : undefined
      );
      const headerName = parseContentDispositionFileName(
        (res.headers as Record<string, string | undefined>)['content-disposition']
      );
      const knownName = lastFiles?.find(f => f.fileType === fileType)?.fileName;
      const fileName = headerName || knownName || fallbackFileName(fileType, year, month);
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      if (warnsStaleZipOnDownload(fileType, statusInfo?.contentStale)) toast.warning(t('taxReport.zipStaleHint'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('taxReport.error.download')));
    }
  }, [currentVersion, lastFiles, month, statusInfo?.contentStale, t, year]);

  // ---- メール下書き ----
  const openMailModal = useCallback(async () => {
    const epoch = monthEpochRef.current.current();
    setMailOpen(true);
    setMailLoading(true);
    setMailDraft(null);
    try {
      const res = await taxReportApi.getMailDraft(year, month);
      if (!monthEpochRef.current.isCurrent(epoch)) return; // 旧月の下書きは破棄
      setMailDraft(res.data);
    } catch (err) {
      if (!monthEpochRef.current.isCurrent(epoch)) return;
      toast.error(getApiErrorMessage(err, t('taxReport.error.mailDraft')));
    } finally {
      if (monthEpochRef.current.isCurrent(epoch)) setMailLoading(false);
    }
  }, [month, t, year]);

  // ---- 送付済にする ----
  const handleMarkSent = useCallback(async () => {
    if (markingSent) return;
    setMarkingSent(true);
    const epoch = monthEpochRef.current.current();
    try {
      // 手動記録も、現在の第N版の実 ZIP digest を読み直してからだけ許可する。
      // 通常は専用レビュー画面で送付するため、ここは送信障害時の二次導線である。
      const review = await taxReportApi.getReview(year, month, currentVersion);
      await taxReportApi.markSent(year, month, {
        version: currentVersion,
        attachmentSha256: review.data.attachmentSha256,
      });
      toast.success(t('taxReport.toast.markedSent', { year, month }));
      setSentConfirmOpen(false);
      // 月が切り替わっていた場合、旧クロージャの refreshStatus は旧月を取得してしまうため呼ばない
      if (monthEpochRef.current.isCurrent(epoch)) refreshStatus();
      loadHistory();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('taxReport.error.markSent')));
    } finally {
      setMarkingSent(false);
    }
  }, [currentVersion, loadHistory, markingSent, month, refreshStatus, t, year]);

  // ---- 履歴: 同月のより新しい版がある行はミュート ----
  const latestVersionByMonth = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of history) {
      if (h.version > (map.get(h.yearMonth) ?? 0)) map.set(h.yearMonth, h.version);
    }
    return map;
  }, [history]);

  const dataStatus = statusInfo?.dataStatus;
  const archivedState = archivedMonthState(statusInfo);
  const isArchivedMonth = archivedState !== 'not-archived';
  // 本当の退避日は後端だけが知っている（ArchiveSchemaRegistry.cutoffDate）。
  // 旧後端は archiveCutoffDate を送ってこないので、そのときだけ従来どおり
  // 表示月の翌月初で代用する（2026-08 では偶然一致するが、2026-07 を開くと嘘になる）。
  const archivedCutoff = statusInfo?.archiveCutoffDate
    ?? (statusInfo
      ? (() => { const [y, m] = statusInfo.yearMonth.split('-').map(Number); const d = new Date(y, m, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; })()
      : '');
  const showBanner =
    statusInfo != null && (statusInfo.correctionRequired || statusInfo.status === 'CHANGED_AFTER_SENT');
  const generatedOnce = statusInfo != null && statusInfo.status !== 'NOT_STARTED';
  const canMarkSent =
    statusInfo != null &&
    statusInfo.canSend;
  const currentZip = statusInfo?.files?.find((file) => file.fileType === 'ZIP')
    ?? lastFiles?.find((file) => file.fileType === 'ZIP');
  const warningCount = warningChecks.length;
  const confirmationStatus = preflightRunning
    ? t('taxReport.confirmation.checking')
    : preflightError
      ? t('taxReport.confirmation.failed')
      : preflight === null
        ? t('taxReport.confirmation.checking')
        : warningCount === 0
          ? t('taxReport.confirmation.none')
          : t('taxReport.confirmation.count', { count: warningCount });
  const mailRecipientLabel = recipientLoading
    ? t('taxReport.loading')
    : recipientError
      ? t('taxReport.recipient.loadFailed')
      : recipientEmail || t('taxReport.recipient.unset');

  // ========== 非 ADMIN ガード ==========
  if (!isAdmin) {
    return <AccessDenied />;
  }

  // ========== Render ==========

  const hasGeneratedVersion = (statusInfo?.version ?? 0) > 0;
  const isSent = statusInfo?.status === 'SENT';
  const reviewedButBlocked = hasGeneratedVersion && statusInfo?.reviewedAt != null && !statusInfo.canSend && !isSent;
  const readyLabel = statusInfo?.contentStale
    ? t('taxReport.ready.regenerate')
    : isSent
      ? t('taxReport.ready.sent')
      : statusInfo?.canSend
        ? t('taxReport.ready.ready')
        : reviewedButBlocked
          ? t('taxReport.ready.checkState')
          : hasGeneratedVersion ? t('taxReport.ready.reviewPending') : t('taxReport.ready.notCreated');
  const readyTone = statusInfo?.contentStale || reviewedButBlocked
    ? 'text-red-600'
    : isSent || statusInfo?.canSend
      ? 'text-emerald-600'
      : 'text-content';
  const readyDotTone = statusInfo?.contentStale || reviewedButBlocked
    ? 'bg-red-500'
    : isSent || statusInfo?.canSend
      ? 'bg-emerald-500'
      : 'bg-content-tertiary';
  const sendabilityLabel = statusInfo?.contentStale || reviewedButBlocked
    ? t('taxReport.sendability.blocked')
    : isSent
      ? t('taxReport.sendability.sent')
      : statusInfo?.canSend
        ? t('taxReport.sendability.ready')
        : hasGeneratedVersion
          ? t('taxReport.sendability.afterReview')
        : t('taxReport.sendability.notCreated');
  const sendabilityTone = statusInfo?.contentStale || reviewedButBlocked
    ? 'text-red-600'
    : statusInfo?.canSend
      ? 'text-emerald-600'
      : 'text-content-secondary';

  return (
    <div className="system-page" data-system-page="TaxReportPage">
      <PageHeader
        title={t('taxReport.title')}
        hideIcon
        backButtonClassName="md:hidden"
        actions={(
          <div className="flex items-center gap-2">
            <div className="system-panel flex min-h-[48px] items-center overflow-hidden rounded-xl border border-line bg-surface-card shadow-sm">
              <button type="button" aria-label={t('taxReport.previousMonth')} onClick={() => changeMonth(-1)} disabled={generating || currentMonthIndex <= MIN_REPORT_MONTH_INDEX} className="system-action min-h-[48px] min-w-[48px] border-r border-line text-lg text-content-secondary hover:bg-surface-alt disabled:opacity-50">‹</button>
              <span className="system-number min-w-[150px] px-4 text-center text-sm font-bold tabular-nums text-content md:text-base">{t('taxReport.monthLabel', { year, month })}</span>
              <button type="button" aria-label={t('taxReport.nextMonth')} onClick={() => changeMonth(1)} disabled={generating || currentMonthIndex >= MAX_REPORT_MONTH_INDEX} className="system-action min-h-[48px] min-w-[48px] border-l border-line text-lg text-content-secondary hover:bg-surface-alt disabled:opacity-50">›</button>
            </div>
            <MonthButton
              value={`${year}-${String(month).padStart(2, '0')}`} min="2000-01" max="2100-12"
              ariaLabel={t('taxReport.monthPicker')} disabled={generating} testId="tax-month-picker"
              onChange={selectMonth}
              className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface-card shadow-sm hover:bg-surface-alt"
            >
              <svg aria-hidden="true" className="h-5 w-5 text-content-secondary" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5" />
              </svg>
            </MonthButton>
          </div>
        )}
      />
      <div className="px-4 pb-8 md:px-6 max-w-[1280px]">
      {/* ===== 修正版必要バナー ===== */}
      {showBanner && (
        <div className="mb-4 rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 flex items-start gap-3">
          <svg className="w-5 h-5 accent-amber shrink-0 mt-0.5" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
          </svg>
          <p className="text-sm font-medium accent-amber">
            {t('taxReport.changedAfterSent')}
          </p>
        </div>
      )}

      {/* ===== 今月の提出判断 ===== */}
      {statusLoading ? (
        <Skeleton className="h-80 rounded-xl mb-5" />
      ) : statusError ? (
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line p-4 mb-4 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm text-content-secondary">{t('taxReport.statusLoadFailed')}</p>
          <button
            onClick={refreshStatus}
            className="system-action px-4 py-2 rounded-lg text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[44px]"
          >
            {t('taxReport.reload')}
          </button>
        </div>
      ) : statusInfo && (
        <>
          <div className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-sm md:mb-10">
          <div className="flex min-h-[86px] flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 md:px-6">
            <span aria-hidden="true" className={`h-3 w-3 rounded-full ${readyDotTone}`} />
            <strong className={`text-lg ${readyTone}`}>{readyLabel}</strong>
            {statusInfo.version > 0 && <span className="text-sm text-content-secondary">{t('taxReport.version', { version: statusInfo.version })}</span>}
            <span className="system-number text-sm text-content-secondary tabular-nums">{t('taxReport.generatedAt', { value: fmtDateTime(statusInfo.generatedAt) })}</span>
            <button type="button" onClick={() => openDetails('tax-report-history')} className="system-action ml-auto min-h-[44px] text-sm font-semibold text-blue-600 hover:underline">{t('taxReport.viewHistory')}</button>
          </div>
          </div>

        <section aria-label={t('taxReport.currentSubmissionAria')} className="system-panel mb-5 overflow-hidden border-y border-line bg-surface-card md:rounded-xl md:border md:shadow-sm">
          <h2 className="border-b border-line px-5 py-4 text-base font-bold text-content md:px-6">{t('taxReport.submissionTitle')}</h2>

          <div className="divide-y divide-line">
            <div className="grid min-h-[92px] items-center gap-3 px-5 py-4 md:grid-cols-[180px_1fr_180px_auto] md:px-6">
              <span className="text-sm font-semibold text-content-secondary">{t('taxReport.reviewLabel')}</span>
              <strong className="text-base text-content">{confirmationStatus}</strong>
              <span className={`text-sm font-semibold ${sendabilityTone}`}>{sendabilityLabel}</span>
              {statusInfo.version > 0 && !statusInfo.contentStale ? (
                <Link to={`/tax-reports/${year}/${month}/review?version=${statusInfo.version}`} className="inline-flex min-h-[44px] items-center justify-start text-sm font-semibold text-blue-600 hover:underline md:justify-end">{t('taxReport.viewContents')}</Link>
              ) : (
                <button type="button" onClick={() => openDetails()} className="system-action min-h-[44px] text-left text-sm font-semibold text-blue-600 hover:underline md:text-right">{t('taxReport.checkGeneratedContents')}</button>
              )}
            </div>

            <div className="grid min-h-[102px] items-center gap-3 px-5 py-4 md:grid-cols-[180px_1fr_180px_auto] md:px-6">
              <span className="text-sm font-semibold text-content-secondary">{t('taxReport.submissionFiles')}</span>
              <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className="system-caption inline-flex h-11 w-9 shrink-0 items-end justify-center rounded border border-blue-300 bg-blue-50 pb-1 text-[10px] font-bold text-blue-700">ZIP</span>
                <span className="min-w-0">
                  <strong className="block truncate text-base text-content">{currentZip?.fileName ?? fallbackFileName('ZIP', year, month)}</strong>
                  {/* 111: 説明の 1 行をその場で差し替える（行は増やさない）。古い ZIP は止めずに知らせる */}
                  {statusInfo.contentStale
                    ? <span data-testid="tax-zip-stale" role="status" className="system-caption mt-1 block truncate text-xs font-semibold text-amber-800" title={t('taxReport.zipStaleHint')}>{t('taxReport.zipStaleHint')}</span>
                    : <span className="system-caption mt-1 block text-xs text-content-secondary">{t('taxReport.threeFileDescription')}</span>}
                </span>
              </div>
              <span className="text-sm text-content-secondary">{t('taxReport.fileCountAndSize', { count: zipMemberCount(statusInfo?.files ?? lastFiles) ?? '—', size: currentZip ? formatBytes(currentZip.byteSize) ?? '—' : '—' })}</span>
              <button type="button" onClick={() => handleDownload('ZIP')} disabled={statusInfo.version === 0} className="system-action min-h-[44px] text-left text-sm font-semibold text-blue-600 hover:underline disabled:text-content-tertiary md:text-right">{t('taxReport.download')}</button>
            </div>

            <div className="grid min-h-[92px] items-center gap-3 px-5 py-4 md:grid-cols-[180px_1fr_180px_auto] md:px-6">
              <span className="text-sm font-semibold text-content-secondary">{t('taxReport.recipient.label')}</span>
              <strong className="text-base text-content">{t('taxReport.recipient.office')}</strong>
              <span className="truncate text-sm text-content-secondary">{mailRecipientLabel}</span>
              <button
                type="button"
                onClick={() => {
                  if (recipientError) {
                    void loadRecipient();
                    return;
                  }
                  setRecipientInput(recipientEmail);
                  setRecipientEditing((open) => !open);
                }}
                disabled={recipientLoading || savingRecipient}
                className="system-action min-h-[44px] text-left text-sm font-semibold text-blue-600 hover:underline disabled:text-content-tertiary md:text-right"
              >{recipientError ? t('taxReport.reload') : recipientEmail ? t('taxReport.recipient.change') : t('taxReport.recipient.set')}</button>
            </div>
            {recipientEditing && !recipientError && (
              <div className="px-5 py-4 md:px-6">
                <label htmlFor="tax-report-main-recipient" className="system-label text-sm font-semibold text-content-secondary">{t('taxReport.recipient.formal')}</label>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <input
                    id="tax-report-main-recipient"
                    aria-label={t('taxReport.recipient.formal')}
                    type="email"
                    maxLength={320}
                    value={recipientInput}
                    onChange={(event) => setRecipientInput(event.target.value)}
                    placeholder="accountant@example.jp"
                    disabled={savingRecipient}
                    className="system-field min-h-[44px] min-w-0 flex-1 rounded-lg border border-line bg-surface-input px-3 text-content disabled:opacity-60"
                  />
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void saveRecipient()} disabled={savingRecipient || recipientInput.trim() === recipientEmail} className="system-action min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-40">{savingRecipient ? t('taxReport.saving') : t('taxReport.save')}</button>
                    <button type="button" onClick={() => { setRecipientInput(recipientEmail); setRecipientEditing(false); }} disabled={savingRecipient} className="system-action min-h-[44px] rounded-lg border border-line px-4 text-sm font-medium text-content-secondary disabled:opacity-50">{t('ui.common.cancel')}</button>
                  </div>
                </div>
                <p className="system-note mt-1 text-xs text-content-secondary">{t('taxReport.recipient.note')}</p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4 md:px-6">
            <button type="button" onClick={() => openDetails('tax-report-data')} className="system-action min-h-[44px] w-full text-left text-sm font-semibold text-blue-600 hover:underline md:w-auto">{t('taxReport.viewData')}</button>
            <button type="button" onClick={() => openDetails()} className="system-action min-h-[44px] flex-1 whitespace-nowrap rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-alt md:ml-auto md:flex-none md:px-5 md:text-sm">{t('taxReport.openGenerateChecks')}</button>
            {statusInfo.version > 0 && !statusInfo.contentStale ? (
              <Link to={`/tax-reports/${year}/${month}/review?version=${statusInfo.version}`} className="inline-flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 md:flex-none md:px-6 md:text-sm">{t('taxReport.reviewSubmission')}</Link>
            ) : (
              <button type="button" onClick={() => openDetails()} className="system-action min-h-[44px] rounded-lg bg-blue-600 px-6 text-sm font-semibold text-white hover:bg-blue-700">{t('taxReport.startGenerate')}</button>
            )}
          </div>
        </section>

        <ExpenseOpeningCard year={year} month={month} />
        </>
      )}

      {detailsOpen && (
      <section id="tax-report-details" aria-label={t('taxReport.detailsAria')} className="mb-4 scroll-mt-4 rounded-xl border border-line bg-surface-alt/40 p-3 md:p-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-content">{t('taxReport.detailsTitle')}</h2>
          <button type="button" onClick={() => setDetailsOpen(false)} className="system-action min-h-[44px] rounded-lg border border-line bg-surface-card px-4 text-sm font-medium text-content">{t('ui.common.close')}</button>
        </div>
        <div>
      {/* ===== データ状況タイル ===== */}
      {statusLoading ? (
        <div id="tax-report-data" className="grid scroll-mt-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
          {[1, 2, 3, 4, 5, 6].map(i => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
      ) : isArchivedMonth ? (
        // 「データを見る」の飛び先はここ。id と scroll-mt-4 を落とすと openDetails の
        // scrollIntoView が無言で不発になり、携帯では釦が死んで見える
        <p id="tax-report-data" className="system-caption scroll-mt-4 text-content-tertiary mb-4">{t('taxReport.archived.dataHidden')}</p>
      ) : dataStatus && (
        <div id="tax-report-data" className="grid scroll-mt-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
          <DataTile label={t('taxReport.data.purchase')} text={t('taxReport.count', { count: dataStatus.purchaseCount })} />
          <DataTile label={t('taxReport.data.sales')} text={t('taxReport.count', { count: dataStatus.saleCount })} />
          <DataTile label={t('taxReport.data.expenseDeposit')} text={t('taxReport.data.expenseDepositValue', { expenses: dataStatus.expenseCount, deposits: dataStatus.depositCount })} />
          <DataTile
            label={t('taxReport.data.pendingShipments')}
            text={t('taxReport.count', { count: dataStatus.pendingShipmentCount })}
            tone={dataStatus.pendingShipmentCount > 0 ? 'amber' : undefined}
          />
          <DataTile label={t('taxReport.data.voidedPurchases')} text={t('taxReport.count', { count: dataStatus.voidedPurchaseCount })} />
          <DataTile
            label={t('taxReport.data.daysWithoutClose')}
            text={t('taxReport.days', { count: dataStatus.daysWithoutClose })}
            tone={dataStatus.daysWithoutClose > 0 ? 'red' : undefined}
          />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4 items-start">
        {/* ===== 事前チェック ===== */}
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
          <div className={`flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${preflightChecksOpen ? 'border-b border-line' : ''}`}>
            <div className="min-w-0">
              <h3 className="system-section-title text-sm font-bold text-content">
                {t('taxReport.preflight.title')}
                {lastPreflightLabel && (
                  <span className="system-caption ml-2 text-2xs font-normal text-content-tertiary">
                    {t('taxReport.preflight.lastCheck', { value: lastPreflightLabel })}
                  </span>
                )}
              </h3>
              <p
                aria-live="polite"
                className={`system-note mt-1 text-xs ${
                  preflightError
                    ? 'accent-red'
                    : preflight === null || preflightRunning
                    ? 'text-content-tertiary'
                    : warningChecks.length === 0
                      ? 'text-content-secondary'
                      : hasErrorCheck ? 'accent-red' : 'accent-amber'
                }`}
              >
                {preflightRunning
                  ? t('taxReport.preflight.checking')
                  : preflightError
                    ? t('taxReport.preflight.failed')
                    : preflight === null
                      ? t('taxReport.preflight.notRun')
                      : warningChecks.length === 0
                        ? preflight.checks.length > 0
                          ? t('taxReport.preflight.clearCount', { count: preflight.checks.length })
                          : t('taxReport.preflight.clear')
                        : t('taxReport.preflight.issueSummary', { items: warningChecks.length, count: warningTargetCount })}
              </p>
            </div>
            <div className="flex w-full shrink-0 items-center justify-end gap-2 sm:w-auto">
              {preflight !== null && !preflightRunning && (
                <button
                  type="button"
                  onClick={() => {
                    setPreflightChecksOpen(open => !open);
                    setShowAllPreflightChecks(false);
                  }}
                  aria-expanded={preflightChecksOpen}
                  aria-controls="tax-report-preflight-results"
                  aria-label={preflightChecksOpen ? t('taxReport.preflight.closeResultsAria') : t('taxReport.preflight.openResultsAria')}
                  className="system-action min-h-[44px] rounded-lg px-3 text-xs font-medium text-blue-600 hover:bg-blue-500/5"
                >
                  {preflightChecksOpen ? t('taxReport.preflight.closeResults') : t('taxReport.preflight.viewResults')}
                </button>
              )}
              {/* 引数なしで呼ぶ: クリックイベントを runPreflight の force に流さない */}
              <button
                onClick={() => runPreflight()}
                disabled={preflightRunning}
                className="system-action min-h-[44px] rounded-lg border border-line bg-surface-alt px-3 py-1.5 text-xs font-medium text-content transition-colors hover:bg-surface-hover disabled:opacity-50"
              >
                {preflightRunning ? t('taxReport.preflight.checkingPlain') : preflightError ? t('taxReport.retry') : preflight ? t('taxReport.preflight.rerun') : t('taxReport.preflight.run')}
              </button>
            </div>
          </div>
          {materialDialogOpen && (
            <TaxMaterialUnconfirmedDialog
              onClose={(changed) => {
                setMaterialDialogOpen(false);
                if (changed) void runPreflight(true);
              }}
            />
          )}
          {preflightChecksOpen && preflight !== null && !preflightRunning && (
            preflight.checks.length === 0 ? (
              <p id="tax-report-preflight-results" className="px-4 py-5 text-sm text-content-secondary text-center">
                {t('taxReport.preflight.noIssues')}
              </p>
            ) : (
              <div id="tax-report-preflight-results">
                {displayedPreflightChecks.length === 0 ? (
                  <p className="px-4 py-5 text-center text-sm text-content-secondary">
                    {t('taxReport.preflight.noIssues')}
                  </p>
                ) : (
                  <ul className="divide-y divide-line">
                    {displayedPreflightChecks.map((c) => {
                      const samples = sampleSlipNosOf(c);
                      const expanded = expandedCodes.includes(c.code);
                      const hasIssue = c.count > 0;
                      return (
                        <li
                          key={c.code}
                          className={`px-4 py-2.5 text-sm ${
                            !hasIssue ? '' : c.severity === 'ERROR' ? 'bg-red-500/5' : 'bg-amber-500/5'
                          }`}
                        >
                    <div className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`shrink-0 font-bold ${
                          !hasIssue ? 'text-content-tertiary' : c.severity === 'ERROR' ? 'accent-red' : 'accent-amber'
                        }`}
                      >
                        {!hasIssue ? '—' : c.severity === 'ERROR' ? '✗' : '⚠'}
                      </span>
                      <span className={`flex-1 ${
                        !hasIssue ? 'text-content-secondary' : c.severity === 'ERROR' ? 'accent-red' : 'accent-amber'
                      }`}>
                        {hasIssue && (
                          <span className="sr-only">{c.severity === 'ERROR' ? t('taxReport.errorLabel') : t('taxReport.warningLabel')}</span>
                        )}
                        {c.message}
                      </span>
                      <span className="system-caption system-number shrink-0 text-xs text-content-tertiary tabular-nums">{t('taxReport.count', { count: c.count })}</span>
                      {/* 預検12だけは「見つける」で終わらず、その場で直せる（補完は冪等・二段確認） */}
                      {c.code === 'SALE_NOT_IN_REPORT' && c.count > 0 && (
                        <button
                          type="button"
                          onClick={openBackfillPreview}
                          disabled={backfillBusy}
                          className="system-action shrink-0 px-2 py-0.5 rounded-md text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors"
                        >
                          {t('taxReport.preflight.backfill')}
                        </button>
                      )}
                      {/* 裁定 207: 未確認の品名はその場の窓で確定できる */}
                      {c.code === 'TAX_MATERIAL_UNCONFIRMED' && c.count > 0 && (
                        <button
                          type="button"
                          onClick={() => setMaterialDialogOpen(true)}
                          className="system-action shrink-0 px-2 py-0.5 rounded-md text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 transition-colors"
                        >
                          {t('taxMaterial.reminder.open')}
                        </button>
                      )}
                      {/* 預検13 も「見つける」で終わらせない。直す場所は買掛金画面なので、そこへ渡す */}
                      {c.code === 'UNPAID_PAYABLE' && c.count > 0 && (
                        <a
                          href="/payables"
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t('taxReport.preflight.payablesTitle')}
                          className="system-caption shrink-0 px-2 py-0.5 rounded-md text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 transition-colors"
                        >
                          {t('taxReport.preflight.openPayables')}
                        </a>
                      )}
                      {samples.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedCodes(prev => toggleExpandedCode(prev, c.code))}
                          aria-expanded={expanded}
                          className="system-action shrink-0 text-xs font-medium text-content-secondary underline decoration-dotted underline-offset-2 hover:text-content transition-colors"
                        >
                          {t('taxReport.preflight.targetSlips')} {expanded ? '▲' : '▼'}
                        </button>
                      )}
                    </div>
                    {expanded && samples.length > 0 && (
                      <div className="mt-2 pl-6 flex flex-wrap items-center gap-1.5">
                        {samples.map(no => (
                          <a
                            key={no}
                            href={slipHistoryUrl(no)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={t('taxReport.preflight.slipTitle', { slipNo: no })}
                            className="system-caption system-number px-2 py-0.5 rounded-md text-xs font-medium tabular-nums text-blue-600 dark:text-blue-400 bg-surface-alt border border-line hover:bg-surface-hover transition-colors"
                          >
                            No.{no}
                          </a>
                        ))}
                        {samples.length < c.count && (
                          <span className="system-caption text-2xs text-content-tertiary">
                            {t('taxReport.preflight.sampleNote')}
                          </span>
                        )}
                      </div>
                    )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {preflight.checks.length > warningChecks.length && (
                  <div className="border-t border-line px-4 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => setShowAllPreflightChecks(show => !show)}
                      aria-expanded={showAllPreflightChecks}
                      className="system-action min-h-[44px] px-2 text-xs font-medium text-content-secondary hover:text-content"
                    >
                      {showAllPreflightChecks
                        ? (warningChecks.length > 0 ? t('taxReport.preflight.onlyIssues') : t('taxReport.preflight.backToSummary'))
                        : t('taxReport.preflight.viewAll', { count: preflight.checks.length })}
                    </button>
                  </div>
                )}
              </div>
            )
          )}
        </div>

        {/* ===== 生成 ===== */}
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
          <div className="px-4 py-3 border-b border-line">
            <h3 className="system-section-title text-sm font-bold text-content">{t('taxReport.generate.title')}</h3>
          </div>
          <div className="p-4 space-y-3">
            <p className="system-note text-xs text-content-tertiary">
              {t('taxReport.generate.note')}
            </p>
            {btnState.needsReason && (
              <div>
                <label htmlFor="tax-correction-reason" className="system-label text-xs text-content-secondary mb-1 block">
                  {t('taxReport.generate.reason')}
                </label>
                <textarea
                  id="tax-correction-reason"
                  value={correctionReason}
                  onChange={e => setCorrectionReason(e.target.value)}
                  rows={3}
                  className="system-field w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content    resize-y"
                  placeholder={t('taxReport.generate.reasonPlaceholder')}
                />
              </div>
            )}
            {/* 退避の警告は月ごとに決まる。この月の状態が返るまでは釦ごと骨架、返ったら一度で画く
                （生成・送信済みの後の取り直しでは骨架へ戻さない —— 月が同じなら退避は変わらない） */}
            {statusLoading && statusDoneMonth !== `${year}-${month}` ? (
              <Skeleton className="h-11 rounded-xl" data-testid="tax-report-generate-skeleton" />
            ) : <>
              {isArchivedMonth && (
                <Alert variant="warning" className="mb-1" data-testid="tax-report-archived-banner" data-no-jump="initial">
                  {t('taxReport.archived.banner', { cutoff: archivedCutoff })}
                  {archivedState === 'archived-no-report' && <div className="mt-1">{t('taxReport.archived.noReport')}</div>}
                </Alert>
              )}
              <button
                onClick={handleGenerateClick}
                disabled={btnState.disabled || preflightRunning || isArchivedMonth}
                title={btnState.disabledReason ?? undefined}
                className="system-action w-full px-4 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
              >
                {preflightRunning ? t('taxReport.preflight.checkingPlain') : btnState.label}
              </button>
              {btnState.disabledReason && !generating && (
                <p className="system-note text-xs accent-amber">{btnState.disabledReason}</p>
              )}
            </>}
          </div>
        </div>
      </div>

      {/* ===== ファイル一覧 ===== */}
      {generatedOnce && (
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden mb-4">
          <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2 flex-wrap">
            <h3 className="system-section-title text-sm font-bold text-content">{t('taxReport.files.title')}</h3>
            <details className="text-sm text-content-secondary">
              <summary className="min-h-[44px] cursor-pointer py-2">{t('taxReport.files.manualActions')}</summary>
              <div className="mt-2 flex items-center gap-2">
                <button
                  onClick={openMailModal}
                  className="system-action px-4 py-2 rounded-lg text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[44px]"
                >
                  {t('taxReport.mailDraft.title')}
                </button>
                <button
                  onClick={() => setSentConfirmOpen(true)}
                  disabled={!canMarkSent}
                  title={canMarkSent ? undefined : t('taxReport.files.markSentDisabled')}
                  className="system-action px-4 py-2 rounded-lg text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors disabled:opacity-50 min-h-[44px]"
                >
                  {t('taxReport.files.manualMarkSent')}
                </button>
              </div>
            </details>
          </div>
          <ul className="divide-y divide-line">
            {TAX_REPORT_FILE_ORDER.map(fileType => {
              const isZip = fileType === 'ZIP';
              const meta =
                statusInfo?.files?.find(f => f.fileType === fileType) ??
                lastFiles?.find(f => f.fileType === fileType);
              const fileName = meta?.fileName ?? fallbackFileName(fileType, year, month);
              const sizeLabel = formatBytes(meta?.byteSize);
              const detail = [
                sizeLabel,
                meta?.rowCount != null ? t('taxReport.rows', { count: meta.rowCount.toLocaleString(locale) }) : null,
              ].filter(Boolean).join(t('taxReport.separator'));
              return (
                <li key={fileType} className="px-4 py-2.5 flex items-center gap-3">
                  <span className={`text-sm ${isZip ? 'font-bold text-content' : 'text-content-secondary'}`}>
                    {fileLabel(fileType, t)}
                  </span>
                  <span className="system-caption hidden md:inline text-xs text-content-tertiary font-mono truncate flex-1">
                    {fileName}
                  </span>
                  {detail && (
                    <span className="system-caption system-number shrink-0 text-xs text-content-secondary tabular-nums">
                      {detail}
                    </span>
                  )}
                  <button
                    onClick={() => handleDownload(fileType)}
                    className={`system-action ml-auto md:ml-0 shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors min-h-[36px] ${
                      isZip
                        ? 'bg-blue-600 hover:bg-blue-700 text-white'
                        : 'text-content bg-surface-alt border border-line hover:bg-surface-hover'
                    }`}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
                    </svg>
                    {t('taxReport.download')}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* ===== 履歴 ===== */}
      <div id="tax-report-history" className="system-panel scroll-mt-4 bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 border-b border-line">
          <h3 className="system-section-title text-sm font-bold text-content">{t('taxReport.history.title')}</h3>
        </div>
        {historyLoading ? (
          <div className="p-4 space-y-2">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-8 rounded" />)}
          </div>
        ) : history.length === 0 ? (
          <p className="py-8 text-center text-sm text-content-secondary">{t('taxReport.history.empty')}</p>
        ) : (
          <div className="system-data-region overflow-x-auto">
            <table className="system-table w-full text-sm min-w-[760px]">
              <thead>
                <tr className="bg-surface-alt border-b border-line">
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('taxReport.history.month')}</th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary">{t('taxReport.history.version')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('taxReport.history.status')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('taxReport.history.generatedAt')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('taxReport.history.sentAt')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('taxReport.history.operator')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('taxReport.history.reason')}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => {
                  const superseded = h.version < (latestVersionByMonth.get(h.yearMonth) ?? 0);
                  return (
                    <tr
                      key={`${h.yearMonth}-v${h.version}`}
                      className={`border-b border-line last:border-b-0 ${superseded ? 'opacity-60' : ''}`}
                    >
                      <td className={`system-number px-3 py-2 tabular-nums text-content ${superseded ? 'line-through' : ''}`}>
                        {h.yearMonth}
                      </td>
                      <td className={`system-number px-3 py-2 text-center tabular-nums text-content-secondary ${superseded ? 'line-through' : ''}`}>
                        {t('taxReport.version', { version: h.version })}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge status={h.status} t={t} />
                      </td>
                      <td className={`system-number px-3 py-2 text-xs text-content-secondary tabular-nums ${superseded ? 'line-through' : ''}`}>
                        {fmtDateTime(h.generatedAt)}
                      </td>
                      <td className={`system-number px-3 py-2 text-xs text-content-secondary tabular-nums ${superseded ? 'line-through' : ''}`}>
                        {fmtDateTime(h.sentAt)}
                      </td>
                      <td className={`px-3 py-2 text-xs text-content-secondary ${superseded ? 'line-through' : ''}`}>
                        {h.operatorName}
                      </td>
                      <td className={`px-3 py-2 text-xs text-content-secondary ${superseded ? 'line-through' : ''}`}>
                        {h.correctionReason || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </div>
      </section>
      )}

      {/* ===== メール下書きモーダル ===== */}
      {mailOpen && (
        <div
          role="presentation"
          className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
          onClick={(e) => { if (e.target === e.currentTarget) setMailOpen(false); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('taxReport.mailDraft.title')}
            className="system-panel bg-surface-card rounded-none md:rounded-2xl shadow-2xl w-full md:w-[640px] h-full md:h-auto md:max-h-[90vh] overflow-hidden flex flex-col"
          >
            <div className="px-6 py-4 bg-slate-700 flex items-center justify-between shrink-0">
              <h3 className="text-lg font-bold text-white">{t('taxReport.mailDraft.title')}</h3>
              <button
                onClick={() => setMailOpen(false)}
                className="system-action text-white/70 hover:text-white transition-colors"
                aria-label={t('ui.common.close')}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              {mailLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-10 rounded-lg" />
                  <Skeleton className="h-10 rounded-lg" />
                  <Skeleton className="h-10 rounded-lg" />
                  <Skeleton className="h-32 rounded-lg" />
                </div>
              ) : mailDraft === null ? (
                <p className="py-8 text-center text-sm text-content-secondary">
                  {t('taxReport.mailDraft.failed')}
                </p>
              ) : (
                <>
                  <div>
                    <label htmlFor="tax-mail-to" className="system-label text-xs text-content-secondary mb-1 block">{t('taxReport.mailDraft.to')}</label>
                    <div className="flex items-center gap-2">
                      <input
                        id="tax-mail-to"
                        type="text"
                        readOnly
                        value={mailDraft.to}
                        className="system-field flex-1 border border-line rounded-lg px-3 py-2 text-sm bg-surface-alt text-content  min-h-[44px]"
                      />
                      <CopyButton text={mailDraft.to} label={t('taxReport.mailDraft.recipient')} t={t} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="tax-mail-cc" className="system-label text-xs text-content-secondary mb-1 block">CC</label>
                    <div className="flex items-center gap-2">
                      <input
                        id="tax-mail-cc"
                        type="text"
                        readOnly
                        value={mailDraft.cc || '—'}
                        className="system-field flex-1 border border-line rounded-lg px-3 py-2 text-sm bg-surface-alt text-content  min-h-[44px]"
                      />
                      <CopyButton text={mailDraft.cc} label="CC" t={t} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="tax-mail-subject" className="system-label text-xs text-content-secondary mb-1 block">{t('taxReport.mailDraft.subject')}</label>
                    <div className="flex items-center gap-2">
                      <input
                        id="tax-mail-subject"
                        type="text"
                        readOnly
                        value={mailDraft.subject}
                        className="system-field flex-1 border border-line rounded-lg px-3 py-2 text-sm bg-surface-alt text-content  min-h-[44px]"
                      />
                      <CopyButton text={mailDraft.subject} label={t('taxReport.mailDraft.subject')} t={t} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="tax-mail-body" className="system-label text-xs text-content-secondary mb-1 block">{t('taxReport.mailDraft.body')}</label>
                    <div className="flex items-start gap-2">
                      <textarea
                        id="tax-mail-body"
                        readOnly
                        value={mailDraft.body}
                        rows={8}
                        className="system-field flex-1 border border-line rounded-lg px-3 py-2 text-sm bg-surface-alt text-content  resize-y"
                      />
                      <CopyButton text={mailDraft.body} label={t('taxReport.mailDraft.body')} t={t} />
                    </div>
                  </div>
                  <p className="system-note text-xs accent-amber font-medium">
                    {t('taxReport.mailDraft.afterSend')}
                  </p>
                </>
              )}
            </div>

            <div className="px-6 py-4 border-t border-line flex justify-end gap-3 shrink-0">
              <button
                onClick={() => setMailOpen(false)}
                className="system-action px-5 py-2.5 rounded-xl text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[44px]"
              >
                {t('ui.common.close')}
              </button>
              {mailDraft && (
                <a
                  href={buildMailtoUrl(mailDraft)}
                  className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors min-h-[44px] inline-flex items-center"
                >
                  {t('taxReport.mailDraft.openClient')}
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===== 警告確認（force 生成） ===== */}
      <ConfirmDialog
        open={warnConfirmOpen}
        onConfirm={() => { setWarnConfirmOpen(false); doGenerate(true); }}
        onCancel={() => setWarnConfirmOpen(false)}
        title={t('taxReport.warningDialog.title')}
        message={
          warningChecks.length > 0
            ? t('taxReport.warningDialog.message', { warnings: warningChecks
                .map(w => `${w.message}${t('taxReport.countParenthetical', { count: w.count })}`)
                .join(' / ') })
            : t('taxReport.warningDialog.messageEmpty')
        }
        variant="warning"
        confirmText={t('taxReport.warningDialog.confirm')}
      />

      {/* ===== 送付済確認 ===== */}
      <ConfirmDialog
        open={sentConfirmOpen}
        onConfirm={handleMarkSent}
        onCancel={() => setSentConfirmOpen(false)}
        title={t('taxReport.markSentDialog.title')}
        message={t('taxReport.markSentDialog.message', { year, month, version: currentVersion > 0 ? currentVersion : '-' })}
        variant="confirm"
        confirmText={t('taxReport.markSentDialog.confirm')}
      />

      {/* ===== 派生出荷の補完（預検12の実行体・二段確認の2段目） ===== */}
      {backfillPreview && (
        <Modal
          title={t('taxReport.backfill.title', { year, month })}
          onClose={() => setBackfillPreview(null)}
          maxWidth="max-w-2xl"
        >
          <div className="space-y-3 p-4">
            <p className="text-sm text-content-secondary">
              {t('taxReport.backfill.introBefore', { count: backfillPreview.count, amount: formatYen(backfillPreview.totalAmount) })}
              <span className="font-semibold">{t('taxReport.backfill.awaitingPayment')}</span>
              {t('taxReport.backfill.introAfter')}
            </p>
            <div className="system-data-region overflow-x-auto border border-line rounded-lg">
              <table className="system-table w-full text-sm">
                <thead>
                  <tr className="bg-surface-alt text-xs text-content-secondary">
                    <th className="px-3 py-1.5 text-left">{t('taxReport.backfill.slip')}</th>
                    <th className="px-3 py-1.5 text-left">{t('taxReport.backfill.date')}</th>
                    <th className="px-3 py-1.5 text-left">{t('taxReport.backfill.buyer')}</th>
                    <th className="px-3 py-1.5 text-right">{t('taxReport.backfill.amountTaxIncluded')}</th>
                    <th className="px-3 py-1.5 text-center">{t('taxReport.backfill.payment')}</th>
                    <th className="px-3 py-1.5 text-left">{t('taxReport.backfill.status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {backfillPreview.rows.map((r) => (
                    <tr key={r.slipId} className={r.blocked ? 'bg-amber-500/5' : undefined}>
                      <td className="system-number px-3 py-1.5 tabular-nums">No.{r.slipNo}</td>
                      <td className="system-number px-3 py-1.5 tabular-nums">{r.transactionDate ?? '—'}</td>
                      <td className="px-3 py-1.5">{r.customerName ?? '—'}</td>
                      <td className="system-number px-3 py-1.5 text-right tabular-nums">
                        {formatYen(r.totalAmount)}
                      </td>
                      <td className="px-3 py-1.5 text-center">
                        {paymentLabel(r.paymentMethod, t)}
                      </td>
                      <td className={`px-3 py-1.5 text-xs ${r.blocked ? 'accent-amber' : 'text-content-tertiary'}`}>
                        {r.result}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {backfillPreview.blockedCount > 0 && (
              <p className="system-note text-xs accent-amber">
                {t('taxReport.backfill.blockedNote', { count: backfillPreview.blockedCount })}
              </p>
            )}
            {backfillPreview.rows.some((r) => !r.blocked && r.paymentMethod === 'CASH') && (
              <p className="system-note text-xs accent-amber">
                {t('taxReport.backfill.cashNote')}
              </p>
            )}
            <p className="system-note text-xs text-content-tertiary">
              {t('taxReport.backfill.idempotentNote')}
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setBackfillPreview(null)}
                className="system-action px-4 py-2 rounded-lg text-sm font-medium text-content-secondary bg-surface-alt hover:bg-surface-hover transition-colors"
              >
                {backfillPreview.count > 0 ? t('ui.common.cancel') : t('ui.common.close')}
              </button>
              {backfillPreview.count > 0 && (
                <button
                  type="button"
                  onClick={() => executeBackfill(backfillPreview)}
                  disabled={backfillBusy}
                  className="system-action px-4 py-2 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  {backfillBusy ? t('taxReport.backfill.running') : t('taxReport.backfill.action', { count: backfillPreview.count })}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      </div>
    </div>
  );
}
