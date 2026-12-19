import { create } from 'zustand';
import { scaleMarksFromSaved } from '../utils/scaleSource';
import { slipNameModeFromSaved } from '../utils/slipNameMode';
import type {
  PriceTaxMode, SlipTabState, SlipFormItem, SlipCopyData, DraftData, SlipStatus, Slip, SlipItem, SaleRecordState, ContinuationSlipRef, CounterPrintPage,
} from '../types';
import { emptySlipFormItem } from '../types';
import type { FieldWorkRef, OffSlipChargeType, Product } from '../types';
import { priceTaxMode, splitPriceTaxAmounts } from '../utils/salePriceTax';
import { withWholeSaleTaxMode } from '../utils/saleWholeTax';
import { counterGroupSaveFingerprint, counterPrintPageOf } from '../utils/counterDetailsSnapshot';
import { calculateLine, calcSlipTotals, calcTax } from '../utils/calculation';
import { saleDeductionText } from '../utils/productPatch';
import {
  decideSlipDeduction, jstToday, INFO_NOT_PROVIDED,
} from '../utils/transitionalDeduction';
import { applySavedItems, getVisualState, isLockedVisualState, mergeDraftIntoTabs, normalizeTabOrder } from '../utils/slipTabState';
import { isManualAmountItem } from '../utils/slipItemManual';
import { detachSplitHolders, mergeSplitBack, splitWithSameChild, splitBlockReason, splitLayout, splitReturnBlock, isSplitChildOf, splitReturnRows, type SlipSplitPlan, type SplitReturnRow, type TabSplit } from '../utils/slipSplit';
import type { SplitPrintStep } from '../utils/slipSplitTurn';
import type { PaymentMethod } from '../utils/payables';
import { taxMaterialRequest } from '../utils/taxMaterial';
import { counterTabNeedsRelease, forgetClosedCounterTab } from '../utils/counterTabClose';
import { forgetPlateLook } from '../utils/plateLookKept';
import { canContinueFromTemp, referencePrices, tempItemsToFormItems } from '../utils/tempSlip';
import { mergeFieldReadings, platePartsDiffer, samePlate, type FieldPlate, type FieldReadingPatch } from '../utils/fieldOrderTabs';
import { isFieldGarbage, mergeFieldGarbage, migrateFieldKind } from '../utils/fieldGarbage';
import { busyLineOf, liveFieldOverrides, mergeChangedCells, type FieldBusyLine } from '../utils/fieldLiveRows';
import { keepFieldPrintMarks } from '../utils/fieldPrintMarkPending';
import { fieldHandoverFaceOf, itemsAfterHandover, type FieldHandoverReply, type FieldHandoverRequest } from '../utils/fieldHandover';
import { useAuthStore } from './useAuthStore';
import type { TempSlipView } from '../api/tempSlips';

import { isDefaultItemRows, itemRowHasInput, padEntryItemRows, readDefaultItemRows, saveDefaultItemRows,
  type DefaultItemRows } from '../utils/slipItemRows';

/** A hidden product selector must not keep its keyboard listeners and body scroll lock. */
function closeInactiveSelectors(tabs: SlipTabState[], activeId: string): SlipTabState[] {
  return tabs.map(tab => tab.id !== activeId && tab.showProductSelector !== null
    ? { ...tab, showProductSelector: null } : tab);
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/** Initial entry rows are a local preference, not the seven-item print segmentation limit. */
function createEmptyItems(count: DefaultItemRows): SlipFormItem[] {
  return Array.from({ length: count }, () => emptySlipFormItem());
}

function createEmptyTab(count: DefaultItemRows): SlipTabState {
  return {
    id: generateId(),
    scaleRef: generateId(),
    plateNo: '',
    customerName: '',
    customerNameKana: undefined,
    customerId: undefined,
    region: '',
    operatorName: '',
    remarks: '',
    paymentMethod: 'CASH',
    slipType: 'PURCHASE',
    saleRecordState: undefined,
    // undefined = 会社既定(10%)。SALE に切り替えたときだけ意味を持つ
    taxRate: undefined,
    salePriceTaxMode: 'EXCL',
    items: createEmptyItems(count),
    totalAmount: 0,
    taxAmount: 0,
    isDirty: false,
    hasError: false,
    errorMessage: '',
    showProductSelector: null,
    saving: false,
    savedSlipId: null,
    savedSlipNo: null,
    savedSlipVersion: null,
    serverDraftId: null,
    clientRequestKey: null,
    serverDraftVersion: null,
    autoSaveStatus: 'idle',
    lastSavedAt: null,
    showPrint: false,
    createdAt: Date.now(),
    slipStatus: 'INPUTTING' as SlipStatus,
    pendingPlateRegion: '',
    pendingPlateClass: '',
    pendingPlateKana: '',
    // 項目が増えるだけの変更は旧下書きと互換なので DRAFT_EPOCH は上げない
    pendingInvoiceRegistration: '',
    pendingInvoiceRegistrationStatus: 'UNVERIFIED',
    pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
  };
}

/**
 * Recalculate totals from items.
 *
 * 明細金額の和は 仕入では税込合計・販売では税抜合計になる（単価の建て方が違う）。
 * その分岐は calcSlipTotals が持つ。totalAmount はどちらでも常に税込。
 */
type TotalsInput = Pick<SlipTabState,
  'items' | 'slipType' | 'taxRate' | 'legacySaleInternalTax' | 'customerName' | 'customerIsSalesPartner'
  | 'customerInvoiceRegistration' | 'customerAddress' | 'transactionDate'
  | 'applyTransitionalDeduction' | 'deductionAmount' | 'deductionRate'
  | 'infoProvisionStatus' | 'deductionLockedAt'>;

interface TabTotals {
  totalAmount: number;
  taxAmount: number;
  totalBeforeDeduction: number;
  deductionAmount: number;
  deductionRate: number | null;
  infoProvisionStatus: string;
}

/**
 * タブ 1 枚の合計。
 *
 * <p>🔴 <b>引数をタブごと取るのは、差し引きを「忘れられない形」にするため</b>（扣税）。
 * 以前の (items, slipType, taxRate) のままだと、呼び出し点 6 か所のどれか 1 つで
 * 差し引きを足し忘れる ——「明細を 1 行消したら引いた額が消えた」という壊れ方をする。</p>
 */
/**
 * 続き伝票の 1 枚分の合計（BOARD #34）。<b>1 枚ずつ</b>、1 枚の伝票と同じ計算で出す ——
 * 内税の丸め・差し引き（扣税）は各枚で 1 回ずつ（後端も同じ・尾差は大王 09-26 承知）。
 * 保存後の束の合計は後端の {@code groupTotal} を使い、ここで足し直さない。
 */
export function segmentTotals(tab: TotalsInput, items: TotalsInput['items']): TabTotals {
  return recalcTotals({ ...tab, items });
}

function recalcTotals(tab: TotalsInput): TabTotals {
  const split = splitPriceTaxAmounts(tab.items);
  const legacy = tab.slipType === 'SALE' && tab.legacySaleInternalTax && tab.taxRate === undefined;
  const base = legacy
    ? { totalAmount: sumItemAmounts(tab.items), taxAmount: calcTax(sumItemAmounts(tab.items)) }
    : calcSlipTotals(tab.slipType, tab.slipType === 'SALE' ? split.exclusive : sumItemAmounts(tab.items), tab.taxRate,
      tab.slipType === 'SALE' ? split.inclusive : 0);
  return withDeduction(tab, base.totalAmount, base.taxAmount);
}

/**
 * 差し引きを当てる（扣税）。後端 {@code SlipService.applyDeduction} と同じ位置 ——
 * <b>合計が決まった後</b>。
 */
function withDeduction(tab: TotalsInput, totalBefore: number, taxBefore: number): TabTotals {
  // 🔴 固まった伝票は触らない（裁定 61-2）。印刷した瞬間に紙の数字で現金が出ているので、
  //    後から額を動かすと紙・現金箱・帳簿が食い違う。焼かれた額をそのまま使う。
  if (tab.deductionLockedAt) {
    const cut = tab.deductionAmount ?? 0;
    const after = totalBefore - cut;
    return {
      totalAmount: after,
      taxAmount: cut > 0 ? calcTax(after) : taxBefore,
      totalBeforeDeduction: totalBefore,
      deductionAmount: cut,
      deductionRate: tab.deductionRate ?? null,
      infoProvisionStatus: tab.infoProvisionStatus ?? INFO_NOT_PROVIDED,
    };
  }
  const d = decideSlipDeduction({
    slipType: tab.slipType,
    party: {
      salesPartner: tab.customerIsSalesPartner,
      invoiceRegistration: tab.customerInvoiceRegistration,
      name: tab.customerName,
      address: tab.customerAddress,
    },
    transactionDate: tab.transactionDate ?? jstToday(),
    totalIncludingTax: base0(totalBefore),
    taxAmount: base0(taxBefore),
    operatorApplied: tab.applyTransitionalDeduction === true,
  });
  return {
    totalAmount: d.totalAmount,
    taxAmount: d.taxAmount,
    totalBeforeDeduction: totalBefore,
    deductionAmount: d.deduction,
    deductionRate: d.ratePercent,
    infoProvisionStatus: d.infoStatus,
  };
}

function base0(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

/**
 * これが変わったら合計を取り直す欄。
 *
 * <p>⚠️ <b>1 本しか無いこと</b>が大事 —— 以前は updateTabField と updateTabFields に
 * 同じ判断が別々に直書きされていて、差し引きの欄を足すときに片方だけ直る形だった。</p>
 */
const TOTALS_SENSITIVE_FIELDS: readonly (keyof SlipTabState)[] = [
  'slipType', 'taxRate',
  // 差し引きの門が読む欄（扣税）。顧客が差し替われば「引けるか」も変わる
  'customerName', 'customerIsSalesPartner', 'customerInvoiceRegistration', 'customerAddress',
  'transactionDate', 'applyTransitionalDeduction', 'deductionLockedAt',
];

function touchesTotals(fields: Partial<SlipTabState>): boolean {
  return TOTALS_SENSITIVE_FIELDS.some(f => f in fields);
}

/**
 * 明細金額(floor 済み)の単純和。
 *
 * <p><b>画面もここから取る。</b> 注記行が「合計は5円未満を切り捨てています」と
 * 言うために同じ和が要る（`utils/slipNoteRow.ts`）。画面側で別に数え直すと、
 * 片方だけ直った日に<b>画面が根拠のない額を名乗る</b>。</p>
 */
export function sumItemAmounts(items: { amount: string }[]): number {
  let sum = 0;
  for (const it of items) {
    sum += parseInt(it.amount) || 0;
  }
  return sum;
}

/**
 * 取引区分・税率が変わったタブの合計を取り直す。
 * 仕入(内税)と販売(外税)では税の建て方が違うので、明細を触らなくても額が変わる。
 * ここで取り直さないと、区分を切り替えた直後の画面が古い方式の額を出し続ける。
 */
function withTotals(tab: SlipTabState): SlipTabState {
  return { ...tab, ...recalcTotals(tab) };
}

/** 分け方をタブへ当てる: 表＝各枚の行を枚の順に（`utils/slipSplit.splitLayout`）・合計を取り直す */
function withSplit(t: SlipTabState, split: TabSplit): SlipTabState {
  const next: SlipTabState = { ...t, split, items: splitLayout(split, t.slipType !== 'SALE').items };
  return pcEdited({ ...next, ...recalcTotals(next), isDirty: true });
}

/** 切り離した枚を足した後の元のタブ（元へ戻す・その確認の札が同じ計算を通る） */
function mergedSplitOrigin(origin: SlipTabState, child: SlipTabState, defaultRows: number): SlipTabState {
  const round = origin.slipType !== 'SALE';
  const gomi = child.offSlipCharges?.length ? { offSlipCharges: [...(origin.offSlipCharges ?? []), ...child.offSlipCharges] } : {};
  if (origin.split) return withSplit({ ...origin, ...gomi }, { base: mergeSplitBack(origin.split.base, child.items, round), plan: origin.split.plan });
  const next: SlipTabState = { ...origin, ...gomi, items: padEntryItemRows(mergeSplitBack(origin.items, child.items, round), defaultRows, origin.salePriceTaxMode ?? 'EXCL') };
  return pcEdited({ ...next, ...recalcTotals(next), isDirty: true });
}

/** 同じ方でした: 枚のまま併せる（金額を変えない）。支払は元の伝票に揃う（1 回の取引は 1 つ・10-31） */
function sameChildOrigin(origin: SlipTabState, child: SlipTabState): SlipTabState {
  const gomi = child.offSlipCharges?.length ? { offSlipCharges: [...(origin.offSlipCharges ?? []), ...child.offSlipCharges] } : {};
  return withSplit({ ...origin, ...gomi, splitSame: { at: Date.now(), payAligned: child.paymentMethod !== origin.paymentMethod } },
    splitWithSameChild(origin.split, origin.items, child.items));
}

/**
 * 利用者が PC で手を入れた外場タブに印を付ける（最初の一回だけ）。外場の値の取り込み（applyFieldReadings 等）では呼ばない。
 * 外場へ戻したまま閉じるとき、印が無ければ未保存の確認を挟まない（大王問答卡「PC 没手改就只问一次」）
 */
function pcEdited(tab: SlipTabState): SlipTabState {
  if (!tab.fieldWork || tab.fieldWork.pcEditedAt != null) return tab;
  return { ...tab, fieldWork: { ...tab.fieldWork, pcEditedAt: Date.now() } };
}

/**
 * 保存済み伝票に記録された税率(%)。V25 以前の伝票は持たない（NULL）。
 * Slip 型への taxRate 追加は別担当のファイルなので、ここでは読み取りだけ許す。
 */
function savedSlipTaxRate(slip: Slip): number | undefined {
  const v = (slip as Slip & { taxRate?: number | null }).taxRate;
  return typeof v === 'number' ? v : undefined;
}

/** ダッシュボード等からの「開単」事前入力データ */
export interface PendingPrefill {
  customerName: string;
  plateNo?: string;
}

interface SlipTabStore {
  defaultItemRows: DefaultItemRows;
  setDefaultItemRows: (value: unknown) => void;
  /**
   * 新しい配置（右の柱・裁定 287〔仮番〕）は明細を常に 7 行出す: 足りないタブにだけ空行を足す（操作員の「初期行数」は変えない・保存しない）。
   * 保存中・鍵の掛かったタブは触らない。空行を足すだけなので「未保存」にはしない（isDirty は今のまま）
   */
  ensureTabItemRows: (tabId: string, minimum: number) => void;
  tabs: SlipTabState[];
  /** 拆単 B2: 続けて刷る枚の順番（先頭の枚の SlipForm が刷って次へ送る）。保存しない */
  splitPrintChain: SplitPrintStep[];
  activeTabId: string;
  tabOrder: string[];
  initialized: boolean;
  /** NewSlip がマウント時に消費する事前入力（開単ボタン用） */
  pendingPrefill: PendingPrefill | null;
  /** 入力途中の車牌検証。画面専用で DraftData / 伝票 API には含めない。 */
  plateEditorValidity: Record<string, Record<string, boolean>>;
  setPlateEditorValidity: (tabId: string, editorId: string, valid: boolean) => void;
  clearPlateEditorValidity: (tabId: string, editorId: string) => void;
  hasInvalidPlateEditor: (tabId: string) => boolean;

  // Tab operations
  addTab: () => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  reorderTabs: (newOrder: string[]) => void;
  closeOtherTabs: (tabId: string) => void;
  closeAllTabs: () => void;
  addTabFromCopy: (data: SlipCopyData) => void;
  /** タブの右クリック「整張を複製」: 開いているタブの内容（顧客・車号・全品目）を新しい未保存タブへ。伝票番号・記入状態・差し引きは持ち越さない */
  addTabFromTabCopy: (tabId: string) => boolean;
  addTabFromSlip: (slip: Slip, opts?: {
    returnTo?: string | null;
    /** 続き伝票（BOARD #34）: 1 枚目（slip）の後ろに続く枚を紙の順に。1 つの表として開く */
    continuation?: Slip[];
  }) => 'new' | 'switched' | 'switched-dirty';
  /** サーバー下書き(V18)をタブとして開く。既に開いていればそのタブへ切り替える */
  /** {@code kind} は開く行の種類（AUTO の控えなら控えのまま上書きしてよい・無い＝人の保存扱い） */
  addTabFromDraft: (draftId: number, version: number, payloadJson: string, kind?: 'MANUAL' | 'AUTO') => 'new' | 'switched';
  addTabFromSlipCopy: (slip: Slip) => void;
  /**
   * 仮一時記録（一時計量票）から続けて、正式開単のタブを新しく開く。<b>単価は入れない</b>（空のまま・大王 2026-10-05 裁定）。
   * 同じ仮一時記録から続けているタブが既にあれば、そこへ切り替える（二重に開いて正式伝票を 2 枚作らせない）。
   */
  addTabFromTempSlip: (view: TempSlipView) => 'new' | 'switched' | 'rejected';
  /** 外場の来場から収購タブを開く。同じ workId が既にあればそのタブの id を返す（開き直さない・切り替えない） */
  openFieldWorkTab: (info: {
    workId: string; shiftId: string; callNumber?: number;
    plate: { number: string; region: string | null; class: string | null; kana: string | null };
  }) => { tabId: string; created: boolean };
  /** 外場の読取を同じタブの行へ合流する（手を入れた欄は上書きしない）。変化があれば札を光らせる */
  /** flashCells=false は初めて取り込むとき（全部が「今変わった」わけではないので欄を光らせない） */
  /** ゴミの読取（productId 'gomi'）は品目の行でなくゴミ行（別収費用）へ。gomiType はその単価の出どころ（ゴミの読取が無ければ要らない） */
  applyFieldReadings: (tabId: string, patches: FieldReadingPatch[], dustRateOf: (productId: string) => string, now: number, productOf?: (productId: string) => Product | undefined, flashCells?: boolean, gomiType?: OffSlipChargeType | null) => { changed: boolean; conflicts: number; skipped?: true };
  /** 外場の端末が入力中の行（snapshot の租約）を置き換える。同じなら何もしない */
  applyFieldBusy: (tabId: string, busy: FieldBusyLine[]) => void;
  /** 「外場が入力中」の札を押した行を、この PC で直せるようにする */
  overrideFieldBusy: (tabId: string, clientItemKey: string) => void;
  /**
   * 「外場へ回す」が通った: 送った行に外場の鍵を付け、タブを PC 発の外場札（origin PC）にする。
   * 印刷済み・販売・別の外場来場のタブは何もしない（false）
   */
  handoverToField: (tabId: string, req: Pick<FieldHandoverRequest, 'rowIndexes' | 'lines'>, reply: FieldHandoverReply) => boolean;
  /**
   * 行の鍵を付け替える（PC で足した行を外場へ送る前に field:<readingId> を付ける・断られたら元へ戻す）。
   * 行がまだ同じ鍵（from）・同じ商品のときだけ替える。替えた行の index を返す。手直しには数えない（isDirty を触らない）
   */
  rekeyFieldRows: (tabId: string, rows: { index: number; from: string | undefined; item: SlipFormItem }[]) => number[];
  /** 外場がこの来場を削除したと分かった。タブは消さず入力もそのまま、札だけ変える */
  markFieldWorkDiscarded: (tabId: string, now: number, by?: string | null) => void;
  /** 外場が車牌を補改した: 操作員が車牌に触っていなければ（いまの値＝前に同期した値）新しい車牌へ。触っていれば上書きせず「食い違い」に数える */
  applyFieldPlate: (tabId: string, previous: FieldPlate, next: FieldPlate, now: number) => 'applied' | 'same' | 'conflict' | 'skipped';

  /** 全行を同じ税区分へ読み替える。入力数値は変えない。 */
  setTabSalePriceTaxMode: (tabId: string, mode: PriceTaxMode) => void;
  /** 整単税別の切替を「元に戻す」: 切替前の整単の値と各行の値をそのまま戻す（旧混在単もそのまま戻る） */
  restoreSalePriceTaxModes: (tabId: string, mode: PriceTaxMode, rowModes: (PriceTaxMode | null | undefined)[]) => void;

  // Form operations (target specific tab)
  updateTabField: (tabId: string, field: string, value: string | number | undefined) => void;
  updateTabFields: (tabId: string, fields: Partial<SlipTabState>) => void;
  updateTabItem: (tabId: string, index: number, changes: Partial<SlipFormItem>) => void;
  clearTabItemRow: (tabId: string, index: number) => void;
  /** 表の末尾に空行を 1 つ足す（「＋ 行を追加」・8 行目以降は続き伝票） */
  addTabItemRow: (tabId: string) => void;
  /**
   * 分け台の「確定」: 分け方を当て、表（各枚の行を枚の順に）と合計を取り直す。
   * まだ分けていなければいまの表が base、分け直しなら前の base のまま（押せない状態なら何もしない）
   */
  /** 分け方を当てる。返り値は別の方／会社として新しいタブへ切り出した枚数 */
  applyTabSplit: (tabId: string, plan: SlipSplitPlan) => number;
  /** 「元に戻す」: 表を base へ戻す */
  cancelTabSplit: (tabId: string) => void;
  /**
   * 切り離した枚を元のタブへ戻す（拆単 B2・第三節 12 条）: 行を元の表へ足し、ゴミ代を戻し、そのタブを閉じる。
   * 戻せない（印刷済み等・受付をまだ放していない）なら何もせず false。受付の解放は呼ぶ側（`utils/slipSplitReturn`）
   */
  returnSplitToOrigin: (tabId: string, opts?: { dropSignature?: boolean; asSame?: boolean }) => boolean;
  /** 元へ戻すと元のタブの行と合計がどう変わるか（確認の札に出す・何も変えない） */
  previewSplitReturn: (tabId: string) => { rows: SplitReturnRow[]; totalFrom: number; totalTo: number } | null;
  /** 拆単 B2 の接力の印（どれも伝票の中身ではないので dirty にしない） */
  setSplitRelay: (tabId: string, relay: { splitSignedSession?: string; splitHandedSession?: string; splitHandoffAt?: number; splitSame?: SlipTabState['splitSame'] }) => void;
  setSplitPrintChain: (steps: SplitPrintStep[]) => void;
  /** タブが持っている署名を捨てる（署名した明細が変わり、受付を開き直せなかったとき） */
  dropCounterSignature: (tabId: string) => void;
  /** 切り離す: この枚は普通のタブになる（行も受付の記録もそのまま）。元のタブの行は動かさない */
  detachSplitChild: (tabId: string) => void;
  /** 続き伝票（2 枚目以降）の状態を後端の応答どおりに（印刷済み・記入済み）。1 枚目は setSlipStatus */
  setContinuationSlipStatus: (tabId: string, slipId: number, status: string, version?: number) => void;
  /** 続き伝票の 1 枚（2 枚目以降）を保存した応答を、その 1 枚の行だけへ書き戻す */
  markContinuationSlipSaved: (tabId: string, ref: ContinuationSlipRef,
    saved: { items: SlipItem[]; submittedItems: SlipFormItem[]; rowIndexes: number[] }) => void;
  /**
   * 続き伝票の保存を締める: 枚数を {@code count} に揃え（減った分の参照を外す）、
   * 合計を<b>後端の各枚の額の和</b>にする（1 枚目の額は引数で渡す）。
   */
  finishContinuationSave: (tabId: string, count: number,
    first: { totalAmount: number; taxAmount: number; deductionAmount: number; counterPrintPage?: CounterPrintPage },
    /** 作廃した枚があったか（作り直す n 枚目の冪等キーの世代を進める） */
    voidedAny?: boolean) => void;

  // Status
  markTabSaving: (tabId: string, saving: boolean) => void;
  markTabSaved: (
    tabId: string,
    slipId: number,
    slipNo: number,
    /**
     * 保存レスポンスの中身。
     *  - slipType / paymentMethod: SALE 解決時はセレクタを無効化(灰色)し、以後 paymentMethod を送らないため
     *  - version: 楽観ロック用
     *  - items / totalAmount / taxAmount: 後端が実際に確定した金額
     *
     * items を渡すと画面の金額欄を保存結果で上書きする。渡さないと画面は
     * 「保存した額」と違う額を出し続け、その額で現金が払われる
     * （ダスト率を空欄にしたときの ¥4,020 のズレがこれだった）。
     * 保存経路を増やすときは必ず渡すこと。
     */
    saved?: {
      slipType?: 'PURCHASE' | 'SALE';
      paymentMethod?: 'CASH' | 'MONTHLY' | 'TRANSFER' | 'PAY_LATER';
      version?: number;
      items?: SlipItem[];
      submittedItems?: SlipFormItem[];
      /** 続き伝票（BOARD #34）: この応答は 1 枚目だけのもの。書き戻すのはこの行だけ（表の行番号） */
      rowIndexes?: number[];
      submittedHeader?: Partial<SlipTabState>;
      totalAmount?: number;
      taxAmount?: number;
      counterPrintPage?: CounterPrintPage;
      /**
       * 後端が確定した消費税率(%)。SALE で顧客既定が当たった場合など、
       * 画面が知らない率で確定していることがある。渡すと以後の再計算がそれに揃う。
       */
      taxRate?: number;
      /**
       * 差し引き（扣税・V103）の控え。🔴 とくに deductionLockedAt ——
       * これを画面へ戻さないと、印刷後も小札が「押せる顔」で出続ける（裁定 61-2）。
       */
      infoProvisionStatus?: string | null;
      notProvidedReason?: string | null;
      notProvidedNote?: string | null;
      transitionalRate?: number | null;
      deductionAmount?: number | null;
      deductionLockedAt?: string | null;
      transactionDate?: string | null;
    },
  ) => void;
  /**
   * 情報未提供の差し引きを切り替える（扣税・裁定 44-2 / 46-2）。
   * 押した瞬間に金額を計算し直す。🔴 固まった伝票では何も起きない（裁定 61-2）。
   */
  setDeduction: (
    tabId: string,
    patch: { applied?: boolean; reason?: string | null; note?: string | null },
  ) => void;
  markTabError: (tabId: string, message: string) => void;
  clearTabError: (tabId: string) => void;
  setShowProductSelector: (tabId: string, lineIndex: number | null) => void;

  // Slip status
  setSlipStatus: (tabId: string, status: SlipStatus) => void;
  /** 外場札の付帯事実を書き足す（field-launch/1・入力の dirty には触れない） */
  patchFieldWork: (tabId: string, patch: Partial<FieldWorkRef>) => void;
  /** 売鉄記録の計上結果だけを書き戻す。利用者の入力ではないため isDirty は変えない。 */
  setSaleRecordState: (tabId: string, state: SaleRecordState) => void;
  /** 処理待ちの確認の種類（isDirty に触れない・入力ではない） */
  setPendingConfirm: (tabId: string, kind: 'print' | 'ledger' | 'sale' | undefined) => void;
  /** 小標が押された合図。待ちが無ければ何もしない */
  requestConfirmReopen: (tabId: string) => void;
  /** 履歴画面などタブ外の操作結果を、同じ伝票を開いているタブへ同期する。 */
  setSaleRecordStateForSlip: (slipId: number, state: SaleRecordState) => void;
  /**
   * 楽観ロック版数の書き戻し。伝票行を書き換える後端呼び出し
   * （印刷済みマーク／印刷取消／記帳／記帳取消）の応答が返した最新版数をここに入れる。
   * isDirty には触れない — 版数の同期は利用者が編集中かどうかとは無関係だから。
   */
  syncSlipVersion: (tabId: string, version: number | null | undefined) => void;
  resetTabToNew: (tabId: string, operatorName?: string) => void;

  // Helpers
  getActiveTab: () => SlipTabState | undefined;
  getTab: (tabId: string) => SlipTabState | undefined;
  hasUnsavedTabs: () => boolean;
  getCustomerTabIds: (customerName: string, excludeTabId?: string) => string[];

  // Persistence
  restoreFromDraft: (data: DraftData) => void;
  /** 復元する下書きが無かった初回訪問でも「起動済み」にする（外場標签の輪詢などが initialized を待つ） */
  markInitialized: () => void;
  getDraftData: () => DraftData;

  // Prefill (常用顧客クイック開単)
  prefillCustomer: (name: string, plateNo?: string) => void;
  consumePrefill: () => PendingPrefill | null;
}

export const useSlipTabStore = create<SlipTabStore>((set, get) => {
  const defaultItemRows = readDefaultItemRows();
  const initialTab = createEmptyTab(defaultItemRows);

  return {
    tabs: [initialTab],
    splitPrintChain: [],
    defaultItemRows,
    setDefaultItemRows: value => {
      if (!isDefaultItemRows(value)) return;
      saveDefaultItemRows(value);
      set(state => ({ defaultItemRows: value, tabs: state.tabs.map(tab => {
        if (tab.id !== state.activeTabId || tab.saving || isLockedVisualState(getVisualState(tab))) return tab;
        const emptyNew = !tab.savedSlipId && !tab.items.some(itemRowHasInput);
        return { ...tab, items: emptyNew ? createEmptyItems(value)
          : padEntryItemRows(tab.items, value, tab.salePriceTaxMode ?? 'EXCL') };
      }) }));
    },
    ensureTabItemRows: (tabId, minimum) => set(state => {
      const tab = state.tabs.find(one => one.id === tabId);
      if (!tab || tab.items.length >= minimum || tab.saving || isLockedVisualState(getVisualState(tab))) return state;
      const items = padEntryItemRows(tab.items, minimum, tab.salePriceTaxMode ?? 'EXCL', false);
      return { tabs: state.tabs.map(one => (one.id === tabId ? { ...one, items } : one)) };
    }),
    activeTabId: initialTab.id,
    tabOrder: [initialTab.id],
    initialized: false,
    pendingPrefill: null,
    plateEditorValidity: {},
    setPlateEditorValidity: (tabId, editorId, valid) => set(state => {
      if (!state.tabs.some(tab => tab.id === tabId) || state.plateEditorValidity[tabId]?.[editorId] === valid) return state;
      return { plateEditorValidity: {
        ...state.plateEditorValidity,
        [tabId]: { ...state.plateEditorValidity[tabId], [editorId]: valid },
      } };
    }),
    clearPlateEditorValidity: (tabId, editorId) => set(state => {
      if (!(editorId in (state.plateEditorValidity[tabId] ?? {}))) return state;
      const editors = { ...state.plateEditorValidity[tabId] };
      delete editors[editorId];
      const validity = { ...state.plateEditorValidity };
      if (Object.keys(editors).length) validity[tabId] = editors;
      else delete validity[tabId];
      return { plateEditorValidity: validity };
    }),
    hasInvalidPlateEditor: tabId => Object.values(get().plateEditorValidity[tabId] ?? {}).includes(false),

    addTabFromDraft: (draftId, version, payloadJson, kind) => {
      // 既に同じ下書きを開いているならそこへ切り替える（二重に開いて別々に編集させない）
      const existing = get().tabs.find(t => t.serverDraftId === draftId);
      if (existing) {
        get().setActiveTab(existing.id);
        return 'switched';
      }
      let restored: Partial<SlipTabState> = {};
      try {
        const parsed = JSON.parse(payloadJson);
        restored = (parsed && parsed.tab) ? parsed.tab : {};
      } catch {
        // 壊れた下書きでも空タブとして開く（開けないより良い）
      }
      const base = createEmptyTab(get().defaultItemRows);
      const items = Array.isArray(restored.items) && restored.items.length > 0
        ? padEntryItemRows(restored.items, get().defaultItemRows, restored.salePriceTaxMode ?? 'EXCL')
        // 🔴 7 行で切らない（続き伝票・BOARD #34）。8 行目以降は 2 枚目以降の伝票になる行で、
        //    ここで捨てると下書きから開き直しただけで明細が黙って消える
        : base.items;
      const newTab: SlipTabState = {
        ...base,
        ...restored,
        id: base.id,                 // ID は必ず新規（下書き側の値を持ち込まない）
        items: items.map(item => {
          // 旧画面で理由まで入力した選択だけを引き継ぐ。
          // 通常の既定値は保存時に再取得し、旧伝票のID・監査者は持ち込まない。
          const material = taxMaterialRequest(item);
          return {
            ...item,
            priceTaxMode: priceTaxMode(item.priceTaxMode),
            itemId: undefined,
            unit: undefined,
            clientItemKey: undefined,
            taxMaterialClassification: material.taxMaterialClassification,
            taxMaterialClassificationSource: material.taxMaterialClassification ? 'MANUAL_OVERRIDE' as const : undefined,
            taxMaterialOriginalClassification: undefined,
            taxMaterialOverrideReason: material.taxMaterialOverrideReason,
            taxMaterialOverriddenBy: undefined,
            taxMaterialOverriddenAt: undefined,
          };
        }),
        // 下書きは伝票になっていないので、伝票側の紐付けは必ず空
        savedSlipId: null,
        counterPrintPages: undefined,
        counterGroupSave: undefined,
        savedItemIds: undefined,
        continuationSlips: undefined,
        savedSlipNo: null,
        savedSlipVersion: null,
        // 冪等キーも伝票保存側の紐付け（M3）— payload に残った旧キーを持ち込むと、
        // この下書きから作る新しい伝票が旧伝票に引き当てられて保存されない
        clientRequestKey: null,
        slipStatus: 'INPUTTING' as SlipStatus,
        serverDraftId: draftId,
        serverDraftVersion: version,
        // 控えの紐付けは payload の古い値を持ち込まない（別のタブの控えの行へ書き込ませない）
        serverDraftAuto: kind === 'AUTO',
        autoDraftId: null,
        autoDraftVersion: null,
        draftMoved: undefined,
        isDirty: false,
        hasError: false,
        errorMessage: '',
        saving: false,
        createdAt: Date.now(),
      };
      // 整単の税別を明細から決め直し、空行をそれに合わせる（税込の下書きで新しい行だけ税抜になるのを防ぐ）
      Object.assign(newTab, withWholeSaleTaxMode(newTab));
      set(state => ({
        tabs: [...closeInactiveSelectors(state.tabs, newTab.id), newTab],
        tabOrder: [...state.tabOrder, newTab.id],
        activeTabId: newTab.id,
      }));
      return 'new';
    },

    addTabFromTempSlip: (view) => {
      // 🔴 未転記（ISSUED）の仮一時記録だけ。転記済み・作廃から正式開単を開かない（同じ称重の 2 枚目の正式伝票を作らせない）。
      // 画面側（一覧）も同じ判断で止めるが、ここは最後の砦（呼び出し元が古い写しを渡しても開かない）
      if (!canContinueFromTemp(view)) return 'rejected';
      const existing = get().tabs.find(t => t.tempSlip?.id === view.id);
      if (existing) {
        get().setActiveTab(existing.id);
        return 'switched';
      }
      const base = createEmptyTab(get().defaultItemRows);
      const rows = tempItemsToFormItems(view.items ?? []);
      const active = get().tabs.find(t => t.id === get().activeTabId);
      const sale = view.slipType === 'SALE';
      const taxMode = sale && view.salePriceTaxMode === 'INCL' ? 'INCL' : 'EXCL';
      // 既定の行数（3/5/7）まで空行で埋め、末行に内容があれば空行を 1 つ多く残す（#550 の約定・開いた伝票と同じ）。それ以上の行はそのまま持つ（続き伝票・BOARD #34）
      const items = padEntryItemRows(rows, get().defaultItemRows, taxMode);
      const newTab: SlipTabState = {
        ...base,
        operatorName: active?.operatorName || base.operatorName,
        plateNo: view.plateNo ?? '',
        customerName: view.customerName ?? '',
        slipType: view.slipType,
        // 仕入は内税 10 固定なので税率・税区分は持ち込まない。販売だけ仮条の整単設定を引き継ぐ
        taxRate: sale && typeof view.taxRate === 'number' ? view.taxRate : undefined,
        salePriceTaxMode: taxMode,
        items,
        tempSlip: {
          id: view.id,
          label: view.tempNoLabel,
          issuedAt: view.issuedAt,
          prices: referencePrices(view.items ?? []),
        },
        isDirty: true,
      };
      set(state => ({
        tabs: [...closeInactiveSelectors(state.tabs, newTab.id), newTab],
        tabOrder: [...state.tabOrder, newTab.id],
        activeTabId: newTab.id,
      }));
      return 'new';
    },

    openFieldWorkTab: (info) => {
      const existing = get().tabs.find(t => t.fieldWork?.workId === info.workId);
      if (existing) return { tabId: existing.id, created: false };
      const base = createEmptyTab(get().defaultItemRows);
      const active = get().tabs.find(t => t.id === get().activeTabId);
      const newTab: SlipTabState = {
        ...base,
        operatorName: active?.operatorName || base.operatorName,
        plateNo: info.plate.number,
        pendingPlateRegion: info.plate.region ?? '',
        pendingPlateClass: info.plate.class ?? '',
        pendingPlateKana: info.plate.kana ?? '',
        fieldWork: { workId: info.workId, shiftId: info.shiftId, callNumber: info.callNumber, unseen: true },
        isDirty: true,
      };
      // 🔴 今開いている作業を奪わない: 新しいタブは裏に足すだけで、アクティブは切り替えない
      set(state => ({ tabs: [...state.tabs, newTab], tabOrder: [...state.tabOrder, newTab.id] }));
      return { tabId: newTab.id, created: true };
    },

    applyFieldReadings: (tabId, patches, dustRateOf, now, productOf, flashCells = true, gomiType) => {
      const tab = get().tabs.find(t => t.id === tabId);
      if (!tab || !tab.fieldWork) return { changed: false, conflicts: 0 };
      // 保存中は当てずに見送る（呼ぶ側は seen を進めず次の周で取り直す —— 進めると取り込んでいない直しまで「伝票に入った」位置になる・A #980）
      if (tab.saving) return { changed: false, conflicts: tab.fieldWork.conflicts ?? 0, skipped: true };
      // ゴミの単価が引けていなければ当てない（呼ぶ側は seen を進めず次の周で取り直す）
      if (patches.some(isFieldGarbage) && !gomiType) return { changed: false, conflicts: tab.fieldWork.conflicts ?? 0, skipped: true };
      // 品目 ⇄ ゴミに直された読取は、前の種類の行を外してから新しい種類として当てる
      const kind = migrateFieldKind(tab.items, tab.offSlipCharges, patches);
      const garbagePatches = kind.patches.filter(isFieldGarbage);
      const merged0 = mergeFieldReadings(kind.items, kind.patches.filter(p => !isFieldGarbage(p)), dustRateOf, productOf ? { productOf, slipType: tab.slipType } : undefined);
      const goods = { ...merged0, changed: merged0.changed || kind.itemsChanged };
      const merged1 = garbagePatches.length > 0 && gomiType
        ? mergeFieldGarbage(kind.lines, garbagePatches, gomiType, tab.slipType)
        : { lines: kind.lines, changed: false, conflicts: 0 };
      const garbage = { ...merged1, changed: merged1.changed || kind.linesChanged };
      const merged = { ...goods, changed: goods.changed || garbage.changed, conflicts: goods.conflicts + garbage.conflicts };
      if (!merged.changed && merged.conflicts === (tab.fieldWork.conflicts ?? 0)) return { changed: false, conflicts: merged.conflicts };
      set(state => ({
        tabs: state.tabs.map(t => t.id !== tabId ? t : {
          ...t,
          items: goods.changed ? goods.items : t.items,
          ...(garbage.changed ? { offSlipCharges: garbage.lines } : {}),
          // 金額が付いた行を合計・消費税へ反映する（PC の updateTabItem と同じ recalcTotals）
          ...(goods.changed ? recalcTotals({ ...t, items: goods.items }) : {}),
          isDirty: merged.changed ? true : t.isDirty,
          fieldWork: {
            ...t.fieldWork!, conflicts: merged.conflicts,
            ...(merged.changed ? { flashAt: now } : {}),
            ...(merged.changed && flashCells ? { changedCells: mergeChangedCells(t.fieldWork!.changedCells, merged.changedCells, now) } : {}),
          },
        }),
      }));
      return { changed: merged.changed, conflicts: merged.conflicts };
    },

    applyFieldBusy: (tabId, busy) => {
      const tab = get().tabs.find(t => t.id === tabId);
      if (!tab?.fieldWork) return;
      const before = tab.fieldWork.busy ?? [];
      const same = before.length === busy.length && before.every((b, i) => b.lineId === busy[i].lineId
        && b.until === busy[i].until && b.fence === busy[i].fence && b.readingIds.join() === busy[i].readingIds.join());
      if (same) return;
      // 外場がその行を離れた・離して取り直した（租約の世代が変わった）なら、札を押して直していた印も外す
      // （次に外場が入ったときはまた灰色にする）。判断は utils/fieldLiveRows.ts
      set(state => ({
        tabs: state.tabs.map(t => t.id !== tabId || !t.fieldWork ? t : {
          ...t,
          fieldWork: {
            ...t.fieldWork, busy: busy.length > 0 ? busy : undefined,
            overrides: liveFieldOverrides(t.fieldWork.overrides, busy),
          },
        }),
      }));
    },

    overrideFieldBusy: (tabId, clientItemKey) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId || !t.fieldWork) return t;
          // 札はいまの租約の世代に結ぶ。入力中でない行・同じ世代で押し済みの行は何もしない
          const line = busyLineOf(t.fieldWork, clientItemKey, Date.now());
          const overrides = t.fieldWork.overrides ?? [];
          if (!line || overrides.some(o => o.key === clientItemKey && o.fence === line.fence)) return t;
          return {
            ...t,
            fieldWork: { ...t.fieldWork, overrides: [...overrides.filter(o => o.key !== clientItemKey), { key: clientItemKey, fence: line.fence }] },
          };
        }),
      }));
    },

    applyFieldPlate: (tabId, previous, next, now) => {
      const tab = get().tabs.find(t => t.id === tabId);
      if (!tab?.fieldWork || tab.saving) return 'skipped';
      const current: FieldPlate = { number: tab.plateNo, region: tab.pendingPlateRegion ?? '', class: tab.pendingPlateClass ?? '', kana: tab.pendingPlateKana ?? '' };
      const pcEdited = tab.fieldWork.platePcEdited ?? [];
      if (samePlate(current, next)) {
        // 共有の車牌が PC の値へ動いた＝PC の書き戻しの戻り。ここから先は「前回の車牌」も同じ値になるので、手を入れた欄を覚えておく（裁定 176）
        const edited = [...new Set([...pcEdited, ...platePartsDiffer(previous, next)])];
        if (edited.length !== pcEdited.length) {
          set(state => ({
            tabs: state.tabs.map(t => t.id !== tabId || !t.fieldWork ? t : { ...t, fieldWork: { ...t.fieldWork, platePcEdited: edited } }),
          }));
        }
        return 'same';
      }
      if (!samePlate(current, previous) || platePartsDiffer(current, next).some(k => pcEdited.includes(k))) {
        set(state => ({
          tabs: state.tabs.map(t => t.id !== tabId || !t.fieldWork ? t : { ...t, fieldWork: { ...t.fieldWork, conflicts: (t.fieldWork.conflicts ?? 0) + 1 } }),
        }));
        return 'conflict';
      }
      set(state => ({
        tabs: state.tabs.map(t => t.id !== tabId || !t.fieldWork ? t : {
          ...t, plateNo: next.number, pendingPlateRegion: next.region, pendingPlateClass: next.class, pendingPlateKana: next.kana, isDirty: true,
          fieldWork: { ...t.fieldWork, flashAt: now },
        }),
      }));
      return 'applied';
    },

    handoverToField: (tabId, req, reply) => {
      const tab = get().tabs.find(t => t.id === tabId);
      if (!tab || fieldHandoverFaceOf(tab, { shiftId: reply.shiftId, deviceKey: '' }, true).kind !== 'ready') return false;
      set(state => ({
        tabs: state.tabs.map(t => t.id !== tabId ? t : {
          ...t,
          items: itemsAfterHandover(t.items, req, reply),
          fieldWork: { workId: reply.workId, shiftId: reply.shiftId, callNumber: reply.callNumber, origin: 'PC', handedOverAt: reply.handedOverAtMs },
          isDirty: true,
        }),
      }));
      return true;
    },

    rekeyFieldRows: (tabId, rows) => {
      const done: number[] = [];
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          const items = t.items.slice();
          for (const r of rows) {
            const cur = items[r.index];
            if (!cur || cur.clientItemKey !== r.from || cur.productId !== r.item.productId) continue;
            items[r.index] = r.item;
            done.push(r.index);
          }
          return done.length > 0 ? { ...t, items } : t;
        }),
      }));
      return done;
    },

    markFieldWorkDiscarded: (tabId, now, by) => {
      const tab = get().tabs.find(t => t.id === tabId);
      if (!tab?.fieldWork || tab.fieldWork.discardedAt !== undefined) return;
      set(state => ({
        tabs: state.tabs.map(t => t.id !== tabId || !t.fieldWork ? t : {
          ...t, fieldWork: { ...t.fieldWork, discardedAt: now, ...(by !== undefined ? { discardedBy: by } : {}) },
        }),
      }));
    },

    addTab: () => {
      const newTab = createEmptyTab(get().defaultItemRows);
      const active = get().tabs.find(t => t.id === get().activeTabId);
      if (active?.operatorName) {
        newTab.operatorName = active.operatorName;
      }
      set(state => ({
        tabs: [...closeInactiveSelectors(state.tabs, newTab.id), newTab],
        tabOrder: [...state.tabOrder, newTab.id],
        activeTabId: newTab.id,
      }));
    },

    closeTab: (tabId: string) => {
      if (counterTabNeedsRelease(tabId)) return;
      forgetClosedCounterTab(tabId);
      // そのタブの「看车牌」の答えも捨てる（残すと Map が閉じたタブ分だけ増え、同じ id が使い直されたとき前の車が戻る）
      forgetPlateLook(tabId);
      // 印刷済みをまだ外場へ伝えていないタブは、閉じた後も伝え直す（useFieldOrderTabs が拾う）
      keepFieldPrintMarks(get().tabs.filter(t => t.id === tabId), useAuthStore.getState().operatorId);
      // 続けて刷る順番からも外す（残すと次の枚へ進まない）
      if (get().splitPrintChain.some(x => x.tabId === tabId)) set(state => ({ splitPrintChain: state.splitPrintChain.filter(x => x.tabId !== tabId) }));
      set(state => {
        const remaining = state.tabs.filter(t => t.id !== tabId);
        const newOrder = state.tabOrder.filter(id => id !== tabId);
        const plateEditorValidity = { ...state.plateEditorValidity };
        delete plateEditorValidity[tabId];

        if (remaining.length === 0) {
          const fresh = createEmptyTab(get().defaultItemRows);
          return {
            tabs: [fresh],
            tabOrder: [fresh.id],
            activeTabId: fresh.id,
            plateEditorValidity,
          };
        }

        let newActiveId = state.activeTabId;
        if (state.activeTabId === tabId) {
          const oldIdx = state.tabOrder.indexOf(tabId);
          const newIdx = Math.min(oldIdx, newOrder.length - 1);
          newActiveId = newOrder[newIdx];
        }

        return {
          tabs: remaining,
          tabOrder: newOrder,
          activeTabId: newActiveId,
          plateEditorValidity,
        };
      });
    },

    setActiveTab: (tabId: string) => {
      if (!get().tabs.some(tab => tab.id === tabId) || get().activeTabId === tabId) return;
      set(state => ({
        activeTabId: tabId,
        tabs: closeInactiveSelectors(state.tabs, tabId).map(t =>
          t.id === tabId && t.fieldWork?.unseen ? { ...t, fieldWork: { ...t.fieldWork, unseen: false } } : t),
      }));
    },

    reorderTabs: (newOrder: string[]) => {
      set(state => ({ tabOrder: normalizeTabOrder(state.tabs, [...newOrder, ...state.tabOrder]) }));
    },

    closeOtherTabs: (tabId: string) => {
      if (get().tabs.some(tab => tab.id !== tabId && counterTabNeedsRelease(tab.id))) return;
      get().tabs.filter(tab => tab.id !== tabId).forEach(tab => { forgetClosedCounterTab(tab.id); forgetPlateLook(tab.id); });
      keepFieldPrintMarks(get().tabs.filter(tab => tab.id !== tabId), useAuthStore.getState().operatorId);
      set(state => ({
        tabs: state.tabs.filter(t => t.id === tabId),
        tabOrder: [tabId],
        activeTabId: tabId,
        plateEditorValidity: state.plateEditorValidity[tabId] ? { [tabId]: state.plateEditorValidity[tabId] } : {},
      }));
    },

    closeAllTabs: () => {
      if (get().tabs.some(tab => counterTabNeedsRelease(tab.id))) return;
      get().tabs.forEach(tab => { forgetClosedCounterTab(tab.id); forgetPlateLook(tab.id); });
      keepFieldPrintMarks(get().tabs, useAuthStore.getState().operatorId);
      const fresh = createEmptyTab(get().defaultItemRows);
      set({
        tabs: [fresh],
        tabOrder: [fresh.id],
        activeTabId: fresh.id,
        plateEditorValidity: {},
      });
    },

    addTabFromCopy: (data: SlipCopyData) => {
      const newTab = createEmptyTab(get().defaultItemRows);
      newTab.customerName = data.customerName;
      newTab.plateNo = data.plateNo;
      newTab.region = data.region;
      newTab.customerId = data.customerId;
      newTab.pendingPlateRegion = data.plateRegion || '';
      newTab.pendingPlateClass = data.plateClass || '';
      newTab.pendingPlateKana = data.plateKana || '';
      newTab.isDirty = true;
      const active = get().tabs.find(t => t.id === get().activeTabId);
      if (active?.operatorName) {
        newTab.operatorName = active.operatorName;
      }
      set(state => ({
        tabs: [...closeInactiveSelectors(state.tabs, newTab.id), newTab],
        tabOrder: [...state.tabOrder, newTab.id],
        activeTabId: newTab.id,
      }));
    },

    addTabFromTabCopy: (tabId: string) => {
      const src = get().tabs.find(t => t.id === tabId);
      if (!src) return false;
      const newTab = createEmptyTab(get().defaultItemRows);
      // 🔴 複製は<b>新しい未保存の伝票</b>（addTabFromSlipCopy と同じ規則）: savedSlip*・記入状態・
      //    差し引きの決定・取引日・カウンター受付は持ち越さない。品目は値だけ（itemId・快照は引き継がない）
      newTab.customerId = src.customerId;
      newTab.customerName = src.customerName;
      newTab.plateNo = src.plateNo;
      newTab.region = src.region;
      newTab.pendingPlateRegion = src.pendingPlateRegion;
      newTab.pendingPlateClass = src.pendingPlateClass;
      newTab.pendingPlateKana = src.pendingPlateKana;
      newTab.manualPlateEdit = src.manualPlateEdit;
      newTab.plateEditedUnderCustomerId = src.plateEditedUnderCustomerId;   // 複製先でも「この伝票だけ」の一行を出す
      newTab.chosenHistoryCar = src.chosenHistoryCar;   // 複製先の「完了」でも履歴の車の詳細を档案へ書かない（裁定 204）
      newTab.remarks = src.remarks;
      newTab.paymentMethod = src.paymentMethod;
      newTab.paymentMethodPicked = src.paymentMethodPicked;   // 手で押した選択は複製先でも守る（Q-20261008-18）
      newTab.slipType = src.slipType;
      newTab.isDirty = true;
      if (src.operatorName) newTab.operatorName = src.operatorName;
      const copied: SlipFormItem[] = src.items
        .filter(item => item.productName || item.grossWeight || item.netWeight || item.unitPrice || item.amount)
        .map(item => ({
          unit: item.unit ?? null,
          productId: item.productId,
          productName: item.productName,
          grossWeight: item.grossWeight,
          emptyWeight: item.emptyWeight,
          dustRate: item.dustRate,
          dustDeduction: item.dustDeduction,
          weightDeduction: item.weightDeduction,
          netWeight: item.netWeight,
          priceTaxMode: item.priceTaxMode,
          unitPrice: item.unitPrice,
          amount: item.amount,
        }));
      newTab.salePriceTaxMode = src.salePriceTaxMode;
      newTab.items = padEntryItemRows(copied, get().defaultItemRows, newTab.salePriceTaxMode ?? 'EXCL');
      Object.assign(newTab, withWholeSaleTaxMode(newTab));
      newTab.taxRate = src.taxRate;
      const totals = recalcTotals(newTab);
      newTab.totalAmount = totals.totalAmount;
      newTab.taxAmount = totals.taxAmount;
      set(state => ({
        tabs: [...closeInactiveSelectors(state.tabs, newTab.id), newTab],
        tabOrder: [...state.tabOrder, newTab.id],
        activeTabId: newTab.id,
      }));
      return true;
    },

    addTabFromSlip: (slip: Slip, opts?: { returnTo?: string | null; continuation?: Slip[] }) => {
      // 同一伝票が既にタブで開かれている場合、そのタブをアクティブにする
      const found = get().tabs.find(t => t.savedSlipId === slip.id);
      // 🔴 開いたままのタブが服务器より古い（出納帳の取消・編集に戻す・別 PC の訂正で版数が進んだ）なら、
      //    手を付けていない限り服务器の今の伝票で作り直す。切り替えるだけだと「記入済」の判子と閲覧モードが
      //    残り、直せない（大王 2026-12-20 No.105586）。手を入れたタブは従来どおり切り替えるだけ
      const stale = found != null && !found.isDirty && typeof slip.version === 'number'
        && found.savedSlipVersion != null && found.savedSlipVersion !== slip.version;
      const replaceTabId = stale ? found.id : null;
      const existing = stale ? undefined : found;
      if (existing) {
        const saleRecordState = slip.slipType === 'SALE'
          ? (slip.saleConfirmedAt ? 'confirmed' as const : 'unconfirmed' as const)
          : undefined;
        // 既存タブの車牌詳細が空で、新データに値がある場合は補完する
        const shouldFillPlate = !existing.pendingPlateRegion && !existing.pendingPlateClass && !existing.pendingPlateKana
          && !!(slip.plateRegion || slip.plateClass || slip.plateKana);
        const shouldSyncSaleState = slip.slipType === 'SALE'
          && existing.saleRecordState !== saleRecordState;
        if (shouldFillPlate || shouldSyncSaleState) {
          const updated = get().tabs.map(t => t.id === existing.id ? {
            ...t,
            ...(shouldFillPlate ? {
              pendingPlateRegion: slip.plateRegion || '',
              pendingPlateClass: slip.plateClass || '',
              pendingPlateKana: slip.plateKana || '',
              customerId: t.customerId || slip.customerId,
            } : {}),
            ...(shouldSyncSaleState ? { saleRecordState } : {}),
          } : t);
          set({ tabs: closeInactiveSelectors(updated, existing.id), activeTabId: existing.id });
        } else {
          get().setActiveTab(existing.id);
        }
        // 帰り道は<b>いま来た画面</b>のもので上書きする。既に開いていたタブへ
        // 切り替えたときも、押した人にとっては「さっきの一覧」へ帰りたいので。
        if (opts?.returnTo !== undefined) {
          set({ tabs: get().tabs.map(t => t.id === existing.id ? { ...t, returnTo: opts.returnTo } : t) });
        }
        return existing.isDirty ? 'switched-dirty' : 'switched';
      }

      const newTab = createEmptyTab(get().defaultItemRows);
      newTab.plateNo = slip.plateNo || '';
      newTab.customerName = slip.customerName || '';
      // 差し引き（扣税）: 割合は<b>この伝票の取引日</b>で引く（裁定 65-3。開いた日ではない）
      newTab.transactionDate = slip.transactionDate ? slip.transactionDate.slice(0, 10) : undefined;
      newTab.infoProvisionStatus = slip.infoProvisionStatus ?? null;
      newTab.notProvidedReason = slip.notProvidedReason ?? null;
      newTab.notProvidedNote = slip.notProvidedNote ?? null;
      newTab.deductionRate = slip.transitionalRate ?? null;
      newTab.deductionAmount = slip.deductionAmount ?? 0;
      newTab.applyTransitionalDeduction = (slip.deductionAmount ?? 0) > 0;
      // 別収費用（裁定 138〔仮番〕）: 詳細から開いたときだけ来る。来なければ undefined のまま（保存で送らない＝消さない）
      newTab.offSlipCharges = slip.offSlipCharges ? [...slip.offSlipCharges] : undefined;
      newTab.deductionLockedAt = slip.deductionLockedAt ?? null;
      newTab.customerId = slip.customerId;
      // 名義（V192〔仮番〕）: 個人名義で保存した伝票は開き直しても個人・番号違いの印は保存し直しで落とさない
      Object.assign(newTab, slipNameModeFromSaved(slip));
      newTab.loadedInvoiceNumberSuppressed = slip.invoiceNumberSuppressed ?? null;
      newTab.transactionAddress = slip.transactionAddress;
      newTab.transactionProfileChoice = slip.transactionProfileChoice;
      newTab.region = slip.region || '';
      newTab.pendingPlateRegion = slip.plateRegion || '';
      newTab.pendingPlateClass = slip.plateClass || '';
      newTab.pendingPlateKana = slip.plateKana || '';
      newTab.operatorName = slip.operatorName || '';
      newTab.remarks = slip.remarks || '';
      newTab.paymentMethod = slip.paymentMethod || 'CASH';
      newTab.paymentMethodPicked = true;   // 保存済みの付款方式は決まったもの。客を選び直しても既定値で上書きしない（Q-20261008-18）
      newTab.payLaterDueDate = slip.payLaterDueDate ?? undefined;
      newTab.slipType = slip.slipType || 'PURCHASE';
      newTab.saleRecordState = newTab.slipType === 'SALE'
        ? (slip.saleConfirmedAt ? 'confirmed' : 'unconfirmed')
        : undefined;
      newTab.returnTo = opts?.returnTo ?? null;
      newTab.savedSlipId = slip.id;
      newTab.savedItemIds = (slip.items ?? []).map(item => item.id);
      newTab.savedSlipNo = slip.slipNo;
      // 楽観ロック: 開いた時点のバージョンを保持し、更新時に送り返す
      newTab.savedSlipVersion = slip.version ?? null;
      newTab.slipStatus = slip.status as SlipStatus;
      newTab.isDirty = false;

      // 填充品目行
      const toFormItem = (item: SlipItem): SlipFormItem => {
        const form: SlipFormItem = {
        itemId: item.id,
        unit: item.unit ?? null,
        taxMaterialClassification: item.taxMaterialClassification,
        taxMaterialClassificationSource: item.taxMaterialClassificationSource,
        taxMaterialOriginalClassification: item.taxMaterialOriginalClassification,
        taxMaterialOverrideReason: item.taxMaterialOverrideReason,
        taxMaterialOverriddenBy: item.taxMaterialOverriddenBy,
        taxMaterialOverriddenAt: item.taxMaterialOverriddenAt,
        productId: item.productId,
        productName: item.productName || '',
        grossWeight: item.grossWeight ? String(item.grossWeight) : '',
        emptyWeight: item.emptyWeight ? String(item.emptyWeight) : '',
        dustRate: item.dustRate ? String(item.dustRate) : '',
        dustDeduction: item.dustDeduction ? String(item.dustDeduction) : '',
        // 保存値（0も）は当時の結果。再選択で現在の商品既定を流し込まない。
        weightDeduction: item.weightDeduction != null ? String(item.weightDeduction) : '',
        weightDeductionEdited: true,
        netWeight: item.netWeight ? String(item.netWeight) : '',
        priceTaxMode: priceTaxMode(item.priceTaxMode),
        unitPrice: item.unitPrice ? String(item.unitPrice) : '',
        amount: item.amount ? String(item.amount) : '',
        };
        // 格の大秤の出所（第 3 条〔仮番〕・V202）を画面の印へ戻す。旧い伝票は何も足さない
        return { ...form, ...scaleMarksFromSaved(item, form) };
      };
      // 続き伝票（BOARD #34）は 1 枚目の行の後ろへ紙の順に並べる（開単頁は 1 つの表）
      const continuation = opts?.continuation ?? [];
      const printPages = [slip, ...continuation].map(counterPrintPageOf);
      newTab.counterPrintPages = printPages.every(p => p != null) ? printPages : undefined;
      const mappedItems: SlipFormItem[] = [slip, ...continuation].flatMap(s => (s.items || []).map(toFormItem));
      if (continuation.length > 0) {
        newTab.continuationSlips = continuation.map((c, k) => ({
          seq: k + 2, slipId: c.id, slipNo: c.slipNo, version: c.version, status: c.status,
          counterPrintPage: counterPrintPageOf(c),
          itemIds: (c.items ?? []).map(it => it.id),
          totalAmount: c.totalAmount ?? 0, taxAmount: c.taxAmount ?? 0, deductionAmount: c.deductionAmount ?? 0,
        }));
      }
      // Restore all content; editable full orders also need one spare entry row.
      newTab.items = padEntryItemRows(mappedItems, get().defaultItemRows, newTab.salePriceTaxMode ?? 'EXCL',
        !isLockedVisualState(getVisualState(newTab)));
      Object.assign(newTab, withWholeSaleTaxMode(newTab));

      const savedRate = savedSlipTaxRate(slip);
      newTab.taxRate = savedRate;
      newTab.legacySaleInternalTax = newTab.slipType === 'SALE' && savedRate === undefined;
      if (newTab.slipType === 'SALE' && savedRate === undefined
          && typeof slip.totalAmount === 'number' && typeof slip.taxAmount === 'number') {
        // 税率を持たない SALE = V25 以前の伝票。内税で確定済みなので再計算しない
        //（外税式を当てると過去に請求した額が画面上で動く）。
        newTab.totalAmount = slip.totalAmount;
        newTab.taxAmount = slip.taxAmount;
      } else {
        const totals = recalcTotals({ ...newTab, taxRate: savedRate });
        newTab.totalAmount = totals.totalAmount;
        newTab.taxAmount = totals.taxAmount;
      }
      if ((opts?.continuation?.length ?? 0) > 0) {
        // 束の合計は後端が確定した各枚の額の和（1 枚の計算で全行を取り直さない —— 丸めが各枚で 1 回ずつ）
        const all = [slip, ...(opts?.continuation ?? [])];
        newTab.totalAmount = all.reduce((a, x) => a + (x.totalAmount ?? 0), 0);
        newTab.taxAmount = all.reduce((a, x) => a + (x.taxAmount ?? 0), 0);
      }

      if (replaceTabId) {
        // 同じ位置へ差し替える（タブの並びを動かさない）。帰り道は今回の画面のもの、無ければ元のタブのもの
        const prev = get().tabs.find(t => t.id === replaceTabId);
        if (opts?.returnTo === undefined && prev?.returnTo !== undefined) newTab.returnTo = prev.returnTo;
        set(state => ({
          tabs: closeInactiveSelectors(state.tabs.map(t => t.id === replaceTabId ? newTab : t), newTab.id),
          tabOrder: state.tabOrder.map(id => id === replaceTabId ? newTab.id : id),
          activeTabId: newTab.id,
        }));
        return 'new';
      }
      set(state => ({
        tabs: [...closeInactiveSelectors(state.tabs, newTab.id), newTab],
        tabOrder: [...state.tabOrder, newTab.id],
        activeTabId: newTab.id,
      }));
      return 'new';
    },

    addTabFromSlipCopy: (slip: Slip) => {
      const newTab = createEmptyTab(get().defaultItemRows);
      newTab.plateNo = slip.plateNo || '';
      newTab.customerName = slip.customerName || '';
      // 🔴 複製は<b>新しい伝票</b>。差し引きの決定も固まりも引き継がない（裁定 61-2）——
      //    引き継ぐと、開いた瞬間から押せない小札が付いた白紙の伝票が出来る。
      //    取引日も入れない（＝今日）ので、経過措置の割合は今日の段で引き直される。
      newTab.customerId = slip.customerId;
      newTab.region = slip.region || '';
      newTab.pendingPlateRegion = slip.plateRegion || '';
      newTab.pendingPlateClass = slip.plateClass || '';
      newTab.pendingPlateKana = slip.plateKana || '';
      newTab.remarks = slip.remarks || '';
      newTab.paymentMethod = slip.paymentMethod || 'CASH';
      newTab.paymentMethodPicked = true;   // 保存済みの付款方式は決まったもの。客を選び直しても既定値で上書きしない（Q-20261008-18）
      newTab.slipType = slip.slipType || 'PURCHASE';
      newTab.isDirty = true;
      const active = get().tabs.find(t => t.id === get().activeTabId);
      if (active?.operatorName) {
        newTab.operatorName = active.operatorName;
      }

      // 填充品目行
      const mappedItems: SlipFormItem[] = (slip.items || []).map(item => ({
        unit: item.unit ?? null,
        productId: item.productId,
        productName: item.productName || '',
        grossWeight: item.grossWeight ? String(item.grossWeight) : '',
        emptyWeight: item.emptyWeight ? String(item.emptyWeight) : '',
        dustRate: item.dustRate ? String(item.dustRate) : '',
        dustDeduction: item.dustDeduction ? String(item.dustDeduction) : '',
        weightDeduction: item.weightDeduction ? String(item.weightDeduction) : '',
        netWeight: item.netWeight ? String(item.netWeight) : '',
        priceTaxMode: priceTaxMode(item.priceTaxMode),
        unitPrice: item.unitPrice ? String(item.unitPrice) : '',
        amount: item.amount ? String(item.amount) : '',
        // 複製は新しい取引。保存時に現行の品目既定を焼き付けるため旧快照は持ち越さない。
      }));
      newTab.items = padEntryItemRows(mappedItems, get().defaultItemRows, newTab.salePriceTaxMode ?? 'EXCL');
      Object.assign(newTab, withWholeSaleTaxMode(newTab));

      // 複製は新しい伝票なので現行方式で計算する（元伝票の税率は初期値として引き継ぐ）
      newTab.taxRate = savedSlipTaxRate(slip);
      const totals = recalcTotals(newTab);
      newTab.totalAmount = totals.totalAmount;
      newTab.taxAmount = totals.taxAmount;

      set(state => ({
        tabs: [...closeInactiveSelectors(state.tabs, newTab.id), newTab],
        tabOrder: [...state.tabOrder, newTab.id],
        activeTabId: newTab.id,
      }));
    },

    setTabSalePriceTaxMode: (tabId, mode) => {
      set(state => ({ tabs: state.tabs.map(tab => tab.id !== tabId || tab.slipType !== 'SALE'
        || tab.legacySaleInternalTax ? tab : pcEdited(withTotals({ ...tab,
        salePriceTaxMode: mode, items: tab.items.map(item => ({ ...item, priceTaxMode: mode })), isDirty: true,
      }))) }));
    },

    restoreSalePriceTaxModes: (tabId, mode, rowModes) => {
      set(state => ({ tabs: state.tabs.map(tab => tab.id !== tabId || tab.slipType !== 'SALE' ? tab : withTotals({ ...tab,
        salePriceTaxMode: mode,
        items: tab.items.map((item, i) => ({ ...item, priceTaxMode: i < rowModes.length ? priceTaxMode(rowModes[i]) : mode })),
        isDirty: true,
      })) }));
    },

    updateTabField: (tabId, field, value) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          // 入力が変わったら保存失敗時のエラーは古い内容になるため消す（以下の入力系 action も同様）
          const next = { ...t, ...(field === 'customerId' && value !== t.customerId ? {transactionAddress:undefined,transactionProfileChoice:undefined} : {}), [field]: value, ...(field === 'taxRate' && typeof value === 'number' ? { legacySaleInternalTax: false } : {}), isDirty: true, hasError: false, errorMessage: '' };
          return pcEdited(touchesTotals({ [field]: value } as Partial<SlipTabState>) ? withTotals(next) : next);
        }),
      }));
    },

    updateTabFields: (tabId, fields) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          const next = { ...t, ...('customerId' in fields && fields.customerId !== t.customerId ? {transactionAddress:undefined,transactionProfileChoice:undefined} : {}), ...fields, ...(typeof fields.taxRate === 'number' ? { legacySaleInternalTax: false } : {}), isDirty: 'isDirty' in fields ? fields.isDirty! : true };
          if (fields.items && !isLockedVisualState(getVisualState(next))) {
            next.items = padEntryItemRows(fields.items, state.defaultItemRows, next.salePriceTaxMode ?? 'EXCL');
          }
          const done = touchesTotals(fields) ? withTotals(next) : next;
          // isDirty を明示して渡すのは自動の書き戻し（入力者の補完・顧客カナ・登録番号・下書き等）—— 手直しに数えない（A #1117 RETURN）
          return !('isDirty' in fields) && done.isDirty ? pcEdited(done) : done;
        }),
      }));
    },

    updateTabItem: (tabId, index, changes) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          const newItems = [...t.items];
          newItems[index] = { ...newItems[index], ...changes };
          const previous = t.items[index];
          if (!('itemId' in changes) && ((changes.productName !== undefined && changes.productName !== previous.productName)
              || ('productId' in changes && changes.productId !== previous.productId))) {
            // Replacing a product is a new item, including selecting the old product again later.
            // Its unit comes from today's master, not from the removed item's snapshot.
            newItems[index] = {
              ...newItems[index], itemId: undefined, unit: undefined, clientItemKey: undefined,
              taxMaterialClassification: changes.taxMaterialClassification,
              taxMaterialClassificationSource: changes.taxMaterialClassificationSource,
              taxMaterialOriginalClassification: changes.taxMaterialOriginalClassification,
              taxMaterialOverrideReason: changes.taxMaterialOverrideReason,
              taxMaterialOverriddenBy: changes.taxMaterialOverriddenBy,
              taxMaterialOverriddenAt: changes.taxMaterialOverriddenAt,
            };
          }
          if ('itemId' in changes && changes.itemId !== undefined
              && ![...(t.savedItemIds ?? t.items.flatMap(it => it.itemId ? [it.itemId] : [])),
                ...(t.continuationSlips ?? []).flatMap(r => r.itemIds)].includes(changes.itemId)) {
            // Undo after a row was deleted AND saved recreates content, never a dead server ID.
            newItems[index] = { ...newItems[index], itemId: undefined, unit: undefined, clientItemKey: undefined };
          }

          // 売りの控除 %（V177・大王 2026-10-24）: 重量が変わるたびに重量控除を計算し直す。
          // 手で直した行（weightDeductionEdited）・自動で入れた値から変わっている行は触らない
          const sold = newItems[index];
          if (t.slipType === 'SALE' && !sold.weightDeductionEdited && parseFloat(sold.saleDeductionRate ?? '') > 0
              && (!(parseFloat(sold.weightDeduction) > 0) || sold.weightDeduction === (sold.autoWeightDeduction ?? ''))) {
            const auto = saleDeductionText(sold.grossWeight, sold.emptyWeight, sold.saleDeductionRate);
            newItems[index] = { ...sold, weightDeduction: auto, autoWeightDeduction: auto };
          }

          // Auto-calculate
          const item = newItems[index];
          const gross = parseFloat(item.grossWeight) || 0;
          const empty = parseFloat(item.emptyWeight) || 0;
          const dustRate = parseFloat(item.dustRate) || 0;
          const weightDed = parseFloat(item.weightDeduction) || 0;
          const price = parseFloat(item.unitPrice) || 0;

          // 総重量さえあれば calculateLine に一本化する。
          // かつて price > 0 を条件にしていたため、
          //  - 負単価（逆有償）の金額が丸ごと捨てられ
          //  - 単価未入力時の正味重量が ダスト引 を含まない別式になっていた
          if (gross > 0) {
            const calc = calculateLine(gross, empty, dustRate, weightDed, price, t.slipType !== 'SALE');
            newItems[index] = {
              ...newItems[index],
              dustDeduction: calc.dustDeduction > 0 ? String(calc.dustDeduction) : '',
              netWeight: String(calc.netWeight),
              amount: price !== 0 ? String(calc.amount) : '',
            };
          } else if (isManualAmountItem(item)) {
            // 「金額のみの調整行」— 運賃・ダスト費のような控除を、重量を持たない 1 行で入れる。
            // 重量群・ダスト率・単価がすべて空で金額だけがある形は、計算からは絶対に生まれない
            // （floor(0×p) も floor(n×0) も 0 になる）ので、これを署名として扱える。
            //
            // ここで下の else に落とすと、同じ行の何かを触った次の瞬間に金額が消え、
            // 後端まで一度も届かない。**この画面で守るべきはこの 1 点** —
            // 合計・消費税は calcSlipTotals が amount を足すだけなので自動で追随する。
            newItems[index] = {
              ...newItems[index],
              dustDeduction: '',
              netWeight: '',
              // amount はそのまま（手で入れた値を計算で上書きしない）
            };
          } else {
            // 総重量なし -> 計算欄をクリア
            newItems[index] = {
              ...newItems[index],
              dustDeduction: '',
              netWeight: '',
              amount: '',
            };
          }

          if (index === t.items.length - 1 && !itemRowHasInput(previous) && itemRowHasInput(newItems[index])
              && !isLockedVisualState(getVisualState(t))) {
            newItems.push({ ...emptySlipFormItem(), priceTaxMode: t.salePriceTaxMode ?? 'EXCL' });
          }
          const totals = recalcTotals({ ...t, items: newItems });
          return pcEdited({ ...t, items: newItems, ...totals, isDirty: true, hasError: false, errorMessage: '' });
        }),
      }));
    },

    applyTabSplit: (tabId, plan) => {
      const src = get().tabs.find(t => t.id === tabId);
      if (!src || splitBlockReason(src)) return 0;
      const split: TabSplit = { base: src.split?.base ?? src.items, plan };
      const detach = detachSplitHolders(split, (src.paymentMethod ?? 'CASH') as PaymentMethod, src.slipType !== 'SALE');
      if (!detach) {
        set(state => ({ tabs: state.tabs.map(t => (t.id === tabId ? withSplit(t, split) : t)) }));
        return 0;
      }
      // 別の方／会社の枚は新しいタブへ（拆単 PR-B1）。元のタブには同じお客様の枚だけ残す
      const rows = get().defaultItemRows;
      const gen = src.splitGen ?? crypto.randomUUID();
      const born = detach.detached.map(d => {
        const tab = createEmptyTab(rows);
        tab.plateNo = src.plateNo;
        tab.region = src.region;
        tab.pendingPlateRegion = src.pendingPlateRegion;
        tab.pendingPlateClass = src.pendingPlateClass;
        tab.pendingPlateKana = src.pendingPlateKana;
        tab.slipType = src.slipType;
        tab.taxRate = src.taxRate;
        tab.salePriceTaxMode = src.salePriceTaxMode;
        tab.operatorName = src.operatorName;
        tab.paymentMethod = d.paymentMethod;
        tab.paymentMethodPicked = true;   // 分け台で決めた支払を、客を選んだときの既定で上書きしない
        tab.offSlipCharges = d.gomi ? src.offSlipCharges : undefined;
        tab.splitOrigin = { tabId, part: d.part, party: d.party, gen };
        tab.items = padEntryItemRows(d.items, rows, tab.salePriceTaxMode ?? 'EXCL');
        tab.isDirty = true;
        return { ...tab, ...recalcTotals(tab) };
      });
      set(state => {
        const tabs = state.tabs.map(t => {
          if (t.id !== tabId) return t;
          const gomi = detach.gomiStays || t.offSlipCharges === undefined ? {} : { offSlipCharges: [] };
          if (detach.keep.split) return withSplit({ ...t, ...gomi, splitGen: gen }, detach.keep.split);
          const next: SlipTabState = { ...t, ...gomi, splitGen: gen, split: undefined, items: padEntryItemRows(detach.keep.items, rows, t.salePriceTaxMode ?? 'EXCL') };
          return pcEdited({ ...next, ...recalcTotals(next), isDirty: true });
        });
        const at = state.tabOrder.indexOf(tabId);
        const ids = born.map(b => b.id);
        const tabOrder = at < 0 ? [...state.tabOrder, ...ids]
          : [...state.tabOrder.slice(0, at + 1), ...ids, ...state.tabOrder.slice(at + 1)];
        return { tabs: [...tabs, ...born], tabOrder };
      });
      return born.length;
    },

    cancelTabSplit: (tabId) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId || !t.split) return t;
          const next: SlipTabState = { ...t, split: undefined, items: t.split.base };
          return pcEdited({ ...next, ...recalcTotals(next), isDirty: true });
        }),
      }));
    },

    setSplitRelay: (tabId, relay) => {
      set(state => ({ tabs: state.tabs.map(t => (t.id === tabId ? { ...t, ...relay } : t)) }));
    },

    setSplitPrintChain: (steps) => set({ splitPrintChain: steps }),

    dropCounterSignature: (tabId) => {
      set(state => ({
        tabs: state.tabs.map(t => (t.id === tabId
          ? { ...t, counterResetAt: Date.now(), counterResetForce: true, splitSignedSession: undefined, splitHandedSession: undefined }
          : t)),
      }));
    },
    detachSplitChild: (tabId) => {
      set(state => ({
        tabs: state.tabs.map(t => (t.id === tabId
          ? { ...t, splitOrigin: undefined, splitSignedSession: undefined, splitHandedSession: undefined, splitHandoffAt: undefined }
          : t)),
      }));
    },

    previewSplitReturn: (tabId) => {
      const child = get().tabs.find(t => t.id === tabId);
      const origin = child?.splitOrigin ? get().tabs.find(t => isSplitChildOf(child, t)) : undefined;
      if (!child || !origin) return null;
      const merged = mergedSplitOrigin(origin, child, get().defaultItemRows);
      return {
        rows: splitReturnRows(origin.split?.base ?? origin.items, merged.split?.base ?? merged.items),
        totalFrom: origin.totalAmount,
        totalTo: merged.totalAmount,
      };
    },

    returnSplitToOrigin: (tabId, opts) => {
      const child = get().tabs.find(t => t.id === tabId);
      const origin = child?.splitOrigin ? get().tabs.find(t => isSplitChildOf(child, t)) : undefined;
      if (!child || !origin || splitReturnBlock(child, origin) || counterTabNeedsRelease(tabId)) return false;
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== origin.id) return t;
          const merged = opts?.asSame ? sameChildOrigin(t, child) : mergedSplitOrigin(t, child, state.defaultItemRows);
          // 🔴 署名した後で明細が変わる: その署名は使えない。受付をタブから外す合図（SlipForm・第三節 12 条）
          const relayCleared = { ...merged, splitSignedSession: undefined, splitHandedSession: undefined, splitHandoffAt: undefined };
          return opts?.dropSignature ? { ...relayCleared, counterResetAt: Date.now(), counterResetForce: true } : relayCleared;
        }),
      }));
      get().closeTab(tabId);
      get().setActiveTab(origin.id);
      return !get().getTab(tabId);
    },

    addTabItemRow: (tabId) => {
      set(state => ({
        tabs: state.tabs.map(t => t.id === tabId
          ? { ...t, items: [...t.items, { ...emptySlipFormItem(), priceTaxMode: t.salePriceTaxMode ?? 'EXCL' }] }   // 空行は入力ではない（未保存の印を点けない）
          : t),
      }));
    },

    setContinuationSlipStatus: (tabId, slipId, status, version) => {
      set(state => ({
        tabs: state.tabs.map(t => t.id !== tabId ? t : {
          ...t,
          continuationSlips: (t.continuationSlips ?? []).map(r => r.slipId !== slipId ? r
            : { ...r, status, ...(version !== undefined ? { version } : {}) }),
        }),
      }));
    },

    markContinuationSlipSaved: (tabId, ref, saved) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          const applied = applySavedItems(t.items, saved.items, saved.submittedItems, new Set(saved.rowIndexes));
          const others = (t.continuationSlips ?? []).filter(r => r.seq !== ref.seq);
          const next: SlipTabState = {
            ...t,
            items: applied.items,
            continuationSlips: [...others, ref].sort((a, b) => a.seq - b.seq),
            isDirty: t.counterGroupSave ? true : t.isDirty || !applied.complete,
          };
          return t.counterGroupSave ? { ...next, counterGroupSave: {
            complete: t.counterGroupSave.complete && applied.complete
              && t.counterGroupSave.fingerprint === counterGroupSaveFingerprint(t),
            fingerprint: counterGroupSaveFingerprint(next),
          } } : next;
        }),
      }));
    },

    finishContinuationSave: (tabId, count, first, voidedAny) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          const refs = (t.continuationSlips ?? []).filter(r => r.seq <= count);
          const all = [first, ...refs];
          const printPages = all.map(r => r.counterPrintPage);
          const complete = t.counterGroupSave
            ? t.counterGroupSave.complete && t.counterGroupSave.fingerprint === counterGroupSaveFingerprint(t)
            : !t.isDirty;
          const totalAmount = all.reduce((a, r) => a + r.totalAmount, 0);
          const preview = complete ? undefined : recalcTotals(t);
          const deductionAmount = all.reduce((a, r) => a + r.deductionAmount, 0);
          return {
            ...t,
            continuationSlips: refs,
            counterPrintPages: complete && printPages.every(p => p != null) ? printPages : undefined,
            counterGroupSave: undefined,
            isDirty: !complete,
            saving: false,
            // 🔴 ここで持つ（updateTabFields で書くと「未保存」の印が点き、保存した直後の伝票が未保存に見える）
            ...(voidedAny ? { continuationVoidCount: (t.continuationVoidCount ?? 0) + 1 } : {}),
            totalAmount: complete ? totalAmount : preview!.totalAmount,
            taxAmount: complete ? all.reduce((a, r) => a + r.taxAmount, 0) : preview!.taxAmount,
            ...(complete && deductionAmount > 0 ? { deductionAmount, totalBeforeDeduction: totalAmount + deductionAmount } : {}),
          };
        }),
      }));
    },

    clearTabItemRow: (tabId, index) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          // Remove the row and shift remaining rows up, pad empty rows at the end
          const newItems = [...t.items];
          newItems.splice(index, 1);
          while (newItems.length < 7) newItems.push({ ...emptySlipFormItem(), priceTaxMode: t.salePriceTaxMode ?? 'EXCL' });
          const totals = recalcTotals({ ...t, items: newItems });
          return pcEdited({ ...t, items: newItems, ...totals, isDirty: true, hasError: false, errorMessage: '' });
        }),
      }));
    },

    markTabSaving: (tabId, saving) => {
      set(state => ({
        tabs: state.tabs.map(t =>
          t.id === tabId ? { ...t, saving,
            ...(saving ? { items: t.items.map(item => item.clientItemKey ? item
              : { ...item, clientItemKey: generateId() }) } : {}),
          } : t
        ),
      }));
    },

    /**
     * 保存完了マーク（手動保存用）。
     * レスポンスの slipType / paymentMethod / version に加えて、
     * 後端が確定した明細の金額・合計・消費税を画面へ書き戻す。
     *
     * 書き戻しは「送信中に打ち直されなかった行」だけに適用する（applySavedItems）。
     * 1行でも打ち直されていたら（complete=false）
     *   - 合計・消費税は後端値ではなく画面の行から取り直す（表示の内訳と合計を必ず一致させる）
     *   - isDirty を落とさない（その入力はまだ後端に届いていない。保存済みに見せてはいけない）
     * items を渡さない呼び出しは従来どおり金額に触れず isDirty=false にする。
     */
    markTabSaved: (tabId, slipId, slipNo, saved) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;

          let items = t.items;
          let totalAmount = t.totalAmount;
          let taxAmount = t.taxAmount;
          const submittedHeader = saved?.submittedHeader;
          const unchanged = (fields: (keyof SlipTabState)[]) => !submittedHeader
            || fields.every(field => t[field] === submittedHeader[field]);
          const financialHeaderUnchanged = unchanged(['customerId', 'customerName', 'slipType', 'paymentMethod', 'taxRate']);
          const headerUnchanged = financialHeaderUnchanged && unchanged([
            'transactionAddress', 'transactionProfileChoice',
            'plateNo', 'operatorName', 'remarks', 'pendingPlateRegion', 'pendingPlateClass', 'pendingPlateKana',
          ]);
          let complete = headerUnchanged;

          // 画面で取り直すときは後端が解決した種別・税率で計算する
          //（SALE 解決や顧客既定の税率は保存応答で初めて分かることがある）
          const effSlipType = financialHeaderUnchanged ? saved?.slipType ?? t.slipType : t.slipType;
          const effTaxRate = financialHeaderUnchanged && typeof saved?.taxRate === 'number' ? saved.taxRate : t.taxRate;

          if (saved?.items) {
            const applied = applySavedItems(t.items, saved.items, saved.submittedItems,
              saved.rowIndexes ? new Set(saved.rowIndexes) : undefined);
            items = applied.items;
            complete = applied.complete && headerUnchanged;
            // 続き伝票では応答は 1 枚目の額だけ。束の合計は finishContinuationSave が後端の額で入れる
            if (complete && !saved.rowIndexes
                && typeof saved.totalAmount === 'number'
                && typeof saved.taxAmount === 'number') {
              totalAmount = saved.totalAmount;
              taxAmount = saved.taxAmount;
            } else {
              const local = recalcTotals({ ...t, items, slipType: effSlipType, taxRate: effTaxRate });
              totalAmount = local.totalAmount;
              taxAmount = local.taxAmount;
            }
          }

          const next: SlipTabState = {
            ...t,
            items,
            totalAmount,
            taxAmount,
            savedSlipId: slipId,
            counterPrintPages: complete && !saved?.rowIndexes && saved?.counterPrintPage
              ? [saved.counterPrintPage] : undefined,
            counterGroupSave: undefined,
            ...(saved?.items ? { savedItemIds: saved.items.map(item => item.id) } : {}),
            savedSlipNo: slipNo,
            // M3: 保存が成立したので冪等キーは役目を終える。次の新規伝票は新しいキー
            clientRequestKey: null,
            ...(saved?.version !== undefined ? { savedSlipVersion: saved.version } : {}),
            isDirty: saved?.rowIndexes ? true : !complete,
            saving: saved?.rowIndexes ? t.saving : false,
            hasError: false,
            errorMessage: '',
            autoSaveStatus: 'saved' as const,
            lastSavedAt: Date.now(),
            slipStatus: t.slipStatus === 'INPUTTING' ? 'SAVED' as SlipStatus : t.slipStatus,
            ...(financialHeaderUnchanged && saved?.slipType ? { slipType: saved.slipType } : {}),
            ...(financialHeaderUnchanged && typeof saved?.taxRate === 'number' ? { taxRate: saved.taxRate } : {}),
            ...(financialHeaderUnchanged && saved?.paymentMethod ? { paymentMethod: saved.paymentMethod } : {}),
            // 差し引きの控え（扣税）。後端が決めた値が正本なので、そのまま画面へ写す。
            // 🔴 deductionLockedAt が来たら、以後この伝票の小札は灰色（裁定 61-2）。
            ...(saved?.infoProvisionStatus !== undefined
              ? { infoProvisionStatus: saved.infoProvisionStatus } : {}),
            ...(saved?.notProvidedReason !== undefined
              ? { notProvidedReason: saved.notProvidedReason } : {}),
            ...(saved?.notProvidedNote !== undefined
              ? { notProvidedNote: saved.notProvidedNote } : {}),
            ...(saved?.transitionalRate !== undefined
              ? { deductionRate: saved.transitionalRate } : {}),
            ...(saved?.deductionAmount !== undefined && saved.deductionAmount !== null
              ? {
                  deductionAmount: saved.deductionAmount,
                  applyTransitionalDeduction: saved.deductionAmount > 0,
                  totalBeforeDeduction: (typeof saved.totalAmount === 'number'
                    ? saved.totalAmount : totalAmount) + saved.deductionAmount,
                } : {}),
            ...(saved?.deductionLockedAt !== undefined
              ? { deductionLockedAt: saved.deductionLockedAt } : {}),
            ...(saved?.transactionDate ? { transactionDate: saved.transactionDate.slice(0, 10) } : {}),
          };
          return saved?.rowIndexes ? { ...next,
            counterGroupSave: { complete, fingerprint: counterGroupSaveFingerprint(next) },
          } : next;
        }),
      }));
    },

    setDeduction: (tabId, patch) => {
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          // 🔴 固まった伝票は動かない。変えるには作廃して起こし直す（裁定 61-2）
          if (t.deductionLockedAt) return t;
          const next: SlipTabState = {
            ...t,
            ...(patch.applied !== undefined ? { applyTransitionalDeduction: patch.applied } : {}),
            ...(patch.reason !== undefined ? { notProvidedReason: patch.reason } : {}),
            ...(patch.note !== undefined ? { notProvidedNote: patch.note } : {}),
          };
          return pcEdited({ ...next, ...recalcTotals(next), isDirty: true });
        }),
      }));
    },

    markTabError: (tabId, message) => {
      set(state => ({
        tabs: state.tabs.map(t =>
          t.id === tabId ? { ...t, hasError: true, errorMessage: message, saving: false } : t
        ),
      }));
    },

    clearTabError: (tabId) => {
      set(state => ({
        tabs: state.tabs.map(t =>
          t.id === tabId ? { ...t, hasError: false, errorMessage: '' } : t
        ),
      }));
    },

    setShowProductSelector: (tabId, lineIndex) => {
      set(state => ({
        tabs: state.tabs.map(t =>
          t.id === tabId ? { ...t, showProductSelector: lineIndex } : t
        ),
      }));
    },

    patchFieldWork: (tabId, patch) => {
      const tab = get().tabs.find(t => t.id === tabId);
      if (!tab?.fieldWork) return;
      const next = { ...tab.fieldWork, ...patch };
      if ((Object.keys(patch) as (keyof FieldWorkRef)[]).every(k => tab.fieldWork![k] === next[k])) return; // 同じ値で描き直さない
      set(state => ({ tabs: state.tabs.map(t => (t.id === tabId && t.fieldWork ? { ...t, fieldWork: { ...t.fieldWork, ...patch } } : t)) }));
    },

    setSlipStatus: (tabId, status) => {
      set(state => ({
        tabs: state.tabs.map(t =>
          t.id === tabId ? { ...t, slipStatus: status } : t
        ),
      }));
    },

    setPendingConfirm: (tabId, kind) => {
      set(state => {
        const tab = state.tabs.find(t => t.id === tabId);
        if (!tab || tab.pendingConfirm === kind) return state;
        return { tabs: state.tabs.map(t => (t.id === tabId ? { ...t, pendingConfirm: kind } : t)) };
      });
    },

    requestConfirmReopen: (tabId) => {
      set(state => ({
        tabs: state.tabs.map(t => (t.id === tabId && t.pendingConfirm ? { ...t, confirmReopenAt: Date.now() } : t)),
      }));
    },

    setSaleRecordState: (tabId, saleRecordState) => {
      set(state => ({
        tabs: state.tabs.map(t =>
          t.id === tabId ? { ...t, saleRecordState } : t
        ),
      }));
    },

    setSaleRecordStateForSlip: (slipId, saleRecordState) => {
      set(state => ({
        tabs: state.tabs.map(t =>
          t.savedSlipId === slipId ? { ...t, saleRecordState } : t
        ),
      }));
    },

    /**
     * 数値でなければ何もしない。版数を返さない旧デプロイの後端に当たっても、
     * 手元の版数を null で潰さないため（null は後端で「検査しない」の意味になり、
     * 楽観ロックを黙って無効化してしまう）。
     */
    syncSlipVersion: (tabId, version) => {
      if (typeof version !== 'number') return;
      set(state => ({
        tabs: state.tabs.map(t =>
          t.id === tabId ? { ...t, savedSlipVersion: version } : t
        ),
      }));
    },

    resetTabToNew: (tabId, operatorName) => {
      // 次の客へ使い直す: 前の車の「看车牌」の答えを持ち越さない（#1933 A 審 R1）
      forgetPlateLook(tabId);
      set(state => ({
        tabs: state.tabs.map(t => {
          if (t.id !== tabId) return t;
          const fresh = createEmptyTab(get().defaultItemRows);
          return {
            ...fresh,
            id: t.id,            // 同じタブIDを維持
            operatorName: operatorName || t.operatorName,
            createdAt: Date.now(),
            counterResetAt: Date.now(),   // 前の客の受付をタブから放す合図（SlipForm）
            counterResetForce: undefined,
            splitSignedSession: undefined,
            splitHandedSession: undefined,
            splitHandoffAt: undefined,
          };
        }),
      }));
    },

    getActiveTab: () => {
      const state = get();
      return state.tabs.find(t => t.id === state.activeTabId);
    },

    getTab: (tabId) => {
      return get().tabs.find(t => t.id === tabId);
    },

    hasUnsavedTabs: () => {
      return get().tabs.some(t => t.isDirty);
    },

    getCustomerTabIds: (customerName, excludeTabId) => {
      return get().tabs
        .filter(t => t.customerName === customerName && t.id !== excludeTabId && customerName !== '')
        .map(t => t.id);
    },

    markInitialized: () => { if (!get().initialized) set({ initialized: true }); },

    restoreFromDraft: (data: DraftData) => {
      if (data.tabs.length === 0) return;
      // Keep every restored row and the current minimum, never truncate old drafts.
      const fixedTabs = data.tabs.map(t => ({
        ...t,
        savedSlipNo: t.savedSlipNo ?? null,
        // 旧ドラフト互換: 楽観ロック導入前のドラフトには version が無い
        savedSlipVersion: t.savedSlipVersion ?? null,
        // 旧ドラフト互換: サーバー下書き(V18)導入前のドラフトには紐付けが無い
        serverDraftId: t.serverDraftId ?? null,
        serverDraftVersion: t.serverDraftVersion ?? null,
        autoSaveStatus: t.autoSaveStatus ?? 'idle' as const,
        lastSavedAt: t.lastSavedAt ?? null,
        // 旧ドラフト互換: paymentMethod / slipType が無い場合は既定値
        paymentMethod: t.paymentMethod ?? 'CASH',
        slipType: t.slipType ?? 'PURCHASE',
        // 旧キャッシュの保存済販売だけがV25以前の内税。新規の税率省略とは区別する。
        legacySaleInternalTax: t.legacySaleInternalTax
          ?? (t.slipType === 'SALE' && t.savedSlipId != null && t.taxRate === undefined),
        slipStatus: (t as SlipTabState).slipStatus ?? (t.savedSlipId ? 'SAVED' as SlipStatus : 'INPUTTING' as SlipStatus),
        items: padEntryItemRows(t.items, get().defaultItemRows, t.salePriceTaxMode ?? 'EXCL', !isLockedVisualState(getVisualState(t))),
      })).map(tab => ({ ...tab, items: tab.items.map(item => ({ ...item, priceTaxMode: priceTaxMode(item.priceTaxMode) })) }));
      // 丸ごと差し替えず、いま開いているタブと併合する。
      // 取引履歴の 編集/コピー は「タブを足してから /new-slip へ移る」ので、
      // 初回訪問ではこの復元が足したばかりのタブを無音で消していた。
      const merged = mergeDraftIntoTabs({
        draftTabs: fixedTabs,
        draftActiveTabId: data.activeTabId,
        currentTabs: get().tabs,
        currentActiveTabId: get().activeTabId,
        draftTabOrder: data.tabOrder,
        currentTabOrder: get().tabOrder,
      });
      set({
        tabs: merged.tabs,
        tabOrder: merged.tabOrder,
        activeTabId: merged.activeTabId,
        initialized: true,
      });
    },

    getDraftData: (): DraftData => {
      const state = get();
      // 全タブを保存する。かつて dirty のタブだけを保存していたため、
      // リロード時に restoreFromDraft が tabs 配列を丸ごと差し替えて
      // 保存済み・空のタブが消え、activeTabId が消えたタブを指して
      // フォーム領域が空白になることがあった。
      return {
        tabs: state.tabs,
        tabOrder: state.tabOrder,
        activeTabId: state.activeTabId,
        savedAt: Date.now(),
      };
    },

    prefillCustomer: (name: string, plateNo?: string) => {
      set({ pendingPrefill: { customerName: name, plateNo } });
    },

    consumePrefill: () => {
      const prefill = get().pendingPrefill;
      if (prefill) set({ pendingPrefill: null });
      return prefill;
    },
  };
});
