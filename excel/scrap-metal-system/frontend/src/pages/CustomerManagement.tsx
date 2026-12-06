import DormancyPanel from '../components/customer/DormancyPanel';
import DuplicateWorkbench from '../components/customer/DuplicateWorkbench';
import { useAuthStore } from '../stores/useAuthStore';
import { useState, useEffect, useCallback, useRef, useMemo, type MouseEvent as ReactMouseEvent } from 'react';
import { customerPatchFromPick } from '../utils/companyApply';
import { canUseMergeWizard } from '../utils/customerMerge';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { profileFieldsPatch } from '../utils/customerProfileFields';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import type { Customer } from '../types';
import { customerApi, type CustomerSearchPageParams } from '../api/customers';
import { defaultCustomerSortDirection, isCustomerSortKey, type CustomerSortKey as SortKey } from '../utils/customerSort';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import type { TimeRange, PartnerView } from '../stores/useCustomerSearchStore';
import CustomerDetailModal from '../components/CustomerDetailModal';
import CustomerMergeWizard from '../components/customer/CustomerMergeWizard';
import CompanyNameReviewDialog from '../components/customer/CompanyNameReviewDialog';
import PlateCard from '../components/PlateCard';
import { toast } from 'sonner';
import { compressImage, parsePhotos, serializePhotos } from '../utils/imageCompress';
import KanaPicker from '../components/KanaPicker';
import MiniRegionPicker from '../components/MiniRegionPicker';
import ClassNumPad from '../components/ClassNumPad';
import { plateAsSearched, plateRegionUpdate, readPlateRegion } from '../utils/plateFace';
import PlateDetailModal, { type PlateDetailDraft } from '../components/PlateDetailModal';
import { CustomerKindField, PlateEditGrid } from '../components/customer/CustomerProfileFields';
import { customerKindToPayload, resolveCustomerKind } from '../utils/customerKind';
import { kindPatchOf } from '../utils/customerProfileDraft';
import SearchHistoryDropdown from '../components/SearchHistoryDropdown';
import { addHistory } from '../utils/searchHistory';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, horizontalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Button, Skeleton } from '../components/ui';
import LoadGate from '../components/ui/LoadGate';
import { getApiErrorMessage } from '../api/client';
import FuriganaText from '../components/FuriganaText';
import StaleNotice from '../components/ui/StaleNotice';
import PageHeader from '../components/PageHeader';
import SurnameSuggestPopover from '../components/SurnameSuggestPopover';
import { useSurnameSuggest } from '../hooks/useSurnameSuggest';
import { hiraganaToKatakana } from '../utils/romajiKana';
import { useConfirm } from '../hooks/useConfirm';
import { useI18n } from '../i18n/useI18n';
import { useLayer } from '../hooks/useLayer';
import ConfirmDialog from '../components/ConfirmDialog';
import { useBackClosesLayer } from '../hooks/useBackClosesLayer';
import { topLayer } from '../utils/layerStack';
import type { TranslationKey } from '../i18n/types';
import IdDocumentIntakePanel from '../components/customer/IdDocumentIntakePanel';
import { formatIdDocumentDate } from '../utils/idDocument';
import InvoiceRegistrationPicker from '../components/customer/InvoiceRegistrationPicker';
import InvoiceVerificationBadge from '../components/customer/InvoiceVerificationBadge';
import {
  normalizeInvoiceRegistration,
  validateInvoiceRegistration,
  hasValidInvoiceCheckDigit,
  type InvoiceVerificationPatch,
} from '../utils/invoiceRegistration';
import { mergeColumnOrder } from '../utils/columnOrder';
import CustomerDataStatusBar from '../components/customer/CustomerDataStatusBar';
import CustomerBatchActionDialog from '../components/customer/CustomerBatchActionDialog';
import type { CustomerBatchAction, CustomerBatchResult } from '../api/customers';
import { batchOutcomeCounts, hideActionFor } from '../utils/customerBatchAction';
import CustomerDataStatusMarks from '../components/customer/CustomerDataStatusMarks';
import CustomerListIdThumbCell, { CustomerListIdZoom } from '../components/customer/CustomerListIdThumbCell';
import { invalidateCustomerIdThumbs, useCustomerIdThumbs } from '../hooks/useCustomerIdThumbs';
import type { CustomerListIdThumb } from '../types';
import {
  DATA_STATUS_FIELDS, dataStatusParams, hasDataStatusFilter, toggleDataStatus, type DataStatusChoice,
  type DataStatusCounts, type DataStatusField, type DataStatusFilter,
} from '../utils/customerDataStatus';
import {
  customerNameChips, FIXED_COLUMNS, loadHiddenColumns, recentLabel, saveHiddenColumns, splitCustomerQuery,
  toggleHiddenColumn,
} from '../utils/customerListRow';
import { CarHistoryList, FloatingMenu, MenuItem, NameChips, PlateLine, RecentCell } from '../components/customer/CustomerListParts';
import { otherCarCount } from '../utils/plateHistory';
import { DateField } from '../components/ui';
import UnknownValue from '../components/ui/UnknownValue';
import SelectField from '../components/ui/SelectField';

const TIME_RANGE_OPTIONS: { value: TimeRange; labelKey: TranslationKey }[] = [
  { value: 'all', labelKey: 'customerManagement.range.all' },
  { value: 'today', labelKey: 'customerManagement.range.today' },
  { value: 'week', labelKey: 'customerManagement.range.week' },
  { value: 'month', labelKey: 'customerManagement.range.month' },
  { value: 'custom', labelKey: 'customerManagement.range.custom' },
];

const PAGE_SIZE_OPTIONS = [20, 50, 100];

/** 2 行目「資料が欠」の 4 釦（裁定 170）。全部の選択肢は「地区・期間」の中の資料の状態に残す */
const MISSING_QUICK: readonly { field: DataStatusField; choice: DataStatusChoice; countKey: string }[] = DATA_STATUS_FIELDS.map((field) =>
  field === 'name'
    ? { field, choice: 'SURNAME_ONLY' as const, countKey: 'surnameOnly' }
    : { field, choice: 'MISSING' as const, countKey: 'missing' });

/** 「欠」以外の資料の状態（有・全名・不確定）が掛かっているか。掛かっていたら「地区・期間」を開いて見せる */
function hasNonMissingDataStatus(filter: DataStatusFilter): boolean {
  return MISSING_QUICK.some(({ field, choice }) => !!filter[field] && filter[field] !== choice);
}

// ========== SVG Icons ==========

function IconSearch({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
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

interface ColumnDef {
  id: string;
  label: string;
  width: string;
  align: 'left' | 'right' | 'center';
  /**
   * この列を出すビュー（F8-B2）。未指定 = 全ビューで出す。
   * 列の並び順は localStorage で共有し、表示可否だけビューで決める
   * （2 本の配列を持つと順序が食い違う）。
   */
  views?: PartnerView[];
  /** 売り先ビューでの見出し差し替え（例: 累計金額 → 累計売上） */
  salesLabelKey?: TranslationKey;
  /** 画面表示はキーから引き、label は列順テストと既存データの互換用に残す。 */
  labelKey: TranslationKey;
}

const COLUMNS: ColumnDef[] = [
  // 資料の状態 4 項（大王 2026-10-22 方案 1: 行の最左）。判定は後端 CustomerDataStatusSql
  { id: 'dataStatus', label: '資料', labelKey: 'dataStatus.column', width: 'w-40', align: 'left' },
  // 証明書（表）の小図（大王 2026-10-25 ②）。特徴写真はもう一覧に出さない（詳細で見る）
  { id: 'photo', label: '', labelKey: 'customerManagement.column.photo', width: 'w-[68px]', align: 'center' },
  { id: 'plateNo', label: 'ナンバー', labelKey: 'customerManagement.column.plate', width: 'w-[200px]', align: 'left' },
  { id: 'name', label: '顧客名', labelKey: 'customerManagement.column.name', width: 'min-w-[220px]', align: 'left' },
  { id: 'region', label: '地域', labelKey: 'customerManagement.column.region', width: 'w-24', align: 'left' },
  // インボイス登録番号。一覧に出さないと「誰が適格事業者か」を一件ずつ開いて確かめる羽目になる
  { id: 'invoiceRegistration', label: '登録番号', labelKey: 'customerManagement.column.invoice', width: 'w-40', align: 'left' },
  { id: 'createdAt', label: '登録日', labelKey: 'customerManagement.column.createdAt', width: 'w-24', align: 'left' },
  { id: 'lastTransactionAt', label: '最終取引', labelKey: 'customerManagement.column.lastTransaction', width: 'w-28', align: 'left' },
  { id: 'totalTransactions', label: '取引数', labelKey: 'customerManagement.column.transactionCount', width: 'w-20', align: 'right' },
  { id: 'totalAmount', label: '累計金額', labelKey: 'customerManagement.column.totalAmount', width: 'w-28', align: 'right', salesLabelKey: 'customerManagement.column.totalSales' },
  // 取引区分（F8-B2）: 方向が混在する「すべて」ビューでだけ出す
  { id: 'partnerType', label: '区分', labelKey: 'customerManagement.column.partnerType', width: 'w-16', align: 'center', views: [''] },
  // 仕入側の支払条件。月結名簿を一覧のまま確認できるよう、全件/仕入先ビューに出す
  { id: 'purchaseTerms', label: '支払条件', labelKey: 'customerManagement.column.purchaseTerms', width: 'w-44', align: 'left', views: ['', 'PURCHASE'] },
  // 本人確認書類の控え（2026-09-03）。全ビューで出す —— 仕入先でも売り先でも
  // 法定の控えが要る点は変わらない
  { id: 'idDocument', label: '免許証', labelKey: 'idDoc.column', width: 'w-16', align: 'center' },
  // 売掛の回収条件（F8-B2）: 売り先ビュー専用
  { id: 'salesTerms', label: '回収条件', labelKey: 'customerManagement.column.salesTerms', width: 'w-36', align: 'left', views: ['SALE'] },
  { id: 'salesTaxRate', label: '販売税率', labelKey: 'customerManagement.column.salesTaxRate', width: 'w-20', align: 'right', views: ['SALE'] },
  { id: 'features', label: '特徴', labelKey: 'customerManagement.column.features', width: '', align: 'left' },
  // 行の「⋯」1 つ（裁定 170）。中に 詳細・編集・この人で伝票を作る・合併・隠す・削除
  { id: 'actions', label: '操作', labelKey: 'customerManagement.column.actions', width: 'w-14', align: 'center' },
];

/** 締日/入金日 → 「20日締 翌月末入金」のような1行表現。未設定は null */
export function formatSalesTerms(closingDay?: number | null, paymentDay?: number | null): string | null {
  if (closingDay == null || paymentDay == null) return null;
  const closing = closingDay >= 31 ? '月末' : `${closingDay}日`;
  const payment = paymentDay >= 31 ? '月末' : `${paymentDay}日`;
  return `${closing}締 翌月${payment}入金`;
}

const COL_ORDER_KEY = 'cm-column-order';

/** 列の定義順（列順の合流と、テストの材料）。 */
export const COLUMN_IDS: readonly string[] = COLUMNS.map((c) => c.id);

function loadColumnOrder(): string[] {
  try {
    const raw = localStorage.getItem(COL_ORDER_KEY);
    if (raw) {
      // 保存済みの並びは可能な限り尊重し、後から増えた列は**定義どおりの位置**へ挿す。
      // 無条件に先頭へ足していた頃は、列を 1 本足すたびに既存利用者の一番左が変わった。
      return mergeColumnOrder(JSON.parse(raw), COLUMN_IDS);
    }
  } catch {
    /* ignore */
  }
  return [...COLUMN_IDS];
}

function SortableColumnHeader({
  col,
  sortKey,
  sortDir,
  onSort,
  partnerView,
}: {
  col: ColumnDef;
  sortKey: string;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  partnerView: PartnerView;
}) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: col.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  const sortable = isCustomerSortKey(col.id);
  const isActive = sortable && sortKey === col.id;
  const label = partnerView === 'SALE' && col.salesLabelKey ? t(col.salesLabelKey) : t(col.labelKey);

  return (
    <th
      ref={setNodeRef}
      style={style}
      aria-sort={isActive ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={`px-4 py-3 text-${col.align} text-xs font-semibold text-content-secondary uppercase tracking-wider whitespace-nowrap ${col.width} select-none ${
        col.id === 'features' || col.id === 'lastTransactionAt' || col.id === 'createdAt' ? 'hidden md:table-cell' : ''}`}
    >
      <span className="inline-flex items-center gap-1">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={t('customerSort.moveColumn', { column: label })}
          className="system-action system-action--inline w-6 h-8 inline-flex items-center justify-center rounded cursor-grab active:cursor-grabbing text-content-tertiary hover:text-content"
        >
          <svg className="w-2.5 h-2.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <circle cx="4" cy="4" r="1.5" /><circle cx="4" cy="8" r="1.5" /><circle cx="4" cy="12" r="1.5" />
            <circle cx="10" cy="4" r="1.5" /><circle cx="10" cy="8" r="1.5" /><circle cx="10" cy="12" r="1.5" />
          </svg>
        </button>
        {sortable ? (
          <button
            type="button"
            onClick={() => onSort(col.id)}
            aria-label={t('customerSort.byColumn', { column: label })}
            className="system-action system-action--inline min-h-8 inline-flex items-center gap-1 rounded hover:text-blue-600"
          >
            {label}
            <span aria-hidden="true" className={`system-caption text-[10px] ${isActive ? 'text-blue-600' : 'text-content-tertiary'}`}>
              {isActive ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
            </span>
          </button>
        ) : <span>{label}</span>}
      </span>
    </th>
  );
}

// ========== Main Component ==========

export default function CustomerManagement() {
  const { locale, t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [, setRegions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const loginCode = useAuthStore((s) => s.loginCode);
  const addressEntryPending = searchParams.get('addressMissing') === '1';

  // 検索ストア（zustand）
  const plateNo = useCustomerSearchStore((s) => s.plateNo);
  const customerName = useCustomerSearchStore((s) => s.customerName);
  const region = useCustomerSearchStore((s) => s.region);
  const partnerView = useCustomerSearchStore((s) => s.partnerView);
  const hardToTell = useCustomerSearchStore((s) => s.hardToTell);
  const addressMissing = useCustomerSearchStore((s) => s.addressMissing);
  const addressMissingRecent = useCustomerSearchStore((s) => s.addressMissingRecent);
  const monthlyPaymentOnly = useCustomerSearchStore((s) => s.monthlyPaymentOnly);
  const dataStatus = useCustomerSearchStore((s) => s.dataStatus);
  const setDataStatus = useCustomerSearchStore((s) => s.setDataStatus);
  const [statusCounts, setStatusCounts] = useState<DataStatusCounts | undefined>(undefined);
  /** 「登録が必要な身分証の写し」が最初に返ったか（失敗も含む）。返るまで下の一覧を画かない（裁定 120） */
  const [intakeSettled, setIntakeSettled] = useState(false);
  const markIntakeSettled = useCallback(() => setIntakeSettled(true), []);
  // 隠した（休眠）顧客（客户页大改 PR2）。入口の人数・その一覧への切替・一覧内の名前／車号の絞り込み
  const [hiddenCount, setHiddenCount] = useState<number | undefined>(undefined);
  const [showHidden, setShowHidden] = useState(false);
  const [hiddenQueryInput, setHiddenQueryInput] = useState('');
  const [hiddenQuery, setHiddenQuery] = useState('');
  // 一括の隠す／戻す／削除（ADMIN）。選択は id で持ち、描くときは今の頁に見えている人だけ数える（頁替え・再取得で自然に外れる）
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [batchAction, setBatchAction] = useState<{ action: CustomerBatchAction; ids: number[]; singleName?: string } | null>(null);
  const setAddressMissingRecent = useCustomerSearchStore((s) => s.setAddressMissingRecent);
  const setAddressMissing = useCustomerSearchStore((s) => s.setAddressMissing);
  const setMonthlyPaymentOnly = useCustomerSearchStore((s) => s.setMonthlyPaymentOnly);
  const openAddressMissing = useCustomerSearchStore((s) => s.openAddressMissing);
  const setHardToTell = useCustomerSearchStore((s) => s.setHardToTell);
  const setPartnerView = useCustomerSearchStore((s) => s.setPartnerView);
  const timeRange = useCustomerSearchStore((s) => s.timeRange);
  const dateFrom = useCustomerSearchStore((s) => s.dateFrom);
  const dateTo = useCustomerSearchStore((s) => s.dateTo);
  const page = useCustomerSearchStore((s) => s.page);
  const size = useCustomerSearchStore((s) => s.size);
  const setPlateNo = useCustomerSearchStore((s) => s.setPlateNo);
  const setCustomerName = useCustomerSearchStore((s) => s.setCustomerName);
  const setRegion = useCustomerSearchStore((s) => s.setRegion);
  const plateClassFilter = useCustomerSearchStore((s) => s.plateClass);
  const plateKanaFilter = useCustomerSearchStore((s) => s.plateKana);
  const setPlateClassFilter = useCustomerSearchStore((s) => s.setPlateClass);
  const setPlateKanaFilter = useCustomerSearchStore((s) => s.setPlateKana);
  const setTimeRange = useCustomerSearchStore((s) => s.setTimeRange);
  const setDateFrom = useCustomerSearchStore((s) => s.setDateFrom);
  const setDateTo = useCustomerSearchStore((s) => s.setDateTo);
  const setPage = useCustomerSearchStore((s) => s.setPage);
  const setSize = useCustomerSearchStore((s) => s.setSize);
  const resetAll = useCustomerSearchStore((s) => s.resetAll);

  // ソート
  const [sortKey, setSortKey] = useState<SortKey>('lastTransactionAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [refreshTick, setRefreshTick] = useState(0);
  // 証明書の小図は頁ごとに 1 回（後端が 1 行の閲覧監査）。桌面の表が見えているときだけ引く
  const idThumbs = useCustomerIdThumbs(customers, refreshTick);
  // 手机首屏优先留给客户结果。地区、完整车牌和时间条件仍保留，按需展开。
  // 从列表详情返回时若这些条件仍生效，则自动展开，避免隐藏正在起作用的筛选。
  // v10（裁定 170）: PC も同じく「地区・期間 ▾」で畳む。掛かっている条件は「●」で知らせ、戻ってきたら開いて見せる
  const advancedActive = Boolean(
    region || plateClassFilter || plateKanaFilter || timeRange !== 'all' || hasNonMissingDataStatus(dataStatus),
  );
  const [mobileAdvancedOpen, setMobileAdvancedOpen] = useState(() => advancedActive);

  // このページはPinGate通過後にだけマウントされる。前ページの条件を持ち込まず、
  // 入口を一度消費した後は既存storeで検索・ページを保持する。
  useEffect(() => {
    if (!addressEntryPending) return;
    openAddressMissing(searchParams.get('addressMissingRecent') === '1');
    setSortKey('lastTransactionAt');
    setSortDir('desc');
    const next = new URLSearchParams(searchParams);
    next.delete('addressMissing');
    next.delete('addressMissingRecent');
    setSearchParams(next, { replace: true });
  }, [addressEntryPending, openAddressMissing, searchParams, setSearchParams]);

  // 編集モーダル
  const [editCustomer, setEditCustomer] = useState<Customer | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    nameKana: '',
    // 登録形式（V77・'' ＝ 推定に任せる）。顧客詳細の編集と同じ欄・同じ書き方（客户页改版 ⑧）
    customerKind: '',
    // インボイス登録番号。保存時に正規化・検証を通す（後端が不正な形を 400 で弾く）
    invoiceRegistration: '',
    plateNo: '',
    plateClass: '',
    plateKana: '',
    region: '',
    features: '',
    // 支払条件（文字列で保持、保存時に数値/nullへ変換）
    defaultPaymentMethod: '' as '' | 'CASH' | 'MONTHLY' | 'TRANSFER',
    closingDay: '',
    paymentDay: '',
    // 取引区分（V19/M1）: この相手は売り先か。伝票種別の既定になる。
    // 支払条件3項目と違い「クリア = null」ではなく false なので、意図フラグは要らない。
    isSalesPartner: false,
    // 販売条件（V26/F8）— 売掛の回収条件。仕入側の closingDay/paymentDay とは別物
    salesClosingDay: '',
    salesPaymentDay: '',
    salesTaxRate: '',
    // 本人確認書類から写す先（後端は profileFieldsUpdate が付いたときだけ書く）
    address: '',
    birthDate: '',
    idDocumentNo: '',
    // V111（便6）。税理士 CSV が読む 2 欄。受付の申告もここへ埋まる
    postalCode: '',
    phone: '',
  });
  const [saving, setSaving] = useState(false);
  const [birthDateTypo, setBirthDateTypo] = useState('');
  /**
   * 国税庁で法人を探す画面。⚠️ 編集モーダルの**外側**に描く（下の描画箇所の注釈を参照）。
   * picker から受けた番号は `formData` に入れるだけで、保存は既存の「保存」ボタンに任せる
   * — このモーダルはフォームなので、裏で勝手に書き込むと取消が効かなくなる。
   */
  const [invoicePickerOpen, setInvoicePickerOpen] = useState(false);
  /** 法人客の社名点検の一覧（BOARD #55/#61 ④・読むだけ） */
  const [nameReviewOpen, setNameReviewOpen] = useState(false);
  const [invoiceVerification, setInvoiceVerification] = useState<InvoiceVerificationPatch | null>(null);
  const [, setPlateErrors] = useState({ cls: '', kana: '' });
  // 拼音で日本語入力ができない操作員のための姓氏候補(F2, 開単ページと同じ辞書)
  const surnameHits = useSurnameSuggest(formData.name);

  // 車牌インライン編集
  const [inlinePlateId, setInlinePlateId] = useState<number | null>(null);
  const [inlinePlate, setInlinePlate] = useState({ region: '', plateClass: '', plateKana: '', plateNo: '' });
  const inlinePlateAnchorRef = useRef<HTMLElement | null>(null);
  const [modalPhotos, setModalPhotos] = useState<string[]>([]);
  /**
   * 🔴 <b>開いた時点のフォームの控え。</b>「打ちかけを黙って捨てない」ための唯一の判定材料。
   *
   * <p>このフォームは Escape・×・背景クリック・ブラウザの戻るの<b>4 本とも</b>
   * 直に `setShowModal(false)` していた —— 顧客ページ（`CustomerDetailModal`）が
   * `requestLeave` で守っているのと同じ入力が、こちらでは無言で消えていた。
   * 打った内容と控えが違えば確認を出す。</p>
   */
  const editBaseline = useRef('');
  const [editCloseConfirm, setEditCloseConfirm] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const modalFileRef = useRef<HTMLInputElement>(null);

  // 詳細モーダル
  const [detailCustomerId, setDetailCustomerId] = useState<number | null>(null);
  /** 一覧の証明書の小図を押して開いた拡大（押した時点の小図の応答と客名を凍結） */
  const [idZoom, setIdZoom] = useState<{ record: CustomerListIdThumb; name: string } | null>(null);
  // 免許証コピーの登録（編集モーダルから開く。開いた時点の顧客を丸ごと控える）


  // 統合ウィザード（クリックした顧客が既定の統合先）
  const [mergeTarget, setMergeTarget] = useState<Customer | null>(null);
  const canMerge = canUseMergeWizard(useAuthStore(s => s.role));
  // 「要対応」ビュー（重複客户工作台）。管理員だけ。一覧の状態はそのまま保つので、戻っても検索条件は残る
  const isAdmin = useAuthStore(s => s.role) === 'ADMIN';
  // 詳細を開いた顧客の一覧の行（資料の状態と見出しの釦に使う。一覧の外から開いたときは無い＝釦も出さない）
  const detailRow = detailCustomerId == null ? undefined : customers.find((c) => c.id === detailCustomerId);
  const [view, setView] = useState<'list' | 'attention'>('list');
  /** 月結の条件「20日締 翌月末」（札の hover・支払条件の列）。月結でなければ null */
  const monthlyTermsText = (c: Customer): string | null =>
    c.defaultPaymentMethod === 'MONTHLY' && c.closingDay != null && c.paymentDay != null
      ? t('customerManagement.payment.monthlyTerms', {
        closing: c.closingDay >= 31 ? t('customerManagement.value.monthEnd') : t('customerManagement.value.day', { day: c.closingDay }),
        payment: c.paymentDay >= 31 ? t('customerManagement.value.monthEnd') : t('customerManagement.value.day', { day: c.paymentDay }),
      })
      : null;

  /* この画面で重なる層を、奥から手前の順に帳簿（`utils/layerStack`）へ載せる。
     ここが Escape の**唯一の順序表**（取引履歴と同じ流儀）。

     ⚠️ **層を 1 つ足したら、必ずここへ 1 行足すこと。** 載せ忘れた層は
     「Escape が奥まで突き抜けて 2 段閉じる」形で表に出る。
     ⚠️ 顧客詳細・統合ウィザードは**自前で Escape を持つ**ので
     閉じ方は書かない。それでも載せるのは、載せないと下の層（編集モーダル）が
     「最前面は自分だ」と誤認して**同じ Escape で一緒に閉じる**から ——
     編集モーダルは操作者の未保存のフォームを抱えている側なので、これが一番痛い。 */
  useLayer('customers:edit', showModal);
  useLayer('customers:detail', detailCustomerId !== null);
  useLayer('customers:merge', mergeTarget !== null);
  // ui/Modal は自分を帳簿へ載せない。載せる責任は開閉の状態を持つ側＝この画面にある
  useLayer('customers:invoicePicker', invoicePickerOpen);
  // 未保存の確認。積まないと編集モーダル側の Escape が同じ打鍵で一緒に走る
  useLayer('customers:editConfirm', editCloseConfirm);
  useLayer('customers:batchAction', batchAction !== null);
  // 一覧の証明書の拡大（ui/Modal は自前の Escape。載せないと下の層が同じ打鍵で閉じる）
  useLayer('customers:idZoom', idZoom !== null);

  /** 今のフォームの姿。控えと突き合わせるためだけの文字列（形が同じなら中身も同じ） */
  const editSnapshot = useCallback(
    () => JSON.stringify({ form: formData, photos: modalPhotos }),
    [formData, modalPhotos],
  );

  // 開いた直後の実値を控えとして取る。
  // ⚠️ `handleNew` / `handleEdit` の中では取れない —— そこで読める `formData` は
  //    まだ**前に開いていた客の値**（setState は次の描画から効く）。
  useEffect(() => {
    if (!showModal) return;
    if (editBaseline.current !== '') return;
    editBaseline.current = editSnapshot();
  }, [showModal, editSnapshot]);

  /**
   * 編集フォームを閉じてよいか訊く唯一の門。**実際に閉じたときだけ `true`**。
   *
   * <p>Escape・×・背景クリック・ブラウザの戻る、どの入口もここを通す。
   * 入口ごとに条件を書き直すと、次に足された入口だけ守りが抜ける。</p>
   */
  const requestCloseEdit = useCallback((): boolean => {
    if (saving) { toast.error(t('customerQuantity.waitForSave')); return false; }
    if (editBaseline.current === '' || editSnapshot() === editBaseline.current) {
      setShowModal(false);
      return true;
    }
    setEditCloseConfirm(true);
    return false;
  }, [editSnapshot, saving, t]);

  /** 確認で「破棄して移動」を選んだ。控えを捨てて本当に閉じる */
  const discardEdit = useCallback(() => {
    setEditCloseConfirm(false);
    editBaseline.current = '';
    setShowModal(false);
  }, []);

  /** 顧客ページの閉じ口（未保存の確認を通る道）。中身は子が載せる */
  const detailCloseRequest = useRef<(() => boolean) | null>(null);
  /**
   * 戻るで顧客ページを閉じる。
   *
   * <p>子が受話口を載せていれば<b>必ずそれを通す</b> —— 未保存の確認を追い越さないため。</p>
   *
   * <p>⚠️ <b>載っていないときは素直に閉じる。</b> 受話口が空なのは「子がまだ描かれていない／
   * 試験で差し替えられている」状態だけで、守るべき入力はまだ存在しない。ここで `false` を
   * 返すと<b>戻るが永久に効かない層</b>ができる（押しても何も起きず、履歴だけ積み直される）。</p>
   */
  const closeDetailByBack = useCallback(() => {
    const ask = detailCloseRequest.current;
    if (ask) return ask();
    setDetailCustomerId(null);
    return true;
  }, []);

  useLayer('customers:nameReview', nameReviewOpen);

  // 顧客一覧は検索条件とページを store に保つ。詳細・編集を開いた状態で
  // ブラウザの「戻る」を押したときは一覧自体から離れず、手前の層だけを閉じる。
  // これが無いとスマホの戻る操作一回で前画面へ飛び、入力中の検索位置も失う。
  useBackClosesLayer({
    isOpen: showModal,
    // 🔴 直に `setShowModal(false)` しない。打ちかけのフォームが無言で消える
    onClose: () => requestCloseEdit(),
    token: 'customers:edit',
  });
  useBackClosesLayer({
    isOpen: detailCustomerId !== null,
    // 🔴 直に `setDetailCustomerId(null)` しない。理由は `TransactionHistory` の同じ箇所と同じ
    onClose: closeDetailByBack,
    token: 'customers:detail',
  });

  // 列順序（dnd-kit）
  const [columnOrder, setColumnOrder] = useState<string[]>(loadColumnOrder);
  // 「列」で畳んだ列（裁定 170・人ごと）。既定で登録日・本人確認・特徴・登録番号・支払条件を畳む（札へ移した）
  const [hiddenColumns, setHiddenColumns] = useState<string[]>(() => loadHiddenColumns(loginCode, COLUMN_IDS));
  useEffect(() => { setHiddenColumns(loadHiddenColumns(loginCode, COLUMN_IDS)); }, [loginCode]);
  const toggleColumn = useCallback((id: string) => {
    setHiddenColumns((prev) => {
      const next = toggleHiddenColumn(prev, id);
      saveHiddenColumns(loginCode, next);
      return next;
    });
  }, [loginCode]);
  // 列順は localStorage 共有（1本）、表示可否はビュー（F8-B2）と「列」で決める
  const viewColumns = useMemo(
    () =>
      columnOrder
        .map((id) => COLUMNS.find((c) => c.id === id)!)
        .filter((c) => c && (!c.views || c.views.includes(partnerView))),
    [columnOrder, partnerView]
  );
  const orderedColumns = useMemo(
    () => viewColumns.filter((c) => !hiddenColumns.includes(c.id)),
    [viewColumns, hiddenColumns]
  );
  // 浮いた小窓（列・頁頭⋯・行⋯）。開いても下の物を動かさない（裁定 111）
  const [menu, setMenu] = useState<{ kind: 'columns' | 'page' | 'row' | 'cars'; anchor: DOMRect; customer?: Customer } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (kind: 'columns' | 'page' | 'row' | 'cars', e: ReactMouseEvent<HTMLElement>, customer?: Customer) => {
    const anchor = e.currentTarget.getBoundingClientRect();
    setMenu((m) => (m && m.kind === kind && m.customer?.id === customer?.id ? null : { kind, anchor, customer }));
  };
  const csvInputRef = useRef<HTMLInputElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const handleColumnDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setColumnOrder((prev) => {
      const oldIdx = prev.indexOf(active.id as string);
      const newIdx = prev.indexOf(over.id as string);
      const next = arrayMove(prev, oldIdx, newIdx);
      localStorage.setItem(COL_ORDER_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  // 防抖タイマー
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 検索履歴（検索欄 1 つ・裁定 170。車号も名前も同じ履歴へ）
  const [showNameHistory, setShowNameHistory] = useState(false);
  const [nameHistoryRefresh, setNameHistoryRefresh] = useState(0);
  const NAME_HISTORY_KEY = 'search_history_customer_name';
  // 打った字のまま（空白を削らない）。store へは splitCustomerQuery で車号／名前に分けて渡す
  const [queryInput, setQueryInput] = useState(() => plateNo || customerName);
  const searchInputRef = useRef<HTMLInputElement>(null);
  /** Enter を押したが検索がまだ返っていない。返って 1 人なら詳細を開く */
  const pendingEnterRef = useRef(false);

  const hasFilters = !!(
    plateNo ||
    customerName ||
    region ||
    plateClassFilter ||
    plateKanaFilter ||
    timeRange !== 'all' || partnerView || hardToTell || addressMissing
    || monthlyPaymentOnly || hasDataStatusFilter(dataStatus)
  );

  // データ読み込み（分页版）— customerName は getState() で読み取り、依存から除外して防抖を守る
  const loadCustomers = useCallback(async () => {
    // refreshTick は保存・削除後に同じ検索条件を再取得するための明示的な改訂番号。
    // 値自体は API 引数に使わないが、依存から外すと setRefreshTick が無効になる。
    void refreshTick;
    // URLの入口を適用する前に、古い条件の一覧を表示しない。
    if (addressEntryPending) return;
    // 前のリクエストをキャンセル
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(false);
    try {
      if (showHidden) {
        const res = await customerApi.listHidden(page, size, hiddenQuery);
        if (controller.signal.aborted) return;
        setCustomers(res.data.list);
        setTotalCount(res.data.total);
        setTotalPages(res.data.totalPages);
        if (!hiddenQuery) setHiddenCount(res.data.total);   // 絞り込み中の件数は入口の人数にしない
        return;
      }
      const currentName = useCustomerSearchStore.getState().customerName;
      const currentPlate = useCustomerSearchStore.getState().plateNo;
      const hasAnyFilter = !!(
        currentPlate ||
        currentName ||
        region ||
        plateClassFilter ||
        plateKanaFilter ||
        timeRange !== 'all' ||
        partnerView ||
        hardToTell ||
        addressMissing || monthlyPaymentOnly || hasDataStatusFilter(dataStatus)
      );
      if (hasAnyFilter) {
        // 資料の状態 4 項の人数は検索経路では頼んだときだけ返る。既定一覧（下）は常に返る
        const params: CustomerSearchPageParams = {
          page, size, sortBy: sortKey, sortDir, ...dataStatusParams(dataStatus), statusCounts: true,
        };
        if (currentPlate) params.plateNo = currentPlate;
        if (currentName) params.name = currentName;
        if (region) params.region = region;
        if (plateClassFilter) params.plateClass = plateClassFilter;
        if (plateKanaFilter) params.plateKana = plateKanaFilter;
        if (dateFrom) params.dateFrom = dateFrom;
        if (dateTo) params.dateTo = dateTo;
        // 取引区分ビュー（F8-B2）。'' は全件なので送らない
        if (partnerView) params.isSalesPartner = partnerView === 'SALE';
        // 「見分けがつかない客」— 空いた時間にまとめて埋めるための母集団（本番実測 5,757 人）
        if (hardToTell) params.hardToTell = true;
        // 未コピーだけ。'true'（コピー済みだけ）は今のところ画面に入口が無い
        if (addressMissing) {
          params.addressMissing = true;
          if (addressMissingRecent) params.addressMissingRecent = true;
        }
        if (monthlyPaymentOnly) params.defaultPaymentMethod = 'MONTHLY';
        const res = await customerApi.advancedSearchPaged(params);
        if (controller.signal.aborted) return;
        // 最後の対象者を処理したページは、残る最後のページへ戻して再取得する。
        if ((addressMissing || monthlyPaymentOnly || hasDataStatusFilter(dataStatus)) && page > Math.max(1, res.data.totalPages)) {
          setPage(Math.max(1, res.data.totalPages));
          return;
        }
        setCustomers(res.data.list);
        setTotalCount(res.data.total);
        setTotalPages(res.data.totalPages);
        setStatusCounts(res.data.statusCounts);
        setHiddenCount(res.data.hiddenCount);
        // 検索履歴に追加（検索欄 1 つ・車号も名前も同じ履歴）
        const term = (currentPlate || currentName).trim();
        if (term) {
          addHistory('search_history_customer_name', term);
          setNameHistoryRefresh((n) => n + 1);
        }
      } else {
        const res = await customerApi.getAllPaged(page, size, sortKey, sortDir);
        if (controller.signal.aborted) return;
        setCustomers(res.data.list);
        setTotalCount(res.data.total);
        setTotalPages(res.data.totalPages);
        setStatusCounts(res.data.statusCounts);
        setHiddenCount(res.data.hiddenCount);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      // 読み直しの失敗で今の行を消さない（0 件に見せない）。最初から読めないときは表の場所で言う
      void err;
      setLoadError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [
    region,
    plateClassFilter,
    plateKanaFilter,
    timeRange,
    dateFrom,
    dateTo,
    page,
    size,
    refreshTick,
    sortKey,
    sortDir,
    partnerView,
    hardToTell,
    addressMissing,
    addressMissingRecent,
    monthlyPaymentOnly,
    dataStatus,
    addressEntryPending,
    setPage,
    showHidden,
    hiddenQuery,
  ]);

  /**
   * 絞り込みの再取得はここ 1 本だけ。**画面側で手を出さないこと。**
   *
   * <p>`loadCustomers` は region / plateClass / plateKana / 期間 / ページ … を依存に持つので、
   * その setter を呼べば関数の同一性が変わり、この useEffect が新しい値で再取得する。
   * ところが以前は各絞り込みの `onSelect` が `setTimeout(loadCustomers, 50)` も併発しており、
   * **その setTimeout が掴んでいるのは「押した瞬間＝まだ絞り込む前」の loadCustomers** だった。
   * 結果、正しい要求のあとに<strong>絞り込み条件を持たない要求</strong>が届いて上書きし、
   * 地域を選んでも一覧が 8,932 件のまま — が 100% 再現していた（2026-08-16 実測）。</p>
   *
   * <p>検索語（車号・顧客名）だけは依存に入れていない（防抖を守るため）。
   * あちらは `loadCustomers` の中で `useCustomerSearchStore.getState()` から読むので、
   * 古い参照を呼んでも値は最新になる — だから履歴ドロップダウンの即時実行は残してよい。</p>
   *
   * <p>他画面はこの罠を別の形で回避している。取引履歴は `loadSlipsRef.current()` と
   * <b>ref 越しに最新を呼び</b>、商品一覧は zustand のアクションが `get()` で読む。
   * どうしても即時に蹴りたいときは、素の関数参照を setTimeout へ渡さずそのどちらかにすること。</p>
   */
  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const loadCustomersRef = useRef(loadCustomers);
  useEffect(() => { loadCustomersRef.current = loadCustomers; }, [loadCustomers]);
  useEffect(() => () => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    abortRef.current?.abort();
  }, []);

  useEffect(() => {
    customerApi
      .getRegions()
      .then((res) => setRegions(res.data))
      .catch(() => {});
  }, []);

  /**
   * 検索欄 1 つ（裁定 170）。数字だけ 4 桁まで＝車号（完全一致）、それ以外＝氏名・かな・登録番号・電話。
   * 400ms 防抖 — 入力安定後に発火。
   */
  const handleQueryChange = (value: string) => {
    setQueryInput(value);
    const { plateNo: nextPlate, customerName: nextName } = splitCustomerQuery(value);
    setPlateNo(nextPlate);
    setCustomerName(nextName);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null;
      loadCustomersRef.current();
    }, 400);
  };

  // 他の入口（クリア・住所の入口など）が検索語を空にしたら欄も空にする（空白だけ打った途中は残す）
  useEffect(() => {
    if (plateNo || customerName) return;
    setQueryInput((q) => {
      const split = splitCustomerQuery(q);
      return split.plateNo || split.customerName ? '' : q;
    });
  }, [plateNo, customerName]);

  /** Enter: 1 人だけなら詳細を開く。防抖待ちなら今すぐ引いて、返ってから判断する */
  const handleQueryEnter = () => {
    setShowNameHistory(false);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
      pendingEnterRef.current = true;
      loadCustomersRef.current();
      return;
    }
    if (loading) { pendingEnterRef.current = true; return; }
    if (!showHidden && customers.length === 1 && totalCount === 1) setDetailCustomerId(customers[0].id);
  };
  useEffect(() => {
    if (loading || !pendingEnterRef.current) return;
    pendingEnterRef.current = false;
    if (!showHidden && customers.length === 1 && totalCount === 1) setDetailCustomerId(customers[0].id);
  }, [loading, customers, totalCount, showHidden]);

  // 「/」で検索欄へ（入力中・層が開いているときは奪わない）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (topLayer()) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  /** 行の「⋯」→「この人で伝票を作る」。ダッシュボードの「この客で開単」と同じ道 */
  const openSlipFor = (c: Customer) => {
    useSlipTabStore.getState().prefillCustomer(c.name, c.plateNo || undefined);
    navigate('/new-slip');
  };

  // 新規作成
  const handleNew = () => {
    setInvoiceVerification(null);
    setEditCustomer(null);
    setFormData({
      name: '',
      nameKana: '',
      customerKind: '',
      invoiceRegistration: '',
      plateNo: '',
      plateClass: '',
      plateKana: '',
      region: '',
      features: '',
      defaultPaymentMethod: '',
      closingDay: '',
      paymentDay: '',
      isSalesPartner: false,
      salesClosingDay: '',
      salesPaymentDay: '',
      salesTaxRate: '',
      address: '',
      birthDate: '',
      idDocumentNo: '',
      postalCode: '',
      phone: '',
    });
    setModalPhotos([]);
    setPlateErrors({ cls: '', kana: '' });
    editBaseline.current = '';   // 下の効果が開いた直後の実値で取り直す
    setEditCloseConfirm(false);
    setShowModal(true);
  };

  // 編集
  const handleEdit = (customer: Customer) => {
    setInvoiceVerification(null);
    setEditCustomer(customer);
    setPlateErrors({ cls: '', kana: '' });
    setFormData({
      name: customer.name,
      nameKana: customer.nameKana || '',
      // 人が付けた印だけを下書きへ（推定を焼き込まない —— 顧客詳細の draftFromDetail と同じ）
      customerKind: customer.customerKind || '',
      invoiceRegistration: customer.invoiceRegistration || '',
      plateNo: customer.plateNo,
      plateClass: customer.plateClass || '',
      plateKana: customer.plateKana || '',
      // 種は読み口と同じ順で。region だけ見ると、伝票入力から登録された顧客
      // （plate_region にしか地名が無い）で地名欄が空に見え、保存で潰しかねない
      region: readPlateRegion(customer),
      features: customer.features || '',
      defaultPaymentMethod: customer.defaultPaymentMethod || '',
      closingDay: customer.closingDay != null ? String(customer.closingDay) : '',
      paymentDay: customer.paymentDay != null ? String(customer.paymentDay) : '',
      isSalesPartner: customer.isSalesPartner === true,
      salesClosingDay: customer.salesClosingDay != null ? String(customer.salesClosingDay) : '',
      salesPaymentDay: customer.salesPaymentDay != null ? String(customer.salesPaymentDay) : '',
      salesTaxRate: customer.salesTaxRate != null ? String(customer.salesTaxRate) : '',
      address: customer.address || '',
      birthDate: customer.birthDate || '',
      idDocumentNo: customer.idDocumentNo || '',
      /* 🔴 <b>現在値を必ず載せる</b>。この 2 欄も `profileFieldsUpdate` の射程なので、
         空のまま保存すると後端が NULL で上書きする —— 受付で埋めた電話が、
         顧客を一度編集しただけで消える */
      postalCode: customer.postalCode || '',
      phone: customer.phone || '',
    });
    setModalPhotos(parsePhotos(customer.photo));
    editBaseline.current = '';   // 下の効果が開いた直後の実値で取り直す
    setEditCloseConfirm(false);
    setShowModal(true);
  };

  // 保存
  const handleSave = async () => {
    if (birthDateTypo) return; // 生年月日の字が読めない：古い値のまま保存して閉じない（誤りは欄の下に出ている）
    if (!formData.plateNo) {
      toast.error(t('customerManagement.validation.plateRequired'));
      return;
    }
    if (!formData.name) {
      toast.error(t('customerManagement.validation.nameRequired'));
      return;
    }
    // 支払条件の変換・検証（1-31 の整数のみ）
    const parseDay = (value: string, label: string): number | null | false => {
      if (!value.trim()) return null;
      const n = parseInt(toHalfWidthNum(value), 10);
      if (Number.isNaN(n) || n < 1 || n > 31) {
        toast.error(t('customerManagement.validation.dayRange', { label }));
        return false;
      }
      return n;
    };
    const closingDay = parseDay(formData.closingDay, t('customerManagement.field.closingDay'));
    if (closingDay === false) return;
    const paymentDay = parseDay(formData.paymentDay, t('customerManagement.field.paymentDay'));
    if (paymentDay === false) return;

    const salesClosingDay = parseDay(formData.salesClosingDay, t('customerManagement.field.salesClosingDay'));
    if (salesClosingDay === false) return;
    const salesPaymentDay = parseDay(formData.salesPaymentDay, t('customerManagement.field.salesPaymentDay'));
    if (salesPaymentDay === false) return;
    let salesTaxRate: number | null = null;
    if (formData.salesTaxRate.trim()) {
      const r = Number(toHalfWidthNum(formData.salesTaxRate));
      if (Number.isNaN(r) || r < 0 || r > 100) {
        toast.error(t('customerManagement.validation.salesTaxRange'));
        return;
      }
      salesTaxRate = r;
    }

    // 登録番号は全角・括弧・ハイフンを均してから「T+13桁」を検証する。
    // 後端が不正な形を 400 で弾くので、ここで止めないと保存ボタンが無言で失敗する。
    // 空はクリアとして通す（番号を消したい運用がある）。
    const normalizedInvoice = normalizeInvoiceRegistration(formData.invoiceRegistration || '');
    const invoiceError = validateInvoiceRegistration(normalizedInvoice);
    if (invoiceError !== null) {
      toast.error(t('customerManagement.validation.invoice'));
      return;
    }
    // 新しく打った番号だけ検査用数字を見る（前から在る番号は止めない・後端も同じ）
    if (normalizedInvoice !== '' && normalizedInvoice !== normalizeInvoiceRegistration(editCustomer?.invoiceRegistration || '')
        && !hasValidInvoiceCheckDigit(normalizedInvoice)) {
      toast.error(t('slip.invoice.checkDigit'));
      return;
    }

    const {
      defaultPaymentMethod, closingDay: _c, paymentDay: _p,
      salesClosingDay: _sc, salesPaymentDay: _sp, salesTaxRate: _sr,
      address: _addr, birthDate: _bd, idDocumentNo: _idNo,
      postalCode: _pc, phone: _ph,
      customerKind: formKind,
      ...baseData
    } = formData;
    // 登録形式: 新規は値をそのまま（空＝推定に任せる・後端は null で受ける）。
    // 編集は変えたときだけ専用の意図フラグで送る（🔴 profileFieldsUpdate へ混ぜない・kindPatchOf の 1 か所）
    const kindFields = editCustomer
      ? (formKind !== (editCustomer.customerKind ?? '') ? kindPatchOf(formKind) : {})
      : { customerKind: customerKindToPayload(formKind) };
    // 支払条件は paymentTermsUpdate: true を付けて常に3項目送信（null = クリア）。
    // 後端はフラグがある時のみ書き込む — フラグ無しの部分更新（車牌編集等）では支払条件は保持される。
    const paymentTermFields = {
      paymentTermsUpdate: true,
      defaultPaymentMethod: defaultPaymentMethod || null,
      closingDay,
      paymentDay,
    };
    // 販売条件も同じ意図フラグ方式（明示 null = クリア）。paymentTermsUpdate とは独立
    const salesTermFields = {
      salesTermsUpdate: true,
      salesClosingDay,
      salesPaymentDay,
      salesTaxRate,
    };
    // 住所・生年月日・免許証番号・郵便番号・電話も同じ意図フラグ方式。
    // **5 項目まとめて送る** —— 後端は 1 回の UpdateWrapper で 5 列とも書くので、
    // 欠けた項目は黙って NULL になる。空欄は明示的な null（＝クリア）。
    // 組み立ては profileFieldsPatch（項目が増えたらここが型エラーで止まる）
    const profileFields = profileFieldsPatch({
      address: formData.address,
      birthDate: formData.birthDate,
      idDocumentNo: formData.idDocumentNo,
      postalCode: formData.postalCode,
      phone: formData.phone,
    });
    const payload = {
      ...baseData,
      // ⚠️ 未入力のふりがなは null で送る。空文字で送ると後端の「指定なし」判定を
      //    すり抜けて name_kana に "" が焼き付き、備考だけ直して保存した場合でも
      //    既存のふりがなが消えていた（後端も isBlank 判定に直したが、両側で塞ぐ）
      nameKana: formData.nameKana?.trim() || undefined,
      // ⚠️ `nameKana:` より**後ろ**に置くこと。前に置くと customerKanaWrite.guard.test.ts の
      //    「`const payload = {` から 500 文字以内に nameKana」があちらへ届かなくなる。
      //    `...baseData` に生の値が入っているので、正規化した形で必ず上書きする
      invoiceRegistration: normalizedInvoice,
      ...(invoiceVerification ?? {}),
      ...plateRegionUpdate(formData.region || ''),
      ...paymentTermFields,
      ...salesTermFields,
      ...profileFields,
      ...kindFields,
    };

    setSaving(true);
    try {
      if (editCustomer) {
        await customerApi.update(editCustomer.id, payload);
        toast.success(t('customerManagement.toast.saved'));
      } else {
        const res = await customerApi.create(payload);
        // 新規作成後に写真があればアップロード
        if (modalPhotos.length > 0 && res.data?.id) {
          await customerApi.updatePhoto(res.data.id, serializePhotos(modalPhotos));
        }
        toast.success(t('customerManagement.toast.created'));
        setSortKey('createdAt');
        setSortDir('desc');
      }
      editBaseline.current = '';
      setShowModal(false);
      loadCustomers();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('customerManagement.error.save')));
    } finally {
      setSaving(false);
    }
  };

  // 車牌インライン編集
  const getInlinePlateAnchor = useCallback(() => inlinePlateAnchorRef.current, []);
  // 窓を閉じたら押した車牌へ焦点を戻す。保存後は一覧の再取得中 tbody が inert で焦点を受けないので、読み終わってから戻す
  const inlinePlateFocusIdRef = useRef<number | null>(null);
  const focusInlinePlateTrigger = useCallback((id: number) => {
    const el = inlinePlateAnchorRef.current?.isConnected ? inlinePlateAnchorRef.current
      : document.querySelector<HTMLElement>(`[data-plate-edit="${id}"]`);
    el?.focus();
    return !!el && document.activeElement === el;
  }, []);
  const closeInlinePlate = useCallback(() => {
    setInlinePlateId((id) => {
      if (id !== null) inlinePlateFocusIdRef.current = id;
      return null;
    });
  }, []);
  useEffect(() => {
    const id = inlinePlateFocusIdRef.current;
    if (id === null || inlinePlateId !== null || loading) return;
    // 押した行が消えた（検索から外れた等）ときは追わない。次の開閉で上書きされる
    if (focusInlinePlateTrigger(id) || !customers.some((c) => c.id === id)) inlinePlateFocusIdRef.current = null;
  }, [inlinePlateId, loading, customers, focusInlinePlateTrigger]);
  const openInlinePlate = (c: Customer, e: React.SyntheticEvent) => {
    inlinePlateAnchorRef.current = e.currentTarget as HTMLElement;
    setInlinePlateId(c.id);
    setInlinePlate({
      // 読み口と同じ順で種を作る。region だけ見ると、plate_region にしか地名が無い顧客
      // （伝票入力から登録された顧客はこの形）で保存時に地名を空文字で潰す
      region: readPlateRegion(c),
      plateClass: c.plateClass || '',
      plateKana: c.plateKana || '',
      plateNo: c.plateNo,
    });
  };

  const saveInlinePlate = async (draft: PlateDetailDraft): Promise<boolean> => {
    if (!inlinePlateId) return false;
    try {
      const target = customers.find((c) => c.id === inlinePlateId);
      if (!target) return false;
      await customerApi.update(inlinePlateId, {
        // ⚠️ name は送らない。後端は「name が来た＝改名」とみなして
        //    ふりがなを作り直すので、人が手で直した読みが機械読みへ黙って戻る。
        //    ここは車牌しか触っていないので名前を渡す理由が無い。
        // 地名は region / plate_region の 2 列。ここで region だけ書くと、
        // 取引履歴など plateRegion 優先で読む画面には反映されない
        ...plateRegionUpdate(draft.region),
        plateClass: draft.plateClass,
        plateKana: draft.kana,
        plateNo: draft.plateNo,
      });
      toast.success(t('customerManagement.toast.plateUpdated'));
      inlinePlateFocusIdRef.current = inlinePlateId;
      setInlinePlateId(null);
      loadCustomers();
      return true;
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('customerManagement.error.plateUpdate')));
      return false;
    }
  };

  // 写真アップロード（モーダル内 — 新規時はstate暫存、編集時は即時アップロード）
  const handleModalPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (modalPhotos.length >= 3) {
      toast.error(t('customerManagement.validation.photoLimit'));
      return;
    }
    setPhotoUploading(true);
    try {
      const compressed = await compressImage(file);
      const newPhotos = [...modalPhotos, compressed];
      if (editCustomer) {
        await customerApi.updatePhoto(editCustomer.id, serializePhotos(newPhotos));
      }
      setModalPhotos(newPhotos);
      toast.success(t('customerManagement.toast.photoAdded'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('customerManagement.error.photoUpload')));
    } finally {
      setPhotoUploading(false);
      if (modalFileRef.current) modalFileRef.current.value = '';
    }
  };

  const handleModalPhotoDelete = async (index: number) => {
    const newPhotos = modalPhotos.filter((_, i) => i !== index);
    try {
      if (editCustomer) {
        await customerApi.updatePhoto(editCustomer.id, serializePhotos(newPhotos));
      }
      setModalPhotos(newPhotos);
      toast.success(t('customerManagement.toast.photoDeleted'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('customerManagement.error.delete')));
    }
  };

  // 一括の隠す／戻す／削除（客户页大改 PR2・ADMIN）。単件の削除（行のごみ箱）も同じ確認を通す ——
  // 門（未結清・請求書・本人確認の保存期間）は後端が下見で判定して理由を返すので、画面では先に断らない
  //（以前の「証明書の写しの印があれば断る」は一括の印 約 9,300 人を巻き込んで誤って止めていた）。
  const visibleSelectedIds = customers.filter((c) => selectedIds.has(c.id)).map((c) => c.id);
  const toggleSelected = (id: number) => setSelectedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allVisibleSelected = customers.length > 0 && visibleSelectedIds.length === customers.length;
  const toggleSelectPage = () => setSelectedIds(allVisibleSelected ? new Set() : new Set(customers.map((c) => c.id)));
  const handleBatchDone = (result: CustomerBatchResult) => {
    const { done, refused } = batchOutcomeCounts(result);
    if (done > 0) toast.success(t(`customerBatch.toast.${result.action}`, { count: done.toLocaleString(locale) }));
    if (refused > 0) toast.error(t('customerBatch.toast.refused', { count: refused.toLocaleString(locale) }));
    setBatchAction(null);
    setSelectedIds(new Set());
    setRefreshTick((n) => n + 1);
  };
  const openHidden = (open: boolean) => {
    setShowHidden(open);
    setSelectedIds(new Set());
    setHiddenQueryInput('');
    setHiddenQuery('');
    setPage(1);
  };

  // CSVインポート
  const { ask, dialog: importConfirmDialog } = useConfirm();
  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // 先に空へ戻す（やめても・空でも、同じファイルをもう一度選べるように）
    e.target.value = '';
    if (!file) return;

    const text = await file.text();
    const lines = text.split('\n').filter((l) => l.trim());

    const startIdx = lines[0]?.includes('region') || lines[0]?.includes('地域') ? 1 : 0;
    const dtos: Partial<Customer>[] = [];
    for (let i = startIdx; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      if (cols.length >= 3) {
        dtos.push({
          region: cols[0] || '',
          plateNo: cols[1] || '',
          name: cols[2] || '',
          features: cols[3] || '',
        });
      }
    }

    if (dtos.length === 0) {
      toast.error(t('customerManagement.import.empty'));
      return;
    }
    if (!(await ask({
      title: t('customerManagement.import.confirmTitle', { count: dtos.length }),
      message: t('customerManagement.import.confirmBody'),
      cancelText: t('ui.confirm.stop'),
      confirmText: t('customerManagement.import.confirmOk', { count: dtos.length }),
    }))) return;

    try {
      const res = await customerApi.bulkImport(dtos);
      toast.success(t('customerManagement.import.complete', {
        imported: res.data.imported,
        skipped: res.data.skipped,
      }));
      loadCustomers();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('customerManagement.error.import')));
    }
  };


  const formatSalesTermsDisplay = (closingDay?: number | null, paymentDay?: number | null): string | null => {
    if (closingDay == null || paymentDay == null) return null;
    const closing = closingDay >= 31 ? t('customerManagement.value.monthEnd') : t('customerManagement.value.day', { day: closingDay });
    const payment = paymentDay >= 31 ? t('customerManagement.value.monthEnd') : t('customerManagement.value.day', { day: paymentDay });
    return t('customerManagement.value.salesTerms', { closing, payment });
  };

  // 全体をサーバで並べ替えてから分页する。旧名の追加候補も応答順を保つ。
  const handleSort = (key: string) => {
    if (!isCustomerSortKey(key)) return;
    setPage(1);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = null;
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(defaultCustomerSortDirection(key));
    }
  };
  const handleClearFilters = () => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = null;
    resetAll();
    setQueryInput('');
    setRefreshTick((n) => n + 1);
  };

  // 表示範囲テキスト
  const rangeStart = totalCount > 0 ? (page - 1) * size + 1 : 0;
  const rangeEnd = Math.min(page * size, totalCount);

  // 分页コンポーネント（上下に表示）
  const renderPagination = (position: 'top' | 'bottom') => (
    <div
      className={`px-4 py-2.5 bg-surface-alt flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-0 ${
        position === 'top' ? 'border-b border-line rounded-t-xl' : 'border-t border-line'
      }`}
    >
      <div className="flex items-center gap-4 text-sm text-content-secondary">
        <div className="flex items-center gap-2">
          <span className="system-caption text-xs">{t('customerManagement.pagination.display')}</span>
          <SelectField
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            className="system-field max-md:min-h-touch px-2 text-sm md:py-1 md:text-xs border rounded-lg     transition-all bg-surface-input border-line text-content"
          >
            {PAGE_SIZE_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {t('customerManagement.pagination.pageSize', { count: s })}
              </option>
            ))}
          </SelectField>
        </div>
        <span role="status" className="system-caption text-xs">
          {loading ? t('customerSort.loading') : totalCount > 0 ? t('customerManagement.pagination.range', { start: rangeStart, end: rangeEnd, total: totalCount.toLocaleString(locale) }) : t('customerManagement.pagination.zero')}
        </span>
      </div>
      <div className="flex items-center gap-1 flex-wrap md:flex-nowrap">
        <button
          onClick={() => setPage(1)}
          disabled={page <= 1}
          className="system-action max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg text-content-tertiary hover:text-content hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title={t('customerManagement.pagination.first')}
        >
          <IconChevronDoubleLeft />
        </button>
        <button
          onClick={() => setPage(page - 1)}
          disabled={page <= 1}
          className="system-action max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg text-content-tertiary hover:text-content hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title={t('customerManagement.pagination.previous')}
        >
          <IconChevronLeft />
        </button>
        {/*
          手機ではページ番号のボタン列を出さない。
          48px × 最大 7 個 + 矢印 4 個で帯が **612px** になり、
          341px の枠（`overflow:hidden`）に**黙って切り取られて 2 ページ目以降へ行けなかった**
          —— スクロールバーも出ないので気づけない形（2026-08-17 実測）。
          代わりに現在地「3 / 447」と直打ち欄を出す。
        */}
        <span className="system-number md:hidden px-2 text-sm text-content-secondary tabular-nums whitespace-nowrap">
          {page} / {totalPages}
        </span>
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
              className={`system-action min-w-touch max-md:min-h-touch text-sm md:min-w-[32px] md:h-8 md:text-xs rounded-lg font-medium transition-colors ${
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
          title={t('customerManagement.pagination.next')}
        >
          <IconChevronRight />
        </button>
        <button
          onClick={() => setPage(totalPages)}
          disabled={page >= totalPages}
          className="system-action max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg text-content-tertiary hover:text-content hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title={t('customerManagement.pagination.last')}
        >
          <IconChevronDoubleRight />
        </button>
        {/* 直打ち欄。**条件は元の `> 7` のまま**にしてある —— 緩めると
            2〜7 頁のとき PC にも新しく出てしまう（PC は 1px も変えない約束）。
            手機で 7 頁以下なら矢印だけで足りる。 */}
        {totalPages > 7 && (
          <div className="ml-2 flex items-center gap-1">
            <input
              type="text"
              aria-label={t('customerManagement.pagination.jump')}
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

  // 頁頭: 「列」・「⋯」（CSV 取込・国税庁で照合）・＋新規（裁定 170）。ファイル欄は小窓の外に置く（閉じても選んだ後の onChange が生きる）
  const headerActions = (
    <>
      <input ref={csvInputRef} type="file" accept=".csv,.txt" onChange={handleCsvImport} className="hidden" data-testid="customer-csv-input" />
      <Button
        variant="secondary"
        data-menu-trigger
        aria-haspopup="menu"
        aria-expanded={menu?.kind === 'columns'}
        data-testid="customer-columns-menu"
        onClick={(e) => openMenu('columns', e)}
        className="text-sm shadow-sm"
      >
        {t('customerManagement.list.columns')}
      </Button>
      <Button
        variant="secondary"
        data-menu-trigger
        aria-haspopup="menu"
        aria-expanded={menu?.kind === 'page'}
        aria-label={t('customerManagement.list.pageMenu')}
        data-testid="customer-page-menu"
        onClick={(e) => openMenu('page', e)}
        className="text-sm shadow-sm"
      >
        ⋯
      </Button>
      <Button variant="primary" onClick={handleNew} className="text-sm shadow-sm">
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
        </svg>
        {t('customerManagement.action.new')}
      </Button>
    </>
  );

  const menuCustomer = menu?.kind === 'row' ? menu.customer : undefined;
  const menuCarsCustomer = menu?.kind === 'cars' ? menu.customer : undefined;

  return (
    <div className="system-page" data-system-page="CustomerManagement">
      <PageHeader
        title={t('customerManagement.title')}
        subtitle={
          // 「要対応」ビューでは顧客一覧の件数を出さない（0 と出て、読めていないように見える）
          isAdmin && view === 'attention' ? undefined : (
          <span className="system-caption inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold accent-emerald-bg accent-emerald">
            {loadError && customers.length === 0
              ? <UnknownValue unit={t('customerManagement.countUnit')} />
              : t('customerManagement.count', { count: totalCount.toLocaleString(locale) })}
          </span>
          )
        }
        actions={headerActions}
      />
      {isAdmin && (
        <div className="px-4 md:px-6 max-w-[1600px]" role="tablist" aria-label={t('customerManagement.title')}>
          <div className="flex gap-1 border-b border-line">
            {(['list', 'attention'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                data-testid={`customer-view-${v}`}
                onClick={() => setView(v)}
                className={`system-action px-4 py-2 text-sm font-bold border-b-[3px] ${view === v ? 'border-blue-600 text-blue-700 dark:text-blue-300' : 'border-transparent text-content-secondary'}`}
              >{t(v === 'list' ? 'dupWb.tab.list' : 'dupWb.tab.attention')}</button>
            ))}
          </div>
        </div>
      )}
      {isAdmin && view === 'attention' ? (
        <div className="px-4 py-4 md:px-6 max-w-[1600px]"><DormancyPanel /><DuplicateWorkbench onOpenCustomer={setDetailCustomerId} /></div>
      ) : (
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1600px]">
      {showHidden ? (
        <div className="system-panel bg-surface-card rounded-xl border border-line p-4 mb-4" data-testid="customer-hidden-scope">
          <div className="system-toolbar justify-between">
            <div>
              <h2 className="system-section-title">{t('customerBatch.hidden.title')}</h2>
              <p className="system-note text-content-secondary mt-1">{t('customerBatch.hidden.note')}</p>
            </div>
            <Button variant="secondary" onClick={() => openHidden(false)} data-testid="customer-hidden-back">{t('customerBatch.hidden.back')}</Button>
          </div>
          <form
            className="mt-3 flex flex-wrap items-center gap-2"
            onSubmit={(e) => { e.preventDefault(); setHiddenQuery(hiddenQueryInput.trim()); setPage(1); }}
          >
            <input
              type="search"
              value={hiddenQueryInput}
              onChange={(e) => setHiddenQueryInput(e.target.value)}
              placeholder={t('customerBatch.hidden.search')}
              aria-label={t('customerBatch.hidden.search')}
              className="system-input min-h-touch md:min-h-[40px] w-64 rounded-lg border border-line bg-surface-card px-3 text-sm"
              data-testid="customer-hidden-search"
            />
            <Button type="submit" variant="secondary">{t('customerBatch.hidden.submit')}</Button>
          </form>
        </div>
      ) : (
        /* 顧客が決まる前に受け付けた写しのうち、人の手が要る物（大王 10-30）。1 件も無い日は何も描かない
           （毎日「0 件」を見せると、実際に溜まった日に気づけなくなる） */
        <IdDocumentIntakePanel onSettled={markIntakeSettled} />
      )}
      {/* 🔴 裁定 111/120「④ 等齐再画」: 上の枠が返るまで下を画かない（後から枠が出て検索欄・一覧を押し下げない）。
          一度開いたら以後は閉じない（LoadGate）。 */}
      <LoadGate settled={intakeSettled || showHidden} testId="customer-intake-gate"
        skeleton={<div className="space-y-4" aria-hidden="true"><Skeleton className="h-28 w-full rounded-xl" /><Skeleton className="h-96 w-full rounded-xl" /></div>}>
      {!showHidden && (<>
      {addressMissing && (
        <div className="system-panel bg-surface-card p-4 mb-4" data-testid="customer-address-scope">
          <div className="system-toolbar justify-between">
            <div>
              <h2 className="system-section-title">{t('profileGap.filterTitle')}</h2>
              <p className="system-note text-content-secondary mt-1">{t(addressMissingRecent ? 'profileGap.filterRecentScope' : 'profileGap.filterScope')}</p>
            </div>
            <Button variant="secondary" onClick={() => setAddressMissing(false)}>{t('profileGap.clearFilter')}</Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('profileGap.scopeLabel')}>
            <button type="button" className="system-action system-option min-h-12 rounded-lg border px-4 py-2 text-base" aria-pressed={addressMissingRecent} onClick={() => setAddressMissingRecent(true)}>{t('profileGap.scopeRecent')}</button>
            <button type="button" className="system-action system-option min-h-12 rounded-lg border px-4 py-2 text-base" aria-pressed={!addressMissingRecent} onClick={() => setAddressMissingRecent(false)}>{t('profileGap.scopeAll')}</button>
          </div>
        </div>
      )}
      {/* ===== 検索と絞り込み（裁定 170〔仮番〕・顧客一覧 v10）=====
           2 行に固定: ① 検索欄 1 つ・取引区分・月結・見分けにくい人・地区・期間・クリア
           ② 資料が欠 4 釦（人数つき）・並び・隠した人。釦は条件で出入りさせない（裁定 111）。
           「地区・期間」は押した人が開く畳み（111 の例外「展开/收起」）。中に 地域・分類・かな・期間・資料の状態の全部の選択肢。
           取引区分は F8-B2（仕入先 9000 件超・売り先数十件・既買既売の相手が裂けないよう 1 画面で切替）。 */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line px-3 py-2.5 mb-3 space-y-2" data-testid="customer-filter-bar">
        <div className="flex flex-wrap items-center gap-2">
          <div className="system-field-row relative flex-1 min-w-[260px] max-w-[520px]">
            <label htmlFor="customer-query" className="sr-only">{t('customerManagement.list.search.label')}</label>
            <IconSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-content-tertiary" />
            <input id="customer-query"
              ref={searchInputRef}
              type="search"
              data-testid="customer-query"
              value={queryInput}
              onChange={(e) => handleQueryChange(e.target.value)}
              onFocus={() => setShowNameHistory(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); handleQueryEnter(); }
              }}
              title={t('customerManagement.list.search.hint')}
              className="system-field w-full h-9 max-md:min-h-touch pl-8 pr-7 bg-surface-input border-2 border-line rounded-lg text-sm hover:border-blue-400 transition-all text-content [&::-webkit-search-cancel-button]:hidden"
              placeholder={t('customerManagement.list.search.placeholder')}
            />
            {queryInput && (
              <button
                type="button"
                aria-label={t('customerManagement.list.search.clear')}
                onClick={() => handleQueryChange('')}
                className="system-action system-action--inline absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-content-tertiary hover:text-content-secondary"
              >
                <IconXMark className="w-3.5 h-3.5" />
              </button>
            )}
            <SearchHistoryDropdown
              storageKey={NAME_HISTORY_KEY}
              visible={showNameHistory}
              refreshKey={nameHistoryRefresh}
              onSelect={(term) => {
                handleQueryChange(term);
                setShowNameHistory(false);
                if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                searchTimerRef.current = null;
                setTimeout(() => loadCustomersRef.current(), 0);
              }}
              onClose={() => setShowNameHistory(false)}
            />
          </div>
          <div className="system-tab-track system-panel items-center bg-surface-card border border-line rounded-lg" role="group" aria-label={t('customerManagement.partnerType.label')}>
            {([
              { value: '' as PartnerView, label: t('customerManagement.partnerType.all'), active: 'bg-blue-600 text-white', title: undefined },
              { value: 'PURCHASE' as PartnerView, label: t('customerManagement.partnerType.purchase'), active: 'bg-blue-600 text-white', title: undefined },
              { value: 'SALE' as PartnerView, label: t('customerManagement.partnerType.sale'), active: 'bg-orange-500 text-white', title: t('customerManagement.saleView.note') },
            ]).map((chip) => (
              <button
                key={chip.value || 'all'}
                type="button"
                aria-pressed={partnerView === chip.value}
                onClick={() => setPartnerView(chip.value)}
                title={chip.title}
                className={`system-action px-3 py-1.5 text-sm font-medium min-h-touch md:min-h-[36px] transition-colors ${
                  partnerView === chip.value
                    ? chip.active
                    : 'text-content-secondary hover:bg-surface-hover'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={monthlyPaymentOnly}
            onClick={() => setMonthlyPaymentOnly(!monthlyPaymentOnly)}
            className="system-action system-option shrink-0 px-3 py-1.5 rounded-lg border"
            title={t('customerManagement.payment.monthlyFilterTitle')}
          >
            {t('customerManagement.payment.monthlyFilter')}
          </button>
          {/*
            「見分けがつかない客」— 同じ車号に他の人が居て、かつ手がかり（地名・分類番号・
            特徴メモ）が 1 つも無い客だけを出す。空いた時間にまとめて埋めるための入口。
            押すと取引回数の多い順に並べ替える —— 実際に会う相手が上へ来る。
          */}
          <button
            type="button"
            aria-pressed={hardToTell}
            onClick={() => {
              const next = !hardToTell;
              setHardToTell(next);
              // 5,757 人を上から見るのは無理。押した瞬間に「よく会う人」を上へ出す
              if (next) { setSortKey('totalTransactions'); setSortDir('desc'); }
            }}
            className={`system-action shrink-0 px-3 py-1.5 text-sm font-medium min-h-touch md:min-h-[36px] rounded-lg border transition-colors ${
              hardToTell
                ? 'bg-amber-500 text-white border-amber-500'
                : 'bg-surface-card text-content-secondary border-line hover:bg-surface-hover'
            }`}
            title={t('customerManagement.hardToTell.title')}
          >
            {t('customerManagement.hardToTell.action')}
          </button>
          <button
            type="button"
            aria-expanded={mobileAdvancedOpen}
            aria-controls="customer-advanced-filters"
            data-testid="customer-more-filters"
            onClick={() => setMobileAdvancedOpen((open) => !open)}
            className={`system-action shrink-0 px-3 py-1.5 text-sm font-medium min-h-touch md:min-h-[36px] rounded-lg border transition-colors ${
              advancedActive ? 'border-blue-500 text-blue-700 dark:text-blue-300' : 'border-line text-content-secondary hover:bg-surface-hover'
            }`}
            title={t('customerManagement.list.moreFilters.title')}
          >
            {t(advancedActive ? 'customerManagement.list.moreFilters.active' : 'customerManagement.list.moreFilters')}
          </button>
          {/* 条件クリア（いつも置く・条件が無ければ押せないだけ。出入りで隣を動かさない） */}
          <button
            type="button"
            onClick={handleClearFilters}
            disabled={!hasFilters}
            data-testid="customer-clear-filters"
            className="system-action inline-flex shrink-0 items-center gap-1 px-3 py-1.5 min-h-touch md:min-h-[36px] rounded-lg text-xs text-content-secondary hover:text-red-600 hover:bg-red-500/10 border border-line transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-content-secondary disabled:cursor-not-allowed"
          >
            <IconXMark className="w-3.5 h-3.5" />
            {t('customerManagement.action.clear')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="system-caption text-xs font-medium text-content-secondary">{t('customerManagement.list.missing.label')}</span>
          {MISSING_QUICK.map(({ field, choice, countKey }) => {
            const on = dataStatus[field] === choice;
            const n = statusCounts?.[field]?.[countKey];
            return (
              <button
                key={field}
                type="button"
                aria-pressed={on}
                data-testid={`customer-missing-${field}`}
                onClick={() => setDataStatus(toggleDataStatus(dataStatus, field, choice))}
                title={t(`dataStatus.field.${field}` as TranslationKey)}
                className={`system-action inline-flex shrink-0 items-center justify-center gap-1 min-w-[92px] px-2.5 py-1 min-h-touch md:min-h-[30px] rounded-full border text-xs tabular-nums transition-colors ${
                  on ? 'border-red-500 bg-red-500/10 text-red-700 dark:text-red-300 font-bold' : 'border-line text-content-secondary hover:bg-surface-hover'
                }`}
              >
                {t(`customerManagement.list.missing.${field}` as TranslationKey)}
                {/* 人数の席は返る前から取っておく（数が来て幅が変わらないよう min-w） */}
                <span className="inline-block min-w-[3.5em] text-right">{n !== undefined ? n.toLocaleString(locale) : ''}</span>
              </button>
            );
          })}
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <label className="system-caption text-xs text-content-secondary shrink-0" htmlFor="customer-sort">{t('customerSort.label')}</label>
          <SelectField
            id="customer-sort"
            value={sortKey}
            onChange={(e) => handleSort(e.target.value)}
            className="system-field min-h-touch md:min-h-[30px] px-2 py-1 rounded-lg border border-line bg-surface-input text-content text-sm"
          >
            {COLUMNS.filter((col) => isCustomerSortKey(col.id)).map((col) => (
              <option key={col.id} value={col.id}>{partnerView === 'SALE' && col.salesLabelKey ? t(col.salesLabelKey) : t(col.labelKey)}</option>
            ))}
          </SelectField>
          <button
            type="button"
            onClick={() => handleSort(sortKey)}
            data-testid="customer-sort-direction"
            className="system-action min-h-touch md:min-h-[30px] shrink-0 rounded-lg border border-line bg-surface-card px-3 text-sm"
          >
            {sortDir === 'asc' ? t('customerSort.ascending') : t('customerSort.descending')}
          </button>
          {hiddenCount !== undefined && (
            <button
              type="button"
              onClick={() => openHidden(true)}
              data-testid="data-status-hidden"
              className="system-action ml-auto shrink-0 min-h-touch md:min-h-[30px] rounded-lg border border-line px-3 text-xs text-content-secondary hover:bg-surface-hover"
            >
              {t('customerBatch.hidden.entry', { count: hiddenCount.toLocaleString(locale) })}
            </button>
          )}
        </div>

        {mobileAdvancedOpen && (
          <div id="customer-advanced-filters" data-testid="customer-advanced-filters"
            className="border-t border-line pt-2.5 space-y-2.5">
            <div className="flex flex-wrap items-end gap-3">
          {/* 地域 */}
          <div>
            <span className="system-caption block text-xs font-medium text-content-secondary mb-1">{t('customerManagement.field.region')}</span>
            <div className="group relative">
              <MiniRegionPicker
                value={region}
                onSelect={(v) => {
                  setRegion(v);
                }}
              />
              {region && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setRegion('');
                  }}
                  className="system-action system-action--inline absolute -top-1.5 -right-1.5 w-4 h-4 bg-surface-alt hover:bg-gray-400 text-content-secondary rounded-full items-center justify-center z-10 shadow-sm hidden group-hover:flex"
                >
                  <svg
                    className="w-2.5 h-2.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={3}
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* 分類 */}
          <div>
            <span className="system-caption block text-xs font-medium text-content-secondary mb-1">{t('customerManagement.field.plateClass')}</span>
            <div className="group relative">
              <ClassNumPad
                size="md"
                value={plateClassFilter}
                onChange={(v) => {
                  setPlateClassFilter(v);
                }}
              />
              {plateClassFilter && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setPlateClassFilter('');
                  }}
                  className="system-action system-action--inline absolute -top-1.5 -right-1.5 w-4 h-4 bg-surface-alt hover:bg-gray-400 text-content-secondary rounded-full items-center justify-center z-10 shadow-sm hidden group-hover:flex"
                >
                  <svg
                    className="w-2.5 h-2.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={3}
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* かな */}
          <div>
            <span className="system-caption block text-xs font-medium text-content-secondary mb-1">{t('customerManagement.field.plateKana')}</span>
            <div className="group relative">
              <KanaPicker
                value={plateKanaFilter}
                onSelect={(v) => {
                  setPlateKanaFilter(v);
                }}
              />
              {plateKanaFilter && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setPlateKanaFilter('');
                  }}
                  className="system-action system-action--inline absolute -top-1.5 -right-1.5 w-4 h-4 bg-surface-alt hover:bg-gray-400 text-content-secondary rounded-full items-center justify-center z-10 shadow-sm hidden group-hover:flex"
                >
                  <svg
                    className="w-2.5 h-2.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={3}
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* 時間範囲 */}
          <div className="flex flex-wrap items-center gap-1 max-md:w-full">
            {TIME_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setTimeRange(opt.value)}
                className={`system-action shrink-0 whitespace-nowrap max-md:min-h-touch px-3 text-sm md:px-2.5 md:py-2 md:text-xs rounded-lg font-medium transition-all ${
                  timeRange === opt.value
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-surface-alt text-content-secondary border border-line hover:bg-surface-hover'
                }`}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>

          {/* カスタム日付 */}
          {timeRange === 'custom' && (
            <DateField kind="range" allowOpen
              from={dateFrom ? dateFrom.substring(0, 10) : ''}
              to={dateTo ? dateTo.substring(0, 10) : ''}
              onChange={r => {
                setDateFrom(r.from ? new Date(r.from).toISOString() : '');
                setDateTo(r.to ? new Date(r.to + 'T23:59:59').toISOString() : '');
              }} />
          )}
            </div>
            {/* 資料の状態の全部の選択肢（有／欠／全名／姓だけ／不確定）。上の 4 釦は「欠」だけの近道 */}
            <CustomerDataStatusBar
              filter={dataStatus}
              counts={statusCounts}
              onChange={setDataStatus}
            />
          </div>
        )}
      </div>
      </>)}

      {/* 読み直しの失敗で今の行を残すときも、条件と違う行が出ていることと再試行を必ず言う（無言で古い行を見せない） */}
      <StaleNotice show={loadError && customers.length > 0} onRetry={() => { void loadCustomers(); }} testId="customer-list-stale" />
      {/* ===== テーブル ===== */}
      {loading && customers.length === 0 ? (
        /* 初回のみ。再取得中は見出しと入力フォーカスを保つ。 */
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
          <div className="bg-surface-alt px-4 py-3 border-b border-line">
            <Skeleton className="h-4 w-48" />
          </div>
          {/* 本物の行と同じ 40px（返ってきても一覧が伸び縮みしない） */}
          {Array.from({ length: Math.min(size, 15) }).map((_, i) => (
            <div key={i} className="flex h-10 items-center gap-4 px-4 border-b border-line">
              <Skeleton className="w-16 h-5 rounded-md" />
              <Skeleton className="flex-1 h-4" />
              <Skeleton className="w-14 h-5 rounded-full" />
              <Skeleton className="w-20 h-5" />
              <Skeleton className="w-10 h-5" />
              <Skeleton className="w-20 h-5" />
              <Skeleton className="w-20 h-5" />
            </div>
          ))}
        </div>
      ) : loadError && customers.length === 0 ? (
        <div className="system-panel bg-surface-card p-6 text-center" role="alert">
          <p className="system-note mb-3">{t('profileGap.customerLoadFailed')}</p>
          <Button variant="secondary" onClick={() => void loadCustomers()}>{t('profileGap.retry')}</Button>
        </div>
      ) : customers.length === 0 ? (
        /* 空状態 */
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line py-16 text-center">
          <IconInbox className="w-16 h-16 text-content-tertiary mx-auto mb-4" />
          <h3 className="text-lg font-medium text-content-secondary mb-2">
            {showHidden ? t(hiddenQuery ? 'customerBatch.hidden.emptyFiltered' : 'customerBatch.hidden.empty') : t(hasFilters ? 'customerManagement.empty.filtered' : 'customerManagement.empty.all')}
          </h3>
          {hasFilters && !showHidden && (
            <button
              onClick={handleClearFilters}
              className="system-action accent-blue hover:underline text-sm font-medium transition-colors"
            >
              {t('customerManagement.empty.clear')}
            </button>
          )}
        </div>
      ) : (
        <div aria-busy={loading} className="system-panel relative bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
          {/* 頁送りは表の下だけ（裁定 170）。並びは上の 2 行目へ移した */}
          {/*
            ===== 手機はカード（大王の裁定 2026-08-17）=====

            表は 11 列・幅 828px で、375px では **341px の窓から 4 列しか見えない**。
            `操作` 列（詳細/編集/統合/削除）は右へ約 500px の位置に在り、
            横へ引きずらないと届かない —— **押下寸法を 48px にしても解決しない**形だった。

            カードは 1 枚まるごとが「詳細を開く」ボタン。
            編集・統合・削除は詳細画面の中に在るので、ここからは外す
            （手機で 28px の的を 4 つ横並びにしても押し分けられない）。

            PC は下の表がそのまま。列の並べ替えも従来どおり動く。
          */}
          <ul inert={loading} className={`md:hidden divide-y t-divide ${loading ? 'opacity-40' : ''}`}>
            {customers.map((c) => {
              const shown = plateAsSearched(c);
              return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setDetailCustomerId(c.id)}
                  className="system-action w-full min-h-touch px-4 py-3 flex items-center gap-3 text-left hover:bg-surface-hover active:bg-surface-hover transition-colors"
                >
                  <span className="shrink-0">
                    <PlateCard
                      region={readPlateRegion(shown)}
                      plateClass={shown.plateClass}
                      plateKana={shown.plateKana}
                      plateNo={shown.plateNo}
                      compact
                    />
                  </span>
                  {/* min-w-0 が無いと長い社名が縮まず、カードごと横へはみ出す */}
                  <span className="flex-1 min-w-0">
                    <span className="block truncate font-medium text-content">
                      <FuriganaText
                        name={c.name}
                        kana={c.nameKana}
                        rtClassName="text-[9px] text-content-tertiary font-normal"
                      />
                    </span>
                    <span className="system-caption block truncate text-xs text-content-secondary mt-0.5">
                      {readPlateRegion(shown) || t('customerManagement.value.noRegion')} · {t('customerManagement.value.transactionCount', { count: c.totalTransactions ?? 0 })}
                    </span>
                    {c.defaultPaymentMethod && (
                      <span className="system-caption mt-1 inline-flex rounded border border-line bg-surface-alt px-1.5 py-0.5 text-[11px] text-content-secondary">
                        {t(`customerManagement.payment.${c.defaultPaymentMethod.toLowerCase()}` as TranslationKey)}
                        {c.defaultPaymentMethod === 'MONTHLY' && c.closingDay != null && c.paymentDay != null
                          ? ` · ${t('customerManagement.payment.monthlyTerms', { closing: c.closingDay >= 31 ? t('customerManagement.value.monthEnd') : t('customerManagement.value.day', { day: c.closingDay }), payment: c.paymentDay >= 31 ? t('customerManagement.value.monthEnd') : t('customerManagement.value.day', { day: c.paymentDay }) })}`
                          : ''}
                      </span>
                    )}
                    {c.dataStatus && (
                      <span className="mt-1 block"><CustomerDataStatusMarks status={c.dataStatus} /></span>
                    )}
                  </span>
                  <svg className="w-4 h-4 shrink-0 text-content-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </li>
              );
            })}
          </ul>

          <div className="system-data-region hidden md:block overflow-x-auto">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleColumnDragEnd}>
              <SortableContext items={columnOrder} strategy={horizontalListSortingStrategy}>
                <table className="system-table w-full min-w-[800px]">
                  <thead>
                    <tr className="bg-surface-alt border-b border-line">
                      {isAdmin && (
                        <th className="w-10 px-3 py-2">
                          <input
                            type="checkbox"
                            className="h-4 w-4"
                            checked={allVisibleSelected}
                            onChange={toggleSelectPage}
                            aria-label={t('customerBatch.selectPage')}
                            data-testid="customer-select-page"
                          />
                        </th>
                      )}
                      {orderedColumns.map((col) => (
                        <SortableColumnHeader
                          key={col.id}
                          col={col}
                          sortKey={sortKey}
                          sortDir={sortDir}
                          onSort={handleSort}
                          partnerView={partnerView}
                        />
                      ))}
                    </tr>
                  </thead>
                  <tbody inert={loading} className={`divide-y t-divide ${loading ? 'opacity-40' : ''}`}>
                    {customers.map((c) => (
                      <tr
                        key={c.id}
                        data-testid={`customer-row-${c.id}`}
                        className="h-10 hover:bg-surface-hover transition-colors group cursor-pointer"
                        onClick={() => setDetailCustomerId(c.id)}
                      >
                        {isAdmin && (
                          <td className="w-10 px-3 py-0" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              className="h-4 w-4"
                              checked={selectedIds.has(c.id)}
                              onChange={() => toggleSelected(c.id)}
                              aria-label={t('customerBatch.selectRow', { name: c.name })}
                              data-testid={`customer-select-${c.id}`}
                            />
                          </td>
                        )}
                        {orderedColumns.map((col) => (
                          <td
                            key={col.id}
                            /* 1 行 40px（裁定 170）: どの格も折り返さない。小図だけ上下 2px */
                            className={`px-3 whitespace-nowrap ${col.id === 'photo' ? '!px-2 py-0.5' : 'py-0'} ${col.id === 'features' ? 'text-xs text-content-secondary truncate max-w-[200px]' : ''}`}
                          >
                            {col.id === 'photo' && (
                              <CustomerListIdThumbCell name={c.name} view={idThumbs.viewFor(c)}
                                onOpen={(record) => setIdZoom({ record, name: c.name })} />
                            )}
                            {col.id === 'dataStatus' && <CustomerDataStatusMarks status={c.dataStatus} />}
                            {/* 档案と違う車号を出している行は押しても直さない（直すのは档案の車で、押した車と食い違う）。行の押下＝詳細のまま */}
                            {col.id === 'plateNo' && plateAsSearched(c) !== c && (
                              <div className="flex items-center"><PlateLine customer={plateAsSearched(c)} /></div>
                            )}
                            {col.id === 'plateNo' && plateAsSearched(c) === c && (
                              /* 幅は列 200px の中身に固定: 「+N」の縦が揃い、長い地名は PlateLine が先に省く（裁定 192） */
                              <div role="presentation" className="relative flex w-[176px] items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                <div
                                  role="button"
                                  tabIndex={0}
                                  data-plate-edit={c.id}
                                  onClick={(e) => openInlinePlate(c, e)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      openInlinePlate(c, e);
                                    }
                                  }}
                                  title={t('customerManagement.action.editPlate')}
                                  className="system-action system-action--inline flex min-w-0 items-center rounded px-1 -mx-1 hover:bg-surface-alt"
                                >
                                  {/* 一覧は 1 行の字（款 2 の板は詳細・編集で）。釦の背丈が字より高いので上下の真ん中へ */}
                                  <PlateLine customer={c} />
                                </div>
                                {otherCarCount(c) > 0 && (
                                  <button
                                    type="button"
                                    data-menu-trigger
                                    aria-haspopup="menu"
                                    aria-expanded={menu?.kind === 'cars' && menu.customer?.id === c.id}
                                    aria-label={t('customerManagement.list.moreCars', { name: c.name, n: otherCarCount(c) })}
                                    data-testid={`customer-more-cars-${c.id}`}
                                    onClick={(e) => openMenu('cars', e, c)}
                                    className="system-action system-action--inline ml-auto inline-flex h-6 min-w-[32px] shrink-0 items-center justify-center rounded-full border border-line bg-surface-card px-1.5 text-xs font-bold tabular-nums text-blue-600 hover:bg-surface-hover dark:text-blue-400"
                                  >
                                    +{otherCarCount(c)}
                                  </button>
                                )}
                                {/* inline plate editor rendered as fixed portal below */}
                              </div>
                            )}
                            {col.id === 'name' && (
                              <span className="flex min-w-0 items-center" data-testid={`customer-name-${c.id}`}>
                                {/* 名前は約 16 字で省略（全文は hover）。かなは後ろに灰の小字 */}
                                <span className="truncate max-w-[16em] font-medium text-content" title={c.nameKana ? `${c.name}（${c.nameKana}）` : c.name}>
                                  {c.name}
                                </span>
                                {c.nameKana && (
                                  <span className="system-caption ml-1.5 truncate max-w-[10em] text-[11px] text-content-tertiary">{c.nameKana}</span>
                                )}
                                <NameChips chips={customerNameChips(c, { monthlyTerms: monthlyTermsText(c) })} />
                              </span>
                            )}
                            {col.id === 'region' &&
                              (readPlateRegion(plateAsSearched(c)) ? (
                                <span className="system-caption inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium accent-emerald-bg accent-emerald border accent-emerald-border">
                                  {readPlateRegion(plateAsSearched(c))}
                                </span>
                              ) : (
                                <span className="text-content-tertiary">-</span>
                              ))}
                            {col.id === 'invoiceRegistration' &&
                              (c.invoiceRegistration ? (
                                <span className="inline-flex items-center gap-1.5">
                                  {/* 等幅。桁がずれると T+13桁 を目で数えられない */}
                                  <span className="system-caption font-mono text-xs text-content-secondary">
                                    {c.invoiceRegistration}
                                  </span>
                                  <InvoiceVerificationBadge
                                    compact
                                    status={c.invoiceRegistrationStatus}
                                    verifiedAt={c.invoiceRegistrationVerifiedAt}
                                    source={c.invoiceRegistrationVerificationSource}
                                    customerKind={c.customerKind}
                                  />
                                </span>
                              ) : (
                                <span className="text-content-tertiary">-</span>
                              ))}
                            {col.id === 'createdAt' && (
                              <span className="text-sm text-content-secondary">
                                {c.createdAt ? c.createdAt.slice(0, 10).replace(/-/g, '/') : '-'}
                              </span>
                            )}
                            {col.id === 'lastTransactionAt' && (
                              <RecentCell label={recentLabel(c.lastTransactionAt)} date={c.lastTransactionAt} />
                            )}
                            {col.id === 'totalTransactions' && (
                              <span className="system-number text-sm text-right tabular-nums text-content-secondary block">
                                {c.totalTransactions ? c.totalTransactions.toLocaleString(locale) : '—'}
                              </span>
                            )}
                            {col.id === 'totalAmount' && (
                              <span className="system-number text-sm text-right tabular-nums font-medium text-content block">
                                {c.totalAmount ? `¥${Number(c.totalAmount).toLocaleString()}` : '—'}
                              </span>
                            )}
                            {/* 取引区分（F8-B2）— 「すべて」ビューでだけ方向が見える */}
                            {col.id === 'partnerType' && (
                              c.isSalesPartner ? (
                                <span className="system-caption px-1.5 py-0.5 rounded text-[10px] font-bold accent-orange-bg accent-orange">
                                  {t('customerManagement.partnerType.sale')}
                                </span>
                              ) : (
                                <span className="system-caption text-[10px] text-content-tertiary">{t('customerManagement.partnerType.purchaseShort')}</span>
                              )
                            )}
                            {col.id === 'purchaseTerms' && (
                              c.defaultPaymentMethod ? (
                                <span className="system-caption text-xs text-content-secondary">
                                  <span className="font-semibold text-content">
                                    {t(`customerManagement.payment.${c.defaultPaymentMethod.toLowerCase()}` as TranslationKey)}
                                  </span>
                                  {monthlyTermsText(c) && (
                                    <span className="ml-1.5 text-[11px] text-content-tertiary">{monthlyTermsText(c)}</span>
                                  )}
                                </span>
                              ) : (
                                <span className="system-caption text-xs text-content-tertiary">{t('customerManagement.value.unset')}</span>
                              )
                            )}
                            {/* 本人確認書類の控え。**赤は「欠陥」の色**（配色宪法 §5 の例外）—
                                法定の控えが無いのは注意ではなく欠けている状態なので、
                                同じ行の他のチップより強く出す */}
                            {col.id === 'idDocument' && (
                              c.idDocumentCopied ? (
                                <span
                                  className="system-caption px-1.5 py-0.5 rounded text-[10px] font-bold accent-green-bg accent-green"
                                  title={formatIdDocumentDate(c.idDocumentCopiedAt)}
                                >
                                  {t('idDoc.cell.copied')}
                                </span>
                              ) : (
                                <span
                                  className="system-caption px-1.5 py-0.5 rounded text-[10px] font-bold accent-red-bg accent-red border accent-red-border"
                                  title={t('idDoc.badge.missing')}
                                >
                                  {t('idDoc.cell.missing')}
                                </span>
                              )
                            )}
                            {/* 売掛の回収条件（F8-B2）— 売り先ビュー専用 */}
                            {col.id === 'salesTerms' && (
                              <span className="system-caption text-xs text-content-secondary whitespace-nowrap">
                                {formatSalesTermsDisplay(c.salesClosingDay, c.salesPaymentDay) ?? (
                                  <span className="text-content-tertiary">{t('customerManagement.value.unset')}</span>
                                )}
                              </span>
                            )}
                            {col.id === 'salesTaxRate' && (
                              <span className="system-caption system-number text-xs text-right tabular-nums text-content-secondary block">
                                {c.salesTaxRate != null
                                  ? `${Number(c.salesTaxRate)}%`
                                  : <span className="text-content-tertiary">{t('customerManagement.value.defaultTax')}</span>}
                              </span>
                            )}
                            {col.id === 'features' && (
                              <span title={c.features || ''}>{c.features || ''}</span>
                            )}
                            {col.id === 'actions' && (
                              /* いつも見える「⋯」（hover だけの釦は作らない・裁定 170）。中身は行の小窓 */
                              <div role="presentation" className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  data-menu-trigger
                                  aria-haspopup="menu"
                                  aria-expanded={menu?.kind === 'row' && menu.customer?.id === c.id}
                                  aria-label={t('customerManagement.list.rowMenu', { name: c.name })}
                                  data-testid={`customer-row-menu-${c.id}`}
                                  onClick={(e) => openMenu('row', e, c)}
                                  className="system-action inline-flex h-8 w-8 items-center justify-center rounded-lg text-lg leading-none text-content-secondary hover:bg-surface-alt hover:text-content"
                                >
                                  ⋯
                                </button>
                              </div>
                            )}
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
      </LoadGate>

      {/* ===== 浮いた小窓（列・頁頭⋯・行⋯）===== */}
      <FloatingMenu open={menu?.kind === 'columns'} anchor={menu?.anchor ?? null} token="customers:columnsMenu"
        onClose={closeMenu} label={t('customerManagement.list.columns.title')} testId="customer-columns-panel" width={260}>
        <p className="system-caption px-3 pb-1 pt-1.5 text-xs text-content-tertiary">{t('customerManagement.list.columns.title')}</p>
        {viewColumns.filter((col) => !FIXED_COLUMNS.includes(col.id)).map((col) => (
          <label key={col.id} className="system-action flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg px-3 text-sm text-content hover:bg-surface-hover">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={!hiddenColumns.includes(col.id)}
              onChange={() => toggleColumn(col.id)}
              data-testid={`customer-column-toggle-${col.id}`}
            />
            {partnerView === 'SALE' && col.salesLabelKey ? t(col.salesLabelKey) : t(col.labelKey)}
          </label>
        ))}
      </FloatingMenu>
      <FloatingMenu open={menu?.kind === 'page'} anchor={menu?.anchor ?? null} token="customers:pageMenu"
        onClose={closeMenu} label={t('customerManagement.list.pageMenu')} testId="customer-page-menu-panel">
        <MenuItem testId="customer-page-menu-csv" onClick={() => { closeMenu(); csvInputRef.current?.click(); }}>
          {t('customerManagement.action.csvImport')}
        </MenuItem>
        <MenuItem testId="customer-page-menu-nta" onClick={() => { closeMenu(); setNameReviewOpen(true); }}>
          {t('nta.review.open')}
        </MenuItem>
      </FloatingMenu>
      <FloatingMenu open={!!menuCarsCustomer} anchor={menu?.anchor ?? null} token="customers:carsMenu"
        onClose={closeMenu} label={menuCarsCustomer ? t('ui.customerSearch.car.panelTitle', { name: menuCarsCustomer.name, n: menuCarsCustomer.plateHistoryTotal ?? 0 }) : ''}
        testId="customer-cars-panel" width={360} alignLeft>
        {menuCarsCustomer && <CarHistoryList customer={menuCarsCustomer} />}
      </FloatingMenu>
      <FloatingMenu open={!!menuCustomer} anchor={menu?.anchor ?? null} token="customers:rowMenu"
        onClose={closeMenu} label={menuCustomer ? t('customerManagement.list.rowMenu', { name: menuCustomer.name }) : ''}
        testId="customer-row-menu-panel" width={220}>
        {menuCustomer && (<>
          <MenuItem testId="customer-row-detail" onClick={() => { closeMenu(); setDetailCustomerId(menuCustomer.id); }}>
            {t('customerManagement.action.detail')}
          </MenuItem>
          <MenuItem testId="customer-row-edit" onClick={() => { closeMenu(); handleEdit(menuCustomer); }}>
            {t('customerManagement.action.edit')}
          </MenuItem>
          <MenuItem testId="customer-row-open-slip" onClick={() => { closeMenu(); openSlipFor(menuCustomer); }}>
            {t('customerManagement.list.rowMenu.openSlip')}
          </MenuItem>
          {canMerge && (
            <MenuItem testId="customer-row-merge" onClick={() => { closeMenu(); setMergeTarget(menuCustomer); }}>
              {t('customerManagement.action.merge')}
            </MenuItem>
          )}
          {/* 隠す・削除は管理者だけ。操作員には灰でも出さない（裁定 170） */}
          {isAdmin && (
            <MenuItem testId={`customer-hide-${menuCustomer.id}`}
              onClick={() => { closeMenu(); setBatchAction({ action: hideActionFor(showHidden), ids: [menuCustomer.id], singleName: menuCustomer.name }); }}>
              {t(showHidden ? 'customerManagement.list.rowMenu.unhide' : 'customerManagement.list.rowMenu.hide')}
            </MenuItem>
          )}
          {isAdmin && (
            <MenuItem danger testId={`customer-delete-${menuCustomer.id}`} hint={t('customerManagement.list.rowMenu.deleteHint')}
              onClick={() => { closeMenu(); setBatchAction({ action: 'DELETE', ids: [menuCustomer.id], singleName: menuCustomer.name }); }}>
              {t('customerManagement.action.delete')}
            </MenuItem>
          )}
        </>)}
      </FloatingMenu>

      {/* ===== 車牌の編集（裁定 233: 細い枠をやめ車牌詳細と同じ大きい窓） ===== */}
      {inlinePlateId !== null && (
        <PlateDetailModal
          title={t('customerManagement.action.editPlate')}
          customerId={inlinePlateId}
          plateNoEditable
          initial={{ region: inlinePlate.region, plateClass: inlinePlate.plateClass, kana: inlinePlate.plateKana, plateNo: inlinePlate.plateNo }}
          saveLabel={t('customerManagement.action.save')}
          getAnchor={getInlinePlateAnchor}
          onCancel={closeInlinePlate}
          onSave={saveInlinePlate}
        />
      )}

      {/* ===== 編集モーダル（リデザイン: 車号優先 + PlateCard + 写真3枚） ===== */}
      {showModal && (
        <div
          role="presentation"
          className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
          onClick={(e) => { if (e.target === e.currentTarget) requestCloseEdit(); }}
          onKeyDown={(e) => {
            // 最前面の層だけが Escape を受け取る。免許証の弾窓も国税庁の picker も
            // この中の釦から開くので、帳簿を見ないと**同じ Escape で編集モーダルまで閉じ、
            // 打ちかけのフォームが消える**（どちらの弾窓も ui/Modal が自分で閉じる）。
            // ⚠️ ここに `!invoicePickerOpen` のような個別条件を並べ直さないこと —
            //     子部品が自分で足した層には原理的に届かない（layerStack の契約）。
            if (e.key === 'Escape' && topLayer() === 'customers:edit') requestCloseEdit();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t(editCustomer ? 'customerManagement.modal.editTitle' : 'customerManagement.modal.newTitle')}
            className="system-panel bg-surface-card rounded-2xl shadow-2xl w-full md:w-[880px] md:max-w-[calc(100vw-2rem)] mx-4 md:mx-0 overflow-hidden max-h-[90vh] flex flex-col"
          >
            {/* ヘッダー */}
            <div className="px-8 py-5 bg-surface-card border-b border-line shrink-0">
              <h3 className="text-xl font-bold text-content">{t(editCustomer ? 'customerManagement.modal.editTitle' : 'customerManagement.modal.newTitle')}</h3>
              <p className="system-note text-xs text-content-tertiary mt-1">{t('customerManagement.modal.orderHint')}</p>
            </div>

            {/* フォーム本体（スクロール可）—— 草稿 D（大王 2026-10-25 点頭）: 左に車番の見え方・特徴写真・証明書、
                右に本人資料。欄の部品（登録形式・車番の 4 格）は顧客詳細の編集と同じもの（customer/CustomerProfileFields） */}
            <div className="overflow-y-auto flex-1 p-6">
              <div className="grid grid-cols-1 gap-6 md:grid-cols-[264px_minmax(0,1fr)]">
                {/* ── 左: 車番の見え方・特徴写真・証明書 ── */}
                <div className="space-y-5" data-testid="customer-form-aside">
                  {/* 車番は打つ前から同じ大きさの面を出す（打つたびに下が動かない・裁定 111） */}
                  <div className="space-y-2">
                    <span className="system-caption block text-xs font-semibold text-content-secondary">{t('customerManagement.modal.platePreview')}</span>
                    <PlateCard
                      region={formData.region}
                      plateClass={formData.plateClass}
                      plateKana={formData.plateKana}
                      plateNo={formData.plateNo}
                      size="lg"
                    />
                  </div>
                  {/* ── Section 4: 写真（新規/編集とも利用可） ── */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <svg
                        className="w-4 h-4 text-content-secondary"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                        />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                      <span className="system-caption text-xs font-semibold text-content-secondary">{t('customerManagement.photo.title')}</span>
                    </div>
                    <p className="system-note text-[10px] text-content-tertiary">{t('customerManagement.photo.help')}</p>
                    <div className="grid grid-cols-3 gap-3">
                      {[0, 1, 2].map((slotIdx) => {
                        const photo = modalPhotos[slotIdx];
                        const labels = [t('customerManagement.photo.front'), t('customerManagement.photo.plate'), t('customerManagement.photo.other')];
                        return photo ? (
                          <div
                            key={slotIdx}
                            className="relative group aspect-[4/3] rounded-lg overflow-hidden border border-line"
                          >
                            <img
                              src={photo.startsWith('data:') ? photo : `data:image/jpeg;base64,${photo}`}
                              alt={labels[slotIdx]}
                              className="w-full h-full object-cover"
                            />
                            <button
                              onClick={() => handleModalPhotoDelete(slotIdx)}
                              className="system-action system-action--inline absolute top-1 right-1 w-6 h-6 bg-red-500 text-white rounded-full text-xs
            opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity flex items-center justify-center shadow"
                            >
                              &times;
                            </button>
                          </div>
                        ) : (
                          <button
                            key={slotIdx}
                            onClick={() => modalFileRef.current?.click()}
                            disabled={photoUploading}
                            className="system-action aspect-[4/3] rounded-lg border-2 border-dashed border-line flex flex-col items-center
           justify-center text-content-tertiary hover:border-blue-400 hover:text-blue-500 transition-colors"
                          >
                            {photoUploading ? (
                              <span className="w-5 h-5 border-2 border-line border-t-transparent rounded-full animate-spin" />
                            ) : (
                              <>
                                <svg
                                  className="w-7 h-7 mb-1"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                  strokeWidth={1.5}
                                >
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                                </svg>
                                <span className="system-caption text-[10px]">{labels[slotIdx]}</span>
                              </>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      ref={modalFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleModalPhotoUpload}
                    />
                  </div>
                  {/* ── Section 3.45: 免許証コピー ──
                      控えの登録は顧客が実在してからしかできない（画像の置き場が
                      `customer_id` 単位なので、作る前は入れる先が無い）。
                      新規のときは<b>その旨だけ言う</b> — 釦を出して押せないより親切 */}
                  <div className="space-y-2">
                    <span className="system-caption text-xs font-semibold text-content-secondary">{t('idDoc.modal.section')}</span>
                    {editCustomer ? (
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`system-caption px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            editCustomer.idDocumentCopied
                              ? 'accent-green-bg accent-green'
                              : 'accent-red-bg accent-red border accent-red-border'
                          }`}
                        >
                          {editCustomer.idDocumentCopied
                            ? t('idDoc.badge.copied', { date: formatIdDocumentDate(editCustomer.idDocumentCopiedAt) })
                            : t('idDoc.badge.missing')}
                        </span>
                      </div>
                    ) : (
                      <p className="system-note text-[11px] leading-snug text-content-tertiary">
                        {t('idDoc.modal.afterCreate')}
                      </p>
                    )}
                  </div>
                </div>

                {/* ── 右: 本人資料（顧客詳細の編集と同じ欄の順） ── */}
                <div className="space-y-5" data-testid="customer-form-main">
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="customer-management-kind" className="system-label block text-xs font-semibold text-content-secondary mb-1">{t('customerKind.label')}</label>
                      <CustomerKindField
                        view={resolveCustomerKind({ stored: formData.customerKind })}
                        editing
                        value={formData.customerKind}
                        disabled={saving}
                        selectId="customer-management-kind"
                        onKeyDown={() => {}}
                        onChange={(v) => setFormData((prev) => ({ ...prev, customerKind: v }))}
                      />
                    </div>
                    <div className="relative">
                      <label htmlFor="customer-management-f3" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                        {t('customerManagement.field.name')} <span className="text-red-500">*</span>
                      </label>
                      <input id="customer-management-f3"
                        type="text"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSave();
                          }
                        }}
                        className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                        placeholder={t('customerManagement.field.namePlaceholder')}
                      />
                      <SurnameSuggestPopover
                        hits={surnameHits}
                        onPick={(kanji, kana) =>
                          setFormData((prev) => ({ ...prev, name: kanji, nameKana: hiraganaToKatakana(kana) }))
                        }
                      />
                    </div>
                    <div>
                      <label htmlFor="customer-management-f2" className="system-label block text-xs font-semibold text-content-secondary mb-1">{t('customerManagement.field.nameKana')}</label>
                      <input id="customer-management-f2"
                        type="text"
                        value={formData.nameKana}
                        onChange={(e) => setFormData({ ...formData, nameKana: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSave();
                          }
                        }}
                        className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                        placeholder={t('customerManagement.field.nameKanaPlaceholder')}
                      />
                    </div>
                  </div>

                  {/* 車番（最優先・開いたら番号へ）。地名・分類・かなは格を押したときだけ下に選ぶ板を開く */}
                  <div className="space-y-2">
                    <span className="system-caption block text-xs font-semibold text-content-secondary">
                      {t('customerManagement.field.plateNumber')} <span className="text-red-500">*</span>
                      <span className="ml-2 font-normal text-content-tertiary">{t('customerManagement.field.fourDigitsRequired')}</span>
                    </span>
                    <PlateEditGrid
                      value={formData}
                      disabled={saving}
                      numberId="customer-management-plateno"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSave();
                        }
                      }}
                      onChange={(field, v) => setFormData((prev) => ({ ...prev, [field]: v }))}
                    />
                  </div>

                  {/* 住所・生年月日 — 本人確認書類から写す先。空欄で保存すればクリア
                    （`profileFieldsUpdate` を付けて送るのは handleSave 1 か所だけ） */}
                  {/* 免許証番号は**全桁を出す**（大王の裁定 2026-09-03）。
                    面ごとの控えの表示だけは伏せたまま（あちらは画像に紐づく読み取り結果） */}
                  {/* 郵便番号・電話（V111・便6）。税理士へ出す根拠 CSV が読む欄で、
                    受付で客が申告した電話もここへ埋まる（空欄のときだけ）。
                    入口が無いと、間違って入った番号を人が直せない */}
                  {/* 登録番号（インボイス）。ここに入口が無いと、新しい取引先の番号が
                    また顧客名の中へ書かれる（V35 で 901 件を名前から剥がした） */}
                  {/* 分割線 */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label htmlFor="customer-management-phone" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                        {t('idDoc.field.phone')}
                      </label>
                      <input id="customer-management-phone"
                        type="tel"
                        inputMode="tel"
                        value={formData.phone}
                        onChange={(e) => setFormData({ ...formData, phone: toHalfWidthNum(e.target.value) })}
                        className="system-field system-number w-full border rounded-lg px-3 py-2.5 text-sm tabular-nums     transition-all bg-surface-input border-line text-content"
                      />
                    </div>
                    <div>
                      <label htmlFor="customer-management-birthdate" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                        {t('idDoc.field.birthDate')}
                      </label>
                      <DateField id="customer-management-birthdate" birth full className="h-[42px] max-md:h-auto"
                        value={formData.birthDate}
                        onChange={v => setFormData(f => ({ ...f, birthDate: v }))} onErrorChange={setBirthDateTypo} />
                    </div>
                    <div>
                      <label htmlFor="customer-management-postalcode" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                        {t('idDoc.field.postalCode')}
                      </label>
                      <input id="customer-management-postalcode"
                        type="text"
                        inputMode="numeric"
                        value={formData.postalCode}
                        onChange={(e) => setFormData({ ...formData, postalCode: toHalfWidthNum(e.target.value) })}
                        className="system-field system-number w-full border rounded-lg px-3 py-2.5 text-sm tabular-nums     transition-all bg-surface-input border-line text-content"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label htmlFor="customer-management-address" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                        {t('idDoc.field.address')}
                      </label>
                      <input id="customer-management-address"
                        type="text"
                        value={formData.address}
                        onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                        className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                      />
                    </div>
                    <div>
                      <label htmlFor="customer-management-iddocno" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                        {t('idDoc.field.docNo')}
                      </label>
                      <input id="customer-management-iddocno"
                        type="text"
                        inputMode="numeric"
                        value={formData.idDocumentNo}
                        onChange={(e) => setFormData({ ...formData, idDocumentNo: toHalfWidthNum(e.target.value) })}
                        className="system-field system-number w-full border rounded-lg px-3 py-2.5 text-sm tabular-nums     transition-all bg-surface-input border-line text-content"
                        placeholder={t('idDoc.field.docNoHint')}
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="customer-management-invoice" className="system-label block text-xs font-semibold text-content-secondary mb-1">{t('customerManagement.field.invoice')}</label>
                    <div className="flex items-center gap-2">
                      <input id="customer-management-invoice"
                        type="text"
                        value={formData.invoiceRegistration}
                        onChange={(e) => {
                          setInvoiceVerification(null);
                          setFormData({ ...formData, invoiceRegistration: e.target.value });
                        }}
                        onBlur={(e) =>
                          // 打ち終わりに形だけ均す。検証と保存は「保存」ボタンの仕事
                          setFormData((prev) => ({
                            ...prev,
                            invoiceRegistration: normalizeInvoiceRegistration(e.target.value),
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                          e.preventDefault();
                          handleSave();
                        }}
                        className="system-field max-md:min-h-touch flex-1 min-w-0 border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                        placeholder="T1234567890123"
                      />
                      <button
                        type="button"
                        onClick={() => setInvoicePickerOpen(true)}
                        className="system-action max-md:min-h-touch shrink-0 px-3 py-2.5 rounded-lg border border-line text-xs text-content-secondary hover:border-blue-400 hover:text-blue-500 transition-colors"
                      >
                        {t('customerManagement.invoice.searchNta')}
                      </button>
                    </div>
                    <p className="system-note mt-1 text-xs text-content-tertiary">{t('customerManagement.invoice.printNote')}</p>
                    {formData.invoiceRegistration && (
                      <div className="mt-2">
                        <InvoiceVerificationBadge
                          status={invoiceVerification?.invoiceRegistrationStatus ?? editCustomer?.invoiceRegistrationStatus}
                          verifiedAt={invoiceVerification ? null : editCustomer?.invoiceRegistrationVerifiedAt}
                          source={invoiceVerification?.invoiceRegistrationVerificationSource
                            ?? editCustomer?.invoiceRegistrationVerificationSource}
                          customerKind={editCustomer?.customerKind}
                        />
                      </div>
                    )}
                  </div>

                  {/* 分割線 */}
                  <div className="border-t border-line" />

                  {/* ── Section 3: 特徴・備考 ── */}
                  <div>
                    <label htmlFor="customer-management-f1" className="system-label block text-xs font-semibold text-content-secondary mb-1">{t('customerManagement.field.features')}</label>
                    <textarea id="customer-management-f1"
                      value={formData.features}
                      onChange={(e) => setFormData({ ...formData, features: e.target.value })}
                      className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content resize-none"
                      placeholder={t('customerManagement.field.featuresPlaceholder')}
                      rows={2}
                    />
                  </div>

                  {/* 分割線 */}
                  <div className="border-t border-line" />

                  {/* ── Section 3.4: 取引区分（V19/M1）── */}
                  {/* 伝票の売買判定はここが既定になる。以前は顧客名のハードコード一覧との
                      完全一致で決めており、表記ゆれが全て仕入に落ちて 5.5 億円分の売りを
                      取りこぼしていた。名前ではなくこのフラグで決める。 */}
                  <div className="space-y-2">
                    <span className="system-caption text-xs font-semibold text-content-secondary">{t('customerManagement.partnerType.label')}</span>
                    <label className="system-choice flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.isSalesPartner}
                        onChange={(e) => setFormData({ ...formData, isSalesPartner: e.target.checked })}
                        className="mt-0.5 w-4 h-4 shrink-0 rounded border-line text-orange-500 focus:ring-2 focus:ring-orange-500"
                      />
                      <span className="text-sm text-content">
                        {t('customerManagement.partnerType.saleCheckbox')}
                        <span className="system-caption block text-[11px] leading-snug text-content-tertiary">
                          {t('customerManagement.partnerType.saleHelp')}
                        </span>
                      </span>
                    </label>
                  </div>

                  {/* 分割線 */}
                  <div className="border-t border-line" />

                  {/* ── Section 3.5: 支払条件 ── */}
                  <div className="space-y-2">
                    <span className="system-caption text-xs font-semibold text-content-secondary">{t('customerManagement.payment.purchaseTitle')}</span>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="customer-management-pm" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                          {t('customerManagement.field.defaultPaymentMethod')}
                        </label>
                        <SelectField
                          id="customer-management-pm"
                          value={formData.defaultPaymentMethod}
                          onChange={(e) => {
                            const method = e.target.value as '' | 'CASH' | 'MONTHLY' | 'TRANSFER';
                            // 月結の標準は「月末締め・翌月1日に一括支払」（オーナー運用 2026-08-02）。
                            // 締日・支払日が空のままだと期日が「伝票日+30日」に落ち、
                            // 相手ごとにバラバラの期日になって支払予定表が一括で使えなくなる。
                            const needsDefaults =
                              method === 'MONTHLY' && !formData.closingDay && !formData.paymentDay;
                            setFormData({
                              ...formData,
                              defaultPaymentMethod: method,
                              ...(needsDefaults ? { closingDay: '31', paymentDay: '1' } : {}),
                            });
                          }}
                          className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                        >
                          <option value="">{t('customerManagement.value.unset')}</option>
                          <option value="CASH">{t('customerManagement.payment.cash')}</option>
                          <option value="MONTHLY">{t('customerManagement.payment.monthly')}</option>
                          <option value="TRANSFER">{t('customerManagement.payment.transfer')}</option>
                        </SelectField>
                      </div>
                      <div>
                        <label htmlFor="customer-management-closing" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                          {t('customerManagement.field.closingDay')}
                        </label>
                        <input
                          id="customer-management-closing"
                          type="text"
                          inputMode="numeric"
                          value={formData.closingDay}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              closingDay: toHalfWidthNum(e.target.value).replace(/[^0-9]/g, '').slice(0, 2),
                            })
                          }
                          className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                          placeholder="1〜31"
                        />
                      </div>
                      <div>
                        <label htmlFor="customer-management-payday" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                          {t('customerManagement.field.paymentDay')}
                        </label>
                        <input
                          id="customer-management-payday"
                          type="text"
                          inputMode="numeric"
                          value={formData.paymentDay}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              paymentDay: toHalfWidthNum(e.target.value).replace(/[^0-9]/g, '').slice(0, 2),
                            })
                          }
                          className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                          placeholder="1〜31"
                        />
                        <p className="system-note text-[10px] text-content-tertiary mt-1">{t('customerManagement.value.31MonthEnd')}</p>
                      </div>
                    </div>
                    {formData.defaultPaymentMethod === 'MONTHLY' && (
                      <p className="system-note text-[11px] text-content-tertiary">
                        {formData.closingDay === '31' && formData.paymentDay === '1'
                          ? t('customerManagement.payment.monthlyStandard')
                          : t('customerManagement.payment.monthlyWarning')}
                      </p>
                    )}
                  </div>

                  {/* 分割線 */}
                  <div className="border-t border-line" />

                  {/* ── Section 3.6: 販売条件（売掛）── F8-B2
                      仕入側の締日/支払日は「うちが相手にいつ払うか」。こちらは逆向きで
                      「相手がうちにいつ払うか」。既買既売の相手（西田工業など）は両側の
                      条件が違うので列を分けている。常に描画し、売り先でなければ畳む
                      （隠すと後からフラグを立てた相手の入口が消える）。 */}
                  <details className="group" open={formData.isSalesPartner}>
                    <summary className="flex items-center gap-1.5 cursor-pointer select-none list-none">
                      <svg className="w-3 h-3 text-content-tertiary transition-transform group-open:rotate-90" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                      </svg>
                      <span className="system-caption text-xs font-semibold text-content-secondary">{t('customerManagement.payment.saleTitle')}</span>
                      {!formData.isSalesPartner && (
                        <span className="system-caption text-[10px] text-content-tertiary">{t('customerManagement.payment.saleDisabledHint')}</span>
                      )}
                    </summary>
                    <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="cm-sales-closing" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                          {t('customerManagement.field.closingDay')}
                        </label>
                        <input
                          id="cm-sales-closing"
                          type="text"
                          inputMode="numeric"
                          value={formData.salesClosingDay}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              salesClosingDay: toHalfWidthNum(e.target.value).replace(/[^0-9]/g, '').slice(0, 2),
                            })
                          }
                          className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                          placeholder="1〜31"
                        />
                      </div>
                      <div>
                        <label htmlFor="cm-sales-payday" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                          {t('customerManagement.field.salesPaymentDay')}
                        </label>
                        <input
                          id="cm-sales-payday"
                          type="text"
                          inputMode="numeric"
                          value={formData.salesPaymentDay}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              salesPaymentDay: toHalfWidthNum(e.target.value).replace(/[^0-9]/g, '').slice(0, 2),
                            })
                          }
                          className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                          placeholder="1〜31"
                        />
                        <p className="system-note text-[10px] text-content-tertiary mt-1">{t('customerManagement.value.31MonthEnd')}</p>
                      </div>
                      <div>
                        <label htmlFor="cm-sales-taxrate" className="system-label block text-xs font-semibold text-content-secondary mb-1">
                          {t('customerManagement.field.salesTaxRate')}
                        </label>
                        <input
                          id="cm-sales-taxrate"
                          type="text"
                          inputMode="decimal"
                          value={formData.salesTaxRate}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              salesTaxRate: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, '').slice(0, 5),
                            })
                          }
                          className="system-field w-full border rounded-lg px-3 py-2.5 text-sm     transition-all bg-surface-input border-line text-content"
                          placeholder={t('customerManagement.field.salesTaxPlaceholder')}
                        />
                      </div>
                    </div>
                    {formatSalesTermsDisplay(
                      formData.salesClosingDay ? Number(formData.salesClosingDay) : null,
                      formData.salesPaymentDay ? Number(formData.salesPaymentDay) : null
                    ) && (
                      <p className="system-note text-[11px] text-content-tertiary mt-2">
                        {t('customerManagement.payment.saleSchedule')} {' '}
                        <span className="font-medium accent-orange">
                          {formatSalesTermsDisplay(
                            Number(formData.salesClosingDay),
                            Number(formData.salesPaymentDay)
                          )}
                        </span>
                      </p>
                    )}
                  </details>
                </div>
              </div>
            </div>

            {/* フッター */}
            <div className="px-6 py-4 border-t border-line flex justify-end gap-3 shrink-0">
              <Button
                variant="secondary"
                onClick={() => requestCloseEdit()}
                className="px-5 py-2.5 text-sm bg-transparent text-content-secondary"
              >
                {t('customerManagement.action.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={handleSave}
                disabled={saving || !!birthDateTypo}
                className="px-5 py-2.5 text-sm shadow-sm"
              >
                {saving ? (
                  t('customerManagement.action.saving')
                ) : (
                  <>
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2.5}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    {t('customerManagement.action.save')}
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ===== 一括操作の帯（選んだ人がいるときだけ・ADMIN） ===== */}
      {isAdmin && visibleSelectedIds.length > 0 && !batchAction && (
        <div
          className="fixed inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:bottom-4 z-30 mx-auto flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 rounded-xl bg-gray-900 px-4 py-2.5 text-white shadow-lg"
          role="toolbar"
          aria-label={t('customerBatch.bar.selected', { count: visibleSelectedIds.length.toLocaleString(locale) })}
          data-testid="customer-bulk-bar"
        >
          <span className="text-sm font-bold">{t('customerBatch.bar.selected', { count: visibleSelectedIds.length.toLocaleString(locale) })}</span>
          <button type="button" className="system-action min-h-touch md:min-h-[36px] rounded-lg px-3 text-sm text-gray-200 hover:bg-white/10" onClick={() => setSelectedIds(new Set())}>
            {t('customerBatch.bar.clear')}
          </button>
          <button
            type="button"
            className="system-action min-h-touch md:min-h-[36px] rounded-lg bg-white px-3 text-sm font-bold text-gray-900 hover:bg-gray-100"
            onClick={() => setBatchAction({ action: hideActionFor(showHidden), ids: visibleSelectedIds })}
            data-testid="customer-bulk-hide"
          >
            {t(`customerBatch.bar.${hideActionFor(showHidden)}`, { count: visibleSelectedIds.length.toLocaleString(locale) })}
          </button>
          <button
            type="button"
            className="system-action min-h-touch md:min-h-[36px] rounded-lg border border-red-400 px-3 text-sm font-bold text-red-200 hover:bg-red-500/20"
            onClick={() => setBatchAction({ action: 'DELETE', ids: visibleSelectedIds })}
            data-testid="customer-bulk-delete"
          >
            {t('customerBatch.bar.delete')}
          </button>
        </div>
      )}
      {batchAction && (
        <CustomerBatchActionDialog
          key={`${batchAction.action}:${batchAction.ids.join(',')}`}
          action={batchAction.action}
          ids={batchAction.ids}
          singleName={batchAction.singleName}
          onClose={() => setBatchAction(null)}
          onDone={handleBatchDone}
          onHideInstead={showHidden ? undefined : (ids) => setBatchAction({ action: 'HIDE', ids })}
        />
      )}

      {/* 未保存の確認。⚠️ 編集モーダルの**外側の兄弟**として描く —— 中に入れると
          覆いの `onClick`（背景クリックで閉じる）と `onKeyDown`（Escape）が
          確認の上でも走り、「編集を続ける」を選んだ打鍵でフォームごと閉じる。 */}
      {importConfirmDialog}
      <ConfirmDialog
        open={editCloseConfirm}
        title={t('customerQuantity.discardTitle')}
        message={t('customerQuantity.discardMessage', {
          name: formData.name || editCustomer?.name || t('customerManagement.modal.newTitle'),
        })}
        confirmText={t('customerQuantity.discard')}
        cancelText={t('customerQuantity.keepEditing')}
        variant="warning"
        onCancel={() => setEditCloseConfirm(false)}
        onConfirm={discardEdit}
      />

      {/* ===== 国税庁で法人を探す（編集モーダルの登録番号欄から開く）=====
          ⚠️ 編集モーダルの**外側の兄弟**として描く。あのモーダルは覆いの `onKeyDown` で
          Escape を処理するので、内側に入れると picker の Escape が浮上して
          **番号を探すのをやめただけでフォームごと閉じる**（入力が全部消える）。
          外に置けば picker の Escape は picker 自身の ui/Modal だけが受ける。 */}
      {invoicePickerOpen && (
        <InvoiceRegistrationPicker
          initialName={formData.name}
          currentValue={formData.invoiceRegistration || undefined}
          currentAddress={formData.address ?? ''}
          onClose={() => setInvoicePickerOpen(false)}
          onPick={(registrationNumber, meta) => {
            setInvoicePickerOpen(false);
            setInvoiceVerification(meta.verification);
            // フォームの流儀に従い、入れるだけ。書き込むのは「保存」ボタン
            setFormData((prev) => ({
              ...prev,
              invoiceRegistration: registrationNumber,
              // 正式名（国税庁）・旧番号を外した名前・本店所在地 —— 勾を付けたものだけ（BOARD #55/#61）
              ...customerPatchFromPick(meta),
            }));
          }}
        />
      )}

      {nameReviewOpen && <CompanyNameReviewDialog onClose={() => setNameReviewOpen(false)} />}

      {/* ===== 顧客統合ウィザード ===== */}
      {mergeTarget !== null && (
        <CustomerMergeWizard
          initialTarget={mergeTarget}
          onClose={() => setMergeTarget(null)}
          onMerged={() => {
            setMergeTarget(null);
            setRefreshTick((t) => t + 1);
          }}
        />
      )}
      </div>
      )}

      {/* ===== 一覧の証明書の拡大（監査付きの原図 1 枚） ===== */}
      {idZoom && (
        <CustomerListIdZoom
          record={idZoom.record}
          name={idZoom.name}
          onClose={() => setIdZoom(null)}
          onOpenDetail={(id) => { setIdZoom(null); setDetailCustomerId(id); }}
        />
      )}

      {/* ===== 顧客詳細モーダル ===== */}
      {detailCustomerId !== null && (
        <CustomerDetailModal
          closeRequestRef={detailCloseRequest}
          customerId={detailCustomerId}
          // 上の `useLayer('customers:detail', …)` と<b>同じトークン</b>
          layerToken="customers:detail"
          // 2026-09-05裁定：顧客管理・取引履歴・売掛金で両ロールが監査付き閲覧。
          allowIdDocumentImages
          onClose={() => setDetailCustomerId(null)}
          onCustomerUpdated={(updated) => {
            setCustomers((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
            // 「資料の状態」の印・人数は後端が一覧の取得時に計算する。補った客が「電話なし」等の
            // 絞り込みに残り続けないよう、修正のたびに同じ条件で取り直す
            setRefreshTick((n) => n + 1);
          }}
          onIdDocumentsChanged={() => {
            // 表を読み直した顧客は枚数が同じでも小図が替わる —— 控えを捨ててから取り直す
            invalidateCustomerIdThumbs(detailCustomerId ?? undefined);
            setRefreshTick((n) => n + 1);
          }}
          // 一覧の行の「資料の状態」をそのまま人物カードへ（判定は後端・ここではし直さない）
          dataStatus={detailRow?.dataStatus}
          // 見出しの 統合・隠す・⋯削除（客户页改版 ⑦）。出すかどうかは一覧の行の釦と同じ権限で決める
          hostActions={detailRow ? {
            merge: canMerge ? () => setMergeTarget(detailRow) : undefined,
            hide: isAdmin ? {
              label: t(showHidden ? 'customerDetail.unhide' : 'customerDetail.hide'),
              run: () => setBatchAction({ action: hideActionFor(showHidden), ids: [detailRow.id] }),
            } : undefined,
            remove: isAdmin ? () => setBatchAction({ action: 'DELETE', ids: [detailRow.id], singleName: detailRow.name }) : undefined,
          } : undefined}
        />
      )}
    </div>
  );
}

