import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CustomerHistoryResponse } from '../../types';
import type { TranslationKey } from '../../i18n';
import { customerApi } from '../../api/customers';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import { formatYen } from '../../utils/money';
import { useCustomerHistoryPanelStore } from '../../stores/useCustomerHistoryPanelStore';
import { CUSTOMER_HISTORY_TRIGGER_ATTR } from '../customerHistoryTrigger';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import PlateCard from '../PlateCard';
import CustomerHistorySlipTable from './CustomerHistorySlipTable';
import CustomerHistoryProductRank from './CustomerHistoryProductRank';
import {
  applyFilters,
  clampToViewport,
  defaultPanelLayout,
  defaultViewState,
  loadPanelLayout,
  loadViewState,
  rankProducts,
  savePanelLayout,
  saveViewState,
  sortSlips,
  summarize,
  toggleExpanded,
  PANEL_MARGIN,
  PANEL_MIN_H,
  PANEL_MIN_W,
  type HistoryPeriod,
  type HistorySortKey,
  type PanelLayout,
  type ViewState,
} from '../../utils/customerHistoryView';

/**
 * 顧客の取引履歴（移行前も含めて全部）を出す<b>浮かぶ面板</b>。
 *
 * <h2>モーダルにしない</h2>
 *
 * <p>この面板は<b>伝票を打ちながら見る</b>ための物。だから
 * <code>role="dialog"</code> も <code>aria-modal</code> も付けない。
 * 開いても焦点を奪わない（打ちかけの重量欄から手が離れない）。
 * 閉じる・畳むは人が押したときだけ。</p>
 *
 * <h2>Escape の条件は 3 つ。1 つでも欠けたら人の操作を奪う</h2>
 * <ol>
 *   <li>自分が最前面の層（`utils/layerStack`）—— 上に何か開いていたらそちらが先</li>
 *   <li>IME の変換中でない（変換の取り消しを奪わない）</li>
 *   <li>焦点が面板の中 —— 伝票を打っている人の Escape は伝票の物</li>
 * </ol>
 *
 * <p>⚠️ `useBackClosesLayer` は使わない。あれは<b>ブラウザの戻る</b>を1つ食べる仕掛けで、
 * 「履歴を見ていたら戻れなくなった」になる。</p>
 *
 * <h2>置き場所</h2>
 *
 * <p>`NewSlip` は全タブの `SlipForm` を同時に mount しているので、
 * <b>この部品は画面に 1 つだけ</b>置く（`pages/NewSlip.tsx`）。
 * 開く側は `useCustomerHistoryPanelStore().openFor(customerId)` を呼ぶだけでよい。</p>
 */

const LAYER_TOKEN = 'new-slip:customerHistory';
/**
 * 履歴パネルの引き金に付ける印。<b>外を押したら閉じる</b>が引き金自身に効かないようにする。
 *
 * <p>付け忘れると、その釦は<b>押しても閉じない</b>（外押しが先に閉じ、直後の toggle が
 * 開き直す）。⚠️ `components/customerHistoryTrigger.ts` から取ること ——
 * 文字列を直に書くと、片方だけ改名したときに<b>静かに</b>効かなくなる。</p>
 */
const TRIGGER_ATTR = CUSTOMER_HISTORY_TRIGGER_ATTR;
/** 1 回の取得の上限。超えたら後端が `truncated` を立てる */
const HISTORY_CAP = 2000;

function todayString(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function viewportW(): number {
  return typeof window === 'undefined' ? 1280 : window.innerWidth;
}
function viewportH(): number {
  return typeof window === 'undefined' ? 800 : window.innerHeight;
}

/**
 * 期間の選択肢。`ViewState` は 'custom'（from/to 指定）も表せるし
 * `applyFilters` も効かせるが、**この便では画面に出さない**
 *（大王へ出す道具立ては 3M / 1Y / 全部 の 3 つ）。
 */
type ToolbarPeriod = Exclude<HistoryPeriod, 'custom'>;
const PERIODS: readonly ToolbarPeriod[] = ['3m', '1y', 'all'];
const PERIOD_LABELS: Record<ToolbarPeriod, TranslationKey> = {
  '3m': 'customerHistory.period.3m',
  '1y': 'customerHistory.period.1y',
  all: 'customerHistory.period.all',
};

export default function CustomerHistoryPanel() {
  const { t } = useI18n();
  const customerId = useCustomerHistoryPanelStore(s => s.customerId);
  const open = useCustomerHistoryPanelStore(s => s.open);
  const collapsed = useCustomerHistoryPanelStore(s => s.collapsed);
  const customerPatch = useCustomerHistoryPanelStore(s => s.customerPatch);
  const openFor = useCustomerHistoryPanelStore(s => s.openFor);
  const close = useCustomerHistoryPanelStore(s => s.close);
  const toggleCollapsed = useCustomerHistoryPanelStore(s => s.toggleCollapsed);

  // 活きているタブの客。**id だけ**を選ぶ（タブの中身が変わるたびに再描画しない）
  const activeTabCustomerId = useSlipTabStore(
    s => s.tabs.find(tab => tab.id === s.activeTabId)?.customerId ?? null
  );

  const [data, setData] = useState<CustomerHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [view, setView] = useState<ViewState>(defaultViewState);
  /**
   * 画面いっぱいに広げているか（大王要望 2026-09-18）。
   *
   * <p>既定の 560px は<b>伝票を打つ人の邪魔をしない</b>ための幅で、
   * 「今日はこの客の 3 年ぶんを見たい」には狭い。だから既定を太らせるのではなく、
   * <b>そのときだけ広げて戻せる</b>口を作る。</p>
   *
   * <p>⚠️ 広げている間も `layout` は<b>書き換えない</b> —— 戻り先を失うと、
   * 畳んだあとに元の位置へ帰れない。憶えている大きさは人が摘みで決めた値のまま。</p>
   *
   * <p>⚠️ <b>憶えない</b>（`savePanelLayout` に入れない）。朝いちばんに伝票を開いた
   * 瞬間、画面いっぱいの履歴が乗っているのは事故に見える。</p>
   */
  const [maximized, setMaximized] = useState(false);
  const [layout, setLayout] = useState<PanelLayout>(() =>
    clampToViewport(loadPanelLayout() ?? defaultPanelLayout(viewportW(), viewportH()), viewportW(), viewportH())
  );

  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const requestRef = useRef(0);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; originW: number; originH: number } | null>(null);

  const expanded = open && !collapsed;
  useLayer(LAYER_TOKEN, expanded);

  /* ── 記憶していた見かたを客ごとに戻す ── */
  useEffect(() => {
    if (customerId == null) return;
    setView(loadViewState(customerId));
  }, [customerId]);

  /* ── 取得。**キャッシュしない**（伝票を切った直後に古い一覧を見せない） ── */
  useEffect(() => {
    if (!open || customerId == null) return;
    const gen = ++requestRef.current;
    setLoading(true);
    setFailed(false);
    setData(null);
    customerApi.getHistory(customerId, { includeVoid: true, cap: HISTORY_CAP })
      .then((res) => {
        // 客を切り替えた後に前の客の応答が届くことがある。届いた順ではなく**世代**で見る
        if (gen !== requestRef.current) return;
        setData(res.data);
        setLoading(false);
      })
      .catch(() => {
        if (gen !== requestRef.current) return;
        setFailed(true);
        setLoading(false);
      });
  }, [open, customerId, reloadToken]);

  /* ── 開いた瞬間に焦点が居た場所を控える（閉じたら返す先） ── */
  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;
  }, [open]);

  /* ── 開くたびに画面の中へ押し戻す。窓の大きさが変わったときも ── */
  useEffect(() => {
    if (!open) return;
    setLayout(l => clampToViewport(l, viewportW(), viewportH()));
    const onResize = () => setLayout(l => clampToViewport(l, viewportW(), viewportH()));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  /* ── 引きずる・大きさを変える（候補ドロップダウンと同じ流儀） ── */
  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (dragRef.current) {
        const { startX, startY, originX, originY } = dragRef.current;
        setLayout(l => clampToViewport(
          { ...l, x: originX + (e.clientX - startX), y: originY + (e.clientY - startY) },
          viewportW(), viewportH(),
        ));
      } else if (resizeRef.current) {
        const { startX, startY, originW, originH } = resizeRef.current;
        setLayout(l => clampToViewport({
          ...l,
          w: Math.max(PANEL_MIN_W, originW + (e.clientX - startX)),
          h: Math.max(PANEL_MIN_H, originH + (e.clientY - startY)),
        }, viewportW(), viewportH()));
      }
    };
    const up = () => {
      if (!dragRef.current && !resizeRef.current) return;
      dragRef.current = null;
      resizeRef.current = null;
      document.body.style.userSelect = '';
      savePanelLayout(layoutRef.current);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    return () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
    };
  }, []);

  const returnFocus = useCallback(() => {
    const active = document.activeElement;
    const inside = !!panelRef.current && !!active && panelRef.current.contains(active);
    if (inside) openerRef.current?.focus?.({ preventScroll: true });
  }, []);

  const handleClose = useCallback(() => {
    const active = document.activeElement;
    const inside = !!panelRef.current && !!active && panelRef.current.contains(active);
    setMaximized(false);
    close();
    if (inside) openerRef.current?.focus?.({ preventScroll: true });
  }, [close]);

  /* ── 外を押したら閉じる（大王裁定 2026-09-18） ──
      「開けた釦をもう一度押す」「外を押す」「Escape」の 3 つを<b>同じ結果</b>にする。
      それまで消す道は題字の × だけで、履歴を見たあと伝票へ戻るのに
      1366px の画面を横切って小さな × を狙う必要があった。

      🔴 `mousedown` の<b>捕捉段</b>で閉じる（`click` ではない）——
      押した先が入力欄なら、この直後の既定動作でそのまま焦点が入る。
      `click` まで待つと「閉じる」と「入力欄を押す」が 1 手ずれる。
      ⚠️ `preventDefault` しない。閉じるのはこちらの都合で、
      押した人がやりたかった操作（入力・釦・選択）は素通りさせる。 */
  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      // 引き金は自分で開閉を持つ。ここで先に閉じると、その直後の toggle が
      // 開き直して<b>押しても閉じない釦</b>になる
      if (target.closest?.(`[${TRIGGER_ATTR}]`)) return;
      // 自分より手前に層があるなら、そこは「外」ではなく別の画面の中
      if (!isTopLayer(LAYER_TOKEN)) return;
      handleClose();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [expanded, handleClose]);

  /* ── Escape。3 つの条件が揃ったときだけ閉じる ── */
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      if (!isTopLayer(LAYER_TOKEN)) return;
      const active = document.activeElement;
      if (!panelRef.current || !active || !panelRef.current.contains(active)) return;
      e.preventDefault();
      e.stopPropagation();
      handleClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [expanded, handleClose]);

  /* ── 見かたの変更は**その客の記憶**として残す ── */
  const updateView = useCallback((next: ViewState) => {
    setView(next);
    if (customerId != null) saveViewState(customerId, next);
  }, [customerId]);

  const today = useMemo(() => todayString(), []);
  const allSlips = useMemo(() => data?.slips ?? [], [data]);
  // 摘要は**絞り込み前**の全部から出す（「通算」は条件で変わらない）
  const summary = useMemo(() => summarize(allSlips), [allSlips]);
  const visible = useMemo(
    () => sortSlips(applyFilters(allSlips, view.filters, today), view.sort),
    [allSlips, view.filters, view.sort, today],
  );
  const productOptions = useMemo(() => rankProducts(allSlips).map(r => r.productName), [allSlips]);

  const customer = data?.customer;
  const name = customerPatch?.name ?? customer?.name ?? '';
  const plateNo = customerPatch?.plateNo ?? customer?.plateNo ?? '';

  if (!open || customerId == null) return null;

  /* ══════ 畳んだ姿 ══════ */
  if (collapsed) {
    return createPortal(
      <button
        type="button"
        data-testid="customer-history-collapsed"
        onClick={() => openFor(customerId)}
        title={t('customerHistory.expand')}
        style={{ position: 'fixed', right: 8, width: 140, height: 36, zIndex: 45 }}
        className="bottom-[calc(72px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:bottom-2 flex items-center justify-center gap-1 rounded-t-lg border border-line bg-surface-card shadow-lg text-2xs text-content truncate px-2"
      >
        <span className="truncate">{t('customerHistory.collapsedLabel', { name })}</span>
        <span aria-hidden="true">▴</span>
      </button>,
      document.body,
    );
  }

  const toggleProduct = (product: string) => {
    const products = view.filters.products.includes(product)
      ? view.filters.products.filter(p => p !== product)
      : [...view.filters.products, product];
    updateView({ ...view, filters: { ...view.filters, products } });
  };

  const setPeriod = (period: HistoryPeriod) =>
    updateView({ ...view, filters: { ...view.filters, period } });

  const setSort = (key: HistorySortKey) =>
    updateView({
      ...view,
      sort: view.sort.key === key
        ? { key, dir: view.sort.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'desc' },
    });

  const defaults = defaultViewState().filters;
  const filtersActive =
    view.filters.period !== defaults.period
    || view.filters.products.length > 0
    || view.filters.keyword.trim() !== ''
    || view.filters.amountMin != null
    || view.filters.amountMax != null
    || view.filters.showVoid !== defaults.showVoid;

  const chip = (active: boolean) =>
    `system-action max-md:min-h-touch px-2 py-0.5 rounded border text-2xs whitespace-nowrap ${
      active ? 'border-blue-400 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300' : 'border-line text-content-secondary'
    }`;

  /* ══════ 広げた姿 ══════ */
  return createPortal(
    <div
      ref={panelRef}
      data-testid="customer-history-panel"
      role="complementary"
      aria-label={t('customerHistory.ariaLabel', { name })}
      style={maximized
        ? { position: 'fixed', inset: PANEL_MARGIN, zIndex: 45 }
        : { position: 'fixed', left: layout.x, top: layout.y, width: layout.w, height: layout.h, zIndex: 45 }}
      className="flex flex-col rounded-lg border border-line bg-surface-card shadow-2xl overflow-hidden"
    >
      {/* ── 見出し。ここを掴んで動かす ──
          掴んで動かすのは<b>鼠標だけの便利</b>で、これが無くても面板は全部使える
          （位置は既定で入力欄を塞がない右下）。キーボードで動かす仕掛けは足さない —
          Tab の順路に「動かす」を挟むと、履歴を読むまでに 4 回 Tab を押すことになる。 */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        data-testid="customer-history-drag"
        onMouseDown={(e) => {
          if (maximized) return; // 画面いっぱいのときは動かす先が無い
          if ((e.target as HTMLElement).closest('button')) return;
          e.preventDefault();
          dragRef.current = { startX: e.clientX, startY: e.clientY, originX: layout.x, originY: layout.y };
          document.body.style.userSelect = 'none';
        }}
        title={t('customerHistory.drag')}
        className={`flex items-center gap-2 px-2 py-1 border-b border-line bg-surface-alt select-none ${
          maximized ? '' : 'cursor-move'
        }`}
      >
        <span className="text-2xs font-bold text-content truncate">{name || t('customerHistory.title')}</span>
        {plateNo && (
          <PlateCard
            region={customerPatch?.plateRegion ?? customer?.plateRegion ?? ''}
            plateClass={customerPatch?.plateClass ?? customer?.plateClass}
            plateKana={customerPatch?.plateKana ?? customer?.plateKana}
            plateNo={plateNo}
            compact
          />
        )}
        {activeTabCustomerId != null && activeTabCustomerId !== customerId && (
          <button
            type="button"
            data-testid="customer-history-match-tab"
            onClick={() => openFor(activeTabCustomerId)}
            className="system-action max-md:min-h-touch px-2 py-0.5 rounded border border-line text-3xs text-content-secondary hover:bg-surface-hover whitespace-nowrap"
          >
            {t('customerHistory.matchTab')}
          </button>
        )}
        <span className="flex-1" />
        <button
          type="button"
          data-testid="customer-history-maximize"
          aria-pressed={maximized}
          onClick={() => setMaximized(v => !v)}
          title={t(maximized ? 'customerHistory.restore' : 'customerHistory.maximize')}
          aria-label={t(maximized ? 'customerHistory.restore' : 'customerHistory.maximize')}
          className="system-action system-action--inline max-md:min-h-touch px-1 text-content-secondary"
        >
          {maximized ? '⤡' : '⤢'}
        </button>
        <button
          type="button"
          data-testid="customer-history-collapse"
          onClick={() => { returnFocus(); toggleCollapsed(); }}
          title={t('customerHistory.collapse')}
          aria-label={t('customerHistory.collapse')}
          className="system-action system-action--inline max-md:min-h-touch px-1 text-content-secondary"
        >
          ▾
        </button>
        <button
          type="button"
          data-testid="customer-history-close"
          onClick={handleClose}
          title={t('customerHistory.close')}
          aria-label={t('customerHistory.close')}
          className="system-action system-action--inline max-md:min-h-touch px-1 text-content-secondary"
        >
          ×
        </button>
      </div>

      {/* ── 摘要。**絞り込みでは変わらない通算** ── */}
      <div className="flex items-center gap-2 flex-wrap px-2 py-1 border-b border-line text-2xs text-content-secondary">
        <span data-testid="customer-history-count" className="font-bold text-content tabular-nums">
          {t('customerHistory.summaryCount', { count: summary.settledCount })}
        </span>
        {summary.archivedCount > 0 && (
          <span className="tabular-nums">{t('customerHistory.summaryArchived', { count: summary.archivedCount })}</span>
        )}
        <span data-testid="customer-history-amount" className="tabular-nums">
          {t('customerHistory.summaryAmount', { amount: formatYen(summary.totalAmount) })}
        </span>
        {summary.firstDate && <span className="tabular-nums">{t('customerHistory.summaryFirst', { date: summary.firstDate })}</span>}
        {summary.lastDate && <span className="tabular-nums">{t('customerHistory.summaryLast', { date: summary.lastDate })}</span>}
        {summary.usualProduct && (
          <span className="accent-amber">{t('customerHistory.summaryUsual', { product: summary.usualProduct })}</span>
        )}
      </div>

      {/* ── 道具立て ── */}
      <div className="flex items-center gap-1 flex-wrap px-2 py-1 border-b border-line">
        <button
          type="button"
          data-testid="customer-history-view-slips"
          onClick={() => updateView({ ...view, view: 'slips' })}
          className={chip(view.view === 'slips')}
        >
          {t('customerHistory.view.slips')}
        </button>
        <button
          type="button"
          data-testid="customer-history-view-products"
          onClick={() => updateView({ ...view, view: 'products' })}
          className={chip(view.view === 'products')}
        >
          {t('customerHistory.view.products')}
        </button>
        <span className="w-px h-4 bg-line mx-1" />
        {PERIODS.map(p => (
          <button key={p} type="button" onClick={() => setPeriod(p)} className={chip(view.filters.period === p)}>
            {t(PERIOD_LABELS[p])}
          </button>
        ))}
        <input
          type="search"
          value={view.filters.keyword}
          onChange={e => updateView({ ...view, filters: { ...view.filters, keyword: e.target.value } })}
          placeholder={t('customerHistory.filter.keyword')}
          aria-label={t('customerHistory.filter.keyword')}
          data-testid="customer-history-keyword"
          className="system-field max-md:min-h-touch w-24 px-1 py-0.5 rounded border border-line bg-surface-input text-2xs"
        />
        <input
          type="number"
          value={view.filters.amountMin ?? ''}
          onChange={e => updateView({
            ...view,
            filters: { ...view.filters, amountMin: e.target.value === '' ? undefined : Number(e.target.value) },
          })}
          placeholder={t('customerHistory.filter.amountMin')}
          aria-label={t('customerHistory.filter.amountMin')}
          data-testid="customer-history-amount-min"
          className="system-field max-md:min-h-touch w-20 px-1 py-0.5 rounded border border-line bg-surface-input text-2xs tabular-nums"
        />
        <input
          type="number"
          value={view.filters.amountMax ?? ''}
          onChange={e => updateView({
            ...view,
            filters: { ...view.filters, amountMax: e.target.value === '' ? undefined : Number(e.target.value) },
          })}
          placeholder={t('customerHistory.filter.amountMax')}
          aria-label={t('customerHistory.filter.amountMax')}
          data-testid="customer-history-amount-max"
          className="system-field max-md:min-h-touch w-20 px-1 py-0.5 rounded border border-line bg-surface-input text-2xs tabular-nums"
        />
        <label className="flex items-center gap-1 text-2xs text-content-secondary whitespace-nowrap">
          <input
            type="checkbox"
            data-testid="customer-history-show-void"
            checked={view.filters.showVoid}
            onChange={e => updateView({ ...view, filters: { ...view.filters, showVoid: e.target.checked } })}
          />
          {t('customerHistory.filter.showVoid')}
        </label>
        {/* 🔴 絞り込みは**客ごとに憶える**ので、次に開いたときも効いたままになる。
            「条件に合う取引がありません」で行き止まりにしないための出口を必ず出す。 */}
        {filtersActive && (
          <button
            type="button"
            data-testid="customer-history-clear"
            onClick={() => updateView({ ...view, filters: defaultViewState().filters })}
            className="system-action max-md:min-h-touch px-2 py-0.5 rounded border border-line text-2xs text-content-secondary whitespace-nowrap"
          >
            {t('customerHistory.filter.clear')}
          </button>
        )}
        <span className="ml-auto text-3xs text-content-tertiary tabular-nums">
          {t('customerHistory.shownCount', { count: visible.length })}
        </span>
      </div>

      {/* ── 品目の絞り込み（押した品目を含む伝票だけ残す） ── */}
      {productOptions.length > 0 && view.view === 'slips' && (
        <div
          role="group"
          aria-label={t('customerHistory.filter.products')}
          className="flex items-center gap-1 px-2 py-1 border-b border-line overflow-x-auto"
          data-testid="customer-history-products"
        >
          {productOptions.map(product => (
            <button
              key={product}
              type="button"
              onClick={() => toggleProduct(product)}
              className={chip(view.filters.products.includes(product))}
            >
              {product}
            </button>
          ))}
        </div>
      )}

      {/* ── 中身 ── */}
      {loading && (
        <p data-testid="customer-history-loading" className="p-3 text-2xs text-content-secondary">
          {t('customerHistory.loading')}
        </p>
      )}
      {failed && (
        <div className="p-3 flex items-center gap-2">
          <span data-testid="customer-history-error" className="text-2xs accent-amber">{t('customerHistory.loadFailed')}</span>
          <button
            type="button"
            data-testid="customer-history-retry"
            onClick={() => setReloadToken(v => v + 1)}
            className="system-action max-md:min-h-touch px-2 py-0.5 rounded border border-line text-2xs text-content"
          >
            {t('customerHistory.retry')}
          </button>
        </div>
      )}
      {!loading && !failed && data && (
        <>
          {data.truncated && (
            <p data-testid="customer-history-truncated" className="px-2 py-1 text-3xs accent-amber border-b border-line">
              {t('customerHistory.truncated')}
            </p>
          )}
          {visible.length === 0 ? (
            <p data-testid="customer-history-empty" className="p-3 text-2xs text-content-secondary">
              {allSlips.length === 0 ? t('customerHistory.empty') : t('customerHistory.emptyFiltered')}
            </p>
          ) : view.view === 'products' ? (
            <CustomerHistoryProductRank slips={visible} />
          ) : (
            <CustomerHistorySlipTable
              slips={visible}
              expanded={view.expanded}
              sort={view.sort}
              onSort={setSort}
              onToggleExpand={key => updateView({ ...view, expanded: toggleExpanded(view.expanded, key) })}
            />
          )}
        </>
      )}

      {/* ── 右下の摘み。大きさは顧客を跨いで憶える。
             画面いっぱいのときは出さない —— 大きさを決めているのは窓のほう ── */}
      {!maximized && <button
        type="button"
        data-testid="customer-history-resize"
        aria-label={t('customerHistory.resize')}
        title={t('customerHistory.resize')}
        onMouseDown={(e) => {
          e.preventDefault();
          resizeRef.current = { startX: e.clientX, startY: e.clientY, originW: layout.w, originH: layout.h };
          document.body.style.userSelect = 'none';
        }}
        style={{ position: 'absolute', right: 0, bottom: 0, width: 16, height: 16, cursor: 'nwse-resize' }}
        className="text-content-tertiary leading-none"
      >
        ◢
      </button>}
    </div>,
    document.body,
  );
}
