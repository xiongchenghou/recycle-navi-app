import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { toast } from 'sonner';
import { productApi } from '../../api/products';
import type { ProductPriceRelation } from '../../api/priceCenter';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { Modal } from '../ui';
import type { Product, ProductCategory } from '../../types';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { buildBoardGroups, categoryTone, saleFace, searchHits } from '../../utils/productBoard';
import {
  allTyposAcked, applyEntries, bulkEntries, cellTone, commitCellInput, deltaText, editableOrder, gridChanges, gridKey,
  groupChecked, linkedPreview, nextKey, parseGridKey, pasteColumn, priceGridLayout, rebaseline, toggleGroup,
  type BulkMode, type CellTone, type GridChange, type GridConflict, type GridField, type GridKey, type GridRow,
} from '../../utils/priceGrid';
import SelectField from '../ui/SelectField';

/**
 * 商品管理「価格表」（大王 2026-10-27・草稿 XxEAFyLwKjwamDkekdNYAV・裁定 155〔仮番〕）。
 * 入ってすぐ Excel のように格を直し、「保存 N 件」でまとめて保存する（新旧の対照・黄色は 1 件ずつ ✓・8 秒の取り消しは無い）。
 * 判断は `utils/priceGrid.ts`。裁定 111: 保存の行・一括の行・「変化」欄はいつも在り、出たり消えたりしない。
 */

/** 離れる前の確認（126 の LeaveDialog）が読む口 */
export interface LeaveHandle {
  dirty: readonly unknown[];
  title: string;
  lines: string[];
  save: () => Promise<boolean>;
}

const BULK_MODES: BulkMode[] = ['+YEN', '-YEN', '+PCT', '-PCT'];
const NARROW_QUERY = '(max-width: 1499px)';
// 手機（iPhone 縦 375〜430pt）。列幅を詰めて 勾選＋品名＋分類＋買値 を一画面に（11-19 大王紧急）
const PHONE_QUERY = '(max-width: 767px)';

const TONE_CLS: Record<CellTone | 'conflictEdit', string> = {
  plain: '',
  empty: '',
  edited: 'bg-[#e8f1fc] text-[#0058b0] dark:bg-[#0071e3]/20 dark:text-[#8ec5ff]',
  typo: 'bg-[#fff4cc] text-[#7a4b00] shadow-[inset_0_0_0_1.5px_#e3a400] dark:bg-amber-500/20 dark:text-amber-200',
  conflict: 'bg-[#fff0f0] text-[#c4000f] shadow-[inset_0_0_0_1.5px_#d70015] dark:bg-red-500/15 dark:text-red-300',
  conflictEdit: '',
};

function useMedia(query: string) {
  const [hit, setHit] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setHit(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return hit;
}

export default function ProductPriceGrid({
  products, categories, relations, lastSale, readOnly, selectedId, onOpenProduct, onReload, handleRef, overlay,
}: {
  /** 使用中の商品だけ（停止中は分類盤面の「停止中」で扱う） */
  products: Product[];
  categories: ProductCategory[];
  relations: ProductPriceRelation[];
  lastSale: Map<string, number> | null;
  /** 値段を直せない人（細則 7）。格は押せない */
  readOnly: boolean;
  selectedId: number | null;
  /** 品名を押す → 右に今の編集欄（EditPane）を重ねる（表は押さない） */
  onOpenProduct: (id: number) => void;
  onReload: () => Promise<Product[]>;
  handleRef: MutableRefObject<LeaveHandle | null>;
  /** 右に重ねる編集欄（保存の行の下から表の上に被さる） */
  overlay: ReactNode;
}) {
  const { t, locale } = useI18n();
  const narrow = useMedia(NARROW_QUERY);
  const phone = useMedia(PHONE_QUERY);
  const fmt = useCallback((n: number | null | undefined) => (n == null ? '' : n.toLocaleString(locale, { maximumFractionDigits: 2 })), [locale]);
  const fieldLabel = (f: GridField) => t(f === 'BUY' ? 'priceGrid.buy' : 'priceGrid.sale');

  const byId = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);
  const relationOf = useMemo(() => new Map(relations.map(r => [r.dependentProductId, r])), [relations]);
  const rowOf = useCallback((p: Product): GridRow => ({
    id: p.id, buy: p.unitPrice, sale: p.salePrice ?? null, linked: relationOf.has(p.id),
  }), [relationOf]);
  const allRows = useMemo(() => products.map(rowOf), [products, rowOf]);

  const [edits, setEdits] = useState<Map<GridKey, number>>(new Map());
  const [baseline, setBaseline] = useState(() => rebaseline(allRows, null, new Map()));
  const [conflicts, setConflicts] = useState<Map<GridKey, GridConflict>>(new Map());
  const editsRef = useRef(edits);
  editsRef.current = edits;
  // 再読込（自分の EditPane・他の窓）で直していない格だけ今の値へ寄せる
  useEffect(() => { setBaseline(prev => rebaseline(allRows, prev, editsRef.current)); }, [allRows]);

  const [search, setSearch] = useState('');
  const [chip, setChip] = useState<string>('all');
  const groups = useMemo(() => buildBoardGroups(products, categories), [products, categories]);
  const hits = useMemo(() => searchHits(products, search), [products, search]);
  const shown = useMemo(() => groups
    .filter(g => chip === 'all' || g.key === chip)
    .map(g => ({ ...g, products: hits ? g.products.filter(p => hits.has(p.id)) : g.products }))
    .filter(g => g.products.length > 0), [groups, chip, hits]);
  const visibleRows = useMemo(() => shown.flatMap(g => g.products.map(rowOf)), [shown, rowOf]);
  const order = useMemo(() => editableOrder(visibleRows), [visibleRows]);

  const changes = useMemo(() => gridChanges(edits, baseline), [edits, baseline]);
  const changeByKey = useMemo(() => new Map(changes.map(c => [c.key, c])), [changes]);
  /** 保存の行の字（予約した幅の中で差し替える・裁定 111）。alert は赤字（保存しなかった格がある） */
  const [message, setMessage] = useState<{ text: string; alert: boolean } | null>(null);

  // ---------- 格の入力 ----------
  const [editing, setEditing] = useState<GridKey | null>(null);
  const [draft, setDraft] = useState('');
  const [flash, setFlash] = useState<GridKey | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const startEdit = (key: GridKey) => {
    if (readOnly) return;
    setEditing(key);
    setDraft(String(edits.get(key) ?? baseline.get(key) ?? ''));
    setFlash(null);
  };
  useEffect(() => { if (editing) { inputRef.current?.focus(); inputRef.current?.select(); } }, [editing]);

  const setEntries = (entries: [GridKey, number | null][]) => {
    if (entries.length === 0) return;
    setEdits(prev => applyEntries(prev, entries));
    setConflicts(prev => {
      const next = new Map(prev);
      entries.forEach(([k, v]) => { if (v != null) next.delete(k); });
      return next;
    });
    setMessage(null);
  };

  /** true: 受けた（または何もしなかった）。false: 赤く光らせてその場に留まる */
  const commit = (key: GridKey, raw: string): boolean => {
    const result = commitCellInput(raw, baseline.get(key) ?? null);
    if (result.kind === 'invalid') {
      setFlash(key);
      return false;
    }
    setEntries([[key, result.kind === 'set' ? result.value : null]]);
    return true;
  };

  const onCellKey = (e: React.KeyboardEvent<HTMLInputElement>, key: GridKey) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setEntries([[key, null]]);
      setEditing(null);
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    if (!commit(key, draft)) return;
    const next = nextKey(order, key, e.key === 'Enter' ? 'down' : 'right');
    if (next === key) { setEditing(null); return; }
    startEdit(next);
  };

  const onCellPaste = (e: React.ClipboardEvent<HTMLInputElement>, key: GridKey) => {
    const { id, field } = parseGridKey(key);
    const result = pasteColumn(visibleRows, id, field, e.clipboardData.getData('text'), baseline);
    if (!result) return; // 1 行ならふつうに格へ入れる
    e.preventDefault();
    setEntries(result.entries);
    setEditing(null);
    const parts = [t('priceGrid.pasted', { n: result.filled })];
    if (result.skippedLinked) parts.push(t('priceGrid.pasteSkipped', { n: result.skippedLinked }));
    if (result.invalid) parts.push(t('priceGrid.pasteInvalid', { n: result.invalid }));
    if (result.overflow) parts.push(t('priceGrid.pasteOverflow', { n: result.overflow }));
    parts.push(t('priceGrid.notSaved'));
    toast(parts.join(t('priceGrid.sep')), { duration: 8000 });
  };

  // ---------- 一括 ----------
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkField, setBulkField] = useState<GridField>('BUY');
  const [bulkMode, setBulkMode] = useState<BulkMode>('+YEN');
  const [bulkAmount, setBulkAmount] = useState('');
  const applyBulk = () => {
    const amount = Number(toHalfWidthNum(bulkAmount).trim());
    const entries = bulkEntries(allRows, selected, bulkField, bulkMode, amount, baseline);
    if (entries.length === 0) {
      toast.error(t('priceGrid.bulkNothing'));
      return;
    }
    setEntries(entries);
    toast(t('priceGrid.bulkDone', { n: entries.length, f: fieldLabel(bulkField) }), { duration: 6000 });
  };

  // ---------- 保存 ----------
  const [dialog, setDialog] = useState(false);
  const [acked, setAcked] = useState<Set<GridKey>>(new Set());
  const [saving, setSaving] = useState(false);
  const openDialog = () => { setEditing(null); setAcked(new Set()); setDialog(true); };

  const save = useCallback(async (list: GridChange[]): Promise<boolean> => {
    if (list.length === 0) return true;
    setSaving(true);
    try {
      const res = await productApi.savePriceGrid(list.map(c => ({
        productId: c.productId, field: c.field, expected: c.expected, value: c.value,
      })));
      const lost = new Map<GridKey, GridConflict>((res.data.conflicts ?? []).map(c => [gridKey(c.productId, c.field), {
        current: c.current ?? null, changedBy: c.changedBy ?? null, changedAt: c.changedAt ?? null,
      }]));
      const sent = new Set(list.map(c => c.key));
      setEdits(prev => new Map([...prev].filter(([k]) => !sent.has(k))));
      setConflicts(prev => new Map([...prev, ...lost]));
      // 赤い格は他の人の値を開表時の値にし直す（打ち直せばその値に対して保存できる）
      editsRef.current = new Map([...editsRef.current].filter(([k]) => !sent.has(k)));
      // 保存は済んでいる。読み直しだけ失敗しても「保存できませんでした」とは言わない（A 審査 10-27）。
      // onReload は失敗を空の一覧で返す（保存した商品がある以上、成功なら空にならない）。投げても同じ扱い
      let fresh: Product[] = [];
      try { fresh = await onReload(); } catch { fresh = []; }
      const reloaded = fresh.length > 0;
      setBaseline(prev => rebaseline(fresh.length > 0 ? fresh.map(rowOf) : allRows, prev, editsRef.current));
      const savedText = t('priceGrid.savedN', { n: res.data.saved });
      const parts = [savedText];
      if (lost.size > 0) parts.push(t('priceGrid.conflictN', { n: lost.size }));
      if (!reloaded) parts.push(t('priceGrid.reloadFailed'));
      setMessage({ text: parts.join(t('priceGrid.sep')), alert: lost.size > 0 || !reloaded });
      if (lost.size === 0) toast.success(savedText);
      return lost.size === 0;
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('priceGrid.saveFailed')));
      return false;
    } finally {
      setSaving(false);
    }
  }, [allRows, onReload, rowOf, t]);

  // 126 の「保存して移る」: 黄色があれば対照を開いて留まる
  handleRef.current = {
    dirty: changes,
    title: t('priceGrid.leaveTitle', { n: changes.length }),
    lines: changes.slice(0, 6).map(c => `${byId.get(c.productId)?.name ?? c.productId} ${fieldLabel(c.field)} ${c.expected == null ? '—' : fmt(c.expected)} → ${fmt(c.value)}`),
    save: async () => {
      if (!allTyposAcked(changes, new Set())) { openDialog(); return false; }
      return save(changes);
    },
  };
  useEffect(() => () => { handleRef.current = null; }, [handleRef]);

  // ---------- 描画 ----------
  // 品名が 0 幅に潰れないよう最小幅を持たせ、狭い画面では表の中で横に流す。勾選と品名は左に貼り付ける（11-19 大王紧急）
  const layout = priceGridLayout(phone ? 'phone' : narrow ? 'narrow' : 'wide');
  const cols = layout.cols;
  const pinFirst = narrow ? 'sticky left-0 z-[1]' : '';
  const pinName = narrow ? 'sticky left-[36px] z-[1] shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : '';
  const span = cols.length - 1;
  const hasChanges = changes.length > 0;

  const priceCell = (p: Product, field: GridField) => {
    const key = gridKey(p.id, field);
    const relation = field === 'BUY' ? relationOf.get(p.id) : undefined;
    if (relation) {
      const base = byId.get(relation.baseProductId);
      const preview = linkedPreview(relation.baseProductId, relation.fixedDelta, p.id, edits, baseline);
      return (
        <td key={field} data-testid="grid-linked" title={t('priceGrid.linkedTitle')}
          className={`h-10 px-3 border-b border-line bg-surface-alt text-right font-semibold tabular-nums cursor-not-allowed ${preview.moved ? 'text-[#0071e3]' : 'text-content-tertiary'}`}>
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-medium text-content-tertiary">
              = {base?.name ?? '?'} {relation.fixedDelta < 0 ? '−' : '+'} ¥{fmt(Math.abs(relation.fixedDelta))}
            </span>
            <span className="shrink-0">{fmt(preview.value)}</span>
          </span>
        </td>
      );
    }
    const state = cellTone(key, baseline, edits, conflicts);
    const isEditing = editing === key;
    const face = field === 'SALE' && state.tone === 'empty' ? saleFace({ name: p.name, salePrice: null }, lastSale) : null;
    return (
      <td key={field} data-testid="grid-cell" data-key={key} data-tone={state.tone}
        onClick={() => { if (!isEditing) startEdit(key); }}
        className={`relative h-10 px-3 border-b border-line text-right text-[15px] font-semibold tabular-nums font-mono ${readOnly ? '' : 'cursor-text hover:shadow-[inset_0_0_0_1px_#c7d2fe]'} ${TONE_CLS[state.tone]} ${isEditing ? '!shadow-[inset_0_0_0_2px_#0071e3]' : ''} ${flash === key ? '!shadow-[inset_0_0_0_2px_#d70015]' : ''}`}>
        {isEditing ? (
          <input
            ref={inputRef}
            value={draft}
            inputMode="decimal"
            aria-label={`${p.name} ${fieldLabel(field)}`}
            onChange={e => { setDraft(e.target.value); setFlash(null); }}
            onKeyDown={e => onCellKey(e, key)}
            onPaste={e => onCellPaste(e, key)}
            onBlur={() => { if (editing === key) { commit(key, draft); setEditing(null); } }}
            className="absolute inset-[3px] w-[calc(100%-6px)] h-[34px] rounded-[5px] border-0 bg-surface-input px-2 text-right text-content outline-none"
          />
        ) : face?.kind === 'last' ? (
          <span className="font-medium text-content-tertiary">{t('priceGrid.lastSale', { p: fmt(face.price) })}</span>
        ) : fmt(state.value)}
      </td>
    );
  };

  const deltaCell = (p: Product, field: GridField) => {
    const key = gridKey(p.id, field);
    const conflict = conflicts.get(key);
    const relation = field === 'BUY' ? relationOf.get(p.id) : undefined;
    let body: ReactNode = null;
    if (conflict && !edits.has(key)) {
      const at = conflict.changedAt ? new Date(conflict.changedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '';
      body = <span className="font-bold text-[#c4000f] dark:text-red-300">{t('priceGrid.conflictBy', { who: conflict.changedBy ?? t('priceGrid.someone'), at })}</span>;
    } else if (relation) {
      const preview = linkedPreview(relation.baseProductId, relation.fixedDelta, p.id, edits, baseline);
      const old = baseline.get(key) ?? null;
      if (preview.moved && preview.value != null && old != null) {
        body = <span className="text-[#0071e3]">{deltaText(old, preview.value, locale)} {t('priceGrid.linked')}</span>;
      }
    } else if (edits.has(key)) {
      const old = baseline.get(key) ?? null;
      const value = edits.get(key)!;
      const typo = changeByKey.get(key)?.typo ?? null;
      body = old == null
        ? <span className="font-bold text-[#0058b0] dark:text-[#8ec5ff]">{t('priceGrid.new')}</span>
        : <span className={`font-bold ${typo ? 'text-[#9a6200] dark:text-amber-300' : 'text-[#0058b0] dark:text-[#8ec5ff]'}`}>
            {deltaText(old, value, locale)}{typo === 'digits' ? ` ${t('priceGrid.digits')}` : ''}
          </span>;
    }
    return <td key={`d${field}`} data-testid="grid-delta" className="h-10 px-3 border-b border-line text-[12.5px] font-mono whitespace-nowrap overflow-hidden text-ellipsis">{body}</td>;
  };

  const yellow = changes.filter(c => c.typo);
  const plain = changes.filter(c => !c.typo);
  const ackedCount = yellow.filter(c => acked.has(c.key)).length;
  const follow = useMemo(() => relations.flatMap(r => {
    if (!edits.has(gridKey(r.baseProductId, 'BUY'))) return [];
    const p = byId.get(r.dependentProductId);
    const preview = linkedPreview(r.baseProductId, r.fixedDelta, r.dependentProductId, edits, baseline);
    const old = baseline.get(gridKey(r.dependentProductId, 'BUY')) ?? null;
    return p && preview.moved && preview.value != null && old != null ? [{ p, old, value: preview.value }] : [];
  }), [relations, edits, baseline, byId]);

  const changeRow = (c: GridChange, check: boolean) => (
    <tr key={c.key} className={check ? 'bg-[#fff8e1] dark:bg-amber-500/10' : ''}>
      <td className="w-9 px-2 py-1.5 border-b border-line">
        {check && (
          <input type="checkbox" aria-label={`${byId.get(c.productId)?.name ?? ''} ${fieldLabel(c.field)}`}
            checked={acked.has(c.key)}
            onChange={e => setAcked(prev => { const n = new Set(prev); if (e.target.checked) n.add(c.key); else n.delete(c.key); return n; })}
            className="h-4 w-4 accent-[#0071e3]" />
        )}
      </td>
      <td className="px-2 py-1.5 border-b border-line">{byId.get(c.productId)?.name ?? c.productId}</td>
      <td className="px-2 py-1.5 border-b border-line">{fieldLabel(c.field)}</td>
      <td className="px-2 py-1.5 border-b border-line text-right font-mono">{c.expected == null ? '—' : fmt(c.expected)}</td>
      <td className="px-2 py-1.5 border-b border-line text-right font-mono font-bold">{fmt(c.value)}</td>
      <td className="px-2 py-1.5 border-b border-line text-right font-mono">{c.expected == null ? t('priceGrid.new') : deltaText(c.expected, c.value, locale)}</td>
    </tr>
  );
  const dialogHead = (
    <tr className="text-xs text-content-secondary">
      <th className="w-9" /><th className="px-2 py-1 text-left">{t('priceGrid.colName')}</th><th className="px-2 py-1 text-left">{t('priceGrid.colField')}</th>
      <th className="px-2 py-1 text-right">{t('priceGrid.colNow')}</th><th className="px-2 py-1 text-right">{t('priceGrid.colNew')}</th><th className="px-2 py-1 text-right">{t('priceGrid.colDelta')}</th>
    </tr>
  );

  return (
    <div data-testid="price-grid" className="system-panel relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface-card shadow-sm h-[calc(100dvh-274px-env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:h-[calc(100dvh-210px)] min-h-[520px]">
      {/* 1 段目: 探す・分類・保存（いつも在る） */}
      {/* 手機では「保存 N 件」が画面の外に出る（11-19 大王紧急）。2 段目と同じく横に滑らせて届かせる（並びは変えない） */}
      <div className="flex h-14 shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-b border-line px-4">
        <label className="flex h-[34px] w-[260px] max-w-[30%] shrink-0 items-center gap-1.5 rounded-lg border border-line px-2.5 text-content-tertiary">
          <span aria-hidden>⌕</span>
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('priceGrid.search')}
            aria-label={t('priceGrid.search')} className="w-full border-0 bg-transparent text-sm text-content outline-none" />
        </label>
        {narrow ? (
          <SelectField value={chip} onChange={e => setChip(e.target.value)} aria-label={t('priceGrid.category')}
            className="h-8 shrink-0 rounded-full border border-line bg-surface-card px-3 text-[13px] font-semibold text-content">
            <option value="all">{t('priceGrid.categoryAll')}</option>
            {groups.map(g => <option key={g.key} value={g.key}>{g.category ? g.name : t('productBoard.uncategorized')}</option>)}
          </SelectField>
        ) : (
          <div className="flex min-w-0 gap-1.5 overflow-hidden" role="group" aria-label={t('priceGrid.category')}>
            {[{ key: 'all', label: t('priceGrid.all'), dot: null as string | null }, ...groups.map(g => ({
              key: g.key, label: g.category ? g.name : t('productBoard.uncategorized'), dot: categoryTone(g.category?.color).dot,
            }))].map(c => (
              <button key={c.key} type="button" aria-pressed={chip === c.key} onClick={() => setChip(c.key)}
                className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-semibold ${chip === c.key ? 'border-[#0071e3] bg-[#0071e3] text-white' : 'border-line bg-surface-card text-content-secondary'}`}>
                {c.dot && <span className="h-2 w-2 rounded-full" style={{ background: c.dot }} />}{c.label}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          <span data-testid="grid-message" className={`w-[360px] max-w-[28vw] truncate text-right text-[13px] ${message?.alert ? 'font-bold text-[#c4000f] dark:text-red-300' : 'text-content-secondary'}`}>
            {message?.text ?? (readOnly ? t('priceGrid.adminOnly') : hasChanges ? t('priceGrid.unsaved', { n: changes.length }) : t('priceGrid.noChanges'))}
          </span>
          <button type="button" disabled={!hasChanges || saving} onClick={() => { setEdits(new Map()); setMessage(null); }}
            className="h-[34px] whitespace-nowrap rounded-lg border border-line bg-surface-card px-4 text-sm font-semibold text-content disabled:opacity-40">
            {t('priceGrid.cancelAll')}
          </button>
          <button type="button" data-testid="grid-save" disabled={!hasChanges || saving || readOnly} onClick={openDialog}
            className="h-[34px] min-w-[118px] whitespace-nowrap rounded-lg bg-[#0071e3] px-4 text-sm font-semibold text-white disabled:opacity-40">
            {t('priceGrid.saveN', { n: changes.length })}
          </button>
        </div>
      </div>
      {/* 2 段目: 一括と凡例（いつも在る・選んでいなければ灰色） */}
      <div className="flex h-[46px] shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-line bg-surface-alt px-4 text-[13px] text-content-secondary [&>*]:shrink-0">
        <span className="w-24 font-bold text-content">{t('priceGrid.selected', { n: selected.size })}</span>
        <span>{t('priceGrid.together')}</span>
        <SelectField value={bulkField} disabled={selected.size === 0 || readOnly} onChange={e => setBulkField(e.target.value as GridField)}
          aria-label={t('priceGrid.bulkTarget')} className="h-[30px] rounded-md border border-line bg-surface-card px-2 text-content disabled:opacity-40">
          <option value="BUY">{t('priceGrid.buy')}</option>
          <option value="SALE">{t('priceGrid.sale')}</option>
        </SelectField>
        <SelectField value={bulkMode} disabled={selected.size === 0 || readOnly} onChange={e => setBulkMode(e.target.value as BulkMode)}
          aria-label={t('priceGrid.bulkMode')} className="h-[30px] rounded-md border border-line bg-surface-card px-2 text-content disabled:opacity-40">
          {BULK_MODES.map(m => <option key={m} value={m}>{t(`priceGrid.mode.${m}`)}</option>)}
        </SelectField>
        <input value={bulkAmount} disabled={selected.size === 0 || readOnly} onChange={e => setBulkAmount(e.target.value)} placeholder="0"
          inputMode="decimal" aria-label={t('priceGrid.bulkAmount')}
          className="h-[30px] w-[90px] rounded-md border border-line bg-surface-card px-2 text-right text-content disabled:opacity-40" />
        <button type="button" disabled={selected.size === 0 || readOnly} onClick={applyBulk}
          className="h-[30px] whitespace-nowrap rounded-md border border-line bg-surface-card px-3 font-semibold text-content disabled:opacity-40">
          {t('priceGrid.bulkApply', { f: fieldLabel(bulkField) })}
        </button>
        <div className="ml-auto flex gap-3.5 text-xs text-content-tertiary max-[1499px]:hidden">
          <span><i className="mr-1 inline-block h-3.5 w-3.5 rounded-sm border border-line bg-[#e8f1fc] align-[-2px]" />{t('priceGrid.legendEdited')}</span>
          <span><i className="mr-1 inline-block h-3.5 w-3.5 rounded-sm border border-[#e3a400] bg-[#fff4cc] align-[-2px]" />{t('priceGrid.legendTypo')}</span>
          <span><i className="mr-1 inline-block h-3.5 w-3.5 rounded-sm border border-line bg-surface-alt align-[-2px]" />{t('priceGrid.legendLinked')}</span>
          <span><i className="mr-1 inline-block h-3.5 w-3.5 rounded-sm border border-[#d70015] bg-[#fff0f0] align-[-2px]" />{t('priceGrid.legendConflict')}</span>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-auto">
        <table className="w-full table-fixed border-separate border-spacing-0 text-sm tabular-nums" style={layout.minWidth ? { minWidth: layout.minWidth } : undefined}>
          <colgroup>{cols.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead>
            <tr className="text-[12.5px] font-semibold text-content-secondary">
              {[
                ['', 'left'], [t('priceGrid.colName'), 'left'], [t('priceGrid.colCategory'), 'left'], [t('priceGrid.colBuy'), 'right'],
                [t('priceGrid.colDelta'), 'left'], [t('priceGrid.colSale'), 'right'], [t('priceGrid.colDelta'), 'left'], ...(narrow ? [] : [['', 'left']]),
              ].map(([label, align], i) => (
                <th key={i} className={`sticky top-0 h-9 border-b border-line bg-surface-alt px-3 ${align === 'right' ? 'text-right' : 'text-left'} ${narrow && i === 0 ? 'left-0 z-[4]' : narrow && i === 1 ? 'left-[36px] z-[4]' : 'z-[3]'}`}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map(g => {
              const tone = categoryTone(g.category?.color);
              const rows = g.products.map(rowOf);
              const label = g.category ? g.name : t('productBoard.uncategorized');
              return [
                <tr key={`h-${g.key}`}>
                  <td className={`h-[34px] border-b border-line p-0 text-center ${pinFirst}`} style={{ background: tone.bg }}>
                    <input type="checkbox" disabled={readOnly || !rows.some(r => !r.linked)} checked={groupChecked(rows, selected)}
                      onChange={() => setSelected(prev => toggleGroup(rows, prev))} aria-label={t('priceGrid.pickGroup', { c: label })}
                      className="h-4 w-4 align-middle accent-[#0071e3]" />
                  </td>
                  <td colSpan={span} className="h-[34px] border-b border-line px-3 text-[13.5px] font-bold" style={{ background: tone.bg, color: tone.fg }}>
                    <span className={narrow ? 'sticky left-[48px]' : ''}>● {label}<span className="ml-3 font-medium text-content-secondary">{t('priceGrid.count', { n: g.products.length })}</span></span>
                  </td>
                </tr>,
                ...g.products.map(p => {
                  const linked = relationOf.has(p.id);
                  // 貼り付けた格は下が透けないよう不透明の地（選んだ行は薄い青を不透明で）
                  const pinBg = selectedId === p.id ? 'bg-[#f3f8fe] dark:bg-[#0d2238]' : 'bg-surface-card';
                  return (
                    <tr key={p.id} data-testid="grid-row" className={selectedId === p.id ? 'bg-[#e8f1fc]/50 dark:bg-[#0071e3]/10' : ''}>
                      <td className={`h-10 border-b border-line p-0 text-center ${pinFirst} ${narrow ? pinBg : ''}`}>
                        {!linked && (
                          <input type="checkbox" disabled={readOnly} checked={selected.has(p.id)} aria-label={t('priceGrid.pick', { n: p.name })}
                            onChange={() => setSelected(prev => { const n = new Set(prev); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })}
                            className="h-4 w-4 align-middle accent-[#0071e3]" />
                        )}
                      </td>
                      <td data-testid="grid-name" className={`h-10 border-b border-line px-3 ${pinName} ${narrow ? pinBg : ''}`}>
                        <button type="button" data-open-product="" onClick={() => onOpenProduct(p.id)} title={p.name}
                          className="block w-full truncate text-left font-semibold text-content hover:text-[#0071e3] hover:underline">
                          {p.name}
                        </button>
                      </td>
                      <td className="h-10 truncate border-b border-line px-3 text-[13px] text-content-secondary">{label}</td>
                      {priceCell(p, 'BUY')}
                      {deltaCell(p, 'BUY')}
                      {priceCell(p, 'SALE')}
                      {deltaCell(p, 'SALE')}
                      {!narrow && <td className="h-10 border-b border-line" />}
                    </tr>
                  );
                }),
              ];
            })}
          </tbody>
        </table>
        {shown.length === 0 && <p className="py-10 text-center text-sm text-content-tertiary">{t('priceGrid.noHits')}</p>}
      </div>

      {overlay && (
        <div data-testid="grid-overlay" data-grid-overlay="" className="absolute bottom-0 right-0 top-[102px] z-30 w-[420px] max-w-full overflow-y-auto border-l border-line bg-surface-card p-4 shadow-[-12px_0_30px_rgba(0,0,0,0.12)]">
          {overlay}
        </div>
      )}

      {dialog && (
        <Modal title={t('priceGrid.dialogTitle', { n: changes.length })} ariaLabel={t('priceGrid.dialogTitle', { n: changes.length })}
          maxWidth="max-w-3xl" onClose={() => { if (!saving) setDialog(false); }}>
          <div className="space-y-3 p-5 text-sm" data-testid="grid-dialog">
            {yellow.length > 0 && (
              <>
                <p className="text-[13px] font-bold text-[#9a6200] dark:text-amber-300">{t('priceGrid.dialogTypo')}</p>
                <table className="w-full border-collapse tabular-nums"><thead>{dialogHead}</thead><tbody>{yellow.map(c => changeRow(c, true))}</tbody></table>
              </>
            )}
            {plain.length > 0 && (
              <>
                <p className="text-[13px] font-bold text-content-secondary">{t('priceGrid.dialogChanges')}</p>
                <table className="w-full border-collapse tabular-nums"><thead>{dialogHead}</thead><tbody>{plain.map(c => changeRow(c, false))}</tbody></table>
              </>
            )}
            {follow.length > 0 && (
              <>
                <p className="text-[13px] font-bold text-content-secondary">{t('priceGrid.dialogFollow')}</p>
                <table className="w-full border-collapse tabular-nums"><tbody>{follow.map(f => (
                  <tr key={f.p.id}>
                    <td className="w-9 border-b border-line" /><td className="px-2 py-1.5 border-b border-line">{f.p.name}</td>
                    <td className="px-2 py-1.5 border-b border-line">{t('priceGrid.buy')}</td>
                    <td className="px-2 py-1.5 border-b border-line text-right font-mono">{fmt(f.old)}</td>
                    <td className="px-2 py-1.5 border-b border-line text-right font-mono font-bold text-[#0071e3]">{fmt(f.value)}</td>
                    <td className="px-2 py-1.5 border-b border-line text-right font-mono">{deltaText(f.old, f.value, locale)}</td>
                  </tr>
                ))}</tbody></table>
              </>
            )}
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <span className={`mr-auto text-[13px] ${yellow.length ? 'text-[#9a6200] dark:text-amber-300' : 'text-content-secondary'}`}>
                {yellow.length
                  ? t(ackedCount < yellow.length ? 'priceGrid.ackPending' : 'priceGrid.ackDone', { done: ackedCount, need: yellow.length })
                  : t('priceGrid.noUndo')}
              </span>
              <button type="button" disabled={saving} onClick={() => setDialog(false)}
                className="h-[34px] rounded-lg border border-line bg-surface-card px-4 font-semibold text-content">{t('priceGrid.back')}</button>
              <button type="button" data-testid="grid-commit" disabled={saving || !allTyposAcked(changes, acked)}
                onClick={async () => { await save(changes); setDialog(false); }}
                className="h-[34px] min-w-[118px] rounded-lg bg-[#0071e3] px-4 font-semibold text-white disabled:opacity-40">
                {t('priceGrid.saveN', { n: changes.length })}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
