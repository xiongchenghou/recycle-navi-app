import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CashLedgerEntry, LedgerProductSummaryRow } from '../../types';
import { type LedgerRange, rollingWindow } from '../../utils/ledgerRange';
import {
  buildLedgerDailySeries,
  buildLedgerDailySeriesFromTotals,
  buildLedgerWeekday,
  buildPaymentMix,
  buildCustomerShare,
  buildCustomerMix,
  buildLedgerTotals,
  buildLedgerTotalsFromDailyTotals,
  buildItemCountsByCount,
  summarizeProductWeightAndPrice,
  parseLedgerStatsPrefs,
  serializeLedgerStatsPrefs,
  LEDGER_STATS_PREFS_KEY,
  LEDGER_STATS_ROLLING_WINDOW_DAYS,
  type LedgerShareRow,
} from '../../utils/cashLedgerStats';
import { buildLedgerDelta, buildTypicalDayDelta } from '../../utils/cashLedgerDelta';
import { toggleLedgerFacet, splitItemSummary, type LedgerFacet } from '../../utils/cashLedgerFacet';
import { selectPendingSlips } from '../../utils/cashLedgerPending';
import { summarizeMisfiled } from '../../utils/cashLedgerMisfiled';
import { summarizeUnconfirmedSalesPartner } from '../../utils/cashLedgerUnconfirmedSalesPartner';
import { buildLedgerStatsCsv, CSV_DELTA_LABELS, ledgerStatsCsvFileName } from '../../utils/cashLedgerStatsCsv';
import { useLedgerStats } from '../../hooks/useLedgerStats';
import { LedgerKpiRow } from './LedgerKpiRow';
import { LedgerDailyChart } from './LedgerDailyChart';
import { LedgerWeekdayChart } from './LedgerWeekdayChart';
import { LedgerShareList } from './LedgerShareList';
import { LedgerPendingList } from './LedgerPendingList';
import { LedgerMisfiledList } from './LedgerMisfiledList';
import { LedgerUnconfirmedSalesPartnerList } from './LedgerUnconfirmedSalesPartnerList';
import { LedgerProductSummaryList } from './LedgerProductSummaryList';
import { LedgerQuantitySummary } from './LedgerQuantitySummary';
import { useI18n } from '../../i18n/useI18n';
import { payLaterApi } from '../../api/payLater';
import { shouldShowPayLaterBanner, type PayLaterSummary } from '../../utils/payLater';
import type { LedgerFormulaChip } from '../../utils/ledgerSummaryStrip';

const fmtYen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;
const fmtSignedYen = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;

/** 顶栏の芯片から開く浮層。1 度に 1 つだけ（開いた物を閉じてから次）。本機に記憶しない — 入口では表を見せる */
export type LedgerBarPop = 'formula' | 'pending' | 'misfiled' | 'unconfirmed' | 'stats';

/**
 * /ledger 改版（裁定 178〔仮番〕）の顶栏へ渡す部品。<b>置き場所は呼び出し側</b>（{@link LedgerBook}）が決め、
 * 中身（件数・式・統計・要確認の一覧）はここが持つ —— 取得と口径を二か所に持たないため。
 */
export interface LedgerBarParts {
  /**
   * 初回の取得（未記入・要確認 2 種・後日払い）が全部返ったか。返るまで顶栏は「確認中…」1 つ
   * （裁定 120 等齐再画：芯片が 1 つずつ生えて横の物を押し動かさない）
   */
  ready: boolean;
  formulaChip: ReactNode;
  pendingChip: ReactNode;
  statsChip: ReactNode;
  /** 件数のあるときだけ出る芯片（後日払い・要確認）。呼び出し側は最後尾に置く（出入りで他を動かさない・裁定 111） */
  alertChips: ReactNode;
  /** 開いている浮層の中身（無ければ null）。呼び出し側が表の上に浮かせる */
  overlay: ReactNode | null;
  pop: LedgerBarPop | null;
  closePop: () => void;
  openPop: (p: LedgerBarPop) => void;
  /** 書き出し ▾ の「統計 CSV」。統計を開く前は灰色＋理由 */
  statsCsv: { onExport: () => void; enabled: boolean };
}

function loadPrefs() {
  try {
    return parseLedgerStatsPrefs(window.localStorage.getItem(LEDGER_STATS_PREFS_KEY));
  } catch {
    return parseLedgerStatsPrefs(null);
  }
}

function savePrefs(cashOpen: boolean, businessOpen: boolean) {
  try {
    window.localStorage.setItem(LEDGER_STATS_PREFS_KEY, serializeLedgerStatsPrefs({ cashOpen, businessOpen }));
  } catch {
    /* プライベートブラウズ等で保存できない環境では、次回また畳んだ状態で開くだけ */
  }
}

/** 折畳みの見出し。開閉状態は呼び出し側が持つ（recharts が display:none 下で幅0のまま固まる罠を避けるため、
 *  畳んでいる間は中身ごと描画しない — <details> は使わない） */
function StatsSection({
  title, peek, open, onToggle, children,
}: {
  title: string;
  peek?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="system-panel rounded-xl border border-line bg-surface-card overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="system-action w-full flex items-center gap-2 px-4 py-3 max-md:min-h-touch text-left hover:bg-surface-hover transition-colors"
      >
        <span className={`inline-block text-content-tertiary transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>
        <span className="text-sm font-semibold text-content">{title}</span>
        {!open && peek && <span className="system-caption text-xs text-content-secondary truncate ml-1">{peek}</span>}
      </button>
      {open && <div className="px-4 pb-4 space-y-4">{children}</div>}
    </div>
  );
}

export interface LedgerStatsPanelProps {
  range: LedgerRange;
  /** 現行期間の出納帳行。表と同じデータをそのまま渡す（二重取得しない） */
  ledger: readonly CashLedgerEntry[];
  facet: LedgerFacet | null;
  onFacetChange: (f: LedgerFacet | null) => void;
  /** 「これは売り」を出すかの判定に使う（訂正は ADMIN 限定）。読むだけなら誰でも見える */
  role?: string | null;
  operatorName?: string;
  /** 要確認の 1 件を片付けたら呼ぶ。呼び出し元が出納帳を取り直す */
  onLedgerChanged?: () => void;
  /**
   * 顶栏モード（/ledger 専用・裁定 178〔仮番〕。前身は 2026-10-09 の 40px 摘要条）。渡すと、後日払い・未記入・
   * 要確認・式・統計をそれぞれ芯片にし、押した物だけを<b>浮層</b>で開く（表を 1px も押し下げない・裁定 111）。
   * 頁の形は `render` が組む。`summaryNode` は式の浮層に出す中身（式の帯 4 枚・締めの状態）— 数字は呼び出し側の口径のまま。
   * 渡さない呼び出し元は従来の縦積みのまま。
   */
  strip?: {
    formula: LedgerFormulaChip | null;
    summaryNode: ReactNode;
    render: (bar: LedgerBarParts) => ReactNode;
  };
}

/**
 * 出納帳の統計区。式の帯の下・表の上に差す（{@link LedgerTab} の `statsSlot`）。
 *
 * <p>口径: 出納帳に記入済み（LEDGER_CONFIRMED）の買い伝票のみを対象とする。
 * 印刷済みだが未記入の伝票（下の「未記入一覧」に出るもの）はここでの
 * 集計に一切含まない — 含めると式の帯の理論残高と数字が食い違う第二の口径になる。</p>
 */
export function LedgerStatsPanel({ range, ledger, facet, onFacetChange, role, operatorName, onLedgerChanged, strip }: LedgerStatsPanelProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [pop, setPop] = useState<LedgerBarPop | null>(null);
  const togglePop = (key: LedgerBarPop) => setPop((cur) => (cur === key ? null : key));
  /* 統計を一度でも開いたか（期間ごと）。開くまで重い集計（重量・補充・環比）を取りに行かない ——
     浮層を閉じても取り直さないよう、開いた事実は期間を替えるまで覚えておく */
  const [statsVisitedFor, setStatsVisitedFor] = useState<string | null>(null);
  const rangeKey = `${range.dateFrom}|${range.dateTo}`;
  if (pop === 'stats' && statsVisitedFor !== rangeKey) setStatsVisitedFor(rangeKey);
  // 後日払い（旧 PayLaterBanner と同じ取得。0 件・取得失敗なら出さない）
  const [payLater, setPayLater] = useState<PayLaterSummary | null>(null);
  const [payLaterSettled, setPayLaterSettled] = useState(false);
  useEffect(() => {
    if (!strip) return;
    let alive = true;
    // 後日払いの返りが遅くても芯片を「確認中…」のまま待たせない（4 秒で先に出し、後から札だけ足す —
    // 札は芯片の最後尾なので足しても左は動かない・裁定 111）
    const cap = window.setTimeout(() => { if (alive) setPayLaterSettled(true); }, 4000);
    payLaterApi.summary()
      .then((res) => { if (alive) setPayLater(res.data); })
      .catch(() => { /* チップは出さない（一覧は別に開ける） */ })
      .finally(() => { if (alive) setPayLaterSettled(true); });
    return () => { alive = false; window.clearTimeout(cap); };
  }, [!!strip]); // eslint-disable-line react-hooks/exhaustive-deps
  const [prefs, setPrefs] = useState(loadPrefs);
  const setCashOpen = (v: boolean) => setPrefs((p) => { const next = { ...p, cashOpen: v }; savePrefs(next.cashOpen, next.businessOpen); return next; });
  const setBusinessOpen = (v: boolean) => setPrefs((p) => { const next = { ...p, businessOpen: v }; savePrefs(next.cashOpen, next.businessOpen); return next; });

  const statsShown = !strip || statsVisitedFor === rangeKey;
  const statsEnabled = statsShown && (prefs.cashOpen || prefs.businessOpen);
  const stats = useLedgerStats(range, statsEnabled, ledger);

  const itemsSummary = useMemo(
    () => (stats.productSummary.data ? summarizeProductWeightAndPrice(stats.productSummary.data) : null),
    [stats.productSummary.data]
  );
  const totals = useMemo(
    () => buildLedgerTotals(ledger, stats.deposits.data ?? [], itemsSummary),
    [ledger, stats.deposits.data, itemsSummary]
  );
  const dailyPoints = useMemo(
    () => buildLedgerDailySeries(ledger, stats.deposits.data ?? [], { dateFrom: range.dateFrom, dateTo: range.dateTo }),
    [ledger, stats.deposits.data, range.dateFrom, range.dateTo]
  );
  const rollingRange = useMemo(() => rollingWindow(range, LEDGER_STATS_ROLLING_WINDOW_DAYS), [range]);
  const rollingPoints = useMemo(
    () => (stats.rolling.data ? buildLedgerDailySeriesFromTotals(stats.rolling.data.dailyTotals, stats.rolling.data.deposits, rollingRange) : []),
    [stats.rolling.data, rollingRange]
  );
  const weekdayBuckets = useMemo(() => buildLedgerWeekday(rollingPoints), [rollingPoints]);
  const paymentMix = useMemo(() => buildPaymentMix(ledger), [ledger]);
  const customerShare = useMemo(() => buildCustomerShare(ledger, 5), [ledger]);
  const customerMix = useMemo(() => buildCustomerMix(ledger), [ledger]);
  const itemCounts = useMemo(() => buildItemCountsByCount(ledger), [ledger]);
  const pendingRows = useMemo(
    () => (stats.pending.data ? selectPendingSlips(stats.pending.data, new Date()) : []),
    [stats.pending.data]
  );
  const misfiledRows = useMemo(() => stats.misfiled.data ?? [], [stats.misfiled.data]);
  const unconfirmedSalesPartnerRows = useMemo(
    () => stats.unconfirmedSalesPartner.data ?? [],
    [stats.unconfirmedSalesPartner.data]
  );
  const unconfirmedSalesPartner = useMemo(
    () => summarizeUnconfirmedSalesPartner(unconfirmedSalesPartnerRows),
    [unconfirmedSalesPartnerRows]
  );
  const misfiled = useMemo(() => summarizeMisfiled(misfiledRows), [misfiledRows]);

  // 画面表示用 — 言語で変わってよい
  const deltaLabel = range.mode === 'day' ? t('ledger.kpi.deltaUsual') : t('ledger.kpi.deltaPrevMonth');
  const deltas = useMemo(() => {
    if (range.mode === 'day') {
      const today = dailyPoints[dailyPoints.length - 1];
      if (!today || !stats.rolling.data) return null;
      return {
        count: buildTypicalDayDelta(today, rollingPoints, 'count'),
        grossOut: buildTypicalDayDelta(today, rollingPoints, 'grossOut'),
      };
    }
    if (!stats.previous.data) return null;
    const prevTotals = buildLedgerTotalsFromDailyTotals(stats.previous.data.dailyTotals, stats.previous.data.deposits);
    return {
      count: buildLedgerDelta(totals.count, prevTotals.count),
      grossOut: buildLedgerDelta(totals.grossOut, prevTotals.grossOut),
    };
  }, [range.mode, dailyPoints, rollingPoints, stats.rolling.data, stats.previous.data, totals]);

  const handleSelectCustomer = (row: LedgerShareRow) => {
    onFacetChange(toggleLedgerFacet(facet, { kind: 'customer', value: row.label }));
  };
  /** productSummary が来ていればこちら — 後端の slipIds を使うので品目名の文字列一致より正確 */
  const handleSelectProductRow = (row: LedgerProductSummaryRow) => {
    // A product can have several legacy unit rows; the product filter includes all of them.
    const slipIds = [...new Set((stats.productSummary.data ?? [row])
      .filter(item => item.productName === row.productName).flatMap(item => item.slipIds))];
    onFacetChange(toggleLedgerFacet(facet, { kind: 'item', value: row.productName, slipIds }));
  };
  /** productSummary 未着の間だけ使うフォールバック（件数のみのチップ表示から発火） */
  const handleSelectItem = (name: string) => {
    const slipIds = ledger.filter((e) => splitItemSummary(e.itemSummary).includes(name)).map((e) => e.slipId);
    onFacetChange(toggleLedgerFacet(facet, { kind: 'item', value: name, slipIds }));
  };

  const cashPeek = t('ledger.stats.peekSpend', { amount: fmtYen(totals.grossOut) }) + (deltas?.grossOut && deltas.grossOut.tone !== 'none' ? `（${deltas.grossOut.text}）` : '');
  // 畳んだときの一行要約。
  //
  // 🔴 <b>「新規」は通算はじめて（firstEverCount）を出す。</b> 以前は firstInRangeCount
  // （この期間内に初めて現れた顧客＝通算では古参かもしれない）を「新規」と名乗らせていた。
  // 月表示ではほぼ全員がその月の中で初出になるので、<b>総数と新規がほぼ同じ数になる</b>
  // （2026-09-06 の実データで「227社・新規227社」と出ていたが、実際は初回49件・リピート280件）。
  // 展開したときの内訳（下の firstEver / firstInRange の 2 枚）は元から正しく、
  // 畳んだ一行だけが別の指標を「新規」と呼んでいた。
  //
  // ⚠️ 単位も揃える: firstEverCount は<b>件数</b>（明細の行を数える）であって社数ではない。
  // 文言側の {fresh} には件の単位を持たせる（49 件を「49社」と書かない）。
  const businessPeek = t('ledger.stats.peekBusiness', {
    total: customerShare.totalCustomers,
    fresh: customerMix.firstEverCount,
  });

  const periodLabel = range.mode === 'day' ? range.dateFrom : `${range.year}年${range.month}月`;

  /**
   * 統計 CSV の出力。**明細 CSV（{@link LedgerTab} の handleExportCsv）とは別のボタン・
   * 別のファイル名** — 大王の要望どおり混ぜない。
   *
   * <p>統計区が畳まれたまま（{@link statsEnabled} が false）だと重量・単価・補充・環比・
   * 曜日別が未取得のまま空欄で出てしまう。それを黙って出すより、ボタン自体を
   * 無効化して理由を言うほうが誠実 — ボタンの disabled/title で表す。</p>
   */
  const handleExportStatsCsv = () => {
    const csv = buildLedgerStatsCsv({
      periodLabel,
      // ⚠️ CSV へは画面の言語ではなく CSV 側が持つ固定文言を渡す（対外の取り決め）
      deltaLabel: CSV_DELTA_LABELS[range.mode],
      totals,
      deltas,
      paymentMix,
      customerShare,
      customerMix,
      weekdayBuckets,
      dailyPoints,
      productSummary: stats.productSummary.data,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = ledgerStatsCsvFileName(range.dateFrom, range.dateTo);
    a.click();
    URL.revokeObjectURL(url);
  };

  const csvButton = (
    <button
      type="button"
      onClick={handleExportStatsCsv}
      disabled={!statsEnabled}
      title={statsEnabled ? t('ledger.stats.csvEnabled') : t('ledger.stats.csvDisabled')}
      className="system-action shrink-0 px-3 max-md:min-h-touch text-sm md:px-2 md:py-1.5 md:text-xs rounded-lg border border-line text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-40 disabled:cursor-not-allowed"
    >
      {t('ledger.stats.csvButton')}
    </button>
  );
  const scopeNote = (
    <p className="system-note text-xs text-content-tertiary">
      {t('ledger.stats.scopeNote')}
    </p>
  );
  const misfiledOnly = (
    <>
      {(misfiled.count > 0 || stats.misfiled.error) && (
        <div className="rounded-xl border accent-red-border accent-red-bg px-4 py-3">
          <div className="text-sm font-semibold accent-red mb-2">
            {t('ledger.stats.misfiledTitle')}
            {misfiled.count > 0 ? ` ${misfiled.count}${t('ledger.kpi.countUnit')} ${fmtYen(misfiled.totalAmount)}` : ''}
          </div>
          <p className="system-note text-xs text-content-secondary mb-2">
            {t('ledger.stats.buyOnlyNote')}
            {misfiled.suspectCount > 0 ? t('ledger.stats.salesPartnerNote') : ''}
          </p>
          <LedgerMisfiledList
            rows={misfiledRows}
            loading={stats.misfiled.loading}
            error={stats.misfiled.error}
            role={role ?? null}
            operatorName={operatorName}
            onRepaired={() => {
              // 出納帳の表（呼び出し元）と要確認の一覧（このフック）は別々に取得している。
              // 片方だけ取り直すと、片付けた行が帯に残って再度押され 409 になる
              stats.refetchMisfiled();
              onLedgerChanged?.();
            }}
          />
        </div>
      )}

    </>
  );
  const unconfirmedOnly = (
    <>
      {(unconfirmedSalesPartner.count > 0 || stats.unconfirmedSalesPartner.error) && (
        <div className="rounded-xl border accent-amber-border accent-amber-bg px-4 py-3">
          <div className="text-sm font-semibold accent-amber mb-2">
            {t('ledger.stats.unconfirmedTitle')}
            {unconfirmedSalesPartner.count > 0
              ? ` ${unconfirmedSalesPartner.count}${t('ledger.kpi.countUnit')} ${fmtYen(unconfirmedSalesPartner.totalAmount)}`
              : ''}
          </div>
          <p className="system-note text-xs text-content-secondary mb-2">
            {t('ledger.stats.unconfirmedWarn')}
          </p>
          <LedgerUnconfirmedSalesPartnerList
            rows={unconfirmedSalesPartnerRows}
            loading={stats.unconfirmedSalesPartner.loading}
            error={stats.unconfirmedSalesPartner.error}
            role={role ?? null}
            operatorName={operatorName}
            onCorrected={() => {
              stats.refetchUnconfirmedSalesPartner();
              // 同じ伝票が「印刷済み・日をまたいで未記入」帯にも居ることがある。
              // pending はマウント時に一度取得したきりなので、こちらも取り直さないと
              // 訂正済みの伝票が古い区分のまま下の帯に残り続ける（Codex 査読 P2）
              stats.refetchPending();
            }}
          />
        </div>
      )}

    </>
  );
  const misfiledBox = (
    <>
      {misfiledOnly}
      {unconfirmedOnly}
    </>
  );
  const pendingBox = (
    <>
      {(stats.pending.loading || pendingRows.length > 0 || stats.pending.error) && (
        <div className="rounded-xl border accent-amber-border accent-amber-bg px-4 py-3">
          <div className="text-sm font-semibold accent-amber mb-2">
            {t('ledger.stats.pendingTitle')} {pendingRows.length > 0 ? `${pendingRows.length}${t('ledger.kpi.countUnit')}` : ''}
          </div>
          <LedgerPendingList
            rows={pendingRows}
            loading={stats.pending.loading}
            error={stats.pending.error}
            onChanged={() => {
              // 未記入の一覧と出納帳の表は別々に取っている。片方だけ取り直すと、記入した行が
              // 一覧に残って再度押され 409 になる／作廃した行が表に残る
              stats.refetchPending();
              onLedgerChanged?.();
            }}
          />
        </div>
      )}

    </>
  );
  const statsSections = (
    <>
      <StatsSection
        title={t('ledger.stats.cashEnough')}
        peek={cashPeek}
        open={prefs.cashOpen}
        onToggle={() => setCashOpen(!prefs.cashOpen)}
      >
        <LedgerKpiRow totals={totals} deltas={deltas ?? undefined} deltaLabel={deltaLabel} />
        {stats.deposits.error && <p className="system-note text-xs text-content-tertiary">{t('ledger.stats.depositLoadFailed')}</p>}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <div className="system-caption text-xs font-semibold text-content-secondary mb-1">{t('ledger.chart.dailyTrend')}</div>
            <LedgerDailyChart points={dailyPoints} />
          </div>
          <div>
            <div className="system-caption text-xs font-semibold text-content-secondary mb-1">
              {t('ledger.stats.weekdayAvgTitle', { days: LEDGER_STATS_ROLLING_WINDOW_DAYS })}
            </div>
            {stats.rolling.error ? (
              <p className="text-sm text-content-tertiary py-8 text-center">{t('ledger.list.loadFailed')}</p>
            ) : (
              <LedgerWeekdayChart buckets={weekdayBuckets} />
            )}
          </div>
        </div>
        <div>
          <div className="system-caption text-xs font-semibold text-content-secondary mb-1">{t('ledger.chart.paymentMix')}</div>
          <LedgerShareList rows={paymentMix} />
        </div>
      </StatsSection>

      <StatsSection
        title={t('ledger.stats.business')}
        peek={businessPeek}
        open={prefs.businessOpen}
        onToggle={() => setBusinessOpen(!prefs.businessOpen)}
      >
        <LedgerQuantitySummary summary={stats.quantitySummary} onRetry={stats.refetchQuantities} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-lg bg-surface-alt border border-line px-3 py-2">
            <div className="system-caption text-[10px] font-medium text-content-tertiary uppercase">{t('ledger.stats.firstEver')}</div>
            <div className="system-number text-sm font-bold text-content tabular-nums">{customerMix.firstEverCount}{t('ledger.kpi.countUnit')}</div>
          </div>
          <div className="rounded-lg bg-surface-alt border border-line px-3 py-2">
            <div className="system-caption text-[10px] font-medium text-content-tertiary uppercase">{t('ledger.stats.firstInRange')}</div>
            <div className="system-number text-sm font-bold text-content tabular-nums">{customerMix.firstInRangeCount}{t('ledger.unit.companies')}</div>
          </div>
          <div className="rounded-lg bg-surface-alt border border-line px-3 py-2">
            <div className="system-caption text-[10px] font-medium text-content-tertiary uppercase">{t('ledger.stats.repeat')}</div>
            <div className="system-number text-sm font-bold text-content tabular-nums">{customerMix.repeatCount}{t('ledger.kpi.countUnit')}</div>
          </div>
          <div className="rounded-lg bg-surface-alt border border-line px-3 py-2">
            <div className="system-caption text-[10px] font-medium text-content-tertiary uppercase">{t('ledger.stats.unknownCustomer')}</div>
            <div className="system-number text-sm font-bold text-content tabular-nums">{customerMix.unknownCount}{t('ledger.kpi.countUnit')}</div>
          </div>
        </div>

        <div>
          <div className="system-caption text-xs font-semibold text-content-secondary mb-1">
            {t('ledger.stats.customerShareTitle', { pct: customerShare.topShare.toFixed(0) })}
          </div>
          <LedgerShareList
            rows={customerShare.rows}
            others={customerShare.others}
            onSelect={handleSelectCustomer}
            selectedKey={facet?.kind === 'customer' ? facet.value : null}
          />
        </div>

        <div>
          <div className="system-caption text-xs font-semibold text-content-secondary mb-1">
            {stats.productSummary.data ? t('ledger.stats.byProductWithWeight') : t('ledger.stats.byProductCountOnly')}
          </div>
          {stats.productSummary.error && (
            <p className="system-note text-xs text-content-tertiary mb-1">{t('ledger.stats.weightLoadFailed')}</p>
          )}
          {stats.productSummary.data ? (
            <LedgerProductSummaryList
              rows={stats.productSummary.data}
              onSelect={handleSelectProductRow}
              selectedKey={facet?.kind === 'item' ? facet.value : null}
            />
          ) : itemCounts.length === 0 ? (
            <div className="text-sm text-content-tertiary py-2">{t('ledger.chart.noData')}</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {itemCounts.slice(0, 16).map((row) => {
                const selected = facet?.kind === 'item' && facet.value === row.label;
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => handleSelectItem(row.label)}
                    className={`system-action px-2.5 py-1 max-md:min-h-touch rounded-full text-xs font-medium border transition-colors ${
                      selected
                        ? 'accent-blue-border accent-blue-bg accent-blue'
                        : 'border-line text-content-secondary hover:border-blue-300 hover:bg-surface-hover'
                    }`}
                  >
                    {row.label}
                    <span className="text-content-tertiary ml-1">{row.count}</span>
                  </button>
                );
              })}
              {itemCounts.length > 16 && (
                <span className="system-caption px-2.5 py-1 text-xs text-content-tertiary">{t('ledger.chart.otherProducts', { count: itemCounts.length - 16 })}</span>
              )}
            </div>
          )}
        </div>
      </StatsSection>
    </>
  );

  if (strip) {
    const chipBase =
      'system-action system-action--inline inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13px] font-semibold transition-colors max-md:min-h-touch';
    const chipNeutral = 'border-line bg-surface-card text-content-secondary hover:bg-surface-hover';
    const openTone = (key: LedgerBarPop) => (pop === key ? 'ring-2 ring-inset ring-blue-500/50' : '');
    const caret = (key: LedgerBarPop) => <span aria-hidden className="text-[10px]">{pop === key ? '▴' : '▾'}</span>;
    const f = strip.formula;
    const formulaLabel = !f ? null : f.kind === 'range' ? t('ledger.book.chip.periodNet') : f.kind === 'tracked' ? t('ledger.book.chip.expected') : t('ledger.book.chip.dayNet');
    const formulaChip = f ? (
      <button
        type="button"
        onClick={() => togglePop('formula')}
        aria-expanded={pop === 'formula'}
        title={t('ledger.book.chip.formulaTitle')}
        data-testid="ledger-strip-formula"
        // 金額の桁で幅が揺れて右隣を動かさないよう、最小幅を持たせる（裁定 111）
        className={`${chipBase} ${chipNeutral} min-w-[11.5rem] justify-between tabular-nums ${openTone('formula')}`}
      >
        <span>{formulaLabel}</span>
        <b className={f.result < 0 ? 'accent-red' : 'text-content'}>{fmtSignedYen(f.result)}</b>
        {caret('formula')}
      </button>
    ) : null;

    const pendingChip = stats.pending.error ? (
      <span data-testid="ledger-strip-pending" className={`${chipBase} min-w-[8.5rem] cursor-default border-line accent-amber`}>
        {t('ledger.strip.pendingError')}
      </span>
    ) : pendingRows.length === 0 ? (
      <span data-testid="ledger-strip-pending" className={`${chipBase} min-w-[8.5rem] cursor-default accent-green-border accent-green-bg accent-green`}>
        {t('ledger.strip.pendingNone')}
      </span>
    ) : (
      <button
        type="button"
        onClick={() => togglePop('pending')}
        aria-expanded={pop === 'pending'}
        title={t('ledger.stats.pendingTitle')}
        data-testid="ledger-strip-pending"
        className={`${chipBase} min-w-[8.5rem] justify-between accent-red-border accent-red-bg accent-red ${openTone('pending')}`}
      >
        {t('ledger.book.chip.pending', { count: pendingRows.length })}
        {caret('pending')}
      </button>
    );

    const statsChip = (
      <button
        type="button"
        onClick={() => togglePop('stats')}
        aria-expanded={pop === 'stats'}
        data-testid="ledger-strip-stats"
        className={`${chipBase} ${chipNeutral} ${openTone('stats')}`}
      >
        {t('ledger.book.chip.stats')}
        {caret('stats')}
      </button>
    );

    const showPayLater = shouldShowPayLaterBanner(payLater);
    const alertChips = (
      <>
        {showPayLater && payLater && (
          <button
            type="button"
            onClick={() => navigate('/pay-later')}
            data-testid="ledger-strip-paylater"
            className={`${chipBase} accent-amber-border accent-amber-bg accent-amber`}
          >
            {t('payLater.banner.label')}
            {payLater.dueToday > 0 && <span className="tabular-nums">{t('payLater.banner.dueToday', { count: payLater.dueToday })}</span>}
            {payLater.overdue > 0 && <span className="tabular-nums accent-red">{t('payLater.banner.overdue', { count: payLater.overdue })}</span>}
            <span aria-hidden>›</span>
          </button>
        )}
        {(misfiled.count > 0 || stats.misfiled.error) && (
          <button
            type="button"
            onClick={() => togglePop('misfiled')}
            aria-expanded={pop === 'misfiled'}
            data-testid="ledger-strip-misfiled"
            className={`${chipBase} accent-red-border accent-red-bg accent-red ${openTone('misfiled')}`}
          >
            {t('ledger.stats.misfiledTitle')}{misfiled.count > 0 ? ` ${misfiled.count}` : ''}
            {caret('misfiled')}
          </button>
        )}
        {(unconfirmedSalesPartner.count > 0 || stats.unconfirmedSalesPartner.error) && (
          <button
            type="button"
            onClick={() => togglePop('unconfirmed')}
            aria-expanded={pop === 'unconfirmed'}
            data-testid="ledger-strip-unconfirmed"
            className={`${chipBase} accent-amber-border accent-amber-bg accent-amber ${openTone('unconfirmed')}`}
          >
            {t('ledger.stats.unconfirmedTitle')}{unconfirmedSalesPartner.count > 0 ? ` ${unconfirmedSalesPartner.count}` : ''}
            {caret('unconfirmed')}
          </button>
        )}
      </>
    );

    let overlay: ReactNode | null = null;
    if (pop === 'formula') {
      overlay = (
        <div data-testid="ledger-strip-formula-panel" className="space-y-2">
          {strip.summaryNode}
          {scopeNote}
        </div>
      );
    } else if (pop === 'pending' && pendingRows.length > 0) {
      overlay = pendingBox;
    } else if (pop === 'misfiled') {
      overlay = misfiledOnly;
    } else if (pop === 'unconfirmed') {
      overlay = unconfirmedOnly;
    } else if (pop === 'stats') {
      overlay = (
        <div data-testid="ledger-strip-stats-panel" className="space-y-3">
          {scopeNote}
          {statsSections}
        </div>
      );
    }

    // 初回の取得が全部返るまで芯片を出さない（data か error のどちらかが来れば「返った」）
    const ready =
      (stats.pending.data !== null || stats.pending.error) &&
      (stats.misfiled.data !== null || stats.misfiled.error) &&
      (stats.unconfirmedSalesPartner.data !== null || stats.unconfirmedSalesPartner.error) &&
      payLaterSettled;

    return (
      <>
        {strip.render({
          ready,
          formulaChip,
          pendingChip,
          statsChip,
          alertChips,
          overlay,
          pop,
          closePop: () => setPop(null),
          openPop: (p) => setPop(p),
          statsCsv: { onExport: handleExportStatsCsv, enabled: statsEnabled },
        })}
      </>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        {scopeNote}
        {csvButton}
      </div>
{misfiledBox}
{pendingBox}
{statsSections}
    </div>
  );
}
