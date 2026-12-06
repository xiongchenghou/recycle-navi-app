import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import Modal from '../ui/Modal';
import { useLayer } from '../../hooks/useLayer';
import { useI18n } from '../../i18n/useI18n';
import { productApi, type ProductMergePreview, type ProductMergeResult } from '../../api/products';
import { getApiErrorMessage } from '../../api/client';
import { rankMergeCandidates, type MergeCandidateProduct, type MergeCandidateSource } from '../../utils/productMerge';

/** 帳簿（utils/layerStack）に載せる名前。盤面の ↑↓ はこれが開いている間は動かない */
export const PRODUCT_MERGE_LAYER = 'product-merge';

/** 一度に見せる候補の数（近い順）。探せば残りも出る */
const SHOW = 30;
/** 動く伝票は先頭からこれだけ並べ、残りは「ほか n 枚」 */
const SLIP_LINES = 6;

/**
 * 打ち間違いで出来た商品を、正しい商品へ統合する窓（大王 2026-11-16・草稿 NB7L2YDeM9utF8ShHiA9ve）。
 * 左＝統合先の候補（名前の近い順）、右＝統合したら何が起きるか（動く伝票・変わらないもの・紙は刷り直さない）。
 * 後端が「統合できない理由」を返したら釦は押せない（理由はそのまま見せる）。
 */
export default function ProductMergeDialog({ source, products, onClose, onMerged }: {
  source: MergeCandidateSource;
  products: readonly MergeCandidateProduct[];
  onClose: () => void;
  /** targetId は選んだ統合先（結果には名前しか無い） */
  onMerged: (result: ProductMergeResult, targetId: number) => void;
}) {
  const { t, locale } = useI18n();
  useLayer(PRODUCT_MERGE_LAYER, true);
  const [query, setQuery] = useState('');
  const [targetId, setTargetId] = useState<number | null>(null);
  const [preview, setPreview] = useState<ProductMergePreview | null>(null);
  const [previewState, setPreviewState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [working, setWorking] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { searchRef.current?.focus(); }, []);

  const ranked = useMemo(() => rankMergeCandidates(source, products, query), [source, products, query]);
  const shown = ranked.slice(0, SHOW);
  const target = targetId == null ? null : products.find(p => p.id === targetId) ?? null;

  useEffect(() => {
    if (targetId == null) return;
    let alive = true;
    setPreview(null);
    setPreviewState('loading');
    productApi.mergePreview(source.id, targetId)
      .then(res => { if (alive) { setPreview(res.data); setPreviewState('idle'); } })
      .catch(() => { if (alive) setPreviewState('failed'); });
    return () => { alive = false; };
  }, [source.id, targetId]);

  const blocked = (preview?.blockers.length ?? 0) > 0;
  const canGo = !!preview && !blocked && !working && preview.targetId === targetId;

  const go = async () => {
    if (!canGo || targetId == null) return;
    setWorking(true);
    try {
      const res = await productApi.mergeInto(source.id, targetId);
      toast.success(t('mergeDlg.done', { a: res.data.sourceName, b: res.data.targetName, n: res.data.slipCount.toLocaleString(locale) }));
      onMerged(res.data, targetId);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('mergeDlg.failed')));
      setWorking(false);
    }
  };

  const money = (v: number | null | undefined) => (v == null ? '—' : `¥${v.toLocaleString(locale)}`);
  const kg = (v: number | null | undefined) => (v == null ? '—' : `${v.toLocaleString(locale, { maximumFractionDigits: 2 })}kg`);

  return (
    <Modal title={t('mergeDlg.title', { n: source.name })} onClose={() => { if (!working) onClose(); }} maxWidth="max-w-3xl" mobileFull>
      {/* 盤面の ↑↓ はこの窓が帳簿（PRODUCT_MERGE_LAYER）に載っている間は動かない */}
      <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-4 p-4">
        <div className="min-w-0">
          <input ref={searchRef} value={query} onChange={e => setQuery(e.target.value)}
            placeholder={t('mergeDlg.search')} aria-label={t('mergeDlg.search')}
            className="system-field w-full min-h-11 rounded-lg border border-line bg-surface-input px-3 text-content" />
          <ul data-testid="merge-candidates" className="mt-2 h-[min(52vh,420px)] overflow-y-auto rounded-lg border border-line divide-y t-divide">
            {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-content-tertiary">{t('mergeDlg.none')}</li>}
            {shown.map(p => (
              <li key={p.id}>
                <button type="button" aria-pressed={p.id === targetId} onClick={() => setTargetId(p.id)}
                  className={`system-action w-full min-h-11 px-3 py-2 text-left flex items-center justify-between gap-2 ${p.id === targetId ? 'bg-[#0071e3] text-white' : 'text-content hover:bg-surface-hover'}`}>
                  <span className="min-w-0 break-words">{p.name}</span>
                  <span className={`shrink-0 text-xs ${p.id === targetId ? 'text-white/80' : 'text-content-tertiary'}`}>{p.category ?? ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* 右は高さを決めておく（候補を替えても窓が伸び縮みしない・裁定 111） */}
        <div className="min-w-0 flex flex-col md:h-[calc(min(52vh,420px)+52px)]">
          <div data-testid="merge-preview" className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-line p-3 text-sm text-content space-y-2">
            {!target && <p className="text-content-tertiary">{t('mergeDlg.pick')}</p>}
            {target && previewState === 'loading' && <p className="text-content-tertiary">{t('mergeDlg.loading')}</p>}
            {target && previewState === 'failed' && <p data-no-jump="reserved" className="text-[#d70015]">{t('mergeDlg.previewFailed')}</p>}
            {target && preview && (
              <>
                <p className="font-semibold">
                  {preview.sourceName} <span aria-hidden>→</span> {preview.targetName}
                  {preview.targetCategory ? <span className="ml-1 text-xs font-normal text-content-tertiary">（{preview.targetCategory}）</span> : null}
                </p>
                {preview.blockers.map(b => (
                  <p key={b} role="alert" className="rounded-md bg-[#d70015]/10 px-2 py-1.5 text-[#d70015]">{t('mergeDlg.blocked', { r: b })}</p>
                ))}
                <p>{preview.slipCount > 0
                  ? t('mergeDlg.slips', { n: preview.slipCount.toLocaleString(locale), m: preview.itemCount.toLocaleString(locale) })
                  : t('mergeDlg.noSlips')}</p>
                {preview.slips.length > 0 && (
                  <ul className="rounded-md bg-surface-alt px-2 py-1 text-xs tabular-nums text-content-secondary">
                    {preview.slips.slice(0, SLIP_LINES).map(s => (
                      <li key={s.slipId} className="flex gap-3 py-0.5">
                        <span className="w-20 shrink-0">No.{s.slipNo}</span>
                        <span className="w-20 shrink-0">{(s.transactionDate ?? '').slice(0, 10).replace(/-/g, '/')}</span>
                        <span className="flex-1 text-right">{kg(s.netWeight)}</span>
                        <span className="w-16 text-right">{money(s.unitPrice)}</span>
                        <span className="w-24 text-right">{money(s.amount)}</span>
                      </li>
                    ))}
                    {preview.slips.length > SLIP_LINES && (
                      <li className="py-0.5">{t('mergeDlg.more', { n: (preview.slips.length - SLIP_LINES).toLocaleString(locale) })}</li>
                    )}
                  </ul>
                )}
                {preview.inventoryCount > 0 && <p>{t('mergeDlg.inventory', { n: preview.inventoryCount.toLocaleString(locale) })}</p>}
                <ul className="list-disc pl-5 text-content-secondary space-y-0.5">
                  <li>{t('mergeDlg.unchanged')}</li>
                  <li>{t('mergeDlg.paper')}</li>
                  <li>{t('mergeDlg.sourceGone', { n: preview.sourceName })}</li>
                  <li>{t('mergeDlg.undoNote')}</li>
                </ul>
              </>
            )}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={working}
              className="system-action min-h-11 px-4 rounded-lg border border-line text-content-secondary hover:bg-surface-hover">{t('productBoard.cancel')}</button>
            <button type="button" onClick={() => void go()} disabled={!canGo}
              className="system-action min-h-11 px-4 rounded-lg bg-[#0071e3] text-white font-semibold hover:bg-[#0062c4] disabled:bg-surface-alt disabled:text-content-tertiary disabled:cursor-not-allowed">
              {t('mergeDlg.go', { n: target?.name ?? '…' })}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
