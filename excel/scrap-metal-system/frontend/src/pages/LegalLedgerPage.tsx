import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Link, useSearchParams } from 'react-router-dom';
import PageHeader from '../components/PageHeader';
import { legalLedgerApi, type ComplianceGap, type LedgerArchive, type LedgerNeedsCompletionRow } from '../api/legalLedger';
import { LedgerNeedsCompletionFailed, LedgerNeedsCompletionList } from '../components/legalLedger/LedgerNeedsCompletionList';
import HonninSection from '../components/legalLedger/HonninSection';
import { entryFromParams } from '../utils/honninSearch';
import { getApiErrorMessage, isEndpointUnavailable } from '../api/client';
import { ledgerNeedsConfirm } from '../utils/legalLedgerConfirm';
import { useConfirm } from '../hooks/useConfirm';
import { useI18n } from '../i18n/useI18n';
import { openArchivedLegalLedger, printLegalLedger } from '../utils/printPdf';
import { downloadBlob } from '../utils/downloadBlob';
import {
  defaultCriteria, gapBreakdownParts, quickRange, toQueryParams,
  type LedgerCriteria, type QuickRangeKind,
} from '../utils/legalLedgerCriteria';
import { DateField } from '../components/ui';
import '../styles/honnin-search.css';

/** 頁の 3 つの札。開いたら必ず「本人確認書を探す」（大王 2026-12-17 問答卡） */
type LedgerTab = 'search' | 'period' | 'ledger';
const LEDGER_TABS: readonly LedgerTab[] = ['search', 'period', 'ledger'];

/**
 * 法定台帳（便4）。<b>ADMIN のみ</b>。
 *
 * <h2>この画面が答える 1 つの問い</h2>
 * 「法が記録を要求している取引のうち、記録が無いものが何件か」。
 *
 * <p>🔴 これは違反の数え上げではなく<b>物差し</b>。数字が大きいのは採る仕組みが
 * まだ動いていないから（カウンターは休眠・スキャンは便6 まで空）。
 * 便6 が動き始めると自然に下がる —— だから画面でも「違反」とは書かず、
 * <b>残っている件数</b>として出す。</p>
 *
 * <p>⚠️ 母数が 0 のときに「異常なし」と出さない。「まだ何も無い」と出す。
 * 0 件と「そもそも数える物が無い」は別（zero-data-turns-count-checks-all-green）。</p>
 */
export default function LegalLedgerPage() {
  const { t } = useI18n();
  // 取引履歴・顧客管理の「この人の本人確認書」から来たとき（?honninSlip= / ?honninCustomer=）
  const [params] = useSearchParams();
  const entryKey = params.toString();
  // 文字列で覚える（params は描くたびに新しい物が来る）
  const honninEntry = useMemo(() => entryFromParams(new URLSearchParams(entryKey)), [entryKey]);
  const [tab, setTab] = useState<LedgerTab>('search');
  const [gap, setGap] = useState<ComplianceGap | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filling, setFilling] = useState(false);

  // ── 紙に刷る（大王の裁定 2026-09-18: 刷る欄は一番上・既定は本月）──
  const [criteria, setCriteria] = useState<LedgerCriteria>(() => defaultCriteria(new Date()));
  const [narrowOpen, setNarrowOpen] = useState(false);
  /** 刷る前に見せる母数。null = まだ数えていない / undefined = 数えられなかった */
  const [matched, setMatched] = useState<number | null | undefined>(null);
  const [printing, setPrinting] = useState(false);
  /** null = 落としていない / 'xlsx' | 'csv' = その形を作っている最中 */
  const [exporting, setExporting] = useState<null | 'xlsx' | 'csv'>(null);
  /** いま取り出し中の保管 id。null = 何も取り出していない */
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [archives, setArchives] = useState<LedgerArchive[]>([]);
  /** 裁定 92: 要補完の一覧。引けなければ null（台帳の他の欄は潰さない・0 件と見分けて「読めなかった」と言う） */
  const [needsCompletion, setNeedsCompletion] = useState<LedgerNeedsCompletionRow[] | null>(null);

  const set = (k: keyof LedgerCriteria, v: string) =>
    setCriteria((c) => ({ ...c, [k]: v }));

  const applyQuick = (kind: QuickRangeKind) => {
    const r = quickRange(kind, new Date());
    setCriteria((c) => ({ ...c, from: r.from, to: r.to }));
  };

  const loadNeedsCompletion = useCallback(async () => {
    try {
      const { data } = await legalLedgerApi.needsCompletion();
      setNeedsCompletion(data);
    } catch {
      setNeedsCompletion(null);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [g, p] = await Promise.all([
        legalLedgerApi.complianceGap(), legalLedgerApi.pending(), loadNeedsCompletion(),
      ]);
      setGap(g.data);
      setPending(p.data.pending);
      setUnavailable(false);
    } catch (e) {
      // 後端が未デプロイのときはエラーバナーではなく「まだ利用できません」に落とす
      if (isEndpointUnavailable(e)) setUnavailable(true);
      else toast.error(getApiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [loadNeedsCompletion]);

  const loadArchives = useCallback(async () => {
    try {
      const { data } = await legalLedgerApi.archives();
      setArchives(data);
    } catch {
      // 一覧が引けないだけで画面を潰さない（刷ること自体は出来る）
      setArchives([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadArchives(); }, [loadArchives]);

  /**
   * 条件が変わるたび母数を数え直す。
   * ⚠️ <b>数えるのは副作用の無い {@code /count}</b>。{@code /print} は押したら
   * 保管が 1 件増えるので、様子見で叩いてはいけない。
   */
  useEffect(() => {
    if (unavailable) return;
    let alive = true;
    setMatched(null);
    const id = window.setTimeout(() => {
      legalLedgerApi.count(toQueryParams(criteria))
        .then(({ data }) => { if (alive) setMatched(data.count); })
        .catch(() => { if (alive) setMatched(undefined); });
    }, 300);
    return () => { alive = false; window.clearTimeout(id); };
  }, [criteria, unavailable]);

  /**
   * 調べるための控えを落とす。
   * ⚠️ <b>刷るのとは別の口</b> —— こちらは保管を 1 件も増やさないので、
   * 落とした後に保管一覧を引き直さない（引き直すと「増えるのかも」と読ませる）。
   */
  const runExport = async (kind: 'xlsx' | 'csv') => {
    setExporting(kind);
    try {
      const params = toQueryParams(criteria);
      const res = kind === 'xlsx'
        ? await legalLedgerApi.exportXlsx(params)
        : await legalLedgerApi.exportCsv(params);
      downloadBlob(
        res.data as BlobPart,
        kind === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv;charset=utf-8',
        `legal-ledger.${kind}`,
        res.headers?.['content-disposition'] as string | undefined,
      );
      toast.success(t('legalLedger.export.done', { count: String(matched ?? 0) }));
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setExporting(null);
    }
  };

  const { ask, dialog } = useConfirm();
  const runPrint = async () => {
    /* 🔴 門は<b>何枚出るか</b>に掛ける（大王裁定 2026-09-18）。刷った物は保管されて
       後から消せないので、大量の紙は誤操作の代価が大きい。
       ⚠️ 枚数は言わない —— `/count` は件数しか返さず、1 枚に何件載るかは品目欄の
       長さで変わる。<b>知らない数を紙の隣に出さない</b>（この画面の元の判断を引き継ぐ）。 */
    if (ledgerNeedsConfirm(matched)
        && !(await ask({
          variant: 'warning',
          title: t('legalLedger.print.confirmTitle', { count: String(matched) }),
          message: t('legalLedger.print.confirmBody'),
          cancelText: t('ui.confirm.stop'),
          confirmText: t('legalLedger.print.confirmOk', { count: String(matched) }),
        }))) {
      return;
    }
    setPrinting(true);
    try {
      const rows = await printLegalLedger(toQueryParams(criteria));
      toast.success(t('legalLedger.print.done', { rows: String(rows ?? matched ?? 0) }));
      await loadArchives();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setPrinting(false);
    }
  };

  /**
   * 保管した 1 枚を取り出す（裁定 18）。
   *
   * <p>🔴 <b>刷り直しは代わりにならない</b> —— 生成時刻が埋まるので指紋が必ず変わり、
   * 顧客名の訂正や作廃があれば中身まで変わる。警察・税務署に「前に出したあの台帳」を
   * 求められたとき、出せるのはここから取り出した物だけ。</p>
   */
  const openArchive = async (id: number) => {
    setOpeningId(id);
    try {
      // ⚠️ 弾窓止めに阻まれた便は「落とした」で返る。黙って何も起きない形にしない
      if (await openArchivedLegalLedger(id) === 'downloaded') {
        toast.success(t('legalLedger.archives.downloadedInstead'));
      }
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setOpeningId(null);
    }
  };

  const runBackfill = async () => {
    setFilling(true);
    try {
      const { data } = await legalLedgerApi.backfill();
      toast.success(t('legalLedger.backfill.done', { filled: String(data.filled) }));
      await load();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setFilling(false);
    }
  };

  return (
    <div className="system-page hs-page" data-system-page="LegalLedgerPage">
      {dialog}
      <PageHeader
        title={t('legalLedger.title')}
        tabs={(
          <div role="tablist" aria-label={t('legalLedger.tabs.aria')} className="flex gap-1 rounded-xl bg-surface-hover p-[3px]">
            {LEDGER_TABS.map(k => (
              <button key={k} type="button" role="tab" id={`legal-ledger-tab-${k}`} aria-selected={tab === k}
                aria-controls={`legal-ledger-panel-${k}`} data-testid={`legal-ledger-tab-${k}`} onClick={() => setTab(k)}
                className={`system-action min-h-10 max-md:min-h-touch max-md:flex-auto whitespace-nowrap rounded-[9px] px-4 max-md:px-1 text-sm font-semibold ${
                  tab === k ? 'bg-surface-card text-content shadow-sm' : 'text-content-secondary hover:text-content'}`}>
                {t(`legalLedger.tabs.${k}`)}
              </button>
            ))}
          </div>
        )}
      />

      <HonninSection tab={tab} entry={honninEntry} />

      <div id="legal-ledger-panel-ledger" role="tabpanel" aria-labelledby="legal-ledger-tab-ledger" hidden={tab !== 'ledger'}
        className="px-4 pb-4 md:px-6 md:pb-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-content-secondary">{t('legalLedger.subtitle')}</p>
          {/* 署名後の台帳補い（ADMIN・大王 2026-11-14）。台帳の札に最初から在る（裁定 111: 後から差し込まない） */}
          <Link
            to="/legal-ledger/stale-after-sign" data-testid="legal-ledger-stale-link"
            className="system-action inline-flex max-md:min-h-touch min-h-10 items-center rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover"
          >
            {t('legalLedger.stale.entry')}
          </Link>
        </div>
        {unavailable && (
          <p className="rounded-lg border border-line bg-surface-card px-4 py-3 text-sm text-content-secondary">
            {t('legalLedger.unavailable')}
          </p>
        )}

        {/* ── 紙に刷る。この画面で唯一「出来る」ことなので一番上 ── */}
        {!unavailable && (
          <section aria-labelledby="print-h" className="rounded-xl border border-line bg-surface-card px-4 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="print-h" className="text-sm font-semibold text-content">
                {t('legalLedger.print.heading')}
              </h2>
              <p className="text-xs text-content-secondary">{t('legalLedger.print.note')}</p>
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1 max-md:w-full">
                <span className="text-xs text-content-secondary">{t('legalLedger.print.range')}</span>
                <DateField kind="range" allowOpen from={criteria.from} to={criteria.to} className="h-10 max-md:h-auto"
                  ariaLabelFrom={t('legalLedger.print.from')} ariaLabelTo={t('legalLedger.print.to')}
                  onChange={r => setCriteria(c => ({ ...c, from: r.from, to: r.to }))} />
              </div>

              <div className="flex flex-wrap gap-2">
                {(['thisMonth', 'lastMonth', 'thisYear', 'all'] as QuickRangeKind[]).map((k) => (
                  <button
                    key={k} type="button" onClick={() => applyQuick(k)}
                    className="system-action max-md:min-h-touch min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover"
                  >
                    {t(`legalLedger.print.quick.${k}`)}
                  </button>
                ))}
              </div>

              <button
                type="button" onClick={() => setNarrowOpen((v) => !v)}
                className="system-action max-md:min-h-touch min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content-secondary hover:bg-surface-hover"
              >
                {narrowOpen ? t('legalLedger.print.narrowClose') : t('legalLedger.print.narrow')}
              </button>
            </div>

            {narrowOpen && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <NarrowField label={t('legalLedger.print.slipNo')} value={criteria.slipNo}
                  onChange={(v) => set('slipNo', v)} inputMode="numeric" />
                <NarrowField label={t('legalLedger.print.name')} value={criteria.name}
                  onChange={(v) => set('name', v)} />
                <NarrowField label={t('legalLedger.print.plateNo')} value={criteria.plateNo}
                  onChange={(v) => set('plateNo', v)} inputMode="numeric" />
                <NarrowField label={t('legalLedger.print.amountMin')} value={criteria.amountMin}
                  onChange={(v) => set('amountMin', v)} inputMode="numeric" />
                <NarrowField label={t('legalLedger.print.amountMax')} value={criteria.amountMax}
                  onChange={(v) => set('amountMax', v)} inputMode="numeric" />
                <label className="flex max-md:min-h-touch min-h-10 items-center gap-2 self-end text-sm text-content">
                  <input
                    type="checkbox" data-testid="legal-ledger-needs-completion-filter"
                    checked={criteria.needsCompletion === true}
                    onChange={(e) => setCriteria((c) => ({ ...c, needsCompletion: e.target.checked }))}
                  />
                  {t('legalLedger.print.needsCompletion')}
                </label>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3">
              <p className="text-sm text-content" aria-live="polite">
                {matched === null && t('legalLedger.print.counting')}
                {matched === undefined && t('legalLedger.print.countFailed')}
                {typeof matched === 'number'
                  && t('legalLedger.print.count', { count: String(matched) })}
              </p>
              <button
                type="button" onClick={runPrint}
                disabled={printing || typeof matched !== 'number'}
                className="system-action max-md:min-h-touch min-h-10 rounded-lg bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-40"
              >
                {printing
                  ? t('legalLedger.print.running')
                  : t('legalLedger.print.run', { count: String(matched ?? 0) })}
              </button>
            </div>

            {matched === 0 && (
              <p className="mt-2 text-xs text-content-secondary">{t('legalLedger.print.zero')}</p>
            )}

            {/* ── 調べるための控え。紙とは役割が違うので区切って置く ── */}
            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3">
              <button
                type="button" onClick={() => runExport('xlsx')}
                disabled={exporting !== null || typeof matched !== 'number'}
                className="system-action max-md:min-h-touch min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-40"
              >
                {exporting === 'xlsx' ? t('legalLedger.export.running') : t('legalLedger.export.xlsx')}
              </button>
              <button
                type="button" onClick={() => runExport('csv')}
                disabled={exporting !== null || typeof matched !== 'number'}
                className="system-action max-md:min-h-touch min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-40"
              >
                {exporting === 'csv' ? t('legalLedger.export.running') : t('legalLedger.export.csv')}
              </button>
              <p className="text-xs text-content-secondary">{t('legalLedger.export.note')}</p>
            </div>
          </section>
        )}

        {/* ── 裁定 92: 強制印刷で補う物。load が全部揃ってから描く（後から差し込んで下を動かさない・111）── */}
        {!unavailable && !loading && needsCompletion && needsCompletion.length > 0 && (
          <LedgerNeedsCompletionList rows={needsCompletion} />
        )}
        {!unavailable && !loading && needsCompletion === null && (
          <LedgerNeedsCompletionFailed onRetry={() => void loadNeedsCompletion()} />
        )}

        {/* ── これまでに刷った物（裁定 18 の凍結の控え）── */}
        {!unavailable && (
          <section aria-labelledby="arch-h">
            <h2 id="arch-h" className="text-sm font-semibold text-content">
              {t('legalLedger.archives.heading')}
            </h2>
            <p className="mt-1 text-xs text-content-secondary">{t('legalLedger.archives.note')}</p>
            {archives.length === 0 ? (
              <p className="mt-2 rounded-lg border border-line bg-surface-card px-4 py-3 text-sm text-content-secondary">
                {t('legalLedger.archives.empty')}
              </p>
            ) : (
              <div className="mt-2 overflow-x-auto rounded-xl border border-line bg-surface-card">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-content-secondary">
                      <th className="px-3 py-2 font-semibold">{t('legalLedger.archives.col.printedAt')}</th>
                      <th className="px-3 py-2 font-semibold">{t('legalLedger.archives.col.by')}</th>
                      <th className="px-3 py-2 font-semibold">{t('legalLedger.archives.col.criteria')}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t('legalLedger.archives.col.rows')}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t('legalLedger.archives.col.pages')}</th>
                      <th className="px-3 py-2 font-semibold">{t('legalLedger.archives.col.sha')}</th>
                      <th className="px-3 py-2 font-semibold">{t('legalLedger.archives.col.open')}</th>
                    </tr>
                  </thead>
                  <tbody className="text-content">
                    {archives.map((a) => (
                      <tr key={a.id} className="border-b border-line last:border-b-0">
                        <td className="px-3 py-2 tabular-nums">{a.printed_at?.slice(0, 16).replace('T', ' ')}</td>
                        <td className="px-3 py-2">{a.printed_by}</td>
                        <td className="px-3 py-2">{a.criteria_json}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{a.row_count}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{a.page_count}</td>
                        <td className="px-3 py-2 font-mono text-xs text-content-secondary">
                          {a.sha256?.slice(0, 12)}…
                        </td>
                        {/* 🔴 取り出せなければ保管は書くだけの箱（裁定 18） */}
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => void openArchive(a.id)}
                            disabled={openingId === a.id}
                            data-testid={`ledger-archive-open-${a.id}`}
                            className="system-action min-h-9 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-40"
                          >
                            {openingId === a.id
                              ? t('legalLedger.archives.opening')
                              : t('legalLedger.archives.open')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {!unavailable && loading && (
          <p className="text-sm text-content-secondary">{t('legalLedger.loading')}</p>
        )}

        {/* 回填がまだ残っているとき。母数が 0 の理由を画面が自分で言う */}
        {!unavailable && pending !== null && pending > 0 && (
          <div className="rounded-lg border border-line bg-surface-alt px-4 py-3">
            <p className="text-sm text-content">
              {t('legalLedger.pending.note', { count: String(pending) })}
            </p>
            <button
              type="button"
              onClick={runBackfill}
              disabled={filling}
              className="system-action mt-2 min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-40"
            >
              {filling ? t('legalLedger.backfill.running') : t('legalLedger.backfill.run')}
            </button>
          </div>
        )}

        {!unavailable && gap && gap.total === 0 && (
          <p className="rounded-lg border border-line bg-surface-card px-4 py-3 text-sm text-content-secondary">
            {t('legalLedger.empty')}
          </p>
        )}

        {!unavailable && gap && gap.total > 0 && (
          <>
            <section aria-labelledby="gap-h">
              <h2 id="gap-h" className="text-sm font-semibold text-content">
                {t('legalLedger.gap.heading', { from: gap.from, to: gap.to })}
              </h2>
              <p className="mt-1 text-xs text-content-secondary">
                {t('legalLedger.gap.lead', { total: String(gap.total) })}
              </p>

              <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <GapCard
                  alarm
                  label={t('legalLedger.gap.copper')}
                  n={gap.copperMissingId}
                  of={t('legalLedger.gap.copperOf', { total: String(gap.copperTotal) })}
                  ratio={ratio(gap.copperMissingId, gap.copperTotal)}
                  breakdown={gapBreakdownParts(gap.copperMissingBreakdown).map((p) => `${t(`legalLedger.gap.state.${p.key}`)} ${p.n}`).join(' · ')}
                />
                <GapCard
                  alarm
                  label={t('legalLedger.gap.highValue')}
                  n={gap.highValueMissingId}
                  of={t('legalLedger.gap.highValueOf', { total: String(gap.highValueTotal) })}
                  ratio={ratio(gap.highValueMissingId, gap.highValueTotal)}
                  breakdown={gapBreakdownParts(gap.highValueMissingBreakdown).map((p) => `${t(`legalLedger.gap.state.${p.key}`)} ${p.n}`).join(' · ')}
                />
                <GapCard
                  testId="legal-ledger-gap-age"
                  alarm
                  label={t('legalLedger.gap.age')}
                  n={gap.missingAge}
                  of={t('legalLedger.gap.outOf', { total: String(gap.total) })}
                  ratio={ratio(gap.missingAge, gap.total)}
                />
                <GapCard
                  label={t('legalLedger.gap.address')}
                  n={gap.withAddress}
                  of={t('legalLedger.gap.outOf', { total: String(gap.total) })}
                  ratio={ratio(gap.withAddress, gap.total)}
                  good
                />
                <GapCard
                  label={t('legalLedger.gap.occupation')}
                  n={gap.withOccupation}
                  /* 0 件と「そもそも集めていない」を言い分ける */
                  of={gap.occupationColumnExists
                    ? t('legalLedger.gap.outOf', { total: String(gap.total) })
                    : t('legalLedger.gap.occupationNotCollected')}
                  ratio={gap.occupationColumnExists ? ratio(gap.withOccupation, gap.total) : 0}
                  good
                />
              </div>
            </section>

            {/* 写しは在るが使えない —— 「欠け」とは別の問題なので別に出す */}
            <section aria-labelledby="other-h">
              <h2 id="other-h" className="text-sm font-semibold text-content">
                {t('legalLedger.other.heading')}
              </h2>
              <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <div className="flex gap-2">
                  <dt className="text-content-secondary">{t('legalLedger.other.expired')}</dt>
                  <dd className="font-semibold tabular-nums text-content">{gap.expiredId}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-content-secondary">{t('legalLedger.other.unreadable')}</dt>
                  <dd className="font-semibold tabular-nums text-content">{gap.unreadableExpiry}</dd>
                </div>
              </dl>
            </section>

            <p className="border-l-2 border-line pl-3 text-xs leading-relaxed text-content-secondary">
              {t('legalLedger.lawNote')}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function NarrowField({
  label, value, onChange, inputMode,
}: {
  label: string; value: string; onChange: (v: string) => void;
  inputMode?: 'numeric' | 'text';
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-content-secondary">{label}</span>
      <input
        type="text" value={value} inputMode={inputMode}
        onChange={(e) => onChange(e.target.value)}
        className="max-md:min-h-touch min-h-10 rounded-lg border border-line bg-surface-card px-3 text-sm text-content"
      />
    </label>
  );
}

function ratio(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.round((part / whole) * 100));
}

function GapCard({
  label, n, of, ratio: pct, alarm = false, good = false, testId, breakdown,
}: {
  label: string; n: number; of: string; ratio: number; alarm?: boolean; good?: boolean; testId?: string;
  /** 伝票の状態ごとの内訳の一行。無ければ描かない */
  breakdown?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={`rounded-xl border px-4 py-3 ${
        alarm && n > 0 ? 'border-red-500/60 bg-red-500/[0.07]' : 'border-line bg-surface-card'
      }`}
    >
      <p className={`text-xs ${alarm && n > 0 ? 'font-bold text-red-600' : 'text-content-secondary'}`}>
        {label}
      </p>
      <p className="mt-0.5 text-3xl font-bold leading-tight tabular-nums text-content">{n}</p>
      <p className="text-xs text-content-secondary">{of}</p>
      {breakdown && <p data-testid="legal-ledger-gap-breakdown" className="mt-0.5 text-xs text-content-secondary">{breakdown}</p>}
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-alt">
        <i
          className={`block h-full ${good ? 'bg-emerald-500' : 'bg-red-500'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
