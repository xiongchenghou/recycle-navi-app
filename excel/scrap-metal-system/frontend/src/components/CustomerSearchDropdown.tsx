// a11y: 残存する jsx-a11y 警告は意図的に許容 — 候補リストは入力フォーカスを維持する mousedown ベースの独自コンボボックス実装のため、div クリックの機械的変換は挙動を壊すリスクがある。
import { useState, useRef, useCallback, useEffect, useLayoutEffect, useImperativeHandle, forwardRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { placeAnchoredPopup } from '../utils/anchoredPopup';
import { VIEWPORT_MARGIN } from '../utils/viewportFit';
import type { Customer, CustomerContact, CustomerMergeResult, PlateHistoryCar } from '../types';
import { parsePhotos, compressImage, serializePhotos } from '../utils/imageCompress';
import { customerApi } from '../api/customers';
import {
  draftFromCustomer, identityDirty, identityPayloads, normalizePlateNoDraft,
  parseCustomerIdentityConflict, plateMismatch, plateNoDraftValid,
  type ConflictRival, type IdentityDraft,
} from '../utils/customerConflict';
import { toast } from 'sonner';
import { partitionCustomerPlateDetails, type CustomerPlateFilter } from '../utils/customerPlateFilter';
import { customerIsSellTarget } from '../utils/slipTypeGuard';
import MiniRegionPicker from './MiniRegionPicker';
import ClassNumPad from './ClassNumPad';
import KanaPicker from './KanaPicker';
import { formatPlateNo } from './PlateCard';
import CandidatePlateSlot from './customer/CandidatePlateHistory';
import type { CarFacts } from '../utils/candidateNewCar';
import { isTypedZeroPlate, normalizePlateNo } from '../utils/currentVisitVehicle';
import PlateDetailModal from './PlateDetailModal';
import { candidateMatchesText, candidateTextTokens } from '../utils/candidateTextFilter';
import { effectivePlateFilter, platePatchFrom, splitCandidateQuery, stripPlateTokens } from '../utils/candidatePlateQuery';
import { boostCustomers, isSalesModeWithoutPartner } from '../utils/customerBoost';
import { getApiErrorMessage } from '../api/client';
import FuriganaText from './FuriganaText';
import YardPlatePeek from './yard/YardPlatePeek';
import type { CameraMark } from '../utils/yardArrival';
import { useI18n } from '../i18n/useI18n';
import { useCustomerHistoryPanelStore } from '../stores/useCustomerHistoryPanelStore';
import { customerHistoryTriggerProps } from './customerHistoryTrigger';
import CustomerCandidateRow from './customer/CustomerCandidateRow';
import CustomerDetailModal from './CustomerDetailModal';
import CustomerMergeWizard from './customer/CustomerMergeWizard';
import { likelySamePersonPartners, surnameExpands } from '../utils/candidateSamePerson';
import { canUseMergeWizard } from '../utils/customerMerge';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayer } from '../hooks/useLayer';
import ReservedSlot from './ui/ReservedSlot';
import { CandidateThumbStore } from './customer/candidateThumbCache';
import { deleteConfirmNotice, deleteWarningKey, type DeleteConfirmPreview } from '../utils/customerBatchAction';

/**
 * 候補だけの読み取り表示。旧地名を正式四項目の登録済判定へ混ぜない。
 * 🔴 見た目は記入済み客区 A 版「名片式」の車牌（大王 10-11 選定）の縮小版 —— 白地・緑の縁・ネジ 2 つ、
 * 上段に地名＋分類番号、下段にかな＋車号（大王 10-11「车牌设计的不好看，要改…漂亮点」）。
 * 欠けた項目は<b>車牌の上に薄い字で空き枠として</b>見せ（どこが足りないかは選ぶ前に判る）、下は短い札 1 つ
 * （登録済＝緑／未登録・要確認＝琥珀）。項目ごとの文は読み上げ用に残す（列は 130px しか無い）。
 */
function CandidatePlateCard({ customer, action }: { customer: Customer; action?: ReactNode }) {
  const { t } = useI18n();
  const fields = [
    { key: 'plateRegion', label: 'ui.customerSearch.plate.region', value: customer.plateRegion },
    { key: 'plateClass', label: 'ui.customerSearch.plate.class', value: customer.plateClass },
    { key: 'plateKana', label: 'ui.customerSearch.plate.kana', value: customer.plateKana },
    { key: 'plateNo', label: 'ui.customerSearch.plate.number', value: customer.plateNo },
  ] as const;
  const missing = fields.filter(field => !field.value?.trim());
  const legacyRegion = customer.region?.trim();
  const region = customer.plateRegion?.trim();
  const plateClass = customer.plateClass?.trim();
  const kana = customer.plateKana?.trim();
  const describe = (field: typeof fields[number]) => field.key === 'plateRegion' && legacyRegion
    ? t('ui.customerSearch.plate.legacyRegion', { region: legacyRegion })
    : t(field.value == null ? 'ui.customerSearch.plate.unknown' : 'ui.customerSearch.plate.missing', { field: t(field.label) });
  // 1 つでも「登録していない（空）」があれば未登録、取得していない（null）だけなら要確認 —— 取得していない物を未登録と断定しない
  const shortKey = missing.some(f => f.value != null && !(f.key === 'plateRegion' && legacyRegion))
    ? 'ui.customerSearch.plate.missingShort' : 'ui.customerSearch.plate.unknownShort';
  const hole = (label: 'ui.customerSearch.plate.region' | 'ui.customerSearch.plate.class' | 'ui.customerSearch.plate.kana') =>
    <span className="cand-plate__hole">{t(label)}</span>;
  const plateState = customer.plateNo?.trim() !== '0' && (missing.length === 0
    ? <span className="cand-plate__state cand-plate__state--ok" data-testid="candidate-plate-state">
      {t('ui.customerSearch.plate.registeredShort')}
      <span className="sr-only">{t('ui.customerSearch.plate.complete')}</span>
    </span>
    : <span className="cand-plate__state cand-plate__state--todo" data-testid="candidate-plate-state">
      {t(shortKey)}
      {missing.map(field => <span key={field.key} className="sr-only">{describe(field)}</span>)}
    </span>);
  return <span className={`cand-plate ${action ? 'cand-plate--foot' : ''}`} title={missing.length ? missing.map(describe).join(' / ') : undefined}>
    <span className="cand-plate__mount">
      <span className="cand-plate__plate" data-testid="candidate-plate-face">
        <span className="cand-plate__top">
          {region ? <span>{region}</span> : hole('ui.customerSearch.plate.region')}
          {plateClass ? <span>{plateClass}</span> : hole('ui.customerSearch.plate.class')}
        </span>
        <span className="cand-plate__bottom">
          {kana ? <span className="cand-plate__kana">{kana}</span> : hole('ui.customerSearch.plate.kana')}
          <strong className="cand-plate__no">{formatPlateNo(customer.plateNo || '')}</strong>
        </span>
      </span>
    </span>
    {action ? <span className="cand-foot">{plateState}{action}</span> : plateState}
  </span>;
}

export interface CustomerCandidateUpdateIntent { plateNoBefore?: string; }
export interface CustomerCandidateSelectionIntent {
  continueToCounter?: boolean; preserveVehicleDetails?: boolean;
  /** 候補で車を押して選んだ。本単の車を押した車で入れ替える（档案は変えない） */
  chosenCar?: boolean;
  /** 押した車が档案の車ではない（履歴の車）。車牌詳細の「完了」を档案へ書かない（裁定 204） */
  historyCar?: boolean;
  /** 「＋ 車を追加」で新しい車にした。元の車を控えて橙の一行を出す（無ければ null） */
  newCarFrom?: CarFacts | null;
  /** 車牌詳細を档案ではなく、この車号の伝票の履歴から入れた（「顧客台帳から」と出さない） */
  detailsFromSlip?: boolean;
  /** 操作員が候補の一覧から手で選んだ（SlipForm が付ける）。✕ で消した欄へ档案を戻す。自動の道には付けない */
  pickedFromCandidates?: boolean;
  /**
   * 車番の枠が空でも、档案や最近の伝票の車番を入れない（Q-29 の自動補完を止める）。「顔で探す」で選んだときだけ付ける:
   * 車を替えて来た方を探す機能なので、档案の車番を黙って入れると今日の車ではない（2026-11-24 本番・8888 の客で 88 が入った）。
   * 以前の車は「以前の車」の釦で操作員が押して入れる
   */
  keepEmptyPlate?: boolean;
  /** 法人の候補行で PC が選んだ司機（Q-21「この司機で署名へ」）。受付を出すときに iPad へ渡す */
  contact?: CustomerContact;
}

interface Props {
  /** Input anchor for the portalled list; omitted only by legacy standalone callers. */
  anchorRef?: RefObject<HTMLElement | null>;
  /** Hidden/locked forms must not leave an interactive portal on another order. */
  enabled?: boolean;
  onClose?: () => void;
  results: Customer[];
  /** Only number-search callers supply this visit's details; name search remains independent. */
  plateFilter?: CustomerPlateFilter;
  /**
   * 候補一覧の上の「車牌で絞る」で地名・分類番号・かなを変えたとき（大王 2026-10-13）。渡されたときだけ絞り込み欄を出す。
   * 値はこの伝票の車牌詳細そのもの（二度入れさせない）—— 親が伝票の pendingPlate* へ書く。
   */
  onPlateFilterChange?: (patch: { plateRegion?: string; plateClass?: string; plateKana?: string }) => void;
  /**
   * この伝票の車号が来場カメラの読みのままか（裁定 256〔仮番〕・D 稿 ①②）。peek があれば脚に「カメラ HH:mm の読み」、
   * detailFromCamera なら「車牌一致」の札を同じ席で青の「カメラ一致」へ（機械が読んだ・人はまだ確かめていない）
   */
  camera?: { peek: CameraMark | null; detailFromCamera: boolean } | null;
  /** 後端から返された検索の総件数（LIMIT前） */
  totalCount?: number | null;
  onSelect: (c: Customer, intent?: CustomerCandidateSelectionIntent) => void;
  onSelectAndContinue?: (c: Customer, intent?: CustomerCandidateSelectionIntent) => void;
  visible: boolean;
  loading: boolean;
  /** Only a successful empty search may offer registration. */
  empty?: boolean;
  error?: boolean;
  onRetry?: () => void;
  searchLabel?: string;
  onCustomerUpdated?: (updated: Customer, intent?: CustomerCandidateUpdateIntent) => void;
  onCustomerDeleted?: (id: number) => void;
  /** Notify parent when inline editing starts/stops (to prevent dropdown close) */
  onEditingChange?: (editing: boolean) => void;
  /** Show "＋ 新規顧客として登録" at the bottom of the dropdown */
  onNewCustomer?: () => void;
  /** 拼音から引いた名字候補。**親が算出する** — 親側は「候補があるか」で
   *  ドロップダウンを開くかどうかも決めるため、二重に計算させない */
  surnameHits?: readonly { kanji: string; kana: string; pinyin: string }[];
  /** 拼音候補を選んだとき。漢字とふりがなを渡す */
  onPickSurname?: (kanji: string, kana: string) => void;
  /** Current plate number — matching customer is boosted to the top */
  priorityPlateNo?: string;
  /**
   * 名前で探しているとき、車号欄に打ってある番号（大王裁定 2026-09-16 Q2・草図 S6）。
   * 候補の登録車号と違えば、選ぶ前に行の中で三択（登録を更新／今回だけ／登録のまま）を出す。
   * 空なら聞かない。車号側の候補には渡さない（打った番号で探しているので食い違いようがない）。
   */
  typedPlateNo?: string;
  /** Currently selected customer ID — this customer is always boosted to the very top */
  selectedCustomerId?: number | null;
  /** Called when user navigates up past the top of the dropdown (to return focus to parent input) */
  onExitTop?: () => void;
  /** Whether more pages are available from the backend */
  hasMore?: boolean;
  /** Called to load the next page from backend */
  onLoadMore?: () => void;
  /** Incremented on each new search (to distinguish from loadMore appends) */
  searchKey?: number;
  /** 車号前方一致が上限20件で打ち切られた（続きを入力すれば絞れる、と案内する） */
  truncated?: boolean;
  /**
   * 販売伝票を入力中か（F8-B1）。true のとき売り先を上位へ加重し、
   * 候補が仕入先だけなら注意帯を出す。候補を絞り込みはしない
   * （一回限りの売り先を選べなくなるため）。
   */
  salesMode?: boolean;
  /** 未選択の端末は null。テスト専用写しを正式受付で使えると予測しない。 */
  counterTestMode?: boolean | null;
  /**
   * 候補行の維護動作（履歴・編集・詳細・まとめる・削除・証件の氏名へ直す・車号登録の更新）を出すか。既定 true＝今の Web のまま。
   * false は「今この宿主では維護できない」ときだけ：Excel 加載項が<b>断網</b>で手元の名簿から候補を出すとき（API が届かない入口を出さない）。
   * 有网の Excel は Web と同じく true（大王 11-18「有网时和 Web 一样」）。「維護できない」理由の一言は宿主が出す。
   */
  maintenance?: boolean;
}

/** Keeps the existing candidate/editing DOM intact while escaping clipped form cards.
 * Escape and outside-click ownership deliberately stay with the existing customer editor. */
function CustomerDropdownLayer({
  anchorRef, panelRef, width, maxHeight, children, className, onClose, fillHeight = false,
  onSideChange, resizeSide,
}: {
  anchorRef?: RefObject<HTMLElement | null>;
  panelRef?: RefObject<HTMLDivElement | null>;
  width: number;
  maxHeight: number;
  children: ReactNode;
  className: string;
  onClose?: () => void;
  fillHeight?: boolean;
  onSideChange?: (side: 'top' | 'bottom') => void;
  resizeSide?: 'top' | 'bottom' | null;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = panelRef ?? ownRef;
  const [placement, setPlacement] = useState<ReturnType<typeof placeAnchoredPopup> | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const anchor = anchorRef?.current;
    const panel = ref.current;
    if (!anchor || !panel) return;
    const ancestors: HTMLElement[] = [];
    for (let parent = anchor.parentElement; parent; parent = parent.parentElement) ancestors.push(parent);
    let anchorVisible = true;
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      const visual = window.visualViewport;
      const viewport = {
        left: visual?.offsetLeft ?? 0, top: visual?.offsetTop ?? 0,
        width: visual?.width ?? window.innerWidth, height: visual?.height ?? window.innerHeight,
      };
      let left = viewport.left;
      let top = viewport.top;
      let right = left + viewport.width;
      let bottom = top + viewport.height;
      for (const parent of ancestors) {
        const style = getComputedStyle(parent);
        const bounds = parent.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(style.overflowX || style.overflow)) {
          left = Math.max(left, bounds.left);
          right = Math.min(right, bounds.right);
        }
        if (/(auto|scroll|hidden|clip)/.test(style.overflowY || style.overflow)) {
          top = Math.max(top, bounds.top);
          bottom = Math.min(bottom, bounds.bottom);
        }
      }
      if (rect.bottom <= top || rect.top >= bottom || rect.right <= left || rect.left >= right) {
        setPlacement(null);
        if (anchorVisible) closeRef.current?.();
        anchorVisible = false;
        return;
      }
      anchorVisible = true;
      const scroller = panel.querySelector<HTMLElement>('.customer-dropdown-scroll');
      const contentHeight = fillHeight ? maxHeight : (scroller?.scrollHeight ?? panel.scrollHeight)
        + panel.offsetHeight - panel.clientHeight;
      // Keep the grabbed edge under the pointer; changing wanted height must not flip the layer mid-drag.
      const resizeSpace = resizeSide === 'top'
        ? rect.top - 4 - viewport.top - VIEWPORT_MARGIN
        : viewport.top + viewport.height - VIEWPORT_MARGIN - rect.bottom - 4;
      const fittedMaxHeight = resizeSide ? Math.min(maxHeight, Math.max(0, resizeSpace)) : maxHeight;
      const next = placeAnchoredPopup({
        anchor: rect, viewport, width, maxHeight: fittedMaxHeight, height: contentHeight,
        preferredSide: resizeSide ?? 'bottom',
      });
      onSideChange?.(next.side);
      setPlacement(previous => previous && Object.keys(next).every(key =>
        previous[key as keyof typeof next] === next[key as keyof typeof next]
      ) ? previous : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    [panel, anchor, ...ancestors].forEach(element => observer?.observe(element));
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
    };
  }, [anchorRef, ref, width, maxHeight, fillHeight, onSideChange, resizeSide]);

  const layer = <div
    ref={ref}
    data-customer-dropdown-layer={anchorRef ? 'anchored' : 'inline'}
    data-placement={placement?.side}
    className={`${anchorRef ? 'entry-workspace' : 'absolute z-20 mt-1 max-w-full md:max-w-none'} ${className}`}
    style={anchorRef ? {
      position: 'fixed', zIndex: 40, boxSizing: 'border-box',
      left: placement?.left ?? 0, top: placement?.top ?? 0,
      width: placement?.width ?? width, maxHeight: placement?.maxHeight ?? maxHeight,
      height: fillHeight ? placement?.maxHeight ?? maxHeight : undefined,
      visibility: placement ? 'visible' : 'hidden',
    } : { width, maxHeight }}
  >{children}</div>;
  return anchorRef ? createPortal(layer, document.body) : layer;
}

function toSrc(photo: string) {
  return photo.startsWith('data:') ? photo : `data:image/jpeg;base64,${photo}`;
}

/** Imperative handle for keyboard navigation from parent */
export interface CustomerSearchDropdownHandle {
  navigateDown: () => void;
  /** Returns true if exited the top (caller should reclaim focus) */
  navigateUp: () => boolean;
  selectHighlighted: () => void;
  triggerNewCustomer: () => void;
  resetHighlight: () => void;
}

/** 顧客検索ドロップダウン（車号・顧客名共通） */
const CustomerSearchDropdown = forwardRef<CustomerSearchDropdownHandle, Props>(
  function CustomerSearchDropdown(
    {
      anchorRef,
      enabled = true,
      onClose,
      results,
      onPlateFilterChange,
      plateFilter,
      camera,
      totalCount,
      onSelect,
      onSelectAndContinue,
      visible,
      loading,
      empty = false,
      error = false,
      onRetry,
      searchLabel,
      onCustomerUpdated,
      onCustomerDeleted,
      onEditingChange,
      onNewCustomer,
      surnameHits,
      onPickSurname,
      priorityPlateNo,
      typedPlateNo,
      selectedCustomerId,
      onExitTop,
      hasMore,
      onLoadMore,
      searchKey,
      truncated,
      salesMode,
      counterTestMode,
      maintenance = true,
    },
    ref
  ) {
    const { t } = useI18n();
    // 候補行の実績を押すと開く「この客の全履歴」パネル（NewSlip が 1 つだけ持つ）
    const toggleCustomerHistory = useCustomerHistoryPanelStore((s) => s.toggleFor);
    // 候補一覧はパネルより後ろ（z-40 ＜ z-45）。開いたら畳んで道を譲る（大王裁定 2026-09-16）
    const yieldHistoryPanel = useCustomerHistoryPanelStore((s) => s.yieldToSearch);
    const [hoverPhotos, setHoverPhotos] = useState<{ photos: string[] } | null>(null);
    const hoverAnchorRef = useRef<HTMLElement | null>(null);
    const hoverTimer = useRef<number | null>(null);

    // Suppress pointer events during scrolling/data-load to prevent list jitter
    const [scrollLock, setScrollLock] = useState(false);
    const scrollLockTimer = useRef<number | null>(null);
    const extendScrollLock = useCallback((ms = 400) => {
      setScrollLock(true);
      if (scrollLockTimer.current) clearTimeout(scrollLockTimer.current);
      scrollLockTimer.current = window.setTimeout(() => setScrollLock(false), ms);
    }, []);

    // Text filter for narrowing results (client-side)
    const [textFilter, setTextFilter] = useState('');
    const textFilterRef = useRef<HTMLInputElement>(null);
    /** 欄の今の文字（確定で車牌の語を外した直後の blur が古い文字で二度書かないように） */
    const liveTextRef = useRef('');
    /** Escape で抜けるときは車牌を書かない */
    const skipBlurCommitRef = useRef(false);
    // IME 変換中（compositionstart〜end）。変換の空白・Enter で車牌を確定しない
    const composingRef = useRef(false);
    const plateFilterKey = JSON.stringify(plateFilter ?? null);

    // Keyboard navigation highlight: -1 = filter input, 0..surnameCount-1 = 拼音候補行,
    // surnameCount.. = customer row index(surnameOffset だけずらす。下の rows sync 参照)
    const [highlightIdx, setHighlightIdx] = useState<number | null>(null);
    const customerRowRefs = useRef<Map<number, HTMLElement>>(new Map());
    const statusActionRef = useRef<HTMLButtonElement>(null);

    // Reset filter, highlight, and display count on NEW search (not on loadMore append)
    useEffect(() => {
      setTextFilter('');
      liveTextRef.current = '';
    }, [searchKey]);
    // 🔴 車牌詳細が変わっても打った文字は消さない（車牌を確定しても名前の語は残す・大王 2026-11-08 D 稿 Mrdgkf9）
    useEffect(() => {
      setHighlightIdx(null);
      setDisplayCount(30);
    }, [searchKey, plateFilterKey]);

    // 拼音候補行が入れ替わったら highlight を捨てる — 索引の意味(surnameOffset)が
    // 変わるので、古い idx を持ち越すと違う行(または存在しない行)を指しかねない。
    useEffect(() => {
      setHighlightIdx(null);
    }, [surnameHits]);

    // Progressive loading: render in batches for performance
    const [displayCount, setDisplayCount] = useState(30);

    // Extend scroll lock when loaded data changes (loadMore append / displayCount bump)
    const prevResultsLen = useRef(results.length);
    useEffect(() => {
      if (results.length !== prevResultsLen.current) {
        prevResultsLen.current = results.length;
        extendScrollLock(500);
      }
    }, [results.length, extendScrollLock]);

    // 🔴 候補から直接: 顧客詳細（右から出す）・まとめる（合併向導・二人を入れた状態）（大王 2026-10-12 問答卡「照这个做」）
    //    開単ページを離れないので書きかけの伝票はそのまま。まとめるは管理員だけ（合併は取り消せない・後端も ADMIN）
    const [detailCustomer, setDetailCustomer] = useState<Customer | null>(null);
    const [mergePair, setMergePair] = useState<{ target: Customer; source: Customer } | null>(null);
    const canMerge = canUseMergeWizard(useAuthStore(s => s.role));
    useLayer('slip:customer-detail', detailCustomer !== null);
    useLayer('slip:customer-merge', mergePair !== null);
    // 車牌詳細が違う候補（別の車）を一時的に見せている絞り込み（キーが変われば自動で畳み直す）
    const [mismatchOpenFor, setMismatchOpenFor] = useState<string | null>(null);

    // Delete confirmation state
    const [deletingId, setDeletingId] = useState<number | null>(null);
    const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
    const pendingDeleteRef = useRef<number | null>(null);
    const [deleteError, setDeleteError] = useState<{ id: number; message: string } | null>(null);
    // 削除は止めない。確認行を開いたら下見（dryRun）で「一緒に消える物」を取り、予約枠に出すだけ（大王 2026-11-02
    // 「你可以提醒，但是不能让我无法删除」）。取れなくても削除釦はそのまま押せる
    const [deletePreview, setDeletePreview] = useState<DeleteConfirmPreview | null>(null);
    useEffect(() => {
      if (deletingId === null) return;
      let alive = true;
      Promise.resolve()
        .then(() => customerApi.batchAction('DELETE', [deletingId], true))
        .then(res => { if (alive) setDeletePreview({ id: deletingId, warnings: res.data.results[0]?.warnings ?? [] }); })
        .catch(() => { if (alive) setDeletePreview({ id: deletingId, warnings: null }); });
      return () => { alive = false; };
    }, [deletingId]);

    // 手機では行の意味を「この客を選ぶ」1 つに揃える（大王裁定 2026-08-16）。
    // matchMedia 購読なので回転にも追従する。

    // Resizable dropdown size (width + height)
    const [dropdownSize, setDropdownSize] = useState(() => {
      const saved = localStorage.getItem('customer-dropdown-size');
      if (saved) {
        try {
          const size = JSON.parse(saved) as { w?: unknown; h?: unknown };
          return {
            w: typeof size?.w === 'number' && Number.isFinite(size.w) && size.w > 0 ? size.w : 1040,
            h: typeof size?.h === 'number' && Number.isFinite(size.h) && size.h > 0 ? size.h : 360,
          };
        } catch {
          /* 破損データは無視 */
        }
      }
      return { w: 1040, h: 480 };
    });
    const sizeRef = useRef(dropdownSize);
    sizeRef.current = dropdownSize;
    const resizeRef = useRef<{
      startX: number;
      startY: number;
      startW: number;
      startH: number;
      dir: string;
    } | null>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const [dropdownSide, setDropdownSide] = useState<'top' | 'bottom'>('bottom');
    const [resizeSide, setResizeSide] = useState<'top' | 'bottom' | null>(null);

    const startResize = useCallback(
      (e: React.MouseEvent, dir: string) => {
        e.preventDefault();
        e.stopPropagation();
        resizeRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          startW: dropdownRef.current?.getBoundingClientRect().width || dropdownSize.w,
          startH: dropdownRef.current?.getBoundingClientRect().height || dropdownSize.h,
          dir,
        };
        setResizeSide(dropdownRef.current?.dataset.placement === 'top' ? 'top' : 'bottom');
        const cursorMap: Record<string, string> = {
          n: 'ns-resize',
          s: 'ns-resize',
          e: 'ew-resize',
          ne: 'nesw-resize',
          se: 'nwse-resize',
          sw: 'nesw-resize',
        };
        document.body.style.cursor = cursorMap[dir] || 'nwse-resize';
        document.body.style.userSelect = 'none';
      },
      [dropdownSize]
    );

    useEffect(() => {
      const handleMouseMove = (e: MouseEvent) => {
        if (!resizeRef.current) return;
        const { startX, startY, startW, startH, dir } = resizeRef.current;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const newSize = { ...sizeRef.current };
        if (dir.includes('s')) newSize.h = Math.max(200, startH + dy);
        if (dir.includes('n')) newSize.h = Math.max(200, startH - dy);
        if (dir.includes('e')) newSize.w = Math.max(480, startW + dx);
        if (dir.includes('w')) newSize.w = Math.max(480, startW - dx);
        setDropdownSize(newSize);
      };
      const handleMouseUp = () => {
        if (!resizeRef.current) return;
        resizeRef.current = null;
        setResizeSide(null);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        localStorage.setItem('customer-dropdown-size', JSON.stringify(sizeRef.current));
      };
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };
    }, []);

    // Detect overflow to show/hide resize handles
    const scrollRef = useRef<HTMLDivElement>(null);
    // 削除の確認行は候補行の下へ開く。最後の行だと一覧の下端で切れて「取消／删除」が半分しか見えなかった
    // （大王 2026-11-02 截图）。開いたとき・失敗文で伸びたときに、確認行が丸ごと見える所までだけ一覧を送る
    useEffect(() => {
      if (deletingId === null) return;
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-delete-confirm="${deletingId}"]`);
      el?.scrollIntoView?.({ block: 'nearest' });
    }, [deletingId, deleteError]);
    const [overflow, setOverflow] = useState({ x: false, y: false });
    const checkOverflow = useCallback(() => {
      const el = scrollRef.current;
      if (!el) return;
      setOverflow({
        y: el.scrollHeight > el.clientHeight + 2,
        x: el.scrollWidth > el.clientWidth + 2,
      });
    }, []);
    useEffect(() => {
      const el = scrollRef.current;
      if (!el) return;
      checkOverflow();
      const ro = new ResizeObserver(checkOverflow);
      ro.observe(el);
      const mo = new MutationObserver(checkOverflow);
      mo.observe(el, { childList: true, subtree: true });
      return () => {
        ro.disconnect();
        mo.disconnect();
      };
    }, [checkOverflow, visible, loading, enabled]);

    // Inline edit state
    const [editingId, setEditingId] = useState<number | null>(null);
    const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
    const [editFeatures, setEditFeatures] = useState('');
    const [editPhotos, setEditPhotos] = useState<string[]>([]);
    const [editPlate, setEditPlate] = useState({ region: '', cls: '', kana: '' });
    const [editPlateOpen, setEditPlateOpen] = useState(false);
    const editPlateButtonRef = useRef<HTMLButtonElement>(null);
    const getEditPlateAnchor = useCallback(() => editPlateButtonRef.current, []);
    const closeEditPlate = useCallback(() => {
      setEditPlateOpen(false);
      editPlateButtonRef.current?.focus();
    }, []);
    const fileRef = useRef<HTMLInputElement>(null);
    const featuresSaveTimer = useRef<number | null>(null);
    const editPanelRef = useRef<HTMLDivElement>(null);

    // ---- 顧客名・ふりがな・車号の就地訂正（大王裁定 2026-09-16 Q1〜Q3）----
    // 判断は utils/customerConflict.ts（純関数）にあり、ここは配線だけ。
    const [editIdentity, setEditIdentity] = useState<IdentityDraft>(draftFromCustomer(null));
    const editIdentityRef = useRef(editIdentity);
    editIdentityRef.current = editIdentity;
    const editingCustomerRef = useRef<Customer | null>(null);
    editingCustomerRef.current = editingCustomer;
    const [identityError, setIdentityError] = useState<{ text: string; rival: ConflictRival | null } | null>(null);
    /** 撞号などの詳細（別の客の情報・出口の釦）を浮かぶ小窓で開いているか。誤りが替われば閉じる */
    const [identityDetailOpen, setIdentityDetailOpen] = useState(false);
    useEffect(() => { setIdentityDetailOpen(false); }, [identityError]);
    const [identitySaved, setIdentitySaved] = useState<string | null>(null);
    const identitySavedTimer = useRef<number | null>(null);
    const identityBusyRef = useRef(false);

    // Notify parent SYNCHRONOUSLY via ref — useEffect is too slow for blur timing.
    const editingRef = useRef(false);
    const [previewOwner, setPreviewOwner] = useState<string | null>(null);
    // 同期で読む現在の保持者。state の updater の外で判断するため（updater に副作用を置かない）
    const previewOwnerRef = useRef<string | null>(null);
    const holdPreviewOpen = useCallback((owner: string, open: boolean, options?: { closeIfFocusLeft?: boolean }) => {
      setPreviewOwner(previous => open ? owner : previous === owner ? null : previous);
      // Modal focuses a body portal before the input's delayed blur completes.
      if (open) { previewOwnerRef.current = owner; editingRef.current = true; onEditingChange?.(true); return; }
      // 自分の保持だけを解く。別の保持者（新しい行・他のプレビュー）は残す
      if (previewOwnerRef.current !== owner) return;
      previewOwnerRef.current = null;
      if (!options?.closeIfFocusLeft) return;
      // 車号欄の blur は保持中に一度見送られているので、ここで閉じ直しを判断する（REQ06・F3）。
      // 焦点の移動が確定してから見る。他の保持・未保存の編集・行の三択があれば閉じない
      window.setTimeout(() => {
        if (previewOwnerRef.current !== null || editingIdRef.current !== null) return;
        const active = document.activeElement;
        if (active && (anchorRef?.current?.contains(active) || dropdownRef.current?.contains(active))) return;
        void requestDismissRef.current?.();
      }, 0);
    }, [onEditingChange, anchorRef]);
    useEffect(() => {
      const holdOpen = editingId !== null || previewOwner !== null;
      editingRef.current = holdOpen;
      onEditingChange?.(holdOpen);
    }, [editingId, previewOwner, onEditingChange]);

    const identityIsDirty = useCallback(() => {
      const base = editingCustomerRef.current;
      return base != null && identityDirty(base, editIdentityRef.current);
    }, []);

    const revertIdentityDraft = useCallback(() => {
      setEditIdentity(draftFromCustomer(editingCustomerRef.current));
      setIdentityError(null);
    }, []);

    /**
     * 名前と車号を<b>別々の PUT</b>で保存する（車号の PUT に name を載せると後端が改名と見なして
     * ふりがなを作り直す）。打鍵ごとには保存しない — 名前は唯一索引の一部、車号は 1 桁ずつ
     * 保存すると毎回別人の号に当たる。成功したら候補行と親（tab）へ書き戻し、草稿の基準も更新する。
     * 失敗（撞号 409・通信断）は面板の中に出して草稿を残す。閉じる／外す判断は呼び出し側。
     */
    const saveIdentity = useCallback(async (customerId: number): Promise<boolean> => {
      const base = editingCustomerRef.current;
      if (!base || base.id !== customerId) return true;
      const payloads = identityPayloads(base, editIdentityRef.current);
      if (!payloads.name && !payloads.plate) return true;
      if (payloads.name && !payloads.name.name) {
        setIdentityError({ text: t('ui.customerSearch.edit.nameRequired'), rival: null });
        return false;
      }
      if (payloads.plate && !plateNoDraftValid(payloads.plate.plateNo)) {
        // 面板では車号を空にできない（同名で車号なしの行と鍵がぶつかる）。消すなら顧客管理で
        setIdentityError({ text: t('ui.customerSearch.edit.plateNoRequired'), rival: null });
        return false;
      }
      if (identityBusyRef.current) return false;
      identityBusyRef.current = true;
      let current: Customer = base;
      try {
        if (payloads.name) {
          const res = await customerApi.update(customerId, payloads.name);
          current = { ...current, ...payloads.name, ...(res?.data ?? {}) };
        }
        if (payloads.plate) {
          const res = await customerApi.update(customerId, payloads.plate);
          current = { ...current, ...payloads.plate, ...(res?.data ?? {}) };
        }
      } catch (err) {
        const conflict = parseCustomerIdentityConflict(err);
        setIdentityError(conflict
          ? { text: conflict.message, rival: conflict.rival }
          : { text: getApiErrorMessage(err, t('ui.customerSearch.error.identitySaveFailed')), rival: null });
        return false;
      } finally {
        identityBusyRef.current = false;
      }
      setIdentityError(null);
      setEditingCustomer(current);
      editingCustomerRef.current = current;
      setEditIdentity(draftFromCustomer(current));
      if (payloads.plate) onCustomerUpdated?.(current, { plateNoBefore: base.plateNo });
      else onCustomerUpdated?.(current);
      const detail = payloads.plate ? `${base.plateNo || '—'} → ${payloads.plate.plateNo}` : (current.name ?? '');
      setIdentitySaved(t('ui.customerSearch.edit.identitySaved', { detail }));
      if (identitySavedTimer.current) clearTimeout(identitySavedTimer.current);
      identitySavedTimer.current = window.setTimeout(() => setIdentitySaved(null), 5000);
      return true;
    }, [onCustomerUpdated, t]);

    /** 撞号の出口「この客を選ぶ」= 相手を候補として選んだことにする（草稿は捨てる） */
    const selectRival = useCallback(async (rival: ConflictRival) => {
      try {
        const res = await customerApi.getById(rival.id);
        const picked = { ...(res?.data ?? {}), id: rival.id } as Customer;
        setIdentityError(null);
        setEditingId(null);
        setEditingCustomer(null);
        onSelect(picked);
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('ui.customerSearch.error.identitySaveFailed')));
      }
    }, [onSelect, t]);

    /**
     * 🔴 客名を証件の氏名へ直す（大王 2026-10-13 問答卡「照这个做」・草図 JBSb9X4RT91jtD56zNnUQK）。操作員が押したときだけ。
     * 旧名は後端が以前の名前へ残す（旧名でも引ける）。10 秒は「元に戻す」で戻せる。
     */
    const renameToIdName = useCallback(async (c: Customer) => {
      const next = (c.idDocumentName ?? '').trim();
      const before = c.name ?? '';
      if (!next || next === before) return;
      try {
        const res = await customerApi.update(c.id, { name: next });
        const updated = { ...c, ...(res?.data ?? {}), name: res?.data?.name || next, idNameRelation: 'SAME' as const };
        onCustomerUpdated?.(updated);
        toast.success(t('ui.customerSearch.idName.renamed', { before, after: updated.name }), {
          duration: 10000,
          action: {
            label: t('ui.customerSearch.idName.undo'),
            onClick: () => {
              void customerApi.update(c.id, { name: before })
                .then((back) => onCustomerUpdated?.({ ...updated, ...(back?.data ?? {}), name: back?.data?.name || before, idNameRelation: c.idNameRelation }))
                .catch((err) => toast.error(getApiErrorMessage(err, t('ui.customerSearch.idName.failed'))));
            },
          },
        });
      } catch (err) {
        const conflict = parseCustomerIdentityConflict(err);
        toast.error(conflict ? conflict.message : getApiErrorMessage(err, t('ui.customerSearch.idName.failed')));
      }
    }, [onCustomerUpdated, t]);

    /**
     * 候補を選ぶ。🔴 車号欄の番号が登録車号と違っても<b>止めずに選ぶ</b>（大王 2026-10-12 問答卡「直接选中，不拦」・
     * 以前の S6・Q2 の三択は行の下に出て目に入らず「点了没反应」になっていた）。この 1 枚は打った車号で切り、档案は動かさない。
     * 档案の車号も直したいときは、出てくる通知の「登録を ○○ に変える」を押す（＝旧「換車」と同じ PUT・旧号は旧識別子へ残る）。
     * 切った車号は伝票に残るので、次からその車号でもこの客が候補に出る（{@code slipPlateLastUsedAt}）。
     */
    const updateMasterPlate = useCallback(async (c: Customer, typed: string) => {
      try {
        const res = await customerApi.update(c.id, { plateNo: typed });
        const updated = { ...c, ...(res?.data ?? {}), plateNo: res?.data?.plateNo || typed } as Customer;
        onCustomerUpdated?.(updated, { plateNoBefore: c.plateNo });
        toast.success(t('ui.customerSearch.plateUpdated', { typed: updated.plateNo ?? typed }));
      } catch (err) {
        const conflict = parseCustomerIdentityConflict(err);
        toast.error(conflict ? conflict.message : getApiErrorMessage(err, t('ui.customerSearch.error.plateSaveFailed')));
      }
    }, [onCustomerUpdated, t]);

    const chooseCustomer = useCallback((c: Customer, continueToCounter = false, contact?: CustomerContact) => {
      const select = continueToCounter ? onSelectAndContinue ?? onSelect : onSelect;
      const typed = (typedPlateNo ?? '').trim();
      if (plateMismatch(typedPlateNo, c.plateNo)) {
        // 🔴 この車号で伝票を切ったことがある客は、その伝票の地名・分類番号・かな＝<b>この車の</b>詳細で車牌詳細を埋める
        //    （大王 2026-10-13「点中以后…车牌详情…不给我显示」）。档案の詳細は別の車（档案の車号）のものなので使わない
        if (c.slipPlateLastUsedAt && (c.slipPlateRegion || c.slipPlateClass || c.slipPlateKana)) {
          const sameCar = { ...c, plateNo: typed, plateRegion: c.slipPlateRegion ?? '', plateClass: c.slipPlateClass ?? '', plateKana: c.slipPlateKana ?? '' };
          select(sameCar, contact ? { contact, detailsFromSlip: true } : { detailsFromSlip: true });
          return;
        }
        select({ ...c, plateNo: typed }, contact ? { preserveVehicleDetails: true, contact } : { preserveVehicleDetails: true });
        // 档案に車号がある客だけ「登録を変える」を出す（空の档案は開単保存の補完が埋める）。過去に同じ車号で切った客（2 台目）は黙って選ぶ
        // 🔴 0 は「車なし」で換車ではない。出すと押した人が档案の本当の車号を 0 で潰す（大王 2026-11-06「0 不换」）
        if ((c.plateNo ?? '').trim() && !c.slipPlateLastUsedAt && !isTypedZeroPlate(typed)) {
          toast(t('ui.customerSearch.plateOnce', { typed, registered: (c.plateNo ?? '').trim() }), {
            duration: 10000,
            ...(maintenance ? { action: { label: t('ui.customerSearch.plateMismatch.update', { typed }), onClick: () => { void updateMasterPlate(c, typed); } } } : {}),
          });
        }
        return;
      }
      if (contact) select(c, { contact }); else select(c);
    }, [typedPlateNo, onSelect, onSelectAndContinue, updateMasterPlate, maintenance, t]);

    /** 車を押す＝客とこの車を選ぶ（档案は変えない）。打ってあった別の車号を替えたら一度だけ知らせる */
    const chooseCar = useCallback((c: Customer, car: Pick<PlateHistoryCar, 'plateNo' | 'plateRegion' | 'plateClass' | 'plateKana' | 'registered'>, continueToCounter = false) => {
      const select = continueToCounter ? onSelectAndContinue ?? onSelect : onSelect;
      select({ ...c, plateNo: car.plateNo, plateRegion: car.plateRegion, plateClass: car.plateClass, plateKana: car.plateKana, region: '' },
        { chosenCar: true, historyCar: !car.registered });
      const typed = (typedPlateNo ?? '').trim();
      if (normalizePlateNo(typed) !== '' && normalizePlateNo(typed) !== normalizePlateNo(car.plateNo)) {
        toast(t('ui.customerSearch.car.replaced', { from: formatPlateNo(typed), to: formatPlateNo(car.plateNo) }));
      }
    }, [typedPlateNo, onSelect, onSelectAndContinue, t]);

    /** 「＋ 車を追加」: 客とこの新しい車を選ぶ。档案は変えない（履歴の車と同じ印・裁定 204）。別の車号を替えたことは橙の一行が言う */
    const registerNewCar = useCallback((c: Customer, car: CarFacts, from: CarFacts | null, continueToCounter: boolean) => {
      const select = continueToCounter ? onSelectAndContinue ?? onSelect : onSelect;
      select({ ...c, plateNo: car.plateNo, plateRegion: car.plateRegion, plateClass: car.plateClass, plateKana: car.plateKana, region: '' },
        { chosenCar: true, historyCar: true, newCarFrom: from });
    }, [onSelect, onSelectAndContinue]);

    /** 窓を閉じたら元の検索欄へ焦点を返す（アンカーは入力欄そのものか、それを含む欄） */
    const focusSearchField = useCallback(() => {
      const anchor = anchorRef?.current;
      const input = anchor instanceof HTMLInputElement ? anchor : anchor?.querySelector('input');
      input?.focus();
    }, [anchorRef]);

    // Clear hover preview when dropdown closes
    useEffect(() => {
      if (!visible || !enabled) setHoverPhotos(null);
    }, [visible, enabled]);

    /*
     * 一覧が出ている間、履歴パネルは畳んでおく。
     *
     * 🔴 実測（2026-09-16・実ブラウザ）: パネルは一覧の右 177px（1366 幅）を覆う。
     *    そこに居るのは「¥累計／N 回」と hover の鉛筆・削除 —— <b>これから押す物</b>。
     *    この機能の約束は「当前操作に影響しない」なので、覆ったままにしない。
     * ⚠️ 畳むだけ（閉じない）。閉じると客と絞り込みまで捨てて、見ていた人の作業が消える。
     * ⚠️ 一覧が閉じても<b>自動では広げ直さない</b> —— 戻すと閉じた瞬間にまた覆う。
     */
    useEffect(() => {
      if (enabled && visible) yieldHistoryPanel();
    }, [enabled, visible, yieldHistoryPanel]);

    const handlePhotoEnter = useCallback((e: { currentTarget: HTMLElement }, photos: string[]) => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
      hoverAnchorRef.current = e.currentTarget as HTMLElement;
      setHoverPhotos({ photos });
    }, []);

    const handlePhotoLeave = useCallback(() => {
      hoverTimer.current = window.setTimeout(() => setHoverPhotos(null), 100);
    }, []);

    // Auto-save features (debounced)
    const saveFeatures = useCallback(
      async (customerId: number, features: string) => {
        try {
          await customerApi.update(customerId, { features });
          const current = results.find((c) => c.id === customerId);
          if (current && onCustomerUpdated) {
            onCustomerUpdated({ ...current, features });
          }
          return true;
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('ui.customerSearch.error.featuresSaveFailed')));
          return false;
        }
      },
      [results, onCustomerUpdated, t]
    );

    // Save plate detail info
    const savePlateDetail = useCallback(
      async (customerId: number, plate: { region: string; cls: string; kana: string }) => {
        try {
          // 空文字列を明示的に送信して既存値をクリアできるようにする（backendは null を無視する）
          await customerApi.update(customerId, {
            plateRegion: plate.region,
            region: plate.region,
            plateClass: plate.cls,
            plateKana: plate.kana,
          });
          const current = results.find((c) => c.id === customerId);
          if (current && onCustomerUpdated) {
            onCustomerUpdated({
              ...current,
              plateRegion: plate.region || '',
              region: plate.region || '',
              plateClass: plate.cls || '',
              plateKana: plate.kana || '',
            });
          }
          return true;
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('ui.customerSearch.error.plateSaveFailed')));
          return false;
        }
      },
      [results, onCustomerUpdated, t]
    );

    // Auto-save photos immediately
    const savePhotos = useCallback(
      async (customerId: number, photos: string[]) => {
        try {
          const serialized = serializePhotos(photos);
          await customerApi.updatePhoto(customerId, serialized);
          const current = results.find((c) => c.id === customerId);
          if (current && onCustomerUpdated) {
            onCustomerUpdated({ ...current, photo: serialized ?? undefined });
          }
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('ui.customerSearch.error.photoSaveFailed')));
        }
      },
      [results, onCustomerUpdated, t]
    );

    // Better: use refs for the flush
    const editFeaturesRef = useRef(editFeatures);
    editFeaturesRef.current = editFeatures;
    const editPlateRef = useRef(editPlate);
    editPlateRef.current = editPlate;
    const editingIdRef = useRef(editingId);
    editingIdRef.current = editingId;

    /**
     * 閉じるときの保存。**順に送る。**
     *
     * 🔴 同時に投げてはいけない —— 後端の `updateById` は行を丸ごと書くので、先に読んだ行を
     * 持つ PUT が後から届くと、直したばかりの車号が元の値で<b>静かに上書きされる</b>
     * （2026-09-16 に実ブラウザ + 実 DB で実測: 8606 と打って 200 が返るのに DB は 8605 のまま）。
     * 名前・車号を最後にするのは、先の 2 本が書いた特徴・車牌詳細を後端が読んでから書けるようにするため。
     *
     * @returns 3 本とも成功したか（名前・車号が失敗したら面板を閉じない）
     */
    const flushAllSaves = useCallback(async (id: number): Promise<boolean> => {
      if (featuresSaveTimer.current) {
        clearTimeout(featuresSaveTimer.current);
        featuresSaveTimer.current = null;
      }
      const okFeatures = await saveFeatures(id, editFeaturesRef.current);
      const okPlate = await savePlateDetail(id, editPlateRef.current);
      const okIdentity = identityIsDirty() ? await saveIdentity(id) : true;
      return okFeatures && okPlate && okIdentity;
    }, [saveFeatures, savePlateDetail, identityIsDirty, saveIdentity]);

    /** 名前・車号が保存できたときだけ閉じ、焦点を検索欄へ返す（次の打鍵が伝票へ行くように） */
    const flushAndClose = useCallback(() => {
      const id = editingIdRef.current;
      if (id === null) {
        setEditingId(null);
        setEditingCustomer(null);
        return;
      }
      void flushAllSaves(id).then((ok) => {
        if (!ok || editingIdRef.current !== id) return;
        setEditingId(null);
        setEditingCustomer(null);
        anchorRef?.current?.focus();
      });
    }, [flushAllSaves, anchorRef]);

    const closeEdit = flushAndClose;

    // A blur may have been deliberately held by the editor/filter. Dismiss the
    // parent candidate state as well, but never hide an unsaved customer draft.
    const dismissPendingRef = useRef(false);
    const dismissEnabledRef = useRef(enabled);
    dismissEnabledRef.current = enabled;
    useEffect(() => {
      dismissEnabledRef.current = enabled;
      return () => { dismissEnabledRef.current = false; };
    }, [enabled]);
    const requestDismiss = useCallback(async () => {
      if (dismissPendingRef.current || !dismissEnabledRef.current) return;
      const id = editingIdRef.current;
      if (id !== null) {
        const features = editFeaturesRef.current;
        const plate = editPlateRef.current;
        if (featuresSaveTimer.current) {
          clearTimeout(featuresSaveTimer.current);
          featuresSaveTimer.current = null;
        }
        dismissPendingRef.current = true;
        try {
          // 名前・車号も一緒に保存する。失敗（撞号を含む）なら候補ごと残す — 出口は面板の中。
          // 🔴 順に送る（flushAllSaves の Javadoc: 同時だと行ごと上書きで車号が戻る）
          const saved = await flushAllSaves(id);
          // A slower save must not close a different customer or newer edits.
          if (!saved || editingIdRef.current !== id ||
            editFeaturesRef.current !== features || editPlateRef.current !== plate) return;
        } finally {
          dismissPendingRef.current = false;
        }
      }
      if (!dismissEnabledRef.current) return;
      setEditingId(null);
      setEditingCustomer(null);
      setDeletingId(null);
      setHoverPhotos(null);
      setHighlightIdx(null);
      onEditingChange?.(false);
      onClose?.();
    }, [flushAllSaves, onEditingChange, onClose]);
    const requestDismissRef = useRef(requestDismiss);
    requestDismissRef.current = requestDismiss;

    useEffect(() => {
      if (!enabled || (!visible && !loading && editingId === null)) return;
      // These layers own their Escape/outside action before their parent editor.
      // A native file picker is intentionally unaffected: no blur/focusout listener.
      // ⚠️ ClassNumPad は<b>開く釦</b>にも data-class-numpad が付く。釦の存在で「子の層が開いている」と読むと、候補の上の
      //    「車牌で絞る」に釦がある限り外を押しても一覧が閉じない（2026-10-13）。開いた層（role=dialog）だけを数える
      const childLayerSelector = '[data-mini-region-picker], [data-kana-picker], [data-class-numpad][role="dialog"], ' +
        '[role="dialog"], [role="alertdialog"], [role="group"][data-placement], [data-candidate-driver-menu], [data-candidate-car-panel]';
      const mouseDown = (event: MouseEvent) => {
        const panel = dropdownRef.current;
        const target = event.target as Node;
        if (!panel || anchorRef?.current?.contains(target) ||
          document.querySelector(childLayerSelector)) return;
        if (panel.contains(target)) {
          // Preserve selecting another row while an editor is open. Controls in
          // the editor/filter keep their existing stopPropagation behaviour.
          if (editingId !== null && !editPanelRef.current?.contains(target)) flushAndClose();
          return;
        }
        void requestDismiss();
      };
      const keyDown = (event: KeyboardEvent) => {
        if (!dropdownRef.current || event.isComposing || event.keyCode === 229 ||
          document.querySelector(childLayerSelector)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          // Escape で閉じるときは絞り込み欄に打った車牌を本単へ書かない（D 稿 ③ の「離れる」に入れない）
          skipBlurCommitRef.current = true;
          // 一段ずつ戻る: 削除の確認 → 名前・車号の草稿 → 候補ごと閉じる
          if (deletingId !== null) setDeletingId(null);
          else if (editingId !== null && identityIsDirty()) revertIdentityDraft();
          else void requestDismiss();
        } else if (event.key === 'Enter' && (event.target as Element | null)?.closest?.('[data-cs-identity-action]')) {
          // 衝突の一行・「詳しく」の小窓の釦は Enter で押せる（保存へ流さない・#1059 Codex P2）。押下は釦の onClick
          return;
        } else if (event.key === 'Enter' && editingId !== null && deletingId === null) {
          event.preventDefault();
          event.stopPropagation();
          flushAndClose();
        }
      };
      document.addEventListener('mousedown', mouseDown);
      // Capture sees nested portals before their own key handlers unmount them.
      document.addEventListener('keydown', keyDown, true);
      return () => {
        document.removeEventListener('mousedown', mouseDown);
        document.removeEventListener('keydown', keyDown, true);
      };
    }, [enabled, visible, loading, editingId, deletingId, anchorRef, requestDismiss, flushAndClose,
        identityIsDirty, revertIdentityDraft]);

    const toggleEdit = useCallback(
      (c: Customer) => {
        if (editingId === c.id) {
          closeEdit();
        } else {
          // Close previous if any
          if (editingId !== null) closeEdit();
          setEditingId(c.id);
          setEditingCustomer(c);
          setEditFeatures(c.features || '');
          setEditPhotos(parsePhotos(c.photo));
          setEditPlate({ region: c.region || '', cls: c.plateClass || '', kana: c.plateKana || '' });
          setEditIdentity(draftFromCustomer(c));
          setIdentityError(null);
          setIdentitySaved(null);
        }
      },
      [editingId, closeEdit]
    );

    const handleFeaturesChange = useCallback(
      (value: string) => {
        setEditFeatures(value);
        if (featuresSaveTimer.current) clearTimeout(featuresSaveTimer.current);
        if (editingIdRef.current !== null) {
          const id = editingIdRef.current;
          featuresSaveTimer.current = window.setTimeout(() => {
            saveFeatures(id, value);
          }, 800);
        }
      },
      [saveFeatures]
    );

    const handleAddPhoto = useCallback(
      async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || editingIdRef.current === null) return;
        try {
          const compressed = await compressImage(file);
          setEditPhotos((prev) => {
            const newPhotos = [...prev, compressed];
            if (editingIdRef.current !== null) savePhotos(editingIdRef.current, newPhotos);
            return newPhotos;
          });
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('ui.customerSearch.error.imageLoadFailed')));
        }
        if (fileRef.current) fileRef.current.value = '';
      },
      [savePhotos, t]
    );

    const handleRemovePhoto = useCallback(
      (index: number) => {
        if (editingIdRef.current === null) return;
        setEditPhotos((prev) => {
          const newPhotos = prev.filter((_, i) => i !== index);
          if (editingIdRef.current !== null) savePhotos(editingIdRef.current, newPhotos);
          return newPhotos;
        });
      },
      [savePhotos]
    );

    const handleDeleteCustomer = useCallback(
      async (c: Customer) => {
        // State alone does not guard two activations before the next render.
        if (pendingDeleteRef.current !== null) return;
        pendingDeleteRef.current = c.id;
        setPendingDeleteId(c.id);
        setDeleteError(null);
        try {
          await customerApi.delete(c.id);
          toast.success(t('ui.customerSearch.deleted', { name: c.name, plateNo: c.plateNo }));
          // A late response must not dismiss another customer's confirmation.
          setDeletingId(current => current === c.id ? null : current);
          onCustomerDeleted?.(c.id);
        } catch (err) {
          const message = getApiErrorMessage(err, t('ui.customerSearch.error.deleteFailed'));
          setDeleteError({ id: c.id, message });
          toast.error(message);
        } finally {
          pendingDeleteRef.current = null;
          setPendingDeleteId(null);
        }
      },
      [onCustomerDeleted, t]
    );

    // Merge results with editingCustomer to ensure it's always rendered
    // 🔴 車牌詳細で 3 段（一致 → 未登録 → 違う＝畳む）。boost の後で分ける（各段の中は boost の順のまま）（大王 2026-10-13）
    // 🔴 絞り込み欄に打った車牌（地名・分類番号・かな）は人を消さず並べるだけ。本単の車牌詳細の上に重ねて 3 段に分ける
    //    （大王 2026-11-08 問答卡「照推荐全做」・D 稿 Mrdgkf9Pt9vsWNMXwdNwzR）。車号欄の候補だけ（顧客名欄の候補は従来どおり文字）
    const plateMode = !!onPlateFilterChange && /^[1-9][0-9]{0,3}$/.test((plateFilter?.plateNo ?? '').trim());
    const nameContains = (token: string) => {
      const key = token.normalize('NFKC');
      return results.some((c) => [c.name, c.nameKana, c.address].some((v) => (v ?? '').normalize('NFKC').includes(key)));
    };
    const typedQuery = plateMode ? splitCandidateQuery(textFilter, { nameContains }) : null;
    const sortPlate = plateMode && typedQuery ? effectivePlateFilter(plateFilter, typedQuery.plate) : plateFilter;
    const sortPlateKey = JSON.stringify(sortPlate ?? null);
    const plateSplit = (() => {
      let list: Customer[];
      if (editingCustomer && !results.find((c) => c.id === editingCustomer.id)) {
        // The editing customer is not in results (because parent cleared them) — show it alone
        list = [editingCustomer];
      } else {
        list = results;
      }
      // 並べ替えは純関数へ（選択中 > 車号一致 > 販売モードでは売り先）
      return partitionCustomerPlateDetails(boostCustomers(list, { selectedCustomerId, priorityPlateNo, salesMode }), sortPlate);
    })();
    const mismatchShown = mismatchOpenFor === sortPlateKey;
    // 選択中の客は 一致・未登録 の段なら一番上（boost の約束を保つ）。車牌が確かに違う客は選択中でも畳む（従来の約束）
    const pinned = selectedCustomerId != null ? plateSplit.ordered.find((c) => c.id === selectedCustomerId) : undefined;
    const unpinned = (list: Customer[]) => (pinned ? list.filter((c) => c.id !== pinned.id) : list);
    const displayResults = [
      ...(pinned ? [pinned] : []),
      ...unpinned(plateSplit.ordered),
      ...(mismatchShown ? unpinned(plateSplit.mismatched) : []),
    ];

    // 販売なのに候補が仕入先だけ = 取引区分の切り忘れの可能性
    const salesModeNoPartner = isSalesModeWithoutPartner(displayResults, salesMode === true);
    const previewContext = `${searchKey ?? 0}:${counterTestMode ?? 'unknown'}`;
    // 候補行の小図は一覧が持つ。打つたびの「検索中」で行が外れても要求を取り消さない（UX-019 再発・本番 11-17 取消 255/255）。
    // 一覧を閉じたら全部取り消して忘れ（開き直せば読み直す）、結果が落ち着いたら候補から消えた客の分だけ取り消す
    const [thumbStore] = useState(() => new CandidateThumbStore());
    const listOpen = enabled && visible;
    useEffect(() => { if (!listOpen) thumbStore.clear(); }, [listOpen, thumbStore]);
    useEffect(() => () => thumbStore.clear(), [thumbStore]);
    useEffect(() => {
      if (!loading) thumbStore.retain(new Set(results.map(c => c.id)));
    }, [loading, results, thumbStore]);

    const openDetail = useCallback((c: Customer) => {
      holdPreviewOpen(`customer-detail:${c.id}`, true);
      setDetailCustomer(c);
    }, [holdPreviewOpen]);
    const closeDetail = useCallback(() => {
      if (detailCustomer) holdPreviewOpen(`customer-detail:${detailCustomer.id}`, false, { closeIfFocusLeft: true });
      setDetailCustomer(null);
    }, [detailCustomer, holdPreviewOpen]);
    /** 残す方は来店の多いほう（向導の中で入れ替えられる） */
    const openMerge = useCallback((a: Customer, b: Customer) => {
      const weight = (c: Customer) => c.visitCount12m ?? c.totalTransactions ?? 0;
      holdPreviewOpen('customer-merge', true);
      setMergePair(weight(b) > weight(a) ? { target: b, source: a } : { target: a, source: b });
    }, [holdPreviewOpen]);
    const closeMerge = useCallback(() => {
      holdPreviewOpen('customer-merge', false, { closeIfFocusLeft: true });
      setMergePair(null);
    }, [holdPreviewOpen]);
    /**
     * 🔴「車牌で絞る」の 地名・分類・かな（2026-10-14 大王の本番截図: どれを押しても候補ごと消えた）。
     * 釦と、開いた浮層（body へ portal、自分の入力欄へ焦点を置く）へ焦点が移ると車号欄が blur し、
     * 250ms 後に親が「焦点は車号欄の中か」だけを見て閉じていた。詳細・合併・車牌弹窗と同じく保持を掛ける。
     * 焦点が絞り込みの中（React の木では浮層も子）を渡り歩く間は保持し、外へ出たら外す。
     * 値が決まったら車号欄へ焦点を返す（浮層は焦点ごと消えるので、返さないと Tab・外押しで閉じる経路が切れる）。
     */
    const plateFilterReleaseRef = useRef<number | null>(null);
    const cancelPlateFilterRelease = useCallback(() => {
      if (plateFilterReleaseRef.current !== null) window.clearTimeout(plateFilterReleaseRef.current);
      plateFilterReleaseRef.current = null;
    }, []);
    useEffect(() => cancelPlateFilterRelease, [cancelPlateFilterRelease]);
    const holdForPlateFilter = useCallback(() => {
      cancelPlateFilterRelease();
      holdPreviewOpen('plate-filter', true);
    }, [cancelPlateFilterRelease, holdPreviewOpen]);
    const releasePlateFilterSoon = useCallback(() => {
      cancelPlateFilterRelease();
      // blur の直後に同じ絞り込みの中へ focus が来るなら（釦 → 浮層の入力欄）、そちらが取り消す
      plateFilterReleaseRef.current = window.setTimeout(() => {
        plateFilterReleaseRef.current = null;
        holdPreviewOpen('plate-filter', false, { closeIfFocusLeft: true });
      }, 0);
    }, [cancelPlateFilterRelease, holdPreviewOpen]);
    /**
     * 保持中に外を押した・外へ焦点が移ったら保持を解く（A 審査 #842 P3）。地名の浮層は外の mousedown で自分を卸すので、
     * 焦点のあった入力欄ごと消えて blur が出ない（Chrome 152 実測）—— onBlurCapture だけでは保持が残り、もう一押し要った。
     * 候補の板の中（絞り込みの行・客の行 —— 浮層を開いたまま客を選べる）と 3 つの浮層（地名・かな・分類）の中は対象外。解いた後の閉じる／残すは holdPreviewOpen の焦点判定どおり。
     */
    useEffect(() => {
      if (previewOwner !== 'plate-filter') return;
      const leftFilter = (e: Event) => {
        const target = e.target instanceof Element ? e.target : null;
        if (target && (dropdownRef.current?.contains(target)
          || target.closest('[data-mini-region-picker],[data-kana-picker],[data-class-numpad]'))) return;
        cancelPlateFilterRelease();
        holdPreviewOpen('plate-filter', false, { closeIfFocusLeft: true });
      };
      document.addEventListener('mousedown', leftFilter, true);
      document.addEventListener('focusin', leftFilter, true);
      return () => {
        document.removeEventListener('mousedown', leftFilter, true);
        document.removeEventListener('focusin', leftFilter, true);
      };
    }, [previewOwner, cancelPlateFilterRelease, holdPreviewOpen]);
    const commitPlateFilter = useCallback((patch: { plateRegion?: string; plateClass?: string; plateKana?: string }) => {
      onPlateFilterChange?.(patch);
      cancelPlateFilterRelease();
      holdPreviewOpen('plate-filter', false);
      anchorRef?.current?.focus({ preventScroll: true });
    }, [onPlateFilterChange, cancelPlateFilterRelease, holdPreviewOpen, anchorRef]);
    const handleMerged = useCallback(async (result: CustomerMergeResult) => {
      const pair = mergePair;
      closeMerge();
      if (!pair) return;
      const target = pair.target.id === result.targetCustomerId ? pair.target : pair.source;
      const source = target === pair.target ? pair.source : pair.target;
      let kept = target;
      // 残す方が姓だけで、消える方がその姓の全名なら、名前を全名へ広げる（大王 2026-10-12「当同一人，名字补成全名」）
      if (surnameExpands(target.name, source.name)) {
        try {
          const res = await customerApi.update(target.id, { name: source.name });
          kept = { ...target, ...(res?.data ?? {}), name: res?.data?.name || source.name } as Customer;
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('ui.customerSearch.merge.renameFailed')));
        }
      }
      onCustomerDeleted?.(source.id);
      onCustomerUpdated?.(kept);
      toast.success(t('ui.customerSearch.merge.done', { name: kept.name ?? '' }));
      chooseCustomer(kept);
    }, [mergePair, closeMerge, onCustomerDeleted, onCustomerUpdated, chooseCustomer, t]);

    // Hidden file input — rendered OUTSIDE the visible check so it persists
    // 顧客詳細・合併向導もここ（候補が空になって早く返る枝でも閉じずに残る）
    const fileInput = (
      <>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAddPhoto} />
        {detailCustomer && (
          <CustomerDetailModal
            customerId={detailCustomer.id}
            // 上の `useLayer('slip:customer-detail', …)` と同じトークン
            layerToken="slip:customer-detail"
            presentation="drawer"
            onClose={closeDetail}
            onCustomerUpdated={(updated) => onCustomerUpdated?.({ ...detailCustomer, ...updated } as Customer)}
            onSelectCustomer={() => { const c = detailCustomer; closeDetail(); chooseCustomer(c); }}
          />
        )}
        {mergePair && (
          <CustomerMergeWizard
            initialTarget={mergePair.target}
            initialSource={mergePair.source}
            onClose={closeMerge}
            onMerged={(result) => { void handleMerged(result); }}
          />
        )}
      </>
    );

    // Keep refs for imperative handle (must be before early returns to satisfy Rules of Hooks)
    const filteredResultsRef = useRef<Customer[]>([]);
    // Empty/loading branches must not leave the previous keyboard selection available.
    filteredResultsRef.current = [];
    const showTextFilterRef = useRef(false);
    const commitTypedPlateRef = useRef<() => boolean>(() => false);
    // 拼音候補行(0..surnameCount-1)ぶんのオフセット。customer 行の索引はこの分だけずれる。
    const surnameHitsRef = useRef<readonly { kanji: string; kana: string; pinyin: string }[]>([]);
    const onPickSurnameRef = useRef(onPickSurname);
    onPickSurnameRef.current = onPickSurname;

    // Scroll highlighted row into view
    const scrollHighlightIntoView = useCallback((idx: number) => {
      const el = customerRowRefs.current.get(idx);
      if (el) el.scrollIntoView({ block: 'nearest' });
    }, []);

    // Navigate down in the dropdown
    const navigateDown = useCallback(() => {
      if (statusActionRef.current) {
        statusActionRef.current.focus();
        return;
      }
      setHighlightIdx((prev) => {
        const maxIdx = surnameHitsRef.current.length + filteredResultsRef.current.length - 1;
        if (maxIdx < 0) return null;
        let next: number;
        if (prev === null) {
          next = showTextFilterRef.current ? -1 : 0;
        } else if (prev === -1) {
          next = 0;
        } else if (prev < maxIdx) {
          next = prev + 1;
        } else {
          return prev;
        }
        if (next === -1) {
          setTimeout(() => textFilterRef.current?.focus(), 0);
        } else {
          setTimeout(() => scrollHighlightIntoView(next), 0);
        }
        return next;
      });
    }, [scrollHighlightIntoView]);

    // Navigate up in the dropdown — returns true if exited the top
    const onExitTopRef = useRef(onExitTop);
    onExitTopRef.current = onExitTop;
    const navigateUp = useCallback((): boolean => {
      let exited = false;
      setHighlightIdx((prev) => {
        const minIdx = showTextFilterRef.current ? -1 : 0;
        if (prev === null || prev <= minIdx) {
          // Already at top or nothing highlighted → exit to parent
          exited = true;
          setTimeout(() => {
            textFilterRef.current?.blur();
            onExitTopRef.current?.();
          }, 0);
          return null;
        }
        const next = prev - 1;
        if (next === -1) {
          setTimeout(() => textFilterRef.current?.focus(), 0);
        } else {
          setTimeout(() => scrollHighlightIntoView(next), 0);
        }
        return next;
      });
      return exited;
    }, [scrollHighlightIntoView]);

    // Select the highlighted row — 拼音候補行なら onPickSurname、customer 行なら onSelect
    const selectHighlighted = useCallback(() => {
      const idx = highlightIdx;
      if (idx === null || idx < 0) return;
      const surnameCount = surnameHitsRef.current.length;
      if (idx < surnameCount) {
        const s = surnameHitsRef.current[idx];
        onPickSurnameRef.current?.(s.kanji, s.kana);
        return;
      }
      const customerIdx = idx - surnameCount;
      if (customerIdx < filteredResultsRef.current.length) {
        commitTypedPlateRef.current();
        chooseCustomer(filteredResultsRef.current[customerIdx]);
      }
    }, [highlightIdx, chooseCustomer]);

    // Expose imperative handle to parent
    useImperativeHandle(
      ref,
      () => ({
        navigateDown,
        navigateUp,
        selectHighlighted,
        triggerNewCustomer: () => { if (!loading && !error) onNewCustomer?.(); },
        resetHighlight: () => setHighlightIdx(null),
      }),
      [navigateDown, navigateUp, selectHighlighted, onNewCustomer, loading, error]
    );

    if (!enabled || (!visible && editingId === null && !loading)) return fileInput;

    const hasSurnameHits = !!(onPickSurname && surnameHits && surnameHits.length > 0);
    // 全員が「車牌が違う」で畳まれただけなら欄と「違う N 件を表示」を残す（無候補の面で欄ごと消さない）
    const plateFilterEmpty = !!plateFilter && results.length > 0 && displayResults.length === 0 && plateSplit.mismatched.length === 0;
    if (editingId === null && (loading || error || ((empty || plateFilterEmpty) && displayResults.length === 0 && !hasSurnameHits))) {
      return (
        <>
          {fileInput}
          <CustomerDropdownLayer
            anchorRef={anchorRef} panelRef={dropdownRef} width={Math.min(dropdownSize.w, 400)} maxHeight={dropdownSize.h}
            onClose={onClose}
            className="customer-search-panel customer-search-status overflow-auto"
          >
            <div role="status" className="customer-search-status__message">
              {searchLabel && <span className="customer-search-status__query">{searchLabel}</span>}
              <strong>
                {loading && <span aria-hidden="true" className="customer-search-status__spinner" />}
                {t(loading ? 'ui.customerSearch.searching' : error ? 'ui.customerSearch.failed' : 'ui.customerSearch.empty')}
              </strong>
              {!loading && <p>{t(error ? 'ui.customerSearch.failedHint' : 'ui.customerSearch.emptyHint')}</p>}
            </div>
            {!loading && (error ? onRetry : onNewCustomer) && (
              <div className="customer-search-status__actions"
                onFocusCapture={() => onEditingChange?.(true)}
                onBlurCapture={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    onEditingChange?.(false);
                    if (!anchorRef?.current?.contains(event.relatedTarget as Node | null)) onClose?.();
                  }
                }}
              >
                <button ref={statusActionRef} type="button" className="customer-search-action"
                  onMouseDown={(event) => event.preventDefault()}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      onEditingChange?.(false);
                      onExitTop?.();
                    }
                  }}
                  onClick={() => {
                    onEditingChange?.(false);
                    if (error) { anchorRef?.current?.focus(); onRetry?.(); }
                    else onNewCustomer?.();
                  }}
                >
                  <span aria-hidden="true">{error ? '↻' : '+'}</span>
                  {t(error ? 'ui.customerSearch.retry' : 'ui.customerSearch.newCustomer')}
                </button>
              </div>
            )}
          </CustomerDropdownLayer>
        </>
      );
    }

    // ⚠️ 候補ゼロでも、拼音の名字候補があるなら開く。
    //    新規のお客さんは検索に出てこないので、ここで返してしまうと
    //    **拼音入力が一番必要な場面で画面に出ない**（実測で踏んだ）。
    if (displayResults.length === 0 && plateSplit.mismatched.length === 0 && editingId === null && !hasSurnameHits) return fileInput;

    // Apply text filter with intelligent Japanese fuzzy matching (romaji/hiragana/katakana/kanji)
    const filterTrimmed = textFilter.trim();
    // 🔴「内容で絞る」= 普通の「含む」（電話の下何桁・名前・かな・住所・いつもの品目・特徴・車牌）。空白区切りは全部含む。
    //    異体字・空白・全半角は同じ字。証件番号は使わない。並びは変えない（車牌の 3 段を保つ）（大王 2026-10-13）
    const filterTokens = typedQuery ? typedQuery.textTokens : candidateTextTokens(filterTrimmed);
    const filteredResults = filterTokens.length > 0
      ? displayResults.filter((c) => candidateMatchesText(c, filterTokens))
      : displayResults;

    // Show text filter when many results
    const showTextFilter = true;

    // Sync refs for imperative handle access
    filteredResultsRef.current = filteredResults;
    // The new always-visible filter must not add a keystroke before short-list/surname selection.
    showTextFilterRef.current = displayResults.length > 5;
    surnameHitsRef.current = hasSurnameHits ? surnameHits! : [];
    // customer 行の highlightIdx は拼音候補行ぶんだけ後ろへずれる
    const surnameOffset = surnameHitsRef.current.length;

    // 「同じ方？」の目印（表示中の候補の中だけで組む）
    const samePartners = likelySamePersonPartners(filteredResults.slice(0, displayCount));

    /**
     * 🔴 欄に打った車牌を本単の車牌詳細へ書く（Enter・空白・Tab・欄を離れる・候補を押す。大王 2026-11-08 D 稿 Mrdgkf9 ③）。
     * 書いた語は欄から外し、名前などの語は残す。書くものが無ければ false
     */
    const commitTypedPlate = (text: string = liveTextRef.current): boolean => {
      if (!plateMode) return false;
      const q = splitCandidateQuery(text, { nameContains });
      if (q.plateTokens.length === 0) return false;
      const patch = platePatchFrom(q.plate, plateFilter ?? {});
      if (patch) onPlateFilterChange?.(patch);
      const rest = stripPlateTokens(text, q.plateTokens);
      liveTextRef.current = rest;
      setTextFilter(rest);
      return true;
    };
    commitTypedPlateRef.current = () => commitTypedPlate();
    const pickCandidate = (c: Customer, continueToCounter = false, contact?: CustomerContact) => {
      commitTypedPlate();
      chooseCustomer(c, continueToCounter, contact);
    };
    // 欄で打っている途中の車牌（本単の値と違う項目だけ・枠を点線にして「Enterで確定」）
    const typedPreview = typedQuery ? platePatchFrom(typedQuery.plate, plateFilter ?? {}) : null;
    const plateSlots = [
      { field: 'plateRegion' as const, label: t('ui.customerSearch.plateFilter.region') },
      { field: 'plateClass' as const, label: t('ui.customerSearch.plateFilter.class') },
      { field: 'plateKana' as const, label: t('ui.customerSearch.plateFilter.kana') },
    ];

    return (
      <>
        {fileInput}
        <CustomerDropdownLayer
          anchorRef={anchorRef} panelRef={dropdownRef} width={dropdownSize.w} maxHeight={dropdownSize.h}
          onClose={onClose}
          onSideChange={setDropdownSide} resizeSide={resizeSide}
          className="customer-search-panel overflow-hidden flex flex-col"
        >
          <div
            ref={scrollRef}
            className="overflow-y-auto overflow-x-hidden md:overflow-x-auto flex-1 min-h-0 customer-dropdown-scroll"
            onScroll={(e) => {
              extendScrollLock(300);

              const el = e.currentTarget;
              const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 50;
              // Expand client-side render batch
              if (nearBottom && filteredResults.length > displayCount) {
                setDisplayCount((prev) => Math.min(prev + 30, filteredResults.length));
              }
              // Load next page from backend: only when NO text filter, all loaded data rendered, not already loading
              if (nearBottom && !textFilter && displayCount >= results.length && hasMore && !loading) {
                onLoadMore?.();
              }
            }}
          >
            {/* Text filter bar — shown when > 5 results */}
            {showTextFilter && (
              <div
                className="customer-candidate-header sticky top-0 z-10 bg-surface-card border-b border-line px-4 py-2.5 flex items-center gap-3"
                onPointerDown={(e) => {
                  const tag = (e.target as HTMLElement).tagName;
                  if (tag !== 'INPUT') e.preventDefault();
                  e.stopPropagation();
                }}
              >
                <svg className="w-4 h-4 text-content-tertiary shrink-0" viewBox="0 0 20 20" fill="currentColor">
                  <path
                    fillRule="evenodd"
                    d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z"
                    clipRule="evenodd"
                  />
                </svg>
                {/* 🔴 車牌の 3 格（＝本単の車牌詳細）を絞り込み欄の左へ（大王 2026-11-08 D 稿 Mrdgkf9 ①・旧「車牌で絞る」の行）。
                    押せば従来の選択器。欄で打っている途中の値は点線の枠。✕ はその格だけ消す（裁定 133） */}
                {plateMode && (
                  <span data-testid="candidate-plate-filter" className="flex shrink-0 items-center gap-1"
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onFocusCapture={holdForPlateFilter} onBlurCapture={releasePlateFilterSoon}>
                    {plateSlots.map(({ field, label }) => {
                      const saved = (plateFilter?.[field] ?? '').trim();
                      const typed = typedPreview?.[field];
                      const value = typed ?? saved;
                      return (
                        <span key={field} data-testid={`candidate-plate-slot-${field}`} data-typed={typed ? 'true' : undefined}
                          className={`relative inline-flex items-center rounded-md ${typed ? 'outline outline-1 outline-dashed outline-blue-500 bg-blue-500/10' : ''}`}>
                          {field === 'plateRegion' && (
                            <MiniRegionPicker compact value={value} label={label} onSelect={(r) => commitPlateFilter({ plateRegion: r })} />
                          )}
                          {field === 'plateClass' && (
                            <ClassNumPad size="sm" value={value} placeholder={label} onChange={(v) => commitPlateFilter({ plateClass: v })} />
                          )}
                          {field === 'plateKana' && (
                            <KanaPicker size="sm" value={value} placeholder={label} onSelect={(k) => commitPlateFilter({ plateKana: k })} />
                          )}
                          {saved && !typed && (
                            <button type="button" data-testid={`candidate-plate-clear-${field}`}
                              aria-label={t('ui.customerSearch.plateFilter.clearOne', { label })}
                              onClick={(e) => { e.stopPropagation(); commitPlateFilter({ [field]: '' }); }}
                              className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-surface-card text-[10px] leading-none text-content-tertiary shadow ring-1 ring-line hover:text-content">
                              ✕
                            </button>
                          )}
                        </span>
                      );
                    })}
                    <span aria-hidden="true" className="mx-0.5 h-6 w-px bg-line" />
                  </span>
                )}
                <input
                  ref={textFilterRef}
                  type="text"
                  value={textFilter}
                  onChange={(e) => {
                    const value = e.target.value;
                    liveTextRef.current = value;
                    setTextFilter(value);
                    setDisplayCount(30);
                    // 空白で区切ったら、その前の車牌の語を本単へ書く（IME 変換中の空白は変換なので書かない）
                    const composing = composingRef.current || (e.nativeEvent as InputEvent).isComposing;
                    if (!composing && /\s$/u.test(value)) commitTypedPlate(value);
                  }}
                  onCompositionStart={() => { composingRef.current = true; }}
                  onCompositionEnd={() => { composingRef.current = false; }}
                  onFocus={() => {
                    skipBlurCommitRef.current = false;
                    onEditingChange?.(true);
                    setHighlightIdx(-1);
                  }}
                  onBlur={() => {
                    if (!skipBlurCommitRef.current) commitTypedPlate();
                    skipBlurCommitRef.current = false;
                    if (editingId === null) onEditingChange?.(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || composingRef.current || e.keyCode === 229) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      navigateDown();
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      navigateUp();
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      // 🔴 車牌を書いてから選ぶ。車号欄の候補では、矢印で選んでいなければ一番上の人（大王 2026-11-08 D 稿 ③）
                      commitTypedPlate();
                      if (highlightIdx !== null && highlightIdx >= 0) selectHighlighted();
                      else if (plateMode && filteredResults.length > 0) chooseCustomer(filteredResults[0]);
                    } else if (e.key === 'Tab' && !e.shiftKey && commitTypedPlate()) {
                      e.preventDefault();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      skipBlurCommitRef.current = true;
                      setHighlightIdx(null);
                      textFilterRef.current?.blur();
                      onExitTopRef.current?.();
                    } else if (e.key === 'n' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      onNewCustomer?.();
                    }
                  }}
                  className="flex-1 text-sm border border-line rounded-lg px-3 py-1.5 bg-surface-alt text-content outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400 placeholder:text-content-tertiary"
                  placeholder={t(plateMode ? 'ui.customerSearch.filterPlaceholderPlate' : 'ui.customerSearch.filterPlaceholder')}
                />
                {textFilter && (
                  <button
                    type="button"
                    aria-label={t('ui.common.clear')}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    // The filter bar cancels pointerdown, which suppresses compatibility mousedown.
                    // Use click for activation so mouse, touch, and keyboard all clear the filter.
                    onClick={(e) => {
                      e.stopPropagation();
                      liveTextRef.current = '';
                      setTextFilter('');
                      setDisplayCount(30);
                      setHighlightIdx(-1);
                      textFilterRef.current?.focus();
                    }}
                    className="w-5 h-5 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-600 hover:bg-gray-200 dark:hover:text-gray-300 dark:hover:bg-gray-600 transition-colors shrink-0"
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor">
                      <path
                        fillRule="evenodd"
                        d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </button>
                )}
            {onNewCustomer && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                }}
                onClick={onNewCustomer}
                className="customer-search-create-row customer-candidate-create"
              >
                <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                  <path d="M8 9a3 3 0 100-6 3 3 0 000 6zM8 11a6 6 0 016 6H2a6 6 0 016-6zM16 7a1 1 0 10-2 0v1h-1a1 1 0 100 2h1v1a1 1 0 102 0v-1h1a1 1 0 100-2h-1V7z" />
                </svg>
                {t('ui.customerSearch.newCustomer')}
                <span className="ml-auto text-[10px] text-content-tertiary font-normal">
                  Ctrl+N
                </span>
              </button>
            )}
                <span className="text-xs text-content-tertiary shrink-0 font-medium">
                  {textFilter || displayResults.length !== results.length
                    ? t('ui.customerSearch.countFiltered', {
                        filtered: filteredResults.length,
                        total: totalCount ?? results.length,
                      })
                    : totalCount != null && totalCount > results.length
                      ? t('ui.customerSearch.countLoaded', { loaded: results.length, total: totalCount })
                      : t('ui.customerSearch.count', { count: results.length })}
                </span>
              </div>
            )}
            {/* 🔴 欄の下の固定 18px（裁定 111）：左に打っている車牌と「Enterで確定」、右に 一致・未登録・違う の数 */}
            {plateMode && (
              <div data-testid="candidate-plate-meta" className="flex h-[18px] items-center gap-2 overflow-hidden whitespace-nowrap border-b border-line bg-surface-card px-4 text-[11px] leading-none">
                {camera?.peek && <YardPlatePeek mark={camera.peek} />}
                <span data-testid="candidate-plate-typed" className="min-w-0 truncate font-semibold text-blue-600 dark:text-blue-400">
                  {typedPreview ? t('ui.customerSearch.plateFilter.typedHint', {
                    plate: [typedPreview.plateRegion ?? sortPlate?.plateRegion, typedPreview.plateClass ?? sortPlate?.plateClass,
                      typedPreview.plateKana ?? sortPlate?.plateKana].filter(Boolean).join(' '),
                  }) : ''}
                </span>
                {plateSplit.standing.size > 0 && (
                  <span data-testid="candidate-plate-filter-count" className="ml-auto text-content-tertiary tabular-nums">
                    {t('ui.customerSearch.plateFilter.count', {
                      match: [...plateSplit.standing.values()].filter((v) => v === 'match').length,
                      unknown: [...plateSplit.standing.values()].filter((v) => v === 'unknown').length,
                      mismatch: plateSplit.mismatched.length,
                    })}
                  </span>
                )}
              </div>
            )}
            {/* 販売なのに候補が仕入先だけ = 取引区分の切り忘れの可能性（F8-B1）。
                候補は消さない — 一回限りの売り先も選べる必要があるため、注意だけ出す。 */}
            {salesModeNoPartner && (
              <div className="px-3 py-2 border-b border-line bg-orange-500/10 text-[11px] text-orange-700 dark:text-orange-400 font-medium">
                {t('ui.customerSearch.salesModeNoPartner')}
              </div>
            )}
            {/* 拼音 → 名字の候補。打った字がそのまま社名かもしれないので、
                当たったときだけ出す（当たらなければ 0 件で、この塊ごと消える） */}
            {onPickSurname && surnameHits && surnameHits.length > 0 && (
              <div className="border-b border-line">
                <div className="px-3 py-1 text-[10px] text-content-tertiary bg-surface-2">
                  {t('ui.customerSearch.surnameHint')}
                </div>
                {surnameHits.map((s, i) => (
                  <button
                    type="button"
                    key={s.kanji}
                    ref={(el) => {
                      if (el) customerRowRefs.current.set(i, el);
                      else customerRowRefs.current.delete(i);
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={() => onPickSurname?.(s.kanji, s.kana)}
                    onMouseEnter={() => {
                      if (!scrollLock) setHighlightIdx(i);
                    }}
                    className={`flex w-full items-baseline gap-2 px-3 py-2 text-left cursor-pointer transition-colors ${highlightIdx === i ? 'bg-blue-500/10 dark:bg-blue-500/15' : 'hover:bg-blue-500/10'}`}
                  >
                    <span className="text-base font-bold text-content">{s.kanji}</span>
                    <span className="text-[11px] text-blue-600 dark:text-blue-400">{s.kana}</span>
                    <span className="ml-auto text-[10px] text-content-tertiary font-mono">{s.pinyin}</span>
                  </button>
                ))}
              </div>
            )}
            {/* 0 人のとき、消したのは打った文字で車牌ではないと言う（新規と取り違えない・D 稿 ⑤） */}
            {plateMode && filteredResults.length === 0 && filterTokens.length > 0 && (
              <div data-testid="candidate-text-filter-empty" className="px-3 py-4 text-center text-sm text-content-secondary">
                <b className="text-content">{t('ui.customerSearch.plateFilter.emptyByText', { words: filterTokens.map((w) => `「${w}」`).join('') })}</b>
                <div className="mt-1 text-xs text-content-tertiary">{t('ui.customerSearch.plateFilter.emptyByTextHint')}</div>
              </div>
            )}
            {filteredResults.slice(0, displayCount).map((c, idx) => {
              const photos = parsePhotos(c.photo);
              const firstSrc = photos[0] ? toSrc(photos[0]) : null;
              const isEditing = editingId === c.id;
              const isSelected = selectedCustomerId != null && c.id === selectedCustomerId;
              // 右の「履歴」釦で、この客の全履歴（移行前も含む）の浮動パネルが出る（10-24 までは実績の数字が引き金）。
              // 実績が 1 件も無い客は開いても空なので、釦を出さない
              const hasHistory = (c.totalTransactions ?? 0) > 0 || (c.visitCount12m ?? 0) > 0;
              // customer 行の絶対 index は拼音候補行ぶんだけ後ろにずれる(surnameOffset)
              const absIdx = idx + surnameOffset;
              const isHighlighted = highlightIdx === absIdx;
              return (
                <div
                  key={c.id}
                  ref={(el) => {
                    if (isEditing && editPanelRef)
                      (editPanelRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
                    if (el) customerRowRefs.current.set(absIdx, el);
                    else customerRowRefs.current.delete(absIdx);
                  }}
                  className={`border-b border-line last:border-0 ${isSelected ? 'border-l-[3px] border-l-blue-500 bg-blue-50 dark:bg-blue-900/20' : ''} ${isHighlighted && !isSelected ? 'bg-blue-50/70 dark:bg-blue-900/15' : ''}`}
                >
                  <CustomerCandidateRow customer={c} testMode={counterTestMode} context={previewContext}
                    onPreviewChange={holdPreviewOpen} thumbStore={thumbStore}
                    salesMode={salesMode} highlighted={isHighlighted}
                    onSelect={() => { if (isEditing) flushAndClose(); pickCandidate(c); }}
                    onContinue={onSelectAndContinue && !customerIsSellTarget(c) ? (contact?: CustomerContact) => { if (isEditing) flushAndClose(); pickCandidate(c, true, contact); } : undefined}
                    onHover={() => { if (!scrollLock) setHighlightIdx(absIdx); }}
                    identity={<>                        <span className="min-w-0 md:min-w-[auto] text-sm font-bold text-content leading-tight">
                          <FuriganaText
                            name={c.name}
                            kana={c.nameKana}
                            rtClassName="text-[10px] text-content-tertiary font-normal"
                          />
                        </span>
                        {/* 統合された旧顧客名・旧車番でヒットした場合の説明チップ（F4） */}
                        {/* この車号で伝票を切ったことがある（档案の車号とは違う車）—— 候補に出た根拠（大王 2026-10-12・6988） */}
                        {c.slipPlateLastUsedAt && (c.plateNo ?? '').trim() !== (typedPlateNo ?? '').trim() && (
                          <span data-testid="candidate-slip-plate-used"
                            className="shrink-0 text-[10px] font-medium accent-blue-bg accent-blue px-1.5 py-0.5 rounded whitespace-nowrap">
                            {t('ui.customerSearch.slipPlateUsed', {
                              date: `${Number(c.slipPlateLastUsedAt.slice(5, 7))}/${Number(c.slipPlateLastUsedAt.slice(8, 10))}`,
                            })}
                          </span>
                        )}
                        {samePartners.get(c.id) && (
                          <span data-testid="candidate-same-person"
                            title={t('ui.customerSearch.samePersonTitle')}
                            className="shrink-0 text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded whitespace-nowrap">
                            {t('ui.customerSearch.samePerson', { name: samePartners.get(c.id)?.name ?? '' })}
                          </span>
                        )}
                        {plateSplit.standing.get(c.id) === 'match' && (camera?.detailFromCamera ? (
                          <span data-testid="candidate-plate-match" data-source="camera"
                            className="shrink-0 text-[10px] font-bold bg-[#0071e3]/10 text-[#0071e3] dark:text-[#8eb6ff] px-1.5 py-0.5 rounded whitespace-nowrap">
                            {t('ui.yard.cameraMatch')}
                          </span>
                        ) : (
                          <span data-testid="candidate-plate-match"
                            className="shrink-0 text-[10px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 rounded whitespace-nowrap">
                            {t('ui.customerSearch.plateFilter.match')}
                          </span>
                        ))}
                        {plateSplit.standing.get(c.id) === 'mismatch' && (
                          <span data-testid="candidate-plate-mismatch"
                            className="shrink-0 text-[10px] font-bold bg-red-500/10 text-red-600 dark:text-red-400 px-1.5 py-0.5 rounded whitespace-nowrap">
                            {t('ui.customerSearch.plateFilter.mismatch')}
                          </span>
                        )}
                        {c.matchedFormerIdentity && (
                          <span
                            title={t('ui.customerSearch.formerIdentityTitle')}
                            className="shrink-0 text-[10px] font-medium accent-purple-bg accent-purple px-1.5 py-0.5 rounded whitespace-nowrap"
                          >
                            {t('ui.customerSearch.formerPrefix')}
                            {[c.formerName, c.formerPlateNo].filter(Boolean).join('／') ||
                              t('ui.customerSearch.formerMerged')}
                          </span>
                        )}
                        {/* 売り先（買い手）の目印。販売モードに限らず常時 — 仕入で買い手を
                            選びかけたときの気付きになる（F8-B1） */}
                        {customerIsSellTarget(c) && (
                          <span
                            title={t('ui.customerSearch.salesPartnerTitle')}
                            className="shrink-0 text-[10px] font-bold bg-orange-500/15 text-orange-600 dark:text-orange-400 px-1.5 py-0.5 rounded whitespace-nowrap"
                          >
                            {t('ui.customerSearch.salesPartnerBadge')}
                          </span>
                        )}
                        {/* 本人確認書類の控えが無い客の目印。**候補の時点で見えるのが要点** ——
                            選んでから気づくより、客がまだ車から降りたところで分かるほうが早い。
                            ⚠️ `=== false` で見る。項目が付いてこない応答（Jackson の non_null や
                            この列を返さない古い経路）を「未コピー」と決めつけない */}
                        {c.idDocumentCopied === false && !customerIsSellTarget(c) && (
                          <span
                            title={t('idDoc.badge.missing')}
                            className="shrink-0 text-[10px] font-bold accent-red-bg accent-red border accent-red-border px-1.5 py-0.5 rounded whitespace-nowrap"
                          >
                            {t('idDoc.cell.missing')}
                          </span>
                        )}
                        {isSelected && (
                          <span className="shrink-0 text-[10px] font-semibold text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/40 px-1.5 py-0.5 rounded">
                            {t('ui.customerSearch.selected')}
                          </span>
                        )}
</>}
                    details={<div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        {/* 🔴 存档の証件の氏名。客名が足りない／表記が違うときは、押せば客名を証件の氏名へ直す（大王 2026-10-13・操作員の明示操作だけ） */}
                        {c.idDocumentName && c.idNameRelation && (
                          <span data-testid="candidate-id-name" className="basis-full flex items-center gap-1.5 flex-wrap text-xs">
                            <span className="text-content-tertiary">{t('ui.customerSearch.idName.label')}</span>
                            <span className="font-bold text-content">{c.idDocumentName}</span>
                            {c.idNameRelation === 'EXPANDS' && (
                              <span className="font-bold px-1.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">{t('ui.customerSearch.idName.short')}</span>
                            )}
                            {c.idNameRelation === 'NOTATION' && (
                              <span className="font-bold px-1.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">{t('ui.customerSearch.idName.notation')}</span>
                            )}
                            {c.idNameRelation === 'DIFFERENT' && (
                              <span className="font-bold px-1.5 rounded-full bg-red-500/10 text-red-600 dark:text-red-400">{t('ui.customerSearch.idName.different')}</span>
                            )}
                            {c.idNameRelation === 'BIRTH_MISMATCH' && (
                              <span className="font-bold px-1.5 rounded-full bg-red-500/10 text-red-600 dark:text-red-400">{t('ui.customerSearch.idName.birthMismatch')}</span>
                            )}
                            {maintenance && (c.idNameRelation === 'EXPANDS' || c.idNameRelation === 'NOTATION') && (
                              <button type="button" data-testid="candidate-id-name-apply"
                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); void renameToIdName(c); }}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); void renameToIdName(c); } }}
                                className="px-2 py-0.5 rounded-md font-bold accent-blue accent-blue-bg border border-current hover:opacity-90">
                                {t(c.idNameRelation === 'EXPANDS' ? 'ui.customerSearch.idName.apply' : 'ui.customerSearch.idName.applyNotation')}
                              </button>
                            )}
                          </span>
                        )}
                        {/*
                          「いつも○○」— 見分けの材料。名前・金額・回数・最終取引日は
                          目の前のトラックを見ても確かめられないが、これは荷台を見れば合う。
                          同じ車号に同姓が並んだとき（8 に佐藤が 3 人など）ここで分かれる。
                          過半に満たない客には後端が付けない（誤認の材料にしないため）。
                          配色憲法に従い語義色は使わない — これは警告でも状態でもない。
                        */}
                        {c.usualProduct && (
                          <span className="text-xs text-content-secondary whitespace-nowrap">
                            <span className="text-content-tertiary">{t('ui.customerSearch.usualPrefix')}</span>
                            <span className="font-medium">{c.usualProduct}</span>
                          </span>
                        )}
                        {c.features && (
                          <span className="text-xs text-content-secondary line-clamp-2" title={c.features}>
                            {c.features}
                          </span>
                        )}
                        {!c.corporate && c.counterEvidence?.requiresContact !== true && c.primaryContactName && (
                          <span className="text-xs text-content-secondary whitespace-nowrap">
                            <span className="text-content-tertiary">{t('ui.customerSearch.contactPrefix')}</span>
                            <span className="font-medium">{c.primaryContactName}</span>
                            {c.primaryContactPhone && <span className="tabular-nums"> · {c.primaryContactPhone}</span>}
                          </span>
                        )}
                        {c.hasRelatedImages && (
                          <span className="text-xs text-content-tertiary whitespace-nowrap" title={t('ui.customerSearch.imagesHint')}>
                            {t('ui.customerSearch.imagesAvailable')}
                          </span>
                        )}
                        {c.tags && c.tags.length > 0 && (
                          <div className="flex gap-1.5">
                            {c.tags.slice(0, 3).map((tag, i) => (
                              <span
                                key={i}
                                className="text-xs accent-blue-bg accent-blue px-2 py-0.5 rounded-full"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
}
                    // 🔴 車牌の札も押せば行と同じく客を選ぶ（大王 2026-10-24 問答卡「点哪里都选客」）。
                    //    車牌の詳細を直すのは「編集」の中（ここで弹窗を開くと選べず客を待たせた・7445）
                    plate={row => <span data-testid="candidate-plate" className="cursor-pointer shrink-0">
                          <CandidatePlateSlot customer={c} visitPlateNo={typedPlateNo}
                            renderCard={(shown, action) => <CandidatePlateCard customer={shown} action={action} />}
                            onHold={holdPreviewOpen}
                            onPick={car => { if (isEditing) flushAndClose(); chooseCar(c, car); }}
                            newCar={{ row, typedPlateNo, onRestoreFocus: focusSearchField,
                              onRegister: (car, from, continueToCounter) => { if (isEditing) flushAndClose(); registerNewCar(c, car, from, continueToCounter); },
                              onPickOwn: (car, continueToCounter) => { if (isEditing) flushAndClose(); chooseCar(c, car, continueToCounter); } }} />
                        </span>}
                    // 実績の数字も押せば客を選ぶ（10-24 問答卡）。全履歴の窓は右の「履歴」釦から開く
                    history={                    <div className="hidden md:block shrink-0 text-left">
                      {c.totalTransactions != null && c.totalTransactions > 0 ? (
                        <>
                          <div className="text-[11px] text-content-tertiary">
                            ¥{(c.totalAmount ?? 0).toLocaleString()}
                          </div>
                          <div className="text-[11px] text-content-tertiary">
                            {t('ui.customerSearch.transactionCount', { count: c.totalTransactions })}
                            {c.lastTransactionAt && (
                              <span className="ml-1.5">
                                {t('ui.customerSearch.lastLabel')}{' '}
                                {new Date(c.lastTransactionAt).toLocaleDateString('ja-JP', {
                                  month: 'short',
                                  day: 'numeric',
                                })}
                              </span>
                            )}
                          </div>
                        </>
                      ) : c.visitCount12m != null && c.visitCount12m > 0 ? (
                        /* 9/1 リセットで totalTransactions が 0 に戻った客の代わりの材料。
                           archive を含めた直近12か月の実績（Phase 0, vehicle-plate-customer-matching）。
                           配色憲法どおり語義色は使わない — 警告でも状態でもない */
                        <div className="text-xs text-content-tertiary">
                          {t('ui.customerSearch.visitCount12m', { count: c.visitCount12m })}
                          {c.lastVisitAt && (
                            <span className="ml-1.5">
                              {t('ui.customerSearch.lastLabel')}{' '}
                              {new Date(c.lastVisitAt).toLocaleDateString('ja-JP', {
                                month: 'short',
                                day: 'numeric',
                              })}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="text-xs text-content-tertiary">{t('ui.customerSearch.noTransaction')}</div>
                      )}
                    </div>}
                    actions={maintenance ? <div className="hidden md:flex shrink-0 items-center gap-1">
                      {hasHistory && (
                        <button
                          type="button"
                          data-testid="candidate-open-history"
                          title={t('ui.customerSearch.openHistoryTitle')}
                          {...customerHistoryTriggerProps}
                          // 選択にはしない・入力欄の焦点も奪わない（鉛筆釦と同じ作法）
                          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); toggleCustomerHistory(c.id); }}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleCustomerHistory(c.id); } }}
                          className="h-8 flex items-center justify-center gap-1 px-1.5 rounded-lg transition-all text-content-tertiary hover:text-blue-500 hover:bg-surface-hover"
                        >
                          <svg className="w-4 h-4" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" /><path d="M10 6v4l2.5 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                          <span>{t('ui.customerSearch.candidate.history')}</span>
                        </button>
                      )}
                      <button
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleEdit(c);
                        }}
                        className={`h-8 flex items-center justify-center gap-1 px-1.5 rounded-lg transition-all ${
                          isEditing
                            ? 'accent-blue accent-blue-bg'
                            : 'text-content-tertiary hover:text-blue-500 hover:bg-surface-hover'
                        }`}
                        type="button"
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleEdit(c); } }}
                        title={t('ui.customerSearch.editFeaturesTitle')}
                      >
                        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                          <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                        </svg>
                        <span>{t('ui.customerSearch.candidate.edit')}</span>
                      </button>
                      <button
                        type="button"
                        data-testid="candidate-open-detail"
                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); openDetail(c); }}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openDetail(c); } }}
                        className="h-8 flex items-center justify-center gap-1 px-1.5 rounded-lg transition-all text-content-tertiary hover:text-blue-500 hover:bg-surface-hover"
                        title={t('ui.customerSearch.openDetailTitle')}
                      >
                        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3.5" y="3" width="13" height="14" rx="2" stroke="currentColor" strokeWidth="1.6" /><path d="M7 7.5h6M7 10.5h6M7 13.5h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                        <span>{t('ui.customerSearch.candidate.detail')}</span>
                      </button>
                      {canMerge && samePartners.get(c.id) && (
                        <button
                          type="button"
                          data-testid="candidate-merge"
                          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); openMerge(c, samePartners.get(c.id)!); }}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openMerge(c, samePartners.get(c.id)!); } }}
                          className="h-8 flex items-center justify-center gap-1 px-2 rounded-lg transition-all font-semibold accent-blue accent-blue-bg hover:opacity-90"
                          title={t('ui.customerSearch.mergeTitle', { name: samePartners.get(c.id)?.name ?? '' })}
                        >
                          <span>{t('ui.customerSearch.candidate.merge')}</span>
                        </button>
                      )}
                      <button
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDeleteError(null);
                          setDeletingId(deletingId === c.id ? null : c.id);
                        }}
                        className={`h-8 flex items-center justify-center gap-1 px-1.5 rounded-lg transition-all ${
                          deletingId === c.id
                            ? 'text-red-500 bg-red-500/10'
                            : 'text-content-tertiary hover:text-red-500 hover:bg-surface-hover'
                        }`}
                        type="button"
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setDeletingId(deletingId === c.id ? null : c.id); } }}
                        title={t('ui.customerSearch.deleteCustomerTitle')}
                      >
                        <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                          <path
                            fillRule="evenodd"
                            d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </button>
                    </div> : null}
                    photo={firstSrc && <button type="button" className="customer-candidate-photo" aria-label={t('ui.customerSearch.imagesHint')}
                      data-testid="candidate-reference-photo"
                      // 写真は hover で見せるだけ。押したら行と同じく客を選ぶ（大王 10-12「点击了没反应」・#774）
                      onMouseDown={e => { e.preventDefault(); e.stopPropagation(); if (isEditing) flushAndClose(); pickCandidate(c); }}
                      onClick={e => e.stopPropagation()}
                      onFocus={e => handlePhotoEnter(e, photos)} onBlur={handlePhotoLeave}
                      onMouseEnter={e => handlePhotoEnter(e, photos)} onMouseLeave={handlePhotoLeave}>
                      <img src={firstSrc} alt={c.name} className="w-5 h-5 rounded object-cover" />
                      {t('ui.customerSearch.imagesAvailable')}
                    </button>}
                  />

                  {/* Delete confirmation */}
                  {deletingId === c.id && (
                    <div
                      data-delete-confirm={c.id}
                      className="px-3 py-2 bg-red-500/5 border-t border-red-500/20 flex items-center justify-between"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                    >
                      <div className="text-xs text-red-600 dark:text-red-400 font-medium min-w-0 flex-1">
                        <span>{t('ui.customerSearch.deleteConfirm', { name: c.name })}</span>
                        <ReservedSlot heightClass="h-8" className="mt-1" testId="customer-delete-notice-slot">
                          {deleteError?.id === c.id
                            ? <p data-no-jump="reserved" role="alert" className="line-clamp-2" title={deleteError.message}>{deleteError.message}</p>
                            : (() => {
                                const notice = deleteConfirmNotice(c.id, deletePreview);
                                if (notice.kind === 'checking') return <p data-no-jump="reserved" className="font-normal text-content-tertiary">{t('ui.customerSearch.deleteChecking')}</p>;
                                if (notice.kind === 'none') return null;
                                const items = notice.warnings.map(w => t(deleteWarningKey(w))).join(' ／ ');
                                return <p data-no-jump="reserved" data-testid="customer-delete-warnings" className="line-clamp-2 font-normal text-amber-700 dark:text-amber-300" title={items}>{t('ui.customerSearch.deleteWarnings', { items })}</p>;
                              })()}
                        </ReservedSlot>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-3">
                        <button
                          type="button"
                          disabled={pendingDeleteId !== null}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setDeleteError(null);
                            setDeletingId(null);
                          }}
                          className="text-xs px-3 py-1 rounded-md bg-surface-card border border-line text-content hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
                        >
                          {t('ui.common.cancel')}
                        </button>
                        <button
                          type="button"
                          disabled={pendingDeleteId !== null}
                          aria-busy={pendingDeleteId === c.id}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleDeleteCustomer(c);
                          }}
                          className="text-xs px-3 py-1 rounded-md bg-red-500 text-white hover:bg-red-600 transition-colors font-semibold disabled:opacity-50"
                        >
                          {t(pendingDeleteId === c.id ? 'ui.customerSearch.deleting' : 'ui.customerSearch.deleteConfirmYes')}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline edit panel — auto-save, Enter to close, Esc to close */}
                  {isEditing && (
                    <div
                      ref={(el) => {
                        if (!el) return;
                        // Scroll to show the top of the edit panel — run only once on mount
                        if (el.dataset.scrolled) return;
                        el.dataset.scrolled = 'pending';
                        const timer = setTimeout(() => {
                          el.dataset.scrolled = 'done';
                          // 100ms の間に閉じた（卸载された）パネルは滚らせない（テスト環境の撤去後に window が無く落ちた）
                          if (!el.isConnected) return;
                          const scrollParent = el.closest('.customer-dropdown-scroll') as HTMLElement | null;
                          if (!scrollParent) return;
                          const elRect = el.getBoundingClientRect();
                          const scrollRect = scrollParent.getBoundingClientRect();
                          const currentScroll = scrollParent.scrollTop;
                          // Scroll so the top of the edit panel is visible
                          const targetScroll = currentScroll + (elRect.top - scrollRect.top);
                          const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                          // jsdom の要素には scrollTo が無い（テストが 100ms より長い便だけ Uncaught で Errors 1 になっていた・2026-11-13）
                          if (typeof scrollParent.scrollTo === 'function') scrollParent.scrollTo({ top: targetScroll, behavior: reduceMotion ? 'auto' : 'smooth' });
                          else scrollParent.scrollTop = targetScroll;
                        }, 100);
                        // 卸载（または描き直しで ref が付け替わる）ときは timer を片付ける。まだ滚っていなければ印を戻し、付け直した ref がもう一度だけ予約する
                        return () => {
                          clearTimeout(timer);
                          if (el.dataset.scrolled === 'pending') delete el.dataset.scrolled;
                        };
                      }}
                      className="px-3.5 pb-3 pt-2.5 border-t-2 border-blue-400/30 bg-gradient-to-b from-blue-50/50 to-transparent dark:from-blue-950/20 dark:to-transparent"
                      onPointerDown={(e) => {
                        const tag = (e.target as HTMLElement).tagName;
                        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'BUTTON' && tag !== 'SELECT') {
                          e.preventDefault();
                        }
                      }}
                    >
                      {/* ⓪ 顧客名・ふりがな・車号 — 就地訂正（大王裁定 2026-09-16 Q1〜Q3）。
                          打鍵ごとには保存しない: Enter／外へ出る／保存釦で送る。判断は utils/customerConflict.ts */}
                      <div className="mb-2.5">
                        <div className="flex items-center gap-1.5 mb-1">
                          <svg className="w-3 h-3 text-blue-600 dark:text-blue-400" viewBox="0 0 20 20" fill="currentColor">
                            <path d="M10 2a4 4 0 100 8 4 4 0 000-8zM3 17a7 7 0 0114 0H3z" />
                          </svg>
                          <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-300 tracking-wide uppercase">
                            {t('ui.customerSearch.edit.identitySection')}
                          </span>
                        </div>
                        <div className="grid grid-cols-[1fr_1fr_5.5rem] gap-1.5">
                          <input
                            type="text"
                            value={editIdentity.name}
                            placeholder={t('ui.customerSearch.edit.namePlaceholder')}
                            onChange={(e) => {
                              const v = e.target.value;
                              setEditIdentity((p) => ({ ...p, name: v }));
                              setIdentityError(null);
                            }}
                            onFocus={(e) => e.stopPropagation()}
                            className="w-full px-2.5 py-1.5 text-xs border border-line rounded-lg focus:border-blue-400 focus:ring-1 focus:ring-blue-400 outline-none bg-surface-input text-content"
                          />
                          <input
                            type="text"
                            value={editIdentity.kana}
                            placeholder={t('ui.customerSearch.edit.kanaPlaceholder')}
                            onChange={(e) => {
                              const v = e.target.value;
                              setEditIdentity((p) => ({ ...p, kana: v, kanaTouched: true }));
                            }}
                            onFocus={(e) => e.stopPropagation()}
                            className="w-full px-2.5 py-1.5 text-xs border border-line rounded-lg focus:border-blue-400 focus:ring-1 focus:ring-blue-400 outline-none bg-surface-input text-content"
                          />
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={t('ui.customerSearch.edit.plateNoLabel')}
                            value={editIdentity.plateNo}
                            onChange={(e) => {
                              const v = normalizePlateNoDraft(e.target.value);
                              setEditIdentity((p) => ({ ...p, plateNo: v }));
                              setIdentityError(null);
                            }}
                            onFocus={(e) => e.stopPropagation()}
                            className={`w-full px-2.5 py-1.5 text-xs font-mono font-bold text-center border rounded-lg focus:border-blue-400 focus:ring-1 focus:ring-blue-400 outline-none bg-surface-input text-content ${identityError?.rival ? 'border-red-500' : 'border-line'}`}
                            aria-invalid={identityError?.rival ? true : undefined}
                          />
                        </div>
                        {/* 案内の一行が、誤りのときは同じ場所で赤い一行に替わる（高さ 2 行分で固定）。
                            🔴 最高指示 111／D 草稿 1q5KQBbEtZegrNymWk3U9p ⑥: 以前は下へ高さの変わる赤い箱を差し込み、
                            保存釦や車牌の欄を押し下げていた。詳細と出口（この客を選ぶ・統合・元に戻す）は「詳しく」の浮かぶ小窓へ */}
                        <div className="relative mt-1" data-testid="cs-identity-line-slot">
                          <div
                            data-no-jump="replace"
                            data-testid="cs-identity-line"
                            role={identityError ? 'alert' : undefined}
                            className={`flex h-[30px] items-start gap-1.5 overflow-hidden text-[10px] leading-[15px] ${identityError ? 'font-semibold text-red-700 dark:text-red-300' : 'text-content-tertiary'}`}
                          >
                            {identityError ? (
                              <>
                                <span className="min-w-0 flex-1 line-clamp-2">
                                  <span aria-hidden>⚠ </span>
                                  <span>{identityError.rival
                                    ? t('ui.customerSearch.edit.conflictInline', { name: identityError.rival.name ?? '', id: identityError.rival.id })
                                    : identityError.text}</span>
                                </span>
                                <button
                                  type="button"
                                  data-testid="cs-identity-detail-toggle"
                                  aria-expanded={identityDetailOpen}
                                  data-cs-identity-action=""
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setIdentityDetailOpen((v) => !v);
                                  }}
                                  // キーボード（Enter・Space）の押下は detail === 0 の click で来る。マウスは上の mousedown で済んでいる
                                  onClick={(e) => { if (e.detail === 0) setIdentityDetailOpen((v) => !v); }}
                                  className="shrink-0 underline underline-offset-2 hover:text-red-900 dark:hover:text-red-100"
                                >
                                  {t('ui.customerSearch.edit.conflictDetails')}
                                </button>
                              </>
                            ) : (
                              <span className="line-clamp-2">{t('ui.customerSearch.edit.identityHint')}</span>
                            )}
                          </div>
                          {identityError && identityDetailOpen && (
                            <div
                              data-no-jump="float"
                              data-testid="cs-identity-detail"
                              className="absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 px-2.5 py-1.5 text-xs text-content shadow-lg"
                            >
                              <p>{identityError.text}</p>
                              {identityError.rival && (
                                <p className="mt-1 text-[11px]">
                                  {t('ui.customerSearch.edit.conflictExisting', {
                                    name: identityError.rival.name ?? '',
                                    plateNo: identityError.rival.plateNo ?? '',
                                    id: identityError.rival.id,
                                  })}
                                </p>
                              )}
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {identityError.rival && (
                                  <button
                                    type="button"
                                    data-cs-identity-action=""
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      void selectRival(identityError.rival!);
                                    }}
                                    onClick={(e) => { if (e.detail === 0) void selectRival(identityError.rival!); }}
                                    className="px-2.5 py-1 text-xs font-semibold bg-blue-500 text-white rounded-lg hover:bg-blue-600"
                                  >
                                    {t('ui.customerSearch.edit.conflictSelect')}
                                  </button>
                                )}
                                {identityError.rival && !identityError.rival.merged && (
                                  <button
                                    type="button"
                                    data-cs-identity-action=""
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      // 顧客管理は PIN の関所の内側 — 新しいタブで開き、伝票は離れない
                                      window.open('/customers', '_blank', 'noopener');
                                    }}
                                    onClick={(e) => { if (e.detail === 0) window.open('/customers', '_blank', 'noopener'); }}
                                    className="px-2.5 py-1 text-xs font-semibold border border-line rounded-lg hover:bg-blue-500/10"
                                  >
                                    {t('ui.customerSearch.edit.conflictMerge')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  data-cs-identity-action=""
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    revertIdentityDraft();
                                  }}
                                  onClick={(e) => { if (e.detail === 0) revertIdentityDraft(); }}
                                  className="px-2.5 py-1 text-xs font-semibold border border-line rounded-lg hover:bg-blue-500/10"
                                >
                                  {t('ui.customerSearch.edit.revert')}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* ① ナンバープレート — 一体化パネル */}
                      <div className="mb-2.5">
                        <div className="flex items-center gap-1.5 mb-1">
                          <svg
                            className="w-3 h-3 text-green-600 dark:text-green-400"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                          >
                            <path d="M2 6a2 2 0 012-2h12a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" />
                          </svg>
                          <span className="text-[10px] font-semibold text-green-700 dark:text-green-400 tracking-wide uppercase">
                            {t('ui.customerSearch.edit.plateSection')}
                          </span>
                          <span className="text-xs font-mono font-bold text-content ml-auto">
                            {editIdentity.plateNo}
                          </span>
                        </div>
                        {/* 裁定 233: 押すたびに档案へ書く細い枠をやめ、大きい窓で「保存」したときだけ書く */}
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-content" data-testid="candidate-edit-plate-summary">
                            {[editPlate.region, editPlate.cls, editPlate.kana].filter(Boolean).join(' ') || t('customerDetail.notEntered')}
                          </span>
                          <button ref={editPlateButtonRef} type="button" className="system-action shrink-0 rounded-lg border border-line bg-surface-card px-3 py-1.5 text-sm font-semibold text-content hover:bg-surface-hover"
                            data-testid="candidate-edit-plate" onClick={() => setEditPlateOpen(true)}>{t('ui.customerSearch.edit.editPlate')}</button>
                        </div>
                        {editPlateOpen && editingId !== null && (
                          <PlateDetailModal
                            title={t('ui.customerSearch.edit.plateSection')}
                            customerId={editingId}
                            initial={{ region: editPlate.region, plateClass: editPlate.cls, kana: editPlate.kana, plateNo: editIdentity.plateNo }}
                            saveLabel={t('customerManagement.action.save')}
                            getAnchor={getEditPlateAnchor}
                            onCancel={closeEditPlate}
                            onSave={async (draft) => {
                              const updated = { region: draft.region, cls: draft.plateClass, kana: draft.kana };
                              const ok = await savePlateDetail(editingId, updated);
                              if (!ok) return false;
                              editPlateRef.current = updated;
                              setEditPlate(updated);
                              closeEditPlate();
                              return true;
                            }}
                          />
                        )}
                      </div>

                      {/* ② 特徴メモ — 2番目に頻繁 */}
                      <div className="mb-2.5">
                        <div className="flex items-center gap-1.5 mb-1">
                          <svg
                            className="w-3 h-3 text-amber-500 dark:text-amber-400"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                          >
                            <path
                              fillRule="evenodd"
                              d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
                              clipRule="evenodd"
                            />
                          </svg>
                          <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 tracking-wide uppercase">
                            {t('ui.customerSearch.edit.featuresSection')}
                          </span>
                        </div>
                        <input
                          type="text"
                          value={editFeatures}
                          onChange={(e) => handleFeaturesChange(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Enter' || e.key === 'Escape') {
                              e.preventDefault();
                              closeEdit();
                            }
                          }}
                          onFocus={(e) => e.stopPropagation()}
                          className="w-full px-2.5 py-1.5 text-xs border border-line rounded-lg focus:border-blue-400 focus:ring-1 focus:ring-blue-400 outline-none bg-surface-input text-content"
                          placeholder={t('ui.customerSearch.edit.featuresPlaceholder')}
                          autoFocus
                        />
                      </div>

                      {/* ③ 写真 — 頻度低め */}
                      <div>
                        <div className="flex items-center gap-1.5 mb-1">
                          <svg
                            className="w-3 h-3 text-violet-500 dark:text-violet-400"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                          >
                            <path
                              fillRule="evenodd"
                              d="M4 5a2 2 0 00-2 2v8a2 2 0 002 2h12a2 2 0 002-2V7a2 2 0 00-2-2h-1.586a1 1 0 01-.707-.293l-1.121-1.121A2 2 0 0011.172 3H8.828a2 2 0 00-1.414.586L6.293 4.707A1 1 0 015.586 5H4zm6 9a3 3 0 100-6 3 3 0 000 6z"
                              clipRule="evenodd"
                            />
                          </svg>
                          <span className="text-[10px] font-semibold text-violet-600 dark:text-violet-400 tracking-wide uppercase">
                            {t('ui.customerSearch.edit.photosSection')}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {editPhotos.map((photo, i) => (
                            <div
                              key={i}
                              className="relative w-16 h-16 rounded-lg overflow-hidden group/photo shadow-sm border border-line"
                            >
                              <img
                                src={toSrc(photo)}
                                alt={t('ui.customerSearch.edit.photoAlt', { index: i + 1 })}
                                className="w-full h-full object-cover"
                              />
                              <button
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleRemovePhoto(i);
                                }}
                                className="absolute inset-0 bg-black/40 opacity-0 group-hover/photo:opacity-100 transition-opacity flex items-center justify-center"
                              >
                                <svg className="w-4 h-4 text-white" viewBox="0 0 20 20" fill="currentColor">
                                  <path
                                    fillRule="evenodd"
                                    d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                                    clipRule="evenodd"
                                  />
                                </svg>
                              </button>
                            </div>
                          ))}
                          {editPhotos.length < 3 && (
                            <button
                              onMouseDown={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                fileRef.current?.click();
                              }}
                              className="w-16 h-16 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-500 hover:border-blue-400 flex items-center justify-center text-content-tertiary hover:text-blue-500 transition-colors"
                            >
                              <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                                <path
                                  fillRule="evenodd"
                                  d="M4 5a2 2 0 00-2 2v8a2 2 0 002 2h12a2 2 0 002-2V7a2 2 0 00-2-2h-1.586a1 1 0 01-.707-.293l-1.121-1.121A2 2 0 0011.172 3H8.828a2 2 0 00-1.414.586L6.293 4.707A1 1 0 015.586 5H4zm6 9a3 3 0 100-6 3 3 0 000 6z"
                                  clipRule="evenodd"
                                />
                              </svg>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 保存して閉じるボタン */}
                      <div className="mt-2 pt-1.5 border-t border-line flex items-center justify-between">
                        <span className={`text-[10px] ${identitySaved ? 'text-green-700 dark:text-green-400 font-semibold' : 'text-content-tertiary'}`}>
                          {identitySaved ?? t('ui.customerSearch.edit.closeHint')}
                        </span>
                        <button
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            flushAndClose();
                          }}
                          className="px-3 py-1 text-xs font-semibold bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors shadow-sm"
                        >
                          {t('ui.common.save')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {!salesMode && <p className="customer-candidate-note">{t('ui.customerSearch.candidate.archiveNote')}</p>}
            {/* Client-side batch: show more already-loaded items */}
            {filteredResults.length > displayCount && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={() => setDisplayCount((prev) => prev + 30)}
                className="w-full px-4 py-2.5 text-center text-xs font-medium text-blue-600 dark:text-blue-400 border-t border-line hover:bg-blue-50 dark:hover:bg-blue-900/20 cursor-pointer transition-colors"
              >
                {t('ui.customerSearch.showMore', { count: filteredResults.length - displayCount })}
              </button>
            )}
            {/* 車牌詳細が違う候補（別の車）は畳んである。押せば一番下に出す */}
            {plateSplit.mismatched.length > 0 && !mismatchShown && (
              <button type="button" data-testid="candidate-plate-mismatch-open"
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={() => setMismatchOpenFor(sortPlateKey)}
                className="w-full px-4 py-2 text-center text-xs font-medium text-blue-600 dark:text-blue-400 border-t border-line hover:bg-blue-50 dark:hover:bg-blue-900/20">
                {t('ui.customerSearch.plateFilter.showMismatch', { count: plateSplit.mismatched.length })}
              </button>
            )}
            {/* Server-side pagination: load next page (only when no text filter) */}
            {!textFilter && filteredResults.length <= displayCount && hasMore && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={() => onLoadMore?.()}
                className="w-full px-4 py-2.5 text-center text-xs font-medium text-blue-600 dark:text-blue-400 border-t border-line hover:bg-blue-50 dark:hover:bg-blue-900/20 cursor-pointer transition-colors"
              >
                {loading
                  ? t('ui.common.loading')
                  : t('ui.customerSearch.loadMore', {
                      loaded: results.length,
                      total: totalCount ?? '?',
                    })}
              </button>
            )}
            {/* 車号前方一致が上限で打ち切られた場合の案内（F8/P3-5） */}
            {truncated && (
              <div className="px-4 py-2.5 text-center text-xs text-gray-500 dark:text-gray-400 border-t border-line">
                {t('ui.customerSearch.truncatedHint')}
              </div>
            )}
          </div>
          {/* Resize edges & corners — only when content overflows */}
          {overflow.y && (
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              data-resize-edge={dropdownSide === 'top' ? 'n' : 's'}
              onMouseDown={(e) => startResize(e, dropdownSide === 'top' ? 'n' : 's')}
              className={`hidden md:block absolute border-0 bg-transparent p-0 ${dropdownSide === 'top' ? 'top-0' : 'bottom-0'} left-3 right-3 h-1.5 cursor-ns-resize z-10`}
            />
          )}
          {overflow.x && (
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              onMouseDown={(e) => startResize(e, 'e')}
              className="hidden md:block absolute border-0 bg-transparent p-0 top-3 bottom-3 right-0 w-1.5 cursor-ew-resize z-10"
            />
          )}
          {(overflow.x || overflow.y) && (
            <>
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                data-resize-edge={dropdownSide === 'top' ? 'ne' : 'se'}
                onMouseDown={(e) => startResize(e, dropdownSide === 'top' ? 'ne' : 'se')}
                className={`hidden md:block absolute border-0 bg-transparent p-0 ${dropdownSide === 'top' ? 'top-0 cursor-nesw-resize' : 'bottom-0 cursor-nwse-resize'} right-0 w-4 h-4 z-20`}
              />
              {/* Corner grip indicator */}
              <div className={`hidden md:block absolute ${dropdownSide === 'top' ? 'top-1 -scale-y-100' : 'bottom-1'} right-1.5 pointer-events-none opacity-30`}>
                <svg width="8" height="8" viewBox="0 0 8 8" className="text-content-tertiary">
                  <circle cx="6" cy="2" r="1" fill="currentColor" />
                  <circle cx="6" cy="6" r="1" fill="currentColor" />
                  <circle cx="2" cy="6" r="1" fill="currentColor" />
                </svg>
              </div>
            </>
          )}
        </CustomerDropdownLayer>

        {/* 写真プレビューも同じ可視領域へ収め、親のスクロールでは切らない。 */}
        {hoverPhotos && (
          <CustomerDropdownLayer
            anchorRef={hoverAnchorRef}
            width={Math.min(736, hoverPhotos.photos.length * 248 + 8)}
            maxHeight={Math.min(360, Math.ceil(hoverPhotos.photos.length / 3) * 240 + 16)}
            fillHeight
            onClose={() => setHoverPhotos(null)}
            className="bg-surface-card rounded-xl shadow-2xl border border-line p-2 pointer-events-none flex flex-col"
          >
            <div className="grid gap-2 flex-1 min-h-0" style={{
              gridTemplateColumns: `repeat(${Math.min(hoverPhotos.photos.length, 3)}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${Math.ceil(hoverPhotos.photos.length / 3)}, minmax(0, 1fr))`,
            }}>
              {hoverPhotos.photos.map((photo, i) => (
                <div key={i} className="min-w-0 min-h-0 rounded-lg overflow-hidden">
                  <img
                    src={toSrc(photo)}
                    alt={t('ui.customerSearch.edit.photoAlt', { index: i + 1 })}
                    className="w-full h-full object-contain"
                  />
                </div>
              ))}
            </div>
          </CustomerDropdownLayer>
        )}
      </>
    );
  }
);

export default CustomerSearchDropdown;
