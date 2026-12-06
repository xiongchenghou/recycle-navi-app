import { useState, useEffect, useRef, useCallback, useId } from 'react';
import type { MutableRefObject } from 'react';
import { customerPatchFromPick } from '../utils/companyApply';
import { useNavigate } from 'react-router-dom';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import type { Customer, CustomerDetail, CustomerListIdThumb, CustomerTransactionItem, Slip, Invoice, BillingRule, CustomerUpsertRequest } from '../types';
import { customerApi } from '../api/customers';
import { slipApi } from '../api/slips';
import { invoiceApi } from '../api/invoices';
import { billingRuleApi } from '../api/billingRules';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { compressImage, parsePhotos, serializePhotos } from '../utils/imageCompress';
import { toast } from 'sonner';
import PlateCard from './PlateCard';
import { SlipDetailItems, SlipDetailQuantitySummary } from './SlipDetailQuantities';
import { CustomerQuantitySummary, CustomerStatistics, CustomerTransactionRows } from './customer/CustomerQuantityViews';
import { useLayer } from '../hooks/useLayer';
import { isTopLayer } from '../utils/layerStack';
import {
  FEATURE_COLOR_CHIPS,
  FEATURE_TYPE_CHIPS,
  isChipActive,
  toggleFeatureChip,
} from '../utils/featureChips';
import { CardRow, CustomerKindField, PlateEditGrid } from './customer/CustomerProfileFields';
import InvoiceRegistrationPicker from './customer/InvoiceRegistrationPicker';
import { registrationEnteredText, showsTradeName } from '../utils/slipNameMode';
import { Button, Skeleton } from './ui';
import ConfirmDialog from './ConfirmDialog';
import HonninEntryLink from './legalLedger/HonninEntryLink';
import { getApiErrorMessage } from '../api/client';
import { useI18n } from '../i18n/useI18n';
import { ARCHIVE_FLOOR_DATE } from '../utils/purchaseMatrixPeriod';
import {
  resolveCustomerKind,
} from '../utils/customerKind';
import {
  ageOn,
  buildProfileCommit,
  changedDraftFields,
  draftFromDetail,
  type CustomerProfileDraft,
  type DraftField,
} from '../utils/customerProfileDraft';
import type { CustomerDataStatus } from '../utils/customerDataStatus';
import CustomerDataStatusMarks from './customer/CustomerDataStatusMarks';
import { CustomerListIdZoom } from './customer/CustomerListIdThumbCell';
import { customerIdThumbSrc } from '../hooks/useCustomerIdThumbs';
import { useIdDocumentStatus } from '../hooks/useIdDocumentStatus';
import { resolveIdDocumentBadge } from '../utils/idDocument';
import IdDocumentBadge from './customer/IdDocumentBadge';
import IdDocumentPanel from './customer/IdDocumentPanel';
import CustomerFaceOptOut from './customer/CustomerFaceOptOut';
import CustomerPriceNotifyRow from './customer/CustomerPriceNotifyRow';
import IdDocumentFillPanel from './customer/IdDocumentFillPanel';
import CustomerChangeHistory from './customer/CustomerChangeHistory';
import type { FilledCustomer } from '../api/idDocumentFill';
import DriverManager from './customer/DriverManager';
import InvoiceVerificationBadge from './customer/InvoiceVerificationBadge';
import FloatingNotice from './ui/FloatingNotice';
import { DateField } from './ui';
import SelectField from './ui/SelectField';

interface Props {
  customerId: number;
  onClose: () => void;
  /**
   * 🔴 <b>宿主が「閉じてよいか」をこの画面に訊くための受話口。</b>
   *
   * <p>ここへ入る関数を呼ぶと、× を押したのと<b>同じ道</b>（`requestClose` →
   * `requestLeave`）を通る —— 保存中なら断り、未保存があれば確認を出す。
   * <b>実際に閉じたときだけ `true`</b> を返す。</p>
   *
   * <p>要るのは<b>ブラウザの戻る</b>のため。戻るを受け取るのは宿主側の
   * `useBackClosesLayer` だが、未保存かどうかを知っているのはこの画面なので、
   * 宿主が `setXxx(null)` で直に外すと<b>確認を追い越して打った内容が消える</b>
   *（Escape で同じ壊れ方をしていたのが #225。戻るは同じ形のまま残っていた）。
   * 宿主は `onClose: () => closeRequestRef.current?.() ?? false` と繋ぐ。</p>
   */
  closeRequestRef?: MutableRefObject<(() => boolean) | null>;
  onCustomerUpdated?: (updated: Partial<Customer> & { id: number }) => void;
  /** 証明書画像を足した・消した後（顧客管理は一覧の「資料の状態」と人数を取り直す） */
  onIdDocumentsChanged?: () => void;
  /** 伝票入力画面から呼ばれた場合、この顧客を選択して伝票に反映 */
  onSelectCustomer?: (customer: CustomerDetail) => void;
  /**
   * 身分証の<b>画像</b>を見せてよいか。既定 false。
   *
   * <p>2026-09-05 の裁定に従い、顧客管理・取引履歴・売掛金の 3 入口で監査対象の
   * 閲覧を許可する。入口がこのフラグを明示し、画像の削除は別途 ADMIN 権限で守る。
   * 閲覧許可を削除許可として扱わない。</p>
   */
  allowIdDocumentImages?: boolean;
  /**
   * この画面が<b>宿主の帳簿でどの層として積まれているか</b>（`utils/layerStack`）。
   *
   * <p>Escape で自分を閉じてよいのは<b>自分が最前面のときだけ</b>で、その判定に使う。
   * 以前は「最前面が `customer-detail:` で始まらなければ閉じる」という<b>白名単</b>
   * だったが、その形は<b>宿主が自分の上に開いた層</b>には効かない —— 上に何か乗っていても
   * 「自分の内層ではない」＝閉じてよい、と読んでしまう。同じ Escape 1 回で
   * 上の層とこの画面が一緒に消える形で、直したはずの壊れ方がそのまま戻る。</p>
   *
   * <p>⚠️ <b>宿主は同じトークンで `useLayer` を呼ぶこと。</b> 渡すだけで登記を忘れると
   * この画面は帳簿に居ないので「最前面」に決してならず、Escape で閉じなくなる
   * （×と背景クリックは効くので閉じ込められはしないが、静かに操作感が変わる）。
   * 対応は `CustomerDetailModal.layerToken.guard.test.ts` が字面で固定している。</p>
   */
  layerToken: string;
  /**
   * 出し方。既定 `modal`（中央）。開単の候補から開くときは `drawer`（右から）—— 左の書きかけの伝票を隠さない
   * （大王 2026-10-12 問答卡「照这个做」）。中身は同じ。
   */
  presentation?: 'modal' | 'drawer';
  /**
   * 一覧の行が持っている「資料の状態」（後端 CustomerDataStatusSql の判定）。渡されたときだけ人物カードに
   * 4 つの点「証 名 住 電」を出す（顧客管理から開いたとき）。判定はここでし直さない。
   */
  dataStatus?: CustomerDataStatus | null;
  /**
   * 宿主の操作（大王 2026-10-25 客户页改版 ⑦「統合・隠す・削除を見えるところに」）。
   * 渡されたものだけ見出しに釦を出す。押すと<b>未保存の確認を通ってから</b>この画面を閉じ、宿主の操作へ渡す
   * （統合の窓・隠す／削除の確認は宿主が持つ —— 権限の判断もそちら）。
   */
  hostActions?: {
    merge?: () => void;
    hide?: { label: string; run: () => void };
    remove?: () => void;
  };
}

type Tab = 'history' | 'stats' | 'contacts' | 'invoices' | 'rules' | 'idDoc' | 'changes';

// Editing state belongs to one customer, including child plate/photo controls.
export default function CustomerDetailModal(props: Props) {
  return <CustomerDetailContent key={props.customerId} {...props} />;
}

function CustomerDetailContent({
  customerId,
  onClose,
  onCustomerUpdated,
  onIdDocumentsChanged,
  onSelectCustomer,
  allowIdDocumentImages = false,
  layerToken,
  closeRequestRef,
  presentation = 'modal',
  dataStatus,
  hostActions,
}: Props) {
  const drawer = presentation === 'drawer';
  const idBase = useId();
  const navigate = useNavigate();
  const { t, locale } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const addTabFromSlipCopy = useSlipTabStore((s) => s.addTabFromSlipCopy);
  const idDoc = useIdDocumentStatus(customerId);

  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailError, setDetailError] = useState(false);
  const [tab, setTab] = useState<Tab>('history');

  // 取引詳細
  const [selectedSlip, setSelectedSlip] = useState<Slip | null>(null);
  const [slipLoading, setSlipLoading] = useState(false);
  const [failedSlip, setFailedSlip] = useState<CustomerTransactionItem | null>(null);

  // 請求書
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [newInvoiceNo, setNewInvoiceNo] = useState('');

  // 開票ルール
  const [billingRules, setBillingRules] = useState<BillingRule[]>([]);
  const [newRule, setNewRule] = useState<{
    conditionType: string;
    conditionOperator: string;
    conditionValue: string;
    actionDescription: string;
  }>({ conditionType: 'AMOUNT', conditionOperator: 'LTE', conditionValue: '', actionDescription: '' });

  /**
   * 「編集」（大王 2026-10-25 客户页改版 ⑥・草稿 C）。平時は只読、押すと氏名・車牌・連絡先を<b>まとめて</b>直し、
   * 保存 1 回・取消 1 回。下書きは ref にも写す —— 閉じる確認・Escape は入力と同じ打鍵の中で読むので、
   * state の反映を待つと「打ったのに未保存と気づかず閉じる」隙ができる（旧 plateDirty と同じ理由）。
   * 組み立ては utils/customerProfileDraft の純関数（判断を JSX に書かない）。
   */
  const [editing, setEditing] = useState(false);
  const [draft, setDraftState] = useState<CustomerProfileDraft | null>(null);
  const draftRef = useRef<CustomerProfileDraft | null>(null);
  const editBase = useRef<CustomerProfileDraft | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  // Enter と保存釦が重なっても 1 本だけ送る（state の disabled は次の描画まで効かない）
  const editLock = useRef(false);
  const setDraft = useCallback((next: CustomerProfileDraft | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const [saving, setSaving] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // 人物カードの証明書（表）。開いたときに 1 回だけ引く（後端が閲覧監査を 1 行書く）
  const [idThumbTick, setIdThumbTick] = useState(0);
  const [idThumbResult, setIdThumbResult] = useState<{ key: string; record: CustomerListIdThumb | null } | null>(null);
  const [idZoom, setIdZoom] = useState<CustomerListIdThumb | null>(null);
  /** 国税庁で法人を探す画面。開いている間はこのモーダルの Escape を止める（下の効果を参照） */
  const [invoicePickerOpen, setInvoicePickerOpen] = useState(false);

  // 特徴メモ編集
  const [editFeatures, setEditFeatures] = useState(false);
  const [featuresValue, setFeaturesValue] = useState('');
  const featuresSaveTimer = useRef<number | null>(null);
  const featureQueue = useRef<Promise<void>>(Promise.resolve());
  const featureRevision = useRef(0);
  const featureValue = useRef('');
  const featureCommitted = useRef('');
  const featureDraft = useRef<string | null>(null);
  const [featureUnsaved, setFeatureUnsaved] = useState(false);
  // 「証件の内容で補う」の未保存の選択（勾選・直した値・同意）。閉じる前の確認に含める
  const fillDirty = useRef(false);
  const handleFillDirtyChange = useCallback((dirty: boolean) => {
    fillDirty.current = dirty;
  }, []);
  const handleFilled = useCallback((c: FilledCustomer) => {
    setDetail((d) => (d ? { ...d, name: c.name ?? d.name, address: c.address ?? null, postalCode: c.postalCode ?? null, birthDate: c.birthDate ?? null, idDocumentNo: c.idDocumentNo ?? null } : d));
    // 編集の最中に証件で補ったら、下書きの基準も新しい値へ。人がまだ触っていない欄は下書きも合わせる
    // （合わせないと、電話だけ直して保存したときに補ったばかりの住所を古い値で書き戻す —— 5 項目まとめて送るため）
    const base = editBase.current;
    const cur = draftRef.current;
    if (base && cur) {
      const filled: Partial<Record<DraftField, string>> = {
        address: c.address ?? '', postalCode: c.postalCode ?? '', birthDate: c.birthDate ?? '', idDocumentNo: c.idDocumentNo ?? '',
      };
      if (c.name != null) filled.name = c.name;
      const nextBase = { ...base };
      const nextDraft = { ...cur };
      for (const [k, v] of Object.entries(filled) as [DraftField, string][]) {
        if (cur[k].trim() === base[k].trim()) nextDraft[k] = v;
        nextBase[k] = v;
      }
      editBase.current = nextBase;
      setDraft(nextDraft);
    }
    // 書いた後の値だけを親へ渡す（undefined を渡すと一覧側の既存値を消してしまう）
    const patch: Partial<Customer> & { id: number } = { id: c.id };
    if (c.name != null) patch.name = c.name;
    if (c.address !== undefined) patch.address = c.address;
    if (c.birthDate !== undefined) patch.birthDate = c.birthDate;
    onCustomerUpdated?.(patch);
  }, [onCustomerUpdated, setDraft]);
  const pendingWrites = useRef(0);
  const [writeBusy, setWriteBusy] = useState(false);
  const photoBusy = useRef(false);
  const closePending = useRef(false);
  const [closeConfirm, setCloseConfirm] = useState(false);
  const leaveAction = useRef<(() => void) | null>(null);
  const confirmHost = useRef<HTMLDivElement>(null);

  // 取引履歴（ページング）
  const [transactions, setTransactions] = useState<CustomerTransactionItem[]>([]);
  const [txTotal, setTxTotal] = useState(0);
  const [txPage, setTxPage] = useState(0);
  const [txLoading, setTxLoading] = useState(false);
  const [txFailedPage, setTxFailedPage] = useState<number | null>(null);
  // Separate channels: retries or pagination must not invalidate unrelated reads.
  // 🔴 最高指示 111 ④: 開いた直後の読込（取引 1 頁目・請求書・開票ルール＝タブの件数）が全部返るまで骨架を出し、揃ってから一度で画く。
  // 失敗も「返った」に数える（失敗の行は取引一覧の場所に出る）。first* は顧客ごとの 1 回目だけを数える
  const [firstSettled, setFirstSettled] = useState(false);
  const readScope = useRef({ customerId, active: true, detail: 0, tx: 0, slip: 0, txBusy: false, firstTx: false, firstInv: false, firstRules: false });
  if (readScope.current.customerId !== customerId) {
    readScope.current = { customerId, active: true, detail: 0, tx: 0, slip: 0, txBusy: false, firstTx: false, firstInv: false, firstRules: false };
  }
  const markFirstRead = useCallback((scope: typeof readScope.current, key: 'firstTx' | 'firstInv' | 'firstRules') => {
    if (!scope.active || readScope.current !== scope) return;
    scope[key] = true;
    if (scope.firstTx && scope.firstInv && scope.firstRules) setFirstSettled(true);
  }, []);

  // 写真
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDetail = useCallback(async () => {
    const scope = readScope.current;
    const request = ++scope.detail;
    const current = () => scope.active && readScope.current === scope && scope.detail === request;
    setLoading(true);
    setDetailError(false);
    try {
      const res = await customerApi.getDetail(customerId);
      if (!current()) return;
      setDetail(res.data);
      setPhotos(parsePhotos(res.data.photo));
      featureValue.current = res.data.features || '';
      featureCommitted.current = res.data.features || '';
    } catch {
      if (current()) setDetailError(true);
    } finally {
      if (current()) setLoading(false);
    }
  }, [customerId]);

  const loadTransactions = useCallback(async (page: number) => {
    const scope = readScope.current;
    if (scope.txBusy) return;
    scope.txBusy = true;
    const request = ++scope.tx;
    const current = () => scope.active && readScope.current === scope && scope.tx === request;
    setTxLoading(true);
    setTxFailedPage(null);
    try {
      const res = await customerApi.getTransactions(customerId, page, 50);
      if (!current()) return;
      setTransactions(prev => page === 0 ? res.data.list : [...prev, ...res.data.list]);
      setTxTotal(res.data.total);
      setTxPage(page);
    } catch {
      if (current()) setTxFailedPage(page);
    } finally {
      if (scope.tx === request) scope.txBusy = false;
      if (current()) setTxLoading(false);
      if (current() && page === 0) markFirstRead(scope, 'firstTx');
    }
  }, [customerId, markFirstRead]);

  // A customer switch invalidates every previous read, including a pending slip detail.
  useEffect(() => {
    const scope = readScope.current;
    scope.active = true;
    setDetail(null);
    setPhotos([]);
    setSelectedSlip(null);
    setFailedSlip(null);
    setSlipLoading(false);
    setTransactions([]);
    setTxTotal(0);
    setTxPage(0);
    setInvoices([]);
    setBillingRules([]);
    setFirstSettled(false);
    void loadDetail();
    void loadTransactions(0);
    invoiceApi.getByCustomer(customerId).then(res => {
      if (scope.active && readScope.current === scope) setInvoices(res.data || []);
    }).catch(() => {}).finally(() => markFirstRead(scope, 'firstInv'));
    billingRuleApi.getByCustomer(customerId).then(res => {
      if (scope.active && readScope.current === scope) setBillingRules(res.data || []);
    }).catch(() => {}).finally(() => markFirstRead(scope, 'firstRules'));
    return () => {
      scope.active = false; scope.detail++; scope.tx++; scope.slip++; scope.txBusy = false;
      if (featuresSaveTimer.current) clearTimeout(featuresSaveTimer.current);
    };
  }, [customerId, loadDetail, loadTransactions, markFirstRead]);

  const beginWrite = useCallback(() => {
    const scope = readScope.current;
    pendingWrites.current++;
    setWriteBusy(true);
    const current = () => scope.active && readScope.current === scope;
    return { current, finish: () => {
      pendingWrites.current--;
      if (current()) setWriteBusy(pendingWrites.current > 0);
    } };
  }, []);

  /**
   * 登録番号（と picker が掃除した顧客名）の保存。手入力と picker の 2 経路が
   * まったく同じ書き込みをするので 1 本にまとめる。
   */
  const commitInvoiceRegistration = async (patch: CustomerUpsertRequest & { invoiceRegistration: string }) => {
    const write = beginWrite();
    setSaving(true);
    try {
      const response = await customerApi.update(customerId, patch);
      if (!write.current()) return false;
      setDetail((prev) => (prev ? { ...prev, ...response.data } : prev));
      onCustomerUpdated?.({ ...response.data, id: customerId });
      toast.success(t('customerDetail.registrationSaved'));
      return true;
    } catch (err) {
      if (!write.current()) return false;
      toast.error(getApiErrorMessage(err, t('customerDetail.saveFailed')));
      return false;
    } finally {
      write.finish();
      if (write.current()) setSaving(false);
    }
  };

  /** 「編集」を押した。今の主档から下書きを作る（地名は plateRegion を先に読む） */
  const startEdit = () => {
    if (!detail || saving || editSaving || closePending.current) return;
    const base = draftFromDetail(detail);
    editBase.current = base;
    editLock.current = false;
    setDraft(base);
    setEditing(true);
    setMoreOpen(false);
  };

  const exitEdit = useCallback(() => {
    // 「破棄して移動」で編集だけを抜けたときは画面が残る —— 離れる確認の印を下ろさないと、
    // 次の「編集」も保存も closePending で黙って弾かれる（閉じる・客を替えるときは組み直すので要らなかった）
    closePending.current = false;
    editBase.current = null;
    setDraft(null);
    setEditing(false);
  }, [setDraft]);

  /** 下書きの 1 欄を変える（ref と state を同じ打鍵で揃える） */
  const birthDateError = useRef('');
  const changeDraft = (field: DraftField, value: string) => {
    const cur = draftRef.current;
    if (!cur) return;
    setDraft({ ...cur, [field]: value });
  };

  /**
   * 保存（1 本の PUT）。🔴 本人情報 5 項目は 1 つでも変わったら 5 つとも・顧客区分は専用のフラグだけ・
   * 登録番号は均してから T+13 桁を確かめる —— どれも `buildProfileCommit` が組む。
   * 形が違う・氏名が空なら送らず編集のまま留める（閉じると打った字が消えて何を直せばよいか分からなくなる）。
   */
  const saveEdit = async () => {
    const base = editBase.current;
    const cur = draftRef.current;
    if (!detail || !base || !cur || editLock.current || closePending.current) return;
    // 生年月日の字が読めないまま閉じると、古い値が残ったのに保存できたように見える。赤枠と小札を出したまま編集に留まる
    if (birthDateError.current) {
      document.getElementById(fieldId('birthDate'))?.focus({ preventScroll: true });
      return;
    }
    const commit = buildProfileCommit(base, cur);
    if (!commit.ok) {
      toast.error(t(commit.reason === 'nameRequired' ? 'customerDetail.nameRequired' : 'customerDetail.registrationInvalid'));
      return;
    }
    if (Object.keys(commit.patch).length === 0) { exitEdit(); return; }
    editLock.current = true;
    const write = beginWrite();
    setEditSaving(true);
    try {
      const res = await customerApi.update(customerId, commit.patch);
      if (!write.current()) return;
      // 後端が顧客を返せばそちらが勝つ（登録番号の照会結果・旧名の記録などは後端が決める）
      const server = res?.data && typeof res.data === 'object' ? res.data : {};
      setDetail((prev) => (prev ? { ...prev, ...commit.applied, ...server } : prev));
      onCustomerUpdated?.({ ...commit.applied, ...server, id: customerId } as Partial<Customer> & { id: number });
      toast.success(t('customerDetail.saved'));
      exitEdit();
    } catch (err) {
      if (!write.current()) return;
      toast.error(getApiErrorMessage(err, t('customerDetail.saveFailed')));
    } finally {
      editLock.current = false;
      write.finish();
      if (write.current()) setEditSaving(false);
    }
  };

  /** 編集中の入力欄の打鍵: Enter で保存（変換確定の Enter は除く）・Escape で取消（変更があれば確認） */
  const handleEditKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) {
      e.preventDefault();
      void saveEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      requestLeave(exitEdit);
    }
  };

  /** 宿主の操作（統合・隠す・削除）。未保存の確認を通ってから閉じ、宿主へ渡す */
  const leaveForHost = (action: () => void) => {
    setMoreOpen(false);
    requestLeave(() => { onClose(); action(); });
  };

  // 人物カードの証明書（表）の小図。🔴 開いたときに 1 回（証明書を足した・消したときだけ取り直す）——
  // 依存に値を入れると描画のたびに後端が閲覧監査を書く。一覧が「画像なし」と数えた客には問い合わせない
  const idThumbKey = `${customerId}:${idThumbTick}`;
  const idThumbSkip = !allowIdDocumentImages || (idThumbTick === 0 && dataStatus != null && (dataStatus.idImageCount ?? 0) === 0);
  useEffect(() => {
    if (idThumbSkip) return;
    const controller = new AbortController();
    let live = true;
    customerApi.idThumbs([customerId], controller.signal).then((res) => {
      if (!live) return;
      const record = (Array.isArray(res.data) ? res.data : []).find((r) => r.customerId === customerId) ?? null;
      setIdThumbResult({ key: idThumbKey, record: customerIdThumbSrc(record) ? record : null });
    }).catch(() => {
      // 取れなければ黙って「画像なし」の枠（再試行しない・業務は止めない）
      if (live) setIdThumbResult({ key: idThumbKey, record: null });
    });
    return () => { live = false; controller.abort(); };
  }, [customerId, idThumbKey, idThumbSkip]);
  const idThumbView: IdThumbView = !allowIdDocumentImages ? { status: 'off' }
    : idThumbSkip ? { status: 'none' }
    : idThumbResult?.key !== idThumbKey ? { status: 'loading' }
    : idThumbResult.record ? { status: 'ready', record: idThumbResult.record, src: customerIdThumbSrc(idThumbResult.record) ?? '' }
    : { status: 'none' };

  const persistFeatures = useCallback((value: string, revision: number) => {
    const write = beginWrite();
    featureQueue.current = featureQueue.current.then(async () => {
      if (!write.current()) { write.finish(); return; }
      try {
        await customerApi.update(customerId, { features: value });
        if (!write.current()) return;
        featureCommitted.current = value;
        onCustomerUpdated?.({ id: customerId, features: value });
        if (featureRevision.current === revision) {
          featureDraft.current = null;
          setFeatureUnsaved(false);
          setDetail(prev => prev ? { ...prev, features: value } : prev);
        }
      } catch (err) {
        if (!write.current()) return;
        if (featureRevision.current === revision) {
          setDetail(prev => prev ? { ...prev, features: featureCommitted.current } : prev);
          // Keep typed input for retry; the displayed saved value must not claim success.
          setFeatureUnsaved(true);
        }
        toast.error(getApiErrorMessage(err, tRef.current('customerDetail.featuresSaveFailed')));
      } finally { write.finish(); }
    });
  }, [beginWrite, customerId, onCustomerUpdated]);

  // Typing remains an 800ms autosave. Requests are serialized, so the latest text wins.
  const saveFeatures = useCallback((value: string) => {
    if (featuresSaveTimer.current) clearTimeout(featuresSaveTimer.current);
    featureValue.current = value;
    featureDraft.current = value;
    setFeatureUnsaved(value !== featureCommitted.current);
    const revision = ++featureRevision.current;
    featuresSaveTimer.current = window.setTimeout(() => {
      featuresSaveTimer.current = null;
      persistFeatures(value, revision);
    }, 800);
  }, [persistFeatures]);

  const toggleFeature = useCallback(async (token: string) => {
    if (!detail || closePending.current) return;
    const next = toggleFeatureChip(featureValue.current, token);
    if (next === null) { toast.error(t('customerDetail.featuresTooLong')); return; }
    if (featuresSaveTimer.current) { clearTimeout(featuresSaveTimer.current); featuresSaveTimer.current = null; }
    featureValue.current = next;
    featureDraft.current = next;
    setFeatureUnsaved(true);
    setDetail(prev => prev ? { ...prev, features: next } : prev);
    setFeaturesValue(next);
    persistFeatures(next, ++featureRevision.current);
  }, [detail, persistFeatures, t]);

  /**
   * この画面から離れる（閉じる・別の客へ移る）ときの唯一の門。
   *
   * **戻り値は「`action` を今その場で実行したか」**。保存中で断ったときと、
   * 未保存の確認を出して利用者の返事を待つときは `false` —— 呼んだ側は
   * 「まだ離れていない」として振る舞うこと（ブラウザの戻るはこれを見て
   * 消費した履歴エントリを積み直す）。
   */
  const requestLeave = useCallback((action: () => void): boolean => {
    if (pendingWrites.current > 0 || photoBusy.current) {
      toast.error(t('customerQuantity.waitForSave'));
      return false;
    }
    const editDirty = editBase.current !== null && draftRef.current !== null
      && changedDraftFields(editBase.current, draftRef.current).length > 0;
    const unsaved = editDirty || featureUnsaved || fillDirty.current || !!newInvoiceNo.trim()
      || !!newRule.conditionValue || !!newRule.actionDescription.trim();
    if (!unsaved) { action(); return true; }
    // Freeze the autosave while the user decides; the confirmation must not save by blur.
    if (featuresSaveTimer.current) { clearTimeout(featuresSaveTimer.current); featuresSaveTimer.current = null; }
    closePending.current = true;
    leaveAction.current = action;
    setCloseConfirm(true);
    return false;
  }, [featureUnsaved, newInvoiceNo, newRule, t]);
  const requestClose = useCallback(() => requestLeave(onClose), [onClose, requestLeave]);

  // 宿主の受話口へ自分の閉じ口を載せる（ブラウザの戻るがここを通る）。
  // ⚠️ 効果で載せること。描画の最中に ref を書くと、同じコミットで宿主が読む保証が無い。
  useEffect(() => {
    if (!closeRequestRef) return;
    closeRequestRef.current = requestClose;
    return () => { closeRequestRef.current = null; };
  }, [closeRequestRef, requestClose]);
  useEffect(() => { if (closeConfirm) confirmHost.current?.querySelector('button')?.focus(); }, [closeConfirm]);

  /**
   * 自分の内側で開いている層。**ここへ足したものは自動で 2 か所に効く**:
   *
   * 1. 下の Escape 守衛 — 内側が開いている間は自分を閉じない
   * 2. `utils/layerStack` の帳簿 — **宿主に「私の上に層が居る」と伝える**
   *
   * ⚠️ **2 が無いと 1 だけでは直らない。** この画面を開いている宿主
   *（取引履歴・顧客管理・売掛金）も document に Escape を張っており、
   * 内側の層など知らないので、同じ Escape 1 回で**この画面ごと**閉じてしまう。
   * 実際 2026-09-03 に、宿主側へ層ごとの早退条件を並べる方式が
   * 「子が層を足した瞬間に黙って壊れる」形で再発している。
   */
  // ⚠️ 順は「上に乗っている順」。picker は ui/Modal（z-[60]）で最前なので先頭。
  const innerLayer = closeConfirm ? 'unsaved-confirm' : invoicePickerOpen ? 'invoice-picker'
    : idZoom !== null ? 'id-zoom'
    : moreOpen ? 'more-menu'
    // 🔴 「編集」は層に積まない。積むとブラウザの戻るが宿主まで届かず黙って消える（戻る＝未保存の確認→閉じる、
    // は改版前と同じ・TransactionHistory.backUnsaved）。Escape だけは下の handler が「編集を抜ける」に読み替える
    : editFeatures ? 'features'
    : null;
  useLayer('customer-detail:inner', innerLayer !== null);

  /**
   * Escape でこのモーダルを閉じる。ただし<b>自分が最前面のときだけ</b>。
   *
   * <p>判定は「自分が帳簿の最前面か」の<b>正面からの問い</b>（`isTopLayer`）にする。
   * 以前は「最前面が `customer-detail:` で始まらなければ閉じる」という<b>白名単</b>
   * ——「自分の内層でなければ閉じてよい」という<b>反対向き</b>の読み方だった。
   * それだと子部品の層は守れるが、<b>宿主が自分の上に開いた層</b>は素通りする。
   * 同じ形の壊れ方はこれで 3 度目（① 宿主が層ごとの早退条件を並べる方式 →
   * ② 子が picker を足して即再発 → ③ この白名単）なので、
   * 「誰かの層を数え上げる」形をやめて「自分が最前面か」だけを見る。</p>
   *
   * <p>🔴 <b>以前ここに `if (innerLayer) return;` を並べて「二重の守り」と書いていたが、
   * その理由は成り立っていなかったので外した</b>（2026-09-18 に検証）。上の
   * `useLayer('customer-detail:inner', innerLayer !== null)` は<b>この useEffect より前</b>に
   * 宣言してあり、effect は宣言順に走る。だから `innerLayer` が立ったコミットでは
   * Escape のリスナーが張られるより先に `'customer-detail:inner'` が帳簿へ積まれており、
   * `isTopLayer(layerToken)` は必ず false —— 消しても結論が変わらない字面だった。
   * 「`resetLayerStack()` された後でも守れる」という理由も誤りで、帳簿を空にすれば
   * `layerToken` の登録ごと消えるので `isTopLayer` はやはり false を返す（＝どちらも閉じない）。</p>
   *
   * <p>⚠️ この省略は<b>宿主の札が内側の札と衝突しない</b>ことが前提。同じ文字列だと
   * `pushLayer` が空振りし（`stack.includes(token)` で積み直さない）、内側が開いている最中に
   * 最前面＝自分になって閉じてしまう。その前提は
   * `CustomerDetailModal.layerToken.guard.test.ts` が機械で守る。</p>
   */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopLayer(layerToken)) return;
      // 編集中の Escape は画面ではなく編集を抜ける（変更があれば確認）—— 「取消」釦と同じ
      if (editing) requestLeave(exitEdit);
      else requestClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [requestClose, requestLeave, exitEdit, editing, layerToken]);

  // ⋯ の札の Escape は札を閉じるだけ（この画面は閉じない）。
  // 入力欄の中の Escape は欄の onKeyDown が先に受けて止める（ここへは届かない）
  const innerLayerNow = useRef(innerLayer);
  innerLayerNow.current = innerLayer;
  useEffect(() => {
    if (!moreOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTopLayer('customer-detail:inner')) return;
      if (innerLayerNow.current === 'more-menu') setMoreOpen(false);
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [moreOpen]);

  const handleRowClick = async (tx: CustomerTransactionItem) => {
    const scope = readScope.current;
    const request = ++scope.slip;
    const current = () => scope.active && readScope.current === scope && scope.slip === request;
    setSlipLoading(true);
    setFailedSlip(null);
    try {
      const res = await slipApi.getById(tx.id);
      if (current()) setSelectedSlip(res.data);
    } catch {
      if (current()) setFailedSlip(tx);
    } finally {
      if (current()) setSlipLoading(false);
    }
  };

  const handleCopyToNewSlip = () => {
    if (!selectedSlip) return;
    requestLeave(() => {
      // コピーは今日の取引 — 顧客が改名・換車していたら今日の主档で作る（大王裁定 2026-09-16 Q5）。
      // ここは顧客詳細の中なので主档（detail）が手元にあり、読み直す必要がない。
      // 変わっていなければ控えをそのまま渡す（従来の挙動を 1 バイトも動かさない）
      const master = detail;
      const changedPlate = master?.plateNo && master.plateNo !== selectedSlip.plateNo ? selectedSlip.plateNo : null;
      const changedName = master?.name && master.name !== selectedSlip.customerName ? selectedSlip.customerName : null;
      if (master && (changedPlate || changedName)) {
        const masterRegion = master.plateRegion || master.region || '';
        addTabFromSlipCopy({
          ...selectedSlip,
          customerId: master.id,
          customerName: master.name || selectedSlip.customerName,
          plateNo: master.plateNo || selectedSlip.plateNo,
          region: masterRegion || selectedSlip.region,
          plateRegion: masterRegion,
          plateClass: master.plateClass || '',
          plateKana: master.plateKana || '',
        });
        const changeDetail = [
          changedPlate && t('history.copy.changedPlate', { from: changedPlate, to: master.plateNo || '' }),
          changedName && t('history.copy.changedName', { from: changedName, to: master.name || '' }),
        ].filter(Boolean).join(' · ');
        toast.info(t('history.copy.customerChanged', { detail: changeDetail }), { duration: 6000 });
      } else {
        addTabFromSlipCopy(selectedSlip);
        toast.success(t('customerDetail.copySuccess'));
      }
      onClose();
      navigate('/new-slip');
    });
  };

  const loadMore = () => loadTransactions(txPage + 1);
  const hasMore = transactions.length < txTotal;

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || photoBusy.current) return;
    if (photos.length >= 3) {
      toast.error(t('customerDetail.photoMax'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error(t('customerDetail.photoSize'));
      return;
    }
    const write = beginWrite();
    photoBusy.current = true;
    setUploading(true);
    try {
      const compressed = await compressImage(file);
      if (!write.current()) return;
      const newPhotos = [...photos, compressed];
      await customerApi.updatePhoto(customerId, serializePhotos(newPhotos));
      if (!write.current()) return;
      setPhotos(newPhotos);
      toast.success(t('customerDetail.photoAdded'));
    } catch (err) {
      if (!write.current()) return;
      toast.error(getApiErrorMessage(err, t('customerDetail.photoUploadFailed')));
    } finally {
      write.finish(); photoBusy.current = false;
      if (write.current()) {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    }
  };

  const handlePhotoDelete = async (index: number) => {
    if (photoBusy.current) return;
    const write = beginWrite();
    photoBusy.current = true;
    setUploading(true);
    const newPhotos = photos.filter((_, i) => i !== index);
    try {
      await customerApi.updatePhoto(customerId, serializePhotos(newPhotos));
      if (!write.current()) return;
      setPhotos(newPhotos);
      toast.success(t('customerDetail.photoDeleted'));
    } catch (err) {
      if (!write.current()) return;
      toast.error(getApiErrorMessage(err, t('customerDetail.photoDeleteFailed')));
    } finally {
      write.finish(); photoBusy.current = false;
      if (write.current()) setUploading(false);
    }
  };

  // 数値フォーマット
  const fmt = (n: number | undefined | null) => (n != null ? n.toLocaleString(locale) : '-');

  const fmtDate = (s: string | null | undefined) => {
    if (!s) return '-';
    try {
      return new Date(s).toLocaleDateString(locale);
    } catch {
      return '-';
    }
  };

  const fmtDateTime = (s: string | null | undefined) => {
    if (!s) return '-';
    try {
      const d = new Date(s);
      return `${d.toLocaleDateString(locale)} ${d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`;
    } catch {
      return '-';
    }
  };

  // 🔴 裁定 120: 首屏の読込（顧客・取引の 1 頁目）が全部返るまで、見出しの氏名も骨架のまま
  const firstReady = !loading && firstSettled && detail != null && detail.id === customerId;
  const editingNow = editing && draft !== null;
  const changedFields = editingNow && editBase.current ? changedDraftFields(editBase.current, draft) : [];
  const kindView = detail ? resolveCustomerKind({
    stored: detail.customerKind,
    inferred: idDoc.status?.customerCategory,
    // 🔴 後端はこの 2 欄をずっと返していたのに、系のどこにも読み手が居なかった（2026-09-05 の実測）。
    //    大王の裁定「推定を既定にし、人が上書きできる」を成り立たせるには、人が「上書きするかどうか」を決める材料が要る
    basis: idDoc.status?.customerCategoryBasis,
    certain: idDoc.status?.customerCategoryCertain,
  }) : null;
  const fieldId = (name: string) => `${idBase}-${name}`;
  const age = ageOn(detail?.birthDate);
  const plateNow = editingNow
    ? { region: draft.region, plateClass: draft.plateClass, plateKana: draft.plateKana, plateNo: draft.plateNo }
    : { region: detail?.plateRegion || detail?.region || '', plateClass: detail?.plateClass || '', plateKana: detail?.plateKana || '', plateNo: detail?.plateNo || '' };
  const headerButton = 'system-action inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface-card px-3 text-sm text-content transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-touch';
  const editInput = 'block h-8 w-full min-w-0 rounded-md border border-line bg-surface-input px-2 text-sm text-content outline-none focus:border-[#0071e3] focus:ring-2 focus:ring-[#0071e3]/25 disabled:opacity-60';

  return (
    <>
    <div
      role="presentation"
      className={`fixed inset-0 bg-black/50 backdrop-blur-sm flex z-50 ${drawer ? 'items-stretch justify-end' : 'items-center justify-center'}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }}
      onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-detail-modal-title"
        data-presentation={presentation}
        className={drawer
          ? `bg-surface-card shadow-2xl w-full h-full ${selectedSlip ? 'md:w-[1100px]' : 'md:w-[760px]'} md:max-w-[calc(100vw-4rem)] rounded-none flex flex-col`
          // 左に人物カード（352px）＋右に分页。高さは固定して左右を別々に巻く（分页を替えても枠が伸び縮みしない）
          : `bg-surface-card shadow-2xl w-full h-full ${selectedSlip ? 'md:w-[1320px]' : 'md:w-[1180px]'} md:max-w-[calc(100vw-2rem)] md:h-[90vh] md:rounded-xl rounded-none flex flex-col`}
      >
        {/* ヘッダー: 氏名・フリガナ・No. と、よく使う操作（編集・統合・隠す・その他）。
            編集の前後で高さを変えない —— 氏名の行は 32px・フリガナの行は 24px で固定（裁定 111） */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3 md:flex-nowrap md:px-5">
          <h3 id="customer-detail-modal-title" className="sr-only">{t('customerDetail.title')}</h3>
          <div className="min-w-0 flex-1 space-y-1">
            {!firstReady || !detail ? (
              // 読めなかった（下に再読み込み）ときは骨架を回し続けない —— 同じ高さの空きだけ
              !loading && firstSettled && !detail ? <div className="h-[60px]" /> : (
                <>
                  <Skeleton className="h-8 w-48 rounded-md" />
                  <Skeleton className="h-6 w-32 rounded-md" />
                </>
              )
            ) : editingNow ? (
              <>
                <input
                  id={fieldId('name')}
                  aria-label={t('customerDetail.name')}
                  value={draft.name}
                  autoFocus
                  disabled={editSaving}
                  onChange={(e) => changeDraft('name', e.target.value)}
                  onKeyDown={handleEditKeyDown}
                  title={t('customerDetail.renameHint')}
                  data-testid="customer-edit-name"
                  className={`${editInput} max-w-[440px] text-lg font-bold`}
                />
                <input
                  aria-label={t('customerDetail.kana')}
                  value={draft.nameKana}
                  disabled={editSaving}
                  onChange={(e) => changeDraft('nameKana', e.target.value)}
                  onKeyDown={handleEditKeyDown}
                  placeholder={t('customerDetail.kana')}
                  className="block h-6 w-full max-w-[440px] rounded border border-line bg-surface-input px-2 text-xs text-content outline-none focus:border-[#0071e3] focus:ring-2 focus:ring-[#0071e3]/25"
                />
              </>
            ) : (
              <>
                <div className="flex h-8 min-w-0 items-center gap-2">
                  <span className="truncate text-xl font-bold text-content" data-testid="customer-detail-name">{detail.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-content-tertiary">No.{detail.id}</span>
                </div>
                <div className="h-6 truncate text-xs leading-6 text-content-secondary">{detail.nameKana || ''}</div>
              </>
            )}
          </div>
          <button onMouseDown={e => e.preventDefault()} onClick={requestClose} aria-label={t('customerDetail.close')} className="max-md:order-2 max-md:min-w-touch max-md:min-h-touch inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xl text-content-tertiary hover:bg-surface-hover hover:text-content md:order-last">
            &times;
          </button>
          {firstReady && detail && (
            <div className="flex shrink-0 items-center gap-1.5 max-md:order-3 max-md:basis-full max-md:flex-wrap">
              <button
                type="button"
                onClick={startEdit}
                disabled={editingNow || editSaving || saving}
                data-testid="customer-edit"
                className={`${headerButton} border-[#0071e3]/50 text-[#0071e3] dark:text-[#4da3ff]`}
              >
                <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.86 4.49l2.65 2.65M4 20l3.6-.8L19.1 7.7a1.87 1.87 0 00-2.65-2.65L4.95 16.55 4 20z" />
                </svg>
                {editingNow ? t('customerDetail.editing') : t('customerDetail.edit')}
              </button>
              {hostActions?.merge && (
                <button type="button" disabled={editingNow} onClick={() => leaveForHost(hostActions.merge!)} className={headerButton} data-testid="customer-detail-merge">
                  {t('customerDetail.merge')}
                </button>
              )}
              {hostActions?.hide && (
                <button type="button" disabled={editingNow} onClick={() => leaveForHost(hostActions.hide!.run)} className={headerButton} data-testid="customer-detail-hide">
                  {hostActions.hide.label}
                </button>
              )}
              {hostActions?.remove && (
                <div className="relative">
                  <button
                    type="button"
                    disabled={editingNow}
                    aria-label={t('customerDetail.more')}
                    title={t('customerDetail.more')}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen((v) => !v)}
                    className={`${headerButton} px-2.5`}
                    data-testid="customer-detail-more"
                  >
                    <span aria-hidden="true" className="text-base leading-none">⋯</span>
                  </button>
                  {moreOpen && (
                    <>
                      <div role="presentation" className="fixed inset-0 z-10" onClick={() => setMoreOpen(false)} />
                      <div data-no-jump="float" role="menu" className="absolute right-0 top-full z-20 mt-1 min-w-[160px] rounded-lg border border-line bg-surface-card p-1 shadow-lg">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => leaveForHost(hostActions.remove!)}
                          className="block w-full rounded-md px-3 py-2 text-left text-sm text-[#d70015] hover:bg-red-500/10 dark:text-[#ff6961] max-md:min-h-touch"
                          data-testid="customer-detail-remove"
                        >
                          {t('customerDetail.delete')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {loading || !firstSettled || (detail != null && detail.id !== customerId) ? (
          // 🔴 裁定 120: 首屏の読込が全部返るまで同じ形の骨架（左の人物カード＋右の数字と分页）
          <div className={`flex-1 min-h-0 overflow-hidden ${drawer ? '' : 'md:flex'}`}>
            <div className={`space-y-3 bg-surface-alt p-4 ${drawer ? '' : 'md:w-[352px] md:shrink-0 md:border-r md:border-line'}`}>
              <Skeleton className="aspect-[1.6] w-full max-w-[320px] rounded-lg" />
              <Skeleton className="h-[120px] w-[240px] rounded-2xl" />
              <Skeleton className="h-40 rounded-lg" />
            </div>
            <div className="flex-1 space-y-4 p-4 md:p-6">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(132px,1fr))] gap-3">
                <Skeleton className="h-16 rounded-lg" />
                <Skeleton className="h-16 rounded-lg" />
                <Skeleton className="h-16 rounded-lg" />
              </div>
              <Skeleton className="h-40 rounded-xl" />
            </div>
          </div>
        ) : !detail ? (
          <div className="p-6 space-y-3 text-center text-content-secondary">
            <p role={detailError ? 'alert' : undefined}>{t(detailError ? 'customerQuantity.detailFailed' : 'customerQuantity.noDetail')}</p>
            <Button variant="secondary" className="min-h-touch" onClick={() => void loadDetail()}>{t('customerQuantity.retry')}</Button>
          </div>
        ) : (
          <div className={`flex-1 min-h-0 overflow-y-auto ${drawer ? '' : 'md:flex md:overflow-hidden'}`}>
            {/* ===== 左: 人物カード（大王 2026-10-25 客户页改版 ⑤・草稿 C）=====
                証明書（表）で人を確かめ、車牌・連絡先・登録番号・資料の状態を一目で。
                平時は只読、「編集」で同じ格のまま入力欄へ替わる（格の高さは両方で同じ・裁定 111） */}
            <aside
              className={`space-y-4 bg-surface-alt p-4 ${drawer ? '' : 'md:w-[352px] md:shrink-0 md:overflow-y-auto md:border-r md:border-line'}`}
              data-testid="customer-profile-card"
            >
              {/* 証明書（表）—— 開いたとき 1 回だけ引く（閲覧は記録される）。押すと原図を拡大 */}
              <div className="max-w-[320px] space-y-1.5">
                <IdFrontBox view={idThumbView} name={detail.name} onOpen={setIdZoom} />
                <div className="flex min-h-[24px] items-center justify-between gap-2">
                  <span className="truncate text-2xs text-content-tertiary">
                    {t('customerManagement.idThumb.title')}・{t('counterStrip.idThumb.audit')}
                  </span>
                  {/* 免許証コピーの控え（表示だけ）。登録の弾窓は大王 2026-10-06 に拿掉。画像・確認は右の分页 */}
                  <IdDocumentBadge
                    state={resolveIdDocumentBadge({
                      customerId,
                      status: idDoc.status,
                      loading: idDoc.loading,
                      // 伝票画面と<b>同じ合成</b>。片方だけ渡すと、同じ客が顧客詳細では赤・伝票では「名刺 未登録」になる
                      customerKind: resolveCustomerKind({
                        stored: detail.customerKind,
                        inferred: idDoc.status?.customerCategory,
                      }).value,
                    })}
                  />
                </div>
              </div>

              {/* 車牌 —— 只読は款 2 の大きい面、編集は同じ 240×120 の 4 格（地名・分類・かな・番号）。
                  選ぶ板は格を押したときだけ下に開く（利用者が押す展開・裁定 111 の例外） */}
              {editingNow ? (
                <PlateEditGrid
                  value={plateNow}
                  disabled={editSaving}
                  numberId={fieldId('plateNo')}
                  onKeyDown={handleEditKeyDown}
                  onChange={(field, value) => changeDraft(field, value)}
                />
              ) : (
                <div className="shrink-0">
                  <PlateCard
                    region={plateNow.region}
                    plateClass={plateNow.plateClass}
                    plateKana={plateNow.plateKana}
                    plateNo={plateNow.plateNo}
                    size="lg"
                  />
                </div>
              )}

              <div className="divide-y divide-line/70 rounded-lg border border-line bg-surface-card px-3">
                {kindView && (
                  <CardRow label={t('customerKind.label')} htmlFor={editingNow ? fieldId('kind') : undefined}>
                    {/* 顧客区分（V77）。推定と人の判断を見分けられること —— 判断は resolveCustomerKind が持つ */}
                    <CustomerKindField
                      view={kindView}
                      editing={editingNow}
                      value={draft?.customerKind ?? ''}
                      disabled={editSaving}
                      selectId={fieldId('kind')}
                      onKeyDown={handleEditKeyDown}
                      onChange={(v) => changeDraft('customerKind', v)}
                    />
                  </CardRow>
                )}
                <CardRow label={t('idDoc.field.phone')} htmlFor={editingNow ? fieldId('phone') : undefined}>
                  {editingNow
                    ? <input id={fieldId('phone')} type="tel" inputMode="tel" value={draft.phone} disabled={editSaving} onKeyDown={handleEditKeyDown} onChange={(e) => changeDraft('phone', e.target.value)} className={`${editInput} tabular-nums`} />
                    : <ReadValue value={detail.phone} className="tabular-nums" />}
                </CardRow>
                <CardRow label={t('idDoc.field.postalCode')} htmlFor={editingNow ? fieldId('postalCode') : undefined}>
                  {editingNow
                    ? <input id={fieldId('postalCode')} inputMode="numeric" value={draft.postalCode} disabled={editSaving} onKeyDown={handleEditKeyDown} onChange={(e) => changeDraft('postalCode', e.target.value)} className={`${editInput} max-w-[140px] tabular-nums`} />
                    : <ReadValue value={detail.postalCode} className="tabular-nums" />}
                </CardRow>
                {/* 住所は 2 行ぶんの高さを両方で取る（長い住所でも編集の前後で下が動かない） */}
                <CardRow label={t('idDoc.field.address')} htmlFor={editingNow ? fieldId('address') : undefined} tall>
                  {editingNow
                    ? <textarea id={fieldId('address')} rows={2} value={draft.address} disabled={editSaving} onKeyDown={handleEditKeyDown} onChange={(e) => changeDraft('address', e.target.value)} className={`${editInput} h-[52px] resize-none py-1 leading-[20px]`} />
                    : <ReadValue value={detail.address} className="leading-[20px]" />}
                </CardRow>
                <CardRow label={t('idDoc.field.birthDate')} htmlFor={editingNow ? fieldId('birthDate') : undefined}>
                  {editingNow ? (
                    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape を編集の取消へ渡すだけ（開いた日歴と打ちかけは DateField が先に受ける）
                    <div className="min-w-0" onKeyDown={(e) => { if (e.key === 'Escape') handleEditKeyDown(e); }}>
                      <DateField id={fieldId('birthDate')} birth size="s" className="h-8 w-[170px] max-w-full max-md:h-auto" value={draft.birthDate} disabled={editSaving}
                        ariaLabel={t('idDoc.field.birthDate')} onEnter={() => void saveEdit()} onErrorChange={(m) => { birthDateError.current = m; }} onChange={(v) => changeDraft('birthDate', v)} />
                    </div>
                  ) : (
                    <ReadValue value={detail.birthDate ? `${fmtDate(detail.birthDate)}${age != null ? `（${t('customerDetail.age', { age })}）` : ''}` : ''} className="tabular-nums" />
                  )}
                </CardRow>
                {/* 証明書番号は全桁を出す（大王の裁定 2026-09-03）。面ごとの控えの表示だけは伏せたまま */}
                <CardRow label={t('idDoc.field.docNo')} htmlFor={editingNow ? fieldId('idDocumentNo') : undefined}>
                  {editingNow
                    ? <input id={fieldId('idDocumentNo')} value={draft.idDocumentNo} disabled={editSaving} onKeyDown={handleEditKeyDown} onChange={(e) => changeDraft('idDocumentNo', e.target.value)} className={`${editInput} tabular-nums`} />
                    : <ReadValue value={detail.idDocumentNo} className="tabular-nums" />}
                </CardRow>
                {/* 屋号（V192〔仮番〕・大王 2026-10-30／D 草稿 v2）: 区分を<b>明示の</b>個人事業主にした客だけ（保存済みの区分で決める
                    —— 編集中に区分を変えても行は出入りしない・裁定 111）。伝票の宛名の既定。空にして保存すれば外れる */}
                {showsTradeName(detail.customerKind) && (
                  <CardRow label={t('customerDetail.tradeName')} htmlFor={editingNow ? fieldId('tradeName') : undefined}>
                    {editingNow
                      ? <input id={fieldId('tradeName')} value={draft.tradeName} maxLength={100} disabled={editSaving} placeholder={t('customerDetail.tradeNameHint')} onKeyDown={handleEditKeyDown} onChange={(e) => changeDraft('tradeName', e.target.value)} className={editInput} />
                      : <ReadValue value={detail.tradeName} />}
                  </CardRow>
                )}
                {/* 登録番号（V35）。913 件が顧客名の中に書かれていた —— 入口をここに出さないと、新しい取引先でまた名前欄へ書かれる。
                    国税庁で探す釦は両方で同じ位置（編集中は押せない: picker は保存済みの主档へ直接書くため） */}
                <CardRow label={t('customerDetail.registration')} htmlFor={editingNow ? fieldId('invoiceRegistration') : undefined} tall>
                  <div className="min-w-0 space-y-1">
                    <div className="flex h-8 min-w-0 items-center gap-1.5">
                      {editingNow ? (
                        <input id={fieldId('invoiceRegistration')} value={draft.invoiceRegistration} disabled={editSaving} placeholder="T1234567890123" onKeyDown={handleEditKeyDown} onChange={(e) => changeDraft('invoiceRegistration', e.target.value)} className={`${editInput} font-mono`} />
                      ) : (
                        <>
                          <ReadValue value={detail.invoiceRegistration} className="font-mono" />
                          {detail.invoiceRegistration && (
                            <InvoiceVerificationBadge
                              status={detail.invoiceRegistrationStatus}
                              verifiedAt={detail.invoiceRegistrationVerifiedAt}
                              source={detail.invoiceRegistrationVerificationSource}
                              customerKind={detail.customerKind}
                            />
                          )}
                        </>
                      )}
                    </div>
                    <div className="flex h-6 min-w-0 items-center gap-2 max-md:h-auto">
                    <button
                      type="button"
                      onClick={() => setInvoicePickerOpen(true)}
                      disabled={editingNow}
                      title={editingNow ? t('customerDetail.searchNtaWhileEditing') : undefined}
                      className="system-action inline-flex h-6 items-center rounded-md border border-line bg-surface-card px-2 text-xs text-content-secondary transition-colors hover:border-[#0071e3]/60 hover:text-[#0071e3] disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-touch max-md:text-sm"
                    >
                      {t('customerDetail.searchNta')}
                    </button>
                    {/* 誰がいつ番号を登録したか（読むだけ・番号が変わったときだけ後端が書く）。釦の横＝行の高さは変えない（裁定 111） */}
                    {detail.invoiceRegistration && detail.invoiceRegistrationEnteredAt && (
                      <span className="min-w-0 truncate text-xs text-content-secondary" data-testid="invoice-registration-entered">
                        {(({ key, vars }) => t(key, vars))(registrationEnteredText(detail.invoiceRegistrationEnteredAt, detail.invoiceRegistrationEnteredBy))}
                      </span>
                    )}
                    </div>
                  </div>
                </CardRow>
                {dataStatus && (
                  <CardRow label={t('customerDetail.dataStatus')}>
                    <CustomerDataStatusMarks status={dataStatus} />
                  </CardRow>
                )}
              </div>

              {/* 同じ場所・同じ高さで「案内」⇄「未保存 N か所＋取消／保存」を入れ替える（裁定 111） */}
              <div className="h-[60px]" data-testid="customer-edit-slot">
                {editingNow ? (
                  <div className="flex h-full items-center gap-2 rounded-lg border border-[#0071e3]/30 bg-[#0071e3]/5 px-3">
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-xs font-medium leading-4 text-content" data-testid="customer-edit-count">
                        {changedFields.length > 0 ? t('customerDetail.unsavedCount', { count: changedFields.length }) : t('customerDetail.noChanges')}
                      </p>
                      <p className="h-4 truncate text-2xs leading-4 text-content-tertiary" title={changedFields.includes('name') ? t('customerDetail.renameHint') : undefined}>
                        {changedFields.includes('name') ? t('customerDetail.renameHint') : ''}
                      </p>
                    </div>
                    <Button variant="ghost" onMouseDown={e => e.preventDefault()} onClick={() => requestLeave(exitEdit)} disabled={editSaving} className="shrink-0 px-2.5 py-1.5 text-sm" data-testid="customer-edit-cancel">
                      {t('ui.common.cancel')}
                    </Button>
                    <Button variant="primary" onMouseDown={e => e.preventDefault()} onClick={() => void saveEdit()} disabled={editSaving} className="shrink-0 px-3 py-1.5 text-sm" data-testid="customer-edit-save">
                      {t('ui.common.save')}
                    </Button>
                  </div>
                ) : (
                  <p className="flex h-full items-center px-1 text-xs text-content-tertiary">{t('customerDetail.editHint')}</p>
                )}
              </div>

              {/* 裁定 306〔仮番〕第③便: 価格のお知らせ（SMS）。店員は止める・次回もう一度聞くだけ（ON にはできない）。読み込み前から同じ高さ（裁定 111） */}
              <CustomerPriceNotifyRow key={`price-notify-${customerId}`} customerId={customerId} hostLayerToken={layerToken} />

              {/* 特徴メモ（打つと 800ms で自動保存・点選で足せる）—— 編集とは別の口のまま */}
              <div className="rounded-lg border border-line px-4 py-3 bg-white/60 dark:bg-white/5">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-content-secondary font-medium">{t('customerDetail.features')}</span>
                  {!editFeatures && (
                    <button
                      onClick={() => {
                        setEditFeatures(true);
                        setFeaturesValue(featureDraft.current ?? detail.features ?? '');
                      }}
                      className="max-md:min-w-touch max-md:min-h-touch px-3 text-sm md:px-0 md:text-xs accent-blue hover:underline"
                    >
                      {t('customerDetail.edit')}
                    </button>
                  )}
                </div>
                {/* 点選 — 打たずに足せる。車号だけでは客を特定できないため、
                    「空いた時間にまとめて補う」運用（大王裁定）の入口はここ。
                    色は塗らず小さい丸で出す（配色憲法③ データ色は点だけ）。 */}
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {FEATURE_COLOR_CHIPS.map(({ label, dot }) => {
                    const active = isChipActive(detail.features, label);
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleFeature(label)}
                        className={`inline-flex items-center justify-center gap-1 max-md:min-w-touch min-h-touch px-3 text-sm md:min-h-[28px] md:px-2 md:py-1 md:text-xs rounded-full border transition-colors ${
                          active
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-semibold'
                            : 'border-line bg-surface-alt text-content-secondary hover:bg-surface-hover'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full ring-1 ring-black/15 dark:ring-white/25"
                          style={{ backgroundColor: dot }}
                        />
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {FEATURE_TYPE_CHIPS.map((label) => {
                    const active = isChipActive(detail.features, label);
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleFeature(label)}
                        className={`max-md:min-w-touch min-h-touch px-3 text-sm md:min-h-[28px] md:px-2.5 md:py-1 md:text-xs rounded-full border transition-colors ${
                          active
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-semibold'
                            : 'border-line bg-surface-alt text-content-secondary hover:bg-surface-hover'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <FloatingNotice>{featureUnsaved && !writeBusy && !featuresSaveTimer.current && <div data-no-jump="float" role="alert" className="p-3 text-sm accent-amber">
                  <p>{t('customerQuantity.featuresUnsaved')}</p>
                  <Button variant="secondary" className="min-h-touch mt-2" onClick={() => {
                    if (featureDraft.current !== null) persistFeatures(featureDraft.current, ++featureRevision.current);
                  }}>{t('customerQuantity.retry')}</Button>
                </div>}</FloatingNotice>
                {editFeatures ? (
                  <div>
                    <textarea
                      autoFocus
                      value={featuresValue}
                      onChange={(e) => {
                        setFeaturesValue(e.target.value);
                        saveFeatures(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setEditFeatures(false);
                          e.stopPropagation();
                        }
                      }}
                      placeholder={t('customerDetail.featuresPlaceholder')}
                      rows={2}
                      className="w-full text-sm text-content bg-transparent border border-line rounded px-2 py-1 resize-none focus:outline-none focus:ring-1 focus:ring-blue-400"
                    />
                    <div className="flex justify-end mt-1">
                      <button
                        onClick={() => setEditFeatures(false)}
                        className="text-xs text-content-secondary hover:text-content"
                      >
                        {t('customerDetail.close')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setEditFeatures(true);
                      setFeaturesValue(featureDraft.current ?? detail.features ?? '');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setEditFeatures(true);
                        setFeaturesValue(featureDraft.current ?? detail.features ?? '');
                      }
                    }}
                    className="flex items-center text-sm text-content cursor-pointer hover:bg-blue-50/50 dark:hover:bg-blue-900/10 rounded px-1 py-0.5 -mx-1 transition-colors min-h-touch md:min-h-[1.5em]"
                  >
                    {detail.features || <span className="text-content-tertiary italic">{t('customerDetail.featuresAdd')}</span>}
                  </div>
                )}
              </div>

              {/* 特徴写真（最大 3 枚）。証明書ではない —— 一覧には出さない（大王 2026-10-25 ②） */}
              <div>
                <div className="mb-1 text-xs font-medium text-content-secondary">{t('customerDetail.photo')}</div>
                  <div className="flex gap-2">
                    {photos.map((photo, i) => (
                      <div
                        key={i}
                        className="relative group w-16 h-16 rounded-lg overflow-hidden border-2 border-white shadow-sm"
                      >
                        <img
                          src={photo.startsWith('data:') ? photo : `data:image/jpeg;base64,${photo}`}
                          alt={t('customerDetail.photoAlt', { number: i + 1 })}
                          className="w-full h-full object-cover"
                        />
                        <button
                          onClick={() => handlePhotoDelete(i)}
                          className="absolute top-0 right-0 w-5 h-5 bg-red-500 text-white rounded-bl-lg text-xs
 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity flex items-center justify-center"
                          title={t('customerDetail.delete')}
                        >
                          &times;
                        </button>
                      </div>
                    ))}
                    {photos.length < 3 && (
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploading}
                        className="w-16 h-16 rounded-lg border-2 border-dashed border-line flex flex-col items-center
 justify-center text-content-tertiary hover:border-blue-400 hover:text-blue-500 transition-colors bg-surface-alt/50"
                      >
                        {uploading ? (
                          <span className="w-5 h-5 border-2 border-line border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <>
                            <svg
                              className="w-5 h-5"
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
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                              />
                            </svg>
                            <span className="text-[9px] mt-0.5">{t('customerDetail.add')}</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handlePhotoUpload}
                  />
              </div>
            </aside>

            {/* ===== 右: 取引の数字と分页 ===== */}
            <section className={`min-w-0 ${drawer ? '' : 'md:flex-1 md:overflow-y-auto'}`}>
              <div className="space-y-3 px-4 py-4 md:px-6">
                <div className="grid grid-cols-[repeat(auto-fit,minmax(132px,1fr))] gap-3">
                  <StatCard label={t('customerQuantity.count')} value={t('customerQuantity.countValue', { count: fmt(detail.totalTransactions) })} />
                  <StatCard label={t('customerQuantity.totalAmount')} value={`¥${fmt(detail.totalAmount)}`} />
                  <StatCard label={t('customerQuantity.last')} value={fmtDate(detail.lastTransactionDate)} />
                  <StatCard label={t('customerQuantity.first')} value={fmtDate(detail.firstTransactionDate)} />
                  <StatCard label={t('customerQuantity.registered')} value={fmtDate(detail.createdAt)} />
                </div>
                <CustomerQuantitySummary detail={detail} />
                {/* V79: 回数・金額は履歴退避分を含む通算だが、下の月別推移・品目構成は退避後の明細しか無い。
                    黙っていると「529回なのに柱が 2 本」が不具合として報告される（退避は 2026-09-01） */}
                {(detail.archivedTransactions ?? 0) > 0 && (
                  <p data-no-jump="initial" className="text-sm leading-relaxed text-content-secondary" data-testid="archived-baseline-note">
                    {t('customerStats.archivedNote', { date: ARCHIVE_FLOOR_DATE, count: fmt(detail.archivedTransactions) })}
                  </p>
                )}
              </div>
            {/* タブ切替 */}
            <div className="px-4 md:px-6 pt-4 border-b border-line overflow-x-auto">
              <div className="flex gap-1">
                <TabButton active={tab === 'history'} onClick={() => setTab('history')}>
                  {t('customerQuantity.history')} ({txTotal})
                </TabButton>
                <TabButton active={tab === 'stats'} onClick={() => setTab('stats')}>
                  {t('customerQuantity.statistics')}
                </TabButton>
                <TabButton active={tab === 'contacts'} onClick={() => setTab('contacts')}>
                  {t('customerContacts.tab')}
                </TabButton>
                <TabButton active={tab === 'invoices'} onClick={() => setTab('invoices')}>
                  {t('customerDetail.invoices')} ({invoices.length})
                </TabButton>
                <TabButton active={tab === 'rules'} onClick={() => setTab('rules')}>
                  {t('customerDetail.rules')} ({billingRules.length})
                </TabButton>
                <TabButton active={tab === 'idDoc'} onClick={() => setTab('idDoc')}>
                  {t('idDoc.column')}
                </TabButton>
                <TabButton active={tab === 'changes'} onClick={() => setTab('changes')}>
                  {t('chg.tab')}
                </TabButton>
              </div>
            </div>

            {/* タブコンテンツ */}
            <div className="px-4 md:px-6 py-4">
              {tab === 'history' && (
                <div>
                  {selectedSlip ? (
                    /* 取引詳細ビュー */
                    <div>
                      <button
                        onClick={() => setSelectedSlip(null)}
                        className="flex items-center gap-1 text-sm accent-blue hover:underline mb-3"
                      >
                        <svg
                          className="w-4 h-4"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2}
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                        </svg>
                        {t('customerDetail.backToTransactions')}
                      </button>

                      <div className="rounded-lg border border-line p-4 space-y-4" data-testid="customer-selected-slip-detail">
                        {/* ヘッダー情報 */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <span className="text-lg font-bold text-content">{t('customerDetail.slipTitle', { number: selectedSlip.slipNo })}</span>
                            <span className="ml-3 text-sm text-content-secondary">
                              {fmtDateTime(selectedSlip.transactionDate)}
                            </span>
                          </div>
                          <Button
                            variant="primary"
                            onMouseDown={e => e.preventDefault()}
                            onClick={handleCopyToNewSlip}
                            className="self-start sm:self-auto text-sm bg-blue-500 hover:bg-blue-600"
                          >
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={2}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                              />
                            </svg>
                            {t('customerDetail.copyAsNew')}
                          </Button>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                          <div>
                            <span className="text-content-secondary">{t('customerDetail.operator')}{t('common.colon')}</span>
                            <span className="text-content font-medium">{selectedSlip.operatorName}</span>
                          </div>
                          <div>
                            <p className="mb-1 text-content-secondary">{t('customerQuantity.quantity')}{t('common.colon')}</p>
                            <SlipDetailQuantitySummary slip={selectedSlip} />
                          </div>
                          <div>
                            <span className="text-content-secondary">{t('customerDetail.amount')}{t('common.colon')}</span>
                            <span className="text-content font-medium">¥{fmt(selectedSlip.totalAmount)}</span>
                          </div>
                          <div>
                            <span className="text-content-secondary">{t('customerDetail.tax')}{t('common.colon')}</span>
                            <span className="text-content font-medium">¥{fmt(selectedSlip.taxAmount)}</span>
                          </div>
                        </div>

                        {selectedSlip.remarks && (
                          <div className="text-sm">
                            <span className="text-content-secondary">{t('customerDetail.remarks')}{t('common.colon')}</span>
                            <span className="text-content">{selectedSlip.remarks}</span>
                          </div>
                        )}

                        {/* Stored measurement quantities keep each item's own recorded unit. */}
                        <SlipDetailItems items={selectedSlip.items || []} fullMeasurements />
                        <div className="flex flex-wrap justify-between gap-3 border-t border-line pt-3 text-base font-semibold text-content">
                          <span>{t('customerDetail.total')}</span><span className="tabular-nums [overflow-wrap:anywhere]">¥{fmt(selectedSlip.totalAmount)}</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {(slipLoading || txLoading) && <p role="status" className="text-base text-content-secondary">{t('customerQuantity.loading')}</p>}
                      {failedSlip && <div role="alert" className="rounded-lg border border-line p-3 space-y-2">
                        <p>{t('customerQuantity.slipFailed', { number: failedSlip.slipNo })}</p>
                        <Button variant="secondary" className="min-h-touch" onClick={() => void handleRowClick(failedSlip)}>{t('customerQuantity.retry')}</Button>
                      </div>}
                      {transactions.length > 0 ? <CustomerTransactionRows rows={transactions} onSelect={handleRowClick} />
                        : !txLoading && txFailedPage === null && <p className="py-6 text-base text-content-secondary">{t('customerQuantity.noTransactions')}</p>}
                      {/* 利用者の操作なしに出るのは開いた直後（骨架の後の一度目の描画）だけ。後は自分で押した「もっと読み込む」「再試行」の結果 */}
                      {txFailedPage !== null && <div role="alert" data-no-jump="initial" className="rounded-lg border border-line p-3 space-y-2">
                        <p>{t('customerQuantity.transactionsFailed')}</p>
                        <Button variant="secondary" className="min-h-touch" onClick={() => void loadTransactions(txFailedPage)}>{t('customerQuantity.retry')}</Button>
                      </div>}
                      {hasMore && txFailedPage === null && <div className="py-3 text-center"><Button variant="secondary" className="min-h-touch" onClick={loadMore} disabled={txLoading}>
                        {txLoading ? t('customerQuantity.loading') : t('customerQuantity.loadMore', { count: txTotal - transactions.length })}
                      </Button></div>}
                    </div>
                  )}
                </div>
              )}

              {tab === 'stats' && <CustomerStatistics detail={detail} />}
              {/* 開単の「本次司机」と同じドライバーの窓（V12・大王 10-31 定稿 A）。主担当の切替もこの中 */}
              {tab === 'contacts' && <DriverManager customerId={customerId} companyName={detail?.name ?? ''} inline />}
              {tab === 'invoices' && (
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <input
                      type="text"
                      value={newInvoiceNo}
                      onChange={(e) => setNewInvoiceNo(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newInvoiceNo.trim()) {
                          invoiceApi
                            .create({ invoiceNo: newInvoiceNo.trim(), customerId })
                            .then((res) => {
                              setInvoices((prev) => [...prev, res.data]);
                              setNewInvoiceNo('');
                              toast.success(t('customerDetail.invoiceAdded'));
                            })
                            .catch((err) => toast.error(getApiErrorMessage(err, t('customerDetail.addFailed'))));
                        }
                      }}
                      className="flex-1 border-2 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-surface-input border-line text-content"
                      placeholder={t('customerDetail.invoicePlaceholder')}
                    />
                    <Button
                      onClick={() => {
                        if (!newInvoiceNo.trim()) return;
                        invoiceApi
                          .create({ invoiceNo: newInvoiceNo.trim(), customerId })
                          .then((res) => {
                            setInvoices((prev) => [...prev, res.data]);
                            setNewInvoiceNo('');
                            toast.success(t('customerDetail.invoiceAdded'));
                          })
                          .catch((err) => toast.error(getApiErrorMessage(err, t('customerDetail.addFailed'))));
                      }}
                      variant="primary"
                      className="text-sm font-normal shrink-0"
                    >
                      {t('customerDetail.add')}
                    </Button>
                  </div>
                  {invoices.length === 0 ? (
                    <div className="py-6 text-center text-content-secondary text-sm">
                      {t('customerDetail.noInvoices')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {invoices.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between px-3 py-2 rounded-lg bg-surface-alt"
                        >
                          <div>
                            <span className="font-mono font-bold text-content">{inv.invoiceNo}</span>
                            <span
                              className={`ml-2 text-[10px] px-1.5 py-0.5 rounded-full ${inv.status === 'ACTIVE' ? 'accent-emerald-bg accent-emerald' : 'bg-gray-200 text-gray-500'}`}
                            >
                              {inv.status === 'ACTIVE' ? t('customerDetail.active') : t('customerDetail.inactive')}
                            </span>
                            {inv.notes && <span className="ml-2 text-xs text-content-secondary">{inv.notes}</span>}
                          </div>
                          <button
                            onClick={() => {
                              invoiceApi
                                .delete(inv.id)
                                .then(() => {
                                  setInvoices((prev) => prev.filter((i) => i.id !== inv.id));
                                  toast.success(t('customerDetail.deleted'));
                                })
                                .catch((err) => toast.error(getApiErrorMessage(err, t('customerDetail.deleteFailed'))));
                            }}
                            className="text-xs text-red-500 hover:text-red-700 px-2 py-1"
                          >
                            {t('customerDetail.delete')}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {tab === 'rules' && (
                <div>
                  <div className="flex items-center gap-2 mb-3 flex-wrap">
                    <SelectField
                      value={newRule.conditionType}
                      onChange={(e) => setNewRule((r) => ({ ...r, conditionType: e.target.value }))}
                      className="border-2 rounded-lg px-2 py-2 text-sm bg-surface-input border-line text-content"
                    >
                      <option value="AMOUNT">{t('customerDetail.ruleAmountCondition')}</option>
                      <option value="PRODUCT">{t('customerDetail.ruleProductCondition')}</option>
                      <option value="OTHER">{t('customerDetail.ruleOther')}</option>
                    </SelectField>
                    <SelectField
                      value={newRule.conditionOperator}
                      onChange={(e) => setNewRule((r) => ({ ...r, conditionOperator: e.target.value }))}
                      className="border-2 rounded-lg px-2 py-2 text-sm bg-surface-input border-line text-content"
                    >
                      <option value="LTE">{t('customerDetail.ruleLte')}</option>
                      <option value="GTE">{t('customerDetail.ruleGte')}</option>
                      <option value="EQ">{t('customerDetail.ruleEq')}</option>
                    </SelectField>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={newRule.conditionValue}
                      onChange={(e) =>
                        setNewRule((r) => ({
                          ...r,
                          conditionValue: toHalfWidthNum(e.target.value).replace(/[^0-9.-]/g, ''),
                        }))
                      }
                      className="w-28 border-2 rounded-lg px-2 py-2 text-sm bg-surface-input border-line text-content"
                      placeholder={t('customerDetail.amount')}
                    />
                    <input
                      type="text"
                      value={newRule.actionDescription}
                      onChange={(e) => setNewRule((r) => ({ ...r, actionDescription: e.target.value }))}
                      className="flex-1 border-2 rounded-lg px-3 py-2 text-sm bg-surface-input border-line text-content min-w-[200px]"
                      placeholder={t('customerDetail.ruleActionPlaceholder')}
                    />
                    <Button
                      onClick={() => {
                        if (!newRule.conditionValue || !newRule.actionDescription.trim()) {
                          toast.error(t('customerDetail.ruleRequired'));
                          return;
                        }
                        billingRuleApi
                          .create({
                            customerId,
                            conditionType: newRule.conditionType as BillingRule['conditionType'],
                            conditionOperator: newRule.conditionOperator as BillingRule['conditionOperator'],
                            conditionValue: Number(newRule.conditionValue),
                            actionDescription: newRule.actionDescription.trim(),
                            priority: billingRules.length + 1,
                            isActive: true,
                          })
                          .then((res) => {
                            setBillingRules((prev) => [...prev, res.data]);
                            setNewRule({
                              conditionType: 'AMOUNT',
                              conditionOperator: 'LTE',
                              conditionValue: '',
                              actionDescription: '',
                            });
                            toast.success(t('customerDetail.ruleAdded'));
                          })
                          .catch((err) => toast.error(getApiErrorMessage(err, t('customerDetail.addFailed'))));
                      }}
                      variant="primary"
                      className="text-sm font-normal shrink-0"
                    >
                      {t('customerDetail.add')}
                    </Button>
                  </div>
                  {billingRules.length === 0 ? (
                    <div className="py-6 text-center text-content-secondary text-sm">
                      {t('customerDetail.noRules')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {billingRules.map((rule) => (
                        <div
                          key={rule.id}
                          className="flex items-center justify-between px-3 py-2 rounded-lg bg-surface-alt"
                        >
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                              {rule.conditionType === 'AMOUNT'
                                ? t('customerDetail.amount')
                                : rule.conditionType === 'PRODUCT'
                                  ? t('customerQuantity.product')
                                  : t('customerDetail.ruleOther')}
                            </span>
                            <span className="text-sm text-content-secondary">
                              {rule.conditionOperator === 'LTE'
                                ? '≤'
                                : rule.conditionOperator === 'GTE'
                                  ? '≥'
                                  : '='}{' '}
                              ¥{rule.conditionValue.toLocaleString(locale)}
                            </span>
                            <span className="text-sm font-medium text-content">{rule.actionDescription}</span>
                            {!rule.isActive && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-gray-200 text-gray-500">
                                {t('customerDetail.inactive')}
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() => {
                              billingRuleApi
                                .delete(rule.id)
                                .then(() => {
                                  setBillingRules((prev) => prev.filter((r) => r.id !== rule.id));
                                  toast.success(t('customerDetail.deleted'));
                                })
                                .catch((err) => toast.error(getApiErrorMessage(err, t('customerDetail.deleteFailed'))));
                            }}
                            className="text-xs text-red-500 hover:text-red-700 px-2 py-1"
                          >
                            {t('customerDetail.delete')}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'idDoc' && (
                <>
                  {/* 個人客の写しが在るときだけ出る（法人・読取り無し・全部同じなら何も描かない）。保存は同意＋押したときだけ */}
                  <IdDocumentFillPanel
                    key={`fill-${customerId}`}
                    customerId={customerId}
                    onSaved={handleFilled}
                    onDirtyChange={handleFillDirtyChange}
                    scrollOnReady
                  />
                  <IdDocumentPanel
                    key={customerId}
                    customerId={customerId}
                    status={idDoc.status}
                    allowImageView={allowIdDocumentImages}
                    onChanged={() => { idDoc.reload(); setIdThumbTick((n) => n + 1); onIdDocumentsChanged?.(); }}
                  />
                  <CustomerFaceOptOut key={`face-${customerId}`} customerId={customerId} />
                </>
              )}
              {tab === 'changes' && <CustomerChangeHistory key={customerId} customerId={customerId} />}
            </div>
            </section>
          </div>
        )}

        {/* フッター */}
        <div className="px-6 py-3 border-t border-line flex justify-end gap-3">
          {/* 管理者だけ: この人の本人確認書を法定台帳の「探して選ぶ」で開く（大王 2026-11-21）。書きかけは門を通す */}
          <HonninEntryLink target={{ customerId }} guard={go => { requestLeave(go); }}
            className="system-action mr-auto inline-flex items-center rounded-lg border border-line px-4 py-2 max-md:min-h-touch text-sm font-medium text-content-secondary hover:bg-surface-hover transition-colors" />
          {onSelectCustomer && detail && (
            <Button variant="primary" onMouseDown={e => e.preventDefault()} onClick={() => requestLeave(() => onSelectCustomer(detail))} className="px-6 py-2 text-sm">
              {t('customerDetail.selectCustomer')}
            </Button>
          )}
          <Button variant="ghost" onMouseDown={e => e.preventDefault()} onClick={requestClose} className="px-6 py-2 text-sm bg-surface-alt">
            {t('customerDetail.close')}
          </Button>
        </div>
      </div>
    </div>
    <div ref={confirmHost}>
      <ConfirmDialog open={closeConfirm} title={t('customerQuantity.discardTitle')}
        message={t('customerQuantity.discardMessage', { name: detail?.name || `ID ${customerId}` })}
        confirmText={t('customerQuantity.discard')} cancelText={t('customerQuantity.keepEditing')} variant="warning"
        onCancel={() => {
          closePending.current = false; setCloseConfirm(false); leaveAction.current = null;
          if (featureDraft.current !== null) saveFeatures(featureDraft.current);
        }}
        onConfirm={() => {
          if (pendingWrites.current > 0) { toast.error(t('customerQuantity.waitForSave')); return; }
          featureDraft.current = null;
          featureRevision.current++;
          if (featuresSaveTimer.current) clearTimeout(featuresSaveTimer.current);
          setCloseConfirm(false);
          leaveAction.current?.();
        }} />
    </div>
    {/* ⚠️ 覆いの**兄弟**として描く。中に入れると覆いの onClick（背景クリックで閉じる）と
        重なり、picker の外側を押しただけで顧客詳細まで閉じる。z-[60] > z-50 なので前に出る */}
    {invoicePickerOpen && detail && (
      <InvoiceRegistrationPicker
        initialName={detail.name}
        currentValue={detail.invoiceRegistration || undefined}
        currentAddress={detail.address ?? ''}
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
    {/* 証明書（表）の拡大。原図を引くたびに後端が閲覧を記録する（一覧の拡大と同じ部品） */}
    {idZoom && (
      <CustomerListIdZoom record={idZoom} name={detail?.name ?? ''} onClose={() => setIdZoom(null)} />
    )}
    </>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg px-3 py-3 border border-line bg-surface-card">
      <div className="text-sm text-content-secondary">{label}</div>
      <div className="text-base font-semibold tabular-nums text-content mt-1 [overflow-wrap:anywhere]">{value}</div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`min-h-touch shrink-0 whitespace-nowrap px-4 py-2 text-base font-medium border-b-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400 ${
        active ? 'border-blue-500 accent-blue' : 'border-transparent text-content-secondary hover:text-content'
      }`}
    >
      {children}
    </button>
  );
}

/** 人物カードの証明書（表）の枠の姿 */
type IdThumbView =
  | { status: 'off' }
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'ready'; record: CustomerListIdThumb; src: string };

/** 証明書（表）の枠。4 つの姿とも同じ大きさ（読み終わっても下が動かない・裁定 120） */
function IdFrontBox({ view, name, onOpen }: { view: IdThumbView; name: string; onOpen: (record: CustomerListIdThumb) => void }) {
  const { t } = useI18n();
  const frame = 'flex aspect-[1.6] w-full items-center justify-center overflow-hidden rounded-lg';
  if (view.status === 'loading') return <Skeleton className={frame} />;
  if (view.status === 'ready') {
    return (
      <button
        type="button"
        onClick={() => onOpen(view.record)}
        aria-label={t('customerDetail.idEnlarge')}
        title={t('customerDetail.idEnlarge')}
        className={`${frame} border border-line bg-black/5 transition-shadow hover:ring-2 hover:ring-[#0071e3]/40 dark:bg-white/5`}
        data-testid="customer-id-front"
      >
        <img src={view.src} alt={`${name} ${t('customerManagement.idThumb.title')}`} className="h-full w-full object-contain" />
      </button>
    );
  }
  return (
    <div className={`${frame} border border-dashed border-line text-xs text-content-tertiary`} data-testid="customer-id-front-empty">
      {t(view.status === 'off' ? 'customerDetail.idHidden' : 'customerDetail.idNone')}
    </div>
  );
}

/**
 * 人物カードの 1 行（見出し 76px＋中身）。只読と編集で<b>同じ最小の高さ</b>（40px・tall は 60px）を取るので、
 * 「編集」を押しても下の物が動かない（裁定 111）。編集中は見出しが入力欄を指す label になる。
 */
/** 只読の値。空は「—」を薄く出す（欄が在ることは見せる） */
function ReadValue({ value, className }: { value: string | null | undefined; className?: string }) {
  return value
    ? <span className={`min-w-0 break-words text-sm text-content ${className ?? ''}`}>{value}</span>
    : <span className="text-sm text-content-tertiary">—</span>;
}
