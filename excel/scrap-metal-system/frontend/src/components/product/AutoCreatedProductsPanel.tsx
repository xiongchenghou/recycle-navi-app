import { useState, useCallback, useEffect, useMemo } from 'react';
import type { AutoCreatedProduct } from '../../types';
import { productApi } from '../../api/products';
import { useProductStore } from '../../stores/useProductStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { toast } from 'sonner';
import { getApiErrorMessage, isQuietReadFailure } from '../../api/client';
import { Badge } from '../ui';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { useI18n } from '../../i18n/useI18n';
import LoadCheckFailed from '../ui/LoadCheckFailed';
import SelectField from '../ui/SelectField';
import ProductMergeDialog from './ProductMergeDialog';
import { deleteEligibility } from '../../utils/productBoard';
import { productActionReason } from '../../utils/productMerge';

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  return s.slice(0, 10).replace(/-/g, '/');
}

/** 1 行ぶんの編集中の値。触っていない項目は元の値のまま */
interface Draft {
  name: string;
  category: string;
  unitPrice: string;
  dustRate: string;
}

function draftOf(p: AutoCreatedProduct): Draft {
  return {
    name: p.name ?? '',
    category: p.category ?? '',
    unitPrice: String(p.unitPrice ?? 0),
    dustRate: String(p.dustRate ?? 0),
  };
}

/**
 * 伝票入力の品名打ち間違いで自動作成された疑いのある商品を、<b>その場で整理する</b>パネル。
 * 該当 0 件（または後端未デプロイ）のときは何も描画しない。
 *
 * <p><b>なぜ入力欄が並んでいるのか</b>: 以前ここには「確認」ボタンしか無く、それは
 * {@code auto_created} を落とすだけだった。名前や分類を直したい場合は下の商品一覧まで
 * 降りて直し、<b>それからここへ戻ってもう一度「確認」を押す</b>必要があった
 * — しかも更新 API は {@code auto_created} を落とさないので、直しただけでは帯から消えない。
 * その二段構えは画面のどこにも書かれておらず、オーナーから
 * 「確認って何の意味があるの、操作が 1 つ増えるだけ」と指摘された。実際その通りだった。</p>
 *
 * <p>いまは 1 行の中で直して「確定」を 1 回押せば、修正と承認が同時に終わる。
 * 何も直さずに押せば「そのままで正しい」という従来どおりの承認になる。</p>
 */
export default function AutoCreatedProductsPanel() {
  const { t, locale } = useI18n();
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'ADMIN';
  const fetchProducts = useProductStore((s) => s.fetchProducts);
  const products = useProductStore((s) => s.products);
  const categories = useProductStore((s) => s.categories);

  const [items, setItems] = useState<AutoCreatedProduct[]>([]);
  const [open, setOpen] = useState(true);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  /** 品目 id → 使った伝票の数（削除の可否・盤面と同じ口径）。取れなければ null＝削除は押させない */
  const [usage, setUsage] = useState<Map<number, number> | null>(null);
  const [mergeSource, setMergeSource] = useState<AutoCreatedProduct | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<number | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await productApi.getAutoCreated();
      setItems(res.data);
      // 取り直しても<b>編集中の下書きは捨てない</b>。
      //
      // ここを毎回作り直していたせいで、3 行直して 1 行目を確定した瞬間
      // （確定 → fetchProducts → products 変化 → この load）に
      // 残り 2 行の修正が黙って消えていた。しかも消えたことに気づかないまま
      // 次の「確定」を押すと、<b>打ち間違いのままの品名と単価が正式化される</b>。
      // 複数行を直してから順に確定するのは自然な使い方なので、必ず起きる。
      //
      // 既に画面に在る行の下書きは人が触ったものとして優先し、
      // 新しく現れた行にだけ初期値を作る。
      setDrafts((prev) => {
        const next: Record<number, Draft> = {};
        res.data.forEach((p) => {
          next[p.id] = prev[p.id] ?? draftOf(p);
        });
        return next;
      });
      setLoadFailed(false);
    } catch (err) {
      // 無い機能（404）・権限外（403）だけ黙る。読めないのを「要確認なし」と見せない（今の行は残す）
      setLoadFailed(!isQuietReadFailure(err));
    }
  }, []);

  // 商品一覧が変わったら取り直す。以前は mount 時の 1 回だけで、
  // 別のタブで商品を直してから戻っても古い内容が残っていた
  useEffect(() => {
    load();
  }, [load, products]);

  const loadUsage = useCallback(async () => {
    try {
      const res = await productApi.usageCounts();
      setUsage(new Map(Object.entries(res.data).map(([k, v]) => [Number(k), v])));
    } catch {
      setUsage(null);
    }
  }, []);
  useEffect(() => {
    if (isAdmin) void loadUsage();
  }, [isAdmin, loadUsage, products]);

  /** 削除（伝票で一度も使っていない商品だけ・裁定 113）。毎回確かめてから */
  const handleDelete = useCallback(async (p: AutoCreatedProduct) => {
    setConfirmDelId(null);
    try {
      await productApi.delete(p.id);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productBoard.failed')));
      void loadUsage();
      return;
    }
    toast.success(t('productBoard.deleted', { n: p.name }));
    setItems((prev) => prev.filter((i) => i.id !== p.id));
    fetchProducts();
  }, [fetchProducts, loadUsage, t]);

  const setDraft = useCallback((id: number, patch: Partial<Draft>) => {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }, []);

  /** 元の値から変わった項目だけを送る（変わっていなければ「そのまま承認」になる） */
  const buildPatch = useCallback((p: AutoCreatedProduct, d: Draft | undefined) => {
    if (!d) return {};
    const patch: Record<string, unknown> = {};
    if (d.name.trim() && d.name.trim() !== (p.name ?? '')) patch.name = d.name.trim();
    if (d.category !== (p.category ?? '')) {
      patch.category = d.category;
      patch.categoryId = categories.find((c) => c.name === d.category)?.id;
    }
    const price = parseFloat(d.unitPrice);
    if (!isNaN(price) && price !== (p.unitPrice ?? 0)) patch.unitPrice = price;
    const dust = parseFloat(d.dustRate);
    if (!isNaN(dust) && dust !== (p.dustRate ?? 0)) patch.dustRate = dust;
    return patch;
  }, [categories]);

  const handleConfirm = useCallback(
    async (p: AutoCreatedProduct) => {
      const patch = buildPatch(p, drafts[p.id]);
      const edited = Object.keys(patch).length > 0;

      if (edited) {
        const price = patch.unitPrice as number | undefined;
        if (price !== undefined && (isNaN(price) || price < 0)) {
          toast.error(t('autoCreated.priceInvalid'));
          return;
        }
        const dust = patch.dustRate as number | undefined;
        if (dust !== undefined && (isNaN(dust) || dust < 0 || dust > 100)) {
          toast.error(t('autoCreated.dustInvalid'));
          return;
        }
      }

      setConfirmingId(p.id);
      try {
        await productApi.confirmAutoCreated(p.id, patch);
        toast.success(t(edited ? 'autoCreated.confirmEdited' : 'autoCreated.confirmed', { name: p.name }));
        setItems((prev) => prev.filter((i) => i.id !== p.id));
        // 確定した行の下書きだけを捨てる。他の行は人が直しかけているかもしれない
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[p.id];
          return next;
        });
        fetchProducts();
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('autoCreated.confirmFailed')));
      } finally {
        setConfirmingId(null);
      }
    },
    [buildPatch, drafts, fetchProducts, t]
  );

  const inputClass =
    'border rounded-md px-3 py-2 text-sm bg-surface-input text-content border-line-strong focus:ring-2 focus:ring-blue-100 focus:border-blue-400 transition-colors !min-h-[44px]';

  /** 何か直したか（ボタンの文言を変えて、押す前に何が起きるか分かるようにする） */
  const editedIds = useMemo(() => {
    const s = new Set<number>();
    items.forEach((p) => {
      if (Object.keys(buildPatch(p, drafts[p.id])).length > 0) s.add(p.id);
    });
    return s;
  }, [items, drafts, buildPatch]);

  /** 統合…・削除（大王 2026-11-16「两处都放」：盤面の右欄と同じ 2 つを要確認の行にも） */
  const rowActions = (p: AutoCreatedProduct) => {
    const del = deleteEligibility(p.id, usage, isAdmin);
    // 削除の確認はその場の置き換え（統合…・削除の 2 つが「削除する・やめる」に替わり、下の行が問いになる）。
    // 表は横に滾動する枠の中なので、浮かせると最後の行で切れる
    if (confirmDelId === p.id) {
      return (
        <>
          <button type="button" autoFocus onClick={() => void handleDelete(p)}
            className="system-action px-1 py-2 rounded-lg text-xs font-semibold bg-[#d70015] text-white min-h-[44px] leading-tight">
            {t('productBoard.doDel')}
          </button>
          <button type="button" onClick={() => setConfirmDelId(null)}
            className="system-action px-1 py-2 rounded-lg text-xs font-semibold text-content-secondary border border-line hover:bg-surface-hover min-h-[44px] leading-tight">
            {t('productBoard.cancel')}
          </button>
        </>
      );
    }
    return (
      <>
        <button type="button" onClick={() => setMergeSource(p)}
          className="system-action px-1 py-2 rounded-lg text-xs font-semibold text-[#0071e3] border border-line hover:bg-surface-hover min-h-[44px] leading-tight">
          {t('productBoard.mergeShort')}
        </button>
        <button type="button" disabled={!del.ok} aria-expanded={confirmDelId === p.id} onClick={() => setConfirmDelId(p.id)}
          className="system-action px-1 py-2 rounded-lg text-xs font-semibold text-[#d70015] border border-line hover:bg-surface-hover disabled:text-content-tertiary disabled:cursor-not-allowed disabled:hover:bg-transparent min-h-[44px] leading-tight">
          {t('productBoard.del')}
        </button>
      </>
    );
  };
  /** 削除できない理由（確認中は問い）。2 行ぶんの高さを最初から取る（出ても行の高さが変わらない・裁定 111） */
  const rowReason = (p: AutoCreatedProduct) => {
    const r = productActionReason(deleteEligibility(p.id, usage, isAdmin), isAdmin);
    const text = confirmDelId === p.id ? t('autoCreated.delQShort', { n: p.name }) : !r ? '' : r.key === 'productBoard.delNoMerge'
      ? t('autoCreated.usedShort', { n: r.slips.toLocaleString(locale) })
      : t(r.key);
    return (
      <p data-testid={`auto-created-reason-${p.id}`} title={text} className={`mt-1 h-8 overflow-hidden text-left text-[11px] leading-4 ${confirmDelId === p.id ? 'text-[#d70015] font-semibold' : 'text-content-tertiary'}`}>{text}</p>
    );
  };
  if (items.length === 0) {
    return loadFailed ? <LoadCheckFailed testId="auto-created-load-failed" message={t('autoCreated.loadFailed')} onRetry={() => { void load(); }} /> : null;
  }

  return (
    <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-amber-500/40 overflow-hidden">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="system-action w-full px-4 py-3 flex items-center gap-2 text-left hover:bg-surface-hover transition-colors min-h-[44px]"
      >
        <span className="text-base">⚠️</span>
        <h3 className="system-section-title text-sm font-bold text-content">{t('autoCreated.title')}</h3>
        <Badge variant="orange" size="sm">
          {t('autoCreated.count', { count: items.length })}
        </Badge>
        <svg
          className={`ml-auto w-4 h-4 text-content-secondary transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={2}
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
        </svg>
      </button>

      {open && (
        <>
          <p className="system-note px-4 pb-3 text-xs text-content-secondary">
            {t('autoCreated.explanationLead')}
            <b>{t('autoCreated.explanationAction')}</b>
            {t('autoCreated.explanationPriceLead')}
            <b>{t('autoCreated.explanationPriceWarning')}</b>
            {t('autoCreated.explanationPriceTail')}
            {!isAdmin && (
              <span className="block mt-1 accent-amber">
                {t('autoCreated.adminRequired')}
              </span>
            )}
          </p>

          {/* Desktop table */}
          <div className="system-data-region hidden md:block border-t border-line overflow-x-auto">
            <table className="system-table w-full text-sm min-w-[1000px]">
              <thead>
                <tr className="bg-surface-alt border-b border-line">
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('autoCreated.productName')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary w-40">{t('autoCreated.category')}</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold text-content-secondary w-28">{t('autoCreated.unitPrice')}</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold text-content-secondary w-24">{t('autoCreated.dustRate')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary w-28">{t('autoCreated.slipNumber')}</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary w-24">{t('autoCreated.createdAt')}</th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary w-60">{t('autoCreated.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => {
                  const d = drafts[p.id] ?? draftOf(p);
                  return (
                    <tr key={p.id} className="border-b border-line last:border-b-0">
                      <td className="px-3 py-2">
                        {isAdmin ? (
                          <input
                            value={d.name}
                            onChange={(e) => setDraft(p.id, { name: e.target.value })}
                            aria-label={t('autoCreated.aria.productName', { name: p.name })}
                            className={`system-field ${inputClass} w-full font-medium`}
                          />
                        ) : (
                          <span className="font-medium text-content">{p.name}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {isAdmin ? (
                          <SelectField
                            value={d.category}
                            onChange={(e) => setDraft(p.id, { category: e.target.value })}
                            aria-label={t('autoCreated.aria.category', { name: p.name })}
                            className={`system-field ${inputClass} w-full text-xs`}
                          >
                            <option value="">{t('autoCreated.uncategorized')}</option>
                            {categories.map((c) => (
                              <option key={c.id} value={c.name}>
                                {c.icon} {c.name}
                              </option>
                            ))}
                          </SelectField>
                        ) : (
                          <span className="text-content-secondary">{p.category || t('autoCreated.uncategorized')}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {isAdmin ? (
                          <input
                            value={d.unitPrice}
                            inputMode="decimal"
                            onChange={(e) =>
                              setDraft(p.id, {
                                unitPrice: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, ''),
                              })
                            }
                            aria-label={t('autoCreated.aria.unitPrice', { name: p.name })}
                            className={`system-field system-number ${inputClass} w-full text-right tabular-nums`}
                          />
                        ) : (
                          <span className="system-number tabular-nums text-content">
                            ¥{(p.unitPrice ?? 0).toLocaleString(locale)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {isAdmin ? (
                          <input
                            value={d.dustRate}
                            inputMode="decimal"
                            onChange={(e) =>
                              setDraft(p.id, {
                                dustRate: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, ''),
                              })
                            }
                            aria-label={t('autoCreated.aria.dustRate', { name: p.name })}
                            className={`system-field system-number ${inputClass} w-full text-right tabular-nums`}
                          />
                        ) : (
                          <span className="system-number tabular-nums text-content-secondary">
                            {p.dustRate > 0 ? `${p.dustRate}%` : '—'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-content-secondary whitespace-nowrap">
                        {p.createdFromSlipNo != null ? `No.${p.createdFromSlipNo}` : '—'}
                      </td>
                      <td className="px-3 py-2 text-xs text-content-secondary whitespace-nowrap">
                        {fmtDate(p.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-center align-top">
                        {isAdmin && (
                          <div className="relative">
                            <div className="grid grid-cols-3 gap-1.5">
                              <button
                                onClick={() => handleConfirm(p)}
                                disabled={confirmingId === p.id}
                                title={
                                  editedIds.has(p.id)
                                    ? t('autoCreated.confirmEditedHint')
                                    : t('autoCreated.confirmHint')
                                }
                                className="system-action px-1 py-2 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 transition-colors disabled:opacity-50 min-h-[44px] leading-tight"
                              >
                                {editedIds.has(p.id) ? t('autoCreated.confirmEditedAction') : t('autoCreated.confirmAction')}
                              </button>
                              {rowActions(p)}
                            </div>
                            {rowReason(p)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden border-t border-line divide-y t-divide">
            {items.map((p) => {
              const d = drafts[p.id] ?? draftOf(p);
              return (
                <div key={p.id} className="p-3 space-y-2">
                  {isAdmin ? (
                    <>
                      <input
                        value={d.name}
                        onChange={(e) => setDraft(p.id, { name: e.target.value })}
                        aria-label={t('autoCreated.aria.productName', { name: p.name })}
                        className={`system-field ${inputClass} w-full font-medium`}
                      />
                      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                        <SelectField
                          value={d.category}
                          onChange={(e) => setDraft(p.id, { category: e.target.value })}
                          aria-label={t('autoCreated.aria.category', { name: p.name })}
                          className={`system-field ${inputClass} w-full text-xs`}
                        >
                          <option value="">{t('autoCreated.uncategorized')}</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.icon} {c.name}
                            </option>
                          ))}
                        </SelectField>
                        <input
                          value={d.unitPrice}
                          inputMode="decimal"
                          onChange={(e) =>
                            setDraft(p.id, {
                              unitPrice: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, ''),
                            })
                          }
                          aria-label={t('autoCreated.aria.unitPrice', { name: p.name })}
                          placeholder={t('autoCreated.unitPrice')}
                          className={`system-field system-number ${inputClass} w-full text-right tabular-nums`}
                        />
                        <input
                          value={d.dustRate}
                          inputMode="decimal"
                          onChange={(e) =>
                            setDraft(p.id, {
                              dustRate: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, ''),
                            })
                          }
                          aria-label={t('autoCreated.aria.dustRate', { name: p.name })}
                          placeholder={t('autoCreated.dustRate')}
                          className={`system-field system-number ${inputClass} w-full text-right tabular-nums min-[360px]:col-start-2`}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-content">{p.name}</span>
                      <span className="system-number text-sm font-bold tabular-nums text-content shrink-0">
                        ¥{(p.unitPrice ?? 0).toLocaleString(locale)}
                      </span>
                    </div>
                  )}
                  <div className="system-caption flex items-center gap-2 flex-wrap text-xs text-content-tertiary">
                    {p.createdFromSlipNo != null && (
                      <span className="font-mono">No.{p.createdFromSlipNo}</span>
                    )}
                    <span>{fmtDate(p.createdAt)}</span>
                  </div>
                  {isAdmin && (
                    <div className="relative">
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          onClick={() => handleConfirm(p)}
                          disabled={confirmingId === p.id}
                          className="system-action px-1 py-2 rounded-xl text-sm font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 transition-colors disabled:opacity-50 min-h-[44px] leading-tight"
                        >
                          {editedIds.has(p.id) ? t('autoCreated.confirmEditedAction') : t('autoCreated.confirmAction')}
                        </button>
                        {rowActions(p)}
                      </div>
                      {rowReason(p)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {mergeSource && (
        <ProductMergeDialog
          source={mergeSource}
          products={products}
          onClose={() => setMergeSource(null)}
          onMerged={() => {
            const gone = mergeSource.id;
            setMergeSource(null);
            setItems((prev) => prev.filter((i) => i.id !== gone));
            fetchProducts();
          }}
        />
      )}
    </div>
  );
}
