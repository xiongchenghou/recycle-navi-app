import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { productApi } from '../../api/products';
import { slipApi } from '../../api/slips';
import { uiPrefsApi } from '../../api/uiPrefs';
import { salesInspectionApi, type InspectionBuyerTerms, type InspectionLock, type InspectionReceivable, type InspectionSheet, type InspectionSlip, type HistoryEvent, type SaleOriginalLink, type SalesPeriodParams } from '../../api/salesRecords';
import type { Product } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import { formatYen } from '../../utils/money';
import { salePaymentKeys } from '../../utils/salePayment';
import { salesSlipHref } from '../../utils/salesRecords';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import {
  LEDGER_FILTERS, RECEIVABLES_BATCH, chunksOf, paymentOutcomeUncertain, buyerSummaries, describeChanges, ledgerCounts, ledgerFilterHit, ledgerPill, ledgerRestSum, ledgerRow, nextOpenKey, paymentSpread,
  sortLedgerRows, type BuyerSummary, type LedgerChange, type LedgerFilter, type LedgerPayment, type LedgerPillKind, type LedgerRow,
} from '../../utils/saleLedger';
import { newClientRequestId } from '../../utils/tempSlip';
import { historyLines } from '../../utils/saleLedgerHistory';
import { originalsBySlip, replaceLinks } from '../../utils/saleLedgerOriginals';
import { groupTaxNotice, taxAckTargets, type TaxNotice } from '../../utils/saleLedgerTaxNotice';
import { jstToday } from '../../utils/transitionalDeduction';
import BuyerTermsTable from './BuyerTermsTable';
import { excelSaleLedgerApi, type ExcelLedgerScreen } from '../../api/excelSaleLedger';
import { excelChipOf, excelGhostGroups, excelGhostOpensReview, excelGroupIndex, excelUnknownBuyerDates, excelReceivedText, excelSlotState, type ExcelChipKind, type ExcelSlotState } from '../../utils/excelSaleLedger';
import { ExcelChip, ExcelDrawerSection, ExcelGhostRow, ExcelReviewPanel, type ExcelAct } from './ExcelLedger';
import { printReconHtml, reconBuyers, reconChecklistHtml, reconPages, reconPrintTitle, reconPrintedAt, reconScopeText } from '../../utils/saleLedgerReconPrint';
import { BuyerCards, BuyerPaymentDialog, LedgerPaymentSection, ReallocDialog, TermsDialog, type BuyerSync, type PaymentCarry, type ReallocKeys, type ShortChoiceRef } from './SalesLedgerPayment';
import { LedgerOriginals, OriginalMark, type LedgerOriginalsHandle } from './SalesLedgerOriginals';
import { LedgerDocumentDialog } from './SalesLedgerDocuments';
import {
  MAX_LINES, baselineLines, baselineNet, checkable, computeLine, computeSlipTotals, dateOf, deductionSuggestion, editable,
  fromSlipItems, groupKey, groupSlips, lastPrice, looksLikeFivePercent, newLineKey, parseNumberInput, saveBlock, setNet, slipState,
  statementFor, statementMatch, tidy, toRequestLines, withDeduction, type DraftLine, type SaveBlock, type SlipGroup, type SlipState,
} from '../../utils/saleInspection';
import {
  INSPECTION_ACTIONS, INSPECTION_LABEL_KEY, INSPECTION_PREF_KEY, assignInspectionCombo, emptyInspectionBindings,
  inspectionActionFor, parseInspectionBindings, serializeInspectionBindings, type InspectionActionId, type InspectionBindings,
} from '../../utils/salesInspectionShortcuts';
import { comboFromEvent, rejectionOf } from '../../utils/orderShortcuts';
import { dueTitleKey } from '../../utils/saleLedger';
import {
  ledgerHitView, ledgerSearchHits, ledgerSearchKey, ledgerSearchParams, samePlate, searchableOf,
  type LedgerHitView, type LedgerSearch, type LedgerSearchHit,
} from '../../utils/saleLedgerSearch';
import { useDeductionTendency } from '../../hooks/useDeductionTendency';
import { useBuyerDeductionTendency } from '../../hooks/useBuyerDeductionTendency';
import { dayAfter, lineRatePercent, tendencyHint, tendencyMessage, tendencyProducts, type TendencyLoad } from '../../utils/saleDeductionTendency';
import Modal from '../ui/Modal';
import Skeleton from '../ui/Skeleton';

/** 画面を離れる前に作廃の確認窓を開く（頁の ConfirmDialog を使い回す） */
export interface InspectionVoidTarget { slipId: number; slipNo: number | null; customerName: string | null; transactionDate: string; lineCount: number }

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'blocked' | 'error' | 'conflict';
interface Entry {
  slip: InspectionSlip;
  lines: DraftLine[];
  save: SaveState;
  block: SaveBlock | null;
  error: string;
  /** 最初の保存の前の明細（写しが無い伝票に、後端と同じ写しを画面でも持たせる） */
  original: InspectionSlip['items'];
}
type Cols = 'lite' | 'full';
const COLS_KEY = 'sales-inspection-cols-v1';
const GROUP_PAGE = 60;
/** 抽屉の層（Escape は最前面のときだけ閉じる） */
const DRAWER_LAYER = 'sales-ledger-drawer';
const SAVE_DELAY = 700;
/**
 * 商品の候補。表は月の切替・作廃のたびに作り直すので、そのたびに /products を取らない（第 2 便・検収の指摘 ③）。
 * 失敗したら覚えない（次に開いた時に取り直す）。
 */
const PRODUCTS_TTL = 5 * 60_000;
let productsCache: { at: number; list: Promise<Product[]> } | null = null;
function loadProducts(): Promise<Product[]> {
  if (productsCache && Date.now() - productsCache.at < PRODUCTS_TTL) return productsCache.list;
  const list = productApi.getAll().then(r => r.data);
  productsCache = { at: Date.now(), list };
  list.catch(() => { if (productsCache?.list === list) productsCache = null; });
  return list;
}
/** 試験だけが使う（前の試験の候補を持ち越さない） */
export function resetProductsCacheForTest() { productsCache = null; }
/**
 * 買主ごとの入金の請求の鍵。表（部品）が月替え・作廃で建て直されても、頁を読み直しても残す
 * ＝立ったか分からない入金を新しい鍵で二重に送らない（Codex P1 #1551・A #1551 意見 ①）。置き場は utils/salePayment
 */
const PAY_KEYS = salePaymentKeys;
/** 表が外れた後も走っている保存。載せ直した表の読み込みはこれを待つ（古い版数を読んで次の保存が 409 にならないように） */
const savesInFlight = new Set<Promise<unknown>>();
/** 後端にもう無い明細 ID を外す（消して保存した行を元に戻す・送っている間に戻した、のどちらでも新しい行として送る） */
const withLiveIds = (lines: DraftLine[], live: ReadonlySet<number | null | undefined>) =>
  lines.map(l => (l.itemId != null && !live.has(l.itemId) ? { ...l, itemId: null } : l));

/** 写しが無い伝票の「直す前」（後端が最初の保存で作る写しと同じ形） */
const originalBaseline = (items: InspectionSlip['items']) => JSON.stringify(items.map(it => ({ itemId: it.id, lineNo: it.lineNo, productName: it.productName,
  grossWeight: it.grossWeight, emptyWeight: it.emptyWeight, dustDeduction: it.dustDeduction, weightDeduction: it.weightDeduction,
  netWeight: it.netWeight, unitPrice: it.unitPrice, priceTaxMode: it.priceTaxMode, amount: it.amount, unit: it.unit })));

/** 経緯の読み直しを待つ間（自動保存 700ms が続く間は読まない） */
const HISTORY_REFRESH_MS = 1500;
const num = (v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? '' : v.toLocaleString('ja-JP', { maximumFractionDigits: digits });
const btn = 'inline-flex min-h-[32px] items-center justify-center whitespace-nowrap rounded-md border px-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40';
const cellInput = 'h-8 w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 text-right text-sm tabular-nums text-content hover:border-line focus:border-blue-600 focus:bg-surface-input focus:outline-none read-only:hover:border-transparent read-only:focus:bg-transparent';

/**
 * 重量引の下の 1 行「この買主・品名：いつも x%（n 回・最大 y%）」（裁定 282〔仮番〕）。席は常に 20px（読み込み中・空でも同じ高さ・111）。
 * 右端を重量引の欄にそろえ、左の欄（総重量・空車・重量）の下の空きへ伸ばす。参考だけ —— 何も入れない・何も止めない（124）。
 */
function TendencyLine({ load, name, rate, onRetry }: { load: TendencyLoad | null; name: string; rate: number | null; onRetry: () => void }) {
  const { t } = useI18n();
  const msg = tendencyMessage(tendencyHint(load, name, rate));
  const text = msg ? t(msg.key, msg.params) : '';
  const title = msg ? [text, msg.detail ? t(msg.detail.key, msg.detail.params) : '', msg.excluded > 0 ? t('salesInspection.tendency.excluded', { count: msg.excluded }) : '']
    .filter(Boolean).join('\n') : undefined;
  return <div className="relative h-5" data-testid="sales-tendency-slot">
    {msg && <span data-testid="sales-tendency" data-warn={msg.warn || undefined} title={title}
      className={`absolute right-0 top-0 flex h-5 max-w-[22rem] items-center gap-1 whitespace-nowrap text-[11px] leading-5 ${msg.warn ? 'font-semibold accent-amber' : 'text-content-tertiary'}`}>
      <span className="truncate">{msg.warn ? '▲ ' : ''}{text}</span>
      {load?.status === 'error' && <button type="button" onClick={onRetry} className="shrink-0 rounded border border-line px-1 text-[11px] leading-4 text-content-secondary hover:bg-surface-hover">{t('salesInspection.tendency.retry')}</button>}
    </span>}
  </div>;
}

/** 数の欄。打っている間は文字のまま持ち、Enter・離れた時に読む。読めなければ赤枠にして値は変えない */
function NumCell({ value, onCommit, onEnter, readOnly, label, className = '', digits = 1, title, testId, autoFocusMark }: {
  value: number | null; onCommit: (v: number | null) => void;
  /** Enter を押したとき（値が変わらなくても呼ぶ・変わったときは onCommit の後） */
  onEnter?: (v: number | null) => void;
  readOnly?: boolean; label: string; className?: string; digits?: number; title?: string; testId?: string;
  /** 抽屉を開いた時にここへカーソルを置く */
  autoFocusMark?: boolean;
}) {
  const { t } = useI18n();
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const commit = (byEnter: boolean) => {
    if (text == null) { if (byEnter && !readOnly) onEnter?.(value); return; }
    const parsed = parseNumberInput(text);
    if (parsed.value === undefined) { setBad(true); return; }
    setBad(false); setText(null);
    if (parsed.expression && parsed.value != null) toast(t('salesInspection.expression', { text: text.trim(), value: num(parsed.value, 2) }), { id: 'inspection-expr' });
    if (parsed.value !== value) onCommit(parsed.value);
    if (byEnter) onEnter?.(parsed.value);
  };
  return <input aria-label={label} data-testid={testId} data-autofocus={autoFocusMark || undefined} inputMode="decimal" readOnly={readOnly} title={bad ? t('salesInspection.badNumber') : title}
    className={`${cellInput} ${bad ? '!border-red-600' : ''} ${className}`}
    value={text ?? num(value, digits)}
    onFocus={() => { if (!readOnly) setText(value == null ? '' : String(value)); }}
    onChange={e => setText(e.target.value)}
    onBlur={() => commit(false)}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      // 打ち直した値を捨てる Escape はここで止める。何も打っていなければ抽屉へ通す（開いた直後の 1 回で閉じられる）
      if (e.key === 'Escape' && text != null && text !== (value == null ? '' : String(value))) { e.stopPropagation(); setText(null); setBad(false); (e.target as HTMLInputElement).blur(); }
    }} />;
}

/** 品名の欄。打つと商品の候補が下に浮く（表は動かさない）。マスタに無い名前もそのまま入る */
function NameCell({ value, products, onCommit, readOnly, label, sub }: {
  value: string; products: Product[]; onCommit: (name: string, product: Product | null) => void; readOnly?: boolean; label: string; sub?: boolean;
}) {
  const { t } = useI18n();
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const q = (text ?? '').trim();
  const options = useMemo(() => {
    if (text == null) return [];
    const list = q ? products.filter(p => p.name.includes(q)) : products;
    return list.slice(0, 8);
  }, [products, q, text]);
  const pick = (name: string) => {
    setText(null);
    const product = products.find(p => p.name === name.trim()) ?? null;
    if (name.trim() !== value) onCommit(name.trim(), product);
  };
  return <div className="relative min-w-0">
    <input aria-label={label} readOnly={readOnly} placeholder={readOnly ? '' : t('salesInspection.namePlaceholder')}
      className={`${cellInput} !text-left ${sub ? 'pl-4' : ''}`} value={text ?? value}
      onFocus={() => { if (!readOnly) { setText(value); setActive(0); } }}
      onChange={e => { setText(e.target.value); setActive(0); }}
      onBlur={() => { if (text != null) pick(text); }}
      onKeyDown={e => {
        if (text == null) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, options.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); pick(options[active] && q !== options[active].name && options.length > 0 && !products.some(p => p.name === q) ? options[active].name : text); }
        else if (e.key === 'Escape') { e.stopPropagation(); setText(null); (e.target as HTMLInputElement).blur(); }
      }} />
    {sub && <span aria-hidden className="pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 text-xs text-content-tertiary">└</span>}
    {text != null && options.length > 0 && <ul role="listbox" className="absolute left-0 top-full z-30 mt-1 max-h-72 w-60 overflow-auto rounded-lg border border-line bg-surface-card py-1 shadow-lg">
      {options.map((p, i) => <li key={p.id} role="option" aria-selected={i === active}
        className={`cursor-pointer px-3 py-1.5 text-sm ${i === active ? 'bg-blue-600 text-white' : 'text-content hover:bg-surface-hover'}`}
        onMouseDown={e => { e.preventDefault(); pick(p.name); }}>{p.name}</li>)}
    </ul>}
  </div>;
}

/** 検索の結果を頁へ返す（頁の検索欄の見出しが件数を言う）。failed＝読めなかった（0 件とは言わない） */
export interface LedgerSearchInfo { key: string; shown: number; truncated: boolean; more?: number; failed?: boolean }

/** 頁頭の Excel の席へ渡す中身（裁定 307〔仮番〕）。席は頁が描き、押した時の動きは handle で表へ返す */
export interface ExcelSlotInfo { state: ExcelSlotState; at: string; count: number | null }
export interface ExcelSlotHandle { retry: () => void; open: () => void }

export default function SalesInspectionSheet({ period, customerId, productName, search = null, onSearchInfo, onVoid, onChanged, shortcutsOpen = false, onShortcutsClose, onPageAction, onExcelInfo, excelHandleRef }: {
  period: SalesPeriodParams;
  customerId: number | null;
  productName: string | null;
  /** 検索（第 3 便 F）。在れば期間を見ずに全期間から探し、当たった仕切だけを並べる。頁は検索が変わるたびに key で作り直す */
  search?: LedgerSearch | null;
  onSearchInfo?: (info: LedgerSearchInfo) => void;
  onVoid: (target: InspectionVoidTarget) => void;
  /** 合計が動いたとき（頁の集計を取り直す） */
  onChanged: () => void;
  /** 快捷键の設定窓（開く釦は頁の「その他」にある） */
  shortcutsOpen?: boolean;
  onShortcutsClose?: () => void;
  /** 頁が持つ操作（集計・CSV・検索欄へ）。快捷键から呼ぶ（裁定 234） */
  onPageAction?: (id: 'stats' | 'csv' | 'search') => void;
  onExcelInfo?: (info: ExcelSlotInfo) => void;
  excelHandleRef?: { current: ExcelSlotHandle | null };
}) {
  const { t } = useI18n();
  const operatorName = useAuthStore(s => s.operatorName);
  const [sheet, setSheet] = useState<InspectionSheet | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<Map<number, Entry>>(new Map());
  const entriesRef = useRef(entries); entriesRef.current = entries;
  const [statements, setStatements] = useState<Map<string, number | null>>(new Map());
  /** 生きている仕切書の原本と伝票の結び。null＝分からない（旧い後端）。抽屉が読むたびに、その仕切の分だけ差し替える */
  const [origLinks, setOrigLinks] = useState<SaleOriginalLink[] | null>(null);
  /** 原本を取り込んだ・取り下げた回数（経緯を読み直す合図） */
  const [origRev, setOrigRev] = useState(0);
  const originalsRef = useRef<LedgerOriginalsHandle>(null);
  /** 売上明細書の窓を開いている仕切（抽屉が別の仕切へ移ったら閉じる） */
  const [docFor, setDocFor] = useState<string | null>(null);
  /** この画面で「分かった、直す」を押した仕切（組 × 税理士資料の版）。記録の送信に失敗しても押した事実は残す */
  const [taxPressed, setTaxPressed] = useState<ReadonlySet<string>>(() => new Set());
  /**
   * 検索に当たった仕切（組の key → 当たった所）。読んだ時に 1 度だけ決める ——
   * 開いて直している間に合計が変わっても、その行を一覧から消さない（押した所以外を動かさない・111）
   */
  const [searchHits, setSearchHits] = useState<Map<string, LedgerSearchHit[]> | null>(null);
  /** 後端が返した組の数・当たった組の数（上限で切ったときの「他 n 件」） */
  const [searchMeta, setSearchMeta] = useState<{ groups: number; hitGroups: number; truncated: boolean } | null>(null);
  const searchInfoRef = useRef(onSearchInfo); searchInfoRef.current = onSearchInfo;
  const [armed, setArmed] = useState<string | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [cols, setCols] = useState<Cols>(() => { try { return localStorage.getItem(COLS_KEY) === 'full' ? 'full' : 'lite'; } catch { return 'lite'; } });
  const [filter, setFilter] = useState<LedgerFilter>('all');
  /** 仕切書ごと（一覧）か買主ごと（札）か */
  const [view, setView] = useState<'rows' | 'buyers'>('rows');
  /** 一覧をこの買主だけに絞る（買主の札の「仕切を見る」） */
  const [onlyBuyer, setOnlyBuyer] = useState<number | null>(null);
  const [termsFor, setTermsFor] = useState<{ customerId: number; customerName: string } | null>(null);
  /** 支払条件を一表で揃える窓（線主 11-20・第 4 便③） */
  const [termsTableOpen, setTermsTableOpen] = useState(false);
  const [payFor, setPayFor] = useState<number | null>(null);
  const payFocusRef = useRef<(() => void) | null>(null);
  // 少なく入った差額の 2 釦（261③）の快捷键の入口。買主の窓が開いていればそちら、無ければ抽屉の ③
  const shortDrawerRef: ShortChoiceRef = useRef(null);
  const shortDialogRef: ShortChoiceRef = useRef(null);
  /** 「充て先を直す」窓を開いている入金（線主 11-16） */
  const [reallocFor, setReallocFor] = useState<{ paymentId: number; customerId: number; customerName: string } | null>(null);
  const shortReallocRef: ShortChoiceRef = useRef(null);
  const reallocKeysRef = useRef<ReallocKeys | null>(null);
  /** 買主を間違えて取り消した入金の額・日・方法。正しい買主の入金欄へ入れておき、入金が立ったら捨てる */
  const [carry, setCarry] = useState<PaymentCarry | null>(null);
  const carryFor = (customerId: number | null) => (carry && customerId != null && carry.fromCustomerId !== customerId ? carry : undefined);
  const [groupLimit, setGroupLimit] = useState(GROUP_PAGE);
  const [undoStack, setUndoStack] = useState<{ slipId: number; lines: DraftLine[]; label: string }[]>([]);
  /** 開いている仕切（組の key） */
  const [drawer, setDrawer] = useState<string | null>(null);
  /** 一覧で最後に触った仕切（快捷键の「開く」「次へ」の起点） */
  const rowFocusRef = useRef<string | null>(null);
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const [bindings, setBindings] = useState<InspectionBindings>(emptyInspectionBindings);
  const focusRef = useRef<{ slipId: number; lineKey: string | null } | null>(null);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  /** いま後端へ送っている伝票（保存中の表示とは別に持つ。打ち直すと表示は「未保存」へ戻るので、表示では在途を判断できない） */
  const inflight = useRef(new Set<number>());
  const doSaveRef = useRef<(slipId: number) => void>(() => {});
  const mounted = useRef(true);
  // 載せ直し（StrictMode の付け外し）で true へ戻す。戻さないと読み込みの結果を捨て、骨組みのまま止まる（11-10 実測）
  useEffect(() => {
    mounted.current = true;
    const pending = timers.current;
    // 外れる時（絞り込み・月の切替・頁移動）は予約していた保存をその場で送る。捨てると打った値が黙って消える
    return () => { mounted.current = false; for (const [id, tm] of pending) { clearTimeout(tm); doSaveRef.current(id); } pending.clear(); };
  }, []);
  // 送っていない・送っている途中で窓を閉じようとしたら止める
  useEffect(() => {
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (timers.current.size === 0 && inflight.current.size === 0) return;
      ev.preventDefault(); ev.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
  useEffect(() => { try { localStorage.setItem(COLS_KEY, cols); } catch { /* 好みが残らないだけ */ } }, [cols]);

  // 検索の範囲（選んでいる買主・品目）。探している間だけ後端へ渡す —— 期間の一覧では今までどおり前端で絞る（読み直さない）
  // 検索中は期間を読まない（全期間）。年度・月を替えても同じ検索を読み直さない —— 読み直すと「元に戻す」の履歴が消える
  const sheetPeriod = search ? null : period;
  const scopeCustomerId = search ? customerId : null;
  const scopeProductName = search ? productName : null;
  const searchScope = useMemo(() => ({ customerId: scopeCustomerId, productName: scopeProductName }), [scopeCustomerId, scopeProductName]);
  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    try {
      if (savesInFlight.size > 0) await Promise.allSettled([...savesInFlight]);
      const found = search ? await salesInspectionApi.search(ledgerSearchParams(search, searchScope)) : null;
      const res = found ?? (sheetPeriod ? await salesInspectionApi.sheet(sheetPeriod) : null);
      if (!res) return;
      if (!mounted.current) return;
      const map = new Map<number, Entry>();
      for (const s of res.data.slips) map.set(s.slipId, { slip: s, lines: fromSlipItems(s.items), save: 'idle', block: null, error: '', original: s.items });
      const st = new Map<string, number | null>();
      const loaded = groupSlips(res.data.slips);
      for (const g of loaded) st.set(g.key, statementFor(res.data.statements, g.date, g.customerId));
      if (search && found) {
        const hits = new Map<string, LedgerSearchHit[]>();
        for (const g of loaded) { const h = ledgerSearchHits(searchableOf(g, st.get(g.key) ?? null), search); if (h.length > 0) hits.set(g.key, h); }
        setSearchHits(hits);
        setSearchMeta({ groups: loaded.length, hitGroups: Number(found.data.hitGroups ?? loaded.length), truncated: found.data.truncated === true });
      }
      setSheet(res.data); setEntries(map); setStatements(st); setOrigLinks(res.data.originalLinks ?? null); setUndoStack([]); setArmed(null);
    } catch (error) {
      if (mounted.current) {
        setLoadError(getApiErrorMessage(error, t('salesInspection.loadFailed')));
        // 読めなかったことを頁へ伝える（「0 件」とも「探しています…」とも言わせない）
        if (search) searchInfoRef.current?.({ key: ledgerSearchKey(search, searchScope), shown: 0, truncated: false, failed: true });
      }
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [sheetPeriod, search, searchScope, t]);
  useEffect(() => { void load(); }, [load]);

  // ===== Excel 売鉄記録との照合（裁定 307〔仮番〕）。表とは別に読む —— 読めなくても表は使える（宁可记错也不挡营业） =====
  const [excel, setExcel] = useState<ExcelLedgerScreen | null>(null);
  const [excelLoading, setExcelLoading] = useState(true);
  const [excelFailed, setExcelFailed] = useState(false);
  const [excelReviewOpen, setExcelReviewOpen] = useState(false);
  const periodJson = JSON.stringify(period);
  const loadExcel = useCallback(async () => {
    setExcelLoading(true);
    try {
      const res = await excelSaleLedgerApi.screen(JSON.parse(periodJson) as SalesPeriodParams);
      if (!mounted.current) return;
      setExcel(res.data); setExcelFailed(false);
    } catch {
      if (mounted.current) setExcelFailed(true);
    } finally {
      if (mounted.current) setExcelLoading(false);
    }
  }, [periodJson]);
  useEffect(() => { void loadExcel(); }, [loadExcel]);
  const excelToday = jstToday();
  const excelState = excelSlotState(excel, excelLoading, excelFailed, excelToday);
  const excelAt = excelReceivedText(excel?.lastReceived?.at, excelToday);
  const excelCount = excel && !excelFailed ? excel.reviewCount : null;
  const excelInfoRef = useRef(onExcelInfo); excelInfoRef.current = onExcelInfo;
  useEffect(() => { excelInfoRef.current?.({ state: excelState, at: excelAt, count: excelCount }); }, [excelState, excelAt, excelCount]);
  useEffect(() => {
    if (!excelHandleRef) return undefined;
    excelHandleRef.current = { retry: () => { void loadExcel(); }, open: () => setExcelReviewOpen(true) };
    return () => { excelHandleRef.current = null; };
  }, [excelHandleRef, loadExcel]);
  useEffect(() => { loadProducts().then(list => { if (mounted.current) setProducts(list); }).catch(() => { /* 候補が出ないだけ・品名は手で打てる */ }); }, []);
  useEffect(() => { uiPrefsApi.get(INSPECTION_PREF_KEY).then(v => { if (mounted.current) setBindings(parseInspectionBindings(v)); }).catch(() => { /* 未設定のまま */ }); }, []);

  // その場で計算して ref も同時に進める（updater の中で計算すると、続けて呼んだ 2 回目が古い行を読む・保存の「もう一度」を取りこぼす）
  const patchEntry = useCallback((slipId: number, fn: (e: Entry) => Entry) => {
    const prev = entriesRef.current;
    const cur = prev.get(slipId);
    if (!cur) return;
    const next = new Map(prev); next.set(slipId, fn(cur));
    entriesRef.current = next;
    setEntries(next);
  }, []);
  const undoRef = useRef(undoStack); undoRef.current = undoStack;

  /** 売掛金・直せない印・買主の条件だけ読み直して差し替える（行・保存の状態・元に戻すには触らない） */
  const refreshReceivables = useCallback(async (slipIds: number[]): Promise<boolean> => {
    const ids = [...new Set(slipIds)];
    if (ids.length === 0) return true;
    try {
      // 後端は一度に 500 枚まで（年度で見ると 1 人の買主で超える）。分けて読み、全部読めてから差し替える（Codex P2 #1550）
      const receivables: Record<string, InspectionReceivable | null> = {};
      const locks: Record<string, InspectionLock> = {};
      const freshById = new Map<number, InspectionBuyerTerms>();
      for (const chunk of chunksOf(ids, RECEIVABLES_BATCH)) {
        const res = await salesInspectionApi.receivables(chunk);
        Object.assign(receivables, res.data.receivables);
        Object.assign(locks, res.data.locks ?? {});
        for (const b of res.data.buyers ?? []) freshById.set(b.customerId, b);
      }
      if (!mounted.current) return true;
      for (const id of ids) {
        const key = String(id);
        if (!(key in receivables)) continue;
        patchEntry(id, e => ({ ...e, slip: { ...e.slip, receivable: receivables[key],
          lock: key in locks ? locks[key] : e.slip.lock } }));
      }
      const fresh = [...freshById.values()];
      if (fresh.length > 0) {
        setSheet(prev => (prev ? { ...prev, buyers: [
          ...(prev.buyers ?? []).filter(b => !fresh.some(f => f.customerId === b.customerId)), ...fresh] } : prev));
      }
      return true;
    } catch {
      // 売掛金の欄が古いまま残るだけ（保存・入金そのものは済んでいる）。入金の欄は送った額を空にしてあるので同じ額で 2 本目は立たない
      return false;
    }
  }, [patchEntry]);

  // ===== 自動保存 =====
  const schedule = useCallback((slipId: number) => {
    const old = timers.current.get(slipId); if (old) clearTimeout(old);
    timers.current.set(slipId, setTimeout(() => { timers.current.delete(slipId); doSaveRef.current(slipId); }, SAVE_DELAY));
  }, []);

  const doSave = useCallback(async (slipId: number) => {
    const entry = entriesRef.current.get(slipId);
    // 同じ伝票は 1 本ずつ（在途中に 2 本目を同じ版数で出すと 409）。返った時に今の行と比べ、違えばもう一度送る
    if (!entry || inflight.current.has(slipId)) return;
    const block = saveBlock(entry.lines);
    if (block) { patchEntry(slipId, e => ({ ...e, save: 'blocked', block })); return; }
    if (entry.slip.version == null) return;
    const sent = JSON.stringify(toRequestLines(entry.lines));
    patchEntry(slipId, e => ({ ...e, save: 'saving', block: null, error: '' }));
    inflight.current.add(slipId);
    const req = salesInspectionApi.correct(slipId, { version: entry.slip.version, items: toRequestLines(entry.lines) });
    savesInFlight.add(req);
    let again = false;
    try {
      const res = await req;
      // 表が外れていても版数は進める（外れる時に送った保存の続きを、外れた後でも正しい版数で送るため）
      const dto = res.data;
      patchEntry(slipId, e => {
        const unchanged = JSON.stringify(toRequestLines(e.lines)) === sent;
        const baselineJson = e.slip.baselineJson ?? originalBaseline(e.original);
        const slip = { ...e.slip, version: dto.version, totalAmount: dto.totalAmount, taxAmount: dto.taxAmount, items: dto.items ?? e.slip.items, baselineJson };
        // 行の key は変えない（変えると打っている途中の欄が作り直されてカーソルが飛ぶ）。後端の id だけを位置で渡す。
        // 送ったときと今の行が同じ数で並んでいるときだけ渡す（送っている間に足し引きされたら次の保存で付く）
        const ids = (dto.items ?? []).map(it => it.id);
        const ordered = tidy(e.lines);
        const sentCount = (JSON.parse(sent) as unknown[]).length;
        const lines = ordered.length === sentCount
          ? ordered.map((l, i) => (ids[i] != null && l.itemId !== ids[i] ? { ...l, itemId: ids[i] } : l))
          : withLiveIds(ordered, new Set(ids));
        if (unchanged) return { ...e, slip, lines, save: 'saved' };
        again = true; // 送っている間にまた打った: もう一度保存する
        return { ...e, slip, lines, save: 'pending' };
      });
      onChanged();
      // 直した額で売掛金と入金予定日が引き直されている（後端 correctSaleRecord）。欄だけ取り直す
      if (!again && mounted.current) void refreshReceivables([slipId]);
    } catch (error) {
      if (mounted.current) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        patchEntry(slipId, e => ({ ...e, save: status === 409 ? 'conflict' : 'error', error: getApiErrorMessage(error, t('salesInspection.saveFailed')) }));
      }
    } finally {
      inflight.current.delete(slipId);
      savesInFlight.delete(req);
    }
    if (again) { if (mounted.current) schedule(slipId); else doSaveRef.current(slipId); }
  }, [onChanged, patchEntry, refreshReceivables, schedule, t]);
  doSaveRef.current = (slipId: number) => { void doSave(slipId); };

  /** 行を変える（元に戻すへ積む・保存を予約） */
  const edit = useCallback((slipId: number, label: string, fn: (lines: DraftLine[]) => DraftLine[]) => {
    const entry = entriesRef.current.get(slipId);
    if (!entry) return;
    const next = tidy(fn(entry.lines));
    if (JSON.stringify(next) === JSON.stringify(entry.lines)) return;
    undoRef.current = [...undoRef.current.slice(-59), { slipId, lines: entry.lines, label: `No.${entry.slip.slipNo ?? slipId} ${label}` }];
    setUndoStack(undoRef.current);
    patchEntry(slipId, e => ({ ...e, lines: next, save: 'pending', block: saveBlock(next) }));
    schedule(slipId);
  }, [patchEntry, schedule]);

  const undo = useCallback(() => {
    const last = undoRef.current[undoRef.current.length - 1];
    if (!last) return;
    const entry = entriesRef.current.get(last.slipId);
    if (!entry || !editable(slipState(entry.slip, entry.lines))) { toast.error(t('salesInspection.undoLocked')); return; }
    undoRef.current = undoRef.current.slice(0, -1);
    setUndoStack(undoRef.current);
    // 戻す先の行の ID は今の行（同じ key）から取り、無い行は後端にまだ在る ID だけ残す（消して保存した行は新しい行になる）
    const curIds = new Map(entry.lines.map(l => [l.key, l.itemId]));
    const restored = withLiveIds(last.lines.map(l => {
      const cur = curIds.get(l.key);
      return cur != null && cur !== l.itemId ? { ...l, itemId: cur } : l;
    }), new Set(entry.slip.items.map(it => it.id)));
    patchEntry(last.slipId, e => ({ ...e, lines: restored, save: 'pending', block: saveBlock(restored) }));
    schedule(last.slipId);
    toast(t('salesInspection.undone', { what: last.label }), { id: 'inspection-undo' });
  }, [patchEntry, schedule, t]);

  const updateLine = (slipId: number, key: string, label: string, fn: (l: DraftLine, lines: DraftLine[]) => DraftLine) =>
    edit(slipId, label, lines => lines.map(l => (l.key === key ? fn(l, lines) : l)));

  const allSlips = useMemo(() => [...entries.values()].map(e => e.slip), [entries]);

  const onName = (entry: Entry, l: DraftLine, name: string, product: Product | null) => {
    let note: string | null = null;
    updateLine(entry.slip.slipId, l.key, t('salesInspection.change.name'), cur => {
      const next = { ...cur, name, productId: product?.id ?? null };
      if (cur.price == null && name) {
        const p = lastPrice(allSlips, entry.slip, name, cur.mode);
        if (p != null) { next.price = p; note = t('salesInspection.lastPriceNote', { name, price: num(p, 2) }); }
      }
      return next;
    });
    if (note) toast(note, { id: 'inspection-last-price' });
  };

  const onPrice = (entry: Entry, l: DraftLine, v: number | null) => {
    updateLine(entry.slip.slipId, l.key, t('salesInspection.change.price'), cur => ({ ...cur, price: v }));
    if (v == null || !l.name) return;
    // 同じ日・同じ買主の同じ品名で単価が違う行があれば、揃えるかを一言で聞く
    const group = groupSlips(allSlips).find(g => g.slips.some(s => s.slipId === entry.slip.slipId));
    const peers = (group?.slips ?? []).filter(s => s.slipId !== entry.slip.slipId).flatMap(s => {
      const e = entriesRef.current.get(s.slipId);
      if (!e || !editable(slipState(e.slip, e.lines))) return [];
      return e.lines.filter(x => x.name === l.name && x.mode === l.mode && x.price !== v).map(x => ({ slipId: s.slipId, key: x.key }));
    });
    if (peers.length > 0) toast(t('salesInspection.peerOffer', { name: l.name, count: peers.length }), {
      id: 'inspection-peers',
      action: { label: t('salesInspection.peerApply', { price: num(v, 2) }), onClick: () => {
        // 伝票ごとに 1 回で書く（同じ伝票の 2 行を別々に書くと、後の 1 回が先の 1 回を古い行で上書きする）
        for (const slipId of new Set(peers.map(p => p.slipId))) {
          const keys = new Set(peers.filter(p => p.slipId === slipId).map(p => p.key));
          edit(slipId, t('salesInspection.change.price'), lines => lines.map(x => (keys.has(x.key) ? { ...x, price: v } : x)));
        }
      } },
    });
  };

  const addLine = (entry: Entry, splitOf: DraftLine | null) => {
    if (entry.lines.length >= MAX_LINES) { toast.error(t('salesInspection.tooMany', { max: MAX_LINES })); return; }
    const mode = (splitOf ?? entry.lines[0])?.mode ?? 'EXCL';
    const line: DraftLine = { key: newLineKey(), itemId: null, productId: null, name: '', gross: null, empty: null, w: null,
      dustRate: 0, ded: 0, price: null, mode, splitOf: splitOf?.key ?? null };
    edit(entry.slip.slipId, t(splitOf ? 'salesInspection.change.split' : 'salesInspection.change.add'), lines => [...lines, line]);
  };

  const removeLine = (entry: Entry, l: DraftLine) => {
    if (entry.lines.length <= 1) { toast.error(t('salesInspection.lastLine')); return; }
    if (entry.lines.some(x => x.splitOf === l.key)) { toast.error(t('salesInspection.removeChildrenFirst')); return; }
    edit(entry.slip.slipId, t('salesInspection.change.remove', { name: l.name || '—' }), lines => lines.filter(x => x.key !== l.key));
  };

  const setMode = (entry: Entry, mode: 'EXCL' | 'INCL') =>
    edit(entry.slip.slipId, t('salesInspection.change.mode'), lines => lines.map(l => ({ ...l, mode })));

  const pendingIn = (ids: number[]) => ids.some(id => {
    const e = entriesRef.current.get(id);
    return !!e && (e.save === 'pending' || e.save === 'saving' || timers.current.has(id) || inflight.current.has(id));
  });
  /** 画面の値がまだ DB に無い（保存の失敗・衝突・品名や単価が無くて止めた）。確認すると DB の古い値を確認済にしてしまう */
  const unsavedIn = (ids: number[]) => ids.some(id => {
    const e = entriesRef.current.get(id);
    return !!e && (e.save === 'error' || e.save === 'conflict' || e.save === 'blocked');
  });

  const check = async (slipIds: number[], opts: { auto?: boolean } = {}) => {
    const targets = slipIds.map(id => entriesRef.current.get(id)).filter((e): e is Entry => !!e && checkable(slipState(e.slip, e.lines)));
    if (targets.length === 0) return;
    if (pendingIn(targets.map(e => e.slip.slipId))) { toast(t('salesInspection.waitSaving'), { id: 'inspection-wait' }); return; }
    if (unsavedIn(targets.map(e => e.slip.slipId))) { toast.error(t('salesInspection.unsavedCannotCheck'), { id: 'inspection-wait' }); return; }
    const ids = targets.map(e => e.slip.slipId);
    setBusy(b => new Set([...b, ...ids]));
    try {
      await salesInspectionApi.check(targets.map(e => ({ slipId: e.slip.slipId, version: e.slip.version ?? 0 })));
      const at = new Date().toISOString();
      for (const id of ids) patchEntry(id, e => ({ ...e, slip: { ...e.slip, checkedAt: at, checkedBy: operatorName ?? null } }));
      if (opts.auto) {
        // 仕切書と 1 円も違わず自動で確定した。押した覚えのない確定なので、その場で戻せるようにする
        toast.success(t('saleLedger.autoChecked', { count: ids.length }), { id: 'inspection-checked',
          action: { label: t('saleLedger.undoCheck'), onClick: () => { for (const id of ids) void uncheck(id); } } });
      } else {
        toast.success(t('salesInspection.checked', { count: ids.length }), { id: 'inspection-checked' });
      }
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('salesInspection.checkFailed')));
    } finally {
      if (mounted.current) setBusy(b => { const n = new Set(b); ids.forEach(id => n.delete(id)); return n; });
    }
  };

  const uncheck = async (slipId: number) => {
    setBusy(b => new Set([...b, slipId]));
    try {
      await salesInspectionApi.uncheck(slipId);
      patchEntry(slipId, e => ({ ...e, slip: { ...e.slip, checkedAt: null, checkedBy: null } }));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('salesInspection.uncheckFailed')));
    } finally {
      if (mounted.current) setBusy(b => { const n = new Set(b); n.delete(slipId); return n; });
    }
  };

  const confirmSale = async (slipId: number) => {
    setBusy(b => new Set([...b, slipId]));
    try {
      const res = await slipApi.confirmSaleRecord(slipId);
      if (res.data.status === 'CREATED' || res.data.status === 'ALREADY_CONFIRMED') {
        patchEntry(slipId, e => ({ ...e, slip: { ...e.slip, inSales: true, version: res.data.version ?? e.slip.version } }));
        onChanged();
        // 売上に入れると売掛金（派生出荷）が立つ。入金の欄がその場で使えるよう取り直す
        void refreshReceivables([slipId]);
      } else {
        toast.error(res.data.message || t('salesInspection.confirmSaleFailed'));
      }
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('salesInspection.confirmSaleFailed')));
    } finally {
      if (mounted.current) setBusy(b => { const n = new Set(b); n.delete(slipId); return n; });
    }
  };

  // ===== 組と絞り込み =====
  const groups = useMemo(() => groupSlips(allSlips), [allSlips]);
  const groupByKey = useMemo(() => new Map(groups.map(g => [g.key, g])), [groups]);
  // 税理士資料を作ってある月の仕切（第 3 便 B・裁定 261）。判断は utils/saleLedgerTaxNotice だけが持つ
  const taxReports = sheet?.taxReports;
  const taxNotices = useMemo(() => new Map(groups.map(g => [g.key, groupTaxNotice(g, taxReports, taxPressed)])), [groups, taxPressed, taxReports]);
  /** まだ聞いていない伝票。明細・「売上に入れる」・作廃は、上の帯で 1 度「分かった、直す」を押してから（確定・仕切書合計・入金・原本・明細書は止めない） */
  const taxHeld = useMemo(() => {
    const ids = new Set<number>();
    for (const g of groups) if (taxNotices.get(g.key)?.kind === 'ask') for (const s of g.slips) if (s.taxNotice != null) ids.add(s.slipId);
    return ids;
  }, [groups, taxNotices]);
  const ackTax = async (g: SlipGroup, notice: TaxNotice) => {
    if (notice.kind !== 'ask') return;
    // 先に開ける。記録の返事を待たせず、記録に失敗しても直すのは止めない（宁可记错，也不能挡营业）
    setTaxPressed(cur => new Set(cur).add(notice.ackKey));
    // 押した釦は同じ席で消える。釦にカーソルが在ったときだけ抽屉の中へ戻す（body へ落ちると次の Tab が頁の先頭へ飛ぶ。
    // 快捷键で押したときは、いま居る欄から動かさない）
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.dataset.testid === 'sales-ledger-tax-ack') {
      const box = active.closest<HTMLElement>('[data-testid="sales-ledger-drawer"]');
      (box?.querySelector<HTMLElement>('[data-autofocus]') ?? box)?.focus({ preventScroll: true });
    }
    try {
      await salesInspectionApi.taxAck(taxAckTargets(g.slips));
      if (mounted.current) setOrigRev(n => n + 1); // 経緯に「確認」の行が増えた
    } catch {
      toast.error(t('saleLedger.tax.ackFailed'), { id: 'ledger-tax' });
    }
  };
  const linesOf = useCallback((id: number) => entries.get(id)?.lines, [entries]);
  // 起点（11-01）より前の未照合は「旧・未照合」で、どの数にも入れない（第 2 便の口径）。今日は入金の期日超過を見るため
  const ledgerStart = sheet?.ledgerStart ?? '';
  const today = jstToday();
  const originalsOf = useMemo(() => (origLinks == null ? null : originalsBySlip(origLinks)), [origLinks]);
  const ctx = useMemo(() => ({ ledgerStart, today, originalsBySlip: originalsOf }), [ledgerStart, originalsOf, today]);
  // 表が原本の結びを持っていたときだけ差し替える（分からないまま 1 仕切だけ入れると、ほかの仕切が「原本なし」に見える）
  const onOriginalLinks = useCallback((ids: number[], links: SaleOriginalLink[]) => setOrigLinks(cur => (cur == null ? cur : replaceLinks(cur, ids, links))), []);
  const onOriginalChanged = useCallback(() => setOrigRev(n => n + 1), []);
  // 検索中に並べる組は後端が決める（返ってきた組は全部並べる）。前端の判断は「どこを黄色にするか」だけ ——
  // 前端の読みが後端と 1 円でも食い違ったときに、見つかった仕切を黙って落とさないため。直している最中に行が消えることも無い（111）
  const rows = useMemo(() => groups
    .filter(g => customerId == null || g.customerId === customerId)
    .filter(g => !productName || g.slips.some(s => (entries.get(s.slipId)?.lines ?? []).some(l => l.name === productName)))
    .map(g => ledgerRow(g, linesOf, statements.get(g.key) ?? null, ctx)), [ctx, customerId, entries, groups, linesOf, productName, statements]);
  // 検索の件数を頁へ（一覧に並べた仕切の数。上限で切ったときは、並べていない組の数も）
  const foundCount = rows.length;
  useEffect(() => {
    if (!search || !searchMeta) return;
    searchInfoRef.current?.({ key: ledgerSearchKey(search, searchScope), shown: foundCount, truncated: searchMeta.truncated, more: Math.max(0, searchMeta.hitGroups - searchMeta.groups) });
  }, [foundCount, search, searchMeta, searchScope]);
  const counts = useMemo(() => ledgerCounts(rows), [rows]);
  const restSum = useMemo(() => ledgerRestSum(rows), [rows]);
  const shownRows = useMemo(() => sortLedgerRows(rows.filter(r => ledgerFilterHit(r, filter) && (onlyBuyer == null || r.customerId === onlyBuyer)), filter), [filter, onlyBuyer, rows]);
  // Excel の札は期間の照合を読めたときだけ言う（検索中は期間の外も並ぶので言わない）
  const excelIdx = useMemo(() => (excel && !search ? excelGroupIndex(excel.groups) : null), [excel, search]);
  const excelStart = excel?.ledgerStart ?? ledgerStart;
  const excelUnknownDates = useMemo(() => (excel ? excelUnknownBuyerDates(excel.groups) : undefined), [excel]);
  const excelKindOf = (date: string, key: string): ExcelChipKind | null => (excelIdx ? excelChipOf(excelIdx.get(key), date, excelStart, excelUnknownDates) : null);
  // Excel にだけ在る組（買主が分からない・伝票が無い）は、全部を見ているときだけ縞の行で混ぜる（日付の新しい順）
  const excelGhosts = useMemo(() => (excel && !search && filter === 'all' && onlyBuyer == null && customerId == null && !productName
    ? excelGhostGroups(excel.groups, new Set(groups.map(g => g.key))) : []), [customerId, excel, filter, groups, onlyBuyer, productName, search]);
  const buyers = useMemo(() => buyerSummaries(rows), [rows]);
  const termsOf = useCallback((id: number) => sheet?.buyers?.find(b => b.customerId === id), [sheet]);

  // ===== 照合リスト（第 4 便④・草稿 WWLZrVbKbrqgD2eZRigaeV）=====
  // 画面の「入金待ち」と同じ行（買主で絞っていればその買主だけ）。押したら残を読み直してから刷る＝紙はいつも押した時の数
  const reconRows = useMemo(() => rows.filter(r => ledgerFilterHit(r, 'payWait') && (onlyBuyer == null || r.customerId === onlyBuyer)), [rows, onlyBuyer]);
  const [recon, setRecon] = useState<'idle' | 'reading' | 'ready'>('idle');
  const reconBusy = useRef(false);
  // 押した時点の範囲（買主の絞りと、読み直した伝票）。読み直しの間に絞りを外しても、読み直していない買主の古い残を載せない（Codex P2 #1791）
  const reconAsked = useRef<{ onlyBuyer: number | null; slipIds: Set<number> } | null>(null);
  const startRecon = async () => {
    if (reconBusy.current) return;
    if (reconRows.length === 0) { toast.info(t('saleLedger.recon.none'), { id: 'ledger-recon' }); return; }
    const slipIds = reconRows.flatMap(r => r.slipIds);
    reconAsked.current = { onlyBuyer, slipIds: new Set(slipIds) };
    reconBusy.current = true; setRecon('reading');
    const ok = await refreshReceivables(slipIds);
    if (!mounted.current) return;
    if (!ok) { reconBusy.current = false; setRecon('idle'); toast.error(t('saleLedger.recon.failed'), { id: 'ledger-recon' }); return; }
    setRecon('ready');
  };
  // 読み直した残で行が組み直された後の描画で刷る（読み直す前の古い残を紙に載せない）
  useEffect(() => {
    if (recon !== 'ready') return;
    reconBusy.current = false; setRecon('idle');
    const asked = reconAsked.current;
    reconAsked.current = null;
    if (!asked) return;
    const buyers = reconBuyers(rows.filter(r => r.slipIds.some(id => asked.slipIds.has(id))), termsOf, asked.onlyBuyer);
    if (buyers.length === 0) { toast.info(t('saleLedger.recon.none'), { id: 'ledger-recon' }); return; }
    const now = new Date();
    const printedAt = reconPrintedAt(now);
    const title = reconPrintTitle(printedAt.slice(0, 10));
    const scope = reconScopeText(period, customerId != null || !!productName || asked.onlyBuyer != null, search != null);
    printReconHtml(reconChecklistHtml(reconPages(buyers), printedAt, scope, title), title)
      .catch(() => toast.error(t('saleLedger.recon.printFailed'), { id: 'ledger-recon' }));
  }, [recon, rows, termsOf, period, customerId, productName, search, t]);
  /** 行の「差」が何を直したか（品名ごと）。写しが無い伝票は最初に読んだ明細と比べる */
  const changesOf = useCallback((slipIds: number[]): LedgerChange[] => slipIds.flatMap(id => {
    const e = entries.get(id);
    if (!e) return [];
    return describeChanges(e.slip.baselineJson ?? originalBaseline(e.original), e.lines);
  }), [entries]);
  const changeText = (list: LedgerChange[]) => list.map(c => ('kg' in c
    ? t(`saleLedger.change.${c.kind}`, { name: c.name, kg: num(c.kg) })
    : t(`saleLedger.change.${c.kind}`, { name: c.name, from: num(c.from, c.kind === 'price' ? 2 : 1), to: num(c.to, c.kind === 'price' ? 2 : 1) }))).join(t('saleLedger.changeSep'));

  /**
   * 入金・取消の前に、予約している保存を出し切って<b>最後まで</b>待つ（在途の保存が返ってから「もう一度」を予約し直すので、
   * 1 回待つだけでは足りない）。返り値 false＝送る伝票にまだ DB へ入っていない値がある（失敗・衝突・品名や単価が無くて止めた）。
   * そのときは入金を送らない —— 残は DB の古い額で、画面の額と食い違う。
   */
  const flushSaves = async (slipIds: number[], mode: 'pay' | 'void' | 'doc' = 'pay'): Promise<boolean> => {
    flushEditing();
    // 押した時点でまだ DB に入っていない伝票。ここで保存すると残（売掛金）が変わり得るのに、押した側は古い額・古い伝票の並びを
    // 握ったまま送ってしまう（Codex P2）。保存したら残を取り直して止め、新しい額を見てもう一度押してもらう
    const flushedTargets = slipIds.filter(id => timers.current.has(id) || inflight.current.has(id) || entriesRef.current.get(id)?.save === 'pending');
    for (let round = 0; round < 50; round += 1) {
      for (const [id, tm] of timers.current) { clearTimeout(tm); timers.current.delete(id); doSaveRef.current(id); }
      await new Promise(r => setTimeout(r, 0));
      if (savesInFlight.size === 0 && timers.current.size === 0 && inflight.current.size === 0) break;
      await Promise.allSettled([...savesInFlight]);
    }
    if (pendingIn(slipIds) || unsavedIn(slipIds)) {
      // 明細書は DB の数字で作る。保存できていない明細が在るまま作ると、画面と違う数字の紙になる
      toast.error(t(mode === 'doc' ? 'saleLedger.doc.unsaved' : 'saleLedger.pay.unsaved'), { id: mode === 'doc' ? 'ledger-doc' : 'ledger-pay' });
      return false;
    }
    // 取消は額を打たないので止めない（「額を確かめて」は入金の話・A 11-11）。残は取消の後に取り直す
    if (flushedTargets.length > 0 && mode === 'pay') {
      await refreshReceivables(slipIds);
      toast(t('saleLedger.pay.savedFirst'), { id: 'ledger-pay' });
      return false;
    }
    return true;
  };
  /**
   * 入金・取消・条件の後は、その買主の伝票の売掛金の欄だけ差し替える（表を取り直すと、ほかの組の未保存の入力と「元に戻す」が消える）。
   * 組ではなく買主ごと取り直す —— 買主の窓で入れた入金は組を跨いで充たるので、1 組の抽屉で取り消すと別の組の残も戻る。
   */
  const afterPayment = (slipIds: number[]) => { onChanged(); return refreshReceivables(slipIds); };
  /**
   * Excel の照合で押した操作（買主を結ぶ・Excel の値にする・手入力を残す・削除の扱い・別ファイル）。
   * 伝票が後端で書き換わるので、打ちかけを先に送り、送れたら表と照合を読み直す（元に戻すの履歴はここで切れる）。
   */
  const excelAct: ExcelAct = async send => {
    if (!(await flushSaves([...entriesRef.current.keys()], 'doc'))) return false;
    try {
      await send();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('saleExcel.panel.failed')), { id: 'sales-excel-act' });
      return false;
    }
    onChanged();
    void load(); void loadExcel();
    return true;
  };
  // 買主カードから入金した後: 残を読み直し終わるまでその買主の「入金を記録」を塞ぎ、読めなければ「残を読み直す」に差し替える。
  // 対話框は閉じて作り直すので防重の sendingRef は残らない。古い残のまま 2 本目を立てさせないのはここだけ（Codex P2）
  const [buyerSync, setBuyerSync] = useState<Map<number, BuyerSync>>(() => new Map());
  // 返事の届かなかった入金が残っていれば、残を読む前に立ったかを後端に確かめて鍵を捨てる（Codex P1 #1552）。
  // 確かめられなければ鍵も錠も残す（stale）＝次の入金はこの答えが出るまで押せない・押せたら必ず新しい鍵
  const settlePending = async (customerId: number): Promise<boolean> => {
    const key = PAY_KEYS.get(customerId);
    if (!key) return true;
    try {
      const { data } = await salesInspectionApi.settlePaymentRequest(key);
      if (PAY_KEYS.get(customerId) === key) PAY_KEYS.delete(customerId);
      if (data.recorded) {
        // 立っていた: 開いたままの入金窓を閉じる（打った額のまま押し直すと新しい鍵で本当に 2 本目が立つ・Codex P1 #1554）。
        // 抽屉の入金欄は残の読み直しで入金額が変わると key ごと作り直されて空になる
        setPayFor(cur => (cur === customerId ? null : cur));
        onChanged();
        toast.success(t('saleLedger.pay.settledRecorded'), { id: 'ledger-pay' });
      }
      return true;
    } catch {
      return false;
    }
  };
  const resyncBuyer = (customerId: number) => {
    setBuyerSync(m => new Map(m).set(customerId, 'syncing'));
    return settlePending(customerId).then(ok => ok ? refreshReceivables(slipIdsOfBuyer(customerId)) : false).then(ok => {
      if (!mounted.current) return;
      setBuyerSync(m => { const next = new Map(m); if (ok) next.delete(customerId); else next.set(customerId, 'stale'); return next; });
    });
  };
  // 入金の入口（買主カードの対話框・抽屉の第 3 段）は全部この錠を共有する。送り始めで掛け、送れずに終われば外す（Codex P1 ×2）
  // 請求の鍵は買主ごとに宿主が持つ（Codex P1 #1550）。送って立ったか分からない（返事なし・5xx）ときは鍵を残し、
  // 錠を掛けたまま settlePending で後端に確かめてから捨てる。残った鍵を次の入金へ付けない（同じ額・同じ日の 2 本目を
  // 1 本目の再送と取り違えて黙って落とすため・Codex P1 #1552）。立った（成功）・断られた（4xx）は確かめずに捨てる
  // 鍵は部品の外（模块）に置く: 月を替える・作廃で表が建て直されても、確かめていない鍵は消えない（Codex P1 #1551）
  const payKeyOf = (customerId: number) => {
    let key = PAY_KEYS.get(customerId);
    if (!key) { key = newClientRequestId(); PAY_KEYS.set(customerId, key); }
    return key;
  };
  const paymentSending = (customerId: number) => (on: boolean, error?: unknown) => {
    if (on) { setBuyerSync(m => new Map(m).set(customerId, 'syncing')); return; }
    if (error !== undefined) {
      // 失敗したら錠は外さずに残を読み直す（立っていたら新しい残が出る）。立ったか分からなければ鍵も残す
      if (!paymentOutcomeUncertain(error)) PAY_KEYS.delete(customerId);
      void resyncBuyer(customerId);
      return;
    }
    PAY_KEYS.delete(customerId);  // 送る前に止めた（保存待ちが出し切れない等）：何も送っていない
    setBuyerSync(m => { const next = new Map(m); if (next.get(customerId) === 'syncing') next.delete(customerId); return next; });
  };
  const paymentDone = (customerId: number) => { PAY_KEYS.delete(customerId); };
  // 買主の入金窓を開く入口は全部ここを通す（買主カード・快捷键・Codex P1 #1549）: 送信中は開かない・読み直し失敗は読み直すだけ
  const openBuyerPayment = (customerId: number) => {
    const sync = buyerSync.get(customerId);
    if (sync === 'syncing') { toast(t('saleLedger.pay.syncing'), { id: 'ledger-pay' }); return; }
    if (sync === 'stale') { void resyncBuyer(customerId); return; }
    setPayFor(customerId);
  };
  const slipIdsOfBuyer = (customerId: number) => allSlips.filter(s => s.customerId === customerId).map(s => s.slipId);
  // 表を建て直した時（月替え・作廃）に確かめていない鍵が残っていれば、その買主を錠で塞いで確かめる
  const buyerSyncRef = useRef(buyerSync); buyerSyncRef.current = buyerSync;
  const resyncRef = useRef(resyncBuyer); resyncRef.current = resyncBuyer;
  useEffect(() => {
    for (const customerId of PAY_KEYS.keys()) {
      if (buyerSyncRef.current.has(customerId) || !allSlips.some(s => s.customerId === customerId)) continue;
      void resyncRef.current(customerId);
    }
  }, [allSlips]);

  const groupTotal = (g: SlipGroup) => g.slips.reduce((a, s) => {
    const e = entries.get(s.slipId);
    return a + (e ? computeSlipTotals(e.lines, s.taxRate).total : 0);
  }, 0);

  const statementsRef = useRef(statements); statementsRef.current = statements;
  const armedRef = useRef(armed); armedRef.current = armed;
  const onStatement = async (g: SlipGroup, v: number | null, byEnter: boolean) => {
    if (g.customerId == null) return;
    const before = statementsRef.current.get(g.key) ?? null;
    if (v !== before) {
      // Enter で値を変えると onCommit と onEnter が続けて来る。ref を先に進めて 2 回目は書かない
      statementsRef.current = new Map(statementsRef.current).set(g.key, v);
      setStatements(statementsRef.current);
      armedRef.current = null; setArmed(null);
      try {
        await salesInspectionApi.putStatement({ date: g.date, customerId: g.customerId, total: v });
      } catch (error) {
        statementsRef.current = new Map(statementsRef.current).set(g.key, before);
        setStatements(statementsRef.current);
        toast.error(getApiErrorMessage(error, t('salesInspection.statementFailed')));
        return;
      }
    }
    if (!byEnter || v == null) return;
    const match = statementMatch(v, groupTotal(g));
    const ids = g.slips.map(s => s.slipId);
    if (match === 'ok') { void check(ids, { auto: true }); return; }
    if (match === 'frac') {
      if (armedRef.current === g.key) { armedRef.current = null; setArmed(null); void check(ids); } else { armedRef.current = g.key; setArmed(g.key); }
      return;
    }
    toast(t('salesInspection.statementNg'), { id: 'inspection-ng' });
  };

  // ===== 快捷键 =====
  const focused = () => {
    const f = focusRef.current;
    const e = f ? entriesRef.current.get(f.slipId) : undefined;
    return e ? { entry: e, line: e.lines.find(l => l.key === f?.lineKey) ?? null } : null;
  };
  /**
   * 抽屉を差し替える・閉じる前に、打ちかけの欄を確定させる。欄は Enter か離れた時にしか読まないが、
   * 快捷键で抽屉ごと外すと離れる（blur）が起きないまま消え、打った値が保存されなかった（PR #1522 査読）。
   */
  const flushEditing = () => {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a.closest('[data-testid="sales-ledger-drawer"]')) a.blur();
  };
  const switchDrawer = (key: string | null) => { flushEditing(); setDrawer(key); };
  const runAction = (id: InspectionActionId) => {
    const f = focused();
    switch (id) {
      case 'undo': undo(); return;
      case 'toggleColumns': setCols(c => (c === 'lite' ? 'full' : 'lite')); return;
      case 'stats': case 'csv': onPageAction?.(id); return;
      // 検索欄は頁の棒にある。仕切を開いていたら閉じてから移る（抽屉の下の欄へ字を打たせない）
      case 'search': if (drawer) switchDrawer(null); onPageAction?.(id); return;
      case 'nextOpen': {
        // 次の仕切待ち・差額ありの仕切を開く（一覧の並びで、今の仕切の次から一周）
        const key = nextOpenKey(shownRows, drawer ?? rowFocusRef.current);
        if (key) switchDrawer(key);
        return;
      }
      case 'toggleBuyers': setView(v => (v === 'rows' ? 'buyers' : 'rows')); return;
      // 支払条件の一表（既定のキーは無い＝234）。仕切を開いていたら閉じてから
      case 'buyerTerms': if (drawer) switchDrawer(null); setTermsTableOpen(true); return;
      // 入金待ちの照合リストを刷る（第 4 便④・既定のキーは無い＝234）
      case 'reconPrint': void startRecon(); return;
      // Excel の照合（裁定 307〔仮番〕・既定のキーは無い＝234）。開いている仕切の 2 択は「手入力と違う」組のときだけ効く
      case 'excelReview': if (drawer) switchDrawer(null); setExcelReviewOpen(true); return;
      case 'excelUseExcel':
      case 'excelKeepManual': {
        const g = drawer ? groupByKey.get(drawer) : undefined;
        const k = g ? excelKindOf(g.date, g.key) : null;
        // 「残す」は手で直した組だけ。「Excel の値にする」は残すと選んだ後も使える
        if (g && g.customerId != null && (k === 'manual' || (k === 'kept' && id === 'excelUseExcel'))) {
          const cid = g.customerId;
          void excelAct(() => excelSaleLedgerApi.choose(g.date, cid, id === 'excelUseExcel' ? 'EXCEL' : 'MANUAL'));
        }
        return;
      }
      // 仕切書の原本（開いている仕切だけ）
      case 'addOriginal': originalsRef.current?.pick(); return;
      case 'openOriginal': originalsRef.current?.openFirst(); return;
      // 売上明細書（開いている仕切だけ。開くだけで、紙は窓の釦を押すまで作らない）
      case 'statementDocument': if (drawer) setDocFor(drawer); return;
      // 「買主の引き方」を読めなかった時の「もう一度読む」（裁定 282〔仮番〕）
      case 'retryTendency': if (view === 'buyers') retryBuyerTendency(); else retryTendency(); return;
      // 税理士資料を作ってある月の帯の「分かった、直す」（開いている仕切が、まだ聞いていない時だけ）
      case 'taxAck': {
        const g = drawer ? groupByKey.get(drawer) : undefined;
        const notice = g ? taxNotices.get(g.key) : undefined;
        if (g && notice) void ackTax(g, notice);
        return;
      }
      case 'shortFee':
      case 'shortKeep':
        (reallocFor != null ? shortReallocRef : payFor != null ? shortDialogRef : shortDrawerRef).current?.(id === 'shortFee' ? 'fee' : 'keep');
        return;
      // 配分を直す（線主 11-16）: 開いている仕切のいちばん新しい入金の窓を開く／窓の「直す」「買主違い」（どちらも 2 度押し）
      case 'reallocPayment': {
        const g = drawer ? groupByKey.get(drawer) : undefined;
        const pays = g && g.customerId != null ? ledgerRow(g, linesOf, statements.get(g.key) ?? null, ctx).payments : [];
        const last = pays[pays.length - 1];
        if (g && g.customerId != null && last && reallocFor == null) setReallocFor({ paymentId: last.paymentId, customerId: g.customerId, customerName: g.customerName });
        return;
      }
      case 'reallocSubmit': reallocKeysRef.current?.submit(); return;
      case 'reallocWrongBuyer': reallocKeysRef.current?.wrongBuyer(); return;
      case 'recordPayment': {
        if (drawer) { payFocusRef.current?.(); return; }
        const key = rowFocusRef.current;
        const cid = key ? rows.find(r => r.key === key)?.customerId : null;
        if (cid != null && buyers.some(b => b.customerId === cid)) openBuyerPayment(cid);
        return;
      }
      case 'details': {
        if (drawer) { switchDrawer(null); return; }
        const key = f ? groupKey(dateOf(f.entry.slip.transactionDate), f.entry.slip.customerId) : rowFocusRef.current;
        if (key) switchDrawer(key);
        return;
      }
      default: break;
    }
    if (!f || !drawer) return;
    const slipId = f.entry.slip.slipId;
    const st = slipState(f.entry.slip, f.entry.lines);
    if (id === 'check') void check([slipId]);
    else if (id === 'uncheck' && st === 'checked') void uncheck(slipId);
    else if (id === 'confirmSale' && st === 'unposted') { if (taxHeld.has(slipId)) toast(t('saleLedger.tax.locked'), { id: 'ledger-tax' }); else void confirmSale(slipId); }
    else if (!editable(st)) return;
    else if (taxHeld.has(slipId) && (id === 'addLine' || id === 'split' || id === 'applySuggestion')) toast(t('saleLedger.tax.locked'), { id: 'ledger-tax' });
    else if (id === 'addLine') addLine(f.entry, null);
    else if (id === 'split' && f.line && !f.line.splitOf) addLine(f.entry, f.line);
    else if (id === 'applySuggestion' && f.line) {
      const rate = products.find(p => p.name === f.line?.name)?.saleDeductionRate;
      const kg = deductionSuggestion(f.entry.lines, f.line, rate);
      if (kg != null) updateLine(slipId, f.line.key, t('salesInspection.change.deduction'), cur => withDeduction(cur, kg));
    }
  };
  const runRef = useRef(runAction); runRef.current = runAction;
  useEffect(() => {
    if (shortcutsOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      const id = inspectionActionFor(bindings, e);
      if (!id) return;
      e.preventDefault();
      runRef.current(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bindings, shortcutsOpen]);
  useEffect(() => { focusRef.current = null; setDocFor(null); }, [drawer]);

  // 売鉄 G「買主の引き方」（裁定 282〔仮番〕）。重量引の列が在る時（詳しい列）だけ、開いている組の品名を読む
  const tendencyGroup = drawer != null && cols === 'full' ? groupByKey.get(drawer) : undefined;
  const tendencyQuery = useMemo(() => (tendencyGroup ? {
    customerId: tendencyGroup.customerId, buyer: tendencyGroup.customerName, before: tendencyGroup.date,
    products: tendencyProducts(tendencyGroup.slips.map(x => entries.get(x.slipId)?.lines ?? [])),
  } : null), [tendencyGroup, entries]);
  const { load: tendency, retry: retryTendency } = useDeductionTendency(tendencyQuery);
  // 同じ G の買主の札の下 2 行（草稿 G）。札を出している間だけ、並んでいる買主ぶんを 1 回で読む・今日の分まで数える
  const buyerTendencyIds = useMemo(() => (view === 'buyers' ? buyers.map(b => b.customerId) : null), [buyers, view]);
  const { load: buyerTendency, retry: retryBuyerTendency } = useBuyerDeductionTendency(buyerTendencyIds, dayAfter(today));

  // ===== 描画 =====
  if (loading && !sheet) return <div className="space-y-3 p-4" data-testid="sales-inspection-loading">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-10 rounded" />)}</div>;
  if (loadError) return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 m-4 rounded-xl border accent-amber-border accent-amber-bg px-4 py-3 text-base">
    <p>{loadError}</p><button type="button" className={`${btn} border-line bg-surface-card min-h-touch px-3`} onClick={() => void load()}>{t('salesRecords.retry')}</button>
  </div>;

  const full = cols === 'full';
  const lastUndo = undoStack[undoStack.length - 1];
  const drawerGroup = drawer != null ? groupByKey.get(drawer) : undefined;
  const open = (key: string) => { rowFocusRef.current = key; setDrawer(key); };
  // 日付・買主・車・品名・当社kg・買主kg・差・合計・入金残・状態。買主の席だけ窓の幅で伸び縮みし、中身では動かない（111）
  // 状態の席は札（104）＋原本の印（16）。最後は Excel の札（104＋左右 16・裁定 307）
  const listWidths: (number | null)[] = [104, null, 96, 144, 96, 96, 80, 112, 120, 146, 120];
  const listHead = (key: Parameters<typeof t>[0], left = false) => <th className={`sticky top-0 z-10 bg-surface-table-header px-2 py-2 text-xs font-semibold text-content-secondary ${left ? 'text-left' : 'text-right'}`}>{t(key)}</th>;
  const undoButton = (className = '') => <button type="button" disabled={!lastUndo} onClick={undo} title={lastUndo ? lastUndo.label : undefined}
    className={`${btn} justify-start overflow-hidden border-line bg-surface-card text-content ${className}`}>
    <span className="truncate">{lastUndo ? t('salesInspection.undoWhat', { what: lastUndo.label }) : t('salesInspection.undoNone')}</span>
  </button>;

  return <div data-testid="sales-inspection-sheet">
    {/* この帯の幅で行を決める（画面の幅ではなく。導航が横に立つ配置では画面より狭い）ので、帯を container にする */}
    <div className="flex flex-wrap items-center gap-2 border-b border-line p-3 [container-type:inline-size]" data-testid="sales-ledger-bar" aria-hidden={drawerGroup ? true : undefined}>
      {/* 状態の釦 9 個は 1 行目を独りで使う（1366 幅: 実測 日 1129px・中 1060px・英 1204px ≦ 1251px＝縦スクロールバー込みの内幅）。
          切替・元に戻す・右端の席は必ず 2 行目。言語で「切替だけ 1 行目へ上がる」「釦が 2 行に折れる」を起こさない。
          帯の内幅が 1810px 以上なら横に並べる＝1920 幅の柜台 PC（帯の内幅 ≈1829px＝1920−縦スクロールバー17−px-6 48−枠2−p-3 24）は今までどおり 1 行。
          1 行に要る幅は 1735px（照合リスト前の実測）＋照合リスト 9rem＋間 8px−元に戻す 14→11rem−右端 12→10rem＝1807px。固定幅の席を広げたらここも直す */}
      <div role="group" aria-label={t('salesInspection.filter')} data-testid="sales-ledger-filters" className="flex w-full flex-wrap gap-1 [@container_(min-width:1810px)]:w-auto">
        {LEDGER_FILTERS.map(f => <button key={f} type="button" aria-pressed={filter === f} disabled={view === 'buyers'} data-testid={`sales-ledger-filter-${f}`}
          onClick={() => { setFilter(f); setGroupLimit(GROUP_PAGE); }}
          className={`${btn} gap-1.5 ${filter === f ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content-secondary hover:bg-surface-hover'}`}>
          {/* 原本の結びが分からない（旧い後端）ときは 0 と言わない */}
          {t(`saleLedger.filter.${f}`)}<span className="inline-block min-w-[3ch] text-right tabular-nums opacity-80">{f === 'noOriginal' && origLinks == null ? '—' : counts[f]}</span>
          {/* 入金待ちだけは残の合計も言う。席は固定（額が変わっても隣を動かさない・111） */}
          {f === 'payWait' && <span className="inline-block w-[6.5rem] truncate text-right tabular-nums opacity-80">{formatYen(restSum)}</span>}
        </button>)}
      </div>
      <div role="group" aria-label={t('saleLedger.view.label')} className="flex gap-1">
        {(['rows', 'buyers'] as const).map(v => <button key={v} type="button" aria-pressed={view === v} data-testid={`sales-ledger-view-${v}`} onClick={() => setView(v)}
          className={`${btn} ${view === v ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content-secondary hover:bg-surface-hover'}`}>{t(`saleLedger.view.${v}`)}</button>)}
      </div>
      {undoButton('w-[11rem]')}
      {/* 照合リスト（第 4 便④）。いつも同じ席・同じ幅で、読み直し中は字だけ差し替える（111）。入金待ちが無ければ灰色 */}
      <button type="button" data-testid="sales-ledger-recon-print" disabled={recon !== 'idle' || reconRows.length === 0} onClick={() => { void startRecon(); }}
        title={reconRows.length === 0 ? t('saleLedger.recon.none') : undefined}
        className={`${btn} w-[9rem] justify-center overflow-hidden border-line bg-surface-card text-content-secondary hover:bg-surface-hover`}>
        <span className="truncate">{recon === 'idle' ? t('saleLedger.recon.print') : t('saleLedger.recon.reading')}</span>
      </button>
      {/* 右端の固定の席: 普段は案内の一言・買主で絞っている間だけ外す釦にその場で差し替える（111・席の幅は不変） */}
      <div className="ml-auto flex w-[10rem] justify-end">
        {onlyBuyer == null
          ? <p className="truncate text-xs text-content-secondary">{t('saleLedger.listNote')}</p>
          : <button type="button" data-testid="sales-ledger-only-buyer" onClick={() => setOnlyBuyer(null)}
            className={`${btn} w-full justify-start overflow-hidden border-blue-600 text-blue-700 dark:text-blue-400`}>
            <span className="truncate">{t('saleLedger.view.onlyBuyer', { name: buyers.find(b => b.customerId === onlyBuyer)?.customerName ?? '' })}</span>
          </button>}
      </div>
    </div>
    {view === 'buyers' && <div aria-hidden={drawerGroup ? true : undefined}>
      {/* 一表の入口は買主の札の上に常に 1 本（条件の有無で出し入れしない・111） */}
      <div className="flex justify-end border-b border-line px-3 py-2">
        <button type="button" data-testid="sales-ledger-terms-table-open" onClick={() => setTermsTableOpen(true)}
          className={`${btn} border-line bg-surface-card text-content-secondary hover:bg-surface-hover`}>{t('saleLedger.termsTable.open')}</button>
      </div>
      <BuyerCards buyers={buyers} termsOf={termsOf} tendency={buyerTendency} onRetryTendency={retryBuyerTendency} onRecord={b => openBuyerPayment(b.customerId)} syncOf={id => buyerSync.get(id)} onResync={b => { void resyncBuyer(b.customerId); }} onEditTerms={b => setTermsFor({ customerId: b.customerId, customerName: b.customerName })}
        onShowRows={b => { setOnlyBuyer(b.customerId); setView('rows'); setGroupLimit(GROUP_PAGE); }} />
    </div>}
    {view === 'rows' && shownRows.length === 0 && excelGhosts.length === 0 && <p className="p-6 text-base text-content-secondary" data-testid="sales-ledger-empty">{t(
      search && rows.length === 0 ? (customerId == null && !productName ? 'saleLedger.search.empty' : 'saleLedger.search.emptyFiltered')
        : rows.length === 0 && customerId == null && !productName ? 'salesInspection.emptyPeriod' : 'salesInspection.emptyFilter')}</p>}
    {view === 'rows' && (shownRows.length > 0 || excelGhosts.length > 0) && <div className="max-h-[calc(100vh-200px)] overflow-auto" aria-hidden={drawerGroup ? true : undefined}>
      <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: 1260 }} data-testid="sales-ledger-list">
        <colgroup>{listWidths.map((w, i) => <col key={i} style={w == null ? undefined : { width: w }} />)}</colgroup>
        <thead><tr>
          {listHead('saleLedger.col.date', true)}{listHead('saleLedger.col.buyer', true)}{listHead('saleLedger.col.plate', true)}{listHead('saleLedger.col.name', true)}
          {listHead('saleLedger.col.ourKg')}{listHead('saleLedger.col.buyerKg')}{listHead('saleLedger.col.diff')}{listHead('saleLedger.col.total')}{listHead('saleLedger.col.rest')}{listHead('saleLedger.col.state', true)}{listHead('saleExcel.col', true)}
        </tr></thead>
        <tbody>
          {(() => {
            const shown = shownRows.slice(0, groupLimit);
            const out: ReactNode[] = [];
            let gi = 0;
            const ghost = () => { const x = excelGhosts[gi++]; out.push(<ExcelGhostRow key={`excel:${x.date}|${x.companyKey}`} g={x} kind={excelChipOf(x, x.date, excelStart)} span={8} onOpen={excelGhostOpensReview(x) ? () => setExcelReviewOpen(true) : undefined} />); };
            for (const r of shown) {
              while (gi < excelGhosts.length && excelGhosts[gi].date > r.date) ghost();
              out.push(<LedgerListRow key={r.key} row={r} changes={r.changed ? changeText(changesOf(r.slipIds)) : ''} active={drawer === r.key} onOpen={() => open(r.key)} onFocusRow={() => { rowFocusRef.current = r.key; }}
                hit={search ? ledgerHitView(searchHits?.get(r.key) ?? [], r.total) : null} excel={excelKindOf(r.date, r.key)} />);
            }
            // 続きを畳んでいる間は、畳んだ日より古い幽霊行も続きと一緒に出す
            if (shownRows.length <= groupLimit) while (gi < excelGhosts.length) ghost();
            return out;
          })()}
        </tbody>
      </table>
      {shownRows.length > groupLimit && <div className="border-t border-line p-3 text-center">
        <button type="button" onClick={() => setGroupLimit(n => n + GROUP_PAGE)} className={`${btn} min-h-touch border-line px-4`}>{t('saleLedger.more', { count: Math.min(GROUP_PAGE, shownRows.length - groupLimit), rest: shownRows.length - groupLimit })}</button>
      </div>}
    </div>}
    {drawerGroup && renderDrawer(drawerGroup)}
    {termsTableOpen && <BuyerTermsTable onClose={() => setTermsTableOpen(false)}
      onSaved={ids => { if (ids.length > 0) void afterPayment(ids.flatMap(slipIdsOfBuyer)); }} />}
    {termsFor && <TermsDialog customerId={termsFor.customerId} customerName={termsFor.customerName} terms={termsOf(termsFor.customerId)}
      onClose={() => setTermsFor(null)} onSaved={() => { const c = termsFor.customerId; setTermsFor(null); void afterPayment(slipIdsOfBuyer(c)); }} />}
    {payFor != null && (() => {
      const b = buyers.find(x => x.customerId === payFor) as BuyerSummary | undefined;
      const carried = carryFor(b?.customerId ?? null);
      return b ? <BuyerPaymentDialog buyer={b} beforeSend={flushSaves} onClose={() => setPayFor(null)} onDone={() => { paymentDone(b.customerId); if (carried) setCarry(null); setPayFor(null); onChanged(); void resyncBuyer(b.customerId); }}
        onSending={paymentSending(b.customerId)} sync={buyerSync.get(b.customerId)} requestKeyOf={() => payKeyOf(b.customerId)} shortRef={shortDialogRef} carry={carried} /> : null;
    })()}
    {reallocFor && <ReallocDialog key={reallocFor.paymentId} paymentId={reallocFor.paymentId} customerId={reallocFor.customerId} customerName={reallocFor.customerName}
      rows={groups.filter(x => x.customerId === reallocFor.customerId).map(x => ledgerRow(x, linesOf, statements.get(x.key) ?? null, ctx))}
      beforeSend={flushSaves} onClose={() => setReallocFor(null)} keysRef={reallocKeysRef} shortRef={shortReallocRef}
      onDone={() => { onChanged(); return resyncBuyer(reallocFor.customerId); }}
      onWrongBuyer={c => setCarry(c)} />}
    {excelReviewOpen && excel && <ExcelReviewPanel screen={excel} act={excelAct} onClose={() => setExcelReviewOpen(false)}
      onOpenGroup={x => { const key = groupKey(x.date, x.buyerId ?? null); setExcelReviewOpen(false); if (groupByKey.has(key)) open(key); }} />}
    {shortcutsOpen && <InspectionShortcutDialog bindings={bindings} onChange={b => {
      setBindings(b);
      uiPrefsApi.put(INSPECTION_PREF_KEY, serializeInspectionBindings(b)).catch(() => toast.error(t('shortcutSettings.saveFailed'), { id: 'inspection-shortcut-save' }));
    }} onClose={() => onShortcutsClose?.()} />}
  </div>;

  function renderDrawer(g: SlipGroup) {
    const row = ledgerRow(g, linesOf, statements.get(g.key) ?? null, ctx);
    const stmt = row.statement;
    const diff = stmt == null ? 0 : row.total - stmt;
    // 仕切書を打つのは仕切待ち・差額あり・旧い未照合だけ。確定した組は欄を読むだけにし、開いてもカーソルを置かない（検収の指摘 ①）
    const settled = row.state === 'done' || row.state === 'locked';
    const canType = g.customerId != null && (row.state === 'wait' || row.state === 'diff' || row.state === 'old');
    const title = t('saleLedger.drawerTitle', { date: g.date, name: g.customerName || t('salesRecords.noName') });
    const taxNotice = taxNotices.get(g.key) ?? { kind: 'none' as const };
    return <DrawerShell key={g.key} returnKey={g.key} label={title} wide={full} onClose={() => switchDrawer(null)}>
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-bold text-content-heading" title={g.customerName}>{g.customerName || t('salesRecords.noName')}</h2>
          <p className="text-sm tabular-nums text-content-secondary">{g.date}・{t('saleLedger.slipCount', { count: g.slips.length })}</p>
        </div>
        <LedgerPill kind={ledgerPill(row)} />
        {/* 状態で出入りしない（111）。確定前でも押せて、紙の角に「未確定」と出る */}
        <button type="button" onClick={() => setDocFor(g.key)} data-testid="sales-ledger-document-open"
          className={`${btn} border-line bg-surface-card text-content hover:bg-surface-hover`}>{t('saleLedger.doc.button')}</button>
        <div role="group" aria-label={t('salesInspection.columns')} className="flex gap-1">
          {(['lite', 'full'] as Cols[]).map(c => <button key={c} type="button" aria-pressed={cols === c} onClick={() => setCols(c)}
            className={`${btn} ${cols === c ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content-secondary hover:bg-surface-hover'}`}>{t(`salesInspection.columns.${c}`)}</button>)}
        </div>
        {undoButton('w-[13rem]')}
        <button type="button" onClick={() => setDrawer(null)} aria-label={t('ui.dialog.closeEsc')} className={`${btn} w-9 border-line text-content-secondary`}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>
      {/* 税理士資料を作ってある月の仕切だけ、開いた時から帯が在る。押すと同じ席で文と釦が替わるだけ（下を動かさない・111） */}
      {taxNotice.kind !== 'none' && <TaxNoticeBar notice={taxNotice} onAck={() => void ackTax(g, taxNotice)} />}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <LedgerOriginals slipIds={g.slips.map(s => s.slipId)} hostLayer={DRAWER_LAYER} handleRef={originalsRef} onLinks={onOriginalLinks} onChanged={onOriginalChanged} />

        <section aria-labelledby="ledger-jump-2">
          <h3 id="ledger-jump-2" className="font-semibold text-content-heading">{t('saleLedger.step1')}</h3>
          <p className="mb-1.5 text-xs text-content-secondary">{t('saleLedger.step1Help')}</p>
          <OurWeighing slips={g.slips} totalKg={row.ourKg} />
        </section>

        {/* Excel 売鉄記録との照合（裁定 307〔仮番〕）。届いていなくても段は在る（仕切ごとに下が動かない） */}
        <ExcelDrawerSection g={excelIdx?.get(g.key)} kind={excelKindOf(g.date, g.key)} act={excelAct} />

        <section aria-labelledby="ledger-step-2">
          <h3 id="ledger-step-2" className="font-semibold text-content-heading">{t('saleLedger.step2')}</h3>
          <p className="mb-2 text-xs text-content-secondary">{t('saleLedger.step2Help')}</p>
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-surface-alt px-3 py-2">
            <label className="flex items-center gap-2 text-sm font-semibold">{t('saleLedger.statementTotal')}
              <span className="w-36 rounded border border-line bg-surface-input">
                <NumCell label={t('salesInspection.statementLabel', { date: g.date, name: g.customerName })} value={stmt} digits={0} testId="sales-ledger-statement"
                  autoFocusMark={canType} readOnly={g.customerId == null || settled} title={settled ? t('saleLedger.statementSettled') : undefined} onCommit={v => void onStatement(g, v, false)} onEnter={v => void onStatement(g, v, true)} />
              </span>
            </label>
            <span className="text-sm tabular-nums">{t('saleLedger.ours')} <b>{formatYen(row.total)}</b></span>
            <span className="w-[18rem] min-w-0 truncate text-sm" data-testid="sales-inspection-match">
              {row.match === 'ok' && <span className="accent-green font-semibold">{t('salesInspection.match.ok')}</span>}
              {row.match === 'frac' && <span className="accent-amber font-semibold">{armed === g.key ? t('salesInspection.match.fracArmed', { yen: formatYen(Math.abs(diff)) }) : t(diff > 0 ? 'salesInspection.match.fracMore' : 'salesInspection.match.fracLess', { yen: formatYen(Math.abs(diff)) })}</span>}
              {row.match === 'ng' && <span className="accent-red font-semibold">{t(diff > 0 ? 'salesInspection.match.ngMore' : 'salesInspection.match.ngLess', { yen: formatYen(Math.abs(diff)) })}</span>}
            </span>
            {/* 「この差で確定」は端数のときだけ見せる。席はいつも取っておく（出入りで隣を動かさない・111） */}
            <button type="button" aria-hidden={row.match !== 'frac' || undefined} tabIndex={row.match === 'frac' ? undefined : -1}
              disabled={row.match !== 'frac' || row.checkableIds.length === 0} onClick={() => { armedRef.current = null; setArmed(null); void check(row.checkableIds); }}
              className={`${btn} border-amber-500 accent-amber ${row.match === 'frac' ? '' : 'invisible'}`}>{t('saleLedger.acceptDiff')}</button>
            <button type="button" disabled={row.checkableIds.length === 0} onClick={() => void check(row.checkableIds)}
              className={`${btn} ml-auto border-blue-600 text-blue-700 dark:text-blue-400`}>{t('salesInspection.checkGroup', { count: row.checkableIds.length })}</button>
          </div>
          <div className="space-y-4">
            {g.slips.map(s => { const e = entries.get(s.slipId); return e ? renderSlip(e) : null; })}
          </div>
        </section>

        <section aria-labelledby="ledger-step-3">
          <h3 id="ledger-step-3" className="font-semibold text-content-heading">{t('saleLedger.step3')}</h3>
          <LedgerPaymentSection key={`${g.key}:${row.paid}:${row.payments.length}:${carryFor(g.customerId) ? 'carry' : ''}`} row={row} terms={g.customerId == null ? undefined : termsOf(g.customerId)}
            beforeSend={flushSaves} focusRef={payFocusRef} shortRef={shortDrawerRef}
            carry={carryFor(g.customerId)}
            onRealloc={g.customerId == null ? undefined : paymentId => setReallocFor({ paymentId, customerId: g.customerId as number, customerName: g.customerName })}
            onDone={() => { if (g.customerId == null) return afterPayment(g.slips.map(s => s.slipId)); paymentDone(g.customerId); if (carryFor(g.customerId)) setCarry(null); onChanged(); return resyncBuyer(g.customerId); }}
            sync={g.customerId == null ? undefined : buyerSync.get(g.customerId)}
            onSending={g.customerId == null ? undefined : paymentSending(g.customerId)}
            requestKeyOf={g.customerId == null ? undefined : () => payKeyOf(g.customerId as number)}
            onResync={() => { if (g.customerId != null) void resyncBuyer(g.customerId); }}
            spreadOf={id => paymentSpread(groups.filter(x => x.customerId === g.customerId).map(x => ledgerRow(x, linesOf, statements.get(x.key) ?? null, ctx)), id)}
            onEditTerms={() => { if (g.customerId != null) setTermsFor({ customerId: g.customerId, customerName: g.customerName }); }} />
        </section>

        <LedgerHistory slips={g.slips} payments={row.payments}
          refreshKey={`${g.slips.map(s => `${s.slipId}:${s.version ?? ''}:${s.checkedAt ?? ''}`).join(',')}|${statements.get(g.key) ?? ''}|${row.payments.map(p => p.paymentId).join(',')}|${origRev}`} />
      </div>
      {docFor === g.key && <LedgerDocumentDialog slipIds={g.slips.map(s => s.slipId)} date={g.date} buyerName={g.customerName || t('salesRecords.noName')}
        beforePrint={() => flushSaves(g.slips.map(s => s.slipId), 'doc')} onPrinted={onOriginalChanged} onClose={() => setDocFor(null)} />}
    </DrawerShell>;
  }

  function renderSlip(e: Entry) {
    const s = e.slip;
    const st: SlipState = slipState(s, e.lines);
    // 税理士資料を作ってある月で、まだ聞いていない伝票は読むだけにする（上の帯の釦 1 つで開く）
    const held = taxHeld.has(s.slipId);
    const ro = !editable(st) || held;
    const totals = computeSlipTotals(e.lines, s.taxRate);
    const base = baselineNet(s.baselineJson);
    const diffKg = base == null ? null : Math.round((totals.net - base) * 100) / 100;
    const n = e.lines.length;
    const isBusy = busy.has(s.slipId);
    const widths = full ? [null, 84, 80, 84, 84, 96, 150, 112, 88] : [null, 110, 156, 120, 88];
    const colCount = widths.length;
    const head = (key: Parameters<typeof t>[0], left = false) => <th className={`px-1.5 py-1.5 text-xs font-semibold text-content-secondary ${left ? 'text-left' : 'text-right'}`}>{t(key)}</th>;
    const tone = st === 'checked' ? 'border-green-600/60' : 'border-line';
    return <div key={s.slipId} className={`overflow-x-auto rounded-lg border ${tone}`}>
      <table data-slip-row={s.slipId} className="w-full table-fixed border-collapse text-sm" style={{ minWidth: full ? 860 : 560 }}>
        <colgroup>{widths.map((w, i) => <col key={i} style={w == null ? undefined : { width: w }} />)}</colgroup>
        <thead className="bg-surface-table-header"><tr>
          {head('salesInspection.col.name', true)}
          {full && <>{head('salesInspection.col.gross')}{head('salesInspection.col.empty')}{head('salesInspection.col.weight')}{head('salesInspection.col.deduction')}</>}
          {head('salesInspection.col.net')}{head('salesInspection.col.price')}{head('salesInspection.col.amount')}<th />
        </tr></thead>
        <tbody>
          <tr className="bg-surface-alt">
            <td colSpan={colCount} className="px-2 py-1.5">
              {/* 伝票の帯。どの札も幅が決まっていて、状態が変わっても隣を動かさない（111） */}
              <div className="flex min-w-0 items-center gap-3 whitespace-nowrap">
                <span className="w-24 shrink-0 font-semibold tabular-nums">{st === 'locked' || st === 'legacy' ? '🔒 ' : ''}No.{s.slipNo ?? s.slipId}</span>
                <span className="w-16 shrink-0 truncate tabular-nums text-content-secondary">{s.plateNo && s.plateNo !== '0' ? s.plateNo : '—'}</span>
                <span className="w-28 shrink-0 text-right tabular-nums" title={diffKg == null ? t('salesInspection.noBaseline') : undefined}>
                  {diffKg == null || diffKg === 0 ? <span className="text-content-tertiary">{t('saleLedger.diffKg', { kg: diffKg == null ? '—' : '0' })}</span>
                    : <span className={diffKg < 0 ? 'accent-red' : 'accent-blue'}>{t('saleLedger.diffKg', { kg: `${diffKg > 0 ? '+' : '−'}${num(Math.abs(diffKg))}` })}</span>}
                </span>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{formatYen(totals.total)}</span>
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  <SaveBadge entry={e} onRetry={() => (e.save === 'conflict' ? void load() : void doSave(s.slipId))} />
                  <StateButton state={st} busy={isBusy} onCheck={() => void check([s.slipId])} onUncheck={() => void uncheck(s.slipId)} onConfirmSale={() => void confirmSale(s.slipId)} hold={held ? t('saleLedger.tax.locked') : undefined} />
                  <button type="button" onClick={() => addLine(e, null)} disabled={n >= MAX_LINES} title={t('salesInspection.addTitle')}
                    aria-hidden={ro || undefined} className={`${btn} border-line text-content-secondary ${ro ? 'invisible' : ''}`}>{t('salesInspection.add')}</button>
                </span>
              </div>
            </td>
          </tr>
          {e.lines.map(l => {
            const r = computeLine(e.lines, l);
            const rate = products.find(p => p.name === l.name)?.saleDeductionRate;
            const sug = full && !ro ? deductionSuggestion(e.lines, l, rate) : null;
            const five = looksLikeFivePercent(e.lines, l);
            const onFocus = () => { focusRef.current = { slipId: s.slipId, lineKey: l.key }; };
            const first = l.key === e.lines[0]?.key;
            return <tr key={l.key} onFocusCapture={onFocus} className="border-t border-line align-top">
              <td className="px-0.5 py-0.5"><NameCell value={l.name} products={products} readOnly={ro} sub={!!l.splitOf}
                label={t('salesInspection.col.name')} onCommit={(name, p) => onName(e, l, name, p)} /></td>
              {full && <>
                {l.splitOf
                  ? <td colSpan={2} className="px-1.5 pt-2.5 text-xs text-content-secondary">{t('salesInspection.splitFrom', { name: e.lines.find(x => x.key === l.splitOf)?.name || '—' })}</td>
                  : <>
                    <td className="px-0.5"><NumCell label={t('salesInspection.col.gross')} value={l.gross} readOnly={ro} onCommit={v => updateLine(s.slipId, l.key, t('salesInspection.change.gross'), cur => ({ ...cur, gross: v }))} /></td>
                    <td className="px-0.5"><NumCell label={t('salesInspection.col.empty')} value={l.empty} readOnly={ro} onCommit={v => updateLine(s.slipId, l.key, t('salesInspection.change.empty'), cur => ({ ...cur, empty: v }))} /></td>
                  </>}
                <td className="px-0.5">{l.splitOf
                  ? <NumCell label={t('salesInspection.col.weight')} value={l.w} readOnly={ro} onCommit={v => updateLine(s.slipId, l.key, t('salesInspection.change.weight'), cur => ({ ...cur, w: v }))} />
                  : <span className="block px-1.5 pt-1.5 text-right tabular-nums text-content-secondary">{num(Math.round((Number(l.gross ?? 0) - Number(l.empty ?? 0)) * 100) / 100)}</span>}</td>
                <td className="px-0.5">
                  <div className="relative">
                    <NumCell label={t('salesInspection.col.deduction')} value={r.deduction} readOnly={ro} className={five ? '!border-amber-500' : ''}
                      title={five ? t('salesInspection.fivePercent') : undefined}
                      onCommit={v => updateLine(s.slipId, l.key, t('salesInspection.change.deduction'), cur => withDeduction(cur, v ?? 0))} />
                    {sug != null && <button type="button" onClick={() => updateLine(s.slipId, l.key, t('salesInspection.change.deduction'), cur => withDeduction(cur, sug))}
                      title={t('salesInspection.suggestTitle', { rate: rate ?? 0 })}
                      className="absolute -bottom-1.5 right-1 rounded bg-blue-600 px-1 text-[10px] leading-4 text-white">{t('salesInspection.suggest', { kg: num(sug) })}</button>}
                  </div>
                  <TendencyLine load={tendency} name={l.name} rate={lineRatePercent(e.lines, l)} onRetry={retryTendency} />
                </td>
              </>}
              <td className="px-0.5"><NumCell label={t('salesInspection.col.net')} value={r.rawNet} readOnly={ro}
                className={`font-bold ${r.rawNet < 0 ? '!text-red-600' : ''}`} title={r.rawNet < 0 ? t('salesInspection.negativeNet') : undefined}
                onCommit={v => {
                  const res = setNet(e.lines, l, v);
                  updateLine(s.slipId, l.key, t('salesInspection.change.net'), () => res.line);
                  if (res.note?.kind === 'deduction') toast(t('salesInspection.netAsDeduction', { kg: num(res.note.kg), weight: num(res.note.weight) }), { id: 'inspection-net' });
                  if (res.note?.kind === 'weight') toast(t('salesInspection.netAsWeight', { kg: num(res.note.kg) }), { id: 'inspection-net' });
                }} /></td>
              <td className="px-0.5"><div className="flex items-center gap-0.5">
                <NumCell label={t('salesInspection.col.price')} value={l.price} digits={2} readOnly={ro} onCommit={v => onPrice(e, l, v)} />
                {/* 釦と読むだけの字は同じ幅の席（2.4rem）: 錠や税理士の注意が外れて入れ替わっても単価の欄が動かない（111） */}
                {first && s.taxRate != null && !ro
                  ? <button type="button" onClick={() => setMode(e, l.mode === 'INCL' ? 'EXCL' : 'INCL')} title={t('salesInspection.modeTitle')}
                    className={`w-[2.4rem] shrink-0 rounded border px-0 text-center text-[11px] leading-5 ${l.mode === 'INCL' ? 'border-amber-500 accent-amber' : 'border-line text-content-secondary'}`}>{t(l.mode === 'INCL' ? 'salesInspection.incl' : 'salesInspection.excl')}</button>
                  : <span className="w-[2.4rem] shrink-0 text-center text-[11px] text-content-tertiary">{s.taxRate == null ? t('salesInspection.legacyIncl') : t(l.mode === 'INCL' ? 'salesInspection.incl' : 'salesInspection.excl')}</span>}
              </div></td>
              <td className="px-1.5 pt-2 text-right tabular-nums">{formatYen(r.amount)}</td>
              <td className="px-1 py-0.5">
                <div className={`flex h-8 items-center justify-end gap-1 ${ro ? 'invisible' : ''}`} aria-hidden={ro || undefined}>
                  {!l.splitOf && <button type="button" onClick={() => addLine(e, l)} disabled={n >= MAX_LINES} title={t('salesInspection.splitTitle')} className={`${btn} min-h-[26px] border-line text-xs text-content-secondary`}>{t('salesInspection.split')}</button>}
                  {n > 1 && <button type="button" onClick={() => removeLine(e, l)} aria-label={t('salesInspection.removeLine', { name: l.name || '—' })} className={`${btn} min-h-[26px] border-line text-xs text-content-secondary`}>×</button>}
                </div>
              </td>
            </tr>;
          })}
        </tbody>
      </table>
      <div className="flex items-center justify-end gap-4 border-t border-line px-3 py-1.5 text-sm">
        {/* 何を直したか（品名ごと）。1 行の席で切り詰め、全文は指を載せた時（111） */}
        {(() => { const text = changeText(changesOf([s.slipId])); return <span data-testid="sales-ledger-changes" className="mr-auto h-5 min-w-0 flex-1 truncate text-content-secondary" title={text || undefined}>
          {text ? t('saleLedger.changedPrefix', { text }) : ''}</span>; })()}
        {s.slipNo != null && <a className="text-blue-700 underline dark:text-blue-400" href={salesSlipHref(s.slipNo)} target="_blank" rel="noreferrer">{t('salesInspection.openSlip')}</a>}
        <button type="button" disabled={ro} title={!editable(st) ? t('salesInspection.voidLocked') : held ? t('saleLedger.tax.locked') : undefined}
          onClick={() => { setDrawer(null); onVoid({ slipId: s.slipId, slipNo: s.slipNo, customerName: s.customerName, transactionDate: s.transactionDate, lineCount: e.lines.length }); }}
          className="text-red-700 underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40 dark:text-red-400">{t('salesInspection.void')}</button>
      </div>
    </div>;
  }
}

/** 検索に当たった所の黄色（字の色は変えない・席の幅も変えない: 左右 2px は負の余白で打ち消す） */
const HIT_MARK = '-mx-0.5 rounded-sm bg-amber-200 px-0.5 text-inherit dark:bg-amber-500/40';

/** 一覧の 1 行（仕切書 1 枚）。押すと右の抽屉を開く */
function LedgerListRow({ row: r, changes, active, onOpen, onFocusRow, hit = null, excel = null }: {
  row: LedgerRow; changes: string; active: boolean; onOpen: () => void; onFocusRow: () => void;
  /** Excel 売鉄記録との照合の札（読めていない・検索中は null＝何も言わない・裁定 307） */
  excel?: ExcelChipKind | null;
  /** 検索に当たった所（検索していなければ null）。出ている値は黄色・出ていない値は買主の席の右へ一言 */
  hit?: LedgerHitView | null;
}) {
  const { t } = useI18n();
  // 当たった車番は先頭へ（3 台目以降は「他 n」に畳まれて見えないため）
  const plateList = hit?.plate ? [...r.plates].sort((a, b) => Number(samePlate(b, hit.plate)) - Number(samePlate(a, hit.plate))) : r.plates;
  const plateText = (list: string[]) => list.join('・');
  const plates = plateList.length > 2 ? `${plateText(plateList.slice(0, 2))} ${t('saleLedger.moreNames', { count: plateList.length - 2 })}` : plateText(plateList);
  const hitPlate = hit?.plate && samePlate(plateList[0] ?? '', hit.plate) ? plateList[0] : null;
  const shownName = hit?.product ?? r.firstName;
  const noteText = (h: LedgerSearchHit, form: 'short' | 'full') => {
    const amount = 'amount' in h ? formatYen(h.amount) : '';
    switch (h.kind) {
      case 'slipTotal': return t(`saleLedger.search.hit.slipTotal.${form}`, { no: h.slipNo ?? '—', amount });
      case 'payment': return t(`saleLedger.search.hit.payment.${form}`, { date: h.date ?? '', amount });
      case 'statement': return t(`saleLedger.search.hit.statement.${form}`, { amount });
      case 'slipNo': return t(`saleLedger.search.hit.slipNo.${form}`, { no: h.slipNo });
      case 'total': return t(`saleLedger.search.hit.saved.${form}`, { amount });
      default: return '';
    }
  };
  const notes = hit?.notes ?? [];
  const settled = r.state === 'done' || r.state === 'locked';
  const dueKey = dueTitleKey(r);
  return <tr data-ledger-row={r.key} onClick={onOpen}
    className={`cursor-pointer border-t border-line hover:bg-surface-hover ${active ? 'bg-[color-mix(in_srgb,var(--card-bg)_88%,#0071e3)]' : ''}`}>
    <td className="px-2 py-2 tabular-nums text-content-secondary">{r.date}</td>
    <td className="px-2 py-1">
      <button type="button" data-ledger-open={r.key} onFocus={onFocusRow} onClick={ev => { ev.stopPropagation(); onOpen(); }}
        aria-label={t('saleLedger.openRow', { date: r.date, name: r.customerName || t('salesRecords.noName') })}
        className="flex w-full items-center gap-2 rounded text-left font-medium text-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" title={r.customerName}>
        <span className="min-w-0 flex-1 truncate">{r.customerName || t('salesRecords.noName')}</span>
        {/* 行に出ていない所に当たったとき（入金の額・1 枚の伝票の合計・仕切書の合計・伝票番号）だけ、何に当たったかを一言。全文は title */}
        {notes.length > 0 && <mark data-testid="sales-ledger-hit-note" title={notes.map(n => noteText(n, 'full')).join(t('saleLedger.search.hit.sep'))}
          className={`${HIT_MARK} max-w-[60%] shrink-0 truncate text-xs font-medium`}>
          {noteText(notes[0], 'short')}{notes.length > 1 && ` ${t('saleLedger.moreNames', { count: notes.length - 1 })}`}
          <span className="sr-only">{notes.map(n => noteText(n, 'full')).join(t('saleLedger.search.hit.sep'))}</span>
        </mark>}
      </button>
    </td>
    <td className="truncate px-2 py-2 tabular-nums text-content-secondary" title={plateText(plateList)}>
      {hitPlate ? <><mark className={HIT_MARK} data-testid="sales-ledger-hit-plate">{hitPlate}</mark>{plates.slice(hitPlate.length)}</> : plates}</td>
    <td className="truncate px-2 py-2" title={shownName}>
      {hit?.product ? <mark className={HIT_MARK} data-testid="sales-ledger-hit-product">{shownName}</mark> : shownName || '—'}
      {r.moreNames > 0 && <span className="ml-1 text-xs text-content-secondary">{t('saleLedger.moreNames', { count: r.moreNames })}</span>}</td>
    <td className="px-2 py-2 text-right tabular-nums">{num(r.ourKg)}</td>
    <td className="px-2 py-2 text-right tabular-nums">{r.buyerKg == null ? <span className="text-content-tertiary" title={t('saleLedger.buyerKgUnknown')}>—</span> : num(r.buyerKg)}</td>
    <td className="px-2 py-2 text-right tabular-nums" title={changes || undefined} aria-label={changes || undefined}>
      {r.diffKg == null ? <span className="text-content-tertiary">—</span>
        : r.diffKg === 0 ? <span className="text-content-tertiary">0</span>
          : <span className={r.diffKg < 0 ? 'accent-red' : 'accent-blue'}>{r.diffKg > 0 ? '+' : '−'}{num(Math.abs(r.diffKg))}</span>}
    </td>
    <td className={`px-2 py-2 text-right tabular-nums ${settled ? 'font-semibold' : 'text-content-secondary'}`} title={settled ? undefined : t('saleLedger.notConfirmedTitle')}>
      {hit?.total != null ? <mark className={HIT_MARK} data-testid="sales-ledger-hit-total">{formatYen(r.total)}</mark> : formatYen(r.total)}</td>
    <td className="px-2 py-2 text-right tabular-nums">
      {r.pay === 'none' ? <span className="text-content-tertiary">—</span>
        : r.pay === 'norecord' ? <span className="text-xs text-content-tertiary" title={t('saleLedger.pay.noRecordTitle')}>{t('saleLedger.pay.noRecord')}</span>
          : r.pay === 'paid' ? <span className="text-content-tertiary">{t('saleLedger.pay.paidShort')}</span>
            : <span className={r.overdue ? 'accent-red font-semibold' : ''} title={dueKey && r.dueDate ? t(dueKey, { date: r.dueDate }) : undefined}>{formatYen(r.rest ?? 0)}</span>}
    </td>
    <td className="px-2 py-1.5"><span className="flex items-center gap-1.5"><LedgerPill kind={ledgerPill(r)} /><OriginalMark count={r.originals} /></span></td>
    <td className="px-2 py-1.5"><ExcelChip kind={excel} /></td>
  </tr>;
}

/** 仕切の状態の札。幅は固定（字が変わっても隣を動かさない・111） */
function LedgerPill({ kind: pill }: { kind: LedgerPillKind }) {
  const { t } = useI18n();
  // 仮の期日を過ぎた組は、札の字と一言だけ変える（数え方・色・幅は同じ・線主 11-11）
  const soft = pill === 'overdueProvisional';
  const kind: Exclude<LedgerPillKind, 'overdueProvisional'> = soft ? 'overdue' : pill;
  const tone: Record<typeof kind, string> = {
    wait: 'border-line text-content-secondary',
    diff: 'border-amber-500 accent-amber',
    done: 'border-green-600 accent-green',
    locked: 'border-line text-content-secondary',
    unposted: 'border-amber-500 accent-amber',
    legacy: 'border-transparent text-content-tertiary',
    old: 'border-dashed border-line text-content-tertiary',
    payWait: 'border-blue-600 accent-blue',
    part: 'border-blue-600 accent-blue',
    paid: 'border-green-600 accent-green',
    overdue: 'border-red-600 accent-red',
  };
  const title = soft ? t('saleLedger.pay.overdueProvisional') : kind === 'locked' ? t('salesInspection.lock.locked') : kind === 'legacy' ? t('salesInspection.lock.legacy') : kind === 'old' ? t('saleLedger.oldTitle') : undefined;
  const label = soft ? t('saleLedger.pill.overdueProvisional') : kind === 'payWait' || kind === 'part' || kind === 'paid' || kind === 'overdue' ? t(`saleLedger.pill.${kind}`) : t(`saleLedger.state.${kind}`);
  return <span data-testid="sales-ledger-pill" data-kind={kind} data-provisional={soft || undefined} title={title}
    className={`inline-flex h-7 w-[6.5rem] shrink-0 items-center justify-center truncate rounded-full border px-2 text-xs font-semibold ${tone[kind]}`}>{label}</span>;
}

/** 固定列 96+72+104+88+112＝472px＋品名の最低 120px */
const OUR_WEIGHING_MIN_WIDTH = 592;

/** ① 当社の計量。直す前の写しがあれば写し、無ければ今の明細（＝まだ直していない） */
function OurWeighing({ slips, totalKg }: { slips: InspectionSlip[]; totalKg: number }) {
  const { t } = useI18n();
  // 品名は auto。手機の全幅抽屉では固定列 472px が画面を超えて品名が 0 幅になった（11-19・価格表と同じ病）→ 最小幅を持たせ横に流す
  return <div className="overflow-x-auto"><table className="w-full table-fixed text-sm tabular-nums" style={{ minWidth: OUR_WEIGHING_MIN_WIDTH }}>
    <colgroup><col style={{ width: 96 }} /><col style={{ width: 72 }} /><col /><col style={{ width: 104 }} /><col style={{ width: 88 }} /><col style={{ width: 112 }} /></colgroup>
    <thead><tr className="text-xs text-content-secondary">
      <th className="px-1.5 py-1 text-left">{t('salesInspection.col.no')}</th><th className="px-1.5 py-1 text-left">{t('salesInspection.col.plate')}</th>
      <th className="px-1.5 py-1 text-left">{t('salesInspection.col.name')}</th><th className="px-1.5 py-1 text-right">{t('salesInspection.col.net')}</th>
      <th className="px-1.5 py-1 text-right">{t('salesInspection.col.price')}</th><th className="px-1.5 py-1 text-right">{t('salesInspection.col.amount')}</th>
    </tr></thead>
    <tbody className="text-content-secondary">
      {slips.flatMap(s => {
        const base = baselineLines(s.baselineJson);
        const lines = base.length > 0 ? base : s.items.map(it => ({ productName: it.productName ?? '', net: Number(it.netWeight ?? 0), unitPrice: it.unitPrice, amount: it.amount }));
        return lines.map((b, i) => <tr key={`${s.slipId}-${i}`} className={i === 0 ? 'border-t border-line' : ''}>
          <td className="px-1.5 py-1">{i === 0 ? `No.${s.slipNo ?? s.slipId}` : ''}</td>
          <td className="px-1.5 py-1">{i === 0 ? (s.plateNo && s.plateNo !== '0' ? s.plateNo : '—') : ''}</td>
          <td className="truncate px-1.5 py-1" title={b.productName}>{b.productName}</td>
          <td className="px-1.5 py-1 text-right">{num(b.net)} kg</td>
          <td className="px-1.5 py-1 text-right">{b.unitPrice == null ? '' : num(b.unitPrice, 2)}</td>
          <td className="px-1.5 py-1 text-right">{b.amount == null ? '' : formatYen(b.amount)}</td>
        </tr>);
      })}
      <tr className="border-t border-line font-semibold text-content"><td colSpan={3} className="px-1.5 py-1">{t('salesInspection.netTotal')}</td><td className="px-1.5 py-1 text-right">{num(totalKg)} kg</td><td colSpan={2} /></tr>
    </tbody>
  </table></div>;
}

/**
 * この仕切の経緯（第 3 便 C+E）。抽屉を開いたら読む・畳まない。文の組み立ては utils/saleLedgerHistory.ts。
 * 直している間（自動保存）・確定・仕切書・入金で refreshKey が変わったら、少し待って読み直す。読み直す間は前の並びを出したまま（111）。
 * 読めなかったら「記録が無い」とは言わず、読めなかったと言って読み直す釦を出す。
 */
function LedgerHistory({ slips, payments, refreshKey }: { slips: InspectionSlip[]; payments: LedgerPayment[]; refreshKey: string }) {
  const { t } = useI18n();
  const ids = slips.map(s => s.slipId).join(',');
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const shownFor = useRef('');
  useEffect(() => {
    const fresh = shownFor.current !== ids;
    if (fresh) { setEvents(null); setFailed(''); }
    let alive = true;
    const timer = window.setTimeout(() => {
      salesInspectionApi.history(ids.split(',').map(Number))
        .then(r => { if (!alive) return; shownFor.current = ids; setEvents(r.data.events ?? []); setFailed(''); })
        .catch(err => { if (alive) setFailed(getApiErrorMessage(err, t('saleLedger.hist.failed'))); });
    }, fresh ? 0 : HISTORY_REFRESH_MS);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [ids, refreshKey, attempt, t]);
  const lines = useMemo(() => events == null ? null : historyLines(events, { payments }, {
    kg: v => num(v, 1), price: v => num(v, 2), yen: formatYen,
    lineName: (name, line) => t('saleLedger.hist.lineName', { name, line }),
  }), [events, payments, t]);
  const say = (key: string, vars: Record<string, string | number>) => {
    const v = typeof vars.method === 'string' ? { ...vars, method: t(`saleLedger.pay.method.${vars.method}` as Parameters<typeof t>[0]) } : vars;
    return t(key as Parameters<typeof t>[0], v);
  };
  return <section aria-labelledby="ledger-history" className="rounded-lg border border-line px-3 py-2" data-testid="ledger-history">
    <h3 id="ledger-history" className="font-semibold text-content-heading">{t('saleLedger.hist.title')}</h3>
    <div className="mt-2 text-sm">
      {/* 4 つの状態は同じ席で入れ替える（111）。読めなかったときに「記録が無い」とは言わない */}
      {failed ? <p className="flex items-center gap-2 accent-red" role="alert">
        <span className="min-w-0 flex-1">{failed}</span>
        <button type="button" className={`${btn} border-line text-content`} onClick={() => setAttempt(a => a + 1)}>{t('saleLedger.hist.retry')}</button>
      </p>
        : lines == null ? <p className="text-content-secondary">{t('saleLedger.hist.loading')}</p>
        : lines.length === 0 ? <p className="text-content-secondary">{t('saleLedger.hist.none')}</p>
        : <ol className="max-h-80 space-y-1 overflow-auto">{lines.map((l, i) =>
        <li key={`${l.sortKey}-${i}`} className="flex flex-wrap gap-x-3 tabular-nums sm:flex-nowrap">
          <span className="shrink-0 text-content-secondary sm:w-32">{l.when}</span>
          <span className="order-last min-w-0 basis-full break-words sm:order-none sm:flex-1 sm:basis-auto">
            {say(l.key, l.vars)}
            {l.details.length > 0 && <ul className="mt-0.5 space-y-0.5 border-l-2 border-line pl-2 text-content-secondary">
              {l.details.map((d, j) => <li key={j}>{say(d.key, d.vars)}</li>)}
            </ul>}
          </span>
          <span className="ml-auto max-w-[50%] shrink-0 truncate text-right text-content-secondary sm:ml-0 sm:w-20" title={l.by ?? undefined}>{l.by ?? '—'}</span>
        </li>)}</ol>}
    </div>
  </section>;
}

/**
 * 右から出る抽屉。覆いを押す・Escape（最前面のときだけ）・✕ で閉じる。
 * 閉じたら<b>開いていた行の釦</b>へカーソルを返す（無ければ開く前の所）。開く前の所だけに頼ると、
 * クリックで釦にカーソルが乗らない Safari や「次の仕切待ちを開く」で別の行のまま閉じたとき、違う行へ戻る。
 */
function DrawerShell({ returnKey, label, wide, onClose, children }: { returnKey: string; label: string; wide: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(DRAWER_LAYER, true);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current;
    target?.focus({ preventScroll: true });
    return () => {
      const row = [...document.querySelectorAll<HTMLElement>('[data-ledger-open]')].find(el => el.dataset.ledgerOpen === returnKey);
      const back = row ?? (prev?.isConnected ? prev : null);
      back?.focus({ preventScroll: true });
    };
  }, [returnKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || !isTopLayer(DRAWER_LAYER)) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return <div role="presentation" className="fixed inset-0 z-[55]">
    <button type="button" tabIndex={-1} aria-hidden="true" className="absolute inset-0 cursor-default border-0 bg-black/30 p-0" onClick={onClose} />
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-testid="sales-ledger-drawer"
      className={`absolute inset-y-0 right-0 flex w-full flex-col bg-surface-card shadow-2xl outline-none ${wide ? 'md:w-[min(1120px,96vw)]' : 'md:w-[min(820px,96vw)]'}`}>
      {children}
    </div>
  </div>;
}

/** 税理士資料を作ってある月の帯。高さは固定で、押す前（聞く）と後（事実だけ）を同じ席で差し替える */
function TaxNoticeBar({ notice, onAck }: { notice: Exclude<TaxNotice, { kind: 'none' }>; onAck: () => void }) {
  const { t } = useI18n();
  const ask = notice.kind === 'ask';
  const text = t(ask ? 'saleLedger.tax.ask' : 'saleLedger.tax.known', { month: notice.month, made: notice.madeOn, version: notice.version });
  return <div role="status" data-testid="sales-ledger-tax-notice" data-notice={notice.kind}
    className={`flex h-14 shrink-0 items-center gap-3 border-b px-4 text-sm ${ask ? 'accent-amber-border accent-amber-bg' : 'border-line bg-surface-alt text-content-secondary'}`}>
    <p className="line-clamp-2 min-w-0 flex-1 leading-snug" title={text}>{text}</p>
    <button type="button" onClick={onAck} disabled={!ask} aria-hidden={ask ? undefined : true} tabIndex={ask ? undefined : -1} data-testid="sales-ledger-tax-ack"
      className={`${btn} shrink-0 border-amber-500 bg-surface-card text-content ${ask ? '' : 'invisible'}`}>{t('saleLedger.tax.ackButton')}</button>
  </div>;
}

function StateButton({ state, busy, onCheck, onUncheck, onConfirmSale, hold }: { state: SlipState; busy: boolean; onCheck: () => void; onUncheck: () => void; onConfirmSale: () => void;
  /** 「売上に入れる」をいまは押せない理由（税理士資料を作ってある月で、まだ聞いていない） */
  hold?: string }) {
  const { t } = useI18n();
  const base = `${btn} w-[6.5rem]`;
  if (state === 'open') return <button type="button" disabled={busy} onClick={onCheck} className={`${base} border-blue-600 bg-blue-600 text-white`}>{t('salesInspection.check')}</button>;
  if (state === 'negative') return <button type="button" disabled title={t('salesInspection.negativeNet')} className={`${base} border-line`}>{t('salesInspection.check')}</button>;
  if (state === 'checked') return <button type="button" disabled={busy} onClick={onUncheck} title={t('salesInspection.uncheckTitle')} className={`${base} group border-green-600 accent-green`}>
    {/* 平常は「確認済」と言う。押せば外れることは指を載せた時だけ見せる（同じ幅の札の中で差し替え・111） */}
    <span className="group-hover:hidden group-focus-visible:hidden">{t('salesInspection.checkedLabel')}</span>
    <span className="hidden group-hover:inline group-focus-visible:inline">{t('salesInspection.checkedFix')}</span></button>;
  if (state === 'unposted') return <button type="button" disabled={busy || !!hold} onClick={onConfirmSale} title={hold ?? t('salesInspection.confirmSaleTitle')} className={`${base} border-amber-500 accent-amber`}>{t('salesInspection.confirmSale')}</button>;
  return <span className={`${base} border-transparent text-content-tertiary`} title={t(state === 'legacy' ? 'salesInspection.lock.legacy' : 'salesInspection.lock.locked')}>
    {t(state === 'legacy' ? 'salesInspection.lockShort.legacy' : 'salesInspection.lockShort.locked')}</span>;
}

/** 保存の様子。幅は固定（字が変わっても隣を動かさない・111） */
function SaveBadge({ entry, onRetry }: { entry: Entry; onRetry: () => void }) {
  const { t } = useI18n();
  const box = 'inline-flex w-[5.5rem] shrink-0 items-center text-xs';
  if (entry.save === 'saving' || entry.save === 'pending') return <span className={`${box} text-content-secondary`}>{t('salesInspection.saving')}</span>;
  if (entry.save === 'saved') return <span className={`${box} accent-green`}>{t('salesInspection.saved')}</span>;
  if (entry.save === 'blocked') return <span className={`${box} accent-amber`} title={t(`salesInspection.block.${entry.block ?? 'empty'}`)}>{t('salesInspection.notSaved')}</span>;
  if (entry.save === 'error' || entry.save === 'conflict') return <button type="button" onClick={onRetry} title={entry.error} className={`${box} accent-red underline`}>
    {t(entry.save === 'conflict' ? 'salesInspection.reload' : 'salesInspection.retrySave')}</button>;
  return <span className={box} />;
}

function InspectionShortcutDialog({ bindings, onChange, onClose }: { bindings: InspectionBindings; onChange: (b: InspectionBindings) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [recording, setRecording] = useState<InspectionActionId | null>(null);
  const [note, setNote] = useState('');
  const onKey = (id: InspectionActionId, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (recording !== id) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRecording(null); setNote(''); return; }
    const combo = comboFromEvent(e);
    if (!combo) return;
    e.preventDefault(); e.stopPropagation();
    const why = rejectionOf(combo);
    if (why) { setNote(t(`shortcutSettings.reject.${why}`, { key: combo })); return; }
    onChange(assignInspectionCombo(bindings, id, combo));
    setRecording(null); setNote('');
  };
  return <Modal title={t('salesInspection.shortcuts')} ariaLabel={t('salesInspection.shortcuts')} onClose={onClose} maxWidth="max-w-lg">
    <div className="px-4 pb-4 pt-2">
    <p className="mb-2 text-sm text-content-secondary">{t('salesInspection.shortcutHelp')}</p>
    <p className="mb-2 h-5 text-sm accent-red" role="status">{note}</p>
    <ul className="divide-y divide-line">
      {INSPECTION_ACTIONS.map(id => <li key={id} className="flex items-center gap-2 py-1.5">
        <span className="flex-1 text-sm">{t(INSPECTION_LABEL_KEY[id])}</span>
        <button type="button" onClick={ev => { (ev.currentTarget as HTMLButtonElement).focus(); setRecording(id); setNote(''); }} onKeyDown={ev => onKey(id, ev)}
          className={`${btn} w-44 ${recording === id ? 'border-blue-600 text-blue-700 dark:text-blue-400' : 'border-line text-content'}`}>
          {recording === id ? t('shortcutSettings.pressKey') : bindings[id] ?? t('shortcutSettings.unset')}</button>
        <button type="button" disabled={!bindings[id]} onClick={() => onChange(assignInspectionCombo(bindings, id, null))} className={`${btn} border-line text-content-secondary`}>{t('salesInspection.clearKey')}</button>
      </li>)}
    </ul>
    </div>
  </Modal>;
}
