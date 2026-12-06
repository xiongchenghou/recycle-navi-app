import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import type {
  TaxReportMailDraft,
  TaxReportReviewFileRows,
  TaxReportReviewFileType,
  TaxReportReviewResponse,
  TaxReportReviewSummary,
} from '../types';
import { taxReportApi } from '../api/taxReports';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import { AccessDenied } from '../components/RequireRole';
import ConfirmDialog from '../components/ConfirmDialog';
import PageHeader from '../components/PageHeader';
import QuantityBreakdownView from '../components/QuantityBreakdownView';
import { Skeleton } from '../components/ui';
import LoadCheckFailed from '../components/ui/LoadCheckFailed';
import { formatYen } from '../utils/money';
import { createEpochGuard } from '../utils/epochGuard';
import { fallbackFileName, parseContentDispositionFileName, slipHistoryUrl, taxReportListUrl } from '../utils/taxReport';
import { archivedMonthState } from '../utils/taxReportArchivedMonth';
import { useI18n } from '../i18n/useI18n';
import type { Locale, TranslateParams, TranslationKey } from '../i18n';

type TaxReviewTranslate = (key: TranslationKey, params?: TranslateParams) => string;

const FILE_TABS: TaxReportReviewFileType[] = ['PURCHASE', 'SALES', 'EXPENSE'];

function fileLabel(type: TaxReportReviewFileType, t: TaxReviewTranslate): string {
  if (type === 'PURCHASE') return t('taxReview.file.purchase');
  if (type === 'SALES') return t('taxReview.file.sales');
  return t('taxReview.file.expense');
}

function isConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null
    && 'response' in error && (error as { response?: { status?: number } }).response?.status === 409;
}

function dateTime(value: string | null | undefined): string {
  return value ? value.replace('T', ' ').slice(0, 16) : '—';
}

function summaryFor(summaries: TaxReportReviewSummary[], type: TaxReportReviewFileType) {
  return summaries.find((summary) => summary.fileType === type);
}

function SummaryLine({ type, summary, previous, locale, t }: {
  type: TaxReportReviewFileType;
  summary?: TaxReportReviewSummary;
  previous?: TaxReportReviewSummary;
  locale: Locale;
  t: TaxReviewTranslate;
}) {
  const amount = type === 'EXPENSE'
    ? (summary?.totalCredit ?? 0)
    : (summary?.totalAmount ?? 0);
  const prior = type === 'EXPENSE'
    ? (previous?.totalCredit ?? 0)
    : (previous?.totalAmount ?? 0);
  const delta = previous ? amount - prior : null;
  const label = fileLabel(type, t);
  return (
    <section className="border-b border-line py-4 last:border-b-0" aria-label={t('taxReview.summaryAria', { label })}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-semibold text-content">{label}</h2>
        <span className="system-number font-semibold tabular-nums text-content">{formatYen(amount)}</span>
      </div>
      <div className="system-caption system-number mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-content-secondary tabular-nums">
        {type !== 'SALES' && <span>{t('taxReview.count', { count: summary?.rowCount ?? 0 })}</span>}
        {type === 'SALES' && <>{summary?.quantityBreakdown
          ? <QuantityBreakdownView breakdown={summary.quantityBreakdown} compact />
          : <span>{t('taxReview.netWeight', { value: (summary?.totalNetWeightKg ?? 0).toLocaleString(locale, { maximumFractionDigits: 2 }) })}</span>}
        <span>{summary?.shipmentCount == null
          ? t('taxReview.shipmentUnknown', { rows: summary?.detailRowCount ?? 0 })
          : t('taxReview.shipmentCount', { count: summary.shipmentCount, rows: summary?.detailRowCount ?? 0 })}</span></>}
        {type === 'EXPENSE' && <span>{t('taxReview.expenseSummary', {
          opening: formatYen(summary?.openingBalance ?? 0),
          debit: formatYen(summary?.totalDebit ?? 0),
          credit: formatYen(summary?.totalCredit ?? 0),
          closing: formatYen(summary?.closingBalance ?? 0),
        })}</span>}
        {delta !== null && (
          <span aria-label={t('taxReview.previousDeltaAria')}>
            {t('taxReview.previousDelta', { value: `${delta >= 0 ? '+' : ''}${formatYen(delta)}` })}
          </span>
        )}
      </div>
    </section>
  );
}

type BusinessColumn = {
  key: string;
  label: string;
  value: (row: string[]) => string;
};

function rawValue(file: TaxReportReviewFileRows, row: string[], key: string): string {
  const column = file.columns.find((candidate) => candidate.key.toLowerCase() === key.toLowerCase());
  return column ? row[column.index]?.trim() ?? '' : '';
}

function businessDate(file: TaxReportReviewFileRows, row: string[]): string {
  const date = rawValue(file, row, 'date');
  if (date) return date;
  const year = rawValue(file, row, 'year');
  const month = rawValue(file, row, 'month');
  const day = rawValue(file, row, 'day');
  return year && month && day ? `令和${year}年${month}月${day}日` : '';
}

function numericValue(value: string): number | null {
  const normalized = value.replace(/[^0-9+\-.]/g, '');
  if (!normalized || ['+', '-', '.'].includes(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function businessYen(value: string): string {
  const number = numericValue(value);
  return number == null ? value : formatYen(number);
}

function businessUnitPrice(value: string, locale: Locale): string {
  const number = numericValue(value);
  if (number == null) return value;
  const normalized = value.replace(/[^0-9+\-.]/g, '');
  const fractionDigits = Math.min(normalized.split('.')[1]?.length ?? 0, 2);
  return `¥${number.toLocaleString(locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}`;
}

function businessWeight(value: string, row: string[], locale: Locale): string {
  const number = numericValue(value);
  if (number == null) return value;
  const source = [value, row[4], row[3], row[2]].find(candidate => /\s(?:kg|\S+)\s*$/.test(candidate ?? '')) ?? '';
  const unit = source.trim().match(/\s([^\s]+)$/)?.[1] ?? 'kg';
  return `${number.toLocaleString(locale, { maximumFractionDigits: 2 })} ${unit}`;
}

function businessColumns(file: TaxReportReviewFileRows, locale: Locale, t: TaxReviewTranslate): BusinessColumn[] {
  const column = (key: string, label: string, sourceKey = key, format?: (value: string) => string): BusinessColumn => ({
    key,
    label,
    value: (row) => {
      const value = rawValue(file, row, sourceKey);
      return format && value ? format(value) : value;
    },
  });
  // 凍結 CSV の業務見出しは提出物と同じ日本語を保つ。画面言語で添付内容が
  // 変わったように見せないため、操作 UI の翻訳対象には含めない。
  const date: BusinessColumn = { key: 'businessDate', label: '日付', value: (row) => businessDate(file, row) };

  if (file.fileType === 'PURCHASE') {
    return [
      date,
      column('description', '仕入先・品目摘要'),
      column('amount', '金額', 'credit', businessYen),
      column('balance', '差引残高', 'balance', businessYen),
      column('flag', 'インボイス登録フラグ'),
    ];
  }
  if (file.fileType === 'SALES') {
    return [
      date,
      column('itemName', '品名'),
      { key: 'netWeight', label: '正味重量', value: (row) => businessWeight(rawValue(file, row, 'netWeight'), row, locale) },
      column('unitPriceExcl', '単価（税抜）', 'unitPriceExcl', businessYen),
      column('unitPriceIncl', '単価（税込）', 'unitPriceIncl', (value) => businessUnitPrice(value, locale)),
      column('totalAmount', '金額', 'totalAmount', businessYen),
      column('customerName', '得意先'),
      column('note', '備考'),
    ];
  }
  return [
    date,
    column('description', '摘要'),
    column('deposit', '入金', 'debit', businessYen),
    column('expense', '経費', 'credit', businessYen),
    column('balance', '差引残高', 'balance', businessYen),
  ];
}

function mobileRowTitle(columns: BusinessColumn[], row: string[], t: TaxReviewTranslate): string {
  const date = columns.find((column) => column.key === 'businessDate')?.value(row) ?? '';
  const description = columns.find((column) => ['description', 'itemName', 'customerName'].includes(column.key))?.value(row) ?? '';
  if (date && description) return `${date} ${description}`;
  if (description) return description;
  const firstValueColumn = columns.find((column) => column.value(row));
  return firstValueColumn
    ? `${firstValueColumn.label} ${firstValueColumn.value(row)}`
    : t('taxReview.emptyRow');
}

function RowTable({ file, label, locale, t }: {
  file: TaxReportReviewFileRows | null;
  label: string;
  locale: Locale;
  t: TaxReviewTranslate;
}) {
  if (!file) return <Skeleton className="h-48" />;
  if (file.rows.length === 0) return <p className="py-10 text-center text-sm text-content-secondary">{t('taxReview.noRows')}</p>;
  const columns = businessColumns(file, locale, t);
  const tableWidth = file.fileType === 'SALES' ? 'min-w-[900px]' : 'min-w-[640px]';
  return (
    <>
      <div className="system-data-region hidden overflow-x-auto md:block">
        <table className={`system-table w-full ${tableWidth} text-sm`} aria-label={t('taxReview.versionAria', { label, version: file.version })}>
          <thead className="border-y border-line bg-surface-alt text-xs text-content-secondary">
            <tr>{columns.map((column) => <th key={column.key} scope="col" className="px-3 py-2 text-left font-semibold whitespace-nowrap">{column.label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {file.rows.map((row, rowIndex) => (
              <tr key={`${file.page}-${rowIndex}`}>
                {columns.map((column) => <td key={column.key} className="px-3 py-2 text-content whitespace-nowrap">{column.value(row) || '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line md:hidden" aria-label={t('taxReview.mobileRowsAria', { label, version: file.version })}>
        {file.rows.map((row, rowIndex) => (
          <li key={`${file.page}-${rowIndex}`}>
            <details className="px-4 py-3">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-start justify-between gap-2 font-medium text-content">
                <span className="min-w-0">{mobileRowTitle(columns, row, t)}</span>
                <span className="system-caption shrink-0 pt-0.5 text-xs text-content-secondary">{t('taxReview.details')}</span>
              </summary>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                {columns.map((column) => (
                  <div key={column.key}>
                    <dt className="text-xs text-content-secondary">{column.label}</dt>
                    <dd className="mt-0.5 break-words text-content">{column.value(row) || '—'}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function TaxReportReviewPage() {
  const role = useAuthStore((state) => state.role);
  const { locale, t } = useI18n();
  const { year: yearParam, month: monthParam } = useParams();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const year = Number(yearParam);
  const month = Number(monthParam);
  const version = Number(query.get('version'));
  const validRoute = Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12
    && Number.isInteger(version) && version > 0;
  const [review, setReview] = useState<TaxReportReviewResponse | null>(null);
  const [fileRows, setFileRows] = useState<TaxReportReviewFileRows | null>(null);
  const [tab, setTab] = useState<TaxReportReviewFileType>('PURCHASE');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fileLoading, setFileLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // 最高指示 111: 開いた直後に自動で走る取得（レビュー・凍結 CSV の行）の失敗は上の notice へ差し込まず、
  // その中身が出るはずの場所に出す（表示後に上から押し下げない）。notice は利用者の操作の結果だけ
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmedInSession, setConfirmedInSession] = useState(false);
  const [terminalSent, setTerminalSent] = useState(false);
  const [mailDraft, setMailDraft] = useState<TaxReportMailDraft | null>(null);
  const [mailDraftError, setMailDraftError] = useState(false);
  const [recipientInput, setRecipientInput] = useState('');
  const [savingRecipient, setSavingRecipient] = useState(false);
  const [testAddress, setTestAddress] = useState('');
  const [sending, setSending] = useState<'test' | 'formal' | 'mark' | null>(null);
  const [formalSendDialogOpen, setFormalSendDialogOpen] = useState(false);
  const [manualMarkDialogOpen, setManualMarkDialogOpen] = useState(false);
  const loadEpoch = useRef(createEpochGuard());
  const fileEpoch = useRef(createEpochGuard());
  const draftEpoch = useRef(createEpochGuard());
  const draftIdentity = useRef<string | null>(null);
  const tabRefs = useRef<Partial<Record<TaxReportReviewFileType, HTMLButtonElement | null>>>({});
  const sendInFlight = useRef(false);

  useEffect(() => {
    setReview(null);
    setReviewError(null);
    setRowsError(null);
    setFileRows(null);
    setMailDraft(null);
    setMailDraftError(false);
    setRecipientInput('');
    setSavingRecipient(false);
    setConfirmedInSession(false);
    setTerminalSent(false);
    setFormalSendDialogOpen(false);
    setManualMarkDialogOpen(false);
    setPage(0);
    draftEpoch.current.next();
    draftIdentity.current = null;
  }, [month, version, year]);

  const loadReview = useCallback(async () => {
    if (!validRoute) return;
    const epoch = loadEpoch.current.next();
    setLoading(true);
    setReviewError(null);
    try {
      const result = await taxReportApi.getReview(year, month, version);
      if (loadEpoch.current.isCurrent(epoch)) {
        setReview(result.data);
        setConfirmedInSession(Boolean(result.data.reviewedAt));
        setTerminalSent(result.data.status === 'SENT');
      }
    } catch (error) {
      if (loadEpoch.current.isCurrent(epoch)) setReviewError(getApiErrorMessage(error, t('taxReview.error.review')));
    } finally {
      if (loadEpoch.current.isCurrent(epoch)) setLoading(false);
    }
  }, [month, t, validRoute, version, year]);

  const loadRows = useCallback(async () => {
    if (!validRoute) return;
    const epoch = fileEpoch.current.next();
    // 行は要求識別子（version/type/page/query）が変わる瞬間に消す。失敗時に前の表を誤表示しない。
    setFileRows(null);
    setRowsError(null);
    setFileLoading(true);
    try {
      const result = await taxReportApi.getReviewFileRows(year, month, tab, version, page, 50, search);
      if (fileEpoch.current.isCurrent(epoch)) setFileRows(result.data);
    } catch (error) {
      if (fileEpoch.current.isCurrent(epoch)) setRowsError(getApiErrorMessage(error, t('taxReview.error.rows')));
    } finally {
      if (fileEpoch.current.isCurrent(epoch)) setFileLoading(false);
    }
  }, [month, page, search, t, tab, validRoute, version, year]);

  const recoverConflict = useCallback(async () => {
    setMailDraft(null);
    setFileRows(null);
    setPage(0);
    try {
      const status = await taxReportApi.getStatus(year, month);
      if (status.data.version > 0 && status.data.version !== version && !status.data.contentStale) {
        navigate(`/tax-reports/${year}/${month}/review?version=${status.data.version}`, { replace: true });
        return;
      }
    } catch {
      // ステータスも取得不能なら、旧版を操作可能に戻さず一覧へ退避する。
    }
    navigate(taxReportListUrl(year, month), { replace: true });
  }, [month, navigate, version, year]);

  const loadMailDraft = useCallback(async (force = false) => {
    if (!review || review.contentStale || review.status === 'SENT' || terminalSent) return;
    const identity = `${version}:${review.attachmentSha256}`;
    if (!force && draftIdentity.current === identity) return;
    const epoch = draftEpoch.current.next();
    draftIdentity.current = identity;
    setMailDraftError(false);
    try {
      const draft = await taxReportApi.getMailDraft(year, month, version, review.attachmentSha256);
      if (!draftEpoch.current.isCurrent(epoch) || draftIdentity.current !== identity) return;
      setMailDraft(draft.data);
      setRecipientInput(draft.data.to ?? '');
      setNotice(null);
    } catch (error) {
      if (!draftEpoch.current.isCurrent(epoch) || draftIdentity.current !== identity) return;
      if (isConflict(error)) {
        await recoverConflict();
        return;
      }
      setMailDraft(null);
      setMailDraftError(true);
      // 失敗の一文は送付内容の欄（読み込み直す釦の上）に出す。上の notice へ差し込むと画面が押し下がる
    }
  }, [month, recoverConflict, review, terminalSent, version, year]);

  useEffect(() => { void loadReview(); }, [loadReview]);
  useEffect(() => { void loadRows(); }, [loadRows]);

  const reviewed = Boolean(review?.reviewedAt || confirmedInSession);
  const recipientDirty = mailDraft !== null && recipientInput.trim() !== (mailDraft.to ?? '').trim();
  const recipientConfigured = Boolean(mailDraft?.to?.trim());
  useEffect(() => {
    if (reviewed) void loadMailDraft();
  }, [loadMailDraft, reviewed]);

  const currentTabLabel = useMemo(() => fileLabel(tab, t), [t, tab]);

  const selectTab = useCallback((nextTab: TaxReportReviewFileType) => {
    setTab(nextTab);
    setPage(0);
    setSearch('');
  }, []);

  const handleTabKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>, current: TaxReportReviewFileType) => {
    const currentIndex = FILE_TABS.indexOf(current);
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight': nextIndex = (currentIndex + 1) % FILE_TABS.length; break;
      case 'ArrowLeft': nextIndex = (currentIndex - 1 + FILE_TABS.length) % FILE_TABS.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = FILE_TABS.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const next = FILE_TABS[nextIndex];
    selectTab(next);
    tabRefs.current[next]?.focus();
  }, [selectTab]);

  const handleConfirm = useCallback(async () => {
    if (!review || review.contentStale || confirming) return;
    setConfirming(true);
    try {
      await taxReportApi.confirmReview(year, month, { version, attachmentSha256: review.attachmentSha256 });
      // 確認の mutation はここで確定。草稿取得の失敗と混ぜて「確認失敗」にしない。
      setConfirmedInSession(true);
      setNotice(null);
      toast.success(t('taxReview.toast.confirmed', { version }));
    } catch (error) {
      if (isConflict(error)) await recoverConflict();
      else setNotice(getApiErrorMessage(error, t('taxReview.error.confirm')));
    } finally {
      setConfirming(false);
    }
  }, [confirming, month, recoverConflict, review, t, version, year]);

  const handleDownload = useCallback(async () => {
    try {
      const result = await taxReportApi.downloadFile(year, month, tab, version);
      const disposition = (result.headers as Record<string, string | undefined>)['content-disposition'];
      const name = parseContentDispositionFileName(disposition) || fallbackFileName(tab, year, month);
      const url = window.URL.createObjectURL(new Blob([result.data]));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      setNotice(getApiErrorMessage(error, t('taxReview.error.download')));
    }
  }, [month, t, tab, version, year]);

  const handleSaveRecipient = useCallback(async () => {
    if (!mailDraft || savingRecipient || !recipientDirty) return;
    setSavingRecipient(true);
    try {
      await taxReportApi.saveTaxReportRecipient({ email: recipientInput.trim() });
      // 宛先は草稿摘要の一部。保存後はサーバーで新しい摘要を作り直し、旧摘要を送らない。
      draftIdentity.current = null;
      await loadMailDraft(true);
      toast.success(t('taxReview.toast.recipientSaved'));
    } catch (error) {
      setNotice(getApiErrorMessage(error, t('taxReview.error.recipientSave')));
    } finally {
      setSavingRecipient(false);
    }
  }, [loadMailDraft, mailDraft, recipientDirty, recipientInput, savingRecipient, t]);

  const send = useCallback(async (kind: 'test' | 'formal' | 'mark') => {
    if (!review || sendInFlight.current) return;
    if (kind === 'test' && !testAddress.trim()) {
      setNotice(t('taxReview.notice.testRecipientRequired'));
      return;
    }
    const data = { version, attachmentSha256: review.attachmentSha256 };
    const draftSha256 = mailDraft?.draftSha256;
    if (kind === 'formal' && (!recipientConfigured || recipientDirty)) {
      setNotice(t('taxReview.notice.formalRecipientRequired'));
      return;
    }
    if (kind === 'formal' && !draftSha256) {
      setNotice(t('taxReview.notice.draftRequired'));
      return;
    }
    sendInFlight.current = true;
    setSending(kind);
    try {
      let terminalAcknowledged = false;
      if (kind === 'mark') {
        const marked = await taxReportApi.markSent(year, month, data);
        terminalAcknowledged = Boolean(marked.data.sentAt);
      } else if (kind === 'test') {
        await taxReportApi.sendMail(year, month, { ...data, to: testAddress.trim() });
      } else if (draftSha256) {
        const sent = await taxReportApi.sendMail(year, month, { ...data, draftSha256 });
        terminalAcknowledged = sent.data.test === false;
      }
      if (terminalAcknowledged) {
        // 成功した mutation が送付済みの根拠。以後の再照会は表示の補助で、失敗しても操作を戻さない。
        setTerminalSent(true);
        setMailDraft(null);
        setNotice(t('taxReview.notice.sent'));
        void taxReportApi.getStatus(year, month).catch(() => undefined);
      }
      toast.success(kind === 'test'
        ? t('taxReview.toast.testSent')
        : kind === 'formal'
          ? t('taxReview.toast.formalSent')
          : t('taxReview.toast.markedSent'));
    } catch (error) {
      if (isConflict(error)) await recoverConflict();
      else setNotice(getApiErrorMessage(error, t('taxReview.error.send')));
    } finally {
      sendInFlight.current = false;
      setSending(null);
    }
  }, [mailDraft, month, recipientConfigured, recipientDirty, recoverConflict, review, t, testAddress, version, year]);

  if (role !== 'ADMIN') return <AccessDenied />;
  if (!validRoute) return <><PageHeader title={t('taxReview.title')} /><section aria-label={t('taxReview.regionAria')} className="px-4 md:px-6"><p className="text-sm text-content-secondary">{t('taxReview.invalidVersion')}</p></section></>;

  const previous = review?.previousMonthSummaries ?? [];
  const stale = review?.contentStale === true;
  // 凍結月の判断は前端で 1 か所（utils/taxReportArchivedMonth）。JSX に直書きしない。
  // レビュー画面は必ず既存の版を開いているので 'archived-no-report' には落ちない。
  const archived = archivedMonthState(review) !== 'not-archived';
  const terminal = terminalSent || review?.status === 'SENT';
  return (
    <div className="system-page" data-system-page="TaxReportReviewPage">
      <PageHeader
        title={t('taxReview.title')}
        subtitle={t('taxReview.subtitle', { year, month, version })}
        actions={<Link to={taxReportListUrl(year, month)} className="min-h-[44px] inline-flex items-center px-3 text-sm text-blue-600 dark:text-blue-400">{t('taxReview.backToList')}</Link>}
      />
      <section aria-label={t('taxReview.regionAria')} className="px-4 pb-8 md:px-6 md:pb-10 max-w-[1320px]">
        {notice && <div role="status" className="mb-4 border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-content">{notice}</div>}
        {/* レビューが取れなかったときは中身の場所に失敗と再取得の口（最高指示 111 ④ の全体失敗） */}
        {loading ? <Skeleton className="h-36" /> : !review && reviewError ? (
          <LoadCheckFailed message={reviewError} onRetry={() => void loadReview()} />
        ) : review && (
          <>
            <div className="border-y border-line">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
                <strong className="text-content">{t('taxReview.frozen')}</strong>
                <span className="text-content-secondary">{t('taxReview.generatedAt', { value: dateTime(review.generatedAt) })}</span>
                <span className="system-caption font-mono text-xs text-content-secondary" title={review.attachmentSha256}>ZIP SHA-256: {review.attachmentSha256.slice(0, 12)}…</span>
                {stale
                  ? <span className="font-semibold accent-amber">{t('taxReview.stale')}</span>
                  : <span className="font-semibold text-emerald-600">{t('taxReview.current')}</span>}
              </div>
              <div className="grid md:grid-cols-3 md:divide-x md:divide-line">
                {FILE_TABS.map((type) => <div key={type} className="md:px-4 first:pl-0 last:pr-0"><SummaryLine type={type} summary={summaryFor(review.summaries, type)} previous={summaryFor(previous, type)} locale={locale} t={t} /></div>)}
              </div>
            </div>

            {archived && <p className="system-caption text-content-secondary">{t('taxReport.archived.reviewNote')}</p>}

            {review.warnings.length > 0 && (
              <details className="border-b border-line py-3">
                <summary className="min-h-[44px] cursor-pointer py-2 text-sm font-semibold text-content">{t('taxReview.warnings.open', { count: review.warnings.length })}</summary>
                <ul className="space-y-2 pb-2 text-sm text-content-secondary">
                  {review.warnings.map((warning) => <li key={warning.code}>{warning.message}{t('taxReview.countParenthetical', { count: warning.count })} {warning.sampleSlipNos?.map((slip) => <a key={slip} className="ml-1 inline-flex max-md:min-h-[44px] items-center text-blue-600 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" href={slipHistoryUrl(slip)} target="_blank" rel="noreferrer">No.{slip}</a>)}</li>)}
                </ul>
              </details>
            )}

            <section className="mt-8 border-y border-line" aria-labelledby="rows-title">
              <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                <h2 id="rows-title" className="font-bold text-content">{t('taxReview.csv.title')}</h2>
                <button type="button" onClick={() => void handleDownload()} className="system-action min-h-[44px] px-3 text-sm font-medium text-blue-600 underline">{t('taxReview.csv.download', { label: currentTabLabel })}</button>
              </div>
              <div role="tablist" aria-label={t('taxReview.csv.tabsAria')} className="flex border-t border-line">
                {FILE_TABS.map((type) => <button
                  key={type}
                  ref={(element) => { tabRefs.current[type] = element; }}
                  id={`tax-report-tab-${type.toLowerCase()}`}
                  role="tab"
                  aria-controls={`tax-report-panel-${type.toLowerCase()}`}
                  aria-selected={tab === type}
                  tabIndex={tab === type ? 0 : -1}
                  onClick={() => selectTab(type)}
                  onKeyDown={(event) => handleTabKeyDown(event, type)}
                  className={`system-action min-h-[44px] px-4 text-sm font-medium ${tab === type ? 'border-b-2 border-blue-600 text-blue-600' : 'text-content-secondary'}`}
                >{fileLabel(type, t)}</button>)}
              </div>
              {FILE_TABS.map((type) => (
                <div
                  key={type}
                  id={`tax-report-panel-${type.toLowerCase()}`}
                  role="tabpanel"
                  aria-labelledby={`tax-report-tab-${type.toLowerCase()}`}
                  hidden={tab !== type}
                >
                  {tab === type && <>
                    <div className="flex flex-wrap gap-3 border-t border-line p-3">
                      <input aria-label={t('taxReview.searchAria', { label: currentTabLabel })} value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder={t('taxReview.searchPlaceholder')} className="system-field min-h-[44px] flex-1 border border-line bg-surface-input px-3 text-sm text-content" />
                      <span className="system-caption self-center text-xs text-content-secondary">{fileRows
                        ? fileRows.totalElements > 50
                          ? t('taxReview.rowsPaged', { count: fileRows.totalElements })
                          : t('taxReview.rows', { count: fileRows.totalElements })
                        : t('taxReview.loading')}</span>
                    </div>
                    {fileLoading ? <Skeleton className="m-3 h-48" /> : rowsError ? <LoadCheckFailed className="m-3" message={rowsError} onRetry={() => void loadRows()} /> : <RowTable key={`${version}:${tab}:${page}:${search}`} file={fileRows} label={currentTabLabel} locale={locale} t={t} />}
                    {fileRows && fileRows.totalPages > 1 && <nav aria-label={t('taxReview.paginationAria')} className="flex items-center justify-between border-t border-line p-3 text-sm">
                      <button type="button" disabled={page === 0} onClick={() => setPage((current) => current - 1)} className="system-action min-h-[44px] px-3 disabled:opacity-40">{t('taxReview.previous')}</button>
                      <span className="system-number tabular-nums">{t('taxReview.page', { current: page + 1, total: fileRows.totalPages, rows: fileRows.totalElements })}</span>
                      <button type="button" disabled={page + 1 >= fileRows.totalPages} onClick={() => setPage((current) => current + 1)} className="system-action min-h-[44px] px-3 disabled:opacity-40">{t('taxReview.next')}</button>
                    </nav>}
                  </>}
                </div>
              ))}
            </section>

            {terminal ? (
              <section className="mt-6 border-y border-line py-5" aria-label={t('taxReview.sent.regionAria')}>
                <h2 className="text-lg font-bold text-content">{t('taxReview.sent.title')}</h2>
                <p className="mt-1 text-sm text-content-secondary">{t('taxReview.sent.note', { version })}</p>
              </section>
            ) : stale ? (
              <div className="mt-6 border border-amber-500/50 bg-amber-500/10 p-4 text-sm text-content">
                {t('taxReview.stale.note')}<Link to={taxReportListUrl(year, month)} className="ml-2 inline-flex max-md:min-h-[44px] items-center font-semibold text-blue-600 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{t('taxReview.stale.regenerate')}</Link>
              </div>
            ) : mailDraft ? (
              <section className="mt-6 border-y border-line py-5" aria-labelledby="mail-confirmation-title">
                <h2 id="mail-confirmation-title" className="text-lg font-bold text-content">{t('taxReview.mail.title')}</h2>
                <p className="mt-1 text-sm text-content-secondary">{t('taxReview.mail.note', { version })}</p>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  <div>
                    <label htmlFor="tax-report-recipient" className="system-label text-sm text-content-secondary">{t('taxReview.mail.recipient')}</label>
                    <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                      <input
                        id="tax-report-recipient"
                        aria-label={t('taxReview.mail.recipient')}
                        type="email"
                        maxLength={320}
                        value={recipientInput}
                        onChange={(event) => setRecipientInput(event.target.value)}
                        placeholder="accountant@example.jp"
                        disabled={savingRecipient || sending !== null}
                        className="system-field min-h-[44px] min-w-0 flex-1 border border-line bg-surface-input px-3 text-content disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveRecipient()}
                        disabled={!recipientDirty || savingRecipient || sending !== null}
                        className="system-action min-h-[44px] shrink-0 whitespace-nowrap border border-line px-4 text-sm font-medium text-content disabled:opacity-40"
                      >{savingRecipient ? t('taxReview.mail.saving') : t('taxReview.mail.save')}</button>
                    </div>
                    <p aria-live="polite" className={`system-note mt-1 text-xs ${recipientDirty || !recipientConfigured ? 'text-amber-700 dark:text-amber-400' : 'text-content-secondary'}`}>
                      {recipientDirty
                        ? t('taxReview.mail.recipientDirty')
                        : recipientConfigured
                          ? t('taxReview.mail.recipientSaved')
                          : t('taxReview.mail.recipientMissing')}
                    </p>
                  </div>
                  <label className="system-label text-sm text-content-secondary">{t('taxReview.mail.attachment')}<input aria-label={t('taxReview.mail.attachment')} readOnly value={mailDraft.attachmentFileName ?? t('taxReview.mail.attachmentFallback', { version, sha: review.attachmentSha256 })} className="system-field mt-1 min-h-[44px] w-full border border-line bg-surface-alt px-3 text-content" /></label>
                </div>
                <label className="system-label mt-3 block text-sm text-content-secondary">{t('taxReview.mail.subject')}<input readOnly value={mailDraft.subject} className="system-field mt-1 min-h-[44px] w-full border border-line bg-surface-alt px-3 text-content" /></label>
                <label className="system-label mt-3 block text-sm text-content-secondary">{t('taxReview.mail.body')}<textarea readOnly value={mailDraft.body} rows={5} className="system-field mt-1 w-full border border-line bg-surface-alt p-3 text-content" /></label>
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-sm font-semibold text-content">{t('taxReview.mail.testTitle')}</p>
                  <div className="mt-2 flex flex-wrap gap-2"><input aria-label={t('taxReview.mail.testRecipient')} type="email" value={testAddress} onChange={(event) => setTestAddress(event.target.value)} placeholder="test@example.jp" className="system-field min-h-[44px] flex-1 border border-line bg-surface-input px-3 text-sm text-content" /><button type="button" onClick={() => void send('test')} disabled={sending !== null} className="system-action min-h-[44px] border border-line px-4 text-sm font-medium text-content disabled:opacity-50">{t('taxReview.mail.testSend')}</button></div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => setFormalSendDialogOpen(true)} disabled={sending !== null || savingRecipient || recipientDirty || !recipientConfigured} className="system-action min-h-[44px] bg-blue-600 px-5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{t('taxReview.mail.formalSend')}</button><button type="button" onClick={() => setManualMarkDialogOpen(true)} disabled={sending !== null} className="system-action min-h-[44px] border border-line px-4 text-sm text-content-secondary disabled:opacity-50">{t('taxReview.mail.manualMark')}</button></div>
              </section>
            ) : mailDraftError || reviewed ? (
              <section className="mt-6 border-y border-line py-5" aria-label={t('taxReview.mail.reloadRegionAria')}>
                {mailDraftError && <p data-no-jump="replace" role="status" className="mb-2 border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-content">{t('taxReview.notice.reloadDraft', { version })}</p>}
                <p className="text-sm text-content-secondary">{t('taxReview.mail.reloadNote')}</p>
                <button type="button" onClick={() => { draftIdentity.current = null; void loadMailDraft(true); }} className="system-action mt-3 min-h-[44px] border border-line px-4 text-sm font-medium text-content">{t('taxReview.mail.reload')}</button>
              </section>
            ) : (
              <section className="mt-6 border-t border-line pt-5">
                <button type="button" onClick={() => void handleConfirm()} disabled={confirming} className="system-action min-h-[44px] bg-blue-600 px-5 text-sm font-semibold text-white disabled:opacity-50">{confirming ? t('taxReview.confirm.confirming') : t('taxReview.confirm.action', { version })}</button>
              </section>
            )}
          </>
        )}
      </section>
      <ConfirmDialog
        open={formalSendDialogOpen}
        title={t('taxReview.dialog.formalTitle')}
        message={t('taxReview.dialog.formalMessage', {
          version,
          attachment: mailDraft?.attachmentFileName ?? t('taxReview.dialog.formalAttachmentFallback'),
          recipient: mailDraft?.to ?? t('taxReview.dialog.formalRecipientFallback'),
          sha: review?.attachmentSha256 ?? '—',
        })}
        variant="warning"
        confirmText={t('taxReview.dialog.formalConfirm')}
        cancelText={t('ui.common.cancel')}
        onCancel={() => { if (!sendInFlight.current) setFormalSendDialogOpen(false); }}
        onConfirm={() => {
          setFormalSendDialogOpen(false);
          void send('formal');
        }}
      />
      <ConfirmDialog
        open={manualMarkDialogOpen}
        title={t('taxReview.dialog.markTitle')}
        message={t('taxReview.dialog.markMessage', { version })}
        variant="warning"
        confirmText={t('taxReview.dialog.markConfirm')}
        cancelText={t('ui.common.cancel')}
        onCancel={() => { if (!sendInFlight.current) setManualMarkDialogOpen(false); }}
        onConfirm={() => {
          setManualMarkDialogOpen(false);
          void send('mark');
        }}
      />
    </div>
  );
}
