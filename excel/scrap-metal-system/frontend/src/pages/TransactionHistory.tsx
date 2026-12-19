import TestMarkBadge from '../components/TestMarkBadge';
import { SavedScaleTagChip } from '../components/SavedScaleTagChip';
import { useConfirm } from '../hooks/useConfirm';
import { useI18n } from '../i18n/useI18n';
import { customerPatchFromPick } from '../utils/companyApply';
import type { TranslateParams, TranslationKey } from '../i18n';
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import type {
  Slip,
  SlipStatus,
  Operator,
  CustomerDetail,
  SlipAuditLog,
  CustomerTransactionItem,
  SlipPhotoThumb,
  SlipIdThumb,
  CustomerUpsertRequest,
} from '../types';
import { slipApi } from '../api/slips';
import { ledgerGroupOf, loadSlipGroupForEdit, type LedgerGroup } from '../api/slipContinuation';
import { useContinuationStampTotal } from '../hooks/useContinuationStampTotal';
import { cashApi } from '../api/cashManagement';
import { customerApi } from '../api/customers';
import { resolveHistorySlipIdentity } from '../utils/historySlipIdentity';
import { operatorApi } from '../api/statistics';
import { localDateStr, useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useAuthStore } from '../stores/useAuthStore';
import LedgerCancelReasonField from '../components/LedgerCancelReasonField';
import { checkLedgerCancelReason } from '../utils/ledgerCancelReason';
import { canRemoveLedgerRow } from '../utils/cashLedgerRowAction';
import PlateCard from '../components/PlateCard';
import CustomerDetailModal from '../components/CustomerDetailModal';
import HonninEntryLink from '../components/legalLedger/HonninEntryLink';
import InvoiceVerificationBadge from '../components/customer/InvoiceVerificationBadge';
import { useBackClosesLayer } from '../hooks/useBackClosesLayer';
import { useLayer } from '../hooks/useLayer';
import { topLayer } from '../utils/layerStack';
import { platePatch } from '../utils/plateFace';
import {
  FEATURE_COLOR_CHIPS,
  FEATURE_TYPE_CHIPS,
  isChipActive,
  toggleFeatureChip,
} from '../utils/featureChips';
import { compressImage, parsePhotos, serializePhotos } from '../utils/imageCompress';
import {
  CUSTOMER_PHOTO_MAX_BYTES,
  CUSTOMER_PHOTO_MAX_EDGE,
  CUSTOMER_PHOTO_QUALITY,
} from '../utils/customerPhoto';
import { customerIdentityFace } from '../utils/customerIdentityFace';
import { HISTORY_PATH } from '../utils/historyLinks';
import { canPermanentDelete, printedSlipNosAmong } from '../utils/slipPermanentDelete';
import { historyDateFace, historyDateOptions } from '../utils/historyDateFace';
import {
  idsToFetch as customerPhotoIdsToFetch,
  putThumbs as putCustomerPhotoThumbs,
  photoSrc as customerPhotoSrc,
  invalidateCustomerPhoto,
} from '../utils/customerPhotoCache';
import { slipPdfFilename, printSlipGroup } from '../utils/printPdf';
import { toast } from 'sonner';
import HistorySearchBar, { recentSearchKey } from '../components/history/HistorySearchBar';
import HistoryStatsBar from '../components/history/HistoryStatsBar';
import { addHistory } from '../utils/searchHistory';
import { amountSearchQuery, effectiveDateRange, removeQueryKind } from '../utils/historySearchQuery';
import { currentSearchTerms, loadZeroResultHint, type ZeroResultHint } from '../utils/historyZeroResult';
import {
  buildHistoryConditions,
  decodeHistoryUrl,
  encodeHistoryUrl,
  NARROWING_CLEARED,
  summaryConditions,
  highlightRanges,
  HISTORY_URL_KEYS,
  type SlipSearchSummary,
} from '../utils/historySearchBar';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, horizontalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Badge, Button, Skeleton } from '../components/ui';
import { getApiErrorMessage, isQuietReadFailure } from '../api/client';
import { buildItemSummary, snapshotQuantityNumber, snapshotQuantityTotals, snapshotUnit, SUMMARY_ALL_ITEMS } from '../utils/slipItemSummary';
import { auditActionFace, auditActionLabel, auditOperator, auditTime } from '../utils/slipAuditTimeline';
import { avatarInitial, detailDiffLines, detailTaxBasis, detailTaxRate, itemShares, recentSparkHeights } from '../utils/historyDetailFace';
import { type PaymentMethod } from '../utils/payables';
import { isPayLater } from '../utils/payLater';
import PayLaterPayDialog from '../components/PayLaterPayDialog';
import { SLIP_SORTABLE_KEYS, initialSortDir } from '../utils/slipSortColumns';
import { canEditSlipPhotos, canPrintSlip, isReprintStatus, isSaleSlipType } from '../utils/slipActionOptions';
import { printConfirmTarget } from '../utils/printConfirmTarget';
import SlipPhotoPanel from '../components/slip/SlipPhotoPanel';
import HistoryPrintVersionsModal from '../components/history/HistoryPrintVersionsModal';
import CustomerAllSlipsModal from '../components/history/CustomerAllSlipsModal';
import HistoryIdCell, { HistoryIdChip } from '../components/history/HistoryIdCell';
import { idEvidenceFace } from '../utils/idEvidenceFace';
import { openPdfInTab } from '../utils/openPdfTab';
import HistoryIdZoom from '../components/history/HistoryIdZoom';
import { useHistoryIdThumbs } from '../hooks/useHistoryIdThumbs';
import { historyPrintVersionOwner } from '../utils/historyPrintVersions';
import { slipThumbDataUrl } from '../utils/slipPhotos';
import {
  slipTypeFace,
  canCorrectSlipType,
  correctWithPaymentSwitch,
  oppositeSlipType,
  previewCorrectedTotal,
  planBatchCorrection,
  type CorrectableSlipType,
} from '../utils/slipTypeCorrection';
import {
  EMPTY_COLUMN_PREFS,
  HISTORY_COLUMNS,
  moveColumn,
  parseColumnPrefs,
  pinnedLeftOffsets,
  SELECT_COLUMN_PX,
  splitPinnedOrder,
  togglableColumns,
  viewportTier,
  visibleColumnIds,
  type ColumnPrefs,
  type HistoryColumnDef,
  type ViewportTier,
} from '../utils/historyColumns';
import { customerCategoryFace } from '../utils/customerCategory';
import PrintTaskQueuePanel from '../components/PrintTaskQueuePanel';
import SaleRecordConfirmDialog from '../components/SaleRecordConfirmDialog';
import { printTaskApi } from '../api/printTasks';
import PageHeader from '../components/PageHeader';
import { isDeferredPayment } from '../utils/slipStatusLabels';
import { saleSlipFace } from '../utils/saleSlipFace';
import { saleAccountingFace } from '../utils/saleAccountingFace';
import SaleAccountingBadge from '../components/SaleAccountingBadge';
import CashReturnDialog from '../components/cash/CashReturnDialog';
import InvoiceRegistrationPicker from '../components/customer/InvoiceRegistrationPicker';
import { resolveInvoiceCommit } from '../utils/invoiceRegistration';
import { canConfirmToLedger } from '../utils/slipLedgerEntryEligibility';
import { DEFAULT_TAX_RATE } from '../utils/calculation';
import PrintResultDialog from '../components/PrintResultDialog';
import LedgerConfirmDialog from '../components/LedgerConfirmDialog';
import SlipCustomerReassignDialog from '../components/SlipCustomerReassignDialog';
import SlipAfterChangeDialog from '../components/SlipAfterChangeDialog';
import { canOpenAfterChange, type AfterChangeMode } from '../utils/slipAfterChange';
import { canReassignSlipCustomer } from '../utils/slipCustomerReassign';
import { handleCounterIdentityPending } from '../utils/counterPendingIdentity';
import { historyPrintPostAttachFailures, historyPrintSignatureNotice, notifyHistoryPrintSent, presentPostAttachFailures } from '../utils/historyPrintSignature';
import { linkSignatureForHistoryPrint, markSlipPrintSent, retryPostAttach } from '../api/counter';
import { isCustomerFirstVisit } from '../utils/customerFirstVisit';
import { useHistoryCellSelection, HISTORY_CELL_ATTR } from '../hooks/useHistoryCellSelection';
import { isSelectableHistoryCol } from '../utils/historyCellSelection';
import { excelProvisionalLabel } from '../utils/excelProvisional';
import HistoryCellSelectionChip from '../components/HistoryCellSelectionChip';
import { useOffSlipChargesFor } from '../hooks/useOffSlipChargesFor';
import FloatingNotice from '../components/ui/FloatingNotice';
import LoadCheckFailed from '../components/ui/LoadCheckFailed';
import SelectField from '../components/ui/SelectField';

type HistoryTranslate = (key: TranslationKey, params?: TranslateParams) => string;

function historySlipTypeLabel(slipType: string | null | undefined, t: HistoryTranslate): string {
  return t(slipType === 'SALE' ? 'history.type.sale' : 'history.type.purchase');
}

function historyPaymentMethodLabel(method: PaymentMethod, t: HistoryTranslate): string {
  if (method === 'MONTHLY') return t('history.payment.monthly');
  if (method === 'TRANSFER') return t('history.payment.transfer');
  if (method === 'PAY_LATER') return t('history.payment.payLater');
  return t('history.payment.cash');
}

function historyCustomerCategoryLabel(category: string | null | undefined, t: HistoryTranslate): string {
  if (category === 'CORPORATE') return t('history.customerCategory.corporate');
  if (category === 'SOLE_PROPRIETOR') return t('history.customerCategory.sole');
  if (category === 'INDIVIDUAL') return t('history.customerCategory.individual');
  return '—';
}

function historyPaymentDescription(method: PaymentMethod, t: HistoryTranslate): string {
  if (method === 'MONTHLY') return t('history.paymentDescription.monthly');
  if (method === 'TRANSFER') return t('history.paymentDescription.transfer');
  if (method === 'PAY_LATER') return t('history.paymentDescription.payLater');
  return t('history.paymentDescription.cash');
}

function historyCorrectionDescription(
  slip: Slip,
  target: CorrectableSlipType,
  t: HistoryTranslate,
  locale: string
): string {
  const yen = (value: number | null | undefined) => `¥${Number(value ?? 0).toLocaleString(locale)}`;
  const before = yen(slip.totalAmount);
  const preview = previewCorrectedTotal(slip, target);
  const money = preview
    ? t(target === 'SALE' ? 'history.correction.moneySale' : 'history.correction.moneyPurchase', {
        before,
        after: yen(preview.totalAmount),
        itemAmount: yen(preview.totalAmount - preview.taxAmount),
        rate: DEFAULT_TAX_RATE,
      })
    : t('history.correction.moneyRecalculated');
  return [
    t('history.correction.summary', {
      no: slip.slipNo,
      date: (slip.transactionDate ?? '').slice(0, 10),
      customer: slip.customerName ?? '',
      before,
      from: historySlipTypeLabel(slip.slipType, t),
      to: historySlipTypeLabel(target, t),
    }),
    money,
    t(target === 'SALE' ? 'history.correction.receivableAdded' : 'history.correction.receivableRemoved'),
  ].join('\n');
}

function historyCorrectionBlockedReason(
  slip: Slip,
  role: string | null | undefined,
  target: CorrectableSlipType,
  fallback: string,
  t: HistoryTranslate
): string {
  if (role !== 'ADMIN') return t('history.correction.blockedAdmin');
  if (slip.status === 'VOID') return t('history.correction.blockedVoided');
  if (slip.status === 'LEDGER_CONFIRMED') return t('history.correction.blockedLedger');
  const current: CorrectableSlipType = slip.slipType === 'SALE' ? 'SALE' : 'PURCHASE';
  if (target === current) return t('history.correction.blockedAlready', { type: historySlipTypeLabel(target, t) });
  if (target === 'SALE' && canCorrectSlipType(slip, role, target).switchPaymentToCash) {
    return t('history.correction.blockedBatchSwitch');
  }
  if (target === 'SALE' && slip.paymentMethod && slip.paymentMethod !== 'CASH') {
    return t('history.correction.blockedDeferred');
  }
  return fallback;
}

// ========== StatusBadge ==========

/**
 * 支払方法は権威フィールド paymentMethod を優先して読む。
 * paymentType は印刷ダイアログ由来の旧フィールドで、開単時に月結を選んだだけの伝票では
 * 空のまま — これだけを見ていると月結が「印刷済」に埋もれて区別できない。
 */
function StatusBadge({
  status,
  paymentType,
  paymentMethod,
  slipType,
  saleConfirmedAt,
  t,
}: {
  status?: SlipStatus | string;
  paymentType?: string | null;
  paymentMethod?: string | null;
  /** 売りは支払方法が常に CASH なので、これが無いと「現金済」に誤読される */
  slipType?: string | null;
  /** null = 未計上。売りの真偽は status ではなくこれで決まる（V48） */
  saleConfirmedAt?: string | null;
  t: HistoryTranslate;
}) {
  const base = 'inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold';
  const method = paymentMethod || paymentType;
  const accountingFace = saleAccountingFace({ slipType, slipStatus: status, saleConfirmedAt });
  if (accountingFace) {
    const documentLabel = status === 'SAVED'
      ? t('history.status.saved')
      : accountingFace.printedLabel ? t('history.status.printed') : null;
    const documentClass = status === 'SAVED'
      ? 'accent-blue-bg accent-blue border accent-blue-border'
      : 'accent-indigo-bg accent-indigo border accent-indigo-border';
    return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {documentLabel && <span className={`${base} ${documentClass}`}>{documentLabel}</span>}
      <SaleAccountingBadge face={accountingFace} label={t('history.status.accounted')} />
    </span>;
  }

  // ── 売り伝票は支払の状態ではなく計上の状態で呼ぶ（V48）──
  // 判定は純関数 saleSlipFace へ出してある（JSX に埋めると守れない・CLAUDE.md の規約）。
  const saleFace = saleSlipFace(slipType, status, saleConfirmedAt);
  if (saleFace) {
    const cls = saleFace.tone === 'green'
      ? 'accent-green-bg accent-green border accent-green-border'
      : 'accent-indigo-bg accent-indigo border accent-indigo-border';
    return <span className={`${base} ${cls}`}>{t(saleConfirmedAt ? 'history.status.accounted' : 'history.status.printedUnaccounted')}</span>;
  }

  switch (status) {
    case 'SAVED':
      return <span className={`${base} accent-blue-bg accent-blue border accent-blue-border`}>{t('history.status.saved')}</span>;
    case 'PRINTED':
      if (method === 'CASH') {
        // 現金の印刷済みは「まだ出納帳へ入っていない」。緑の「現金済」は払い終わりに読まれた（大王 2026-12-20 No.105586）
        return (
          <span className={`${base} accent-indigo-bg accent-indigo border accent-indigo-border`}>{t('history.status.cashPaid')}</span>
        );
      } else if (method === 'MONTHLY') {
        return (
          <span className={`${base} accent-amber-bg accent-amber border accent-amber-border`}>{t('history.payment.monthly')}</span>
        );
      } else if (method === 'TRANSFER') {
        return (
          <span className={`${base} accent-amber-bg accent-amber border accent-amber-border`}>{t('history.payment.transfer')}</span>
        );
      } else if (method === 'PAY_LATER') {
        // 後日払い: 刷ったがまだ払っていない（払うと LEDGER_CONFIRMED になり「記入済」へ）
        return (
          <span className={`${base} accent-amber-bg accent-amber border accent-amber-border`}>{t('history.payment.payLater')}</span>
        );
      }
      // 印刷済の色は TabBar STATE_COLORS(printed=靛)に揃える(配色憲法⑤)。
      // amber だと月結/振込(支払方法の注意色)と同居して「印刷済=要注意」に誤読された
      return (
        <span className={`${base} accent-indigo-bg accent-indigo border accent-indigo-border`}>{t('history.status.printed')}</span>
      );
    case 'LEDGER_CONFIRMED':
      if (isDeferredPayment(method)) {
        return (
          <span className={`${base} accent-amber-bg accent-amber border accent-amber-border`}>
            {t(method === 'MONTHLY' ? 'history.status.ledgerMonthly' : 'history.status.ledgerTransfer')}
          </span>
        );
      }
      return (
        <span className={`${base} accent-green-bg accent-green border accent-green-border`}>{t('history.status.ledger')}</span>
      );
    case 'VOID':
      return (
        <span className={`${base} accent-red-bg accent-red border accent-red-border line-through`}>
          {t('history.status.voided')}
        </span>
      );
    default:
      return <span className={`${base} bg-surface-alt text-content-secondary`}>-</span>;
  }
}

/** URL のうち検索条件の部分だけを比べる形にする（queue など他の鍵は見ない） */
function historyUrlKey(params: URLSearchParams): string {
  return HISTORY_URL_KEYS.map((key) => [key, params.get(key)])
    .filter(([, value]) => value !== null)
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

const PAGE_SIZE_OPTIONS = [20, 50, 100];

// ========== SVG Icons ==========

function IconEye({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function IconCamera({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z" />
    </svg>
  );
}

function IconPrinter({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659M18 10.5h.008v.008H18V10.5zm-3 0h.008v.008H15V10.5z"
      />
    </svg>
  );
}

function IconCopy({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.5a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75"
      />
    </svg>
  );
}

function IconTrash({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
      />
    </svg>
  );
}

function IconXMark({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

function IconInbox({ className = 'w-16 h-16' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M2.25 13.5h3.86a2.25 2.25 0 012.012 1.244l.256.512a2.25 2.25 0 002.013 1.244h3.218a2.25 2.25 0 002.013-1.244l.256-.512a2.25 2.25 0 012.013-1.244h3.859m-17.5 0a1.5 1.5 0 00-1.5 1.5v2.25a1.5 1.5 0 001.5 1.5h19.5a1.5 1.5 0 001.5-1.5V15a1.5 1.5 0 00-1.5-1.5m-17.5 0V6.75a1.5 1.5 0 011.5-1.5h15a1.5 1.5 0 011.5 1.5v6.75"
      />
    </svg>
  );
}

function IconChevronLeft({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
    </svg>
  );
}

function IconChevronRight({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
    </svg>
  );
}

function IconChevronDoubleLeft({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M18.75 19.5l-7.5-7.5 7.5-7.5m-6 15L5.25 12l7.5-7.5"
      />
    </svg>
  );
}

function IconChevronDoubleRight({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M11.25 4.5l7.5 7.5-7.5 7.5m-6-15l7.5 7.5-7.5 7.5"
      />
    </svg>
  );
}

// ========== Pagination Helper ==========

function generatePageNumbers(current: number, total: number): (number | '...')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | '...')[] = [];
  if (current <= 4) {
    pages.push(1, 2, 3, 4, 5, '...', total);
  } else if (current >= total - 3) {
    pages.push(1, '...', total - 4, total - 3, total - 2, total - 1, total);
  } else {
    pages.push(1, '...', current - 1, current, current + 1, '...', total);
  }
  return pages;
}

// ========== Column Configuration ==========

/**
 * 列の定義。<b>幅に合わせて出す列を減らす</b>ための段階と、端に貼り付ける指定を持つ。
 * 型と判断（どの段階で何を出すか）は `utils/historyColumns.ts` が唯一の出どころ。
 *
 * <h3>2026-09-16 に直したこと</h3>
 * <p>表は `min-w-[1400px]` 固定で、あふれたぶんを横スクロールへ送っていた。実測すると
 * 固定列の合計は 1064px、1440 の画面で使えるのは 1440 − 208（サイドバー）− 48（余白）
 * = <b>1184px</b>。右の 216px は画面の外 ＝ <b>「画像」列は丸ごと見えない</b>。
 * 大王の「写真の機能が無くなった」はこれで、機能は在ったが画面の外に居た。</p>
 *
 * <p>取引回数と顧客区分は<b>顧客セルの中へ畳んだ</b>ので、列としては既定で出さない
 * （顧客区分は税務の突き合わせで要る日があるので、手で開ける側に残す）。</p>
 */
type ColumnDef = HistoryColumnDef;

/** 列の定義は `utils/historyColumns.ts` の HISTORY_COLUMNS が正本（テストが実物を見張るため）。 */
const COLUMNS = HISTORY_COLUMNS;

/** 先頭の選択列は固定幅。縮むと貼り付け列の `left` の起点がずれる */
const SELECT_CELL_STYLE: React.CSSProperties = {
  width: SELECT_COLUMN_PX, minWidth: SELECT_COLUMN_PX, maxWidth: SELECT_COLUMN_PX,
};

/** 左に貼り付けた列の `left`（px）。貼り付け列は閉じさせないので、見えている列で数え直す必要は無い */
const PINNED_LEFT_OFFSETS = pinnedLeftOffsets(COLUMNS);

/**
 * 貼り付けた列の位置と幅（見出しとセルで同じ値を使う）。
 * `left` は Tailwind の任意値クラスにせず style で渡す —— 積み上げた数値をクラス名へ
 * 組み立てると、JIT が拾えず<b>黙って sticky が効かなくなる</b>。
 */
function pinnedCellStyle(col: ColumnDef): React.CSSProperties | undefined {
  if (col.pinned !== 'left') return undefined;
  const left = PINNED_LEFT_OFFSETS.get(col.id);
  return {
    left,
    ...(col.fixedWidthPx != null
      ? { width: col.fixedWidthPx, minWidth: col.fixedWidthPx, maxWidth: col.fixedWidthPx }
      : {}),
  };
}

const COL_ORDER_KEY = 'th-column-order';
const COL_PREFS_KEY = 'th-column-visibility';

/**
 * 保存済みの列順を復元する。
 *
 * 以前は「保存された配列の長さが現在の列数と一致するか」で妥当性を見ていたため、
 * 列を 1 本足すだけで全利用者の並び順が既定に戻っていた。毎日使う画面なので、
 * 既知の列の順序は保ったまま新しい列を挿し込む（mergeColumnOrder に切り出してテスト済み）。
 *
 * ⚠️ 端へ貼り付けた列は並べ替えの対象から外れる。古い保存値に `customerName` や
 * 既に消えた `customerSeq` が入っていても `splitPinnedOrder` が捨てるので、
 * 移行用の書き換えは要らない（鍵も従来のまま）。
 */
function loadColumnOrder(): string[] {
  try {
    const raw = localStorage.getItem(COL_ORDER_KEY);
    if (raw) return splitPinnedOrder(JSON.parse(raw), COLUMNS).middle;
  } catch {
    /* ignore */
  }
  return splitPinnedOrder(null, COLUMNS).middle;
}

/** 人が手で開け閉めした列。壊れた値は「指定なし」に倒す */
function loadColumnPrefs(): ColumnPrefs {
  try {
    const raw = localStorage.getItem(COL_PREFS_KEY);
    if (raw) return parseColumnPrefs(JSON.parse(raw));
  } catch {
    /* ignore */
  }
  return EMPTY_COLUMN_PREFS;
}

/**
 * いま使える横幅から段階を決める。
 *
 * <p>サイドバーは展開 208px / 畳んで 56px（`Layout.tsx`）、頁の左右余白は
 * `md:px-6` で 48px。`window.innerWidth` から引いて実際に表へ回る幅を出す。</p>
 *
 * <p>⚠️ jsdom には `matchMedia` が無く `innerWidth` は 1024 —— 描画テストは
 * 段階 1 に落ちる。列が減るだけで行の中身は変わらないので、既存の 11 本は
 * 顧客セル（貼り付け）と操作（貼り付け）を見ており影響しない。</p>
 */
/**
 * 表を入れる器の幅を<b>実際に測って</b>段階を決める。
 *
 * <p>⚠️ <b>callback ref を使う。</b> 器は「伝票が 1 枚以上あるとき」だけ描かれるので、
 * 普通の ref + `useEffect(..., [])` だと<b>初回は null で早退し、その後二度と観測しない</b>。
 * 実ブラウザで踏んだ（1280 の画面で段階 3 のまま 100px はみ出していた）。
 * jsdom には ResizeObserver が無くこの経路を通らないので、<b>描画テストでは緑のまま</b>。</p>
 */
function useViewportTier(): [ViewportTier, (el: HTMLDivElement | null) => void] {
  const [tier, setTier] = useState<ViewportTier>(3);
  const elRef = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  const measure = useCallback(() => {
    const el = elRef.current;
    if (el) setTier(viewportTier(el.clientWidth));
  }, []);

  const attach = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    elRef.current = el;
    if (!el) return;
    setTier(viewportTier(el.clientWidth));
    // ⚠️ <b>ResizeObserver だけに頼らない。</b> 器の幅が変わる理由は 2 通りあり、
    //    片方ずつしか拾えない場面が実在する:
    //      ① 窓の大きさが変わった → window の resize
    //      ② 窓はそのままでサイドバーが広がった → ResizeObserver
    //    実測（2026-09-16、検証用ブラウザの寸法エミュレーション）では、
    //    器の clientWidth が 1334 → 1174 と実際に変わったのに
    //    ResizeObserver は<b>一度も発火しなかった</b>。片方だけだと
    //    「窓を縮めても列が減らず 100px はみ出す」状態で止まる。
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      observerRef.current = ro;
    }
  }, [measure]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      observerRef.current?.disconnect();
    };
  }, [measure]);

  return [tier, attach];
}

/**
 * 端へ貼り付けた列の見出し。<b>並べ替えはできるが、動かせない。</b>
 *
 * <p>`SortableColumnHeader` は `<th>` 全体を掴み手にしているので、貼り付けた列に
 * そのまま使うと「動かないはずの列が掴める」ことになる。並べ替えの矢印だけ要るので、
 * dnd-kit を通さない別の見出しにする。</p>
 */
function PinnedColumnHeader({
  col,
  side,
  sortKey,
  sortDir,
  onSort,
  t,
}: {
  col: ColumnDef;
  side: 'left' | 'right';
  sortKey: string;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  t: HistoryTranslate;
}) {
  const sortable = SLIP_SORTABLE_KEYS.has(col.id);
  const isActive = sortKey === col.id;
  return (
    <th
      className={[
        `px-3 py-2 text-${col.align} text-xs font-semibold text-content-secondary uppercase tracking-wider`,
        col.width,
        // 地色を必ず置く（透けると横スクロール中に下の見出しと重なる）。左の `left` は style で積む
        side === 'left' ? 'sticky z-[2] bg-surface-alt' : 'sticky right-0 z-[2] bg-surface-alt',
        col.id === 'slipNo' ? 'px-2' : '',
        // 証件の小図 52px ＋ 左右 6px ＝ 固定幅 64px
        col.id === 'idDocument' ? 'px-1.5' : '',
        sortable ? 'cursor-pointer select-none hover:bg-surface-hover transition-colors' : '',
        // 顧客セルは残り幅を吸うが、写真＋名前＋特徴が読める下限は要る
        col.id === 'customerName' ? 'min-w-[260px]' : '',
      ].join(' ')}
      style={pinnedCellStyle(col)}
      onClick={sortable ? () => onSort(col.id) : undefined}
    >
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        {t(col.labelKey)}
        {sortable && (
          <span className={`system-caption text-[10px] ml-0.5 ${isActive ? 'text-blue-600' : 'text-content-tertiary'}`}>
            {isActive ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
          </span>
        )}
      </span>
    </th>
  );
}

function SortableColumnHeader({
  col,
  sortKey,
  sortDir,
  onSort,
  t,
}: {
  col: ColumnDef;
  sortKey: string;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  t: HistoryTranslate;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: col.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  // 並べ替えの矢印は「押したら本当に並ぶ列」にだけ出す。
  // SLIP_SORTABLE_KEYS はサーバが並べられる列と 1 対 1。ここに無い列に矢印を出すと
  // 「押したのに並ばない」= 壊れて見える（取引区分・取引回数でそうなっていた）。
  const sortable = SLIP_SORTABLE_KEYS.has(col.id);
  const isActive = sortKey === col.id;

  return (
    <th
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`px-3 py-2 text-${col.align} text-xs font-semibold text-content-secondary uppercase tracking-wider ${col.width} cursor-grab active:cursor-grabbing select-none hover:bg-surface-hover transition-colors`}
      onClick={sortable ? () => onSort(col.id) : undefined}
    >
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <svg className="w-2.5 h-2.5 text-content-tertiary shrink-0" viewBox="0 0 16 16" fill="currentColor">
          <circle cx="4" cy="4" r="1.5" />
          <circle cx="4" cy="8" r="1.5" />
          <circle cx="4" cy="12" r="1.5" />
          <circle cx="10" cy="4" r="1.5" />
          <circle cx="10" cy="8" r="1.5" />
          <circle cx="10" cy="12" r="1.5" />
        </svg>
        {t(col.labelKey)}
        {sortable && (
          <span className={`system-caption text-[10px] ml-0.5 ${isActive ? 'text-blue-600' : 'text-content-tertiary'}`}>
            {isActive ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
          </span>
        )}
      </span>
    </th>
  );
}

// ========== Sort Helper ==========

export type SlipCashPayoutFact = {
  payoutEventId: number;
  returnEventId: number | null;
};

/**
 * 伝票詳細から現金返却記録へ進める唯一の条件。
 *
 * 売り・後払い・V60 以前の可変な記録を混ぜると、同じボタンが別の事実を指す。
 * JSX の表示条件とダイアログへ渡す ID をこの判定へ集約し、必ず同じ根拠を使う。
 */
export function cashPayoutFactForSlip(slip: Slip): SlipCashPayoutFact | null {
  const payoutEventId = slip.cashPayoutEventId;
  if (
    slip.slipType !== 'PURCHASE'
    || slip.paymentMethod !== 'CASH'
    || slip.cashFactImmutable !== true
    || !Number.isSafeInteger(payoutEventId)
    || (payoutEventId ?? 0) <= 0
  ) {
    return null;
  }

  const returnEventId = slip.cashReturnEventId;
  return {
    payoutEventId: payoutEventId as number,
    returnEventId: Number.isSafeInteger(returnEventId) && (returnEventId ?? 0) > 0
      ? returnEventId as number
      : null,
  };
}


export default function TransactionHistory() {
  const [searchParams, setSearchParams] = useSearchParams();
  // リンク・再読込の条件は初めの描画より先に入れる（今日で 1 回聞いてから取り直さない）
  const lastWrittenUrl = useRef<string | null>(null);
  useState(() => {
    const decoded = decodeHistoryUrl(searchParams);
    if (decoded) {
      lastWrittenUrl.current = historyUrlKey(searchParams);
      // 今の条件と同じ URL（編集から returnTo で戻った等）は触らない。置き換えると頁が 1 に戻る
      const store = useSlipSearchStore.getState();
      if (historyUrlKey(new URLSearchParams(encodeHistoryUrl(store))) !== lastWrittenUrl.current) {
        store.replaceConditions(decoded);
      }
    }
    return null;
  });
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const addTabFromSlipCopy = useSlipTabStore((s) => s.addTabFromSlipCopy);
  const addTabFromSlip = useSlipTabStore((s) => s.addTabFromSlip);
  const setSaleRecordStateForSlip = useSlipTabStore((s) => s.setSaleRecordStateForSlip);
  const currentOperatorName = useAuthStore((s) => s.operatorName);
  const currentRole = useAuthStore((s) => s.role);


  const [slips, setSlips] = useState<Slip[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(0);

  // Zustand 検索ストア
  /** 検索バー・統計条・URL が読む条件の全部 */
  const conditionState = useSlipSearchStore();
  const searchQuery = conditionState.searchQuery;
  const status = useSlipSearchStore((s) => s.status);
  const timeRange = useSlipSearchStore((s) => s.timeRange);
  const dateFrom = useSlipSearchStore((s) => s.dateFrom);
  const dateTo = useSlipSearchStore((s) => s.dateTo);
  const page = useSlipSearchStore((s) => s.page);
  const size = useSlipSearchStore((s) => s.size);
  const setSearchQuery = useSlipSearchStore((s) => s.setSearchQuery);
  const setTimeRange = useSlipSearchStore((s) => s.setTimeRange);
  const setPage = useSlipSearchStore((s) => s.setPage);
  const setSize = useSlipSearchStore((s) => s.setSize);
  const resetAll = useSlipSearchStore((s) => s.resetAll);
  const showTodayCompleted = useSlipSearchStore((s) => s.showTodayCompleted);
  const todayCompletedActive = timeRange === 'today' && status === 'COMPLETED';
  const [listRefreshRevision, setListRefreshRevision] = useState(0);

  // 統計条は一覧と同じ条件で全部の結果を数える（v8）。条件・再取得回数が一致した結果だけを「今の数字」として扱う
  const [summaryRevision, setSummaryRevision] = useState(0);
  // 画面の日付欄がどうなっていても、問い合わせは必ず正しい順の 2 日付で行く（逆順・空欄で 400 にしない）
  const { from: queryFrom, to: queryTo, swapped: datesSwapped } = effectiveDateRange(dateFrom, dateTo, localDateStr());
  const conditionKey = JSON.stringify(buildHistoryConditions(conditionState));
  const summaryKey = `${queryFrom}/${queryTo}/${conditionKey}/${summaryRevision}`;
  const [summaryResult, setSummaryResult] = useState<{
    key: string;
    data: SlipSearchSummary | null;
    failed: boolean;
  } | null>(null);
  const summaryLoading = summaryResult?.key !== summaryKey;
  const summaryFailed = !summaryLoading && summaryResult?.failed === true;
  const refreshSummary = useCallback(() => setSummaryRevision((revision) => revision + 1), []);

  // ── 補打キュー（印刷失敗タスク）— 旧・現場計量ボードから移設（F6） ──
  const [failedPrintCount, setFailedPrintCount] = useState(0);
  const [printCountFailed, setPrintCountFailed] = useState(false);
  const [queueOpen, setQueueOpen] = useState(() => searchParams.get('queue') === 'open');
  const [queueRefresh, setQueueRefresh] = useState(0);
  const reloadFailedCount = useCallback(() => {
    printTaskApi.countFailed()
      .then(res => { setFailedPrintCount(res.data.count ?? 0); setPrintCountFailed(false); })
      // 読めないのを「印刷失敗なし」と見せない（前の件数は残す）。無い機能（404）と権限外（403）は黙る
      .catch(err => { setPrintCountFailed(!isQuietReadFailure(err)); });
  }, []);
  useEffect(() => { reloadFailedCount(); }, [reloadFailedCount]);
  useEffect(() => {
    if (searchParams.get('queue') === 'open') {
      setQueueOpen(true);
      setQueueRefresh(n => n + 1);
    }
  }, [searchParams]);

  // ── 条件は URL に載せる（他の人へ渡せる・再読込で消えない・税理士報告などの ?q= もここで読む） ──
  const encodedConditions = JSON.stringify(encodeHistoryUrl(conditionState));
  useEffect(() => {
    const current = historyUrlKey(searchParams);
    if (current === lastWrittenUrl.current) return;
    const decoded = decodeHistoryUrl(searchParams);
    if (!decoded) return; // 条件の無い URL（メニューから来た等）は今の条件を消さない
    lastWrittenUrl.current = current;
    useSlipSearchStore.getState().replaceConditions(decoded);
    setListRefreshRevision((revision) => revision + 1);
  }, [searchParams]);
  // ⚠️ URL が同じなら触らない。同じ URL への replace でも履歴の state が消え、戻るで閉じる層（useBackClosesLayer）の印が飛ぶ。
  //    弹窗が開いている間は書かず、閉じてから書く（同じ理由）
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const write = () => {
      const next = JSON.parse(encodedConditions) as Record<string, string>;
      const nextKey = historyUrlKey(new URLSearchParams(next));
      if (historyUrlKey(searchParamsRef.current) === nextKey) {
        lastWrittenUrl.current = nextKey;
        return;
      }
      if (topLayer() !== null) {
        timer = setTimeout(write, 1000);
        return;
      }
      lastWrittenUrl.current = nextKey;
      const merged = new URLSearchParams(searchParamsRef.current);
      HISTORY_URL_KEYS.forEach((key) => merged.delete(key));
      Object.entries(next).forEach(([key, value]) => merged.set(key, value));
      setSearchParams(merged, { replace: true });
    };
    timer = setTimeout(write, 400);
    return () => clearTimeout(timer);
  }, [encodedConditions, setSearchParams]);

  // 開いたまま日をまたいでも「今日」が昨日のままにならない
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'hidden') useSlipSearchStore.getState().refreshPeriod();
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // 操作員リスト（入力者ドロップダウン用）
  const [operators, setOperators] = useState<Operator[]>([]);

  useEffect(() => {
    operatorApi
      .getAll()
      .then((res) => setOperators(res.data))
      .catch(() => {});
  }, []);

  // 打っている間に数え直さないよう少し待つ。遅れて返った古い条件の応答は捨てる。
  // 読み直している間は前の数字を薄く残す（失敗したら古い数字は出さない）
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => slipApi.searchSummary({ ...summaryConditions(JSON.parse(conditionKey)), dateFrom: queryFrom, dateTo: queryTo }))
        .then((res) => {
          if (!stale) setSummaryResult({ key: summaryKey, data: res.data, failed: false });
        })
        .catch(() => {
          if (!stale) setSummaryResult({ key: summaryKey, data: null, failed: true });
        });
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [conditionKey, queryFrom, queryTo, summaryKey]);

  useEffect(() => {
    if (datesSwapped) toast.info(t('history.dateSwapped'));
  }, [datesSwapped, t]);

  // 詳細モーダル / 印刷
  const [detailSlip, setDetailSlip] = useState<Slip | null>(null);
  const [printVersionsOwnerId, setPrintVersionsOwnerId] = useState<number | null>(null);
  /** 「この客の全取引」を開いている客（詳細の上に重なる一覧）。閉じたら null */
  const [allSlipsCustomerId, setAllSlipsCustomerId] = useState<number | null>(null);
  /** 詳細の本文（縦に流れる部分）。別の伝票へ入れ替えたら先頭へ戻す */
  const detailBodyRef = useRef<HTMLDivElement | null>(null);
  const printVersionsSlipId = historyPrintVersionOwner(detailSlip?.id, printVersionsOwnerId);
  useEffect(() => {
    if (printVersionsSlipId === null) setPrintVersionsOwnerId(null);
  }, [printVersionsSlipId]);
  const detailQuantityGroups = snapshotQuantityTotals(detailSlip?.items);
  /** 明細の金額の重さ（金額の下の細い棒・裁定 260 v2） */
  const detailItemShares = itemShares((detailSlip?.items ?? []).map((item) => item.amount));
  /**
   * 一覧のサムネ。**写真を持つ伝票だけ**が入る（後端が疎に返す）。
   * 見つからない = 0 枚として扱う。
   */
  const [photoThumbs, setPhotoThumbs] = useState<Map<number, SlipPhotoThumb>>(new Map());
  /** 写真だけを触るための軽い弾窓。一覧・モバイルカードのカメラから直接開く */
  const [photoDialogSlip, setPhotoDialogSlip] = useState<Slip | null>(null);
  /**
   * 一覧に出ている伝票のサムネをまとめて引く。
   *
   * ⚠️ 依存は **id を連結した文字列**にする。`slips` 配列そのものを依存に入れると
   *    毎レンダで新しい参照になり、取得が無限に走る。
   *
   * ⚠️ 一覧の主クエリとは**別便**。失敗は握り潰して空のままにする —— 写真は付随情報で、
   *    これが落ちたからといって伝票一覧が出ないのは本末転倒（`auditLogs` と同じ扱い）。
   */
  const slipIdKey = slips.map((s) => s.id).join(',');
  const loadPhotoThumbs = useCallback(async () => {
    if (!slipIdKey) {
      setPhotoThumbs(new Map());
      return;
    }
    try {
      const ids = slipIdKey.split(',').map(Number);
      const res = await slipApi.photoThumbs(ids);
      setPhotoThumbs(new Map(res.data.map((t) => [t.slipId, t])));
    } catch {
      setPhotoThumbs(new Map());
    }
  }, [slipIdKey]);

  useEffect(() => {
    void loadPhotoThumbs();
  }, [loadPhotoThumbs]);

  /**
   * 「証件」列の小図（2026-10-10 v8 草稿・大王「这要命啊」）。頁ごとに 1 回まとめて引く。
   * 判断（どの態か・どう見せるか）は utils/idEvidenceFace.ts、取得と控えは hooks/useHistoryIdThumbs.ts。
   * 失敗しても一覧は出す（格が空の枠になるだけ）。
   */
  const idThumbs = useHistoryIdThumbs(slips);

  /**
   * 一覧に出ている顧客の<b>顔写真</b>のサムネをまとめて引く（行で客を見分けるため）。
   *
   * ⚠️ 伝票の写真（上）とは<b>別の話</b>。あちらは「この取引の物証」（磅秤の読み・荷台）で
   *    伝票ごとに違う絵、こちらは「この人は誰か」で同じ客なら同じ絵。
   *    2026-09-03 に伝票の写真を足したとき、大王の要件がこちらだと分からずすれ違った。
   *
   * ⚠️ 依存は **id を連結した文字列**（伝票サムネと同じ理由 — 配列参照だと無限に走る）。
   * ⚠️ 引くのは「写真が在る」と後端が言った顧客だけ。本番では大多数が持たないので、
   *    素直に全員ぶん投げると毎ページほぼ空振りの往復になる。
   * ⚠️ 失敗は握り潰す。写真が出ないだけで一覧は出す。
   */
  const [customerPhotoRevision, setCustomerPhotoRevision] = useState(0);
  const customerPhotoKey = slips
    .map((s) => (s.customerHasPhoto === true && s.customerId != null ? s.customerId : 0))
    .join(',');
  useEffect(() => {
    let cancelled = false;
    const ids = customerPhotoIdsToFetch(slips);
    if (ids.length === 0) return;
    void (async () => {
      try {
        const res = await customerApi.photoThumbs(ids);
        if (cancelled) return;
        putCustomerPhotoThumbs(res.data);
        // 控えは Map なので、描き直すには世代を進める必要がある
        setCustomerPhotoRevision((n) => n + 1);
      } catch {
        /* 写真は付随情報 — 出なくても一覧は出す */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerPhotoKey]);
  /** 詳細より手前に重ねる現金返却ダイアログ。値は不変な元支払イベント ID。 */
  const [cashReturnPayoutEventId, setCashReturnPayoutEventId] = useState<number | null>(null);
  const detailCashPayoutFact = useMemo(
    () => (detailSlip ? cashPayoutFactForSlip(detailSlip) : null),
    [detailSlip],
  );
  /** 詳細モーダルの時系列。伝票ごとに取り直す（詳細を開いたときだけ） */
  const [auditLogs, setAuditLogs] = useState<SlipAuditLog[]>([]);
  /** 経過の取得の状態。取れなかったときに黙って消すと「何も起きていない伝票」に見える（裁定 260） */
  const [auditStatus, setAuditStatus] = useState<'loading' | 'done' | 'failed'>('loading');
  /** 「車の特徴・写真」を開いている伝票の id（伝票を替えると自然に畳まる・裁定 260） */
  const [custExtrasOpenFor, setCustExtrasOpenFor] = useState<number | null>(null);
  // 印刷確認フロー (PDF方式)
  const [printConfirmSlipId, setPrintConfirmSlipId] = useState<number | null>(null);
  /**
   * 印刷を始めた時点の伝票。一覧の絞り込みから外れた伝票（区分訂正直後の再印刷など）でも
   * 確認画面が金額・区分・状態を失わないように持つ —— 一覧だけを見ると印紙代の案内が消え、
   * 印刷結果の記録も FIRST/REPRINT を取り違える。
   */
  const [printTargetSnapshot, setPrintTargetSnapshot] = useState<Slip | null>(null);
  const [ledgerConfirmTarget, setLedgerConfirmTarget] = useState<{ slip: Slip; group: LedgerGroup | null } | null>(null);
  /** 後日払いの支払画面（伝票番号）。null = 閉じている */
  const [payLaterSlipNo, setPayLaterSlipNo] = useState<number | null>(null);
  // 支払区分ダイアログ。伝票の現在値（既定選択の表示）と customerId（月結/振込の可否）を
  // 併せて持つ — 持たないと、月結の伝票に既定が付かず誤タップで現金へ落ちる。
  const [paymentTypeSlip, setPaymentTypeSlip] = useState<{
    id: number;
    slipNo?: number;
    customerId?: number | null;
    paymentMethod?: PaymentMethod;
    /** 一緒に刷った続きの枚（自分を除く）。支払区分は 1 枚目だけに書き、続きは印刷済みだけ付ける */
    continuationIds?: number[];
  } | null>(null);
  // PDF直接印刷用（プレビューなしで直接システム印刷ダイアログを表示）

  /** 記帳取消（出納帳から外す）確認。旧 /cash 詳細モーダルの入口が断路して以来ここが唯一の入口。
      伝票は残して出納帳の行だけ外し、ステータスを印刷済みへ戻す（誤記入の撤回用）。 */
  const [ledgerCancelSlip, setLedgerCancelSlip] = useState<Slip | null>(null);
  const [ledgerReason, setLedgerReason] = useState('');
  const ledgerReasonCheck = checkLedgerCancelReason(ledgerReason);
  const [ledgerCancelBusy, setLedgerCancelBusy] = useState(false);
  /** 補計上の確認対象（SaleRecordConfirmDialog）。Escape は Modal 自身が受け持つ。 */
  const [saleConfirmSlip, setSaleConfirmSlip] = useState<Slip | null>(null);

  // 顧客メモ（詳細パネル内インライン編集）
  const [customerDetail, setCustomerDetail] = useState<CustomerDetail | null>(null);
  const [custMemoLoading, setCustMemoLoading] = useState(false);
  const detailRequest = useRef(0);
  const memoRequest = useRef(0);
  const copyInFlight = useRef(false);
  const historyMounted = useRef(true);
  useEffect(() => {
    historyMounted.current = true;
    return () => {
      historyMounted.current = false;
      detailRequest.current += 1;
      memoRequest.current += 1;
    };
  }, []);
  const closeSlipDetail = useCallback(() => {
    detailRequest.current += 1;
    memoRequest.current += 1;
    setPrintVersionsOwnerId(null);
    setAllSlipsCustomerId(null);
    setDetailSlip(() => null);
    setCustomerDetail(null);
    setCustMemoLoading(false);
  }, []);
  /**
   * 顧客メモの読み込みに失敗したか。
   *
   * ⚠️ **`customerDetail === null` だけでは「客が居ない」と「客は居るが取れなかった」を
   * 区別できない。** 区別しないと後者のとき編集欄が出たまま保存だけが無言で落ちる
   * （下の `handleCustFeaturesChange` などは `customerDetail` が要る）。
   * しかも読み込み失敗時は既存の特徴・写真も空で描かれるので、
   * 利用者からは「書いた物が消えた」ようにしか見えない。
   */
  const [custLoadFailed, setCustLoadFailed] = useState(false);
  const [custFeatures, setCustFeatures] = useState('');
  const [custPhotos, setCustPhotos] = useState<string[]>([]);
  const [custSaving, setCustSaving] = useState(false);
  /** 「この客の今」で直せる顧客名・登録番号（大王の裁定 2026-08-17）。 */
  const [custName, setCustName] = useState('');
  const [custInvoiceReg, setCustInvoiceReg] = useState('');
  /** 登録番号の形が違うときの赤字。保存を投げずにここへ出す（後端の 400 を踏まない） */
  const [custInvoiceError, setCustInvoiceError] = useState<string | null>(null);
  /** 国税庁で法人を探す画面。開いている間はこのページの Escape を止める（下の効果を参照） */
  const [invoicePickerOpen, setInvoicePickerOpen] = useState(false);
  /** 参照用の直近取引。大王「最近几次就行」＝ 5 件。 */
  const [custTxns, setCustTxns] = useState<CustomerTransactionItem[]>([]);
  /** 最近の取引の金額の棒（古い→新しい）と、各棒がどの伝票か */
  const custSpark = recentSparkHeights(custTxns.map((tx) => tx.totalAmount));
  const custSparkIds = custSpark.length > 0 ? [...custTxns].reverse().map((tx) => tx.id) : [];
  /** 顧客ページを**重ねて**開く（ページ遷移しない＝閉じれば伝票詳細に戻る）。 */
  const [custModalId, setCustModalId] = useState<number | null>(null);
  const custPhotoInputRef = useRef<HTMLInputElement>(null);
  const custFeaturesTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const custProfileTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const custMemoWrites = useRef(new Map<number, Promise<unknown>>());
  // Different customers keep independent debounce timers. Writes for the same customer retain input order.
  const writeCustomerMemo = useCallback((id: number, patch: Parameters<typeof customerApi.update>[1]) => {
    const previous = custMemoWrites.current.get(id) ?? Promise.resolve();
    const write = previous.catch(() => undefined).then(async () => {
      const response = await customerApi.update(id, patch);
      return response.data;
    });
    custMemoWrites.current.set(id, write);
    const release = () => { if (custMemoWrites.current.get(id) === write) custMemoWrites.current.delete(id); };
    void write.then(release, release);
    return write;
  }, []);
  // PDF印刷: 印刷スナップショット経由（SlipForm と同じ printSlipGroup ＝続き伝票は束ごと）。
  // 旧実装はライブ PDF（/slips/{id}/pdf）＋手書き iframe（3 秒 revoke）で、
  // ①会社設定を変えた後の再印刷が当時の紙と食い違う ②print_logs に残らない
  // ③遅い印刷機で objectURL が先に消えて空白が出る ④「PDFとして保存」の既定名が
  // サイト名になる、の 4 点で快照体系から外れていた（2026-09-01 実測レポート F-03）。
  /** 直前に刷った伝票（続き伝票なら束の全枚）。印刷結果と印刷済みの記録を全枚へ出すため */
  const printedIdsRef = useRef<number[]>([]);
  const handlePdfPrint = useCallback(async (slipId: number) => {
    try {
      // 一覧に無い伝票（区分訂正で絞り込みから外れた直後・詳細から開いた直後など）は
      // ID で取り直す。取れなければ FIRST 扱い＝快照を作って印る（従来どおり）
      const target = slips.find((s) => s.id === slipId)
        ?? await slipApi.getById(slipId).then((r) => r.data).catch(() => undefined);
      // 署名済みなのに結ばれていない受付がちょうど 1 件なら、刷る前に結ぶ（裁定 252〔仮番〕）。
      // 🔴 結べなくても刷る。一行は toast だけ（画面を動かさない・裁定 111）
      const linkResult = await linkSignatureForHistoryPrint(slipId);
      const notice = historyPrintSignatureNotice(linkResult);
      if (notice) toast[notice.kind](t(notice.key, 'params' in notice ? notice.params : undefined));
      // 結べた後の台帳などの更新が落ちた枚は、消えない一行＋「再試行」で言う（監査 08-swallow P1）。刷るのは止めない
      presentPostAttachFailures(historyPrintPostAttachFailures(linkResult), { toast, t, retry: retryPostAttach });
      // 続き伝票は束ごと（1/2・2/2 を 1 つの PDF・印刷画面 1 回・2026-09-27 本番 JW-100109）
      printedIdsRef.current = await printSlipGroup(slipId, { reprint: isReprintStatus(target?.status) });
      // 🔴 印刷を出した → OCR に出ている確認済み明細は 30 秒で閉じる（開単頁と同じ・裁定 253〔仮番〕）。失敗しても印刷は止めない
      notifyHistoryPrintSent(printedIdsRef.current.length ? printedIdsRef.current : [slipId], markSlipPrintSent);
      setPrintTargetSnapshot(target ?? null);
      setPrintConfirmSlipId(slipId);
    } catch (err) {
      // 待認の受付（P0 A）は開単の画面で決める案内（共通の handleCounterIdentityPending）
      const pending = handleCounterIdentityPending(err);
      toast.error(pending ? t(pending) : getApiErrorMessage(err, t('history.error.pdf')));
    }
  }, [slips, t]);

  // 作廃確認モーダル
  const [voidConfirmSlip, setVoidConfirmSlip] = useState<Slip | null>(null);
  const [voidReason, setVoidReason] = useState('');

  // 物理削除確認モーダル（ADMIN限定）
  const [permDeleteSlip, setPermDeleteSlip] = useState<Slip | null>(null);

  // 一括操作
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchAction, setBatchAction] = useState<'void' | 'delete' | 'slipType' | null>(null);
  const [batchVoidReason, setBatchVoidReason] = useState('一括作廃');
  /** 行内の区分訂正で確認待ちの伝票 */
  const [slipTypeTarget, setSlipTypeTarget] = useState<Slip | null>(null);
  /** お客様を付け替える（大王 2026-10-15 草稿 v2）の対象伝票 */
  const [reassignSlipId, setReassignSlipId] = useState<number | null>(null);
  /** 事後の訂正（裁定 266）: 支払方法／仕入・販売を伝票の日のまま直す窓 */
  const [afterChange, setAfterChange] = useState<{ slipId: number; mode: AfterChangeMode } | null>(null);

  /* この画面で重なる層を、**奥から手前の順に**帳簿（`utils/layerStack`）へ載せる。
     ここが Escape と戻るの**唯一の順序表**。

     ⚠️ **層を 1 つ足したら、必ずここへ 1 行足すこと。** 載せ忘れた層は
     「Escape が奥まで突き抜けて 2 段閉じる」形で表に出る。
     ⚠️ 並びは開いた**時刻**で決まるので、この宣言順が効くのは「同じコミットで
     2 つ同時に開いた」ときだけ。それでも奥→手前で並べておく。
     ⚠️ **子部品が持つ層（顧客ページの中のインライン編集など）はここに書けない。**
     子が自分で `useLayer` へ載せ、こちらは `topLayer()` を見て黙る。
     以前ここに宿主側の早退条件を 1 件ずつ並べていたが、その方式は
     子の層に原理的に届かず、子が層を足すたびに黙って壊れていた。 */
  // ⚠️ 層に載せる state は<b>useLayer より前に</b>宣言する。後ろに置くと
  //    一時的死角（TDZ）で「宣言前に使った」になり、画面ごと落ちる。
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  /**
   * 証件の拡大（一覧の格・手機の札から開く）。閉じたら null。
   * 🔴 開いた時点の小図の応答（record）を一緒に凍結する —— 開いた後に一覧の取得が終わって
   *    取り先が替わると、同じ表の原図を 2 回引いて閲覧監査が 2 行になる（HistoryIdZoom の注記）
   */
  const [idZoom, setIdZoom] = useState<{ slip: Slip; record: SlipIdThumb | null | undefined } | null>(null);
  const openIdZoom = (slip: Slip) => setIdZoom({ slip, record: idThumbs.recordFor(slip) });
  /** 詳細の証件は一覧の行が持つ材料（idEvidence）で描く —— getById は一覧の後置充填（SlipIdEvidenceService.enrich）を通らない */
  const idSlip = detailSlip ? (slips.find((s) => s.id === detailSlip.id) ?? detailSlip) : null;
  const custExtrasOpen = detailSlip != null && custExtrasOpenFor === detailSlip.id;

  useLayer('history:slip', detailSlip !== null);
  useLayer('history:customer', custModalId !== null);
  useLayer('history:photo', photoDialogSlip !== null);
  useLayer('history:batch', batchAction !== null);
  useLayer('history:permDelete', permDeleteSlip !== null);
  useLayer('history:ledgerCancel', ledgerCancelSlip !== null);
  useLayer('history:void', voidConfirmSlip !== null);
  useLayer('history:slipType', slipTypeTarget !== null);
  // 証件の拡大（ui/Modal・自前の Escape 持ち）。載せないと、拡大を閉じるつもりの Escape が
  // 宿主の「層が無い」枝へ落ちて一覧の一括選択まで外す（＝2 段閉じる）
  useLayer('history:idZoom', idZoom !== null);
  // 次の 2 つは ui/Modal が自前で Escape を持つので**閉じ方を書かない**。
  // それでも載せるのは、載せないと下の層が「最前面は自分だ」と誤認して
  // 同じ Escape で一緒に閉じてしまうから。現金返却は「実行中は閉じない」も
  // 自分で守っているので、ここで状態を消すとその守衛を迂回する。
  useLayer('history:cashReturn', cashReturnPayoutEventId !== null);
  useLayer('history:saleConfirm', saleConfirmSlip !== null);
  // お客様の付け替え（ui/Modal・自前の Escape 持ち）も同じ。載せないと、弾窓を閉じるつもりの Escape で奥の伝票詳細まで閉じる
  useLayer('history:reassign', reassignSlipId !== null);
  // 事後の訂正（裁定 266・ui/Modal・自前の Escape 持ち）も同じ。載せないと Escape 1 回で奥の伝票詳細まで閉じる（Codex #1536 P2）
  useLayer('history:afterChange', afterChange !== null);
  // 国税庁の登録番号 picker も同じ形（ui/Modal・自前の Escape 持ち）。
  // 載せないと「この客の今」を開いたまま番号を探しているときの Escape 1 回で、
  // 奥の伝票詳細まで一緒に閉じる（＝番号を探すのをやめただけで打った内容が消える）。
  useLayer('history:invoicePicker', invoicePickerOpen);
  // 印刷結果の確認は「再印刷／印刷成功」の二択を強制する画面（×も背景クリックも無い）。
  // **意図して Escape で閉じない** — 載せる目的は奥の伝票詳細を守ることだけ。
  useLayer('history:printConfirm', printConfirmSlipId !== null);
  // 印刷確認に印紙代の案内を添えるための伝票（Q-20260926-13）
  const printConfirmSlip = printConfirmTarget(slips, printConfirmSlipId, printTargetSnapshot);
  // 別収費用（裁定 138〔仮番〕）は束の先頭の 1 枚に付く。読み終わってから弹窗を出す（赤枠を後から挿さない・裁定 111）
  const printOffSlip = useOffSlipChargesFor(printConfirmSlipId, !isSaleSlipType(printConfirmSlip?.slipType));
  const ledgerOffSlip = useOffSlipChargesFor(
    ledgerConfirmTarget ? (ledgerConfirmTarget.group?.group[0]?.id ?? ledgerConfirmTarget.slip.id) : null,
    !isSaleSlipType(ledgerConfirmTarget?.slip.slipType),
  );
  // 印紙代は続き伝票の束の合計で見る（大王 09-27 01:4x「按整组合计」）
  const printStampTotal = useContinuationStampTotal(printConfirmSlip);
  // 列の開け閉め。Escape の順序表へ載せないと、開いている間の Escape が
  // 一覧の選択解除まで通り抜ける（層の帳簿が「唯一の出どころ」である理由）。
  useLayer('history:columns', columnMenuOpen);

  // セルの囲み（下の useHistoryCellSelection）を Escape で解く口。囲みが在れば先にそれだけを解く（勾選は残す）
  const cellSelEscapeRef = useRef<() => boolean>(() => false);
  // Escape は**最前面の層だけ**が受け取る。層が 1 つも無ければ（セルの囲み →）一括選択を解除する。
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      switch (topLayer()) {
        case 'history:columns': setColumnMenuOpen(false); break;
        case 'history:idZoom': setIdZoom(null); break;
        case 'history:batch': setBatchAction(null); break;
        case 'history:permDelete': setPermDeleteSlip(null); break;
        case 'history:ledgerCancel': setLedgerCancelSlip(null); break;
        case 'history:void': setVoidConfirmSlip(null); break;
        case 'history:slipType': setSlipTypeTarget(null); break;
        case 'history:photo':
          setPhotoDialogSlip(null);
          void loadPhotoThumbs();
          break;
        // ⚠️ `case 'history:customer':` は**意図して無い**（default へ落とす）。
        // 顧客ページは `layerToken="history:customer"` を受け取っていて自分で閉じる。
        // 宿主にも同じ後始末を置くと、同じ Escape 1 回で**両方**走り、
        //   ① 「この客の今」の取り直しが 2 回走る（読み取りなので画面からは気づけない）
        //   ② 🔴 子の `requestClose`（未保存なら確認、保存中なら拒否）を**追い越して**
        //      `setCustModalId(null)` が画面ごと外す ＝ 打った内容が黙って捨てられる
        // `TransactionHistory.escapeLayers.test.tsx` の 2 本が①②を別々に押さえている。
        case 'history:slip': closeSlipDetail(); break;
        case null:
          if (cellSelEscapeRef.current()) break;
          if (selectedIds.size > 0) setSelectedIds(new Set());
          break;
        default:
          // 自分の層ではない（子部品の内側の層／自前で Escape を持つモーダル）。触らない
          break;
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [selectedIds, loadPhotoThumbs, closeSlipDetail]);

  /* ブラウザの戻るで**モーダルだけ**閉じる（大王の第 3 条・PC も手機も）。
     戻る 1 回 = 1 段。順序は上の Escape と**同じ**（手前＝顧客ページ、奥＝伝票詳細）。
     2 つの順序を別々に持つと「Escape では閉じるのに戻るでは閉じない層」ができる。
     伝票詳細のほうに `custModalId === null` を足してあるのは、顧客ページが
     重なっている間は伝票詳細を「戻るの対象」にしないため（手前から 1 段ずつ）。 */
  /** 顧客ページの閉じ口（未保存の確認を通る道）。中身は子が載せる */
  const custCloseRequest = useRef<(() => boolean) | null>(null);
  /**
   * 戻るで顧客ページを閉じる。
   *
   * <p>子が受話口を載せていれば<b>必ずそれを通す</b> —— 未保存の確認を追い越さないため。</p>
   *
   * <p>⚠️ <b>載っていないときは素直に閉じる。</b> 受話口が空なのは「子がまだ描かれていない／
   * 試験で差し替えられている」状態だけで、守るべき入力はまだ存在しない。ここで `false` を
   * 返すと<b>戻るが永久に効かない層</b>ができる（押しても何も起きず、履歴だけ積み直される）。</p>
   */
  const closeCustomerByBack = useCallback(() => {
    const ask = custCloseRequest.current;
    if (ask) return ask();
    setCustModalId(null);
    return true;
  }, []);
  useBackClosesLayer({
    isOpen: custModalId !== null,
    // 🔴 <b>直に `setCustModalId(null)` しないこと。</b> 未保存の車番・住所・特徴メモを
    // 抱えたまま画面ごと外すと、確認を追い越して打った内容が消える（Escape で同じ
    // 壊れ方をしていたのが #225。戻るは同じ形のまま残っていた）。顧客ページの
    // `requestClose` を通し、断られたら `false` を返して**その戻るを取り消す**。
    onClose: closeCustomerByBack,
    token: 'history:customer',
  });
  useBackClosesLayer({
    // ⚠️ ここに `&& custModalId === null`（＝最前面か）を足してはいけない。
    // 顧客ページが重なった瞬間に「閉じられた」と見なされ、**自分が積んだエントリを
    // 回収しにいって履歴が壊れる**（2026-08-17 実測: 顧客ページが開かず idx も動かなかった）。
    // 重なりの順序は履歴スタックそのものが持っているので、ここは素直に開閉だけを渡す。
    isOpen: detailSlip !== null,
    onClose: () => closeSlipDetail(),
    token: 'history:slip',
  });

  /** 記帳取消の実行。文言・挙動は旧 /cash 詳細モーダル（唯一の正本だった）を踏襲。
      後端が warning を返すのは「記帳は外れたが買掛金は残した」（一部支払済み）のとき。 */
  const executeLedgerCancel = async () => {
    if (!ledgerCancelSlip || ledgerCancelBusy || !ledgerReasonCheck.ok) return;
    setLedgerCancelBusy(true);
    try {
      const res = await cashApi.cancelLedgerBySlip(ledgerCancelSlip.id, ledgerReasonCheck.value);
      toast.success(t('history.toast.ledgerRemoved'));
      const warning = res.data?.warning;
      if (warning) toast.warning(warning, { duration: 12000 });
      const canceledId = ledgerCancelSlip.id;
      setLedgerCancelSlip(null);
      setLedgerReason('');
      // 詳細を開いたままなら、印刷済みへ戻った姿に更新してから一覧を追いつかせる
      try {
        const fresh = await slipApi.getById(canceledId);
        setDetailSlip((cur) => (cur && cur.id === canceledId ? fresh.data : cur));
      } catch {
        /* 詳細の更新失敗は一覧の再読込が拾う */
      }
      await loadSlipsAndSummary();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('history.error.ledgerRemove')));
    } finally {
      setLedgerCancelBusy(false);
    }
  };

  // ソート
  // 並び順はサーバへ渡すので、他の検索条件と同じくストアに置く（page/size と同じ扱い）
  const sortKey = useSlipSearchStore((st) => st.sortKey);
  const sortDir = useSlipSearchStore((st) => st.sortDir);
  const setSort = useSlipSearchStore((st) => st.setSort);

  // 列順序（dnd-kit）— 端へ貼り付けた列は対象外
  const [columnOrder, setColumnOrder] = useState<string[]>(loadColumnOrder);
  /** 人が手で開け閉めした列。既定に無い列を開く／在る列を閉じる */
  const [columnPrefs, setColumnPrefs] = useState<ColumnPrefs>(loadColumnPrefs);
  const [tier, attachTableArea] = useViewportTier();
  const visibleIds = useMemo(
    () => visibleColumnIds(COLUMNS, tier, columnPrefs),
    [tier, columnPrefs],
  );
  const pinnedLeft = useMemo(
    () => COLUMNS.filter((c) => c.pinned === 'left' && visibleIds.has(c.id)),
    [visibleIds],
  );
  const pinnedRight = useMemo(
    () => COLUMNS.filter((c) => c.pinned === 'right' && visibleIds.has(c.id)),
    [visibleIds],
  );
  /** 真ん中の列＝並べ替えできる列。dnd-kit の items もこれと同じ集合でなければならない */
  const orderedColumns = useMemo(
    () =>
      columnOrder
        .map((id) => COLUMNS.find((c) => c.id === id))
        .filter((c): c is HistoryColumnDef => c != null && visibleIds.has(c.id)),
    [columnOrder, visibleIds],
  );
  const orderedColumnIds = useMemo(() => orderedColumns.map((c) => c.id), [orderedColumns]);
  /** 描く順（貼り付け左 → 真ん中 → 貼り付け右）。セルの並びはここだけが決める */
  const renderedColumns = useMemo(
    () => [...pinnedLeft, ...orderedColumns, ...pinnedRight],
    [pinnedLeft, orderedColumns, pinnedRight],
  );
  const renderedColumnIds = useMemo(() => renderedColumns.map((c) => c.id), [renderedColumns]);
  // Excel のようにセルを囲んで、すぐ合計（大王 2026-10-20）。左端の勾選（一括操作）とは別。解除は一覧の取り直し・Esc・表の外
  const cellSel = useHistoryCellSelection(slips, renderedColumnIds);
  const { selection: cellSelection, clear: clearCellSelection } = cellSel;
  useEffect(() => {
    cellSelEscapeRef.current = () => {
      if (!cellSelection) return false;
      clearCellSelection();
      return true;
    };
  }, [cellSelection, clearCellSelection]);

  const toggleColumn = useCallback((id: string) => {
    setColumnPrefs((prev) => {
      const def = COLUMNS.find((c) => c.id === id);
      if (!def || def.pinned != null) return prev;   // 閉じさせない列（伝票No・顧客・操作）
      const shown = visibleColumnIds(COLUMNS, tier, prev).has(id);
      const next: ColumnPrefs = shown
        ? { show: prev.show.filter((x) => x !== id), hide: [...prev.hide.filter((x) => x !== id), id] }
        : { hide: prev.hide.filter((x) => x !== id), show: [...prev.show.filter((x) => x !== id), id] };
      try {
        localStorage.setItem(COL_PREFS_KEY, JSON.stringify(next));
      } catch {
        /* 端末の都合で保存できなくても、この画面のあいだは効かせる */
      }
      return next;
    });
  }, [tier]);

  const resetColumns = useCallback(() => {
    setColumnPrefs(EMPTY_COLUMN_PREFS);
    setColumnOrder(splitPinnedOrder(null, COLUMNS).middle);
    try {
      localStorage.removeItem(COL_PREFS_KEY);
      localStorage.removeItem(COL_ORDER_KEY);
    } catch {
      /* ignore */
    }
  }, []);
  /** 「列」の窓の ↑↓。見出しの引きずりと同じ順序（columnOrder）を 1 つ動かして保存する */
  const moveColumnBy = useCallback((id: string, delta: -1 | 1) => {
    setColumnOrder((prev) => {
      const next = moveColumn(prev, id, delta);
      if (next === prev) return prev;
      try {
        localStorage.setItem(COL_ORDER_KEY, JSON.stringify(next));
      } catch {
        /* 端末の都合で保存できなくても、この画面のあいだは効かせる */
      }
      return [...next];
    });
  }, []);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const handleColumnDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setColumnOrder((prev) => {
      const oldIdx = prev.indexOf(active.id as string);
      const newIdx = prev.indexOf(over.id as string);
      const next = arrayMove(prev, oldIdx, newIdx);
      try {
        localStorage.setItem(COL_ORDER_KEY, JSON.stringify(next));
      } catch {
        /* 端末の都合で保存できなくても、この画面のあいだは効かせる */
      }
      return next;
    });
  }, []);

  // 防抖
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // 打ってすぐ画面を離れたら、待っていた検索は飛ばさない
  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);
  const abortRef = useRef<AbortController | null>(null);
  const [searchInput, setSearchInput] = useState(searchQuery);

  // 一覧を読み直す切っ掛けになる絞り込み（箱の語は打鍵の防抖を通るので別）
  const filterKey = JSON.stringify([
    conditionState.operatorName, conditionState.status, conditionState.slipType, conditionState.paymentMethod,
    conditionState.idEvidence, conditionState.counted, conditionState.itemName,
    conditionState.filterAmountMin, conditionState.filterAmountMax, conditionState.includeTest,
  ]);
  /** 読み込みに失敗した（「0 件」とは別の状態。行は消さない） */
  const [loadFailed, setLoadFailed] = useState(false);
  /** 0 件のときの出口（全期間なら N 件 など） */
  const [zeroHint, setZeroHint] = useState<ZeroResultHint>({ state: 'idle' });
  /** いま画面にある一覧を取った条件。打った直後の語はまだ探していないので、出口を調べない */
  const [loadedKey, setLoadedKey] = useState('');
  const operatorId = useAuthStore((s) => s.operatorId);

  // storeリセット時にローカル同期
  useEffect(() => {
    setSearchInput(searchQuery);
  }, [searchQuery]);

  const hasFilters = useSlipSearchStore((s) => s.hasActiveFilters)();

  // ========== データ読み込み ==========

  /** いま読み終えた結果（Enter の「1 件なら開く」は描画を待たずにこれを見る） */
  const lastLoadedRef = useRef<{ list: Slip[]; total: number }>({ list: [], total: 0 });
  const loadSlips = useCallback(async (): Promise<boolean> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    try {
      const params: Parameters<typeof slipApi.searchPaged>[0] = {
        ...currentSearchTerms(),
        dateFrom: queryFrom,
        dateTo: queryTo,
        page,
        size,
        // 並び順もサーバへ。ここを渡し忘れると、ページだけサーバ・並びだけ画面になり
        // 「取得した20件の中で最大」を全体の最大だと誤読する
        sortBy: sortKey,
        sortDir,
      };
      let res = await slipApi.searchPaged(params);
      if (controller.signal.aborted) return false;
      // 行が減って最後のページより先に居たら、最後のページを取り直す（全 N 件なのに空の表を残さない）。
      // この呼び出しの中で取る：戻り値は「一覧が取れたか」で、呼び手（現金の記録）が失敗の表示に使う
      const lastPage = Math.max(1, res.data.totalPages);
      if (res.data.list.length === 0 && res.data.total > 0 && page > lastPage) {
        res = await slipApi.searchPaged({ ...params, page: lastPage });
        if (controller.signal.aborted) return false;
        setPage(lastPage);
      }
      lastLoadedRef.current = { list: res.data.list, total: res.data.total };
      setLoadedKey(`${JSON.stringify(currentSearchTerms())}/${queryFrom}/${queryTo}`);
      setSlips(res.data.list);
      setTotalCount(res.data.total);
      setTotalPages(res.data.totalPages);
      setSelectedIds(new Set());
      setLoadFailed(false);
      return true;
    } catch {
      if (controller.signal.aborted) return false;
      // 失敗を「0 件」に見せない。前の行は残し、失敗したと言って再試行を出す
      setLoadFailed(true);
      return false;
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 条件は store から読む。filterKey はその切っ掛け
  }, [filterKey, queryFrom, queryTo, page, size, sortKey, sortDir]);

  // 0 件のときだけ出口を調べる。選んだ期間も条件も勝手に変えない（大王 2026-11-04）
  const zeroResultReady = !loading && !loadFailed && totalCount === 0 && hasFilters
    && loadedKey === `${conditionKey}/${queryFrom}/${queryTo}`;
  useEffect(() => {
    if (!zeroResultReady) {
      setZeroHint({ state: 'idle' });
      return;
    }
    let stale = false;
    setZeroHint({ state: 'checking' });
    const timer = setTimeout(() => {
      loadZeroResultHint(useSlipSearchStore.getState(), { dateFrom: queryFrom, dateTo: queryTo }, timeRange === 'all', localDateStr())
        .then((hint) => { if (!stale) setZeroHint(hint); });
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [zeroResultReady, conditionKey, queryFrom, queryTo, timeRange]);

  useEffect(() => {
    loadSlips();
  }, [loadSlips, listRefreshRevision]);

  // 手動更新と成功した業務操作だけで集計も更新する。検索・ページ移動は一覧だけを取得する。
  // 戻り値は従来どおり一覧の取得成否（現金返却ダイアログの再試行判定）を保つ。
  const loadSlipsAndSummary = useCallback((): Promise<boolean> => {
    refreshSummary();
    return loadSlips();
  }, [loadSlips, refreshSummary]);

  const handleCashReturnCompleted = useCallback(async () => {
    if (!detailSlip) {
      throw new Error(t('history.error.slipRefresh'));
    }
    // 返却は元の支払を書き換えず別イベントを追記する。
    // 成功後は当該伝票と一覧の両方をサーバから読み直し、古い事実を残さない。
    const listRefreshed = loadSlipsAndSummary();
    const refreshed = await slipApi.getById(detailSlip.id);
    setDetailSlip(refreshed.data);
    if (!await listRefreshed) {
      throw new Error(t('history.error.listRefresh'));
    }
  }, [detailSlip, loadSlipsAndSummary, t]);

  /**
   * 遅延実行（デバウンス・setTimeout）から呼ぶための「最新の loadSlips」。
   *
   * <p>loadSlips は絞り込み条件を依存に持つ useCallback なので、条件が変わるたびに
   * <b>別の関数になる</b>。setTimeout はスケジュールした瞬間の関数を掴むため、
   * 直接渡すと「検索ボックスに触ってから 400ms 以内に絞り込みを変えると、
   * 古い条件のリクエストが新しい条件の結果を上書きする」。</p>
   *
   * <p>実測（2026-08-12）: 検索をクリア → すぐ取引区分を「要確認」に変更 →
   * プルダウンは「要確認」のまま件数が全件 35,620 になった（正しくは 265）。
   * 画面は絞り込んだ顔をしているのに中身が絞り込まれていない、いちばん気づけない壊れ方。</p>
   */
  const loadSlipsRef = useRef(loadSlips);
  useEffect(() => {
    loadSlipsRef.current = loadSlips;
  }, [loadSlips]);

  // 条件が同じでも快捷入口は全量を読み直す。条件リセットと同じrenderで一度だけ取得する。
  // 入力の防抖を残し、待機中の旧検索が同じ一覧をもう一度取得しないよう解除する。
  const handleTodayCompleted = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    showTodayCompleted();
    setListRefreshRevision(revision => revision + 1);
  };

  // 統一検索ボックス（400ms防抖）。変換の途中の字は検索へ回さない
  const handleSearchInput = (value: string, composing: boolean) => {
    setSearchInput(value);
    if (composing) return;
    setSearchQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => loadSlipsRef.current(), 400);
  };

  /** 札の ×・最近の検索・全部クリアで箱の語を置き換えた（待たずに読み直す） */
  const replaceQuery = (query: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSearchInput(query);
    setSearchQuery(query);
    setListRefreshRevision((revision) => revision + 1);
  };

  // 最近の検索へは「探し終えた語」だけ残す（Enter と、結果の行を開いたとき）。人ごとに別
  const rememberSearch = (term: string) => {
    if (!term.trim()) return;
    addHistory(recentSearchKey(operatorId), term.trim());
  };

  const handleClearAll = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    resetAll();
    setListRefreshRevision((revision) => revision + 1);
  };

  /** Enter：待たずに探す。1 件だけなら開く（窓口でいちばん多い「この伝票を出す」を 1 打で） */
  const handleSearchSubmit = async () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const term = searchInput;
    setSearchQuery(term);
    rememberSearch(term);
    const loaded = await loadSlipsRef.current();
    const only = lastLoadedRef.current;
    if (loaded && term.trim() && only.total === 1 && only.list.length === 1) {
      // 箱に焦点を残すと、開いた伝票の裏へ文字が入る
      document.querySelector<HTMLInputElement>('[data-testid="history-search-input"]')?.blur();
      void viewSlipDetail(only.list[0]);
    }
  };

  /** 絞り込み（＋条件・統計条）を外す。箱の語と期間は残す */
  const clearNarrowing = () => {
    conditionState.setConditions(NARROWING_CLEARED);
  };

  /** 名前ではなく品目として探し直す */
  const searchAsItem = (term: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const query = removeQueryKind(useSlipSearchStore.getState().searchQuery, 'name');
    setSearchInput(query);
    setSearchQuery(query);
    conditionState.setConditions({ itemName: term });
    setListRefreshRevision((revision) => revision + 1);
  };

  /** 一覧のキーボード操作。行の中の釦・入力では奪わない */
  const handleRowKeyDown = (e: React.KeyboardEvent<HTMLTableRowElement>, slip: Slip) => {
    if (e.target !== e.currentTarget) return;
    const toBox = () => document.querySelector<HTMLInputElement>('[data-testid="history-search-input"]')?.focus();
    if (e.key === 'Enter') {
      e.preventDefault();
      void viewSlipDetail(slip);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling) as HTMLElement | null;
      if (next) next.focus();
      else if (e.key === 'ArrowUp') toBox();
    } else if (e.key === 'Escape' && topLayer() === null) {
      toBox();
    }
  };

  // ========== アクション ==========

  /**
   * 伝票詳細に出す「この客の今」を取り直す。
   *
   * 失敗を `custLoadFailed` で名乗らせるのが要点 — 呼び出し側が
   * 「客が居ない」と「取れなかった」を描き分けられるようにする。
   * 再試行ボタンからも同じ関数を呼ぶ（取り直しの経路を 2 つ作らない）。
   */
  const loadCustomerMemo = useCallback(async (customerId?: number | null) => {
    const request = ++memoRequest.current;
    setCustomerDetail(null);
    setCustTxns([]);
    setCustMemoLoading(!!customerId);
    setCustSaving(false);
    if (!customerId) {
      setCustomerDetail(null);
      setCustLoadFailed(false);
      setCustFeatures('');
      setCustPhotos([]);
      setCustName('');
      setCustInvoiceReg('');
      setCustInvoiceError(null);
      setCustTxns([]);
      return;
    }
    try {
      const cd = await customerApi.getDetail(customerId);
      if (request !== memoRequest.current) return;
      setCustomerDetail(cd.data);
      setCustLoadFailed(false);
      setCustFeatures(cd.data.features || '');
      setCustPhotos(parsePhotos(cd.data.photo));
      setCustName(cd.data.name || '');
      setCustInvoiceReg(cd.data.invoiceRegistration || '');
      setCustInvoiceError(null);
    } catch {
      if (request !== memoRequest.current) return;
      setCustomerDetail(null);
      setCustLoadFailed(true);
      // 空欄で描くと「書いた物が消えた」に見えるので、欄そのものを出さない側で受ける
      setCustFeatures('');
      setCustPhotos([]);
      setCustName('');
      setCustInvoiceReg('');
      setCustInvoiceError(null);
    } finally {
      if (request === memoRequest.current) setCustMemoLoading(false);
    }
    // 直近の取引は**別便**で取る。ここが落ちても顧客メモの編集は続けられる
    //（監査ログと同じ扱い＝付加情報のために本体を止めない）。
    setCustTxns([]);
    customerApi
      .getTransactions(customerId, 0, 5)
      .then((r) => { if (request === memoRequest.current) setCustTxns(r.data.list || []); })
      .catch(() => {});
  }, []);
  /**
   * 「当時の記録」と「今の顧客」が食い違う項目の名前。
   *
   * 車を替えた客・名前が変わった客を一目で分からせるためのもの。
   * **当時の記録が空のときは差分としない** — 空欄は「違う」ではなく
   * 「記録していなかった」なので、全部を差分に数えると古い伝票が全部
   * 警告だらけになって意味を失う。
   */
  const detailProvisional = detailSlip ? excelProvisionalLabel(detailSlip, t) : null;
  const slipVsCustomerDiff = useMemo(
    () => (detailSlip ? detailDiffLines(detailSlip, customerDetail) : []),
    [detailSlip, customerDetail],
  );

  /**
   * 顧客名の保存（防抖 800ms）。
   *
   * ⚠️ **これは顧客マスタを直すのであって、伝票は 1 バイトも動かない。**
   * `slips.customer_name` は伝票側の実在の列（schema.sql）で、当時の記録として
   * 別に持っている。だから「事後に客の情報を直しても過去の伝票は当時のまま」
   * という業務上の要求がそのまま満たされる（大王の懸念への回答）。
   *
   * ⚠️ **登録番号はここを通さない**（型からも外してある）。名前は途中まで打った値でも
   * 後端が受けるが、登録番号は形が合わないと 400 で弾かれるので、打鍵ごとに投げると
   * 一息つくたびにエラートーストが出る。番号は下の `commitInvoiceRegistration` で
   * blur / Enter のときだけ、正規化・検証を通してから投げる。
   */
  const saveCustProfile = useCallback(
    (patch: { name: string }) => {
      if (!customerDetail) { toast.error(t('history.customer.error.notLoaded')); return; }
      const customerId = customerDetail.id;
      clearTimeout(custProfileTimers.current.get(customerId));
      custProfileTimers.current.set(customerId, setTimeout(async () => {
        custProfileTimers.current.delete(customerId);
        if (!customerDetail) {
          toast.error(t('history.customer.error.notLoaded'));
          return;
        }
        try {
          await writeCustomerMemo(customerId, patch);
          if (!historyMounted.current) return;
          setCustomerDetail((prev) => (prev?.id === customerDetail.id ? { ...prev, ...patch } : prev));
          toast.success(t('history.customer.toast.saved'));
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('history.customer.error.save')));
        }
      }, 800));
    },
    [customerDetail, t, writeCustomerMemo]
  );

  /**
   * 登録番号の保存。手入力（blur / Enter）と国税庁 picker の 2 経路が
   * まったく同じ書き込みをするので 1 本にまとめる。**防抖は掛けない** —
   * 確定操作なので待つ理由が無いうえ、待つと画面を閉じた瞬間に消える。
   */
  const commitInvoiceRegistration = useCallback(
    async (patch: CustomerUpsertRequest & { invoiceRegistration: string }) => {
      const request = memoRequest.current;
      if (!customerDetail) {
        toast.error(t('history.customer.error.notLoaded'));
        return;
      }
      try {
        if (patch.name !== undefined) {
          clearTimeout(custProfileTimers.current.get(customerDetail.id));
          custProfileTimers.current.delete(customerDetail.id);
        }
        const updated = await writeCustomerMemo(customerDetail.id, patch);
        if (request !== memoRequest.current) return;
        const localVerification = patch.invoiceRegistrationVerificationUpdate
          ? {
              invoiceRegistrationStatus: patch.invoiceRegistrationStatus,
              invoiceRegistrationVerificationSource: patch.invoiceRegistrationVerificationSource,
            }
          : {
              invoiceRegistrationStatus: 'UNVERIFIED' as const,
              invoiceRegistrationVerificationSource: patch.invoiceRegistration ? 'MANUAL_ENTRY' as const : null,
              invoiceRegistrationVerifiedAt: null,
            };
        setCustomerDetail((prev) =>
          prev?.id === customerDetail.id
            ? { ...prev, ...patch, ...localVerification, ...(updated as Partial<CustomerDetail>) }
            : prev
        );
        // 表示（詳細）と入力欄の両方を新しい値へ。片方だけだと正規化前の字が残る
        setCustInvoiceReg(patch.invoiceRegistration);
        if (patch.name !== undefined) setCustName(patch.name);
        setCustInvoiceError(null);
        toast.success(t('history.customer.toast.invoiceSaved'));
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('history.customer.error.invoiceSave')));
      }
    },
    [customerDetail, t, writeCustomerMemo]
  );

  /**
   * 入力欄の確定（blur と Enter）。`reject` は投げずに赤字だけ、`noop` は何もしない。
   */
  const handleInvoiceRegCommit = useCallback(() => {
    const commit = resolveInvoiceCommit(custInvoiceReg, customerDetail?.invoiceRegistration || '');
    if (commit.action === 'noop') {
      setCustInvoiceError(null);
      return;
    }
    if (commit.action === 'reject') {
      setCustInvoiceError(t('history.customer.error.invoiceFormat'));
      return;
    }
    setCustInvoiceError(null);
    void commitInvoiceRegistration({ invoiceRegistration: commit.value });
  }, [custInvoiceReg, customerDetail, commitInvoiceRegistration, t]);

  const viewSlipDetail = async (slip: Slip) => {
    rememberSearch(useSlipSearchStore.getState().searchQuery);
    const request = ++detailRequest.current;
    memoRequest.current += 1;
    setDetailSlip(() => null);
    setCustomerDetail(null);
    setCustMemoLoading(true);
    try {
      setAuditLogs([]);
      setAuditStatus('loading');
    // 時系列は本体と別便で取る。失敗しても詳細そのものは出す（監査は付加情報）。失敗は 1 行で言う
    slipApi.auditLogs(slip.id)
      .then(r => { if (request === detailRequest.current) { setAuditLogs(r.data); setAuditStatus('done'); } })
      .catch(() => { if (request === detailRequest.current) setAuditStatus('failed'); });
    const res = await slipApi.getById(slip.id);
      if (request !== detailRequest.current) return;
      setDetailSlip(res.data);
      // 顧客メモをロード
      await loadCustomerMemo(res.data.customerId);
    } catch (err) {
      if (request !== detailRequest.current) return;
      setCustMemoLoading(false);
      toast.error(getApiErrorMessage(err, t('history.error.detail')));
    }
  };

  /** 経過だけを取り直す（読めなかったときの「再試行」）。伝票が替わっていたら捨てる */
  const reloadAuditLogs = (slipId: number) => {
    const request = detailRequest.current;
    setAuditStatus('loading');
    slipApi.auditLogs(slipId)
      .then(r => { if (request === detailRequest.current) { setAuditLogs(r.data); setAuditStatus('done'); } })
      .catch(() => { if (request === detailRequest.current) setAuditStatus('failed'); });
  };

  /**
   * 開いている詳細を<b>別の伝票へ入れ替える</b>（「この客の全取引」・最近 5 件から）。
   *
   * <p>⚠️ `viewSlipDetail` と違い、途中で詳細を null にしない。null を挟むと詳細の層が
   * 一度閉じたことになり、`useBackClosesLayer` が履歴を 1 つ戻す（後退ボタンの段がずれる）。
   * 取れなかったときは今の詳細をそのまま残す（入れ替えない）。</p>
   *
   * @returns 入れ替えられたら true
   */
  const switchSlipDetail = async (slipId: number): Promise<boolean> => {
    const request = ++detailRequest.current;
    try {
      const res = await slipApi.getById(slipId);
      if (request !== detailRequest.current) return false;
      setPrintVersionsOwnerId(null);
      setAuditLogs([]);
      setAuditStatus('loading');
      slipApi.auditLogs(slipId)
        .then(r => { if (request === detailRequest.current) { setAuditLogs(r.data); setAuditStatus('done'); } })
        .catch(() => { if (request === detailRequest.current) setAuditStatus('failed'); });
      setDetailSlip(res.data);
      {
        // 巻く箱は画面幅で違う（PC＝左右の段がそれぞれ巻く／手機＝弹窗ごと巻く・裁定 260）。
        // どれが巻いていても次の伝票は頭から見せる
        const body = detailBodyRef.current;
        for (const el of [body?.parentElement, body, ...Array.from(body?.children ?? [])]) el?.scrollTo?.({ top: 0 });
      }
      void loadCustomerMemo(res.data.customerId);
      return true;
    } catch (err) {
      if (request !== detailRequest.current) return false;
      toast.error(getApiErrorMessage(err, t('history.error.detail')));
      return false;
    }
  };

  const closeReassign = useCallback(() => setReassignSlipId(null), []);
  const closeAfterChange = useCallback(() => setAfterChange(null), []);
  /** 直した後: 一覧を読み直し、開いている詳細が同じ伝票なら開き直す（日付は動かないので一覧の位置も変わらない） */
  const finishAfterChange = () => {
    const slipId = afterChange?.slipId;
    setAfterChange(null);
    loadSlipsAndSummary();
    if (slipId != null && detailSlip?.id === slipId) void switchSlipDetail(slipId);
  };
  /** 付け替えた後: 一覧を読み直し、開いている詳細が同じ伝票なら新しいお客様で開き直す（版数・監査の行も新しくなる） */
  const finishReassign = () => {
    const slipId = reassignSlipId;
    setReassignSlipId(null);
    loadSlipsAndSummary();
    if (slipId != null && detailSlip?.id === slipId) void switchSlipDetail(slipId);
  };

  /** 「この客の全取引」から 1 枚開く。開けたら一覧を閉じて、下の詳細がその伝票になる */
  const openFromAllSlips = async (slipId: number): Promise<boolean> => {
    const ok = await switchSlipDetail(slipId);
    if (ok) setAllSlipsCustomerId(null);
    return ok;
  };

  // ========== 顧客メモ：特徴保存（防抖800ms） ==========
  const handleCustFeaturesChange = useCallback(
    (val: string) => {
      setCustFeatures(val);
      if (!customerDetail) { toast.error(t('history.customer.error.notLoaded')); return; }
      const customerId = customerDetail.id;
      clearTimeout(custFeaturesTimers.current.get(customerId));
      custFeaturesTimers.current.set(customerId, setTimeout(async () => {
        custFeaturesTimers.current.delete(customerId);
        // 描画側で `customerDetail` を条件にしたので普段ここは通らない。
        // 通るのは「打っている 800ms の間に顧客情報が失われた」場合だけ —
        // **無言で捨てると打った内容が消えたように見える**ので必ず名乗る。
        if (!customerDetail) {
          toast.error(t('history.customer.error.notLoaded'));
          return;
        }
        try {
          await writeCustomerMemo(customerId, { features: val });
          if (!historyMounted.current) return;
          setCustomerDetail(prev => prev?.id === customerId ? { ...prev, features: val } : prev);
          toast.success(t('history.customer.toast.featuresSaved'));
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('history.customer.error.featuresSave')));
        }
      }, 800));
    },
    [customerDetail, t, writeCustomerMemo]
  );
  /**
   * 特徴チップの入切。
   *
   * ⚠️ `toggleFeatureChip` は **255 字を超えるとき `null` を返す**（`customers.features`
   * は VARCHAR(255)）。握り潰すと「押したのに何も起きない」になるので必ず名乗る。
   * 文言と扱いは `CustomerDetailModal` の同じ処理と揃える。
   */
  const toggleCustFeatureChip = useCallback(
    (token: string) => {
      const next = toggleFeatureChip(custFeatures, token);
      if (next === null) {
        toast.error(t('history.customer.error.featuresTooLong'));
        return;
      }
      handleCustFeaturesChange(next);
    },
    [custFeatures, handleCustFeaturesChange, t]
  );


  const handleCustPhotoUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const request = memoRequest.current;
      const file = e.target.files?.[0];
      if (!file) return;
      if (!customerDetail) {
        toast.error(t('history.customer.error.photoAddNotLoaded'));
        if (custPhotoInputRef.current) custPhotoInputRef.current.value = '';
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(t('history.customer.error.photoSize'));
        return;
      }
      setCustSaving(true);
      try {
        const compressed = await compressImage(file);
        const newPhotos = [...custPhotos, compressed];
        const serialized = serializePhotos(newPhotos);
        await customerApi.updatePhoto(customerDetail.id, serialized);
        if (request !== memoRequest.current) return;
        setCustPhotos(newPhotos);
        toast.success(t('history.customer.toast.photoAdded'));
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('history.customer.error.photoAdd')));
      } finally {
        if (request === memoRequest.current) {
          setCustSaving(false);
          if (custPhotoInputRef.current) custPhotoInputRef.current.value = '';
        }
      }
    },
    [customerDetail, custPhotos, t]
  );

  // ───────────────────────────────────────────────────────────────────
  // 行から直接 1 枚目を足す（大王の要件 2026-09-16「第一时间通过图片辨别这个客户是谁」）
  //
  // 🔴 <b>これが無いと、写真の欄を直しても一覧は空白のまま並ぶ。</b>
  //    本番で写真を持つ顧客は 9,254 人中ごく僅か。「見えるようにする」だけでは
  //    見えるものが無いので、<b>その場で足せること</b>が機能の本体になる。
  //
  // ⚠️ 弾窓を開かない・画面を離れない。窓口で客を待たせている最中の 1 手なので、
  //    途中に確認を挟むと使われない（「日常の動作を設定機能にしない」）。
  // ⚠️ 足せるのは<b>まだ 1 枚も無い顧客だけ</b>（customerIdentityFace.canAddPhoto）。
  //    写真は配列ごと上書きする API なので、既に在る客に行から足すと取りこぼしが出る。
  //    その場合は詳細の「この客の今」へ誘導する（あちらは現物を読んでから足す）。
  const rowPhotoInputRef = useRef<HTMLInputElement>(null);
  const rowPhotoCustomerId = useRef<number | null>(null);
  const [rowPhotoSaving, setRowPhotoSaving] = useState<number | null>(null);

  const openRowPhotoPicker = useCallback((customerId: number) => {
    rowPhotoCustomerId.current = customerId;
    rowPhotoInputRef.current?.click();
  }, []);

  const handleRowPhotoPicked = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      const customerId = rowPhotoCustomerId.current;
      const reset = () => {
        if (rowPhotoInputRef.current) rowPhotoInputRef.current.value = '';
        rowPhotoCustomerId.current = null;
      };
      if (!file || customerId == null) {
        reset();
        return;
      }
      if (file.size > CUSTOMER_PHOTO_MAX_BYTES) {
        toast.error(t('history.customer.error.photoSize'));
        reset();
        return;
      }
      setRowPhotoSaving(customerId);
      try {
        const compressed = await compressImage(file, CUSTOMER_PHOTO_MAX_EDGE, CUSTOMER_PHOTO_QUALITY);
        await customerApi.updatePhoto(customerId, serializePhotos([compressed]));
        // 控えを捨ててから旗を立てる。順が逆だと、古い控えのまま「在る」ことになり
        // 同じ画面に出ない（「保存したのに変わらない」に見える）。
        invalidateCustomerPhoto(customerId);
        setSlips((prev) =>
          prev.map((sl) => (sl.customerId === customerId ? { ...sl, customerHasPhoto: true } : sl)),
        );
        toast.success(t('history.customer.toast.photoAdded'));
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('history.customer.error.photoAdd')));
      } finally {
        setRowPhotoSaving(null);
        reset();
      }
    },
    [t],
  );

  const handleCustPhotoDelete = useCallback(
    async (idx: number) => {
      const request = memoRequest.current;
      if (!customerDetail) {
        toast.error(t('history.customer.error.photoDeleteNotLoaded'));
        return;
      }
      const newPhotos = custPhotos.filter((_, i) => i !== idx);
      try {
        await customerApi.updatePhoto(customerDetail.id, serializePhotos(newPhotos));
        if (request !== memoRequest.current) return;
        setCustPhotos(newPhotos);
        toast.success(t('history.customer.toast.photoDeleted'));
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('history.customer.error.photoDelete')));
      }
    },
    [customerDetail, custPhotos, t]
  );

  const handleDelete = async () => {
    if (!voidConfirmSlip) return;
    try {
      await slipApi.delete(voidConfirmSlip.id, voidReason.trim(), currentOperatorName || '');
      if (detailSlip?.id === voidConfirmSlip.id) closeSlipDetail();
      toast.success(t('history.toast.voided', { no: voidConfirmSlip.slipNo }));
      setVoidConfirmSlip(null);
      setVoidReason('');
      loadSlipsAndSummary();
    } catch (err) {
      const msg = getApiErrorMessage(err, t('history.error.unknown'));
      toast.error(t('history.error.void', { message: msg }));
    }
  };

  const { ask, dialog: confirmDialog } = useConfirm();
  const handleRestore = async (slip: Slip) => {
    if (!(await ask({
      title: t('history.confirm.restoreTitle', { no: slip.slipNo }),
      message: t('history.confirm.restoreBody'),
      cancelText: t('ui.confirm.stop'),
      confirmText: t('history.confirm.restoreOk'),
    }))) return;
    try {
      await slipApi.restore(slip.id);
      toast.success(t('history.toast.restored', { no: slip.slipNo }));
      loadSlipsAndSummary();
    } catch (err) {
      const msg = getApiErrorMessage(err, t('history.error.unknown'));
      toast.error(t('history.error.restore', { message: msg }));
    }
  };

  // 出納帳へ記入は開単画面と同じ確認画面を使う（Q-20260926-13）。以前はブラウザ標準の confirm() で、
  // 支払の直前なのに印紙代の案内を置けなかった。記入・失敗・買掛金の警告の扱いはダイアログ側が持つ
  // 🔴 続き伝票は束ごと 1 回で記入する（開単頁と同じ道）。束を引いてから確認画面を出す ——
  //    先に出すと 1 枚だけの記入を押せてしまい、実際のお支払額が記入のたびに出る（倍払いの形）
  const handleConfirmToLedger = async (slip: Slip) => {
    // 後日払いは「記入」ではなく支払画面へ（出納帳へは払った日に入る。後端もふつうの記入を拒む）
    if (isPayLater(slip.paymentMethod)) {
      setPayLaterSlipNo(slip.slipNo);
      return;
    }
    const group = await ledgerGroupOf(slip.id);
    setLedgerConfirmTarget({ slip, group });
  };

  const handlePermanentDelete = async () => {
    if (!permDeleteSlip) return;
    try {
      await slipApi.permanentDelete(permDeleteSlip.id, currentOperatorName || '');
      if (detailSlip?.id === permDeleteSlip.id) closeSlipDetail();
      toast.success(t('history.toast.deletedPermanent', { no: permDeleteSlip.slipNo }));
      setPermDeleteSlip(null);
      loadSlipsAndSummary();
    } catch (err) {
      const msg = getApiErrorMessage(err, t('history.error.unknown'));
      toast.error(t('history.error.deletePermanent', { message: msg }));
    }
  };

  /**
   * 一覧から直接その場で計上する（V48）。
   *
   * <p>大王が選んだ補計上の導線。伝票を開き直して実行オプションを操作する経路もあるが、
   * 一日の終わりに「未計上」で絞って何枚か拾う運用ではこちらの方が手数が少ない。</p>
   *
   * <p>⚠️ 200 でも計上されていないことがある（後端は例外にせず status を返す）。
   * status を見ずに成功扱いにすると、押したのに載っていない伝票が生まれる。</p>
   */
  const handleConfirmSale = (slip: Slip) => {
    // API 呼び出し・status 判定・トーストは SaleRecordConfirmDialog（伝票入力と共用）が持つ。
    // 計上＝売掛金の発生なので、どの入口でも確認を一枚挟む（大王の裁定 2026-09-01）。
    setSaleConfirmSlip(slip);
  };

  /** SaleRecordConfirmDialog の onConfirmed — 一覧・詳細への反映だけを受け持つ */
  const handleSaleConfirmed = async (slip: Slip) => {
    setSaleRecordStateForSlip(slip.id, 'confirmed');
    try {
      const fresh = await slipApi.getById(slip.id);
      setDetailSlip((cur) => (cur && cur.id === slip.id ? fresh.data : cur));
    } catch {
      /* 詳細の更新失敗は一覧の再読込が拾う */
    }
    await loadSlipsAndSummary();
  };

  const handleEditSlip = async (slip: Slip) => {
    try {
      // 続き伝票（BOARD #34）: どの 1 枚を押しても束を 1 つの表として開く（1 枚目から）
      const { first, continuation } = await loadSlipGroupForEdit(slip.id);
      const slipData = first;
      const identity = await resolveHistorySlipIdentity(slipData, customerDetail);
      // Editing an old unidentified record stays possible; never invent a customer association.
      slipData.plateRegion = identity.plateRegion;
      slipData.plateClass = identity.plateClass;
      slipData.plateKana = identity.plateKana;
      // 帰り道を持たせる。これが無いと、編集した人は保存しても開単画面に取り残され、
      // 一覧は<b>直したはずの古い行</b>を表示したまま動かない。
      // 帰る先は今の条件（裁定 203）。頁は store が持っていて、同じ条件の URL なら触られない。
      // 地址栏から写さない：URL の書き込みは 400ms 遅れ、弹窗の間は待たされるので古いことがある
      const currentQuery = new URLSearchParams(encodeHistoryUrl(useSlipSearchStore.getState())).toString();
      const result = addTabFromSlip(slipData, {
        returnTo: currentQuery ? `${HISTORY_PATH}?${currentQuery}` : HISTORY_PATH,
        ...(continuation.length > 0 ? { continuation } : {}),
      });
      if (result === 'switched-dirty') {
        toast.warning(t('history.toast.openDirty', { no: slip.slipNo }), { duration: 4000 });
      } else if (result === 'switched') {
        toast.info(t('history.toast.alreadyOpen', { no: slip.slipNo }));
      }
      navigate('/new-slip');
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('history.error.slipData')));
    }
  };

  const handleCopySlip = async (slip: Slip) => {
    if (copyInFlight.current) return;
    copyInFlight.current = true;
    try {
      // 一覧の Slip は集計用の概要で、明細を持たない。必ず正本を読み直してから
      // 新規タブへ複製しないと、顧客だけ入って明細が空の伝票になる。
      const response = await slipApi.getById(slip.id);
      const source = response.data;
      // コピーは「今日の取引」なので今日の主档で作る（大王裁定 2026-09-16 Q5）。
      // 編集（handleEditSlip）は当時の控えのまま — 伝票はその日の記録だから動かさない
      const identity = await resolveHistorySlipIdentity(source, customerDetail, 'copy');
      if (!historyMounted.current) return;
      if (!identity.customerId) {
        toast.error(t('historyIdentity.chooseCustomer'));
        return;
      }
      addTabFromSlipCopy({
        ...source,
        customerId: identity.customerId,
        customerName: identity.customerName,
        plateNo: identity.plateNo,
        region: identity.region,
        plateRegion: identity.plateRegion,
        plateClass: identity.plateClass,
        plateKana: identity.plateKana,
      });
      const changed = identity.changedFromSnapshot;
      if (changed) {
        // 黙って値を入れ替えない —— 何が変わったかを 1 度だけ言う
        const detail = [
          changed.plateNo && t('history.copy.changedPlate', { from: changed.plateNo, to: identity.plateNo }),
          changed.customerName && t('history.copy.changedName', { from: changed.customerName, to: identity.customerName }),
        ].filter(Boolean).join(' · ');
        toast.info(t('history.copy.customerChanged', { detail }), { duration: 6000 });
      }
      navigate('/new-slip');
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('history.error.slipData')));
    } finally {
      copyInFlight.current = false;
    }
  };

  // 印刷成功確認 → 支払区分確認へ
  const handlePrintConfirmSuccess = useCallback(() => {
    if (!printConfirmSlipId) return;
    const slip = printConfirmSlip;
    // 成功は print_logs へ（結果記録が無いと補打キューの SUCCESS 自動クローズも働かない）。
    // fire-and-forget — 記録失敗で本流を止めない（SlipForm と同じ流儀）。
    for (const id of printedIdsRef.current.length > 0 ? printedIdsRef.current : [printConfirmSlipId]) {
      slipApi
        .printResult(id, {
          result: 'SUCCESS',
          printType: isReprintStatus(slip?.status) ? 'REPRINT' : 'FIRST',
        })
        .catch(() => toast.warning(t('history.error.printResult')));
    }
    // 再印刷（印刷済み・記帳済み）は紙を出しただけ — 支払区分ダイアログや markPrinted の
    // 確定チェーンへ進まない（SlipForm.tsx の 2026-08-14 の正本と同じ判定。
    // 記帳済みに進めると後端 mirrorPaymentTypeToMethod が黙って拒否するのに
    // 画面は成功トーストを出す、が起きる）。
    if (isReprintStatus(slip?.status)) {
      // 束の再印刷で今回初めて紙が出た続きの枚にも印刷済みを（既に印刷済みの枚は後端が何もしない）
      for (const id of printedIdsRef.current.filter((x) => x !== printConfirmSlipId)) {
        slipApi.markPrinted(id).catch((err) => toast.error(getApiErrorMessage(err, t('history.error.action'))));
      }
      setPrintConfirmSlipId(null);
      return;
    }
    // 後日払い: 支払区分は選ばせない（伝票ごとの約束で、ここで現金へ変えると約束が消える）。印刷済みにするだけ
    if (isPayLater(slip?.paymentMethod)) {
      const id = printConfirmSlipId;
      setPrintConfirmSlipId(null);
      slipApi.markPrinted(id)
        .then(() => {
          toast.success(t('slip.print.payLaterPrinted', { no: slip?.slipNo ?? id }));
          loadSlipsAndSummary();
        })
        .catch((err) => toast.error(getApiErrorMessage(err, t('history.error.action'))));
      return;
    }
    setPaymentTypeSlip({
      id: printConfirmSlipId,
      slipNo: slip?.slipNo,
      customerId: slip?.customerId ?? null,
      paymentMethod: slip?.paymentMethod ?? 'CASH',
      continuationIds: printedIdsRef.current.filter((id) => id !== printConfirmSlipId),
    });
    setPrintConfirmSlipId(null);
  }, [printConfirmSlipId, printConfirmSlip, t, loadSlipsAndSummary]);

  // 印刷失敗 → FAILED を記録（補打キュー行きの根拠）→ 快照から再印刷
  const handlePrintConfirmFail = useCallback(async () => {
    const retryId = printConfirmSlipId;
    setPrintConfirmSlipId(null);
    if (!retryId) return;
    const slip = printConfirmSlip;
    for (const id of printedIdsRef.current.length > 0 ? printedIdsRef.current : [retryId]) {
      slipApi
        .printResult(id, {
          result: 'FAILED',
          printType: isReprintStatus(slip?.status) ? 'REPRINT' : 'FIRST',
        })
        .catch(() => toast.warning(t('history.error.printResult')));
    }
    await handlePdfPrint(retryId);
  }, [printConfirmSlipId, printConfirmSlip, handlePdfPrint, t]);

  // 印刷スキップ
  const handlePrintConfirmSkip = useCallback(() => {
    setPrintConfirmSlipId(null);
  }, []);

  // 支払区分確認 → markPrinted。type 未指定（変更しないで閉じる）なら後端は支払方法を書き換えない
  const handlePaymentTypeSelect = useCallback(
    async (type?: PaymentMethod) => {
      if (!paymentTypeSlip) return;
      try {
        await slipApi.markPrinted(paymentTypeSlip.id, type);
        // 束で刷った続きの枚も印刷済みに（SlipForm と同じ扱い: 支払区分は渡さない。既に印刷済みなら後端は何もしない）
        for (const id of paymentTypeSlip.continuationIds ?? []) {
          await slipApi.markPrinted(id);
        }
        // 印刷済みの支払方法の変更は裁定 266 の窓（SlipAfterChangeDialog）へ移した。ここは印刷の入口だけ
        const no = paymentTypeSlip.slipNo || paymentTypeSlip.id;
        toast.success(type
          ? t('history.toast.printedWithPayment', { no, method: historyPaymentMethodLabel(type, t) })
          : t('history.toast.printedPaymentUnchanged', { no }));
        loadSlipsAndSummary();
        if (detailSlip?.id === paymentTypeSlip.id) {
          const res = await slipApi.getById(paymentTypeSlip.id);
          setDetailSlip(res.data);
        }
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('history.error.action')));
      }
      setPaymentTypeSlip(null);
    },
    [paymentTypeSlip, detailSlip, loadSlipsAndSummary, t]
  );

  /* 🔴 大王 2026-11-11「点击 PDF 生成 PDF 这个功能，就是现在是失效的」。以前は黙ってファイルを落とすだけで、
     画面には何も起きなかった。押した瞬間にタブを取り、読み終えたらそこへ見せる（utils/openPdfTab.ts）。
     ⚠️ この関数の先頭より前に await を挟まない —— 挟むとタブが弾窓止めに阻まれる */
  const handlePdfDownload = async (slip: Pick<Slip, 'id' | 'slipNo' | 'slipType' | 'transactionDate'>) => {
    try {
      const result = await openPdfInTab(() => slipApi.downloadPdf(slip.id), slipPdfFilename(slip), t('history.pdf.loading'));
      if (result === 'downloaded') toast.info(t('history.pdf.downloaded'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('history.error.pdf')));
    }
  };

  const handleSort = (key: string) => {
    // 並べ替えられない列は状態も動かさない（見出しの矢印と実際の挙動を一致させる）
    if (!SLIP_SORTABLE_KEYS.has(key)) return;
    // setSort が page を 1 に戻す — 900 ページ目のまま並びだけ変えると
    // 「別の並びの 900 ページ目」に飛ぶ
    if (sortKey === key) {
      setSort(key, sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(key, initialSortDir(key));
    }
  };

  // 一括選択ヘルパー
  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const allSelected = slips.length > 0 && slips.every((s) => selectedIds.has(s.id));
  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(slips.map((s) => s.id)));
  };

  const selectedSlips = useMemo(
    () => slips.filter((s) => selectedIds.has(s.id)),
    [slips, selectedIds]
  );

  /**
   * 一括訂正の行き先。選んだものが全部売鉄なら仕入へ戻す向き、それ以外は売鉄へ。
   * 別のトグルを置かないのは、Excel 由来の取りこぼしは実際には片方向しか出ないため —
   * 選択そのものが向きを語っている。
   */
  const batchSlipType: CorrectableSlipType = useMemo(
    () =>
      selectedSlips.length > 0 && selectedSlips.every((s) => s.slipType === 'SALE')
        ? 'PURCHASE'
        : 'SALE',
    [selectedSlips]
  );

  /**
   * 一括区分訂正の下見。押す前に「何枚通って何枚がなぜ落ちるか」を出す。
   * 選択はページ内のみ有効（loadSlips が毎回クリアする）なので、母数は今の一覧。
   */
  const batchPlan = useMemo(
    () => planBatchCorrection(selectedSlips, currentRole, batchSlipType),
    [selectedSlips, currentRole, batchSlipType]
  );

  /** 一括削除の選択に混じった印刷済みの番号。在れば押せず、外す番号を画面が言う */
  const batchDeletePrinted = useMemo(() => printedSlipNosAmong(selectedSlips), [selectedSlips]);

  // 一括操作ハンドラー
  const handleBatchAction = async () => {
    if (!batchAction || selectedIds.size === 0) return;
    try {
      const ids = [...selectedIds];
      if (batchAction === 'void') {
        const res = await slipApi.batchVoid(ids, batchVoidReason.trim(), currentOperatorName || '');
        // 後端は無効な伝票を黙って飛ばし、実際に作廃した枚数を返す。選んだ枚数を言うと部分的な成功が全部成功に見える
        const voided = typeof res?.data?.count === 'number' ? res.data.count : ids.length;
        if (voided < ids.length) {
          toast.warning(t('history.toast.batchVoidedPartial', { count: voided, total: ids.length }), { duration: 10000 });
        } else {
          toast.success(t('history.toast.batchVoided', { count: voided }));
        }
      } else if (batchAction === 'delete') {
        await slipApi.batchDelete(ids, currentOperatorName || '');
        toast.success(t('history.toast.batchDeleted', { count: ids.length }));
      } else if (batchAction === 'slipType') {
        // 後端は 1 枚ずつ独立に判定して部分成功を返す。件数だけを出すと
        // 「20 枚選んだのに 14 枚しか変わらなかった」が理由なしで起きるので、
        // 失敗した分は必ず理由つきで見せる。
        const targetIds = batchPlan.targets.map((s) => s.id);
        if (targetIds.length === 0) return;
        const res = await slipApi.batchCorrectSlipType(
          targetIds, batchSlipType, currentOperatorName || ''
        );
        const label = historySlipTypeLabel(batchSlipType, t);
        if (res.data.failed > 0) {
          const reasons = res.data.results
            .filter((r) => !r.ok)
            .map((r) => `No.${r.slipNo ?? r.slipId}: ${r.message ?? t('history.error.failed')}`)
            .slice(0, 5)
            .join('\n');
          toast.warning(
            t('history.toast.batchTypePartial', {
              count: res.data.count,
              type: label,
              failed: res.data.failed,
              reasons,
            }),
            { duration: 12000 }
          );
        } else {
          toast.success(t('history.toast.batchTypeCorrected', {
            count: res.data.count,
            type: label,
            taxBasis: t(batchSlipType === 'SALE' ? 'history.tax.external' : 'history.tax.internal'),
          }));
        }
      }
      setSelectedIds(new Set());
      setBatchAction(null);
      setBatchVoidReason('一括作廃');
      loadSlipsAndSummary();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('history.error.batch')));
    }
  };

  /**
   * 取引区分の訂正（行内・詳細モーダルの共用）。状態・印刷日時は動かないが、
   * <b>金額は動く</b> — 仕入は内税・売鉄は外税なので、同じ明細でも合計が変わる
   * （大王の裁定 2026-09-02）。版数を渡して、別の端末が触っていたら 409 で止める。
   *
   * <p>印刷済みの伝票では、手元の紙が訂正前の金額のまま残る。ここで黙ると
   * 「どの紙が古いのか」を後から誰も判定できないので、ズレたことを述べたうえで
   * 印刷し直す導線をその場に出す（大王の裁定 2026-09-02）。押すかどうかは操作者が決める
   * — 状態を SAVED へ落として強制はしない（紙を出した事実まで消えるため）。</p>
   */
  const handleCorrectSlipType = async () => {
    if (!slipTypeTarget) return;
    const target = oppositeSlipType(slipTypeTarget.slipType);
    const { id: slipId, slipNo } = slipTypeTarget;
    const before = Number(slipTypeTarget.totalAmount ?? 0);
    const wasPrinted = slipTypeTarget.status === 'PRINTED';
    // 印刷済みの月結・振込を売鉄へ: 先に支払方法を現金へ（「修改付款方式」と同じ口）→ 読み直した版数で区分を訂正。
    // 訂正が後端の門で拒まれたら支払方法を元へ戻す（現金のまま買取に残すと日結の現金がずれる）
    const switchFrom = canCorrectSlipType(slipTypeTarget, currentRole, target).switchPaymentToCash;
    const outcome = await correctWithPaymentSwitch({
      switchFrom,
      version: slipTypeTarget.version,
      setPayment: (paymentType) => slipApi.markPrinted(slipId, paymentType),
      reload: async () => (await slipApi.getById(slipId)).data,
      correct: (version) => slipApi.correctSlipType(slipId, target, version, currentOperatorName || ''),
    });
    if (outcome.kind !== 'ok') {
      const method = switchFrom ? historyPaymentMethodLabel(switchFrom, t) : '';
      if (outcome.kind === 'switchFailed') {
        toast.error(getApiErrorMessage(outcome.error, t('history.correction.switchFailed')));
      } else if (outcome.kind === 'reverted') {
        toast.error(t('history.correction.revertedAfterFail', { method }), {
          description: getApiErrorMessage(outcome.error, t('history.error.typeCorrection')),
        });
      } else if (outcome.kind === 'revertFailed') {
        toast.error(t('history.correction.revertFailed', { method }), {
          duration: 20000,
          description: getApiErrorMessage(outcome.error, t('history.error.typeCorrection')),
        });
      } else {
        toast.error(getApiErrorMessage(outcome.error, t('history.error.typeCorrection')));
      }
      if (switchFrom) loadSlipsAndSummary();
      return;
    }
    const res = outcome.result;
    // 予告は既定税率での見積り。実際に保存された額は後端が返すものが権威。
    const after = Number(res.data?.totalAmount ?? before);
    const moved = after !== before;
    const money = moved
      ? `¥${before.toLocaleString()} → ¥${after.toLocaleString()}`
      : `¥${after.toLocaleString()}`;
    toast.success(
      t(switchFrom ? 'history.toast.typeCorrectedCash' : 'history.toast.typeCorrected', {
        no: slipNo,
        type: historySlipTypeLabel(target, t),
        money,
      }),
      moved && wasPrinted
        ? {
            duration: 12000,
            description: t('history.toast.typeCorrectedReprintHint'),
            action: { label: t('history.action.reprint'), onClick: () => handlePdfPrint(slipId) },
          }
        : undefined
    );
    if (detailSlip?.id === slipId) closeSlipDetail();
    setSlipTypeTarget(null);
    loadSlipsAndSummary();
  };

  // ========== ページング計算 ==========

  const rangeStart = totalCount > 0 ? (page - 1) * size + 1 : 0;
  const rangeEnd = Math.min(page * size, totalCount);

  /**
   * 「列」の窓。<b>どの列を出すか・並び順</b>を人が決める（2026-10-10 大王「可自定义显示列」）。
   *
   * <p>以前は上の分頁帯の中にだけ在り、<b>1 頁しか無いと分頁帯ごと出ない</b>ので開けなかった。
   * いつも出ている一覧の見出し帯（件数・更新）へ移した。</p>
   *
   * <p>伝票No・顧客・操作は閉じさせない（`visibleColumnIds` が正本）。残りは全部ここで開け閉めでき、
   * ↑↓ で並びを動かせる（見出しを掴んで引きずる並べ替えも従来どおり効く。同じ順序を動かす）。</p>
   */
  const renderColumnMenu = () => {
    // 開け閉めできる列（＝貼り付け以外）を、いまの並び順で。判断は togglableColumns が正本
    const togglable = new Set(togglableColumns(COLUMNS).map((c) => c.id));
    const middle = columnOrder
      .map((id) => COLUMNS.find((c) => c.id === id))
      .filter((c): c is HistoryColumnDef => c != null && togglable.has(c.id));
    return (
      <div className="relative hidden md:block">
        <button
          type="button"
          data-testid="history-columns-button"
          onClick={() => setColumnMenuOpen((v) => !v)}
          aria-expanded={columnMenuOpen}
          className="system-action px-2 py-1 text-xs rounded-lg border border-line text-content-secondary hover:bg-surface-hover transition-colors"
        >
          {t('history.columns.button')}
        </button>
        {columnMenuOpen && (
          <div
            data-testid="history-columns-menu"
            className="absolute right-0 z-30 mt-1 w-72 rounded-xl border border-line bg-surface-card shadow-lg p-3 space-y-2"
            role="group"
            aria-label={t('history.columns.title')}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-content">{t('history.columns.title')}</span>
              <button
                type="button"
                onClick={() => setColumnMenuOpen(false)}
                className="system-action text-[11px] text-content-tertiary hover:text-content"
              >
                {t('history.columns.close')}
              </button>
            </div>
            <div className="system-caption text-[10px] text-content-tertiary leading-snug">
              {t('history.columns.hint')}
            </div>
            <div className="system-caption text-[10px] text-content-secondary">
              {t('history.columns.alwaysShown')}
            </div>
            <ul className="space-y-1">
              {middle.map((col, index) => (
                <li key={col.id} className="flex items-center gap-2">
                  <label className="system-choice flex flex-1 items-center gap-2 text-xs text-content cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid={`history-column-toggle-${col.id}`}
                      checked={visibleIds.has(col.id)}
                      onChange={() => toggleColumn(col.id)}
                      className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                    />
                    {t(col.labelKey)}
                  </label>
                  <button
                    type="button"
                    data-testid={`history-column-up-${col.id}`}
                    disabled={index === 0}
                    onClick={() => moveColumnBy(col.id, -1)}
                    aria-label={t('history.columns.moveUp', { name: t(col.labelKey) })}
                    title={t('history.columns.moveUp', { name: t(col.labelKey) })}
                    className="system-action w-6 h-6 rounded border border-line text-[11px] text-content-secondary hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    data-testid={`history-column-down-${col.id}`}
                    disabled={index === middle.length - 1}
                    onClick={() => moveColumnBy(col.id, 1)}
                    aria-label={t('history.columns.moveDown', { name: t(col.labelKey) })}
                    title={t('history.columns.moveDown', { name: t(col.labelKey) })}
                    className="system-action w-6 h-6 rounded border border-line text-[11px] text-content-secondary hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    ↓
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={resetColumns}
              className="system-action w-full text-left text-[11px] text-blue-600 hover:underline pt-1"
            >
              {t('history.columns.reset')}
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderPagination = (position: 'top' | 'bottom') => (
    <div
      data-testid={`history-pagination-${position}`}
      className={`px-4 py-2.5 bg-surface-alt flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-0 ${
        position === 'top' ? 'border-b border-line rounded-t-xl' : 'border-t border-line'
      }`}
    >
      <span className="system-caption md:hidden text-xs text-content-secondary">
        {page}/{totalPages}
      </span>
      <div className="hidden md:flex items-center gap-4 text-sm text-content-secondary">
        <div className="flex items-center gap-2">
          <span className="system-caption text-xs">{t('history.pagination.display')}</span>
          <SelectField
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            className="system-field max-md:min-h-touch px-2 text-sm md:py-1 md:text-xs border rounded-lg     transition-all bg-surface-input border-line text-content"
          >
            {PAGE_SIZE_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {t('history.pagination.pageSize', { count: s })}
              </option>
            ))}
          </SelectField>
        </div>
        <span className="system-caption text-xs">
          {totalCount > 0
            ? t('history.pagination.range', { start: rangeStart, end: rangeEnd, total: totalCount.toLocaleString() })
            : t('history.pagination.zero')}
        </span>
      </div>
      <div className="flex items-center gap-1 flex-wrap md:flex-nowrap">
        <button
          onClick={() => setPage(1)}
          disabled={page <= 1}
          className="system-action max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg text-content-tertiary hover:text-content hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title={t('history.pagination.first')}
        >
          <IconChevronDoubleLeft />
        </button>
        <button
          onClick={() => setPage(page - 1)}
          disabled={page <= 1}
          className="system-action max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg text-content-tertiary hover:text-content hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title={t('history.pagination.previous')}
        >
          <IconChevronLeft />
        </button>
        {/* 顧客管理と同じ理由で手機では番号ボタンを出さない
            （48px × 7 個 + 矢印で帯が枠を超え、`overflow:hidden` に黙って切られる）。
            ⚠️ 現在地の表示はこの帯の先頭（:1144 の `md:hidden`）に**元から在る**ので、
               ここには足さない。足したら手機に「n/N」が 2 個並んだ（査読で発覚）。 */}
        <span className="hidden md:contents">
        {generatePageNumbers(page, totalPages).map((p, idx) =>
          p === '...' ? (
            <span key={`${position}-ellipsis-${idx}`} className="px-1.5 text-content-tertiary text-sm select-none">
              ...
            </span>
          ) : (
            <button
              key={`${position}-${p}`}
              onClick={() => setPage(p as number)}
              className={`system-action min-w-[32px] h-8 rounded-lg text-xs font-medium transition-colors ${
                p === page ? 'bg-blue-600 text-white shadow-sm' : 'text-content-secondary hover:bg-surface-hover'
              }`}
            >
              {p}
            </button>
          )
        )}
        </span>
        <button
          onClick={() => setPage(page + 1)}
          disabled={page >= totalPages}
          className="system-action max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg text-content-tertiary hover:text-content hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title={t('history.pagination.next')}
        >
          <IconChevronRight />
        </button>
        <button
          onClick={() => setPage(totalPages)}
          disabled={page >= totalPages}
          className="system-action max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg text-content-tertiary hover:text-content hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title={t('history.pagination.last')}
        >
          <IconChevronDoubleRight />
        </button>
        {totalPages > 7 && (
          <div className="ml-2 flex items-center gap-1">
            <input
              type="text"
              aria-label={t('history.pagination.jump')}
              inputMode="numeric"
              placeholder="Go"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const val = parseInt(toHalfWidthNum((e.target as HTMLInputElement).value));
                  if (val >= 1 && val <= totalPages) {
                    setPage(val);
                    (e.target as HTMLInputElement).value = '';
                  }
                }
              }}
              className="system-field w-14 max-md:min-h-touch px-2 text-sm md:py-1 md:text-xs border rounded-lg text-center     transition-all bg-surface-input border-line text-content"
            />
          </div>
        )}
      </div>
    </div>
  );

  // ========== PDF印刷方式に変更 — ページ置換不要 ==========

  // ========== 検索ハイライト ==========

  const highlightTerms = useMemo(() => {
    const q = searchInput.trim();
    if (!q) return { textTerms: [] as string[], numTerms: [] as string[] };
    const tokens = q.split(/\s+/).filter(Boolean);
    const textTerms: string[] = [];
    const numTerms: string[] = [];
    for (const t of tokens) {
      if (/^\d+$/.test(t.normalize('NFKC'))) numTerms.push(t);
      else textTerms.push(t);
    }
    return { textTerms, numTerms };
  }, [searchInput]);

  // 全角・半角・かな・異体字を同じに見て塗る（検索が当てた物と塗る物を揃える）
  const highlightText = useCallback((text: string, terms: string[]) => {
    const ranges = terms.length && text ? highlightRanges(text, terms) : [];
    if (!ranges.length) return text;
    const parts: React.ReactNode[] = [];
    let at = 0;
    ranges.forEach(([start, end], i) => {
      if (start > at) parts.push(text.slice(at, start));
      parts.push(<mark key={i} className="bg-yellow-200 text-yellow-900 rounded-sm px-0.5">{text.slice(start, end)}</mark>);
      at = end;
    });
    if (at < text.length) parts.push(text.slice(at));
    return parts;
  }, []);

  // ========== Render Cell Content ==========

  /**
   * 日時の形を決める基準時刻。一覧を取り直すたびに更新する。
   * セルごとに `new Date()` を作ると 1 ページで百個以上できるうえ、
   * 描画の途中で日付をまたぐと同じ画面に 2 つの「今日」が生まれる。
   */
  /**
   * 控えから写真を引く。<b>世代番号を依存に持つ</b> —— 控えは module 側の Map なので、
   * 中身を差し替えても React は再描画しない。番号を進めることで引き直させる。
   */
  const photoFor = useMemo(() => {
    void customerPhotoRevision;
    return (customerId: number | null | undefined) => customerPhotoSrc(customerId);
  }, [customerPhotoRevision]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- 一覧を取り直すたびに基準時刻を更新する（本文は slipIdKey を読まないが、それが依存である理由そのもの）
  const nowForDates = useMemo(() => new Date(), [slipIdKey]);

  const renderCell = (col: ColumnDef, slip: Slip) => {
    const { textTerms, numTerms } = highlightTerms;
    switch (col.id) {
      case 'slipNo': {
        const slipNoStr = String(slip.slipNo);
        const hasMatch = numTerms.some((t) => t.length >= 5 && slipNoStr.includes(t));
        // 列は固定幅（SLIP_NO_COLUMN_PX）なので、テスト印は番号の<b>下の段</b>へ回す
        //（横に並べると幅を食い、右隣に貼り付けた顧客と横スクロール中に重なる）
        return (
          <span className="system-caption flex flex-col items-start gap-0.5 font-mono text-[12px] text-content-secondary tabular-nums">
            <span>
              {hasMatch
                ? highlightText(
                    slipNoStr,
                    numTerms.filter((t) => t.length >= 5)
                  )
                : slipNoStr}
            </span>
            {slip.isTest === true && (
              <span className="-ml-1.5">
                <TestMarkBadge isTest={slip.isTest} />
              </span>
            )}
          </span>
        );
      }
      case 'idDocument':
        // 証件の 8 態（材料が無い行は空）。押すと拡大 —— 伝播は格の中で止めている（<tr> の onClick）
        return <HistoryIdCell slip={slip} view={idThumbs.viewFor(slip)} onOpen={openIdZoom} />;
      case 'transactionDate': {
        // ⚠️ 形は<b>伝票自身の日付</b>で決める。絞り込み（timeRange）で決めていた頃は、
        //    「今週」で見ると今日の伝票にも年が付いていた —— いつの取引かは
        //    見る人の絞り込みの都合ではなく伝票の事実。
        const dateKind = historyDateFace(slip.transactionDate, nowForDates);
        return (
          <span className="system-caption text-xs text-content-secondary">
            {dateKind === 'invalid'
              ? '—'
              : new Date(slip.transactionDate).toLocaleString(locale, historyDateOptions(dateKind))}
            {slip.daySeq != null && (
              <span className="system-caption system-number block text-[10px] text-content-tertiary tabular-nums">
                {t('history.sequence.day', { count: slip.daySeq })}
              </span>
            )}
          </span>
        );
      }
      case 'plateNo': {
        const plateStr = slip.plateNo || '';
        const hasPlateMatch = numTerms.some((t) => t.length <= 4 && plateStr.includes(t));
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-alt font-mono text-sm text-content font-medium">
            {hasPlateMatch
              ? highlightText(
                  plateStr,
                  numTerms.filter((t) => t.length <= 4)
                )
              : plateStr}
          </span>
        );
      }
      case 'customerName': {
        // 売りバッジはここには置かない — 取引区分は専用の列が唯一の出どころ。
        // 2 箇所で同じことを描くと、次に直す人が片方だけ直す。
        //
        // 品名は**列を足さずにここの 2 行目**に置く。既に 9 列あって横幅が無く、
        // 「当日 N 件目」が日時セルで同じ形をとっている先例に揃える。
        // 大王「取引履歴每一行数据，我需要加上商品明细，不然我都不知道这笔履历卖的是什么」。
        // 判断（単位・件数の畳み方・空行の除外）は utils/slipItemSummary.ts の純関数側。
        const itemSummary = buildItemSummary(slip.items, SUMMARY_ALL_ITEMS);
        // 「この人は誰か」の判断は 1 か所（utils/customerIdentityFace.ts）。
        // ここは読むだけ — この画面群には行の描画テストがほとんど無いので、
        // 条件を JSX に書くと誰も守れない。
        const face = customerIdentityFace(slip);
        const photo = photoFor(slip.customerId);
        const saving = rowPhotoSaving != null && rowPhotoSaving === slip.customerId;
        return (
          <div className="flex items-start gap-2 min-w-0">
            {/* 顔写真（40px）。無ければ「足す」釦、紐付いていなければ静かな枠 */}
            {face.photo === 'has' && photo ? (
              <img
                src={photo}
                alt={t('history.identity.photoAlt', { name: slip.customerName || '' })}
                className="w-10 h-10 rounded object-cover border border-line shrink-0 bg-surface-alt"
                loading="lazy"
              />
            ) : face.canAddPhoto ? (
              <button
                type="button"
                data-testid="history-add-photo"
                disabled={saving}
                title={saving ? t('history.identity.addPhotoSaving') : t('history.identity.addPhoto')}
                aria-label={t('history.identity.addPhoto')}
                onClick={(e) => {
                  e.stopPropagation();
                  if (slip.customerId != null) openRowPhotoPicker(slip.customerId);
                }}
                className="system-action w-10 h-10 max-md:min-w-touch max-md:min-h-touch shrink-0 rounded border border-dashed border-line text-content-tertiary hover:text-blue-600 hover:border-blue-400 transition-colors flex items-center justify-center disabled:opacity-50"
              >
                {saving ? (
                  <svg viewBox="0 0 24 24" className="w-4 h-4 animate-spin" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                    <path d="M4 8.5h3.2l1.3-2h7l1.3 2H20v10H4z" strokeLinejoin="round" />
                    <circle cx="12" cy="13" r="3.1" />
                  </svg>
                )}
              </button>
            ) : (
              <span
                aria-hidden="true"
                title={face.linked ? undefined : t('history.identity.unlinked')}
                className="w-10 h-10 shrink-0 rounded border border-line/60 bg-surface-alt"
              />
            )}

            {/* flex-1: 残りの幅を全部取る。無いと名前 1 行ぶんの幅に縮み、品名がその幅で切れていた
                （列は 436px あるのに「鉄くず 13.…」で止まっていた本当の理由・2026-10-10 実測） */}
            <div className="min-w-0 flex-1">
              <span className="inline-flex items-center gap-1 flex-wrap">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    viewSlipDetail(slip);
                  }}
                  className="system-action font-medium text-content hover:text-blue-600 transition-colors text-left"
                >
                  {textTerms.length ? highlightText(slip.customerName || '', textTerms) : slip.customerName}
                </button>
                {face.seq.kind === 'first' && (
                  <span className="system-caption inline-block px-1.5 py-0.5 text-[10px] font-bold bg-emerald-600 text-white rounded">
                    {t('history.sequence.first')}
                  </span>
                )}
                {/* 「N回目」は無彩の文字。初回だけが色を持つ（この行には既に
                    取引区分・状態の色が居り、配色宪法の 5 箇所を食い潰すため）。 */}
                {face.seq.kind === 'nth' && (
                  <span className="system-caption system-number text-[10px] text-content-tertiary tabular-nums">
                    {t('history.sequence.customer', { count: face.seq.n.toLocaleString() })}
                  </span>
                )}
                {face.kindBadge && (
                  <span
                    title={t(face.kindSource === 'chosen' ? 'history.identity.kindChosen' : 'history.identity.kindInferred')}
                    className={`system-caption px-1.5 py-0.5 text-[10px] font-bold rounded ${
                      face.kindBadge === 'CORPORATE'
                        ? 'bg-violet-500/20 text-violet-500'
                        : 'bg-teal-500/20 text-teal-600'
                    }`}
                  >
                    {t(`history.identity.kind.${face.kindBadge}` as TranslationKey)}
                  </span>
                )}
              </span>
              {/* 2 段目 = 見分けの材料（特徴）と、その取引の中身（品名）。
                  ⚠️ 特徴は<b>無彩の文字</b>にする。この行には既に取引区分・初回・状態の
                  色が居り、配色宪法の「一屏の非中性色 5 箇所」を食い潰すため。 */}
              {/* 🔴 `w-0 min-w-full` を外さないこと。この行は `truncate`（＝ nowrap）なので、
                  そのままだと<b>列の最小内容幅</b>に品名の全長（本番実測で最大 525px）を要求し、
                  表が器を 85px はみ出す。表は `table-layout: auto` なので誰も列に上限を掛けておらず、
                  はみ出した分は<b>右に貼り付いた「操作」列の下へ潜り</b>、その左隣の「画像」列が
                  <b>丸ごと見えなくなる</b>（大王が最初に苦情を出したのはまさにこの列）。
                  `w-0` で内在幅への寄与を 0 にし、`min-w-full` で実際には親いっぱいに伸ばす。
                  2026-09-20 本番実測: はみ出し 85px→0、画像列は「覆われ」→「見える」、
                  20 行中 9 行が省略表示になるが全行 `title` で全文が読める。
                  ⚠️ jsdom には配置が無いのでこの効果は描画テストでは緑のまま通る。実ブラウザで見ること。 */}
              {face.features.length > 0 && (
                <span className="system-caption block w-0 min-w-full text-[10px] text-content-secondary truncate">
                  <span title={face.features.join('・')}>
                    {face.features.join('・')}
                    {face.featuresOverflow > 0 && ` ${t('history.identity.featuresMore', { count: face.featuresOverflow })}`}
                  </span>
                </span>
              )}
              {/* 品名は<b>省略せず全部</b>出し、列の幅で折り返す（2026-10-10 大王
                  「产品内容都看不到，被省略了可不行，要全显示」）。以前は 3 品目で「他 N 件」に畳み、
                  さらに 1 行 `truncate` で切っていたので「鉄くず 13.…」としか読めなかった。
                  `w-0 min-w-full` は残す —— 折り返しにしても、これが無いと列の最小内容幅が
                  最長の品名ぶん広がり、表が器をはみ出す（上の 09-20 実測と同じ理由）。 */}
              {itemSummary && (
                <span
                  data-testid="history-item-summary"
                  title={itemSummary}
                  className="system-caption block w-0 min-w-full text-[11px] leading-snug text-content-tertiary whitespace-normal break-words"
                >
                  {itemSummary}
                </span>
              )}
            </div>
          </div>
        );
      }
      case 'slipType': {
        const face = slipTypeFace(slip.slipType);
        return (
          <span
            className={`system-caption ${
              face.tone === 'sale'
                ? 'px-1.5 py-0.5 text-[10px] font-bold bg-orange-500/20 text-orange-400 rounded'
                : 'px-1.5 py-0.5 text-[10px] font-bold bg-blue-500/15 text-blue-500 rounded'
            }`}
          >
            {historySlipTypeLabel(slip.slipType, t)}
          </span>
        );
      }
      case 'customerCategory': {
        const face = customerCategoryFace(slip, t);
        if (face.label === '—') {
          return <span className="system-caption text-xs text-content-tertiary" title={face.title}>—</span>;
        }
        // 2つの軸で描き分ける:
        //  ① 断定できたか — 消去法の「個人」を法人と同じ濃さで描くと、確かめていない
        //     判定が確かめた顔をする（実測で 9 割近くがそこ）
        //  ② 当時の記録か、今からの推定か — 控えの無い古い伝票は破線の下線を敷く。
        //     顧客が会社になっていれば、個人と取引した当時の伝票も法人と出るため。
        return (
          <span
            title={face.title}
            className={`system-caption ${[
              face.tone === 'corporate'
                ? 'px-1.5 py-0.5 text-[10px] font-bold bg-violet-500/20 text-violet-500 rounded'
                : face.tone === 'sole'
                  ? 'px-1.5 py-0.5 text-[10px] font-bold bg-teal-500/20 text-teal-600 rounded'
                  : 'text-[11px] text-content-tertiary',
              face.fromSnapshot ? '' : 'underline decoration-dotted underline-offset-2 decoration-content-tertiary',
            ].join(' ')}`}
          >
            {historyCustomerCategoryLabel(slip.customerCategory, t)}
          </span>
        );
      }
      case 'operatorName':
        return <span className="system-caption text-[11px] text-content-secondary">{slip.operatorName}</span>;
      case 'totalAmount':
        return (
          <span className="system-number text-sm text-right tabular-nums font-semibold text-content-heading block">
            ¥{slip.totalAmount?.toLocaleString()}
          </span>
        );
      case 'status':
        return (
          <StatusBadge
            status={slip.status}
            paymentType={slip.paymentType}
            paymentMethod={slip.paymentMethod}
            slipType={slip.slipType}
            saleConfirmedAt={slip.saleConfirmedAt}
            t={t}
          />
        );
      case 'photos': {
        // ⚠️ <tr> に onClick={viewSlipDetail} が居るので、必ず伝播を止める。
        //    止めないとサムネを押しただけで詳細が開く
        const thumb = photoThumbs.get(slip.id);
        return (
          <div role="presentation" className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            {thumb ? (
              <button
                onClick={() => setPhotoDialogSlip(slip)}
                className="system-action relative w-10 h-10 rounded overflow-hidden border border-line hover:ring-2 hover:ring-blue-400 transition"
                title={t('history.photo.count', { count: thumb.count })}
              >
                <img src={slipThumbDataUrl(thumb)} alt="" className="w-full h-full object-cover" loading="lazy" />
                {thumb.count > 1 && (
                  <span className="absolute bottom-0 right-0 px-1 bg-black/70 text-white text-[9px] leading-tight rounded-tl">
                    {thumb.count}
                  </span>
                )}
              </button>
            ) : canEditSlipPhotos(slip.status) ? (
              <button
                onClick={() => setPhotoDialogSlip(slip)}
                className="system-action p-1 rounded-lg text-content-tertiary/50 hover:text-blue-600 hover:bg-surface-hover transition-colors"
                title={t('history.photo.add')}
              >
                <IconCamera className="w-4 h-4" />
              </button>
            ) : null}
          </div>
        );
      }
      case 'actions':
        return (
          <div role="presentation" className="flex items-center justify-center gap-0.5" onClick={(e) => e.stopPropagation()}>
            {/* 常に表示: 詳細。印刷は作廃を除く（後端 assertPrintable が 409 で拒む） */}
            <button
              onClick={() => viewSlipDetail(slip)}
              className="system-action p-1 rounded-lg text-content-tertiary hover:text-blue-600 hover:bg-surface-hover transition-colors"
              title={t('history.action.detail')}
            >
              <IconEye className="w-3.5 h-3.5" />
            </button>
            {/* ⚠️ 写真の入口をこの列に置かない。
                実物を 63 行で描いて測ったら、同じ「写真 N 枚」のボタンが
                画像列とこの列に **48px 間隔で 2 つ**並んでいた（2026-09-03）。
                画像列のほうはサムネイル本体・枚数バッジ・押せる、と情報量で勝っており、
                こちらは同じ弾窓を開くだけの重複。しかもこの列は既にボタン 7 個で
                190px しか無い。入口は画像列に一本化する。 */}
            {canPrintSlip(slip.status) && (
              <button
                onClick={() => handlePdfPrint(slip.id)}
                className="system-action p-1 rounded-lg text-content-tertiary hover:text-blue-600 hover:bg-surface-hover transition-colors"
                title={t('history.action.print')}
              >
                <IconPrinter className="w-3.5 h-3.5" />
              </button>
            )}
            {/* 取引区分の訂正（ADMIN のみ）。Excel は買いと売りを区別できないので、
                同期された伝票の区分は推定でしか入らない。可否の判断は純関数側。 */}
            {canCorrectSlipType(slip, currentRole).allowed && (
              <button
                onClick={() => setSlipTypeTarget(slip)}
                className="system-action p-1 rounded-lg text-content-tertiary hover:text-orange-600 hover:bg-orange-500/10 transition-colors opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                title={t('history.action.correctTypeTo', { type: historySlipTypeLabel(oppositeSlipType(slip.slipType), t) })}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5"
                  />
                </svg>
              </button>
            )}
            {/* 補計上（V48）— 条件はモバイルカードの正本と同一。
                桌面にこの入口が無く「筛得出来却计不上」だった（2026-09-01 実測 F-07） */}
            {isSaleSlipType(slip.slipType) && slip.status !== 'VOID'
              && slip.status !== 'SAVED' && !slip.saleConfirmedAt && (
              <button
                onClick={() => handleConfirmSale(slip)}
                className="system-action p-1 rounded-lg text-content-tertiary hover:text-green-600 hover:bg-green-500/10 transition-colors opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                title={t('history.action.recordSaleHint')}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M11.35 3.836c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m8.9-4.414c.376.03.75.057 1.123.08 1.131.094 1.977 1.057 1.977 2.192V16.5A2.25 2.25 0 0118 18.75h-2.25m-7.5-10.5H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V18.75m-7.5-10.5h6.375c.621 0 1.125.504 1.125 1.125v9.375m-8.25-3l1.5 1.5 3-3.75"
                  />
                </svg>
              </button>
            )}
            {/* ホバー時のみ: 編集 + コピー + 作廃/復元 */}
            {/* 記入済みも開ける —— 開単の「編集に戻す」が出納帳から外して直せる（大王 2026-12-20） */}
            {slip.status !== 'VOID' && (
              <button
                onClick={() => handleEditSlip(slip)}
                className="system-action p-1 rounded-lg text-content-tertiary hover:text-indigo-600 hover:bg-indigo-500/10 transition-colors opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                title={t('history.action.edit')}
              >
                <svg
                  className="w-3.5 h-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487z"
                  />
                </svg>
              </button>
            )}
            <button
              onClick={() => handleCopySlip(slip)}
              className="system-action p-1 rounded-lg text-content-tertiary hover:text-emerald-600 hover:bg-emerald-500/10 transition-colors opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
              title={t('history.action.copy')}
            >
              <IconCopy className="w-3.5 h-3.5" />
            </button>
            {slip.status === 'VOID' ? (
              <>
                <button
                  onClick={() => handleRestore(slip)}
                  className="system-action p-1 rounded-lg text-content-tertiary hover:text-green-600 hover:bg-green-500/10 transition-colors opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                  title={t('history.action.restore')}
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={1.5}
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"
                    />
                  </svg>
                </button>
                {currentRole === 'ADMIN' && canPermanentDelete(slip) && (
                  <button
                    onClick={() => setPermDeleteSlip(slip)}
                    className="system-action p-1 rounded-lg text-content-tertiary hover:text-red-600 hover:bg-red-500/10 transition-colors opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                    title={t('history.action.deletePermanent')}
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.5}
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"
                      />
                    </svg>
                  </button>
                )}
              </>
            ) : (
              <button
                onClick={() => {
                  setVoidConfirmSlip(slip);
                  setVoidReason('');
                }}
                className="system-action p-1 rounded-lg text-content-tertiary hover:text-red-600 hover:bg-red-500/10 transition-colors opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                title={t('history.action.void')}
              >
                <IconTrash className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div className="system-page" data-system-page="TransactionHistory">
      {/*
        ⚠️ この画面だけ**3 段構造**になっている。
        横断幕（印刷失敗の補打キュー）は見出しより前に出すという要件があり、
        一方で見出しは `max-w` の外に置かないと**他画面と左端が揃わない**
        （`max-w-[1600px] mx-auto` の中に入れると 1920px 画面で 40px 右へずれる）。
        両立させるため 横断幕の容器 / PageHeader / 本文の容器 の 3 つに分けている。
        同じ形が要るのは Dashboard だけ。他の画面は 2 段で足りる。
      */}
      <div className="px-4 pt-4 md:px-6 md:pt-6 max-w-[1600px] empty:hidden">
      {/* ===== 補打キュー（印刷失敗、あるときだけ表示） ===== */}
      <FloatingNotice testId="history-print-count-failed">
        {printCountFailed && <LoadCheckFailed message={t('history.printQueue.countFailed')} onRetry={reloadFailedCount} />}
      </FloatingNotice>
      {(failedPrintCount > 0 || queueOpen) && (
        <div className="system-panel mb-3 rounded-xl border border-red-500/30 bg-surface-card shadow-sm">
          <button
            onClick={() => {
              const next = !queueOpen;
              setQueueOpen(next);
              if (next) setQueueRefresh(n => n + 1);
              else if (searchParams.get('queue')) {
                searchParams.delete('queue');
                setSearchParams(searchParams, { replace: true });
              }
            }}
            className="system-action w-full flex items-center gap-3 px-4 py-3 text-left"
          >
            <span className="text-xl">🖨️</span>
            <span className="text-sm font-bold accent-red flex-1">
              {t('history.printQueue.title', { count: failedPrintCount })}
            </span>
            <svg className={`w-4 h-4 text-content-tertiary transition-transform ${queueOpen ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
            </svg>
          </button>
          {queueOpen && (
            <div className="px-4 pb-4">
              <PrintTaskQueuePanel refreshSignal={queueRefresh} onChanged={reloadFailedCount} />
            </div>
          )}
        </div>
      )}

      </div>

      {/*
        ===== 見出し =====
        ⚠️ ここは長らく**三項の 2 枝**だった（今日ダッシュボードが在る枝は
        青いグラデ帯・無い枝は普通の行）。見た目が別物なので大王に
        「取引履歴的最上面的UI设计和其它页面明显不同，我也不知道为什么？」と指摘され、
        **青い帯を撤去して 1 つに統合**した（裁定 2026-08-18）。
        件数は見出し行の右へ寄せるので**行は増えていない**。
        件数と内訳は 2026-11-04 に検索バーの下の統計条へ移した（押すと一覧がその数字になる）。
      */}
      <PageHeader title={t('history.title')} />

      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1600px]">
      {/* ===== 検索バー＋統計条（裁定 189〔仮番〕・高さは固定で表を動かさない） ===== */}
      <HistorySearchBar
        input={searchInput}
        onInput={handleSearchInput}
        onSubmit={handleSearchSubmit}
        onQueryReplaced={replaceQuery}
        onTodayCompleted={handleTodayCompleted}
        todayCompletedActive={todayCompletedActive}
        onClearAll={handleClearAll}
        operators={operators}
        paymentLabel={(method) => historyPaymentMethodLabel(method as PaymentMethod, t)}
      />
      <HistoryStatsBar
        total={slips.length === 0 && (loading || loadFailed) ? null : totalCount}
        summary={summaryResult?.data ?? null}
        loading={summaryLoading}
        failed={summaryFailed}
        conditions={conditionState}
        onRetry={refreshSummary}
        onApply={conditionState.setConditions}
      />

      {/* ===== 一括操作バー ===== */}
      {selectedIds.size > 0 && (
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line px-4 py-2.5 mb-3 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <div className="w-1 h-6 bg-blue-500 rounded-full" />
            <span className="text-sm font-bold text-content">{t('history.batch.selected', { count: selectedIds.size })}</span>
          </div>
          <div className="flex items-center gap-2">
            {/* 取引区分の一括訂正（ADMIN のみ）。対象数は純関数が数える —
                記帳済み・作廃・既に売鉄の分は最初から入らない。 */}
            {batchPlan.enabled && (
              <button
                onClick={() => setBatchAction('slipType')}
                className="system-action px-3 py-1.5 max-md:min-h-touch max-md:text-sm rounded-lg text-xs font-semibold bg-indigo-500 hover:bg-indigo-600 text-white transition-colors"
                title={t('history.batch.correctTypeHint')}
              >
                {t('history.batch.correctType', { count: batchPlan.targets.length, type: historySlipTypeLabel(batchSlipType, t) })}
              </button>
            )}
            <button
              onClick={() => {
                setBatchAction('void');
                setBatchVoidReason('一括作廃');
              }}
              className="system-action px-3 py-1.5 max-md:min-h-touch max-md:text-sm rounded-lg text-xs font-semibold bg-orange-500 hover:bg-orange-600 text-white transition-colors"
            >
              {t('history.batch.void')}
            </button>
            {currentRole === 'ADMIN' && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => setBatchAction('delete')}
                className="text-xs font-semibold bg-red-500 hover:bg-red-600"
              >
                {t('history.batch.delete')}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSelectedIds(new Set())}
              title={t('history.batch.clearHint')}
              className="text-xs bg-transparent text-content-secondary"
            >
              {t('history.batch.clear')}
            </Button>
          </div>
        </div>
      )}

      {/* ===== テーブル ===== */}
      {/* 失敗しても行は消さない。浮き層なので表は 1px も動かない（裁定 111） */}
      {loadFailed && slips.length > 0 && (
        <div
          role="alert"
          className="fixed bottom-[calc(72px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:bottom-6 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-32px)] flex items-center gap-3 px-4 py-2.5 rounded-xl border border-line bg-surface-card shadow-lg text-sm text-content"
        >
          <span>{t('history.loadFailedKept')}</span>
          <button
            onClick={() => loadSlips()}
            className="system-action shrink-0 px-3 py-1 rounded-lg bg-blue-600 text-white font-medium"
          >
            {t('history.retry')}
          </button>
        </div>
      )}

      {loading && slips.length === 0 ? (
        /* 骨架屏（最初だけ。読み直しの間は今の行を薄く残す） */
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
          <div className="bg-surface-alt px-4 py-3 border-b border-line">
            <Skeleton className="h-4 w-48" />
          </div>
          {Array.from({ length: Math.min(size, 10) }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-2.5 border-b border-line">
              <Skeleton className="w-14 h-5 rounded-md" />
              <Skeleton className="w-24 h-5" />
              <Skeleton className="w-14 h-6 rounded-md" />
              <Skeleton className="flex-1 h-5" />
              <Skeleton className="w-16 h-5" />
              <Skeleton className="w-20 h-5" />
              <Skeleton className="w-14 h-5 rounded-full" />
            </div>
          ))}
        </div>
      ) : slips.length === 0 ? (
        /* 空状態 */
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line py-16 text-center">
          <IconInbox className="w-16 h-16 text-content-tertiary mx-auto mb-4" />
          {loadFailed ? (
            <>
              <h3 className="text-lg font-medium text-content-secondary mb-2">{t('history.empty.loadFailed')}</h3>
              <button
                onClick={() => loadSlips()}
                className="system-action accent-blue hover:underline text-sm font-medium transition-colors"
              >
                {t('history.retry')}
              </button>
            </>
          ) : (
            <>
              <h3 className="text-lg font-medium text-content-secondary mb-2 break-words px-4">
                {searchQuery.trim()
                  ? t('history.empty.notFoundIn', {
                      term: searchQuery.trim(),
                      range: timeRange === 'all' ? t('history.range.all') : (queryFrom === queryTo ? queryFrom : `${queryFrom}〜${queryTo}`),
                    })
                  : t(hasFilters ? 'history.empty.noMatch' : 'history.empty.noData')}
              </h3>
              {/* 確認中・結果で高さを変えない（裁定 111）。押すまで広げない（大王 2026-11-04） */}
              {hasFilters && (
                <div data-testid="history-zero-exits" className="min-h-[2.25rem] mb-2 flex flex-wrap items-center justify-center gap-2 px-4 text-sm text-content-secondary">
                  {zeroHint.state === 'checking' && t('history.empty.allPeriodChecking')}
                  {zeroHint.state === 'ready' && (
                    <>
                      {zeroHint.allPeriod !== null && (
                        <button onClick={() => setTimeRange('all')} className="system-action px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium">
                          {t('history.empty.allPeriodCount', { count: zeroHint.allPeriod.toLocaleString() })}
                        </button>
                      )}
                      {zeroHint.withoutFilters !== null && (
                        <button onClick={clearNarrowing} className="system-action px-3 py-1.5 rounded-lg border border-line text-content font-medium">
                          {t('history.empty.withoutFilters', { count: zeroHint.withoutFilters.toLocaleString() })}
                        </button>
                      )}
                      {zeroHint.withTest !== null && (
                        <button onClick={() => conditionState.setConditions({ includeTest: true })} className="system-action px-3 py-1.5 rounded-lg border border-line text-content font-medium">
                          {t('history.empty.withTest', { count: zeroHint.withTest.toLocaleString() })}
                        </button>
                      )}
                      {zeroHint.asItem !== null && (
                        <button onClick={() => searchAsItem(zeroHint.asItem!.term)} className="system-action px-3 py-1.5 rounded-lg border border-line text-content font-medium">
                          {t('history.empty.asItem', { term: zeroHint.asItem.term, count: zeroHint.asItem.count.toLocaleString() })}
                        </button>
                      )}
                      {zeroHint.asAmount !== null && (
                        <button onClick={() => replaceQuery(amountSearchQuery(searchQuery, zeroHint.asAmount!.value))} className="system-action px-3 py-1.5 rounded-lg border border-line text-content font-medium">
                          {t('history.empty.asAmount', { amount: zeroHint.asAmount.value.toLocaleString(), count: zeroHint.asAmount.count.toLocaleString() })}
                        </button>
                      )}
                      {zeroHint.allPeriod === null && zeroHint.withoutFilters === null && zeroHint.withTest === null
                        && zeroHint.asItem === null && zeroHint.asAmount === null && (
                        zeroHint.customerKnown ? t('history.empty.customerKnown') : (searchQuery.trim() ? t('history.empty.allPeriodNone') : null)
                      )}
                    </>
                  )}
                </div>
              )}
              {hasFilters && (
                <button
                  onClick={handleClearAll}
                  className="system-action accent-blue hover:underline text-sm font-medium transition-colors"
                >
                  {t('history.empty.clear')}
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div aria-busy={loading || undefined} className={`system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {/* 1 ページでも出す: 打つたびに件数が変わるので、出し入れすると表が 61px 上下する（裁定 111） */}
          {renderPagination('top')}
          {/* 更新バー — 旧は md:hidden（モバイル専用）で、桌面は改条件か Enter でしか
              再読込できなかった（多窓・VBA 同期常態の運用で一覧が快照のまま。F-13）。
              全サイズで出す。押下寸法はモバイルだけ 48px（max-md: 流儀、md:min-h-0 は禁じ手）。 */}
          <div className="flex items-center justify-between px-4 py-2 border-b border-line">
            <span className="system-caption text-xs text-content-secondary">
              {t('history.list.visible', { count: slips.length })}
              <span className="ml-3 hidden text-content-tertiary md:inline">{t('history.bar.keyHint')}</span>
            </span>
            <div className="flex min-w-0 items-center gap-3">
            {/* 囲んだセルの合計（表の見出し条の右・開単頁と同じ位置）。手機幅は囲めない（マウスが無い）ので出さない */}
            {cellSel.summary && (
              <div className="hidden min-w-0 md:flex">
                <HistoryCellSelectionChip summary={cellSel.summary} />
              </div>
            )}
            {renderColumnMenu()}
            <button
              onClick={() => loadSlipsAndSummary()}
              className="system-action max-md:min-w-touch max-md:min-h-touch px-2 text-xs max-md:text-sm text-blue-600 hover:text-blue-700 font-medium"
            >
              {t('history.list.refresh')}
            </button>
            </div>
          </div>
          {/* Mobile card view */}
          <div className="md:hidden divide-y t-divide">
            {slips.map((slip) => (
              <div
                key={slip.id}
                className={`px-4 py-3 hover:bg-surface-hover ${slip.status === 'VOID' ? 'opacity-40' : ''} ${selectedIds.has(slip.id) ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <div role="presentation" className="shrink-0" onClick={(e) => e.stopPropagation()}>
                    {/* 16px のチェックは指では狙えない。見た目は変えず 48px の
                        label で包んで**当たり判定だけ**広げる（label への click は
                        中の input へ転送されるのがブラウザの標準動作）。
                        負のマージンでカードの高さは増やさない。 */}
                    <label aria-label={t('history.selection.one')} className="system-choice flex items-center justify-center max-md:min-w-touch max-md:min-h-touch md:pt-1 -m-2 md:m-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(slip.id)}
                        onChange={() => toggleSelect(slip.id)}
                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                    </label>
                  </div>
                  <div
                  role="button"
                  tabIndex={0}
                  className="flex-1 min-w-0 cursor-pointer"
                  onClick={() => viewSlipDetail(slip)}
                  // ⚠️ 自分に焦点が在るときだけ。中の釦（証件の小札・「写真を足す」）で押した Enter/Space が
                  //    泡立って来たのを拾うと、preventDefault で釦の click が消えて詳細が開いてしまう
                  onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); viewSlipDetail(slip); } }}
                >
                    {/* 折り返し可（375 幅で長い証件の小札＋区分＋状態が 1 行に収まらないとき、右の徽標を外へ押し出さない） */}
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span className="system-caption text-xs font-mono text-content-secondary">No.{slip.slipNo}</span>
                        {/* 証件の小札（規格 §2.11）。文字は CSV と同じ・小図は出さない・押すと拡大（全画面） */}
                        <HistoryIdChip slip={slip} onOpen={openIdZoom} />
                      </span>
                      <span className="inline-flex items-center gap-1">
                        {/* 表とモバイルカードは別々の DOM。取引区分はどちらにも出す
                            （判定は同じ純関数 — 条件を書き写さない） */}
                        <span
                          className={`system-caption ${
                            slipTypeFace(slip.slipType).tone === 'sale'
                              ? 'px-1.5 py-0.5 text-[10px] font-bold bg-orange-500/20 text-orange-400 rounded'
                              : 'px-1.5 py-0.5 text-[10px] font-bold bg-blue-500/15 text-blue-500 rounded'
                          }`}
                        >
                          {historySlipTypeLabel(slip.slipType, t)}
                        </span>
                        <StatusBadge
                          status={slip.status}
                          paymentType={slip.paymentType}
                          paymentMethod={slip.paymentMethod}
                          slipType={slip.slipType}
                          saleConfirmedAt={slip.saleConfirmedAt}
                          t={t}
                        />
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-semibold text-content min-w-0 mr-2">
                        {/* 顔写真（48px＝押下寸法）。無ければその場で足す釦。
                            ⚠️ 手機こそこの入口の本体 —— 大王の使い分け（2026-08-17）は
                            「PC 60% ＝ 開単・印刷／手機 40% ＝ <b>顧客に特徴写真を足す</b>」。
                            現場で撮ってその場で足せないなら、写真は永久に増えない。 */}
                        {(() => {
                          const face = customerIdentityFace(slip);
                          const photo = photoFor(slip.customerId);
                          const saving = rowPhotoSaving != null && rowPhotoSaving === slip.customerId;
                          if (face.photo === 'has' && photo) {
                            return (
                              <img
                                src={photo}
                                alt={t('history.identity.photoAlt', { name: slip.customerName || '' })}
                                className="w-12 h-12 rounded object-cover border border-line shrink-0 bg-surface-alt"
                                loading="lazy"
                              />
                            );
                          }
                          if (face.canAddPhoto) {
                            return (
                              <button
                                type="button"
                                data-testid="history-add-photo"
                                disabled={saving}
                                aria-label={t('history.identity.addPhoto')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (slip.customerId != null) openRowPhotoPicker(slip.customerId);
                                }}
                                className="system-action w-12 h-12 min-w-touch min-h-touch shrink-0 rounded border border-dashed border-line text-content-tertiary flex items-center justify-center disabled:opacity-50"
                              >
                                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                                  <path d="M4 8.5h3.2l1.3-2h7l1.3 2H20v10H4z" strokeLinejoin="round" />
                                  <circle cx="12" cy="13" r="3.1" />
                                </svg>
                              </button>
                            );
                          }
                          return null;
                        })()}
                        <span className="truncate">
                        {slip.customerName || '—'}
                        {/* 顧客区分（推定）。断定できたものだけ出す — 消去法の「個人」は
                            狭いカードでは省く（確かめていない判定で場所を取らない） */}
                        {customerCategoryFace(slip, t).certain && customerCategoryFace(slip, t).label !== '—' && (
                          <span
                            title={customerCategoryFace(slip, t).title}
                            className={`system-caption ${
                              customerCategoryFace(slip, t).tone === 'corporate'
                                ? 'ml-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-violet-500/20 text-violet-500 rounded'
                                : 'ml-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-teal-500/20 text-teal-600 rounded'
                            }`}
                          >
                            {historyCustomerCategoryLabel(slip.customerCategory, t)}
                          </span>
                        )}
                        {isCustomerFirstVisit(slip) && (
                          <span className="system-caption ml-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-emerald-600 text-white rounded">
                            {t('history.sequence.first')}
                          </span>
                        )}
                        {slip.customerSeq != null && !isCustomerFirstVisit(slip) && slip.customerSeq >= 1 && (
                          <span className="system-caption system-number ml-1.5 text-[10px] text-content-tertiary tabular-nums">
                            {t('history.sequence.customer', { count: slip.customerSeq })}
                          </span>
                        )}
                        </span>
                      </span>
                      <span className="system-number text-sm font-bold text-content-heading tabular-nums whitespace-nowrap">
                        &yen;{slip.totalAmount?.toLocaleString() ?? '0'}
                      </span>
                    </div>
                    <div className="system-caption flex items-center gap-2 mt-1 text-[11px] text-content-tertiary">
                      {slip.plateNo && <span className="font-mono">{slip.plateNo}</span>}
                      {/* 今日の名前・車号で探して、控えが違う行が当たった（大王裁定 2026-09-16 Q6）。
                          言わないと「車号 15 で探したのに 12 が並ぶ」と検索が壊れて見える */}
                      {slip.matchedViaCustomer && (
                        <span className="accent-amber" title={t('history.list.matchedViaCustomerTitle')}>
                          {t('history.list.matchedViaCustomer')}
                        </span>
                      )}
                      <span>
                        {slip.transactionDate
                          ? new Date(slip.transactionDate).toLocaleDateString(locale, {
                              month: 'numeric',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ''}
                      </span>
                      {slip.operatorName && <span>· {slip.operatorName}</span>}
                      {slip.daySeq != null && <span>· {t('history.sequence.dayCompact', { count: slip.daySeq })}</span>}
                    </div>
                    {/* 見分けの材料（特徴・免許証）。写真と同じ理由で手機にこそ要る ——
                        現場で車を見ながら「この人で合っているか」を確かめる画面。
                        ⚠️ 特徴は<b>無彩の文字</b>（この卡片には既に取引区分・状態・初回の色が居る）。 */}
                    {(() => {
                      const face = customerIdentityFace(slip);
                      if (face.features.length === 0) return null;
                      return (
                        <div className="flex items-center gap-1.5 mt-1 min-w-0">
                          {face.features.length > 0 && (
                            <span className="system-caption text-[11px] text-content-secondary truncate">
                              {face.features.join('・')}
                              {face.featuresOverflow > 0 && ` ${t('history.identity.featuresMore', { count: face.featuresOverflow })}`}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                    {/* 品名。手机上こそ「何を買ったか」が見えないと詳細を開くしかない */}
                    {/* 手機も全品目を折り返して出す（一覧と同じ裁定 2026-10-10） */}
                    {buildItemSummary(slip.items, SUMMARY_ALL_ITEMS) && (
                      <div className="system-caption mt-1 text-[11px] text-content-tertiary whitespace-normal break-words">
                        {buildItemSummary(slip.items, SUMMARY_ALL_ITEMS)}
                      </div>
                    )}
                    {/* 手機は 2 段に折り返して 1 つずつ 48×48 にする（大王の裁定 2026-09-03）。
                        ⚠️ 1 段のままでは寸法を満たせない —— この帯の**実測幅は 265px** で、
                        6 個（詳細/写真/印刷/編集/計上する/コピー）× 48px は gap を 0 にしても
                        288px 要る。1 段に収まるのは 4 個（48×4 + 12×3 = 228px）まで。
                        ⚠️ 負マージンで見た目だけ細くする手は**採らない** —— 隣り合う的が 12px 重なり、
                        DOM で後ろの物が当たりを奪う。この帯には 印刷 と 計上する という
                        副作用のある操作が居るので、誤爆が実害になる。
                        ⚠️ `max-md:` を使う。`md:*-0` は PC 側へ min-*:0 を出力して
                        呼び出し側の寸法を後勝ちで潰す（実測事故 2 件）。 */}
                    <div className="flex items-center max-md:flex-wrap max-md:gap-y-0 gap-3 mt-2 pt-2 border-t border-line">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          viewSlipDetail(slip);
                        }}
                        className="system-action text-xs text-content-secondary hover:text-blue-600 max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center"
                      >
                        {t('history.action.detail')}
                      </button>
                      {/* ⚠️ `max-md:min-h-touch` を使う。`md:min-h-0` は PC 側に
                          min-height:0 を出力して呼び出し側の寸法を後勝ちで潰す（実測事故2件）。
                          ⚠️ 以前ここに在った `max-md:-my-3`（1 段に収めるための相殺）は**外した** ——
                          帯が 2 段になったので、負マージンが残ると此のボタンだけ行から
                          はみ出して下の段に重なる。高さは他の 5 つと同じく 48px で揃える */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setPhotoDialogSlip(slip);
                        }}
                        className="system-action text-xs text-content-secondary hover:text-blue-600 max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center"
                      >
                        {t('history.action.photos')}
                        {photoThumbs.get(slip.id) && (
                          <span className="ml-1 px-1 rounded-full bg-blue-600 text-white text-[9px] leading-4">
                            {photoThumbs.get(slip.id)!.count}
                          </span>
                        )}
                      </button>
                      {canPrintSlip(slip.status) && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePdfPrint(slip.id);
                          }}
                          className="system-action text-xs text-content-secondary hover:text-blue-600 max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center"
                        >
                          {t('history.action.print')}
                        </button>
                      )}
                      {slip.status !== 'VOID' && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEditSlip(slip);
                          }}
                          className="system-action text-xs text-content-secondary hover:text-indigo-600 max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center"
                        >
                          {t('history.action.edit')}
                        </button>
                      )}
                      {/* 補計上（V48）。紙を出さずにここから売上へ入れられる。
                          伝票を開き直して実行オプションを操作する経路より手数が少ない */}
                      {isSaleSlipType(slip.slipType) && slip.status !== 'VOID'
                        && slip.status !== 'SAVED' && !slip.saleConfirmedAt && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleConfirmSale(slip);
                          }}
                          className="system-action text-xs font-semibold accent-green hover:underline max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center"
                          title={t('history.action.recordSaleHint')}
                        >
                          {t('history.action.recordSale')}
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopySlip(slip);
                        }}
                        className="system-action text-xs text-content-secondary hover:text-emerald-600 max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center"
                      >
                        {t('history.action.copy')}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            {slips.length === 0 && (
              <div className="py-8 text-center text-content-tertiary text-sm">{t('history.empty.noData')}</div>
            )}
          </div>
          {/* 行から写真を足すための隠し入力。
              ⚠️ capture は付けない —— 大王の裁定 2026-08-16「院子里先拍好、回办公室再选」。
              付けるとカメラが直に開き、既に撮ってある写真を選べなくなる。
              同じ規則を customerPlateCamera.guard.test.ts が別画面で固定している。 */}
          <input
            ref={rowPhotoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleRowPhotoPicked}
          />

          {/* Desktop table view */}
          <div ref={attachTableArea} className="system-data-region hidden overflow-x-auto md:block">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleColumnDragEnd}>
              <SortableContext items={orderedColumnIds} strategy={horizontalListSortingStrategy}>
                {/* ⚠️ `min-w-[1400px]` を外した（2026-09-16）。固定幅で溢れさせると、
                    1440 の画面で右の 216px ＝「画像」列が丸ごと画面の外に出ていた。
                    いまは幅に合わせて出す列そのものを減らす（utils/historyColumns.ts）。
                    `overflow-x-auto` は残す —— 人が手で列を開いたときの逃げ道として。 */}
                <table className="system-table system-history-table w-full">
                  <thead>
                    <tr className="bg-surface-alt border-b border-line">
                      {/* 幅は固定（SELECT_COLUMN_PX）。縮むと右の貼り付け列の `left` とずれ、
                          伝票No・顧客が隣の列に 7px 重なった（2026-10-10 器 1100px で実測） */}
                      <th className="px-2 py-2 sticky left-0 z-[2] bg-surface-alt" style={SELECT_CELL_STYLE}>
                        {/* 16px のチェックは指では狙えない。見た目は変えず、
                            48px の label で包んで**当たり判定だけ**広げる
                            （負のマージンで表の行高は増やさない） */}
                        <label aria-label={t('history.selection.all')} className="system-choice inline-flex items-center justify-center max-md:min-w-touch max-md:min-h-touch -m-2 md:m-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={toggleAll}
                          className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                        </label>
                      </th>
                      {/* 端へ貼り付けた列は並べ替えの対象外なので Sortable では描かない。
                          横スクロールしても「誰の取引か」と「そこから何ができるか」は消えない。 */}
                      {pinnedLeft.map((col) => (
                        <PinnedColumnHeader
                          key={col.id}
                          col={col}
                          side="left"
                          sortKey={sortKey}
                          sortDir={sortDir}
                          onSort={handleSort}
                          t={t}
                        />
                      ))}
                      {orderedColumns.map((col) => (
                        <SortableColumnHeader
                          key={col.id}
                          col={col}
                          sortKey={sortKey}
                          sortDir={sortDir}
                          onSort={handleSort}
                          t={t}
                        />
                      ))}
                      {pinnedRight.map((col) => (
                        <PinnedColumnHeader
                          key={col.id}
                          col={col}
                          side="right"
                          sortKey={sortKey}
                          sortDir={sortDir}
                          onSort={handleSort}
                          t={t}
                        />
                      ))}
                    </tr>
                  </thead>
                  <tbody ref={cellSel.attachBody} className="divide-y t-divide" {...cellSel.handlers}>
                    {slips.map((slip) => (
                      <tr
                        key={slip.id}
                        tabIndex={0}
                        data-history-row
                        className={`hover:bg-surface-hover transition-colors group cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${slip.status === 'VOID' ? 'opacity-40' : ''} ${selectedIds.has(slip.id) ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}
                        onClick={() => viewSlipDetail(slip)}
                        onKeyDown={(e) => handleRowKeyDown(e, slip)}
                      >
                        <td
                          style={SELECT_CELL_STYLE}
                          className={`px-2 py-2 sticky left-0 z-[1] group-hover:bg-surface-hover ${selectedIds.has(slip.id) ? 'bg-blue-50 dark:bg-blue-900/20' : 'bg-surface-card'}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <label aria-label={t('history.selection.one')} className="system-choice inline-flex items-center justify-center max-md:min-w-touch max-md:min-h-touch -m-2 md:m-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(slip.id)}
                            onChange={() => toggleSelect(slip.id)}
                            className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                          </label>
                        </td>
                        {renderedColumns.map((col) => (
                          <td
                            key={col.id}
                            {...(isSelectableHistoryCol(col.id) ? { [HISTORY_CELL_ATTR]: `${slip.id}|${col.id}` } : {})}
                            style={pinnedCellStyle(col)}
                            className={[
                              col.id === 'slipNo' ? 'px-2 py-2' : col.id === 'idDocument' ? 'px-1.5 py-2' : 'px-3 py-2',
                              col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : '',
                              // ⚠️ 貼り付けた列には<b>必ず地色を置く</b>。透けると
                              //    横スクロール中に下の文字が重なって読めなくなる。
                              col.pinned === 'left'
                                ? 'sticky z-[1] group-hover:bg-surface-hover'
                                : col.pinned === 'right'
                                  ? 'sticky right-0 z-[1] group-hover:bg-surface-hover'
                                  : '',
                              // ⚠️ 地色は「選んだ／選んでいない」のどちらか<b>片方だけ</b>を書く。両方書くと CSS の出力順で
                              //    bg-surface-card が勝ち、明色では選んだ行の貼り付け列だけ白のまま（2026-10-10 実測。左端の勾選欄と同じ形に揃える）
                              col.pinned ? (selectedIds.has(slip.id) ? 'bg-blue-50 dark:bg-blue-900/20' : 'bg-surface-card') : '',
                            ].join(' ')}
                          >
                            {renderCell(col, slip)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </SortableContext>
            </DndContext>
          </div>

          {/* ===== 分页栏 ===== */}
          {renderPagination('bottom')}
        </div>
      )}

      {/* ===== 詳細モーダル ===== */}
      {/* Keep mounted outside the detail: closing with null reclaims the router layer. */}
      <HistoryPrintVersionsModal slipId={printVersionsSlipId} onClose={() => setPrintVersionsOwnerId(null)} />
      {/* 「この客の全取引」。閉じても mount したまま（customerId=null で層を返す） */}
      <CustomerAllSlipsModal
        customerId={detailSlip ? allSlipsCustomerId : null}
        customerName={customerDetail?.name || detailSlip?.customerName || ''}
        currentSlipId={detailSlip?.id ?? null}
        onOpenSlip={openFromAllSlips}
        onClose={() => setAllSlipsCustomerId(null)}
      />
      {detailSlip && (
        <div
          role="presentation"
          className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
          onClick={(e) => { if (e.target === e.currentTarget) closeSlipDetail(); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('history.detail.aria', { no: detailSlip.slipNo })}
            className="system-panel bg-surface-card rounded-none md:rounded-2xl shadow-2xl w-full md:w-[min(1320px,94vw)] h-full md:h-[min(872px,92vh)] max-md:overflow-y-auto md:overflow-hidden flex flex-col"
          >
            {/* 上の帯（52px・裁定 260 v2）: 番号・状態・日時・担当・支払。右に証件と閉じる。色は状態バッジに任せ帯は無彩 */}
            <div className="relative px-4 md:px-6 min-h-[52px] py-2 border-b border-line shrink-0 flex items-center gap-x-3 gap-y-1.5 flex-wrap max-md:pr-14">
              <h3 className="system-section-title text-[17px] font-bold text-content-heading tabular-nums flex items-center gap-2 shrink-0">
                {t('history.detail.orderNo', { no: detailSlip.slipNo })}
                <StatusBadge
                  status={detailSlip.status}
                  paymentType={detailSlip.paymentType}
                  paymentMethod={detailSlip.paymentMethod}
                  slipType={detailSlip.slipType}
                  saleConfirmedAt={detailSlip.saleConfirmedAt}
                  t={t}
                />
              </h3>
              <span aria-hidden="true" className="w-1 h-1 rounded-full bg-content-tertiary/60 max-md:hidden" />
              <span className="system-note text-[13px] text-content-secondary tabular-nums shrink-0">{new Date(detailSlip.transactionDate).toLocaleString(locale)}</span>
              <span aria-hidden="true" className="w-1 h-1 rounded-full bg-content-tertiary/60 max-md:hidden" />
              <span className="system-caption text-[13px] shrink-0">
                <span className="text-content-tertiary">{t('history.detail.operator')}</span>{' '}
                <span className="text-content font-semibold">{detailSlip.operatorName}</span>
              </span>
              {detailProvisional && (
                <span className="inline-flex items-center gap-1.5 text-[13px] shrink-0" data-testid="history-detail-excel-provisional">
                  <span className="text-content-secondary tabular-nums">{detailProvisional.text}</span>
                  {detailProvisional.conflict && <Badge variant="orange">{detailProvisional.conflict}</Badge>}
                </span>
              )}
              {detailSlip.slipType !== 'SALE' && detailSlip.paymentMethod && (
                <span className="inline-flex items-center gap-1.5 text-[13px] shrink-0">
                  <span className="text-content-tertiary">{t('history.detail.paymentMethod')}</span>
                  <Badge
                    variant={
                      detailSlip.paymentMethod === 'MONTHLY'
                        ? 'blue'
                        : detailSlip.paymentMethod === 'TRANSFER'
                          ? 'orange'
                          : 'gray'
                    }
                  >
                    {historyPaymentMethodLabel(detailSlip.paymentMethod as PaymentMethod, t)}
                  </Badge>
                </span>
              )}
              <div className="ml-auto flex items-center gap-3 shrink-0">
                {/* この伝票の証件・署名（裁定 260「加入口」）。一覧の行が持つ材料を使い、拡大は一覧と同じ HistoryIdZoom（閲覧の記録も同じ）。
                    材料が無い伝票は何も出さない（「なし」と偽らない） */}
                {idSlip && idEvidenceFace(idSlip, t) && (
                  <div data-testid="history-detail-id-evidence" className="flex items-center gap-2">
                    <span className="system-caption text-xs text-content-tertiary">{t('history.detail.idEvidence')}</span>
                    <span className="inline-flex"><HistoryIdCell slip={idSlip} view={idThumbs.viewFor(idSlip)} onOpen={openIdZoom} /></span>
                  </div>
                )}
              </div>
              <button
                onClick={() => closeSlipDetail()}
                aria-label={t('history.common.close')}
                className="system-action w-10 h-10 rounded-xl inline-flex items-center justify-center text-content-tertiary hover:text-content hover:bg-surface-hover transition-colors shrink-0 max-md:absolute max-md:right-2 max-md:top-1.5"
              >
                <IconXMark className="w-6 h-6" />
              </button>
            </div>

            {/* 主役の段（裁定 260 v2）: この伝票が<b>記録した</b>客名・車牌（当時のまま・顧客マスタへ落とさない）と税込合計。
                ⚠️ ここは `detailSlip.*` だけを読む。以前は空欄を今の顧客の値で埋めて「当時の記録」の顔で出していた。
                顧客未登録の伝票では、ここが当時の記録を映す唯一の場所になる */}
            <div
              data-testid="history-detail-hero"
              className="px-4 md:px-7 py-4 md:py-5 border-b border-line shrink-0 bg-gradient-to-b from-surface-alt to-surface-card grid gap-4 md:gap-9 md:grid-cols-[minmax(0,1fr)_auto_auto] items-center"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div
                  aria-hidden="true"
                  className={`shrink-0 w-14 h-14 rounded-2xl grid place-items-center text-2xl font-bold ${
                    !detailSlip.customerId
                      ? 'bg-surface-alt text-content-tertiary border border-line'
                      : customerDetail?.customerKind === 'CORPORATE'
                        ? 'accent-purple-bg accent-purple'
                        : 'accent-blue-bg accent-blue'
                  }`}
                >
                  {avatarInitial(detailSlip.customerName)}
                </div>
                <div className="min-w-0">
                  <div
                    className={`text-[22px] md:text-[28px] font-bold leading-tight truncate ${detailSlip.customerName ? 'text-content-heading' : 'text-content-tertiary'}`}
                    title={detailSlip.customerName || undefined}
                  >
                    {detailSlip.customerName || '—'}
                  </div>
                  {/* 高さは常に 24px（読み込み中も・裁定 111） */}
                  <div className="mt-1.5 h-6 flex items-center gap-2 min-w-0 text-[13px]">
                    {!detailSlip.customerId ? (
                      <span className="text-content-tertiary truncate">{t('history.detail.noCustomerOnSlip')}</span>
                    ) : slipVsCustomerDiff.length > 0 ? (
                      <>
                        <span data-testid="history-detail-diff-pill" className="shrink-0 rounded-full px-2.5 py-0.5 font-semibold accent-amber-bg accent-amber">
                          {t('history.detail.diffPill', { fields: slipVsCustomerDiff.map((d) => t(d.field === 'plate' ? 'history.column.plate' : 'history.column.customer')).join(' · ') })}
                        </span>
                        {/* 「どう違うか」もこの 24px の行の中だけで言う。顧客情報は後から届くので、
                            下へ帯を差し込むと明細が押し下がる（裁定 111・noLayoutJump 守衛） */}
                        {(() => {
                          const lines = slipVsCustomerDiff.map((d) => t('history.detail.diffLine', {
                            field: t(d.field === 'plate' ? 'history.column.plate' : 'history.column.customer'),
                            slip: d.slip,
                            file: d.file,
                          }));
                          return (
                            <span data-testid="history-detail-diff-detail" className="min-w-0 truncate accent-amber" title={lines.join('\n')}>
                              {lines.join('　')}
                            </span>
                          );
                        })()}
                      </>
                    ) : customerDetail ? (
                      <span className="text-content-tertiary truncate">{t('history.detail.matchesFile')}</span>
                    ) : null}
                  </div>
                </div>
              </div>
              {detailSlip.plateNo ? (
                <PlateCard
                  region={detailSlip.plateRegion || detailSlip.region || ''}
                  plateClass={detailSlip.plateClass}
                  plateKana={detailSlip.plateKana}
                  plateNo={detailSlip.plateNo}
                />
              ) : (
                <span className="inline-flex items-center justify-center w-[184px] h-[92px] rounded-[13px] border-2 border-dashed border-line text-[15px] text-content-tertiary shrink-0">
                  {t('history.detail.plateUnregistered')}
                </span>
              )}
              {/* 金額は無彩・字重と tabular-nums で立てる（配色憲法 第4条「数字無彩」）。作廃は取消線 */}
              <div className="md:text-right tabular-nums">
                <div className="system-caption text-[13px] text-content-secondary tracking-wide">{t('history.detail.taxIncludedTotal')}</div>
                <div
                  data-testid="history-detail-hero-total"
                  className={`system-number font-bold leading-[1.05] text-[34px] md:text-[46px] ${
                    detailSlip.status === 'VOID' ? 'text-content-tertiary line-through decoration-[3px]' : 'text-content-heading'
                  }`}
                >
                  <span className="text-[0.6em] font-semibold mr-0.5">¥</span>{detailSlip.totalAmount?.toLocaleString()}
                </div>
                <div className="system-caption text-[13px] text-content-secondary mt-0.5">
                  {t('history.detail.taxWithBasis', {
                    amount: `¥${detailSlip.taxAmount?.toLocaleString() ?? '—'}`,
                    basis: t(detailTaxBasis(detailSlip) === 'external' ? 'history.tax.external' : 'history.tax.internal'),
                  })}
                  {detailQuantityGroups.length > 0 && (
                    <>
                      {' · '}
                      {detailQuantityGroups.map(({ unit, quantity }) => `${snapshotQuantityNumber(quantity, unit)} ${unit}`).join(' · ')}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* 本体（裁定 260）: PC は 2 段（左＝この伝票・右 440px＝この客）。各段が自分で巻く。
                手機は 1 列で、明細が先・客が後 */}
            <div ref={detailBodyRef} className="min-h-0 max-md:shrink-0 md:flex-1 md:overflow-hidden md:grid md:grid-cols-[minmax(0,1fr)_440px]">
              <div className="p-4 md:px-7 md:py-5 space-y-3.5 min-h-0 md:overflow-y-auto">
                {/* 作廃の事実。cancelledAt / cancelledBy / cancelReason は前から
                    SlipDTO にも types.ts にも在ったのに、画面が一度も描いていなかった */}
                {detailSlip.status === 'VOID' && (
                  <div className="rounded-lg border accent-red-border accent-red-bg p-3 space-y-1">
                    <div className="system-caption text-xs font-bold accent-red">{t('history.detail.voidedNotice')}</div>
                    <div className="system-caption text-[11px] text-content-secondary">
                      {/* 操作者は同じモーダルの時系列と同じ規則（無ければ「—」）。
                          片方だけ空欄にすると、同じ画面で 2 通りの見え方になる */}
                      {auditTime(detailSlip.cancelledAt)} · {auditOperator(detailSlip.cancelledBy)}
                    </div>
                    {detailSlip.cancelReason && (
                      <div className="system-caption text-[11px] text-content-secondary">{t('history.detail.reason')}{t('common.colon')}{detailSlip.cancelReason}</div>
                    )}
                  </div>
                )}
                {detailCashPayoutFact && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <Badge variant="emerald">{t('history.detail.cashRecordFixed')}</Badge>
                        <p className="system-note mt-1 text-[11px] leading-relaxed text-content-secondary">
                          {t('history.detail.cashRecordFixedHint')}
                        </p>
                        {detailCashPayoutFact.returnEventId !== null && (
                          <p className="system-note mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            {t('history.detail.cashReturnRecorded', { id: detailCashPayoutFact.returnEventId })}
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-h-12 shrink-0 px-4 text-xs"
                        onClick={() => setCashReturnPayoutEventId(detailCashPayoutFact.payoutEventId)}
                      >
                        {t('history.detail.reviewCashRecord')}
                      </Button>
                    </div>
                  </div>
                )}
                {detailSlip.remarks && (
                  <div className="system-caption text-[14px] accent-amber-bg rounded-xl px-4 py-2.5 accent-amber">
                    {t('history.detail.remarks')}{t('common.colon')}{detailSlip.remarks}
                  </div>
                )}
                {/* 狭い画面では品名を一行分使い、数量・単価・金額を読み落とさない配置にする。 */}
                {detailSlip.items && detailSlip.items.length > 0 && (
                  <div className="rounded-t-2xl border border-line overflow-hidden bg-surface-card">
                    <ol aria-label={t('history.detail.itemsAria')} className="sm:hidden divide-y t-divide">
                      {detailSlip.items.map((item, idx) => (
                        <li key={idx} className="p-4 min-w-0 space-y-3">
                          <div className="flex items-start gap-2">
                            <span aria-hidden="true" className="shrink-0 pt-0.5 text-sm tabular-nums text-content-tertiary">{idx + 1}.</span>
                            <h3 className="min-w-0 text-base leading-6 font-semibold text-content [overflow-wrap:anywhere]">{item.productName}</h3>
                          </div>
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                            <div className="min-w-0">
                              <dt className="text-[13px] leading-5 text-content-secondary">{t('history.detail.netQuantity')}</dt>
                              <dd className="system-number text-base leading-6 text-content [overflow-wrap:anywhere]">
                                {snapshotQuantityNumber(Number(item.netWeight), snapshotUnit(item))}{' '}
                                <span>{snapshotUnit(item)}</span>
                                <SavedScaleTagChip item={item} />
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-[13px] leading-5 text-content-secondary">{t('history.detail.unitPrice')}</dt>
                              <dd className="system-number text-base leading-6 text-content [overflow-wrap:anywhere]">
                                ¥{item.unitPrice?.toLocaleString()}<span className="text-content-secondary">/{snapshotUnit(item)}</span>
                              </dd>
                            </div>
                            <div className="col-span-2 min-w-0 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-line pt-2">
                              <dt className="text-[13px] leading-5 text-content-secondary">{t('history.detail.amount')}</dt>
                              <dd className="system-number min-w-0 text-lg leading-7 font-semibold text-content [overflow-wrap:anywhere]">
                                ¥{item.amount?.toLocaleString()}
                              </dd>
                            </div>
                          </dl>
                        </li>
                      ))}
                    </ol>
                    <table aria-label={t('history.detail.itemsAria')} className="system-table hidden sm:table w-full text-[16px] tabular-nums">
                      <thead>
                        <tr className="text-content-tertiary border-b border-line">
                          <th className="w-10 py-2.5 pl-4 pr-0" aria-hidden="true" />
                          <th className="py-2.5 px-4 text-[12px] text-left font-semibold tracking-wide">{t('history.detail.product')}</th>
                          <th className="py-2.5 px-4 text-[12px] text-right font-semibold tracking-wide">{t('history.detail.netQuantity')}</th>
                          <th className="py-2.5 px-4 text-[12px] text-right font-semibold tracking-wide">{t('history.detail.unitPrice')}</th>
                          <th className="py-2.5 px-4 text-[12px] text-right font-semibold tracking-wide">{t('history.detail.amount')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y t-divide">
                        {detailSlip.items.map((item, idx) => (
                          <tr key={idx} className="hover:bg-surface-hover transition-colors">
                            <td className="h-[50px] w-10 pl-4 pr-0 text-[13px] text-content-tertiary">{idx + 1}</td>
                            <td className="h-[50px] px-4 text-[16.5px] font-semibold text-content">{item.productName}</td>
                            <td className="system-number h-[50px] px-4 text-right text-content-secondary whitespace-nowrap">
                              {snapshotQuantityNumber(Number(item.netWeight), snapshotUnit(item))}{' '}
                              <span className="text-[13px] text-content-tertiary break-all">{snapshotUnit(item)}</span>
                              <SavedScaleTagChip item={item} />
                            </td>
                            <td className="system-number h-[50px] px-4 text-right text-content-secondary whitespace-nowrap">
                              ¥{item.unitPrice?.toLocaleString()}
                              <span className="text-[13px] text-content-tertiary break-all">/{snapshotUnit(item)}</span>
                            </td>
                            {/* 金額の下の細い棒＝この伝票の中で占める重さ（最大の行を満幅） */}
                            <td className="system-number relative h-[50px] w-[200px] px-4 text-right text-[17px] font-bold text-content whitespace-nowrap">
                              ¥{item.amount?.toLocaleString()}
                              {detailItemShares[idx] > 0 && (
                                <span
                                  aria-hidden="true"
                                  data-testid="history-detail-share"
                                  className="absolute right-4 bottom-2 h-[3px] rounded-full bg-blue-500/35"
                                  style={{ width: `${Math.round(detailItemShares[idx] * 1.1)}px` }}
                                />
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {/* 合計は明細の真下に受取証の形で（左＝重量と品目数／右＝税抜・消費税・税込）。数字は無彩（配色憲法 第4条）。
                    税抜は「税込 − 消費税」—— totalAmount は常に税込（内税でも外税でも） */}
                <div className={`${detailSlip.items && detailSlip.items.length > 0 ? 'rounded-b-2xl border-x border-b' : 'rounded-2xl border'} border-line bg-surface-alt/60 px-4 py-3.5 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-7 gap-y-0.5 items-baseline tabular-nums`}>
                  <div className="row-span-3 self-center min-w-0 text-[14px] text-content-secondary">
                    <span>{t(detailQuantityGroups.some(group => group.unit !== 'kg') ? 'history.detail.totalQuantity' : 'history.detail.totalWeight')}</span>{' '}
                    <span className="system-number inline-flex flex-wrap gap-x-2 text-[20px] font-semibold text-content">
                      {detailQuantityGroups.length ? detailQuantityGroups.map(({ unit, quantity }, index) => (
                        <span key={unit} className="max-w-full break-words">
                          {index > 0 && <span aria-hidden="true">· </span>}
                          {snapshotQuantityNumber(quantity, unit)} <span className="text-[14px] font-normal text-content-secondary break-all">{unit}</span>
                        </span>
                      )) : '—'}
                    </span>
                    {detailSlip.items && detailSlip.items.length > 0 && (
                      <span className="ml-1">· {t('history.detail.itemCount', { count: detailSlip.items.length })}</span>
                    )}
                  </div>
                  <span className="system-caption text-right text-[14px] text-content-secondary">{t('history.detail.taxExcluded')}</span>
                  <span className="system-number text-right text-[15px] text-content min-w-[8.5rem]">
                    ¥{detailSlip.totalAmount != null && detailSlip.taxAmount != null ? (detailSlip.totalAmount - detailSlip.taxAmount).toLocaleString() : '—'}
                  </span>
                  <span className="system-caption text-right text-[14px] text-content-secondary">
                    {t('history.detail.taxRateBasis', { rate: detailTaxRate(detailSlip), basis: t(detailTaxBasis(detailSlip) === 'external' ? 'history.tax.external' : 'history.tax.internal') })}
                  </span>
                  <span className="system-number text-right text-[15px] text-content">¥{detailSlip.taxAmount?.toLocaleString()}</span>
                  <span className="system-caption text-right text-[17px] font-bold text-content-heading pt-1.5 mt-1">{t('history.detail.taxIncludedTotal')}</span>
                  <span className="system-number text-right text-[21px] font-bold text-content-heading pt-1.5 mt-1 border-t-[1.5px] border-content-heading">
                    ¥{detailSlip.totalAmount?.toLocaleString()}
                  </span>
                </div>
                {/* この伝票に起きたこと（時系列・横の節の線）。大王「流水也需要正确体现交易过程」。
                    取れなかったときは黙って消さず 1 行で言い、その場で取り直せる（裁定 260）。読み込み中も同じ高さの枠（裁定 111） */}
                <section aria-label={t('history.detail.timeline')} className="space-y-2">
                  <h4 className="system-caption text-[12px] font-bold tracking-[0.12em] text-content-tertiary">{t('history.detail.timeline')}</h4>
                  <div className="min-h-[66px] flex items-center">
                    {auditStatus === 'failed' ? (
                      <div className="w-full rounded-xl px-4 py-2.5 accent-amber-bg flex items-center justify-between gap-3">
                        <p data-testid="history-detail-timeline-failed" className="system-note text-[14px] accent-amber">{t('history.detail.timelineFailed')}</p>
                        <button
                          type="button"
                          data-testid="history-detail-timeline-retry"
                          onClick={() => reloadAuditLogs(detailSlip.id)}
                          className="system-action shrink-0 rounded-lg border border-current px-3 py-1 text-[13px] font-medium accent-amber hover:bg-amber-500/10 transition-colors"
                        >
                          {t('common.retry')}
                        </button>
                      </div>
                    ) : auditStatus === 'loading' ? (
                      <p role="status" className="system-note text-[13px] text-content-tertiary">{t('history.detail.timelineLoading')}</p>
                    ) : auditLogs.length === 0 ? (
                      <span className="text-[13px] text-content-tertiary">—</span>
                    ) : (
                      <ol className="flex w-full min-w-0 items-start overflow-x-auto pt-1 pb-1">
                        {auditLogs.map((a, i) => {
                          const danger = auditActionFace(a.action).tone === 'danger';
                          const last = i === auditLogs.length - 1;
                          return (
                            <li key={a.id} className="relative flex-1 min-w-[132px] max-w-[200px] pt-5 pr-3">
                              {!last && <span aria-hidden="true" className="absolute top-[5px] left-3 right-0 h-0.5 bg-line" />}
                              <span
                                aria-hidden="true"
                                className={`absolute top-0 left-0 w-3 h-3 rounded-full ${danger ? 'bg-red-500' : 'bg-blue-500'}`}
                              />
                              <div className={`text-[14px] font-semibold whitespace-nowrap ${danger ? 'accent-red' : 'text-content'}`}>
                                {auditActionLabel(a.action, t)}
                              </div>
                              <div className="text-[12.5px] text-content-secondary whitespace-nowrap tabular-nums">
                                {auditTime(a.createdAt)} · {auditOperator(a.operatorName)}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                </section>
                {/* この取引の写真（V73）。
                    ⚠️ 上の「この客の今」区画にある写真とは**別物** —— あちらは顧客マスタに
                    付くので同じ客の伝票はどれも同じ 3 枚を見る。こちらはこの 1 枚の伝票の物証。
                    だから顧客の区画には入れず、伝票自身の情報（備考と明細）の間に置く。 */}
                <SlipPhotoPanel
                  slipId={detailSlip.id}
                  slipStatus={detailSlip.status}
                  operatorRole={currentRole}
                  onCountChange={() => void loadPhotoThumbs()}
                />
              </div>
              <div className="p-4 md:px-5 md:py-5 space-y-3.5 min-h-0 md:overflow-y-auto md:border-l border-line bg-surface-alt/60 max-md:border-t">
                {/* ═══ この客の今（編集可）═══
                    事後の補充はここへ集約する（大王「客人的东西全放上面」）。
                    直す先は**顧客マスタ**なので、上の伝票の記録は動かない。 */}
                {customerDetail ? (
                  <div className="rounded-2xl border border-line bg-surface-card p-4 space-y-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-[15px] font-bold text-content-heading">{t('history.detail.customerFile')}</h4>
                        <p className="system-note text-[12px] text-content-tertiary">{t('history.detail.customerFileHint')}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCustModalId(customerDetail.id)}
                        className="system-action max-md:min-h-touch px-2 py-1 rounded-lg text-[13px] font-medium text-blue-600 dark:text-blue-300 hover:bg-blue-500/10 transition-colors shrink-0"
                      >
                        {t('history.detail.openCustomer')}
                      </button>
                    </div>

                    {/* PC は 2 列（左＝その客の素性／右＝目の前の車を見分ける材料）。
                        1 列に積むと写真の入口がモーダルの見える範囲から 46px はみ出し、
                        「事後に写真を足す」たびにスクロールが要る（実測 830 > 784）。
                        手機は 1 列に落ちるが、写真は特徴の直後のままなので
                        大王の第 6 条「和补写车辆特征放在一块」は縦でも保たれる。 */}
                    <div className="space-y-3">
                      <div className="space-y-2">
                      {/* 顧客名 / 登録番号 */}
                      <div>
                        <label htmlFor="th-cust-name" className="text-[10px] text-content-tertiary block mb-1">
                          {t('history.column.customer')}
                        </label>
                        <input
                          id="th-cust-name"
                          value={custName}
                          onChange={(e) => {
                            setCustName(e.target.value);
                            saveCustProfile({ name: e.target.value });
                          }}
                          className="system-field w-full max-md:min-h-touch text-xs bg-surface-input rounded-lg border border-line px-3 py-2 text-content   "
                        />
                      </div>
                      <div>
                        <label htmlFor="th-cust-invoice" className="text-[10px] text-content-tertiary block mb-1">
                          {t('history.detail.invoiceRegistration')}
                        </label>
                        {/* ⚠️ 打鍵では保存しない（顧客名の欄とはここが違う）。
                            後端が形を検証するので、途中まで打った値は必ず 400 になる。
                            確定は blur と Enter だけ。詳しくは commitInvoiceRegistration の注釈 */}
                        <div className="flex items-center gap-2">
                          <input
                            id="th-cust-invoice"
                            value={custInvoiceReg}
                            onChange={(e) => {
                              setCustInvoiceReg(e.target.value);
                              // 打ち直し始めたら赤字は引っ込める（直している最中に叱らない）
                              if (custInvoiceError) setCustInvoiceError(null);
                            }}
                            onBlur={handleInvoiceRegCommit}
                            onKeyDown={(e) => {
                              if (e.key !== 'Enter') return;
                              // IME 変換確定の Enter を保存と誤解しない
                              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                              e.preventDefault();
                              handleInvoiceRegCommit();
                            }}
                            placeholder={t('history.detail.invoicePlaceholder')}
                            aria-invalid={custInvoiceError !== null}
                            className={`system-field flex-1 min-w-0 max-md:min-h-touch text-xs bg-surface-input rounded-lg border px-3 py-2 text-content placeholder:text-content-tertiary/60    ${
                              custInvoiceError ? 'border-red-400' : 'border-line'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setInvoicePickerOpen(true)}
                            className="system-action max-md:min-h-touch shrink-0 px-3 py-2 rounded-lg border border-line text-[11px] text-content-secondary hover:border-blue-400 hover:text-blue-500 transition-colors"
                          >
                            {t('history.detail.searchNta')}
                          </button>
                        </div>
                        {customerDetail.invoiceRegistration && (
                          <div className="mt-1.5">
                            <InvoiceVerificationBadge
                              status={customerDetail.invoiceRegistrationStatus}
                              verifiedAt={customerDetail.invoiceRegistrationVerifiedAt}
                              source={customerDetail.invoiceRegistrationVerificationSource}
                              customerKind={customerDetail.customerKind}
                            />
                          </div>
                        )}
                        {custInvoiceError && (
                          <p className="system-note mt-1 text-[10px] text-red-500">{custInvoiceError}</p>
                        )}
                      </div>

                    {/* 車牌（直す先は顧客マスタ） */}
                    <div>
                      <span className="system-caption text-[10px] text-content-tertiary block mb-1">{t('history.detail.plate')}</span>
                      <PlateCard
                        region={customerDetail.plateRegion || customerDetail.region || ''}
                        plateClass={customerDetail.plateClass}
                        plateKana={customerDetail.plateKana}
                        plateNo={customerDetail.plateNo || ''}
                        onSave={async (field, value) => {
                          // 空文字も載せる（= 消す）。undefined にすると鍵ごと消えて
                          // 後端に届かず、画面だけ消えて「保存しました」と嘘をつく
                          const payload = platePatch(field, value);
                          try {
                            await customerApi.update(customerDetail.id, payload);
                            setCustomerDetail((prev) => (prev?.id === customerDetail.id ? { ...prev, ...payload } : prev));
                            toast.success(t('history.customer.toast.saved'));
                          } catch (err) {
                            toast.error(getApiErrorMessage(err, t('history.customer.error.save')));
                          }
                        }}
                      />
                    </div>
                      </div>

                      {/* 車の特徴・写真は 1 行に畳む（直近 30 日で使った客は 1,000 人中 1 人・裁定 260）。押すと従来の入力がそのまま開く */}
                    <button
                      type="button"
                      data-testid="history-detail-extras-toggle"
                      onClick={() => setCustExtrasOpenFor(custExtrasOpen ? null : detailSlip.id)}
                      aria-expanded={custExtrasOpen}
                      className="system-action flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-left hover:bg-surface-hover transition-colors"
                    >
                      <IconChevronRight className={`w-3.5 h-3.5 text-content-tertiary shrink-0 transition-transform ${custExtrasOpen ? 'rotate-90' : ''}`} />
                      <span className="text-[13px] font-medium text-content shrink-0">{t('history.detail.extras')}</span>
                      <span className="ml-auto min-w-0 truncate text-[13px] text-content-tertiary">
                        {custFeatures.trim() || custPhotos.length > 0
                          ? [custFeatures.trim(), custPhotos.length > 0 ? t('history.detail.extrasPhotos', { count: custPhotos.length }) : ''].filter(Boolean).join(' · ')
                          : t('history.detail.extrasEmpty')}
                      </span>
                    </button>
                    {custExtrasOpen && (
                    <div className="space-y-2">
                    {/* 車の特徴（点選 ＋ 手打ち） */}
                    <div>
                      <span className="system-caption text-[10px] text-content-tertiary block mb-1">{t('history.detail.vehicleFeatures')}</span>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {FEATURE_COLOR_CHIPS.map((c) => (
                          <button
                            key={c.label}
                            type="button"
                            onClick={() => toggleCustFeatureChip(c.label)}
                            className={`system-action max-md:min-h-touch max-md:min-w-touch px-2.5 py-1 rounded-full border text-[11px] inline-flex items-center justify-center gap-1 transition-colors ${
                              isChipActive(custFeatures, c.label)
                                ? 'border-blue-500 bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200 font-medium'
                                : 'border-line text-content-secondary hover:border-blue-400'
                            }`}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                              style={{ backgroundColor: c.dot }}
                            />
                            {c.label}
                          </button>
                        ))}
                        {FEATURE_TYPE_CHIPS.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => toggleCustFeatureChip(t)}
                            className={`system-action max-md:min-h-touch max-md:min-w-touch px-2.5 py-1 rounded-full border text-[11px] transition-colors ${
                              isChipActive(custFeatures, t)
                                ? 'border-blue-500 bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200 font-medium'
                                : 'border-line text-content-secondary hover:border-blue-400'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                      <textarea
                        id="transaction-history-f3"
                        rows={2}
                        value={custFeatures}
                        onChange={(e) => handleCustFeaturesChange(e.target.value)}
                        placeholder={t('history.detail.vehicleFeaturesPlaceholder')}
                        className="system-field w-full text-xs bg-surface-input rounded-lg border border-line px-3 py-2 text-content placeholder:text-content-tertiary/60    resize-none"
                      />
                    </div>

                    {/* 写真（大王の第 6 条: いちばん補充しやすい所へ＝特徴の隣） */}
                    <div>
                      <span className="system-caption text-[10px] text-content-tertiary block mb-1">
                        {t('history.detail.photosCount', { count: custPhotos.length })}
                      </span>
                      <div className="flex items-center gap-2 flex-wrap">
                        {custPhotos.map((photo, i) => (
                          <div key={i} className="relative group">
                            <img
                              src={photo}
                              alt={t('history.detail.photoAlt', { number: i + 1 })}
                              className="w-16 h-16 object-cover rounded-lg border border-line"
                            />
                            <button
                              onClick={() => handleCustPhotoDelete(i)}
                              aria-label={t('history.detail.photoDeleteAria', { number: i + 1 })}
                              className="system-action--inline system-action absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white rounded-full text-[10px] font-bold flex items-center justify-center opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100 focus:opacity-100 transition-opacity shadow"
                            >
                              x
                            </button>
                          </div>
                        ))}
                        {custPhotos.length < 3 && (
                          <button
                            onClick={() => custPhotoInputRef.current?.click()}
                            disabled={custSaving}
                            className="system-action w-16 h-16 rounded-lg border-2 border-dashed border-line flex flex-col items-center justify-center text-content-tertiary hover:border-blue-400 hover:text-blue-500 transition-colors"
                          >
                            {custSaving ? (
                              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                                <circle
                                  className="opacity-25"
                                  cx="12"
                                  cy="12"
                                  r="10"
                                  stroke="currentColor"
                                  strokeWidth="4"
                                />
                                <path
                                  className="opacity-75"
                                  fill="currentColor"
                                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                                />
                              </svg>
                            ) : (
                              <>
                                <svg
                                  className="w-4 h-4"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  strokeWidth={1.5}
                                  stroke="currentColor"
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"
                                  />
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z"
                                  />
                                </svg>
                                <span className="text-[9px] mt-0.5">{t('history.common.add')}</span>
                              </>
                            )}
                          </button>
                        )}
                        <input
                          ref={custPhotoInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleCustPhotoUpload}
                        />
                      </div>
                    </div>
                      </div>
                    )}
                    </div>
                  </div>
                ) : custMemoLoading ? (
                  <div role="status" className="rounded-lg border border-line p-3 text-sm text-content-secondary">{t('historyIdentity.loading')}</div>
                ) : custLoadFailed ? (
                  <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-3 space-y-2 text-center">
                    <p className="system-note text-xs text-amber-800 dark:text-amber-300">
                      {t('history.detail.customerLoadFailed')}
                      <br />
                      {t('history.detail.customerLoadFailedHint')}
                    </p>
                    <button
                      type="button"
                      onClick={() => loadCustomerMemo(detailSlip.customerId)}
                      /* `md:min-h-0` ではなく `max-md:` を使う — `md:xxx-0` は PC 側に
                         宣言を出して呼び出し側の寸法と勝負してしまう（2026-08-17 に
                         ui/Button でログイン送信を 50→44px に潰した形）。 */
                      className="system-action max-md:min-h-touch py-1.5 px-4 rounded-lg border border-amber-400 dark:border-amber-600 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
                    >
                      {t('common.retry')}
                    </button>
                  </div>
                ) : (
                  <div className="system-caption rounded-lg border border-line p-3 text-xs text-content-tertiary text-center">
                    {t('history.detail.customerUnregistered')}
                  </div>
                )}
                {/* ═══ この客の最近の取引（参照のみ・大王「最近几次就行」＝5件）═══
                    API も型も既存（`customerApi.getTransactions`）。/history が
                    繋いでいなかっただけなので新しい端点は作らない。
                    今開いている伝票そのものは印を付けて区別する。 */}
                {customerDetail && custTxns.length > 0 && (
                  <div className="rounded-2xl border border-line bg-surface-card p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 px-1">
                      <h4 className="text-[14px] font-bold text-content-heading">
                        {t('history.detail.recentTransactions', { count: custTxns.length })}
                      </h4>
                      {/* 件数は書かない —— 最近 5 件（現行の伝票だけ）と全取引（移行前・統合前も含む）は
                          数え方が違い、並べると数が合わないように見える */}
                      <button
                        type="button"
                        data-testid="history-detail-all-slips"
                        onClick={() => setAllSlipsCustomerId(customerDetail.id)}
                        className="system-action max-md:min-h-touch text-[13px] font-medium text-blue-600 dark:text-blue-300 hover:underline whitespace-nowrap"
                      >
                        {t('history.detail.showAllTransactions')}
                      </button>
                    </div>
                    {/* 金額の棒（古い→新しい・いま開いている伝票を濃く）。2 件未満は出さない */}
                    {custSpark.length > 0 && (
                      <div aria-hidden="true" data-testid="history-detail-spark" className="flex h-[34px] items-end gap-1.5 px-2">
                        {custSpark.map((h, i) => (
                          <span
                            key={i}
                            className={`max-w-[22px] flex-1 rounded-t ${custSparkIds[i] === detailSlip.id ? 'bg-blue-500' : 'bg-blue-500/25'}`}
                            style={{ height: `${h}%` }}
                          />
                        ))}
                      </div>
                    )}
                    <ul>
                      {custTxns.map((transaction) => {
                        const isThis = transaction.id === detailSlip.id;
                        return (
                          <li
                            key={transaction.id}
                            data-testid={`history-recent-${transaction.id}`}
                            // 今の伝票以外は押すとその伝票の詳細へ入れ替わる（大王 2026-10-10「每一单都可查详细」）
                            role={isThis ? undefined : 'button'}
                            tabIndex={isThis ? undefined : 0}
                            onClick={isThis ? undefined : () => { void switchSlipDetail(transaction.id); }}
                            onKeyDown={isThis ? undefined : (e) => {
                              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void switchSlipDetail(transaction.id); }
                            }}
                            className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 h-11 px-2 rounded-lg text-[14px] tabular-nums max-md:min-h-touch ${
                              isThis ? 'bg-blue-50 dark:bg-blue-900/20' : 'cursor-pointer hover:bg-surface-hover'
                            }`}
                          >
                            <span className="system-number text-[13px] text-content-secondary">
                              {new Date(transaction.transactionDate).toLocaleDateString(locale)}
                            </span>
                            <span className="min-w-0 truncate">
                              <span className="system-number text-content">No.{transaction.slipNo}</span>
                              {isThis ? (
                                <span className="ml-1.5 text-[12px] text-blue-600 dark:text-blue-300">{t('history.detail.currentOrder')}</span>
                              ) : (
                                <span className="ml-1.5 text-[12px] text-content-tertiary">{transaction.remarks || ''}</span>
                              )}
                            </span>
                            <span className="system-number font-semibold text-content text-right">
                              ¥{transaction.totalAmount?.toLocaleString()}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            {/* フッター（裁定 260）: 3 組。左＝紙（実心は「印刷」1 つだけ・配色憲法 一、1）／中＝この伝票を直す・帳へ／
                右端＝訂正・取消（主操作と指の距離を空ける）。どの釦も消していない */}
            {/* 手機は弹窗ごと巻くので、釦の帯は中身の後ろに付く（固定すると 4 段 237px が中身を 48px まで潰した・実測 375px） */}
            <div className="px-4 md:px-6 py-4 bg-surface-alt/50 border-t border-line flex flex-wrap items-center gap-x-6 gap-y-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                {canPrintSlip(detailSlip.status) && (
                  <>
                    <Button
                      variant="primary"
                      onClick={() => {
                        handlePdfPrint(detailSlip.id);
                        closeSlipDetail();
                      }}
                      className="h-11 px-8 text-sm font-semibold shadow-sm"
                    >
                      {t('history.action.print')}
                    </Button>
                    <button
                      onClick={() => handlePdfDownload(detailSlip)}
                      className="system-action h-11 px-4 border border-line text-content-secondary rounded-lg text-sm font-medium hover:bg-surface-hover transition-colors"
                    >
                      PDF
                    </button>
                  </>
                )}
                <Button variant="secondary" className="h-11 px-4 text-sm" onClick={() => setPrintVersionsOwnerId(detailSlip.id)}>
                  {t('history.printVersions.title')}
                </Button>
                {/* 管理者だけ: この伝票の本人確認書を法定台帳の「探して選ぶ」で開く（大王 2026-11-21） */}
                <HonninEntryLink target={{ slipNo: detailSlip.slipNo }} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* ステータス操作 */}
                {detailSlip.status === 'SAVED' && (
                  <button
                    onClick={() => {
                      setPaymentTypeSlip({
                        id: detailSlip.id,
                        slipNo: detailSlip.slipNo,
                        customerId: detailSlip.customerId ?? null,
                        paymentMethod: detailSlip.paymentMethod ?? 'CASH',
                      });
                      closeSlipDetail();
                    }}
                    className="system-action h-11 px-4 border border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 rounded-lg text-sm font-medium hover:bg-amber-500/20 transition-colors"
                  >
                    {t('history.action.markPrinted')}
                  </button>
                )}
                {detailSlip.status !== 'VOID' && (
                  <button
                    onClick={() => {
                      handleEditSlip(detailSlip);
                      closeSlipDetail();
                    }}
                    className="system-action h-11 px-4 border border-blue-500/40 text-blue-600 dark:text-blue-300 rounded-lg text-sm font-medium hover:bg-blue-500/10 transition-colors"
                  >
                    {t('history.action.edit')}
                  </button>
                )}
                <button
                  // 閉じない —— 成功すれば新しい伝票の画面へ移り、失敗したら見ていた詳細を残す（2026-11-11 実測で失敗時も閉じていた）
                  onClick={() => { void handleCopySlip(detailSlip); }}
                  className="system-action h-11 px-4 border border-line text-content-secondary rounded-lg text-sm font-medium hover:bg-surface-hover transition-colors"
                >
                  {t('history.action.copy')}
                </button>
                {/* 印刷済みの支払方法を紙を出さずに直す旧い口（印刷済み・未記帳だけ）は、裁定 266 の「支払方法を直す」へ畳んだ
                    （記帳済み・日結済み・後日払いも伝票の日のまま直せる・下の history-after-payment） */}
                {/* お客様を付け替える（大王 2026-10-15 草稿 v2・車号の打ち間違いの事後の出口）。出す条件は canReassignSlipCustomer、
                    止める理由は開いた画面で後端の文言をそのまま見せる（ここに条件を書き足さない） */}
                {canReassignSlipCustomer(detailSlip) && (
                  <button
                    type="button"
                    data-testid="history-reassign-customer"
                    onClick={() => setReassignSlipId(detailSlip.id)}
                    className="system-action h-11 px-4 border border-line text-content-secondary rounded-lg text-sm font-medium hover:bg-surface-hover transition-colors"
                    title={t('history.action.reassignCustomerHint')}
                  >
                    {t('history.action.reassignCustomer')}
                  </button>
                )}
                {/* 事後の訂正（裁定 266）。止める理由は開いた窓で見せる（ここに条件を書き足さない） */}
                {canOpenAfterChange(detailSlip) && (
                  <button
                    type="button"
                    data-testid="history-after-payment"
                    onClick={() => setAfterChange({ slipId: detailSlip.id, mode: 'payment' })}
                    className="system-action h-11 px-4 border border-line text-content-secondary rounded-lg text-sm font-medium hover:bg-surface-hover transition-colors"
                  >
                    {t('afterChange.button.payment')}
                  </button>
                )}
                {canOpenAfterChange(detailSlip) && (
                  <button
                    type="button"
                    data-testid="history-after-type"
                    onClick={() => setAfterChange({ slipId: detailSlip.id, mode: 'type' })}
                    className="system-action h-11 px-4 border border-line text-content-secondary rounded-lg text-sm font-medium hover:bg-surface-hover transition-colors"
                  >
                    {t('afterChange.button.type')}
                  </button>
                )}
                {canConfirmToLedger(detailSlip) && (
                  <button
                    onClick={() => {
                      void handleConfirmToLedger(detailSlip);
                      closeSlipDetail();
                    }}
                    className="system-action h-11 px-4 border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 rounded-lg text-sm font-medium hover:bg-emerald-500/20 transition-colors"
                  >
                    {t('history.action.addToLedger')}
                  </button>
                )}
                {/* 補計上（V48）— モバイルカードと同条件。日終の「未計上」拾いを詳細からも */}
                {isSaleSlipType(detailSlip.slipType) && detailSlip.status !== 'VOID'
                  && detailSlip.status !== 'SAVED' && !detailSlip.saleConfirmedAt && (
                  <button
                    onClick={() => handleConfirmSale(detailSlip)}
                    className="system-action h-11 px-4 border border-green-500/30 text-green-600 rounded-lg text-sm font-medium hover:bg-green-500/10 transition-colors"
                    title={t('history.action.recordSaleHint')}
                  >
                    {t('history.action.recordSale')}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {/* 取引区分の訂正。一覧の行内にも同じ入口があるが、そちらは hover でしか
                    現れないため「詳細を開いて直す」という自然な道筋で辿り着けなかった
                    （大王の指摘 2026-09-02）。可否の判断は純関数 canCorrectSlipType が正本で、
                    ここに条件を書き足さないこと — この画面にはレンダリングテストが無い。
                    ボタンには行き先を書く（「区分を変更」では何になるか読めない）。 */}
                {canCorrectSlipType(detailSlip, currentRole).allowed ? (
                  <button
                    onClick={() => setSlipTypeTarget(detailSlip)}
                    className="system-action h-11 px-4 border border-orange-500/40 text-orange-600 rounded-lg text-sm font-medium hover:bg-orange-500/10 transition-colors"
                    title={t('history.action.correctTypeHint')}
                  >
                    {t('history.action.correctTo', { type: historySlipTypeLabel(oppositeSlipType(detailSlip.slipType), t) })}
                  </button>
                ) : currentRole === 'ADMIN' && (
                  // 🔴 押せないときもボタンを消さず、理由をその場に書く（大王 2026-10-13「有的能改有的不能，也不知道因为什么」）
                  <div className="flex flex-row-reverse items-center gap-2">
                    <button
                      type="button"
                      disabled
                      className="system-action h-11 px-4 border border-line text-content-tertiary rounded-lg text-sm font-medium cursor-not-allowed"
                    >
                      {t('history.action.correctTo', { type: historySlipTypeLabel(oppositeSlipType(detailSlip.slipType), t) })}
                    </button>
                    <p className="system-note max-w-[22rem] text-right text-[11px] leading-snug accent-amber">
                      {historyCorrectionBlockedReason(detailSlip, currentRole, oppositeSlipType(detailSlip.slipType),
                        canCorrectSlipType(detailSlip, currentRole).reason ?? '', t)}
                    </p>
                  </div>
                )}
                {/* 記帳取消（誤記入の撤回）。伝票は残して出納帳の行だけ外す — 旧 /cash 詳細
                    モーダルの断路以来、画面から消えていた唯一の出口をここへ復旧（2026-09-01）。
                    「取引そのものの取消」は従来どおり作廃（伝票入力側）で行う。 */}
                {detailSlip.status === 'LEDGER_CONFIRMED' && canRemoveLedgerRow(currentRole) && (
                  <button
                    onClick={() => { setLedgerReason(''); setLedgerCancelSlip(detailSlip); }}
                    className="system-action h-11 px-4 border border-amber-500/40 text-amber-600 rounded-lg text-sm font-medium hover:bg-amber-500/10 transition-colors"
                    title={t('history.action.removeFromLedgerHint')}
                  >
                    {t('history.action.removeFromLedger')}
                  </button>
                )}
                {/* 取消系は ml-auto で右端へ — 主操作の隣に置くと、印刷のつもりで
                    作廃を踏む距離になる（1 日 60〜90 回押す画面） */}
                {detailSlip.status === 'VOID' ? (
                  <button
                    onClick={() => {
                      handleRestore(detailSlip);
                      closeSlipDetail();
                    }}
                    className="system-action h-11 px-4 border border-green-500/30 text-green-500 rounded-lg text-sm font-medium hover:bg-green-500/10 transition-colors"
                  >
                    {t('history.action.restore')}
                  </button>
                ) : (
                  detailSlip.status !== 'LEDGER_CONFIRMED' && (
                    <button
                      onClick={() => {
                        setVoidConfirmSlip(detailSlip);
                        setVoidReason('');
                        closeSlipDetail();
                      }}
                      className="system-action h-11 px-4 border border-red-500/30 text-red-500 rounded-lg text-sm font-medium hover:bg-red-500/10 transition-colors"
                    >
                      {t('history.action.void')}
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {afterChange !== null && (
        <SlipAfterChangeDialog
          slipId={afterChange.slipId}
          mode={afterChange.mode}
          onClose={closeAfterChange}
          onDone={finishAfterChange}
        />
      )}

      {reassignSlipId !== null && (
        <SlipCustomerReassignDialog
          slipId={reassignSlipId}
          onClose={closeReassign}
          onDone={finishReassign}
        />
      )}

      {/* 伝票詳細の後に描画し、同じ z 層でも現金記録を必ず最前面に置く。 */}
      {cashReturnPayoutEventId !== null && (
        <CashReturnDialog
          payoutEventId={cashReturnPayoutEventId}
          onClose={() => setCashReturnPayoutEventId(null)}
          onCompleted={handleCashReturnCompleted}
        />
      )}

      {/* ===== 証件の拡大（一覧の格・手機の札から）=====
          出口: ✕／Escape（この拡大だけ）／「この客の証件をすべて見る」（顧客ページ）／「伝票を開く」（詳細） */}
      {idZoom && (
        <HistoryIdZoom
          key={idZoom.slip.id}
          slip={idZoom.slip}
          record={idZoom.record}
          onClose={() => setIdZoom(null)}
          onOpenSlip={(target) => {
            setIdZoom(null);
            void viewSlipDetail(target);
          }}
          onOpenCustomerDocs={(customerId) => {
            setIdZoom(null);
            setCustModalId(customerId);
          }}
        />
      )}

      {/* ===== 顧客ページ（伝票詳細の上に重ねる）=====
          大王の裁定「弹框就行」＝ページ遷移しない。閉じれば伝票詳細がそのまま残る
          （＝第 3 条「点过去要能返回来」がここでは構造的に満たされる）。
          閉じたときに顧客メモを取り直すのは、顧客ページ側で直した内容を
          伝票詳細の「この客の今」へ反映するため。 */}
      {custModalId !== null && (
        <CustomerDetailModal
          allowIdDocumentImages
          closeRequestRef={custCloseRequest}
          customerId={custModalId}
          // 上の `useLayer('history:customer', …)` と<b>同じトークン</b>。
          // 顧客ページは「自分が最前面か」をこれで判定する（片方だけ直すと壊れる）
          layerToken="history:customer"
          onClose={() => {
            setCustModalId(null);
            void loadCustomerMemo(detailSlip?.customerId);
          }}
        />
      )}

      {/* ===== 国税庁で法人を探す（「この客の今」の登録番号から開く）=====
          ⚠️ 伝票詳細モーダルの**中**ではなくページ直下に置く（顧客ページと同じ階層）。
          picker は ui/Modal で z-[60]、伝票詳細は z-50 なので前に出る。
          中に入れると詳細の overflow に切られて、下半分が見えなくなる。 */}
      {invoicePickerOpen && customerDetail && (
        <InvoiceRegistrationPicker
          initialName={custName || customerDetail.name}
          currentValue={customerDetail.invoiceRegistration || undefined}
          currentAddress={customerDetail.address ?? ''}
          onClose={() => setInvoicePickerOpen(false)}
          onPick={(registrationNumber, meta) => {
            setInvoicePickerOpen(false);
            void commitInvoiceRegistration({
              invoiceRegistration: registrationNumber,
              ...meta.verification,
              // 正式名（国税庁）・旧番号を外した名前・本店所在地 —— 勾を付けたものだけ（BOARD #55/#61）
              ...customerPatchFromPick(meta),
            });
          }}
        />
      )}

      {/* ===== 写真モーダル =====
          一覧・モバイルカードのカメラから**直接**開く軽い弾窓。
          詳細モーダルを開いてから探させると 2 手かかるので、写真だけを触る道を別に持つ
          （大王の要件「直接看图片或上传图片」の「直接」がここ）。
          閉じたら一覧のサムネを取り直して、枚数バッジを実際に合わせる。 */}
      {photoDialogSlip && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            setPhotoDialogSlip(null);
            void loadPhotoThumbs();
          }}
        >
          <div
            role="presentation"
            className="system-panel bg-surface-card rounded-2xl shadow-xl w-full md:w-[420px] max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-line">
              <div>
                <div className="text-sm font-semibold text-content-heading">
                  {t('history.photo.dialogTitle', { no: photoDialogSlip.slipNo })}
                </div>
                <div className="system-caption text-[11px] text-content-tertiary">
                  {photoDialogSlip.customerName}
                </div>
              </div>
              <button
                onClick={() => {
                  setPhotoDialogSlip(null);
                  void loadPhotoThumbs();
                }}
                aria-label={t('history.common.close')}
                className="system-action w-11 h-11 rounded-lg text-content-tertiary hover:bg-surface-hover flex items-center justify-center text-xl"
              >
                &times;
              </button>
            </div>
            <div className="p-4">
              <SlipPhotoPanel
                slipId={photoDialogSlip.id}
                slipStatus={photoDialogSlip.status}
                operatorRole={currentRole}
                compact
              />
            </div>
          </div>
        </div>
      )}

      {/* ===== 作廃確認モーダル ===== */}
      {voidConfirmSlip && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setVoidConfirmSlip(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('history.void.aria')}
            className="system-panel bg-surface-card rounded-2xl shadow-2xl w-full max-w-md border border-line"
          >
            <div className="px-6 py-4 border-b border-line">
              <h3 className="text-base font-bold text-content flex items-center gap-2">
                <svg
                  className="w-5 h-5 text-red-500"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                  />
                </svg>
                {t('history.void.title')}
              </h3>
            </div>
            <div className="p-6 space-y-4">
              <div className="bg-surface-alt rounded-lg p-3 text-sm space-y-1">
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('history.detail.orderNumber')}</span>
                  <span className="text-content font-mono font-medium">{voidConfirmSlip.slipNo}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('history.column.customer')}</span>
                  <span className="text-content font-medium">{voidConfirmSlip.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('history.detail.amount')}</span>
                  <span className="text-content font-medium">¥{voidConfirmSlip.totalAmount?.toLocaleString()}</span>
                </div>
              </div>
              <div>
                <label htmlFor="transaction-history-f2" className="system-label block text-xs font-medium text-content-secondary mb-1.5">{t('history.void.reasonRequired')}</label>
                <textarea id="transaction-history-f2"
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  className="system-field w-full px-3 py-2 border border-line rounded-lg text-sm bg-surface-input text-content     resize-none"
                  rows={2}
                  placeholder={t('history.void.reasonPlaceholder')}
                  autoFocus
                />
              </div>
              {voidConfirmSlip.status === 'LEDGER_CONFIRMED' && (
                <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30">
                  <svg
                    className="w-4 h-4 text-amber-500 shrink-0 mt-0.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={1.5}
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                    />
                  </svg>
                  <span className="system-caption text-xs text-amber-600">{t('history.void.ledgerWarning')}</span>
                </div>
              )}
              <p className="system-note text-xs text-content-tertiary">{t('history.void.restoreHint')}</p>
            </div>
            <div className="px-6 py-4 border-t border-line flex gap-2 justify-end">
              <Button variant="ghost" onClick={() => setVoidConfirmSlip(null)} className="text-sm text-content-secondary">
                {t('history.common.cancel')}
              </Button>
              <Button variant="danger" onClick={handleDelete} disabled={!voidReason.trim()} className="text-sm shadow-sm">
                {t('history.void.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ===== 補計上確認（SaleRecordConfirmDialog・伝票入力と共用） ===== */}
      {saleConfirmSlip && (
        <SaleRecordConfirmDialog
          slipId={saleConfirmSlip.id}
          slipNo={saleConfirmSlip.slipNo ?? null}
          onClose={() => setSaleConfirmSlip(null)}
          onConfirmed={() => void handleSaleConfirmed(saleConfirmSlip)}
        />
      )}

      {/* ===== 記帳取消確認モーダル（出納帳から外す・ADMIN限定） =====
          文言は旧 /cash 詳細モーダルの正本を踏襲。伝票詳細の上に重ねるので z-[60]。 */}
      {ledgerCancelSlip && (
        <div
          role="presentation"
          className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget && !ledgerCancelBusy) setLedgerCancelSlip(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('history.ledgerRemove.aria')}
            className="system-panel bg-surface-card rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-6 py-4 accent-red-bg border-b accent-red-border flex items-center gap-2">
              <svg className="w-5 h-5 accent-red" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"
                />
              </svg>
              <h3 className="text-lg font-bold accent-red">{t('history.ledgerRemove.title')}</h3>
            </div>
            <div className="p-6 space-y-4">
              <div className="rounded-lg border border-line p-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-content-tertiary">{t('history.detail.orderNumber')}</span>
                  <span className="font-bold accent-blue">{ledgerCancelSlip.slipNo}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-content-tertiary">{t('history.column.customer')}</span>
                  <span className="text-content font-medium">{ledgerCancelSlip.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-content-tertiary">{t('history.column.plate')}</span>
                  <span className="text-content-secondary">{ledgerCancelSlip.plateNo}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-content-tertiary">{t('history.detail.amount')}</span>
                  <span className="font-bold text-base text-content">¥{ledgerCancelSlip.totalAmount?.toLocaleString()}</span>
                </div>
              </div>
              <div className="system-caption bg-red-500/10 border border-red-500/20 rounded-lg p-3 text-xs text-red-400">
                {t('history.ledgerRemove.warning')}
              </div>
              <LedgerCancelReasonField value={ledgerReason} onChange={setLedgerReason} disabled={ledgerCancelBusy} autoFocus />
            </div>
            <div className="px-6 py-4 border-t border-line flex gap-2 justify-end">
              <Button
                variant="ghost"
                onClick={() => setLedgerCancelSlip(null)}
                disabled={ledgerCancelBusy}
                className="text-sm text-content-secondary"
              >
                {t('history.common.cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={executeLedgerCancel}
                disabled={ledgerCancelBusy || !ledgerReasonCheck.ok}
                className="text-sm shadow-sm"
              >
                {ledgerCancelBusy ? t('history.common.processing') : t('history.action.removeFromLedger')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ===== 物理削除確認モーダル (ADMIN限定) ===== */}
      {permDeleteSlip && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setPermDeleteSlip(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('history.permanentDelete.aria')}
            className="system-panel bg-surface-card rounded-2xl shadow-2xl w-full max-w-md border border-red-500/30"
          >
            <div className="px-6 py-4 border-b border-red-500/20 bg-red-500/5 rounded-t-2xl">
              <h3 className="text-base font-bold text-red-600 dark:text-red-300 flex items-center gap-2">
                <svg
                  className="w-5 h-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"
                  />
                </svg>
                {t('history.permanentDelete.title')}
              </h3>
            </div>
            <div className="p-6 space-y-4">
              <div className="bg-surface-alt rounded-lg p-3 text-sm space-y-1">
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('history.detail.orderNumber')}</span>
                  <span className="text-content font-mono font-medium">{permDeleteSlip.slipNo}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('history.column.customer')}</span>
                  <span className="text-content font-medium">{permDeleteSlip.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('history.detail.amount')}</span>
                  <span className="text-content font-medium">¥{permDeleteSlip.totalAmount?.toLocaleString()}</span>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 space-y-1">
                <p className="system-note text-xs font-bold text-red-600 dark:text-red-300">{t('history.permanentDelete.irreversible')}</p>
                <p className="system-note text-xs text-red-500">
                  {t('history.permanentDelete.warning')}
                </p>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-line flex gap-2 justify-end">
              <Button variant="ghost" onClick={() => setPermDeleteSlip(null)} className="text-sm text-content-secondary">
                {t('history.common.cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={handlePermanentDelete}
                className="text-sm shadow-sm bg-red-700 hover:bg-red-800"
              >
                {t('history.permanentDelete.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {confirmDialog}
      {ledgerConfirmTarget && ledgerOffSlip.ready && (
        <LedgerConfirmDialog
          offSlipCharges={ledgerOffSlip.charges}
          slipId={ledgerConfirmTarget.slip.id}
          slipNo={ledgerConfirmTarget.slip.slipNo}
          totalAmount={ledgerConfirmTarget.group?.groupTotal ?? ledgerConfirmTarget.slip.totalAmount}
          slipType={ledgerConfirmTarget.slip.slipType}
          slipStatus={ledgerConfirmTarget.slip.status}
          paymentMethod={ledgerConfirmTarget.slip.paymentMethod}
          group={ledgerConfirmTarget.group?.group}
          groupTotal={ledgerConfirmTarget.group?.groupTotal}
          stampBasis={ledgerConfirmTarget.group?.stampBasis}
          onClose={() => setLedgerConfirmTarget(null)}
          onConfirmed={() => loadSlipsAndSummary()}
        />
      )}
      {payLaterSlipNo != null && (
        <PayLaterPayDialog
          slipNo={payLaterSlipNo}
          onClose={() => setPayLaterSlipNo(null)}
          onPaid={() => loadSlipsAndSummary()}
        />
      )}

      {/* ===== 印刷成功確認ダイアログ（承認図 A02・見た目は PrintResultDialog。3 つの操作の中身はここのハンドラのまま） ===== */}
      {printConfirmSlipId && printOffSlip.ready && (
        <PrintResultDialog
          offSlipCharges={printOffSlip.charges}
          ariaLabel={t('history.printConfirm.aria')}
          title={t('history.printConfirm.title')}
          slipType={printConfirmSlip?.slipType}
          slipStatus={printConfirmSlip?.status}
          slipNo={printConfirmSlip?.slipNo}
          customerName={printConfirmSlip?.customerName}
          paymentMethod={printConfirmSlip?.paymentMethod}
          totalAmount={printStampTotal}
          saleCollection={printConfirmSlip && !printConfirmSlip.saleConfirmedAt ? 'WAITING' : null}
          saleBreakdown={
            printConfirmSlip && printStampTotal != null && printStampTotal === printConfirmSlip.totalAmount
              && typeof printConfirmSlip.taxAmount === 'number'
              ? { subtotal: printConfirmSlip.totalAmount - printConfirmSlip.taxAmount, tax: printConfirmSlip.taxAmount }
              : null
          }
          labels={{ retry: t('history.action.reprint'), success: t('history.printConfirm.success'), skip: t('history.printConfirm.closeWithoutPrint') }}
          onRetry={handlePrintConfirmFail}
          onSuccess={handlePrintConfirmSuccess}
          onSkip={handlePrintConfirmSkip}
          panelClassName="system-panel"
          actionClassName="system-action"
        />
      )}

      {/* ===== 支払区分確認ダイアログ =====
           SlipForm 側と同じ規則: 伝票の現在値を既定選択にし、月結・振込は
           顧客登録済みの相手だけ。既定を外すと誤タップで月結が現金へ落ちる。 */}
      {paymentTypeSlip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 print:hidden">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('history.paymentDialog.aria')}
            className="system-panel bg-surface-card rounded-2xl shadow-2xl p-6 w-[440px] text-center"
          >
            <h3 className="text-lg font-bold text-content mb-1">{t('history.paymentDialog.title')}</h3>
            <p className="text-sm text-content-secondary mb-4">
              {t('history.paymentDialog.currentPrefix', { no: paymentTypeSlip.slipNo || paymentTypeSlip.id })}{' '}
              <span className="font-bold text-content">{historyPaymentMethodLabel(paymentTypeSlip.paymentMethod || 'CASH', t)}</span>{' '}
              {t('history.paymentDialog.currentSuffix')}
            </p>
            <div className="flex gap-2">
              {(['CASH', 'MONTHLY', 'TRANSFER'] as PaymentMethod[]).map((m) => {
                const isCurrent = (paymentTypeSlip.paymentMethod || 'CASH') === m;
                const needsCustomer = m !== 'CASH' && !paymentTypeSlip.customerId;
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={needsCustomer}
                    title={needsCustomer ? t('history.paymentDialog.registeredOnly') : undefined}
                    onClick={() => handlePaymentTypeSelect(m)}
                    className={`system-action flex-1 px-3 py-3.5 rounded-xl font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      isCurrent
                        ? m === 'CASH'
                          ? 'bg-green-600 text-white ring-2 ring-green-300'
                          : 'bg-amber-500 text-white ring-2 ring-amber-300'
                        : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'
                    }`}
                  >
                    <div className="text-xl mb-0.5">{m === 'CASH' ? '\u{1F4B0}' : '\u{1F3E6}'}</div>
                    <div className="text-sm">{historyPaymentMethodLabel(m, t)}</div>
                    <div className="system-caption text-[10px] opacity-80 mt-0.5">
                      {historyPaymentDescription(m, t)}
                    </div>
                    <div className="text-[9px] mt-1 opacity-90">{isCurrent ? t('history.paymentDialog.currentSelection') : ' '}</div>
                  </button>
                );
              })}
            </div>
            <p className="system-note mt-3 text-[10px] text-content-tertiary leading-snug">
              {t('history.paymentDialog.deferredHint')}
            </p>
            <button
              onClick={() => handlePaymentTypeSelect()}
              className="system-action mt-3 text-xs text-content-tertiary hover:text-content-secondary transition-colors underline underline-offset-2"
            >
              {t('history.paymentDialog.closeUnchanged')}
            </button>
          </div>
        </div>
      )}

      {/* ===== 一括操作確認モーダル ===== */}
      {batchAction && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setBatchAction(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t(batchAction === 'void' ? 'history.batchDialog.voidAria' : batchAction === 'slipType' ? 'history.batchDialog.typeAria' : 'history.batchDialog.deleteAria')}
            className="system-panel bg-surface-card rounded-2xl shadow-2xl max-w-md w-full border border-line"
          >
            <div
              className={`px-6 py-4 border-b border-line rounded-t-2xl ${batchAction === 'delete' ? 'bg-red-500/5' : ''}`}
            >
              <h3
                className={`text-base font-bold flex items-center gap-2 ${batchAction === 'delete' ? 'text-red-600 dark:text-red-300' : 'text-content'}`}
              >
                {batchAction === 'delete' ? (
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={1.5}
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"
                    />
                  </svg>
                ) : (
                  <svg
                    className="w-5 h-5 text-orange-500"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={1.5}
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                    />
                  </svg>
                )}
                {t(
                  batchAction === 'void'
                    ? 'history.batchDialog.voidTitle'
                    : batchAction === 'slipType'
                      ? 'history.batchDialog.typeTitle'
                      : 'history.batchDialog.deleteTitle',
                  {
                    count: batchAction === 'slipType' ? batchPlan.targets.length : selectedIds.size,
                    type: historySlipTypeLabel(batchSlipType, t),
                  }
                )}
              </h3>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-content-secondary">
                {t(
                  batchAction === 'void'
                    ? 'history.batchDialog.voidPrompt'
                    : batchAction === 'slipType'
                      ? 'history.batchDialog.typePrompt'
                      : 'history.batchDialog.deletePrompt',
                  {
                    selected: selectedIds.size,
                    count: batchPlan.targets.length,
                    type: historySlipTypeLabel(batchSlipType, t),
                  }
                )}
              </p>
              {batchAction === 'slipType' && (
                <>
                  <div className="p-3 rounded-lg accent-amber-bg border accent-amber-border space-y-2">
                    <p className="system-note text-sm font-bold accent-amber">{t('history.batchDialog.recalculateTitle')}</p>
                    <p className="system-note text-sm text-content-secondary">
                      {t('history.batchDialog.recalculateHint')}
                    </p>
                    <p className="system-note text-sm text-content-secondary">
                      {t('history.batchDialog.printedHint')}
                    </p>
                  </div>
                  {batchPlan.blocked.length > 0 && (
                    <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1">
                      <p className="system-note text-xs font-bold text-amber-600">
                        {t('history.batchDialog.blocked', { count: batchPlan.blocked.length })}
                      </p>
                      <ul className="text-xs text-amber-600 space-y-0.5 max-h-32 overflow-y-auto">
                        {batchPlan.blocked.slice(0, 8).map(({ slip, reason }) => (
                          <li key={slip.id}>No.{slip.slipNo}: {historyCorrectionBlockedReason(slip, currentRole, batchSlipType, reason, t)}</li>
                        ))}
                        {batchPlan.blocked.length > 8 && (
                          <li>{t('history.batchDialog.more', { count: batchPlan.blocked.length - 8 })}</li>
                        )}
                      </ul>
                    </div>
                  )}
                </>
              )}
              {batchAction === 'void' && (() => {
                // 単張作廃には出納帳連帯取消の警告があるのに一括には無かった（2026-09-01 実測 F-14）。
                // 選択は当ページ有効なので slips から数えられる。
                const ledgerConfirmedCount = slips.filter(
                  (s) => selectedIds.has(s.id) && s.status === 'LEDGER_CONFIRMED'
                ).length;
                return ledgerConfirmedCount > 0 ? (
                  <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30">
                    <svg
                      className="w-4 h-4 text-amber-500 shrink-0 mt-0.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.5}
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                      />
                    </svg>
                    <span className="system-caption text-xs text-amber-600">
                      {t('history.batchDialog.ledgerWarning', { count: ledgerConfirmedCount })}
                    </span>
                  </div>
                ) : null;
              })()}
              {batchAction === 'void' && (
                <div>
                  <label htmlFor="transaction-history-f1" className="system-label block text-xs font-medium text-content-secondary mb-1.5">{t('history.void.reason')}</label>
                  <input id="transaction-history-f1"
                    value={batchVoidReason}
                    onChange={(e) => setBatchVoidReason(e.target.value)}
                    className="system-field w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content    "
                    placeholder={t('history.void.reasonPlaceholder')}
                  />
                </div>
              )}
              {batchAction === 'delete' && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 space-y-1">
                  <p className="system-note text-xs font-bold text-red-600 dark:text-red-300">{t('history.permanentDelete.irreversible')}</p>
                  <p className="system-note text-sm text-content-secondary">
                    {t('history.batchDialog.deleteRequirement')}
                  </p>
                  <p className="system-note text-sm text-content-secondary">
                    {t('history.batchDialog.deleteWarning')}
                  </p>
                  {batchDeletePrinted.length > 0 && (
                    <p data-testid="batch-delete-printed" className="system-note text-sm font-bold text-red-600 dark:text-red-300">
                      {t('history.batchDialog.deletePrinted', {
                        nos: batchDeletePrinted.slice(0, 5).map((no) => `No.${no}`).join('、'),
                        count: batchDeletePrinted.length,
                      })}
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-line flex gap-2 justify-end">
              <Button variant="ghost" onClick={() => setBatchAction(null)} className="text-sm text-content-secondary">
                {t('history.common.cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={handleBatchAction}
                disabled={(batchAction === 'void' && !batchVoidReason.trim()) || (batchAction === 'delete' && batchDeletePrinted.length > 0)}
                className={`text-sm font-semibold shadow-sm ${
                  batchAction === 'delete'
                    ? 'bg-red-700 hover:bg-red-800'
                    : batchAction === 'slipType'
                      ? 'bg-indigo-500 hover:bg-indigo-600'
                      : 'bg-orange-500 hover:bg-orange-600'
                }`}
              >
                {t(
                  batchAction === 'void'
                    ? 'history.batchDialog.voidConfirm'
                    : batchAction === 'slipType'
                      ? 'history.batchDialog.typeConfirm'
                      : 'history.batchDialog.deleteConfirm',
                  { count: batchPlan.targets.length }
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ===== 取引区分の訂正（1枚） ===== */}
      {slipTypeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('history.correction.aria')}
            className="system-panel bg-surface-card rounded-2xl shadow-2xl w-full max-w-md border border-line"
          >
            <div className="px-6 py-4 border-b border-line">
              <h3 className="text-base font-bold text-content-heading flex items-center gap-2">
                <svg className="w-5 h-5 text-indigo-500" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5"
                  />
                </svg>
                {t('history.correction.title')}
              </h3>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-content-secondary whitespace-pre-line">
                {historyCorrectionDescription(slipTypeTarget, oppositeSlipType(slipTypeTarget.slipType), t, locale)}
              </p>
              {(() => {
                const switchFrom = canCorrectSlipType(slipTypeTarget, currentRole).switchPaymentToCash;
                return switchFrom ? (
                  <div className="p-3 rounded-lg accent-amber-bg border accent-amber-border space-y-1">
                    <p className="system-note text-xs font-bold accent-amber">{t('history.correction.switchToCashTitle')}</p>
                    <p className="system-note text-xs text-content-secondary">
                      {t('history.correction.switchToCashHint', { method: historyPaymentMethodLabel(switchFrom, t) })}
                    </p>
                  </div>
                ) : null;
              })()}
              {/* ⚠️ ここは 2026-09-02 まで「金額と印刷済みの状態は変わりません」と書いていた。
                  裁定A（金額据え置き）を撤回した今それは嘘で、しかも真上に出ている
                  「¥32,680 → ¥35,948」と正面から矛盾する。護欄の文言は口径を変えたら
                  必ず一緒に直す — 古い安心を残すのが一番危ない。
                  色は琥珀（配色憲法 一、2「琥珀＝警告」）。青は「変わらない」の含みが残る。 */}
              <div className="p-3 rounded-lg accent-amber-bg border accent-amber-border space-y-1">
                <p className="system-note text-xs font-bold accent-amber">{t('history.correction.recalculateTitle')}</p>
                <p className="system-note text-xs text-content-secondary">
                  {t('history.correction.recalculateHint')}{' '}
                  {slipTypeTarget.status === 'PRINTED'
                    ? t('history.correction.printedHint')
                    : t('history.correction.excelHint')}
                </p>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-line flex gap-2 justify-end">
              <Button variant="ghost" onClick={() => setSlipTypeTarget(null)} className="text-sm text-content-secondary">
                {t('history.common.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={handleCorrectSlipType}
                className="text-sm font-semibold shadow-sm bg-indigo-500 hover:bg-indigo-600"
              >
                {t('history.correction.confirm', { type: historySlipTypeLabel(oppositeSlipType(slipTypeTarget.slipType), t) })}
              </Button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
