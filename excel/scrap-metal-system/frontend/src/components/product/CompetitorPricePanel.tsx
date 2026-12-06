import { Fragment, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  competitorPriceApi,
  competitorSettingApi,
  type CompetitorPriceDTO,
  type CompetitorSetting,
} from '../../api/competitorPrices';
import { toast } from 'sonner';
import { Badge, Skeleton } from '../ui';
import Switch from '../ui/Switch';
import { freshnessOf, quotesByOurProduct, groupDateLabel } from '../../utils/competitorPrices';
import { buildProductRows, type ProductRow } from '../../utils/competitorZones';
import {
  referenceQuote,
  diffOf,
  matchesFilter,
  groupByCategory,
  BIG_DIFF_PERCENT,
  type CompareFilter,
  type Diff,
  type Reference,
} from '../../utils/competitorCompare';
import { cardCommit } from '../../utils/productBoardCard';
import { productApi } from '../../api/products';
import { useAuthStore } from '../../stores/useAuthStore';
import { useProductStore } from '../../stores/useProductStore';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { getApiErrorMessage, isQuietReadFailure } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import LoadFailedPanel from '../ui/LoadFailedPanel';
import StaleNotice from '../ui/StaleNotice';

/**
 * 相場比較（大王 2026-12-03 草稿 v1「照草稿做」）。
 *
 * <ul>
 *   <li>上：競合ごとの「比較する／しない」（切替は ADMIN だけ・後端でも 403）。オフの社は取得も表示も日報もしない</li>
 *   <li>中：一品目一行の表「品目｜自社（その場で改価）｜競合｜差｜合わせる」。分類ごと・差の大きい順にも並ぶ</li>
 *   <li>改価は商品管理と同じ規矩（裁定 114/126）：Enter で保存・8 秒の元に戻す・±30%／桁違いは黄色で確かめる</li>
 *   <li>下：対応する自社品目が無い競合品目（既定は畳む）</li>
 * </ul>
 * 新栄通商は全品「下限」表示なので、下限の値で差を出し「下限」札を付ける（日報の ±8% には入らない）。
 */

/** 競合の色（見出しの点）。並びは後端の sort_order */
const COMPETITOR_COLOR: Record<string, string> = { SHINEI: '#dc2626', OHATA: '#2563eb', SUNBEAM: '#16a34a' };
const COMPETITOR_URL: Record<string, string> = {
  SHINEI: 'https://shineitsusho.co.jp/products/',
  OHATA: 'https://www.ohata.org/',
  SUNBEAM: 'https://ironscrap-kaitori.com/kakaku/',
};
const UNDO_MS = 8000;

/**
 * 相手が自称する更新日からの経過日数。こちらの取得日（freshnessOf）とは別の物差しなので合成しない。
 */
function sourceAgeDays(sourceUpdatedAt: string | null, today: Date): number | null {
  if (!sourceUpdatedAt) return null;
  const [y, m, d] = sourceUpdatedAt.split('-').map(Number);
  if (!y || !m || !d) return null;
  const then = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.floor((now - then) / 86_400_000);
}

interface CompareRow {
  row: ProductRow;
  ref: Reference | null;
  diff: Diff | null;
}

const TONE_TEXT: Record<Diff['tone'], string> = {
  competitor_higher: 'text-[#d70015]',
  we_higher: 'text-[#c25e00]',
  even: 'text-content-secondary',
};
const TONE_BAR: Record<Diff['tone'], string> = {
  competitor_higher: 'bg-[#d70015]',
  we_higher: 'bg-[#c25e00]',
  even: 'bg-line-strong',
};

export default function CompetitorPricePanel() {
  const { t, locale } = useI18n();
  const [prices, setPrices] = useState<CompetitorPriceDTO[]>([]);
  const [settings, setSettings] = useState<CompetitorSetting[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [lastOk, setLastOk] = useState<Date | null>(null);
  const [fetching, setFetching] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const [filter, setFilter] = useState<CompareFilter>('all');
  const [sortByDiff, setSortByDiff] = useState(false);
  const [showUnmatched, setShowUnmatched] = useState(false);
  /** 陳腐度の基準日。描画ごとに new Date() しない（日を跨いだ瞬間に表の中で境界がずれる） */
  const [today, setToday] = useState(() => new Date());

  // --- 自社単価の入力（打ちかけは青枠で残す） ---
  const [drafts, setDrafts] = useState<Map<number, string>>(() => new Map());
  const [savingId, setSavingId] = useState<number | null>(null);
  /** ±30%／桁違いで止めた欄（黄色の浮き層） */
  const [typo, setTypo] = useState<{ id: number; value: number } | null>(null);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());

  const operatorName = useAuthStore((s) => s.operatorName) ?? '';
  const isAdmin = useAuthStore((s) => s.role) === 'ADMIN';
  const products = useProductStore((s) => s.products);
  const categories = useProductStore((s) => s.categories);
  const fetchProducts = useProductStore((s) => s.fetchProducts);
  const fetchCategories = useProductStore((s) => s.fetchCategories);

  const loadPrices = useCallback(async () => {
    setLoading(true);
    try {
      const [res, set] = await Promise.all([
        competitorPriceApi.getLatestAll(),
        // 設定が読めなくても表は出す（後端は既にオフの社を外して返す）
        competitorSettingApi.list().then((r) => r.data, () => null),
      ]);
      setPrices(res.data);
      if (set) setSettings(set);
      setToday(new Date());
      setLoadFailed(false);
      setLastOk(new Date());
    } catch (err) {
      // 読めないのを「まだ取得していない」と見せない。無い機能（404）だけ黙る
      setLoadFailed(!isQuietReadFailure(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPrices();
    // 分類の並び・品目の並びは商品管理の主档から（まだ読まれていなければ読む）
    if (useProductStore.getState().products.length === 0) void fetchProducts();
    if (useProductStore.getState().categories.length === 0) void fetchCategories();
  }, [loadPrices, fetchProducts, fetchCategories]);

  const handleFetchAll = async () => {
    setFetching(true);
    try {
      await competitorPriceApi.fetchAll();
      toast.success(t('competitorPrice.fetchSuccess'));
      await loadPrices();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('competitorPrice.fetchFailed')));
    } finally {
      setFetching(false);
    }
  };

  const toggleCompetitor = async (s: CompetitorSetting, enabled: boolean) => {
    if (!isAdmin || toggling) return;
    setToggling(s.code);
    try {
      const res = await competitorSettingApi.setEnabled(s.code, enabled);
      setSettings((list) => list?.map((x) => (x.code === s.code ? res.data : x)) ?? list);
      toast.success(t(enabled ? 'competitorPrice.cmp.changedOn' : 'competitorPrice.cmp.changedOff', { name: s.name }));
      await loadPrices();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('competitorPrice.cmp.changeFailed')));
    } finally {
      setToggling(null);
    }
  };

  const gateText = (gate: string): string => {
    const keys = {
      REGION: 'competitorPrice.gate.region',
      MAPPING: 'competitorPrice.gate.mapping',
      FRESHNESS: 'competitorPrice.gate.freshness',
      PRICE_FORM: 'competitorPrice.gate.priceForm',
      TAX_BASIS: 'competitorPrice.gate.taxBasis',
      UNIT: 'competitorPrice.gate.unit',
    } as const;
    return gate in keys ? t(keys[gate as keyof typeof keys]) : gate;
  };

  const yen = useCallback((n: number) => `¥${Math.round(n).toLocaleString(locale)}`, [locale]);

  // --- 列に並べる競合：設定のオンの社（設定が読めなければ価格に出てきた社） ---
  const competitors = useMemo(() => {
    if (settings) {
      return [...settings].filter((s) => s.enabled).sort((a, b) => a.sortOrder - b.sortOrder)
        .map((s) => ({ code: s.code, name: s.name }));
    }
    const seen = new Map<string, string>();
    for (const p of prices) if (!seen.has(p.competitorCode)) seen.set(p.competitorCode, p.competitorName);
    return [...seen].map(([code, name]) => ({ code, name }));
  }, [settings, prices]);
  const competitorCodes = useMemo(() => competitors.map((c) => c.code), [competitors]);
  /** 札・凡例の「○○が高い」。1 社だけならその名前、複数なら「競合」 */
  const rivalName = competitors.length === 1 ? competitors[0].name : t('competitorPrice.cmp.competitors');

  const lastFetchOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of prices) {
      const cur = m.get(p.competitorCode);
      if (p.priceDate && (!cur || p.priceDate > cur)) m.set(p.competitorCode, p.priceDate);
    }
    return m;
  }, [prices]);

  // --- 品目単位の行 ---
  const visiblePrices = useMemo(
    () => prices.filter((p) => competitorCodes.includes(p.competitorCode)),
    [prices, competitorCodes],
  );
  const compareRows: CompareRow[] = useMemo(() => {
    const rows = buildProductRows(quotesByOurProduct(visiblePrices), competitorCodes);
    return rows.map((row) => {
      const ref = referenceQuote(row);
      return { row, ref, diff: diffOf(row.ourPrice, ref?.quote.normalizedPrice ?? null) };
    });
  }, [visiblePrices, competitorCodes]);
  const unmatchedQuotes = useMemo(() => visiblePrices.filter((p) => !p.mappedProductName), [visiblePrices]);
  const anyLowerBound = compareRows.some((r) => r.ref?.lowerBound);

  const counts = useMemo(() => {
    const c: Record<CompareFilter, number> = { all: 0, competitor_higher: 0, we_higher: 0, big: 0 };
    for (const r of compareRows) for (const k of Object.keys(c) as CompareFilter[]) if (matchesFilter(r.diff, k)) c[k]++;
    return c;
  }, [compareRows]);

  const productIndex = useMemo(() => {
    const m = new Map<number, { category: string | null; order: number }>();
    products.forEach((p, i) => m.set(p.id, { category: p.category ?? null, order: i }));
    return m;
  }, [products]);
  const categoryOrder = useMemo(
    () => [...categories].sort((a, b) => a.displayOrder - b.displayOrder).map((c) => c.name),
    [categories],
  );

  const filtered = useMemo(() => compareRows.filter((r) => matchesFilter(r.diff, filter)), [compareRows, filter]);
  const groups = useMemo(() => {
    if (sortByDiff) {
      const sorted = [...filtered].sort((a, b) => Math.abs(b.diff?.percent ?? -1) - Math.abs(a.diff?.percent ?? -1));
      return [{ category: null as string | null, rows: sorted }];
    }
    return groupByCategory(
      filtered.map((r) => ({ ...r, productName: r.row.productName, ourProductId: r.row.ourProductId })),
      (id) => (id == null ? null : productIndex.get(id)?.category ?? null),
      categoryOrder,
      (id) => (id == null ? Number.MAX_SAFE_INTEGER : productIndex.get(id)?.order ?? Number.MAX_SAFE_INTEGER),
      t('competitorPrice.cmp.otherCategory'),
    );
  }, [filtered, sortByDiff, productIndex, categoryOrder, t]);

  // --- 改価 ---
  const setDraft = (id: number, raw: string | null) =>
    setDrafts((m) => {
      const n = new Map(m);
      if (raw == null) n.delete(id);
      else n.set(id, raw);
      return n;
    });

  /** 合わせる先＝差と同じ税込に直した値（税抜で出す社の生の値に合わせると 1 割安くなる） */
  const refTarget = (q: CompetitorPriceDTO): number => Math.round(q.normalizedPrice ?? q.price);

  const reasonFor = (r: CompareRow, value: number): string | undefined => {
    const q = r.ref?.quote;
    if (!q) return undefined;
    const target = refTarget(q);
    // 改価履歴に「どこを見て決めたか」を残す（この表には理由の欄が無い）。
    // 相手の値そのものにしたときだけ「追随」—— 自分で打った値を追随と書くと履歴が嘘になる
    const head = `${q.competitorName} ${q.productName} ¥${target.toLocaleString('ja-JP')}`;
    return value === target ? `${head} 追随` : `${head} を見て改価`;
  };

  const commitPrice = async (r: CompareRow, confirmed: boolean) => {
    const id = r.row.ourProductId;
    const current = r.row.ourPrice;
    if (id == null || current == null || savingId != null) return;
    const raw = drafts.get(id);
    if (raw === undefined) return;
    const c = cardCommit(current, raw);
    // 黄色で確かめたのは浮き層に出した値だけ。打ち直していれば（onChange で typo を消す）確認は無効
    if (confirmed && (typo?.id !== id || c.kind !== 'confirm' || c.value !== typo.value)) return;
    if (c.kind === 'invalid') { toast.error(t('competitorPrice.priceInvalid')); return; }
    if (c.kind === 'same') { setDraft(id, null); return; }
    if (c.kind === 'confirm' && !confirmed) { setTypo({ id, value: c.value }); return; }
    setTypo(null);
    setSavingId(id);
    try {
      await productApi.update(id,
        { unitPrice: c.value, changeReason: reasonFor(r, c.value), changeSource: 'COMPETITOR' },
        operatorName || undefined);
      setDraft(id, null);
      toast(t('competitorPrice.cmp.saved', { name: r.row.productName, a: current.toLocaleString(locale), b: c.value.toLocaleString(locale) }), {
        duration: UNDO_MS,
        action: {
          label: t('competitorPrice.cmp.undo'),
          onClick: () => {
            productApi.update(id, { unitPrice: current, changeReason: t('productBoard.undoReason'), changeSource: 'UNDO' }, operatorName || undefined)
              .then(() => { toast.success(t('competitorPrice.cmp.undone')); fetchProducts(); return loadPrices(); })
              .catch((err) => toast.error(getApiErrorMessage(err, t('competitorPrice.priceChangeFailed'))));
          },
        },
      });
      // 同じ自社品目を指す他の行・商品管理タブも同じ主档を見ているので取り直す
      await loadPrices();
      fetchProducts();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('competitorPrice.priceChangeFailed')));
    } finally {
      setSavingId(null);
    }
  };

  const matchTo = (r: CompareRow, where: 'pc' | 'sp') => {
    const id = r.row.ourProductId;
    if (id == null || !r.ref) return;
    setDraft(id, String(refTarget(r.ref.quote)));
    inputRefs.current.get(`${where}-${id}`)?.focus();
  };

  // --- 部品 ---
  const renderPriceInput = (r: CompareRow, where: 'pc' | 'sp') => {
    const id = r.row.ourProductId;
    if (id == null || r.row.ourPrice == null) {
      return <span className="font-mono text-content-tertiary">{r.row.ourPrice != null ? yen(r.row.ourPrice) : '—'}</span>;
    }
    const raw = drafts.get(id);
    const dirty = raw !== undefined && raw !== String(r.row.ourPrice);
    return (
      <div className="relative inline-block">
        <input
          ref={(el) => { if (el) inputRefs.current.set(`${where}-${id}`, el); else inputRefs.current.delete(`${where}-${id}`); }}
          value={raw ?? String(r.row.ourPrice)}
          inputMode="decimal"
          aria-label={t('competitorPrice.cmp.editAria', { name: r.row.productName })}
          title={t('competitorPrice.editPriceHint')}
          disabled={savingId === id}
          onChange={(e) => {
            setDraft(id, toHalfWidthNum(e.target.value).replace(/[^0-9.,]/g, ''));
            // 確かめた後に打ち直したら、その確認は捨てる（未確認の値を「この値で保存」させない）
            if (typo?.id === id) setTypo(null);
          }}
          onKeyDown={(e) => {
            // IME 変換確定の Enter を保存にしない
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void commitPrice(r, false); }
            if (e.key === 'Escape') { setDraft(id, null); setTypo(null); }
          }}
          onBlur={() => { if (!dirty) setDraft(id, null); }}
          className={`system-field font-mono font-bold text-right rounded-md border bg-surface-input text-content tabular-nums
            ${where === 'pc' ? 'w-28 h-10 px-2 text-base' : 'w-full h-12 px-3 text-xl'}
            ${dirty ? 'border-[#0071e3] ring-2 ring-[#0071e3]/25' : 'border-line-strong'}
            focus:outline-none focus:border-[#0071e3] focus:ring-2 focus:ring-[#0071e3]/25 disabled:opacity-50`}
        />
        {typo?.id === id && (
          // 浮き層（流れの外）。押し下げない（裁定 111）
          <div role="alertdialog" data-no-jump="float"
            className="absolute right-0 top-full z-30 mt-1 w-[280px] max-w-[80vw] rounded-lg border-2 border-amber-400 bg-amber-50 dark:bg-amber-950 p-3 text-left text-sm text-content shadow-lg space-y-2 whitespace-normal">
            <p>{t('competitorPrice.cmp.bigConfirm', {
              a: r.row.ourPrice.toLocaleString(locale), b: typo.value.toLocaleString(locale),
              pct: `${typo.value >= r.row.ourPrice ? '+' : ''}${(((typo.value - r.row.ourPrice) / r.row.ourPrice) * 100).toFixed(0)}`,
            })}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => void commitPrice(r, true)}
                className="system-action min-h-[40px] rounded-md bg-[#0071e3] px-3 text-white font-medium">
                {t('competitorPrice.cmp.bigConfirmSave')}
              </button>
              <button type="button" onClick={() => { setTypo(null); inputRefs.current.get(`${where}-${id}`)?.focus(); }}
                className="system-action min-h-[40px] rounded-md border border-line px-3 text-content">
                {t('competitorPrice.cmp.bigConfirmBack')}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderQuote = (q: CompetitorPriceDTO, size: 'pc' | 'sp') => {
    const fresh = freshnessOf(q.priceDate, today);
    const srcDays = sourceAgeDays(q.sourceUpdatedAt, today);
    return (
      <span className="inline-flex items-center gap-1.5 justify-end whitespace-nowrap"
        title={[
          q.productName,
          q.sourceUpdatedAt ? t('competitorPrice.sourceUpdatedTitle', { date: q.sourceUpdatedAt }) : t('competitorPrice.noSourceDate'),
          t('competitorPrice.acquiredTitle', { date: q.priceDate }),
        ].join('\n')}>
        <span className={`font-mono tabular-nums text-content ${size === 'sp' ? 'text-xl font-bold' : 'text-base'}`}>{yen(q.price)}</span>
        {q.priceForm === 'LOWER_BOUND' && (
          <Badge variant="amber" size="sm" title={t('competitorPrice.lowerBoundHint')}>{t('competitorPrice.lowerBound')}</Badge>
        )}
        {fresh.level === 'stale' ? (
          <Badge variant="amber" size="sm">{t('competitorPrice.acquiredAge', { age: t('competitorPrice.daysAgo', { days: fresh.days }) })}</Badge>
        ) : srcDays != null && srcDays >= 2 ? (
          <span className="system-caption text-2xs text-content-tertiary">{t('competitorPrice.daysAgo', { days: srcDays })}</span>
        ) : null}
      </span>
    );
  };

  const renderDiff = (d: Diff | null, size: 'pc' | 'sp') => {
    if (!d) return <span className="system-caption text-xs text-content-tertiary">{t('competitorPrice.cmp.noCompare')}</span>;
    const sign = d.yen > 0 ? '+' : d.yen < 0 ? '−' : '±';
    const width = Math.min(56, Math.abs(d.percent) * 5);
    return (
      <span className="inline-flex items-center gap-2 justify-end whitespace-nowrap">
        {size === 'pc' && (
          <span className="inline-flex w-14 justify-end" aria-hidden="true">
            <span className={`rounded-sm ${TONE_BAR[d.tone]} ${d.big ? 'h-2.5' : 'h-1.5'}`} style={{ width: `${Math.max(2, width)}px` }} />
          </span>
        )}
        <span className={`font-mono tabular-nums font-semibold ${TONE_TEXT[d.tone]} ${size === 'sp' ? 'text-sm' : ''}`}>
          {sign}{yen(Math.abs(d.yen))}
          <span className="ml-1.5 text-xs">{sign}{Math.abs(d.percent).toFixed(1)}%</span>
        </span>
      </span>
    );
  };

  const renderMatchButton = (r: CompareRow, where: 'pc' | 'sp') => {
    const can = r.ref != null && r.row.ourProductId != null && r.row.ourPrice != null
      && refTarget(r.ref.quote) !== r.row.ourPrice;
    // 押せないときも同じ大きさで置いておく（行ごとに幅が変わらない）
    return (
      <button type="button" disabled={!can} onClick={() => matchTo(r, where)} title={t('competitorPrice.cmp.matchHint')}
        className={`system-action whitespace-nowrap rounded-md border px-3 text-sm font-medium min-h-[40px] max-md:min-h-[44px]
          ${can ? 'border-[#0071e3]/40 text-[#0071e3] hover:bg-[#0071e3]/10' : 'border-transparent text-transparent pointer-events-none'}`}>
        {t('competitorPrice.cmp.match', { name: r.ref?.quote.competitorName ?? rivalName })}
      </button>
    );
  };

  const renderSettings = () => {
    const list = settings ?? [];
    if (list.length === 0) return null;
    return (
      <section className="rounded-xl border border-line bg-surface-card" aria-labelledby="cmp-settings-title">
        <div className="flex items-center justify-between gap-3 flex-wrap px-4 py-2.5 border-b border-line">
          <h4 id="cmp-settings-title" className="text-sm font-bold text-content">{t('competitorPrice.cmp.settingsTitle')}</h4>
          <span className="system-caption text-xs text-content-tertiary">
            {isAdmin ? t('competitorPrice.cmp.offHint') : t('competitorPrice.cmp.adminOnly')}
          </span>
        </div>
        <ul className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x t-divide">
          {[...list].sort((a, b) => a.sortOrder - b.sortOrder).map((s) => {
            const last = lastFetchOf.get(s.code);
            return (
              <li key={s.code} className={`flex items-center gap-3 px-4 py-3 ${s.enabled ? '' : 'opacity-60'}`}>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COMPETITOR_COLOR[s.code] ?? '#888' }} />
                <div className="min-w-0 flex-1">
                  <a href={COMPETITOR_URL[s.code]} target="_blank" rel="noopener noreferrer"
                    className="font-semibold text-content hover:underline" aria-label={t('competitorPrice.openSite', { name: s.name })}>
                    {s.name} <span className="text-content-tertiary">↗</span>
                  </a>
                  <div className="system-caption text-xs text-content-tertiary truncate">
                    {s.enabled
                      ? (last ? t('competitorPrice.cmp.lastFetch', { date: last }) : t('competitorPrice.cmp.neverFetched'))
                      : t('competitorPrice.cmp.off')}
                  </div>
                </div>
                <span className={`system-caption text-xs w-[6.5em] shrink-0 whitespace-nowrap text-right ${s.enabled ? 'text-content' : 'text-content-tertiary'}`}>
                  {s.enabled ? t('competitorPrice.cmp.on') : t('competitorPrice.cmp.off')}
                </span>
                <Switch
                  checked={s.enabled}
                  disabled={!isAdmin || toggling != null}
                  onChange={(v) => void toggleCompetitor(s, v)}
                  ariaLabel={`${s.name} ${t('competitorPrice.cmp.on')}`}
                  testId={`competitor-toggle-${s.code}`}
                />
              </li>
            );
          })}
        </ul>
      </section>
    );
  };

  const chips: [CompareFilter, string][] = [
    ['all', t('competitorPrice.cmp.chipAll')],
    ['competitor_higher', t('competitorPrice.cmp.chipCompHigher', { name: rivalName })],
    ['we_higher', t('competitorPrice.cmp.chipWeHigher')],
    ['big', t('competitorPrice.cmp.chipBig', { pct: BIG_DIFF_PERCENT })],
  ];

  const colCount = 4 + competitors.length;

  return (
    <div className="space-y-4">
      {/* ヘッダー */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-base font-bold text-content">{t('competitorPrice.title')}</h3>
          <p className="system-note text-xs text-content-secondary mt-0.5">{t('competitorPrice.description')}</p>
        </div>
        <button
          onClick={handleFetchAll}
          disabled={fetching || competitors.length === 0}
          className="system-action px-4 py-2 bg-[#0071e3] text-white rounded-lg text-sm font-medium hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-2 min-h-[44px] max-sm:w-full"
        >
          {fetching ? (
            <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          ) : (
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          )}
          {t('competitorPrice.fetchNow')}
        </button>
      </div>

      {renderSettings()}

      <StaleNotice show={loadFailed && prices.length > 0} at={lastOk} onRetry={() => { void loadPrices(); }} testId="competitor-stale" />
      {loading && prices.length === 0 ? (
        <div className="space-y-3 py-4">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
      ) : prices.length === 0 && loadFailed ? (
        <LoadFailedPanel testId="competitor-load-failed" onRetry={() => { void loadPrices(); }} />
      ) : competitors.length === 0 ? (
        <div className="py-12 text-center text-content-secondary">{t('competitorPrice.cmp.noneEnabled')}</div>
      ) : visiblePrices.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-content-secondary mb-3">{t('competitorPrice.empty')}</p>
          <button onClick={handleFetchAll} disabled={fetching}
            className="system-action px-4 py-2 bg-[#0071e3] text-white rounded-lg text-sm min-h-[44px]">
            {t('competitorPrice.firstFetch')}
          </button>
        </div>
      ) : (
        <>
          {/* 札（件数つき）と凡例。札は押すと絞り込む */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap" role="group">
              {chips.map(([key, label]) => (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
                  className={`system-action rounded-full border px-3.5 text-sm font-medium min-h-[40px] max-md:min-h-[44px] transition-colors
                    ${filter === key ? 'bg-[#0071e3] border-[#0071e3] text-white' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`}>
                  {label}<span className="ml-1.5 font-bold tabular-nums">{counts[key]}</span>
                </button>
              ))}
            </div>
            {groupDateLabel(visiblePrices) && (
              <span className="system-note text-xs text-content-tertiary">{t('competitorPrice.acquiredDate', { date: groupDateLabel(visiblePrices) ?? '' })}</span>
            )}
          </div>

          <div className="system-caption flex items-center gap-x-4 gap-y-1 flex-wrap text-xs text-content-secondary">
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-1.5 rounded-sm bg-[#d70015]" />{t('competitorPrice.cmp.legendHigher', { name: rivalName })}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-1.5 rounded-sm bg-[#c25e00]" />{t('competitorPrice.cmp.legendWeHigher')}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-1.5 rounded-sm bg-line-strong" />{t('competitorPrice.cmp.legendEven')}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm bg-content-tertiary" />{t('competitorPrice.cmp.legendBig', { pct: BIG_DIFF_PERCENT })}</span>
          </div>
          {anyLowerBound && (
            <p className="system-note text-xs text-content-tertiary">{t('competitorPrice.cmp.lowerBoundCompared', { name: rivalName })}</p>
          )}

          {/* 電脳：一張表 */}
          <div className="system-data-region hidden md:block rounded-xl border border-line overflow-x-auto bg-surface-card">
            <table className="system-table w-full text-sm min-w-[720px]">
              <thead>
                <tr className="text-xs text-content-secondary border-b border-line">
                  <th className="px-4 py-2 text-left">{t('competitorPrice.item')}</th>
                  <th className="px-4 py-2 text-right">{t('competitorPrice.ours')}</th>
                  {competitors.map((c) => (
                    <th key={c.code} className="px-4 py-2 text-right whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 justify-end">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COMPETITOR_COLOR[c.code] ?? '#888' }} />
                        {c.name}
                      </span>
                    </th>
                  ))}
                  <th className="px-4 py-2 text-right">
                    <button type="button" onClick={() => setSortByDiff((v) => !v)} aria-pressed={sortByDiff}
                      title={t('competitorPrice.cmp.sortByDiff')}
                      className="system-action inline-flex items-center gap-1 font-semibold hover:text-content min-h-[32px]">
                      {t('competitorPrice.cmp.diff')}<span aria-hidden="true" className="w-3 text-center">{sortByDiff ? '▼' : '↕'}</span>
                    </button>
                  </th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr><td colSpan={colCount} className="px-4 py-8 text-center text-content-tertiary">{t('competitorPrice.cmp.emptyFiltered')}</td></tr>
                )}
                {groups.map((g) => (
                  <Fragment key={g.category ?? '_'}>
                    {g.category != null && (
                      <tr className="bg-surface-alt">
                        <td colSpan={colCount} className="px-4 py-1.5 text-xs font-bold text-content-secondary">{g.category}</td>
                      </tr>
                    )}
                    {g.rows.map((r) => (
                      <tr key={r.row.productName} className="border-b border-line last:border-b-0 hover:bg-surface-hover/50 align-middle">
                        <td className="px-4 py-2 font-semibold text-content whitespace-nowrap">{r.row.productName}</td>
                        <td className="px-4 py-2 text-right">{renderPriceInput(r, 'pc')}</td>
                        {competitors.map((c) => {
                          const cell = r.row.cells[c.code];
                          return (
                            <td key={c.code} className="px-4 py-2 text-right">
                              {cell ? renderQuote(cell.quote, 'pc') : <span className="text-content-tertiary">—</span>}
                            </td>
                          );
                        })}
                        <td className="px-4 py-2 text-right">{renderDiff(r.diff, 'pc')}</td>
                        <td className="px-4 py-2 text-right">{renderMatchButton(r, 'pc')}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手机：一品目一張 */}
          <div className="md:hidden space-y-2">
            {filtered.length === 0 && (
              <div className="py-8 text-center text-content-tertiary">{t('competitorPrice.cmp.emptyFiltered')}</div>
            )}
            {groups.map((g) => (
              <Fragment key={g.category ?? '_'}>
                {g.category != null && <div className="px-1 pt-2 text-xs font-bold text-content-secondary">{g.category}</div>}
                {g.rows.map((r) => (
                  <article key={r.row.productName} className="rounded-xl border border-line bg-surface-card p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h5 className="font-bold text-content leading-snug break-words min-w-0">{r.row.productName}</h5>
                      <span className="shrink-0">{renderDiff(r.diff, 'sp')}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 items-end">
                      <div>
                        <div className="system-caption text-xs text-content-secondary mb-1">{t('competitorPrice.ours')}</div>
                        {renderPriceInput(r, 'sp')}
                      </div>
                      <div className="text-right space-y-1">
                        {competitors.map((c) => {
                          const cell = r.row.cells[c.code];
                          if (!cell) return null;
                          return (
                            <div key={c.code}>
                              <div className="system-caption text-xs text-content-secondary">{c.name}</div>
                              {renderQuote(cell.quote, 'sp')}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex justify-end">{renderMatchButton(r, 'sp')}</div>
                  </article>
                ))}
              </Fragment>
            ))}
          </div>

          {/* 対応する自社品目が無い競合品目（既定は畳む・利用者が開く） */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button type="button" onClick={() => setShowUnmatched((v) => !v)} aria-expanded={showUnmatched}
              className="system-action w-full flex items-center justify-between px-4 py-3 bg-surface-alt hover:bg-surface-hover transition-colors text-left max-md:min-h-touch">
              <span className="flex items-center gap-2">
                <span className={`inline-block text-content-tertiary transition-transform ${showUnmatched ? 'rotate-90' : ''}`}>▸</span>
                <span className="font-bold text-content text-sm">{t('competitorPrice.cmp.unmatchedTitle')}</span>
                <span className="system-caption text-xs text-content-secondary">{t('competitorPrice.count', { count: unmatchedQuotes.length })}</span>
              </span>
              <span className="system-caption text-xs text-content-tertiary hidden sm:inline">{t('competitorPrice.unmatchedHint')}</span>
            </button>
            {showUnmatched && (
              <ul className="divide-y t-divide border-t border-line" data-no-jump="toggle">
                {unmatchedQuotes.length === 0 ? (
                  <li className="system-caption px-4 py-6 text-center text-xs text-content-tertiary">{t('competitorPrice.unmatchedEmpty')}</li>
                ) : unmatchedQuotes.map((item) => (
                  // key は id。品名は正規化で同名が出ると静かに行が消える
                  <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <span className="min-w-0">
                      <span className="system-caption block text-xs text-content-tertiary">{item.competitorName}</span>
                      <span className="font-medium text-content break-words">{item.productName}</span>
                      {/* なぜ比べられないか（取得時に決まる・後から出入りしない） */}
                      {(item.failedGates ?? []).map((g) => (
                        <span key={g} className="system-caption block text-2xs text-content-tertiary" data-no-jump="initial">{gateText(g)}</span>
                      ))}
                    </span>
                    {renderQuote(item, 'pc')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
