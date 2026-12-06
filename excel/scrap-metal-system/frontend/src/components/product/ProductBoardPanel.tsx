import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useProductStore } from '../../stores/useProductStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { productApi } from '../../api/products';
import { categoryApi } from '../../api/categories';
import { slipApi } from '../../api/slips';
import { priceCenterApi, type ProductPriceRelation } from '../../api/priceCenter';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import type { Product, ProductCategory, ProductUpdateWithReason, TaxMaterialClassification } from '../../types';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { parseWeightDeduction, planRelationChange, formatSignedDelta, type RelationPlan } from '../../utils/productRules';
import { i18nNamesPatch } from '../../utils/productI18nNames';
import { TAX_MATERIAL_LABEL_KEYS, TAX_MATERIAL_VALUES } from '../../utils/taxMaterial';
import {
  UNCATEGORIZED_KEY, boardOrder, buildBoardGroups, bulkPreviewPrice, categoryTone, defaultDustRateFor,
  GRID_PANE_ATTR, deleteEligibility, dirtyFields, isDuplicateName, isOutsideGridPane, parsePriceInput, popDelta, priceTypo, saleFace, searchHits, stepSelection,
  type BoardGroup, type DirtyField,
} from '../../utils/productBoard';
import type { CardSubLine } from '../../utils/productBoardCard';
import { setPopGate } from '../../utils/popGate';
import { cardCommit, cardDraftPending, cardSubLine, pendingDraftLines, weekBuyDeltas, weekPeriod } from '../../utils/productBoardCard';
import { jstToday } from '../../utils/priceHistoryStats';
import { topLayer } from '../../utils/layerStack';
import { productActionReason } from '../../utils/productMerge';
import ProductMergeDialog from './ProductMergeDialog';
import PageShortcutDialog from '../PageShortcutDialog';
import { usePageShortcuts } from '../../hooks/usePageShortcuts';
import { PRODUCT_BOARD_SHORTCUTS } from '../../utils/productBoardShortcuts';
import RelationProductCombobox from './RelationProductCombobox';
import ProductPriceHistory from './ProductPriceHistory';
import I18nImport from './ProductI18nImport';
import ProductPriceGrid, { type LeaveHandle } from './ProductPriceGrid';
import FloatingNotice from '../ui/FloatingNotice';
import LoadCheckFailed from '../ui/LoadCheckFailed';
import LoadFailedPanel from '../ui/LoadFailedPanel';
import StaleNotice from '../ui/StaleNotice';
import SelectField from '../ui/SelectField';

/**
 * 商品管理の盤面（大王 2026-10-22・草稿 v3 TQ5XCdpD7oHNbQbh9FDa8E・方案 1）。
 * 分類ごとの盤面＋右の編集欄。表の「変更」→行内編集→「保存」の 3 手を、押して打って Enter の 1 手にした。
 *
 * - 裁定② 「即削除」の切替は無い。削除は伝票で一度も使っていない商品だけ（毎回確かめる）。
 *   停止はすぐ効いて 8 秒だけ元に戻せる。押せない削除は灰色で理由を言う。
 * - 裁定③ 値段は Enter で保存・8 秒だけ元に戻せる・履歴は残る。±30% を超える／桁が変わるときだけ
 *   先に黄色で確かめる。元に戻せるのは 1 件ずつの変更だけ（まとめて変えたものは戻さない）。
 * - 保存釦（10-24 草稿 v1 XrMr5U1RTPJWKVECGmZRuo）: 編集欄の一番下に「保存」を 1 つ。直した欄は青い点・青枠・「前：」。
 *   Enter は今まで通りすぐ保存（同じ釦を押したのと同じ）。打ちかけのまま別の商品・↑↓・分類・別の画面へ行こうとしたら
 *   「保存して移る／保存しない／戻る」を聞く（前は黙って消えていた）。何も動かさない（裁定 111）。
 * - 価格表（10-27 草稿 XxEAFyLwKjwamDkekdNYAV・裁定 155〔仮番〕）: 右上の「価格表」で開く 2 つ目の見方。
 *   価格表の品名を押すと同じ編集欄が表の上に重なる。
 * - 盤面で直接改价（11-20 D 稿 DdU9utkGeoVAS3aqJKKsxz・裁定 299〔仮番〕＝155 の「既定は価格表」を覆す）:
 *   入ると分類盤面が既定。カードの買値の欄を押して打って Enter（114 の Enter 保存をカードへ広げる）。
 *   保存の口は右欄と同じ saveEdits。右欄の既定は調価履歴、1000px 未満は下からの引き出し。
 * 判断は全部 `utils/productBoard.ts`（JSX に条件を書かない・並行窓口の作法 ⑦）。
 */

const UNDO_MS = 8000;
const CATEGORY_COLORS = [
  '#475569', '#b45309', '#c2410c', '#a16207', '#047857',
  '#0369a1', '#4338ca', '#0f766e', '#6d28d9', '#b91c1c',
  '#be185d', '#0e7490', '#15803d', '#7c3aed', '#dc2626',
];

type Pane =
  | { kind: 'none' }
  | { kind: 'edit'; id: number }
  | { kind: 'new'; category: string }
  | { kind: 'bulk' }
  | { kind: 'category'; id: number | null };

const yen = (n: number, locale: string) => n.toLocaleString(locale);

/** 未保存の在りか（離れる前に聞く順） */
type LeaveKey = 'edit' | 'board' | 'grid';
const LEAVE_KEYS: readonly LeaveKey[] = ['edit', 'board', 'grid'];

/** 編集欄が親へ見せる口。離れる前の確認だけが読む */
interface EditHandle extends LeaveHandle {
  dirty: DirtyField[];
  /** 快捷键の「削除」: 確認の浮き層を開くだけ（消せない商品なら何もしない） */
  askDelete: () => void;
}

export default function ProductBoardPanel() {
  const { t, locale } = useI18n();
  const { categories, fetchProducts, fetchCategories } = useProductStore();
  const role = useAuthStore(s => s.role);
  const operatorName = useAuthStore(s => s.operatorName) ?? '';
  const isAdmin = role === 'ADMIN';
  // 値段の権限は単品の保存（PUT /products/{id}・役割の制限なし）と同じ。ログインしていれば直せる（細則 7）
  const [mode, setMode] = useState<'grid' | 'board'>('board');

  const [all, setAll] = useState<Product[]>([]);
  const [usage, setUsage] = useState<Map<number, number> | null>(null);
  const [relations, setRelations] = useState<ProductPriceRelation[]>([]);
  const [lastSale, setLastSale] = useState<Map<string, number> | null>(null);
  const [view, setView] = useState<'active' | 'stopped'>('active');
  const [search, setSearch] = useState('');
  const [pane, setPane] = useState<Pane>({ kind: 'none' });
  /** 右欄の頁签（D 稿 DdU9utkG）。既定は調価履歴（裁定 299）。商品を替えても選んだ頁签のまま */
  const [paneTab, setPaneTab] = useState<'history' | 'edit'>('history');
  const [bulkIds, setBulkIds] = useState<Set<number>>(new Set());
  const [pendingMove, setPendingMove] = useState<{ product: Product; target: ProductCategory } | null>(null);
  /** 「他の商品へ統合…」の窓を開いている商品 */
  const [mergeSource, setMergeSource] = useState<Product | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [dragCat, setDragCat] = useState<number | null>(null);
  const [dragProduct, setDragProduct] = useState<number | null>(null);
  const [dropHeader, setDropHeader] = useState<string | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  // ---- カードで直接改价（裁定 299） ----
  /** 打ちかけ（Enter を押していない値）。青い格で残す */
  const [drafts, setDrafts] = useState<Map<number, string>>(new Map());
  /** この画面で直す前の買値（下の行の「前 X」）。連動して動いた商品も入る */
  const [sessionWas, setSessionWas] = useState<Map<number, number>>(new Map());
  /** 別の人が先に直していた商品 → その人の値（赤い格・上書きしない） */
  const [conflicts, setConflicts] = useState<Map<number, number>>(new Map());
  /** ±30% の黄色の浮き層を開いているカード */
  const [cardTypo, setCardTypo] = useState<{ id: number; value: number } | null>(null);
  /** 7 天の買値の動き（下の行）。読めなければ空（出さないだけ） */
  const [weekDiff, setWeekDiff] = useState<Map<number, number>>(new Map());
  const boardEl = useRef<HTMLDivElement>(null);
  const cardBusy = useRef(new Set<number>());
  const editRef = useRef<EditHandle | null>(null);
  const gridRef = useRef<LeaveHandle | null>(null);
  /** 盤面のカードの打ちかけ（青い格・裁定 299） */
  const boardRef = useRef<LeaveHandle | null>(null);
  /** 未保存の在りか。打ちかけがあるときだけ口を返す */
  const handleOf = useCallback((key: LeaveKey): LeaveHandle | null => {
    const h = key === 'edit' ? editRef.current : key === 'board' ? boardRef.current : gridRef.current;
    return h && h.dirty.length > 0 ? h : null;
  }, []);
  /** rest: この確認のあと続けて聞く所（画面ごと離れるときだけ。価格表の中で編集欄を閉じるだけなら表は消えない） */
  const [leave, setLeave] = useState<{ go: () => void; key: LeaveKey; handle: LeaveHandle; rest: LeaveKey[] } | null>(null);
  /** 打ちかけの編集欄、盤面のカード、価格表の未保存の順。どれも無ければ null */
  const dirtyHandle = useCallback((): LeaveHandle | null => handleOf('edit') ?? handleOf('board') ?? handleOf('grid'), [handleOf]);
  const navigate = useNavigate();
  const location = useLocation();

  // 停止中も数えるので、この画面だけ /products/all を自前で持つ。
  // store の一覧（使用中だけ）は伝票入力の商品選択も読むので、そちらへ停止中を混ぜない。
  const [boardFailed, setBoardFailed] = useState(false);
  const [boardLastOk, setBoardLastOk] = useState<Date | null>(null);
  const [relationsFailed, setRelationsFailed] = useState(false);
  const reload = useCallback(async (): Promise<Product[]> => {
    try {
      const res = await productApi.getAllIncludeInactive();
      setAll(res.data);
      setBoardFailed(false);
      setBoardLastOk(new Date());
      void fetchProducts();
      return res.data;
    } catch {
      // 商品 0 と見せない。今の盤面は残し、最初から読めないときは盤面の場所で言う
      setBoardFailed(true);
      return [];
    }
  }, [fetchProducts]);
  const loadUsage = useCallback(async () => {
    try {
      const res = await productApi.usageCounts();
      setUsage(new Map(Object.entries(res.data).map(([k, v]) => [Number(k), v])));
    } catch {
      setUsage(null); // 取れなければ削除は押させない（deleteEligibility の unknown）
    }
  }, []);
  const loadRelations = useCallback(async () => {
    try {
      const res = await priceCenterApi.getProductPriceRelations();
      setRelations(res.data ?? []);
      setRelationsFailed(false);
    } catch {
      // 読めなくても盤面は使えるが、「連動なし」と見せない
      setRelations([]);
      setRelationsFailed(true);
    }
  }, []);

  useEffect(() => {
    void reload();
    void loadUsage();
    void loadRelations();
    slipApi.salePriceReferences()
      .then(res => setLastSale(new Map(res.data.map(r => [r.productName, r.unitPrice]))))
      .catch(() => setLastSale(null));
  }, [reload, loadUsage, loadRelations]);

  const byId = useMemo(() => new Map(all.map(p => [p.id, p])), [all]);
  const relationByDependent = useMemo(() => new Map(relations.map(r => [r.dependentProductId, r])), [relations]);
  const activeCount = useMemo(() => all.filter(p => p.isActive !== false).length, [all]);
  const stoppedCount = all.length - activeCount;
  const visible = useMemo(
    () => all.filter(p => (view === 'active' ? p.isActive !== false : p.isActive === false)), [all, view]);
  const groups = useMemo(() => buildBoardGroups(visible, categories), [visible, categories]);
  const order = useMemo(() => boardOrder(groups), [groups]);
  const hits = useMemo(() => searchHits(visible, search), [visible, search]);
  const selectedId = pane.kind === 'edit' ? pane.id : null;
  const selected = selectedId != null ? byId.get(selectedId) ?? null : null;
  const activeCategories = useMemo(
    () => [...categories].filter(c => c.isActive !== false).sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id),
    [categories]);

  /** 打ちかけの欄があれば、行く前に「保存して移る／保存しない／戻る」を聞く（10-24 草稿 v1） */
  const guard = useCallback((go: () => void) => {
    const handle = handleOf('edit');
    if (handle) setLeave(cur => cur ?? { go, key: 'edit', handle, rest: [] });
    else go();
  }, [handleOf]);
  /** 盤面のカード・価格表の未保存も含めて聞く（見方の切替・別の画面へ）。商品を替えるだけなら guard だけ */
  const guardAll = useCallback((go: () => void) => {
    const keys = LEAVE_KEYS.filter(k => handleOf(k));
    if (keys.length > 0) setLeave(cur => cur ?? { go, key: keys[0], handle: handleOf(keys[0])!, rest: keys.slice(1) });
    else go();
  }, [handleOf]);
  /**
   * 今の確認が片付いた。ほかにまだ未保存があれば続けて聞き（裁定 155 ⑦・黙って捨てない）、無ければ移る。
   * 盤面のカードの「保存しない」は青い格を消す（見方を替えて戻ったときに古い打ちかけを出さない）
   */
  const finishLeave = useCallback((done: { go: () => void; key: LeaveKey; rest: LeaveKey[] }, discarded: boolean) => {
    if (discarded && done.key === 'board') { setDrafts(new Map()); setCardTypo(null); }
    const [next, ...rest] = done.rest.filter(k => handleOf(k));
    if (next) {
      setLeave({ go: done.go, key: next, handle: handleOf(next)!, rest });
      return;
    }
    setLeave(null);
    done.go();
  }, [handleOf]);
  const openPane = useCallback((next: Pane) => guard(() => setPane(next)), [guard]);
  // 1000px 未満は右欄が下からの引き出しになるので、もう巻き上げない（裁定 299）
  const selectNow = useCallback((id: number | null) => {
    setPane(id == null ? { kind: 'none' } : { kind: 'edit', id });
  }, []);
  const select = useCallback((id: number | null) => guard(() => selectNow(id)), [guard, selectNow]);
  const step = useCallback((delta: 1 | -1) => select(stepSelection(order, selectedId, delta)), [order, selectedId, select]);
  /** 編集欄が保存し終えてから動くとき（買値欄の ↑↓）。もう聞くことは無い */
  const stepNow = useCallback((delta: 1 | -1) => selectNow(stepSelection(order, selectedId, delta)), [order, selectedId, selectNow]);

  // 別の画面へ: BrowserRouter は data router ではなく useBlocker が使えないので、同源の a を capture で止める
  // （DailyCashSettlementPage と同じ）。a ではない釦（価格管理の上のタブ・見出しの「戻る」・登出・導覧の再生）は
  // data-leave-guard を付けて止め、「保存して移る／保存しない」のあとで同じ釦を押し直す。
  // ブラウザの戻る／進むは下の popstate で取り消して聞く。閉じる・再読込はブラウザ自身の確認しか出せない。
  // ⚠️ 新しく a でない釦で別の画面へ飛ばすときは data-leave-guard を付ける（付けないと黙って捨てる）。
  const passGuard = useRef(false);
  /** 「離れる」と決まった後。見出しの「戻る」は navigate(-1) で popstate が遅れて来るので、そこで聞き直さない */
  const leaving = useRef(false);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const handle = dirtyHandle();
      if (passGuard.current || !handle) return;
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const tab = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-leave-guard]') : null;
      if (tab) {
        event.preventDefault();
        event.stopPropagation();
        guardAll(() => { leaving.current = true; passGuard.current = true; try { tab.click(); } finally { passGuard.current = false; } });
        return;
      }
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const to = new URL(anchor.href, window.location.href);
      if (to.origin !== window.location.origin) return;
      const next = `${to.pathname}${to.search}${to.hash}`;
      if (next === `${location.pathname}${location.search}${location.hash}`) return;
      event.preventDefault();
      event.stopPropagation();
      guardAll(() => { leaving.current = true; navigate(next); });
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyHandle()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [dirtyHandle, guardAll, location.hash, location.pathname, location.search, navigate]);

  // ブラウザの戻る／進む（裁定 126「別の頁」）。React Router が受け取る前に popGate で止めて同じ歩数だけ戻し、
  // 聞いたあとで改めて行く。履歴に印を積む方式（useBackClosesLayer）は使わない: 見出しの「戻る」の navigate(-1) が
  // 印を外すだけになり、画面を離れられなくなる。未保存が無いときは何もしない（営業の動きを変えない）。
  const atIdx = useRef<unknown>(null);
  const undoingPop = useRef(false);
  useEffect(() => {
    atIdx.current = (window.history.state as { idx?: unknown } | null)?.idx;
    leaving.current = false;
  }, [location]);
  useEffect(() => setPopGate((event) => {
    if (undoingPop.current) {
      undoingPop.current = false;
      return true;
    }
    if (leaving.current || !dirtyHandle()) return false;
    const delta = popDelta((event.state as { idx?: unknown } | null)?.idx, atIdx.current);
    if (delta == null) return false; // 位置が読めない履歴は取り消せないので通す（止めると戻れなくなる）
    undoingPop.current = true;
    window.history.go(-delta);
    guardAll(() => { leaving.current = true; window.history.go(delta); });
    return true;
  }), [dirtyHandle, guardAll]);

  // 価格表の右の編集欄は、欄の外を押したら ✕ と同じに閉じる（大王 2026-10-31）。打ちかけがあれば ✕ と同じく
  // 「保存して移る／保存しない／戻る」を聞き、その押下は通さない（裏の格が編集を始めない）。打ちかけが無ければ
  // 閉じたうえで押した物もそのまま効く。欄の中で押し始めて外で離した（文字の選択）ものは数えない。
  const gridPaneOpen = mode === 'grid' && ((pane.kind === 'edit' && selected != null) || pane.kind === 'new');
  useEffect(() => {
    if (!gridPaneOpen || leave) return;
    const paneEl = () => document.querySelector(`[${GRID_PANE_ATTR}]`);
    let downInside = false;
    const onDown = (event: PointerEvent) => { downInside = !isOutsideGridPane(event.target, paneEl()); };
    const onClick = (event: MouseEvent) => {
      const startedInside = downInside;
      downInside = false;
      if (startedInside || event.button !== 0 || !isOutsideGridPane(event.target, paneEl())) return;
      const handle = handleOf('edit');
      const close = () => setPane({ kind: 'none' });
      if (!handle) { close(); return; }
      event.preventDefault();
      event.stopPropagation();
      setLeave(cur => cur ?? { go: close, key: 'edit', handle, rest: [] });
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('click', onClick, true);
    };
  }, [gridPaneOpen, leave, handleOf]);

  // 入力欄の外で ↑↓ を押したら盤面を辿る（入力欄の中は各欄が自分で扱う）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      // 上に窓（統合など）が開いている間は後ろの商品を替えない
      if (topLayer() != null) return;
      if (mode !== 'board' || (pane.kind !== 'edit' && pane.kind !== 'none')) return;
      e.preventDefault();
      step(e.key === 'ArrowDown' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, pane.kind, step]);

  // ---------- 保存と「元に戻す」 ----------

  const undoable = (message: string, undo: () => Promise<unknown>) => {
    toast(message, {
      duration: UNDO_MS,
      action: {
        label: t('productBoard.undo'),
        onClick: () => {
          undo()
            .then(() => { toast.success(t('productBoard.undone')); return reload(); })
            .catch(err => toast.error(getApiErrorMessage(err, t('productBoard.failed'))));
        },
      },
    });
  };

  /**
   * 保存釦（と Enter）: 直した欄を 1 回の更新で送り、元に戻すも 1 回で全部戻す（草稿 v1 の「1 回分まとめて」）。
   * 履歴は後端が欄ごとに残す。買値を変えたときだけ操作者を付ける（価格履歴の「誰が」）。
   */
  const saveEdits = async (p: Product, patch: ProductUpdateWithReason, inverse: ProductUpdateWithReason, plan: RelationPlan, summary: string) => {
    const hasPatch = Object.keys(patch).length > 0;
    const send = (body: ProductUpdateWithReason) => ('unitPrice' in body
      ? productApi.update(p.id, body, operatorName || undefined) : productApi.update(p.id, body));
    const dependents = 'unitPrice' in patch
      ? relations.filter(r => r.baseProductId === p.id).map(r => byId.get(r.dependentProductId)).filter((d): d is Product => !!d)
      : [];
    if (hasPatch) {
      try {
        await send({ ...patch, changeSource: 'BOARD' });
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('productBoard.failed')));
        return false;
      }
    }
    if (plan.kind === 'save' || plan.kind === 'delete') {
      try {
        if (plan.kind === 'save') {
          await priceCenterApi.saveProductPriceRelation({ dependentProductId: p.id, baseProductId: plan.baseProductId, fixedDelta: plan.fixedDelta });
          toast.success(t('productBoard.relSaved', { n: p.name, r: byId.get(plan.baseProductId)?.name ?? '' }));
        } else {
          await priceCenterApi.deleteProductPriceRelation(p.id);
          toast.success(t('productBoard.relOffDone', { n: p.name }));
        }
      } catch (err) {
        // 先に送った欄はもう入っている（連動だけ失敗）。連動の欄は未保存のまま残るので、そのまま押し直せる
        toast.error(getApiErrorMessage(err, t('productList.relation.saveFailed')),
          hasPatch ? { description: t('productBoard.restSaved') } : undefined);
        if (hasPatch) await reload();
        return false;
      }
    }
    const [list] = await Promise.all([reload(), plan.kind === 'none' ? Promise.resolve() : loadRelations()]);
    if (hasPatch) undoable(summary, () => send({ ...inverse, changeSource: 'UNDO' }));
    // 連動している商品は後端がその場で「基準＋差額」へ揃える。黙って変わらないよう一言ずつ出す
    const after = new Map(list.map(x => [x.id, x]));
    for (const d of dependents) {
      const now = after.get(d.id);
      if (now && now.unitPrice !== d.unitPrice) {
        toast(t('productBoard.rel', { n: d.name, a: yen(d.unitPrice, locale), b: yen(now.unitPrice, locale) }), { duration: UNDO_MS });
      }
    }
    return true;
  };

  /** ダスト率・固定控除・分類など、値段以外の 1 項目。逆向きの patch で元に戻す */
  const saveFields = async (p: Product, patch: Partial<Product> & { categoryId?: number }, inverse: Partial<Product> & { categoryId?: number }) => {
    try {
      await productApi.update(p.id, patch);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productBoard.failed')));
      return false;
    }
    await reload();
    if (patch.category !== undefined) void fetchCategories();
    undoable(t('productBoard.savedField', { n: p.name }), () => productApi.update(p.id, inverse));
    return true;
  };

  const toggleActive = async (p: Product) => {
    const stopping = p.isActive !== false;
    try {
      await (stopping ? productApi.deactivate(p.id) : productApi.activate(p.id));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productBoard.failed')));
      return;
    }
    await reload();
    undoable(t(stopping ? 'productBoard.stopMsg' : 'productBoard.resumeMsg', { n: p.name }),
      () => (stopping ? productApi.activate(p.id) : productApi.deactivate(p.id)));
  };

  const deleteProduct = async (p: Product) => {
    try {
      await productApi.delete(p.id);
    } catch (err) {
      // 使ったことがあれば後端が 409 で断る（本文に件数と「停止してください」）。そのまま見せる
      toast.error(getApiErrorMessage(err, t('productBoard.failed')));
      void loadUsage();
      return;
    }
    toast.success(t('productBoard.deleted', { n: p.name }));
    selectNow(null);
    await reload();
    void loadUsage();
  };

  // 快捷键（裁定 234・既定のキーは無い）。どれも右欄で開いている商品に効く。統合の窓が開いている間は効かない（aria-modal）
  const onSelected = (fn: (p: Product) => void) => () => {
    if (mode !== 'board' || !selected) { toast.info(t('productBoard.shortcuts.pick'), { id: 'product-board-shortcut-pick' }); return; }
    fn(selected);
  };
  /** 今打っているカードの商品（快捷键「調価履歴」が先に見る） */
  const focusedCardId = () => {
    const el = document.activeElement as HTMLElement | null;
    return el?.dataset.boardPrice ? Number(el.dataset.boardPrice) : null;
  };
  const shortcuts = usePageShortcuts(PRODUCT_BOARD_SHORTCUTS, {
    toggleActive: onSelected(p => { void toggleActive(p); }),
    merge: onSelected(p => { if (isAdmin) setMergeSource(p); }),
    delete: onSelected(() => { setPaneTab('edit'); editRef.current?.askDelete(); }),
    openHistory: () => {
      const id = mode === 'board' ? focusedCardId() ?? selectedId : null;
      if (id == null) { toast.info(t('productBoard.shortcuts.pick'), { id: 'product-board-shortcut-pick' }); return; }
      setPaneTab('history');
      if (id !== selectedId) select(id);
    },
    nextPrice: () => {
      if (mode !== 'board' || pane.kind === 'bulk') return;
      if (!focusPrice(focusedCardId() ?? selectedId, 1)) focusPrice(null, 1);
    },
  });

  /** 「連動をやめる」（連動中の商品にだけ出る釦）。基準・差額の保存は保存釦（onSaveAll）の側だけが行う */
  const relationOff = async (p: Product) => {
    try {
      await priceCenterApi.deleteProductPriceRelation(p.id);
      toast.success(t('productBoard.relOffDone', { n: p.name }));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productList.relation.saveFailed')));
      return false;
    }
    await Promise.all([reload(), loadRelations()]);
    return true;
  };

  // ---------- 分類 ----------

  const reorderCategory = async (draggedId: number, targetId: number) => {
    const oldIds = activeCategories.map(c => c.id);
    const ids = oldIds.filter(id => id !== draggedId);
    const at = ids.indexOf(targetId);
    if (at < 0 || draggedId === targetId) return;
    ids.splice(at, 0, draggedId);
    try {
      await categoryApi.reorder(ids);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productCategory.reorder.failed')));
      return;
    }
    await fetchCategories();
    const name = activeCategories.find(c => c.id === draggedId)?.name ?? '';
    undoable(t('productBoard.ordMsg', { n: name, i: at + 1 }), async () => { await categoryApi.reorder(oldIds); await fetchCategories(); });
  };

  const confirmMove = async () => {
    if (!pendingMove) return;
    const { product, target } = pendingMove;
    const from = activeCategories.find(c => c.name === product.category) ?? null;
    setPendingMove(null);
    try {
      await productApi.batchMoveCategory([product.id], target.name, target.id);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productCategory.move.failed')));
      return;
    }
    await Promise.all([reload(), fetchCategories()]);
    undoable(t('productBoard.moved', { n: product.name, b: target.name }),
      async () => { await productApi.batchMoveCategory([product.id], product.category ?? '', from?.id ?? null); await fetchCategories(); });
  };

  useEffect(() => {
    if (!pendingMove) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setPendingMove(null); }
      if (e.key === 'Enter') { e.preventDefault(); void confirmMove(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onHeaderClick = (g: BoardGroup) => {
    if (pane.kind === 'bulk') {
      const ids = g.products.map(p => p.id);
      setBulkIds(prev => {
        const next = new Set(prev);
        const allIn = ids.every(id => next.has(id));
        ids.forEach(id => (allIn ? next.delete(id) : next.add(id)));
        return next;
      });
      return;
    }
    if (g.category) openPane({ kind: 'category', id: g.category.id });
  };

  const onCardClick = (p: Product) => {
    if (pane.kind === 'bulk') {
      setBulkIds(prev => {
        const next = new Set(prev);
        if (next.has(p.id)) next.delete(p.id); else next.add(p.id);
        return next;
      });
      return;
    }
    select(p.id);
  };

  const bulkPreview = pane.kind === 'bulk' ? bulkPreviewState : null;
  const [bulkMode, setBulkMode] = useState<'FIXED' | 'PERCENT'>('FIXED');
  const [bulkAmount, setBulkAmount] = useState('');
  const bulkAmountValue = Number(toHalfWidthNum(bulkAmount).replace(/[−ー－]/g, '-'));
  function bulkPreviewState(p: Product): number | null {
    if (!bulkIds.has(p.id) || !bulkAmount.trim() || !Number.isFinite(bulkAmountValue) || bulkAmountValue === 0) return null;
    return bulkPreviewPrice(p.unitPrice, bulkMode, bulkAmountValue);
  }

  // ---------- カードで直接改价（裁定 299・D 稿 DdU9utkGeoVAS3aqJKKsxz） ----------

  /** 遅れて返った古い応答で新しい数を上書きしない */
  const weekSeq = useRef(0);
  const loadWeek = useCallback(async () => {
    const seq = ++weekSeq.current;
    const today = jstToday();
    const { from, to } = weekPeriod(today);
    try {
      const res = await productApi.getProductChangesBetween(from, to);
      if (seq === weekSeq.current) setWeekDiff(weekBuyDeltas(res.data ?? [], today));
    } catch {
      if (seq === weekSeq.current) setWeekDiff(new Map()); // 読めなくても打てる。7 天の行を出さないだけ
    }
  }, []);
  // 盤面を読み直すたび（カード・右欄・価格表・一括の保存、撤销、他人の変更の取り直し）に 7 天も読み直す。
  // 保存の口ごとに呼ぶと漏れる（撤销のあと古い ▲ が残っていた・2026-11-20 実測）ので、読み直しの 1 か所に付ける
  useEffect(() => { if (all.length) void loadWeek(); }, [all, loadWeek]);

  const dropDraft = (id: number) => {
    setDrafts(m => { if (!m.has(id)) return m; const n = new Map(m); n.delete(id); return n; });
    setConflicts(m => { if (!m.has(id)) return m; const n = new Map(m); n.delete(id); return n; });
  };
  // 保存の応答を待つ間に打ち直されたかを、応答の後で見る（閉包の drafts は送った時のまま）
  const draftsNow = useRef(drafts);
  useEffect(() => { draftsNow.current = drafts; }, [drafts]);
  const pending = useMemo(() => pendingDraftLines(drafts, byId, n => yen(n, locale)), [drafts, byId, locale]);

  /** 盤面の買値の欄を DOM の順（＝列の上から下・左の列から右）で辿る。検索で薄くなった格は飛ばす */
  const focusPrice = (fromId: number | null, delta: 1 | -1) => {
    const list = [...(boardEl.current?.querySelectorAll<HTMLInputElement>('input[data-board-price]') ?? [])];
    let at = list.findIndex(el => Number(el.dataset.boardPrice) === fromId);
    if (at < 0) at = delta === 1 ? -1 : list.length;
    for (let i = at + delta; i >= 0 && i < list.length; i += delta) {
      if (list[i].dataset.dimmed == null) { list[i].focus(); return true; }
    }
    return false;
  };

  /**
   * カードの Enter（と浮き帯の「全部保存」・離れる前の「保存して移る」）。保存の口は右欄と同じ saveEdits
   * （PUT・changeSource BOARD・8 秒の元に戻す・連動の一言）。
   * saved / same（何も送らず次へ）/ big（±30% で止めた）/ stay（読めない・別の人が先に直した・失敗）
   */
  const commitCard = async (p: Product, raw: string, confirmed: boolean): Promise<'saved' | 'same' | 'big' | 'stay'> => {
    if (cardBusy.current.has(p.id)) return 'stay';
    const c = cardCommit(p.unitPrice, raw);
    if (c.kind === 'invalid') { toast.error(t('productBoard.priceInvalid')); dropDraft(p.id); return 'stay'; }
    if (c.kind === 'same') { dropDraft(p.id); return 'same'; }
    if (c.kind === 'confirm' && !confirmed) { setCardTypo({ id: p.id, value: c.value }); return 'big'; }
    setCardTypo(null);
    cardBusy.current.add(p.id);
    try {
      // 別の人が先に直していたら上書きしない（D 稿 ⑤）。今の値が読めないときは保存する（宁可记错，不挡营业）
      const fresh = await productApi.getById(p.id).then(res => res.data, () => null);
      if (fresh && fresh.unitPrice !== p.unitPrice) {
        setConflicts(m => new Map(m).set(p.id, fresh.unitPrice));
        await reload();
        toast.error(t('productBoard.cardConflict', { n: p.name, v: yen(fresh.unitPrice, locale) }));
        return 'stay';
      }
      const touched = [p, ...relations.filter(r => r.baseProductId === p.id).map(r => byId.get(r.dependentProductId))]
        .filter((x): x is Product => !!x).map(x => [x.id, x.unitPrice] as const);
      const ok = await saveEdits(p, { unitPrice: c.value },
        { unitPrice: p.unitPrice, changeReason: t('productBoard.undoReason') }, { kind: 'none' },
        t('productBoard.saved', { n: p.name, a: yen(p.unitPrice, locale), b: yen(c.value, locale) }));
      if (!ok) return 'stay';
      setSessionWas(m => {
        const n = new Map(m);
        for (const [id, was] of touched) if (!n.has(id)) n.set(id, was);
        return n;
      });
      // 送った値だけ片付ける。待つ間に打ち直した値は青く残し、焦点もそこに留める（Codex P2）
      const now = draftsNow.current.get(p.id);
      if (now !== undefined && now !== raw) return 'stay';
      dropDraft(p.id);
      return 'saved';
    } finally {
      cardBusy.current.delete(p.id);
    }
  };

  /** 浮き帯の「全部保存」。±30% の格は飛ばして数だけ言う（1 つずつ確かめる）。全部片付いたら true */
  const saveAllDrafts = async (): Promise<boolean> => {
    let big = 0;
    let left = 0;
    for (const id of pending.ids) {
      const p = byId.get(id);
      const raw = drafts.get(id);
      if (!p || raw === undefined) continue;
      if (cardCommit(p.unitPrice, raw).kind === 'confirm') { big += 1; continue; }
      if ((await commitCard(p, raw, false)) === 'stay') left += 1;
    }
    if (big > 0) toast.warning(t('productBoard.pendingBig', { n: big }), { id: 'product-board-pending-big' });
    return big === 0 && left === 0;
  };

  // 離れる前の確認へ盤面の打ちかけを見せる
  useEffect(() => {
    boardRef.current = { dirty: pending.ids, title: t('productBoard.pendingTitle'), lines: pending.lines, save: saveAllDrafts };
  });
  useEffect(() => () => { boardRef.current = null; }, []);

  const onCardKey = async (p: Product, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const r = await commitCard(p, drafts.get(p.id) ?? String(p.unitPrice), cardTypo?.id === p.id);
      if (r === 'saved' || r === 'same') focusPrice(p.id, 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (cardTypo?.id === p.id) { setCardTypo(null); return; }
      dropDraft(p.id);
      e.currentTarget.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // 保存せずに隣の格へ（打ちかけは青く残る）
      e.preventDefault();
      focusPrice(p.id, e.key === 'ArrowDown' ? 1 : -1);
    }
  };
  const onCardChange = (id: number, raw: string) => {
    setDrafts(m => new Map(m).set(id, raw));
    if (cardTypo?.id === id) setCardTypo(null); // 打ち直したら確かめ直す
  };
  /** 離れたとき、読めない・今と同じ値は元へ戻す（青く残すのは本当に違う値だけ） */
  const onCardBlur = (p: Product, e: React.FocusEvent<HTMLInputElement>) => {
    if (drafts.has(p.id) && !cardDraftPending(p.unitPrice, drafts.get(p.id))) dropDraft(p.id);
    const card = e.currentTarget.closest('[data-board-card]');
    if (cardTypo?.id === p.id && !(e.relatedTarget instanceof Node && card?.contains(e.relatedTarget))) setCardTypo(null);
  };
  /** 品名を押した: 右欄を調価履歴で開く（D 稿 ①）。修改欄に打ちかけがあれば先に聞く */
  const openHistoryOf = (id: number) => guard(() => { selectNow(id); setPaneTab('history'); });

  const paneBody = (
    <>
    {pane.kind === 'none' && <p className="text-sm text-content-tertiary py-8 text-center">{t('productBoard.pick')}</p>}
    {pane.kind === 'edit' && selected && (
      <PaneHeader product={selected} lastSale={lastSale}
        base={byId.get(relationByDependent.get(selected.id)?.baseProductId ?? -1)}
        delta={relationByDependent.get(selected.id)?.fixedDelta} />
    )}
    {pane.kind === 'edit' && selected && (
      <div role="tablist" aria-label={selected.name} className="mb-3 flex gap-5 border-b border-line" data-testid="pb-pane-tabs">
        {(['history', 'edit'] as const).map(tab => (
          <button key={tab} type="button" role="tab" aria-selected={paneTab === tab} data-testid={`pb-pane-tab-${tab}`}
            onClick={() => setPaneTab(tab)}
            className={`-mb-px min-h-10 max-md:min-h-touch border-b-2 px-0.5 text-[15px] ${paneTab === tab
              ? 'border-[#0071e3] font-semibold text-content' : 'border-transparent text-content-secondary hover:text-content'}`}>
            {t(tab === 'history' ? 'priceHist.tab.history' : 'priceHist.tab.edit')}
          </button>
        ))}
      </div>
    )}
    {pane.kind === 'edit' && selected && paneTab === 'history' && (
      <div role="tabpanel" data-testid="pb-pane-history">
        <ProductPriceHistory key={selected.id} productId={selected.id} currentBuy={selected.unitPrice ?? null}
          currentSale={selected.salePrice ?? null} reloadKey={selected.updatedAt ?? ''} />
      </div>
    )}
    {/* 修改の欄は調価履歴を見ている間も畳むだけ（打ちかけの値を失わない） */}
    {pane.kind === 'edit' && selected && (
      <div role="tabpanel" hidden={paneTab !== 'edit'} data-testid="pb-pane-edit">
      <EditPane
        key={selected.id}
        visible={paneTab === 'edit'}
        product={selected}
        products={all}
        relation={relationByDependent.get(selected.id)}
        base={byId.get(relationByDependent.get(selected.id)?.baseProductId ?? -1)}
        lastSale={lastSale}
        categories={activeCategories}
        deletable={deleteEligibility(selected.id, usage, isAdmin)}
        isAdmin={isAdmin}
        handleRef={editRef}
        onSaveAll={(patch, inverse, plan, summary) => saveEdits(selected, patch, inverse, plan, summary)}
        onSaveFields={(patch, inverse) => saveFields(selected, patch, inverse)}
        onRelationOff={() => relationOff(selected)}
        onToggleActive={() => void toggleActive(selected)}
        onDelete={() => void deleteProduct(selected)}
        onMerge={() => setMergeSource(selected)}
        onStepSaved={stepNow}
      />
      </div>
    )}
    {pane.kind === 'new' && (
      <NewPane
        initialCategory={pane.category}
        categories={activeCategories}
        products={all}
        onCancel={() => setPane({ kind: 'none' })}
        onCategoryChange={c => setPane({ kind: 'new', category: c })}
        onCreated={async created => {
          await Promise.all([reload(), fetchCategories()]);
          toast.success(t('productBoard.created', { n: created.name }));
          selectNow(created.id);
        }}
      />
    )}
    {pane.kind === 'bulk' && (
      <BulkPane
        selected={[...bulkIds].map(id => byId.get(id)).filter((p): p is Product => !!p)}
        dependents={relations.filter(r => bulkIds.has(r.baseProductId) && !bulkIds.has(r.dependentProductId))
          .map(r => byId.get(r.dependentProductId)?.name).filter((n): n is string => !!n)}
        mode={bulkMode}
        amount={bulkAmount}
        onMode={setBulkMode}
        onAmount={setBulkAmount}
        operatorName={operatorName}
        onCancel={() => { setBulkIds(new Set()); setPane({ kind: 'none' }); }}
        onDone={async n => {
          await reload();
          toast.success(t('productBoard.bDone', { n }));
          setBulkIds(new Set());
          setBulkAmount('');
          setPane({ kind: 'none' });
        }}
      />
    )}
    {pane.kind === 'category' && (
      <CategoryPane
        key={pane.id ?? 'new'}
        category={pane.id == null ? null : activeCategories.find(c => c.id === pane.id) ?? null}
        count={pane.id == null ? 0 : all.filter(p => p.category === activeCategories.find(c => c.id === pane.id)?.name).length}
        onClose={() => setPane({ kind: 'none' })}
        onSaved={async () => { await fetchCategories(); await reload(); setPane({ kind: 'none' }); }}
      />
    )}
    </>
  );
  // 価格表では編集欄（と新しい商品）だけを表の上に重ねる。一括・分類は分類盤面の道具
  const gridOverlay = mode === 'grid' && ((pane.kind === 'edit' && selected) || pane.kind === 'new') ? (
    <div className="relative">
      <button
        type="button"
        onClick={() => guard(() => setPane({ kind: 'none' }))}
        aria-label={t('priceGrid.closePane')}
        className="system-action absolute -right-1 -top-1 z-10 h-9 w-9 rounded-full text-lg text-content-secondary hover:bg-surface-hover"
      >
        ✕
      </button>
      {paneBody}
    </div>
  ) : null;

  // ---------- 描画 ----------

  const switchMode = (next: 'grid' | 'board') => {
    if (next === mode) return;
    guardAll(() => { setPane({ kind: 'none' }); setView('active'); setMode(next); });
  };

  if (boardFailed && all.length === 0) {
    return <LoadFailedPanel className="system-panel bg-surface-card rounded-xl" testId="product-board-load-failed" onRetry={() => { void reload(); }} />;
  }

  return (
    <div className="space-y-3">
      <StaleNotice show={boardFailed} at={boardLastOk} onRetry={() => { void reload(); }} testId="product-board-stale" />
      <FloatingNotice testId="product-board-relations-failed">
        {relationsFailed && <LoadCheckFailed message={t('productBoard.relationsFailed')} onRetry={() => { void loadRelations(); }} />}
      </FloatingNotice>
      {/* 見方の切替（どちらの見方でも同じ所に在る・裁定 111） */}
      <div className="flex items-center gap-3">
        <div role="group" aria-label={t('priceGrid.viewSwitch')} className="inline-flex rounded-[9px] bg-[#e8e8ed] p-0.5 dark:bg-white/10">
          {(['grid', 'board'] as const).map(m => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              data-testid={`view-${m}`}
              onClick={() => switchMode(m)}
              className={`system-action min-h-9 max-md:min-h-12 rounded-[7px] px-3.5 text-[13.5px] font-semibold ${mode === m ? 'bg-surface-card text-content shadow-sm' : 'text-content-secondary'}`}
            >
              {t(m === 'grid' ? 'priceGrid.viewGrid' : 'priceGrid.viewBoard')}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {mode === 'grid' && (
          <button
            type="button"
            onClick={() => openPane({ kind: 'new', category: activeCategories[0]?.name ?? '' })}
            className="system-action min-h-9 max-md:min-h-12 rounded-lg border border-line-strong bg-surface-card px-4 text-sm font-semibold text-content hover:bg-surface-hover"
          >
            {t('productBoard.add')}
          </button>
        )}
      </div>

      {mode === 'grid' ? (
        <ProductPriceGrid
          products={all.filter(p => p.isActive !== false)}
          categories={activeCategories}
          relations={relations}
          lastSale={lastSale}
          readOnly={!isAdmin}  /* 価格表は整張 ADMIN だけ（大王 2026-10-28 問答卡・後端 /price-grid も ADMIN） */
          selectedId={selectedId}
          onOpenProduct={select}
          onReload={reload}
          handleRef={gridRef}
          overlay={gridOverlay}
        />
      ) : (
      <>
      {/* 道具帯 */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t('productBoard.search')}
            aria-label={t('productBoard.search')}
            className="system-field min-h-11 w-full border border-line rounded-lg pl-8 pr-3 py-2 text-sm bg-surface-input text-content"
          />
          <span aria-hidden className="absolute left-2.5 top-1/2 -translate-y-1/2 text-content-tertiary text-sm">⌕</span>
        </div>
        <button
          type="button"
          onClick={() => openPane({ kind: 'new', category: activeCategories[0]?.name ?? '' })}
          className="system-action min-h-11 px-4 rounded-lg text-sm font-medium text-white bg-[#0071e3] hover:bg-[#0062c4]"
        >
          {t('productBoard.add')}
        </button>
        {/* 後端 PUT /products/batch-price は ADMIN 限定 */}
        {isAdmin && (
          <button
            type="button"
            aria-pressed={pane.kind === 'bulk'}
            onClick={() => guard(() => { setBulkIds(new Set()); setBulkAmount(''); setPane(pane.kind === 'bulk' ? { kind: 'none' } : { kind: 'bulk' }); })}
            className={`system-action min-h-11 px-4 rounded-lg text-sm font-medium border ${pane.kind === 'bulk' ? 'border-[#0071e3] text-[#0071e3] bg-[#e8f1fc] dark:bg-[#0071e3]/15' : 'border-line-strong text-content bg-surface-card hover:bg-surface-hover'}`}
          >
            {t('productBoard.bulk')}
          </button>
        )}
        <div role="group" className="inline-flex rounded-lg border border-line overflow-hidden text-sm">
          {(['active', 'stopped'] as const).map(v => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => guard(() => { setView(v); selectNow(null); })}
              className={`system-action min-h-11 px-3 ${view === v ? 'bg-[#0071e3] text-white' : 'bg-surface-card text-content-secondary hover:bg-surface-hover'}`}
            >
              {t(v === 'active' ? 'productBoard.active' : 'productBoard.stopped', { n: v === 'active' ? activeCount : stoppedCount })}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button type="button" onClick={() => setShortcutsOpen(true)}
          className="system-action min-h-11 px-3 rounded-lg text-sm font-medium border border-line-strong text-content bg-surface-card hover:bg-surface-hover">
          {t('productBoard.shortcuts.open')}
        </button>
        {isAdmin && <I18nImport />}
      </div>

      {/* 1000px 以上は右に並べ、未満は右欄を下からの引き出しにする（裁定 299・盤面を押し下げない＝111） */}
      <div className="min-[1000px]:grid min-[1000px]:grid-cols-[minmax(0,1fr)_420px] min-[1000px]:gap-3 min-[1000px]:items-start">
        {/* 盤面 */}
        <div className="system-panel bg-surface-card rounded-xl shadow-sm p-3 min-w-0">
          {/* 下の方の見出しへ落としても見えるよう、盤面の上に貼り付ける */}
          {pendingMove && (
            <div role="alertdialog" className="sticky top-2 z-20 shadow-lg mb-3 flex flex-wrap items-center gap-2 rounded-lg border-2 border-[#0071e3] bg-surface-card px-3 py-2 text-sm text-content">
              <span className="flex-1 min-w-0">
                {t('productBoard.move', { n: pendingMove.product.name, a: pendingMove.product.category || t('productBoard.uncategorized'), b: pendingMove.target.name })}
              </span>
              <button type="button" onClick={() => void confirmMove()} className="system-action min-h-11 px-4 rounded-lg bg-[#0071e3] text-white font-medium">{t('productBoard.moveBtn')}</button>
              <button type="button" onClick={() => setPendingMove(null)} className="system-action min-h-11 px-3 rounded-lg border border-line text-content-secondary">{t('productBoard.cancel')} Esc</button>
            </div>
          )}
          <p className="mb-2 text-xs text-content-tertiary">
            {pane.kind === 'bulk' ? t('productBoard.bHint') : <>{t('productBoard.cardHint')}<span className="ml-3">{t('productBoard.drag')}</span></>}
          </p>
          <div className="overflow-x-auto">
            <div ref={boardEl} data-testid="product-board" className="gap-3 [column-width:190px] [column-gap:12px] min-w-[190px]">
              {groups.map(g => {
                const tone = categoryTone(g.category?.color);
                const isDropTarget = dropHeader === g.key && g.category != null;
                return (
                  <section key={g.key} className="mb-3 [break-inside:avoid]" aria-label={g.category ? g.name : t('productBoard.uncategorized')}>
                    <div
                      draggable={g.category != null && pane.kind !== 'bulk'}
                      onDragStart={e => { if (g.category) { setDragCat(g.category.id); e.dataTransfer.effectAllowed = 'move'; } }}
                      onDragEnd={() => { setDragCat(null); setDropHeader(null); }}
                      onDragOver={e => { if (g.category && (dragCat != null || dragProduct != null)) { e.preventDefault(); setDropHeader(g.key); } }}
                      onDragLeave={() => setDropHeader(h => (h === g.key ? null : h))}
                      onDrop={e => {
                        e.preventDefault();
                        setDropHeader(null);
                        if (!g.category) return;
                        if (dragCat != null) void reorderCategory(dragCat, g.category.id);
                        if (dragProduct != null) {
                          const p = byId.get(dragProduct);
                          if (p && p.category !== g.category.name) setPendingMove({ product: p, target: g.category });
                        }
                        setDragCat(null);
                        setDragProduct(null);
                      }}
                      className={`flex items-center gap-1.5 rounded-lg px-2 min-h-10 max-md:min-h-touch text-sm font-semibold select-none ${isDropTarget ? 'outline outline-[3px] outline-[#0071e3]' : ''}`}
                      style={{ background: tone.bg, color: tone.fg }}
                    >
                      <button
                        type="button"
                        onClick={() => onHeaderClick(g)}
                        disabled={!g.category && pane.kind !== 'bulk'}
                        title={g.category && pane.kind !== 'bulk' ? t('productBoard.editCat', { c: g.name }) : undefined}
                        className="flex-1 min-w-0 text-left min-h-10 max-md:min-h-touch break-words"
                      >
                        {g.category ? g.name : t('productBoard.uncategorized')}
                        <span className="ml-1.5 text-xs font-normal opacity-75 tabular-nums">{g.products.length}</span>
                      </button>
                      {g.category && pane.kind !== 'bulk' && view === 'active' && (
                        <button
                          type="button"
                          onClick={() => openPane({ kind: 'new', category: g.name })}
                          aria-label={t('productBoard.addIn', { c: g.name })}
                          className="system-action shrink-0 w-8 h-8 rounded-md text-base leading-none hover:bg-black/10"
                        >
                          ＋
                        </button>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-col gap-1.5">
                      {pane.kind === 'new' && pane.category === g.name && (
                        <div className="rounded-lg border-2 border-dashed border-[#0071e3] px-2.5 py-1.5 min-h-12 text-[13px] font-semibold text-[#0071e3]">
                          {t('productBoard.newCard')}
                        </div>
                      )}
                      {g.products.map(p => (pane.kind === 'bulk' ? (
                        <BoardCard
                          key={p.id}
                          product={p}
                          selected={selectedId === p.id}
                          dimmed={hits != null && !hits.has(p.id)}
                          bulk
                          checked={bulkIds.has(p.id)}
                          preview={bulkPreview ? bulkPreview(p) : null}
                          linked={relationByDependent.has(p.id)}
                          lastSale={lastSale}
                          onClick={() => onCardClick(p)}
                          onDragStart={() => setDragProduct(p.id)}
                          onDragEnd={() => { setDragProduct(null); setDropHeader(null); }}
                        />
                      ) : (
                        <PriceCard
                          key={p.id}
                          product={p}
                          selected={selectedId === p.id}
                          dimmed={hits != null && !hits.has(p.id)}
                          base={byId.get(relationByDependent.get(p.id)?.baseProductId ?? -1)}
                          linked={relationByDependent.has(p.id)}
                          lastSale={lastSale}
                          draft={drafts.get(p.id)}
                          theirs={conflicts.get(p.id)}
                          sub={cardSubLine(p.unitPrice, sessionWas.get(p.id), weekDiff.get(p.id))}
                          typo={cardTypo?.id === p.id ? cardTypo.value : null}
                          onName={() => openHistoryOf(p.id)}
                          onChange={raw => onCardChange(p.id, raw)}
                          onKeyDown={e => { void onCardKey(p, e); }}
                          onBlur={e => onCardBlur(p, e)}
                          onTypoFix={() => { setCardTypo(null); boardEl.current?.querySelector<HTMLInputElement>(`input[data-board-price="${p.id}"]`)?.focus(); }}
                          onTypoOk={() => {
                            void commitCard(p, drafts.get(p.id) ?? String(p.unitPrice), true)
                              .then(r => { if (r === 'saved') focusPrice(p.id, 1); });
                          }}
                          onDragStart={() => setDragProduct(p.id)}
                          onDragEnd={() => { setDragProduct(null); setDropHeader(null); }}
                        />
                      )))}
                    </div>
                  </section>
                );
              })}
              {view === 'active' && (
                <button
                  type="button"
                  onClick={() => openPane({ kind: 'category', id: null })}
                  className="system-action mb-3 w-full min-h-10 max-md:min-h-touch rounded-lg border-2 border-dashed border-line text-sm text-content-secondary hover:border-[#0071e3] hover:text-[#0071e3] [break-inside:avoid]"
                >
                  {t('productBoard.addCat')}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 右の編集欄（1000px 未満は引き出し。一括は盤面を押しながら使うので背景を暗くせず低めに）。
            ⚠️ 手機の底部ナビは `fixed bottom-0 z-50` で DOM の後ろに在る。引き出しを z-50 にすると同点でナビが勝ち、
            引き出しの下 64px（履歴の一番下・保存の釦）が隠れる（2026-11-20 375px で実測）→ 引き出しと背景はナビより上・Modal（z-60）より下へ。
            ⚠️ 1000px 以上は sticky。窓より高いと下が盤面の最後まで滚らないと見えない（1024×768 で修改頁 1119px・「保存」に届かなかった）
            → 窓の高さで止めて中で滚る。基準商品の候補は portal＋捕獲の scroll で付いて来るので切れない */}
        {pane.kind !== 'none' && pane.kind !== 'bulk' && (
          <button type="button" aria-label={t('priceGrid.closePane')} tabIndex={-1} data-testid="pb-drawer-backdrop"
            onClick={() => guard(() => setPane({ kind: 'none' }))}
            className="min-[1000px]:hidden fixed inset-0 z-[55] bg-black/30" />
        )}
        <div ref={paneRef} data-testid="pb-pane" className={`system-panel bg-surface-card rounded-xl shadow-sm p-4 min-w-0
          min-[1000px]:sticky min-[1000px]:top-3 min-[1000px]:max-h-[calc(100vh-24px)] min-[1000px]:overflow-y-auto min-[1000px]:overscroll-contain
          max-[999px]:fixed max-[999px]:inset-x-0 max-[999px]:bottom-0 max-[999px]:z-[58] max-[999px]:overflow-y-auto
          max-[999px]:rounded-b-none max-[999px]:shadow-2xl ${pane.kind === 'bulk' ? 'max-[999px]:max-h-[45vh]' : 'max-[999px]:max-h-[82vh]'}
          ${pane.kind === 'none' ? 'max-[999px]:hidden' : ''}`}>
          <button type="button" onClick={() => guard(() => setPane({ kind: 'none' }))} aria-label={t('priceGrid.closePane')}
            data-testid="pb-drawer-close"
            className="min-[1000px]:hidden system-action float-right -mr-1 -mt-1 ml-2 h-11 w-11 rounded-full text-lg text-content-secondary hover:bg-surface-hover">
            ✕
          </button>
          {paneBody}
        </div>
      </div>
      </>
      )}
      {/* 打ちかけの浮き帯（下に浮かせる・盤面を動かさない＝111）。指の端末は底部ナビ（64px）の上に浮かせる（Layout の TOUCH_NAV_ONLY と同じ条件） */}
      {mode === 'board' && pending.ids.length > 0 && !leave && (
        <div role="status" data-testid="pb-pending-bar"
          className="fixed bottom-[calc(80px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:bottom-4 left-1/2 z-30 flex w-max max-w-[calc(100vw-32px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border border-[#0071e3]/40 bg-surface-card px-4 py-2 text-sm text-content shadow-2xl">
          <span className="font-semibold text-[#0071e3]">{t('productBoard.pendingBar', { n: pending.ids.length })}</span>
          <button type="button" data-testid="pb-pending-save" onClick={() => { void saveAllDrafts(); }}
            className="system-action min-h-11 rounded-lg bg-[#0071e3] px-4 font-semibold text-white hover:bg-[#0062c4]">
            {t('productBoard.pendingSaveAll')}
          </button>
          <button type="button" data-testid="pb-pending-drop" onClick={() => { setDrafts(new Map()); setConflicts(new Map()); setCardTypo(null); }}
            className="system-action min-h-11 rounded-lg border border-line px-3 font-semibold text-content-secondary hover:bg-surface-hover">
            {t('productBoard.pendingDropAll')}
          </button>
        </div>
      )}
      {mergeSource && (
        <ProductMergeDialog
          source={mergeSource}
          products={all}
          onClose={() => setMergeSource(null)}
          onMerged={async (_result, targetId) => {
            setMergeSource(null);
            // 統合元は消えたので、統合先を選び直す（伝票の件数も動いた）
            await reload();
            void loadUsage();
            void fetchProducts();
            selectNow(targetId);
          }}
        />
      )}
      {shortcutsOpen && (
        <PageShortcutDialog spec={PRODUCT_BOARD_SHORTCUTS} bindings={shortcuts.bindings} onChange={shortcuts.save}
          onClose={() => setShortcutsOpen(false)} />
      )}
      {leave && (
        <LeaveDialog
          key={leave.key} /* 2 度目の確認も初めの釦へ焦点を置く */
          title={leave.handle.title}
          lines={leave.handle.lines}
          onSave={async () => {
            const cur = leave;
            const ok = await cur.handle.save();
            if (ok) finishLeave(cur, false);
            else setLeave(null); // ±30% の黄色・保存失敗なら移らない（欄はそのまま）
          }}
          onDiscard={() => finishLeave(leave, true)}
          onBack={() => setLeave(null)}
        />
      )}
    </div>
  );
}

// ---------- 離れる前の確認 ----------

function LeaveDialog({ title, lines, onSave, onDiscard, onBack }: {
  title: string;
  lines: string[];
  onSave: () => Promise<void>;
  onDiscard: () => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onBack(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onBack]);
  // 盤面の ↑↓ を拾わせない（確認中に後ろで商品が替わらないように）
  const stopArrows = (e: React.KeyboardEvent) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') e.stopPropagation(); };
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4" onKeyDown={stopArrows}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="pb-leave-title"
        className="w-full max-w-[340px] rounded-2xl bg-surface-card p-4 text-content shadow-2xl">
        <h4 id="pb-leave-title" className="text-base font-semibold break-words">{t('productBoard.leaveQ', { n: title })}</h4>
        <ul className="mt-1.5 mb-3 list-disc pl-5 text-sm tabular-nums text-content-secondary">
          {lines.map(l => <li key={l}>{l}</li>)}
        </ul>
        <div className="flex flex-col gap-2">
          <button type="button" autoFocus disabled={busy}
            onClick={async () => { setBusy(true); try { await onSave(); } finally { setBusy(false); } }}
            className="system-action min-h-11 rounded-xl bg-[#0071e3] text-[15px] font-bold text-white hover:bg-[#0062c4] disabled:opacity-60">
            {t('productBoard.leaveSave')}
          </button>
          <button type="button" disabled={busy} onClick={onDiscard}
            className="system-action min-h-11 rounded-xl border border-line bg-surface-card text-[15px] font-bold text-[#d70015] hover:bg-surface-hover">
            {t('productBoard.leaveDiscard')}
          </button>
          <button type="button" disabled={busy} onClick={onBack}
            className="system-action min-h-11 rounded-xl border border-line bg-surface-card text-[15px] font-bold text-content hover:bg-surface-hover">
            {t('productBoard.leaveBack')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------- カード ----------

function BoardCard({
  product, selected, dimmed, bulk, checked, preview, linked, lastSale, onClick, onDragStart, onDragEnd,
}: {
  product: Product;
  selected: boolean;
  dimmed: boolean;
  bulk: boolean;
  checked: boolean;
  preview: number | null;
  linked: boolean;
  lastSale: Map<string, number> | null;
  onClick: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { t, locale } = useI18n();
  const sale = saleFace(product, lastSale);
  const badge = [
    linked ? '⇄' : '',
    product.dustRate > 0 ? `${product.dustRate}%` : '',
    (product.defaultWeightDeduction ?? 0) > 0 ? `−${product.defaultWeightDeduction}kg` : '',
  ].join('');
  return (
    <button
      type="button"
      data-product-id={product.id}
      draggable={!bulk}
      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; onDragStart(); }}
      onDragEnd={onDragEnd}
      onClick={onClick}
      aria-pressed={bulk ? checked : selected}
      className={`relative w-full min-h-12 rounded-lg border px-2.5 py-1.5 text-left transition-[opacity,box-shadow]
        ${selected || checked ? 'border-[#0071e3] ring-2 ring-[#0071e3] bg-[#e8f1fc] dark:bg-[#0071e3]/15' : 'border-line bg-surface-card hover:border-line-strong'}
        ${dimmed ? 'opacity-30' : ''}`}
    >
      <span className="flex items-start gap-1.5">
        {bulk && (
          <span aria-hidden className={`mt-0.5 shrink-0 w-4 h-4 rounded border ${checked ? 'bg-[#0071e3] border-[#0071e3]' : 'border-line-strong'}`} />
        )}
        {/* 名前は 12px 以上・切り詰めない（折り返す）。草稿 v3 の「黙って切らない」 */}
        <b className="block flex-1 min-w-0 text-[13px] leading-tight font-semibold text-content break-words">{product.name}</b>
      </span>
      <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs tabular-nums text-content-secondary">
        <span>
          <em className="not-italic text-content-tertiary mr-0.5">{t('productBoard.buy')}</em>
          {preview != null
            ? <>{yen(product.unitPrice, locale)} → <span className="font-semibold text-[#0071e3]">{yen(preview, locale)}</span></>
            : yen(product.unitPrice, locale)}
        </span>
        {sale.kind === 'set' && <span><em className="not-italic text-content-tertiary mr-0.5">{t('productBoard.sale')}</em>{yen(sale.price, locale)}</span>}
        {sale.kind === 'last' && <span className="text-content-tertiary">{t('productBoard.prev')} {yen(sale.price, locale)}</span>}
        {sale.kind === 'unset' && <span className="text-content-tertiary">{t('productBoard.unset')}</span>}
        {badge && <span className="ml-auto rounded bg-surface-alt px-1 text-[11px] text-content-secondary">{badge}</span>}
      </span>
    </button>
  );
}

/** 下の行の ▲▼（赤青は矢印だけ・配色宪法 4）。数字は無彩 */
function Arrow({ diff, locale }: { diff: number; locale: string }) {
  return (
    <>
      <span aria-hidden className={diff > 0 ? 'text-red-500' : 'text-blue-500'}>{diff > 0 ? '▲' : '▼'}</span>
      {yen(Math.abs(diff), locale)}
    </>
  );
}

/**
 * 盤面のカード（裁定 299・D 稿 DdU9utkGeoVAS3aqJKKsxz ①）: 品名の釦（押すと右欄を調価履歴で開く・掴んで分類へ運ぶ）
 * ＋買値の欄（押して打って Enter）＋高さ固定の下の行（前 X／7 天の動き／別の人の値）。
 * 打ちかけは青・±30% は黄色の浮き層・別の人が先に直したら赤。連動中の商品は打たせず点線の箱で基準を言う。
 * ダスト率・固定控除の札は指を載せたときだけ浮かせる（右欄の頭にも出る）。どれも他の物を動かさない（裁定 111）。
 */
function PriceCard({
  product, selected, dimmed, base, linked, lastSale, draft, theirs, sub, typo,
  onName, onChange, onKeyDown, onBlur, onTypoFix, onTypoOk, onDragStart, onDragEnd,
}: {
  product: Product;
  selected: boolean;
  dimmed: boolean;
  base: Product | undefined;
  linked: boolean;
  lastSale: Map<string, number> | null;
  draft: string | undefined;
  theirs: number | undefined;
  sub: CardSubLine;
  typo: number | null;
  onName: () => void;
  onChange: (raw: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onBlur: (e: React.FocusEvent<HTMLInputElement>) => void;
  onTypoFix: () => void;
  onTypoOk: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { t, locale } = useI18n();
  const sale = saleFace(product, lastSale);
  const badge = [
    product.dustRate > 0 ? `${product.dustRate}%` : '',
    (product.defaultWeightDeduction ?? 0) > 0 ? `−${product.defaultWeightDeduction}kg` : '',
  ].join('');
  const blue = cardDraftPending(product.unitPrice, draft);
  const tone = theirs != null
    ? 'border-[#d70015] ring-2 ring-[#d70015]/30'
    : selected ? 'border-[#0071e3] ring-2 ring-[#0071e3] bg-[#e8f1fc] dark:bg-[#0071e3]/15' : 'border-line hover:border-line-strong';
  return (
    <div data-board-card={product.id} data-product-id={product.id}
      className={`group relative w-full rounded-lg border bg-surface-card px-2.5 py-1.5 transition-[opacity,box-shadow] ${tone} ${dimmed ? 'opacity-30' : ''}`}>
      <div className="flex items-start gap-1.5">
        {/* 名前は 12px 以上・切り詰めない（折り返す）。草稿 v3 の「黙って切らない」 */}
        <button type="button" draggable onClick={onName} aria-pressed={selected}
          onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; onDragStart(); }} onDragEnd={onDragEnd}
          className="flex-1 min-w-0 min-h-8 text-left text-[13px] leading-tight font-semibold text-content break-words hover:text-[#0071e3]">
          {product.name}
        </button>
        {linked ? (
          <span title={t('productBoard.cardLinked', { b: base?.name ?? '' })} data-testid={`pb-card-lock-${product.id}`}
            className="shrink-0 h-8 w-[70px] rounded-md border border-dashed border-line-strong bg-surface-alt pr-1.5 text-right text-[13px] leading-[30px] tabular-nums text-content-tertiary">
            ⇄ {yen(product.unitPrice, locale)}
          </span>
        ) : (
          <input type="text" inputMode="decimal" autoComplete="off" value={draft ?? yen(product.unitPrice, locale)}
            data-board-price={product.id} data-dimmed={dimmed ? '' : undefined}
            aria-label={t('productBoard.cardPrice', { n: product.name })}
            onFocus={e => e.currentTarget.select()} onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown} onBlur={onBlur}
            className={`system-field shrink-0 h-8 w-[70px] rounded-md border px-1.5 text-right text-[14px] font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0071e3]
              ${blue ? 'border-[#0071e3] bg-[#e8f1fc] text-[#0071e3] dark:bg-[#0071e3]/20 dark:text-[#64a8ff]' : 'border-line bg-surface-input text-content'}`} />
        )}
      </div>
      <div data-testid={`pb-card-sub-${product.id}`} className="mt-0.5 flex h-4 items-baseline gap-2 overflow-hidden whitespace-nowrap text-[11.5px] leading-4 tabular-nums">
        <span className="min-w-0 flex-1 truncate text-content-secondary">
          {theirs != null
            ? <span className="font-semibold text-[#d70015]">{t('productBoard.cardTheirs', { v: yen(theirs, locale) })}</span>
            : sub.kind === 'prev'
              ? <>{t('productBoard.cardWas', { v: yen(sub.was, locale) })} <Arrow diff={sub.diff} locale={locale} /></>
              : sub.kind === 'week' ? <>{t('productBoard.cardWeek')} <Arrow diff={sub.diff} locale={locale} /></> : ''}
        </span>
        <span className="shrink-0 text-content-tertiary">
          {sale.kind === 'set' && <>{t('productBoard.sale')} {yen(sale.price, locale)}</>}
          {sale.kind === 'last' && <>{t('productBoard.prev')} {yen(sale.price, locale)}</>}
          {sale.kind === 'unset' && t('productBoard.unset')}
        </span>
      </div>
      {badge && (
        <span className="pointer-events-none absolute -top-2 right-2 rounded bg-surface-alt px-1 text-[11px] text-content-secondary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
          {badge}
        </span>
      )}
      {typo != null && (
        <div className="absolute left-0 top-full z-30 mt-1 w-[260px] max-w-[80vw] rounded-lg bg-surface-card shadow-lg">
          <TypoBox old={product.unitPrice} next={typo} onFix={onTypoFix} onOk={onTypoOk} />
        </div>
      )}
    </div>
  );
}

/** 右欄の頭（D 稿 DdU9utkG ②）: 品名と、分類・収・售・扣尘・固定扣重・連動を 1 行で。頁签を替えても残る */
function PaneHeader({ product, lastSale, base, delta }: {
  product: Product;
  lastSale: Map<string, number> | null;
  base: Product | undefined;
  delta: number | undefined;
}) {
  const { t, locale } = useI18n();
  const sale = saleFace(product, lastSale);
  const parts = [
    product.category || t('productBoard.uncategorized'),
    `${t('productBoard.buy')} ${yen(product.unitPrice, locale)}`,
    sale.kind === 'set' ? `${t('productBoard.sale')} ${yen(sale.price, locale)}`
      : sale.kind === 'last' ? `${t('productBoard.prev')} ${yen(sale.price, locale)}` : t('productBoard.unset'),
    product.dustRate > 0 ? t('productBoard.metaDust', { v: product.dustRate }) : '',
    (product.defaultWeightDeduction ?? 0) > 0 ? t('productBoard.metaKg', { v: product.defaultWeightDeduction ?? 0 }) : '',
    base ? t('productBoard.metaLinked', { b: base.name, d: formatSignedDelta(delta ?? 0) }) : '',
  ].filter(Boolean);
  return (
    <div className="mb-2 pr-9" data-testid="pb-pane-head">
      <h3 className="text-lg font-semibold text-content break-words">{product.name}</h3>
      <p className="text-xs tabular-nums text-content-secondary">{parts.join(' · ')}</p>
    </div>
  );
}

// ---------- 編集欄 ----------

const fieldCls = 'system-field w-full border border-line rounded-lg px-3 bg-surface-input text-content tabular-nums';

function EditPane({
  visible, product, products, relation, base, lastSale, categories, deletable, isAdmin, handleRef,
  onSaveAll, onSaveFields, onRelationOff, onToggleActive, onDelete, onMerge, onStepSaved,
}: {
  /** 頁签が修改のときだけ true。調価履歴を見ている間は買値欄へ焦点を取らない */
  visible: boolean;
  product: Product;
  products: Product[];
  relation: ProductPriceRelation | undefined;
  base: Product | undefined;
  lastSale: Map<string, number> | null;
  categories: ProductCategory[];
  deletable: ReturnType<typeof deleteEligibility>;
  isAdmin: boolean;
  handleRef: MutableRefObject<EditHandle | null>;
  onSaveAll: (patch: ProductUpdateWithReason, inverse: ProductUpdateWithReason, plan: RelationPlan, summary: string) => Promise<boolean>;
  onSaveFields: (patch: Partial<Product> & { categoryId?: number }, inverse: Partial<Product> & { categoryId?: number }) => Promise<boolean>;
  onRelationOff: () => Promise<boolean>;
  onToggleActive: () => void;
  onDelete: () => void;
  /** 「他の商品へ統合…」。窓は盤面が持つ（統合の後に盤面ごと読み直すため） */
  onMerge: () => void;
  onStepSaved: (delta: 1 | -1) => void;
}) {
  const { t, locale } = useI18n();
  const [buy, setBuy] = useState(String(product.unitPrice));
  const [sale, setSale] = useState(product.salePrice != null ? String(product.salePrice) : '');
  const [dust, setDust] = useState(String(product.dustRate));
  const [kg, setKg] = useState((product.defaultWeightDeduction ?? 0) > 0 ? String(product.defaultWeightDeduction) : '');
  const [typo, setTypo] = useState<{ field: 'buy' | 'sale'; value: number } | null>(null);
  const [relEdit, setRelEdit] = useState(false);
  const [relBase, setRelBase] = useState(relation ? String(relation.baseProductId) : '');
  const [relDelta, setRelDelta] = useState(relation ? String(relation.fixedDelta) : '');
  const [more, setMore] = useState(false);
  const [names, setNames] = useState({ en: product.nameEn ?? '', vi: product.nameVi ?? '', zh: product.nameZh ?? '' });
  const [tax, setTax] = useState<TaxMaterialClassification>(product.taxMaterialClassification ?? 'UNCLASSIFIED');
  const [taxReason, setTaxReason] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [saving, setSaving] = useState(false);
  const buyRef = useRef<HTMLInputElement>(null);

  // 修改の頁签を開いたらすぐ打てるように（連動中は値段を打たせない）。調価履歴の間は盤面の焦点を奪わない
  useEffect(() => { if (!relation && visible) buyRef.current?.select(); }, [relation, visible]);
  // 保存の後に後端の値で読み直す（連動で値段が変わった・元に戻した、など）
  useEffect(() => { setBuy(String(product.unitPrice)); }, [product.unitPrice]);
  useEffect(() => { setSale(product.salePrice != null ? String(product.salePrice) : ''); }, [product.salePrice]);
  useEffect(() => { setDust(String(product.dustRate)); }, [product.dustRate]);
  useEffect(() => { setKg((product.defaultWeightDeduction ?? 0) > 0 ? String(product.defaultWeightDeduction) : ''); }, [product.defaultWeightDeduction]);
  // 売りの控除 %（V177）。0＝控除なしは空欄で見せる
  const [saleRate, setSaleRate] = useState((product.saleDeductionRate ?? 0) > 0 ? String(product.saleDeductionRate) : '');
  useEffect(() => { setSaleRate((product.saleDeductionRate ?? 0) > 0 ? String(product.saleDeductionRate) : ''); }, [product.saleDeductionRate]);

  const dirty = dirtyFields(product, relation, { buy, sale, saleRate, dust, kg, relEdit, relBase, relDelta, names, tax });
  const isDirty = (f: DirtyField) => dirty.includes(f);
  const label = (f: DirtyField) => t(`productBoard.d_${f}` as const);
  const money = (v: number | null) => (v == null ? t('productBoard.f_relNone') : `¥${yen(v, locale)}`);
  const relText = (baseId: string | number, delta: string | number) => {
    const b = products.find(x => x.id === Number(baseId));
    const n = Number(String(delta).trim().replace(/[−ー－]/g, '-'));
    return b ? `${b.name} ${Number.isFinite(n) ? formatSignedDelta(n) : String(delta)}` : t('productBoard.f_relNone');
  };
  const before = (f: DirtyField): string => {
    switch (f) {
      case 'buy': return money(product.unitPrice);
      case 'sale': return money(product.salePrice ?? null);
      case 'saleRate': return String(product.saleDeductionRate ?? 0);
      case 'dust': return String(product.dustRate);
      case 'kg': return String(product.defaultWeightDeduction ?? 0);
      case 'rel': return relation ? relText(relation.baseProductId, relation.fixedDelta) : t('productBoard.f_relNone');
      default: return '';
    }
  };
  const after = (f: DirtyField): string => {
    const price = (raw: string) => { const v = parsePriceInput(toHalfWidthNum(raw)); return v == null ? raw.trim() : money(v); };
    switch (f) {
      case 'buy': return price(buy);
      case 'sale': return sale.trim() === '' ? t('productBoard.f_relNone') : price(sale);
      case 'saleRate': return saleRate.trim() === '' ? '0' : saleRate.trim();
      case 'dust': return dust.trim();
      case 'kg': return kg.trim() === '' ? '0' : kg.trim();
      case 'rel': return relBase ? relText(relBase, relDelta) : t('productBoard.f_relNone');
      default: return '';
    }
  };
  const lines = dirty.map(f => (f === 'names' || f === 'tax' ? label(f) : `${label(f)} ${before(f)} → ${after(f)}`));

  /**
   * 保存釦・Enter・離れる前の「保存して移る」が全部ここを通る。直した欄だけを 1 回で送る。
   * 読めない値・±30%（黄色で確かめる）・税務材質の理由なしは送らずに false（欄はそのまま・移らない）。
   */
  const saveAll = async (confirmed: ReadonlyArray<'buy' | 'sale'> = []): Promise<boolean> => {
    if (dirty.length === 0) return true;
    if (saving) return false;
    const patch: ProductUpdateWithReason = {};
    const inverse: ProductUpdateWithReason = {};
    if (isDirty('buy')) {
      const next = parsePriceInput(toHalfWidthNum(buy));
      if (next == null) { toast.error(t('productBoard.priceInvalid')); buyRef.current?.focus(); return false; }
      if (!confirmed.includes('buy') && priceTypo(product.unitPrice, next)) { setTypo({ field: 'buy', value: next }); return false; }
      patch.unitPrice = next;
      Object.assign(inverse, { unitPrice: product.unitPrice, changeReason: t('productBoard.undoReason') });
    }
    if (isDirty('sale')) {
      const old = product.salePrice ?? null;
      const raw = toHalfWidthNum(sale);
      if (raw.trim() === '') {
        patch.clearSalePrice = true;
      } else {
        const next = parsePriceInput(raw);
        if (next == null) { toast.error(t('productBoard.priceInvalid')); return false; }
        if (!confirmed.includes('sale') && old != null && priceTypo(old, next)) { setTypo({ field: 'sale', value: next }); return false; }
        patch.salePrice = next;
      }
      Object.assign(inverse, old == null ? { clearSalePrice: true } : { salePrice: old });
    }
    if (isDirty('saleRate')) {
      const raw = toHalfWidthNum(saleRate).trim();
      const v = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(v) || v < 0 || v > 100) { toast.error(t('productBoard.saleRateInvalid')); return false; }
      patch.saleDeductionRate = v;
      inverse.saleDeductionRate = product.saleDeductionRate ?? 0;
    }
    if (isDirty('dust')) {
      const v = Number(toHalfWidthNum(dust));
      if (!Number.isFinite(v) || v < 0 || v > 100 || dust.trim() === '') { toast.error(t('productList.dustInvalid')); return false; }
      patch.dustRate = v;
      inverse.dustRate = product.dustRate;
    }
    if (isDirty('kg')) {
      const v = parseWeightDeduction(toHalfWidthNum(kg));
      if (v == null) { toast.error(t('productList.weightDeductionInvalid')); return false; }
      patch.defaultWeightDeduction = v;
      inverse.defaultWeightDeduction = product.defaultWeightDeduction ?? 0;
    }
    if (isDirty('names')) {
      const namesPatch = i18nNamesPatch(product, names);
      Object.assign(patch, namesPatch);
      Object.assign(inverse, Object.fromEntries(Object.keys(namesPatch).map(k => [k, product[k as keyof Product] ?? ''])));
    }
    if (isDirty('tax')) {
      if (!taxReason.trim()) { setMore(true); toast.error(t('taxMaterial.reasonRequired')); return false; }
      Object.assign(patch, { taxMaterialClassification: tax, taxMaterialChangeReason: taxReason.trim() });
      Object.assign(inverse, { taxMaterialClassification: product.taxMaterialClassification ?? 'UNCLASSIFIED', taxMaterialChangeReason: t('productBoard.undoReason') });
    }
    const plan: RelationPlan = isDirty('rel') ? planRelationChange(relation, relBase, relDelta) : { kind: 'none' };
    if (plan.kind === 'invalid') { toast.error(t('productList.relation.deltaInvalid')); return false; }
    setTypo(null);

    // 元に戻すの一言: 買値だけ・売値だけは今まで通りの文、ほかは「ピカ線 買値 ¥1,420 → ¥1,450・ダスト率 0 → 3」
    const fields = dirty.filter(f => f !== 'rel');
    const summary = fields.length === 1 && fields[0] === 'buy'
      ? t('productBoard.saved', { n: product.name, a: yen(product.unitPrice, locale), b: yen(patch.unitPrice ?? 0, locale) })
      : fields.length === 1 && fields[0] === 'sale'
        ? t('productBoard.savedSale', {
          n: product.name,
          a: product.salePrice == null ? t('productBoard.f_relNone') : yen(product.salePrice, locale),
          b: patch.salePrice == null ? t('productBoard.f_relNone') : yen(patch.salePrice, locale),
        })
        : fields.every(f => f === 'names' || f === 'tax')
          ? t('productBoard.savedField', { n: product.name })
          : t('productBoard.savedMany', { n: product.name, list: lines.filter((_, i) => dirty[i] !== 'rel').join('・') });

    setSaving(true);
    try {
      const ok = await onSaveAll(patch, inverse, plan, summary);
      if (ok) { setTaxReason(''); setRelEdit(false); }
      return ok;
    } finally {
      setSaving(false);
    }
  };

  // 親（離れる前の確認）へ今の打ちかけを見せる
  useEffect(() => {
    handleRef.current = { dirty, title: product.name, lines, save: () => saveAll(), askDelete: () => { if (deletable.ok) setConfirmDel(true); } };
    return () => { handleRef.current = null; };
  });

  const priceKeys = (field: 'buy' | 'sale') => async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (typo?.field === field) {
      if (e.key === 'Enter') { e.preventDefault(); await saveAll([field]); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTypo(null); }
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); await saveAll(); }
    if (field === 'buy' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      // 打ちかけのまま次へ行くと入力が消える。保存できてから動く（打ち間違いの確認中は動かない）
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      if (await saveAll()) onStepSaved(delta);
    }
  };

  const changeCategory = async (name: string) => {
    if (name === product.category) return;
    const to = categories.find(c => c.name === name);
    const from = categories.find(c => c.name === product.category);
    await onSaveFields({ category: name, categoryId: to?.id }, { category: product.category, categoryId: from?.id });
  };
  const openRelation = () => {
    setRelBase(relation ? String(relation.baseProductId) : '');
    setRelDelta(relation ? String(relation.fixedDelta) : '');
    setRelEdit(v => !v);
  };

  const enter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void saveAll(); }
  };
  const stopped = product.isActive === false;
  const actionReason = productActionReason(deletable, isAdmin);
  /** 直した欄の見た目（青い点・青枠）。枠の太さは変えない（裁定 111） */
  const fieldFor = (f: DirtyField) => (isDirty(f)
    ? fieldCls.replace('border-line', 'border-[#0071e3] ring-[3px] ring-[#0071e3]/15')
    : fieldCls);
  const fieldLabel = (f: DirtyField, htmlFor: string, text: string) => (
    <label htmlFor={htmlFor} className={`flex items-center gap-1.5 text-xs mb-1 ${isDirty(f) ? 'text-[#0071e3] font-semibold' : 'text-content-secondary'}`}>
      <span aria-hidden data-testid={`pb-dot-${f}`} className={`w-[7px] h-[7px] shrink-0 rounded-full ${isDirty(f) ? 'bg-[#0071e3]' : 'bg-transparent'}`} />
      {text}
    </label>
  );
  /** 「前：¥1,420」の行。最初から 16px 取ってあるので、出ても下の欄は動かない（裁定 111） */
  const was = (f: DirtyField) => (
    <div data-testid={`pb-was-${f}`} className="mt-0.5 h-4 overflow-hidden whitespace-nowrap text-ellipsis text-[11.5px] leading-4 text-content-tertiary">
      {isDirty(f) ? t('productBoard.was', { v: before(f) }) : ''}
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        {/* 品名は右欄の頭（PaneHeader）が出す */}
        <p className="text-xs text-content-tertiary">{t('productBoard.saveHint')}</p>
        {/* 停止・統合・削除は品名のすぐ下（大王 2026-11-16「放到显眼处」・草稿 NB7L2YDeM9utF8ShHiA9ve）。
            理由の行は 3 行ぶんの高さを最初から取り、削除の確認は浮かせる（どちらも下の欄を動かさない・裁定 111） */}
        <div className="relative mt-2">
          <div className="grid grid-cols-3 gap-2">
            <button type="button" onClick={onToggleActive}
              className="system-action min-h-11 px-1 rounded-lg border border-line text-sm leading-tight text-content hover:bg-surface-hover">
              {stopped ? t('productBoard.resume') : t('productBoard.stop')}
            </button>
            <button type="button" disabled={!isAdmin} onClick={onMerge} data-testid="pb-merge"
              className="system-action min-h-11 px-1 rounded-lg border border-line text-sm leading-tight text-[#0071e3] disabled:text-content-tertiary disabled:cursor-not-allowed hover:bg-surface-hover disabled:hover:bg-transparent">
              {t('productBoard.merge')}
            </button>
            <button type="button" disabled={!deletable.ok} aria-expanded={confirmDel} onClick={() => setConfirmDel(true)}
              className="system-action min-h-11 px-1 rounded-lg border border-line text-sm leading-tight text-[#d70015] disabled:text-content-tertiary disabled:cursor-not-allowed hover:bg-surface-hover disabled:hover:bg-transparent">
              {t('productBoard.del')}
            </button>
          </div>
          <p data-testid="pb-action-reason" className="mt-1 h-12 overflow-hidden text-xs leading-4 text-content-tertiary">
            {actionReason ? t(actionReason.key, 'slips' in actionReason ? { n: actionReason.slips.toLocaleString(locale) } : undefined) : ''}
          </p>
          {confirmDel && (
            <div role="alertdialog" className="absolute left-0 right-0 top-full z-30 -mt-12 rounded-lg border-2 border-[#d70015] bg-surface-card p-3 text-sm text-content space-y-2 shadow-lg">
              <p>{t('productBoard.delQ', { n: product.name })}</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => { setConfirmDel(false); onDelete(); }} className="system-action min-h-11 px-4 rounded-lg bg-[#d70015] text-white font-medium">{t('productBoard.doDel')}</button>
                <button type="button" onClick={() => setConfirmDel(false)} className="system-action min-h-11 px-3 rounded-lg border border-line text-content-secondary">{t('productBoard.cancel')}</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 買値 */}
      <div className="relative">
        {relation ? (
          <>
            <div className="block text-xs text-content-secondary mb-1">{t('productBoard.f_buy')}</div>
            <div className="rounded-lg border border-line bg-surface-alt px-3 py-2">
              <div className="text-2xl font-semibold tabular-nums text-content">¥{yen(product.unitPrice, locale)}</div>
              <div className="text-sm text-content-secondary">
                {t('productBoard.relAuto', { r: base ? `${base.name} ${formatSignedDelta(relation.fixedDelta)}` : '—' })}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={openRelation} className="system-action min-h-11 px-3 rounded-lg border border-line text-sm text-content hover:bg-surface-hover">{t('productBoard.relDiff')}</button>
                <button type="button" onClick={() => void onRelationOff()} className="system-action min-h-11 px-3 rounded-lg border border-line text-sm text-content hover:bg-surface-hover">{t('productBoard.relOff')}</button>
              </div>
              <p className="mt-1.5 text-xs text-content-tertiary">{t('productBoard.relHint', { r: base?.name ?? '' })}</p>
            </div>
          </>
        ) : (
          <>
            {fieldLabel('buy', `pb-buy-${product.id}`, t('productBoard.f_buy'))}
            <input
              id={`pb-buy-${product.id}`}
              ref={buyRef}
              inputMode="decimal"
              value={buy}
              onChange={e => { setBuy(e.target.value); setTypo(null); }}
              onKeyDown={priceKeys('buy')}
              className={`${fieldFor('buy')} min-h-14 text-2xl font-semibold`}
            />
            {was('buy')}
          </>
        )}
        {product.suggestedPrice ? (
          <p className="mt-1 text-xs text-content-tertiary">{t('productBoard.sug', { v: yen(Math.round(product.suggestedPrice), locale) })}</p>
        ) : null}
        {/* 黄色は浮かせる（下の欄を押し下げない・裁定 111） */}
        {typo?.field === 'buy' && (
          <div className="absolute left-0 right-0 top-full z-20 shadow-lg rounded-lg bg-surface-card">
            <TypoBox old={product.unitPrice} next={typo.value} onFix={() => { setTypo(null); buyRef.current?.focus(); }} onOk={() => void saveAll(['buy'])} />
          </div>
        )}
      </div>

      {/* 売値 */}
      <div className="relative">
        {fieldLabel('sale', `pb-sale-${product.id}`, t('productBoard.f_sale'))}
        <input
          id={`pb-sale-${product.id}`}
          inputMode="decimal"
          value={sale}
          placeholder={(() => { const f = saleFace({ name: product.name, salePrice: null }, lastSale); return f.kind === 'last' ? `${t('productBoard.prev')} ${yen(f.price, locale)}` : ''; })()}
          onChange={e => { setSale(e.target.value); setTypo(null); }}
          onKeyDown={priceKeys('sale')}
          className={`${fieldFor('sale')} min-h-11 text-lg`}
        />
        {was('sale')}
        <p className="text-xs text-content-tertiary">{t('productBoard.f_saleHint')}</p>
        {typo?.field === 'sale' && product.salePrice != null && (
          <div className="absolute left-0 right-0 top-full z-20 shadow-lg rounded-lg bg-surface-card">
            <TypoBox old={product.salePrice} next={typo.value} onFix={() => setTypo(null)} onOk={() => void saveAll(['sale'])} />
          </div>
        )}
      </div>

      {/* 売りの控除 %（大王 2026-10-24・販売伝票の重量引の初期値） */}
      <div>
        {fieldLabel('saleRate', `pb-sale-rate-${product.id}`, t('productBoard.f_saleRate'))}
        <input id={`pb-sale-rate-${product.id}`} inputMode="decimal" value={saleRate} onChange={e => setSaleRate(e.target.value)}
          onKeyDown={enter} className={`${fieldFor('saleRate')} min-h-11`} />
        {was('saleRate')}
        <p className="text-xs text-content-tertiary">{t('productBoard.f_saleRateHint')}</p>
      </div>

      {/* ダスト率・固定控除 */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          {fieldLabel('dust', `pb-dust-${product.id}`, t('productBoard.f_dust'))}
          <input id={`pb-dust-${product.id}`} inputMode="decimal" value={dust} onChange={e => setDust(e.target.value)}
            onKeyDown={enter} className={`${fieldFor('dust')} min-h-11`} />
          {was('dust')}
        </div>
        <div>
          {fieldLabel('kg', `pb-kg-${product.id}`, t('productBoard.f_kg'))}
          <input id={`pb-kg-${product.id}`} inputMode="decimal" value={kg} onChange={e => setKg(e.target.value)}
            onKeyDown={enter} className={`${fieldFor('kg')} min-h-11`} />
          {was('kg')}
        </div>
      </div>

      {/* 分類（選んだらすぐ移す・打ちかけにはならない） */}
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor={`pb-cat-${product.id}`}>{t('productBoard.f_cat')}</label>
        <SelectField id={`pb-cat-${product.id}`} value={categories.some(c => c.name === product.category) ? product.category : ''}
          onChange={e => void changeCategory(e.target.value)} className={`${fieldCls} min-h-11`}>
          {!categories.some(c => c.name === product.category) && <option value="">{t('productBoard.uncategorized')}</option>}
          {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
        </SelectField>
      </div>

      {/* 連動 */}
      <div>
        <div className={`flex items-center gap-1.5 text-xs mb-1 ${isDirty('rel') ? 'text-[#0071e3] font-semibold' : 'text-content-secondary'}`}>
          <span aria-hidden data-testid="pb-dot-rel" className={`w-[7px] h-[7px] shrink-0 rounded-full ${isDirty('rel') ? 'bg-[#0071e3]' : 'bg-transparent'}`} />
          {t('productBoard.f_rel')}
        </div>
        {!relation && !relEdit && (
          <div className="flex items-center gap-3 text-sm text-content">
            <span>{t('productBoard.f_relNone')}</span>
            <button type="button" onClick={openRelation} className="system-action min-h-11 text-[#0071e3] hover:underline">{t('productBoard.relLink')}</button>
          </div>
        )}
        {relEdit && (
          <div className={`space-y-2 rounded-lg border p-2 ${isDirty('rel') ? 'border-[#0071e3] bg-[#f0f7ff] dark:bg-[#0071e3]/10' : 'border-line'}`}>
            <RelationProductCombobox products={products} self={product} value={relBase} onChange={setRelBase} ariaLabel={t('productBoard.relBase')} />
            <input value={relDelta} onChange={e => setRelDelta(e.target.value)} placeholder={t('productBoard.relDelta')} aria-label={t('productBoard.relDelta')}
              onKeyDown={enter} className={`${fieldCls} min-h-11`} />
            <button type="button" onClick={() => setRelEdit(false)} className="system-action min-h-11 px-3 rounded-lg border border-line text-sm text-content-secondary">{t('productBoard.cancel')}</button>
          </div>
        )}
        {was('rel')}
      </div>

      {/* 官网（価格センター） */}
      <Link to="/price-center" className="block text-sm text-[#0071e3] hover:underline">{t('productBoard.web')}</Link>

      {/* 詳細 */}
      <div className="border-t border-line pt-3">
        <button type="button" aria-expanded={more} onClick={() => setMore(v => !v)} className="system-action min-h-11 text-sm text-content-secondary hover:text-content">
          {more ? '▾' : '›'} {t('productBoard.more')}
          {!more && (isDirty('names') || isDirty('tax')) && <span aria-hidden className="ml-1.5 inline-block w-[7px] h-[7px] rounded-full bg-[#0071e3] align-middle" />}
        </button>
        {more && (
          <div className="mt-2 space-y-3">
            {product.referencePrice ? <p className="text-sm text-content-secondary">{t('productBoard.ref', { v: yen(product.referencePrice, locale) })}</p> : null}
            {(['en', 'vi', 'zh'] as const).map(k => (
              <div key={k}>
                <label className="block text-xs text-content-secondary mb-1" htmlFor={`pb-name-${k}-${product.id}`}>
                  {t(k === 'en' ? 'productList.nameEn' : k === 'vi' ? 'productList.nameVi' : 'productList.nameZh')}
                </label>
                <input id={`pb-name-${k}-${product.id}`} value={names[k]} onChange={e => setNames(n => ({ ...n, [k]: e.target.value }))}
                  onKeyDown={enter} className={`${names[k].trim() !== (product[k === 'en' ? 'nameEn' : k === 'vi' ? 'nameVi' : 'nameZh'] ?? '').trim() ? fieldFor('names') : fieldCls} min-h-11`} />
              </div>
            ))}
            <div>
              <label className="block text-xs text-content-secondary mb-1" htmlFor={`pb-tax-${product.id}`}>{t('taxMaterial.defaultLabel')}</label>
              <SelectField id={`pb-tax-${product.id}`} value={tax} onChange={e => setTax(e.target.value as TaxMaterialClassification)} className={`${fieldFor('tax')} min-h-11`}>
                {TAX_MATERIAL_VALUES.map(v => <option key={v} value={v}>{t(TAX_MATERIAL_LABEL_KEYS[v])}</option>)}
              </SelectField>
              {/* 理由の欄は最初から場所を取っておく（変えたときだけ見える・裁定 111） */}
              <input value={taxReason} onChange={e => setTaxReason(e.target.value)} placeholder={t('taxMaterial.reasonPlaceholder')}
                aria-label={t('taxMaterial.reason')} aria-hidden={!isDirty('tax')} tabIndex={isDirty('tax') ? 0 : -1} disabled={!isDirty('tax')}
                onKeyDown={enter} className={`${fieldCls} min-h-11 mt-2 ${isDirty('tax') ? '' : 'invisible'}`} />
              <p className="mt-1 text-xs text-content-tertiary">{t('taxMaterial.noAutomaticEffect')}</p>
            </div>
          </div>
        )}
      </div>

      {/* 保存釦（草稿 v1）。編集欄の下に貼り付き、灰⇄青で色だけが変わる。高さ 68px・釦 132×44 は固定
          分類盤面は main へ貼り付くので底の導線（64px）の上で止める。価格表の浮き層は自分が滾動枠で、導線より上に在るから 0 のまま */}
      <div data-testid="pb-save-bar"
        className="sticky bottom-[calc(64px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:bottom-0 [[data-grid-overlay]_&]:bottom-0 z-10 -mx-4 -mb-4 h-[68px] px-4 flex items-center gap-2.5 border-t border-line bg-surface-card rounded-b-xl">
        <p role="status" className={`flex-1 min-w-0 max-h-[34px] overflow-hidden text-xs leading-[17px] ${dirty.length ? 'text-[#0071e3] font-semibold' : 'text-content-tertiary'}`}>
          {dirty.length ? t('productBoard.unsaved', { n: dirty.length, list: dirty.map(label).join('・') }) : t('productBoard.noChange')}
        </p>
        <button type="button" disabled={dirty.length === 0 || saving} onClick={() => void saveAll()}
          className="system-action shrink-0 w-[132px] h-11 rounded-[10px] text-base font-extrabold bg-[#0071e3] text-white shadow-[0_2px_6px_rgba(0,113,227,.35)] hover:bg-[#0062c4] disabled:bg-surface-alt disabled:text-content-tertiary disabled:shadow-none disabled:cursor-not-allowed">
          {t('productBoard.saveAll')}
        </button>
      </div>
    </div>
  );
}

function TypoBox({ old, next, onFix, onOk }: { old: number; next: number; onFix: () => void; onOk: () => void }) {
  const { t, locale } = useI18n();
  return (
    <div role="alert" className="mt-2 rounded-lg border border-[#b25000]/40 bg-[#fff4e5] dark:bg-[#b25000]/15 p-3 text-sm">
      <p className="font-semibold text-[#b25000] dark:text-[#ffb35c]">{t('productBoard.typoQ', { a: yen(old, locale), b: yen(next, locale) })}</p>
      <p className="mt-1 text-content-secondary">{t('productBoard.typoWhy')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={onFix} className="system-action min-h-11 px-3 rounded-lg border border-line bg-surface-card text-content">{t('productBoard.typoFix')}</button>
        <button type="button" onClick={onOk} className="system-action min-h-11 px-3 rounded-lg bg-[#b25000] text-white font-medium">{t('productBoard.typoOk')}</button>
      </div>
    </div>
  );
}

// ---------- 新規 ----------

function NewPane({
  initialCategory, categories, products, onCancel, onCategoryChange, onCreated,
}: {
  initialCategory: string;
  categories: ProductCategory[];
  products: Product[];
  onCancel: () => void;
  onCategoryChange: (c: string) => void;
  onCreated: (p: Product) => Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [category, setCategory] = useState(initialCategory);
  const [buy, setBuy] = useState('');
  const [sale, setSale] = useState('');
  const [dust, setDust] = useState(String(defaultDustRateFor(initialCategory)));
  const [saving, setSaving] = useState(false);
  const dup = isDuplicateName(name, products);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); }, []);
  // 開いたまま別の分類の「＋」を押したら、その分類で作る（占位カードと保存先を揃える）
  useEffect(() => { setCategory(initialCategory); setDust(String(defaultDustRateFor(initialCategory))); }, [initialCategory]);

  const changeCategory = (c: string) => {
    setCategory(c);
    setDust(String(defaultDustRateFor(c)));
    onCategoryChange(c);
  };

  const submit = async () => {
    const unitPrice = parsePriceInput(toHalfWidthNum(buy));
    const salePrice = sale.trim() === '' ? undefined : parsePriceInput(toHalfWidthNum(sale));
    const dustRate = Number(toHalfWidthNum(dust) || '0');
    if (!name.trim() || dup) return;
    if (unitPrice == null || salePrice === null) { toast.error(t('productBoard.priceInvalid')); return; }
    if (!Number.isFinite(dustRate) || dustRate < 0 || dustRate > 100) { toast.error(t('productList.dustInvalid')); return; }
    setSaving(true);
    try {
      const res = await productApi.create({ name: name.trim(), unitPrice, category, dustRate, ...(salePrice != null ? { salePrice } : {}) });
      await onCreated(res.data);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productBoard.failed')));
    } finally {
      setSaving(false);
    }
  };
  const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-content">{t('productBoard.newCard')}</h3>
        <p className="text-xs text-content-tertiary">{t('productBoard.newHint')}</p>
      </div>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-new-name">
          {t('productBoard.f_name')} <span className="text-[#d70015]">{t('productBoard.req')}</span>
        </label>
        <input id="pb-new-name" ref={nameRef} value={name} onChange={e => setName(e.target.value)} onKeyDown={enter} className={`${fieldCls} min-h-11`} />
        {name.trim() && (
          <p className={`mt-1 text-xs ${dup ? 'text-[#d70015]' : 'text-content-tertiary'}`}>{dup ? t('productBoard.dupNg') : t('productBoard.dupOk')}</p>
        )}
      </div>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-new-cat">{t('productBoard.f_cat')}</label>
        <SelectField id="pb-new-cat" value={category} onChange={e => changeCategory(e.target.value)} className={`${fieldCls} min-h-11`}>
          {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
        </SelectField>
      </div>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-new-buy">
          {t('productBoard.f_buy')} <span className="text-[#d70015]">{t('productBoard.req')}</span>
        </label>
        <input id="pb-new-buy" inputMode="decimal" value={buy} onChange={e => setBuy(e.target.value)} onKeyDown={enter} className={`${fieldCls} min-h-14 text-2xl font-semibold`} />
      </div>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-new-sale">{t('productBoard.f_sale')}</label>
        <input id="pb-new-sale" inputMode="decimal" value={sale} onChange={e => setSale(e.target.value)} onKeyDown={enter} className={`${fieldCls} min-h-11`} />
        <p className="mt-1 text-xs text-content-tertiary">{t('productBoard.f_saleHint')}</p>
      </div>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-new-dust">{t('productBoard.f_dust')}</label>
        <input id="pb-new-dust" inputMode="decimal" value={dust} onChange={e => setDust(e.target.value)} onKeyDown={enter} className={`${fieldCls} min-h-11`} />
        {defaultDustRateFor(category) > 0 && <p className="mt-1 text-xs text-[#b25000] dark:text-[#ffb35c]">{t('productBoard.dustDef')}</p>}
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={saving || !name.trim() || dup || !buy.trim()} onClick={() => void submit()}
          className="system-action min-h-11 px-5 rounded-lg bg-[#0071e3] text-white font-medium disabled:opacity-40">{t('productBoard.reg')}</button>
        <button type="button" onClick={onCancel} className="system-action min-h-11 px-3 rounded-lg border border-line text-content-secondary">{t('productBoard.cancel')}</button>
      </div>
    </div>
  );
}

// ---------- まとめて変える ----------

function BulkPane({
  selected, dependents, mode, amount, onMode, onAmount, operatorName, onCancel, onDone,
}: {
  selected: Product[];
  dependents: string[];
  mode: 'FIXED' | 'PERCENT';
  amount: string;
  onMode: (m: 'FIXED' | 'PERCENT') => void;
  onAmount: (v: string) => void;
  operatorName: string;
  onCancel: () => void;
  onDone: (n: number) => Promise<void>;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const value = Number(toHalfWidthNum(amount).replace(/[−ー－]/g, '-'));
  const ready = selected.length > 0 && amount.trim() !== '' && Number.isFinite(value) && value !== 0;

  const apply = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      await productApi.batchUpdatePrices({
        productIds: selected.map(p => p.id), adjustmentType: mode, adjustmentValue: value,
        operatorName, ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      await onDone(selected.length);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productBoard.failed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-content">{t('productBoard.bTitle')}</h3>
        <p className="text-sm text-content-secondary">{t('productBoard.bSel', { n: selected.length })}</p>
      </div>
      <div role="group" className="inline-flex rounded-lg border border-line overflow-hidden text-sm">
        {(['FIXED', 'PERCENT'] as const).map(m => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => onMode(m)}
            className={`system-action min-h-11 px-4 ${mode === m ? 'bg-[#0071e3] text-white' : 'bg-surface-card text-content-secondary'}`}>
            {t(m === 'FIXED' ? 'productBoard.bYen' : 'productBoard.bPct')}
          </button>
        ))}
      </div>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-bulk-val">{t('productBoard.bVal')}</label>
        <input id="pb-bulk-val" inputMode="decimal" value={amount} onChange={e => onAmount(e.target.value)} placeholder="+20 / -10" className={`${fieldCls} min-h-11 text-lg`} />
      </div>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-bulk-reason">{t('productBoard.bReason')}</label>
        <input id="pb-bulk-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder={t('productBoard.bReasonPh')} className={`${fieldCls} min-h-11`} />
      </div>
      {dependents.length > 0 && <p className="text-xs text-content-secondary">{t('productBoard.bRel', { x: dependents.join('、') })}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={!ready || saving} onClick={() => void apply()}
          className="system-action min-h-11 px-5 rounded-lg bg-[#0071e3] text-white font-medium disabled:opacity-40">{t('productBoard.bApply', { n: selected.length })}</button>
        <button type="button" onClick={onCancel} className="system-action min-h-11 px-3 rounded-lg border border-line text-content-secondary">{t('productBoard.cancel')}</button>
      </div>
    </div>
  );
}

// ---------- 分類 ----------

function CategoryPane({
  category, count, onClose, onSaved,
}: {
  category: ProductCategory | null;
  count: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(category?.name ?? '');
  const [color, setColor] = useState(category?.color ?? CATEGORY_COLORS[0]);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!name.trim()) { toast.error(t('productCategory.name.required')); return; }
    setSaving(true);
    try {
      if (category) await categoryApi.update(category.id, { name: name.trim(), color });
      else await categoryApi.create({ name: name.trim(), color });
      await onSaved();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productBoard.failed')));
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!category || count > 0) return;
    try {
      await categoryApi.deactivate(category.id);
      toast.success(t('productCategory.delete.success', { name: category.name }));
      await onSaved();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productCategory.delete.failed')));
    }
  };

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold text-content">{category ? t('productBoard.catEdit') : t('productBoard.catNew')}</h3>
      <div>
        <label className="block text-xs text-content-secondary mb-1" htmlFor="pb-cat-name">{t('productBoard.catName')}</label>
        <input id="pb-cat-name" value={name} onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }}
          className={`${fieldCls} min-h-11`} autoFocus />
      </div>
      <div>
        <div className="text-xs text-content-secondary mb-1">{t('productBoard.catColor')}</div>
        <div className="flex flex-wrap gap-2">
          {CATEGORY_COLORS.map(c => (
            <button key={c} type="button" aria-pressed={color === c} aria-label={t('productCategory.colorChoice', { color: c })} onClick={() => setColor(c)}
              className={`w-11 h-11 rounded-full flex items-center justify-center ${color === c ? 'ring-2 ring-offset-2 ring-[#0071e3]' : ''}`}>
              <span className="w-7 h-7 rounded-full" style={{ background: c }} />
            </button>
          ))}
        </div>
      </div>
      {category && <p className="text-sm text-content-secondary">{t('productBoard.catCount', { n: count })}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={saving} onClick={() => void save()} className="system-action min-h-11 px-5 rounded-lg bg-[#0071e3] text-white font-medium disabled:opacity-40">{t('productBoard.catSave')}</button>
        <button type="button" onClick={onClose} className="system-action min-h-11 px-3 rounded-lg border border-line text-content-secondary">{t('productBoard.close')}</button>
      </div>
      {category && (
        <div className="border-t border-line pt-3">
          <button type="button" disabled={count > 0} onClick={() => void remove()}
            className="system-action min-h-11 w-full rounded-lg border border-line text-sm text-[#d70015] disabled:text-content-tertiary disabled:cursor-not-allowed">
            {t('productBoard.catDel')}
          </button>
          {count > 0 && <p className="mt-1 text-xs text-content-tertiary">{t('productBoard.catDelNo', { n: count })}</p>}
        </div>
      )}
    </div>
  );
}

export { UNCATEGORIZED_KEY };
