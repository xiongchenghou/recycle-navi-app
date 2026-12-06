import UnknownValue from '../components/ui/UnknownValue';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import {
  paymentApi,
  type CollectionLog,
  type Payment,
  type ReceivableShipmentRow,
} from '../api/payments';
import { customerApi } from '../api/customers';
import type { Customer } from '../types';
import { buildSchedule, scheduleToCsv } from '../utils/receivableSchedule';
import {
  buildCustomerSummary,
  buildKpi,
  customerSummaryToCsv,
  filterPaymentsByRange,
  paymentsToCsv,
  periodRange,
  unallocatedTotal,
  type HistoryPeriod,
} from '../utils/receivables';
import { formatYen } from '../utils/money';
import { Alert, Button, Card, Skeleton } from '../components/ui';
import ConfirmDialog from '../components/ConfirmDialog';
import PageHeader from '../components/PageHeader';
import CustomerDetailModal from '../components/CustomerDetailModal';
import { useLayer } from '../hooks/useLayer';
import SummaryCards from '../components/receivables/SummaryCards';
import CustomerSummaryView from '../components/receivables/CustomerSummaryView';
import ScheduleView from '../components/receivables/ScheduleView';
import InvoicesView from '../components/receivables/InvoicesView';
import PaymentHistoryView from '../components/receivables/PaymentHistoryView';
import RecordPaymentModal, { type PaymentPreset } from '../components/receivables/RecordPaymentModal';
import AllocateModal from '../components/receivables/AllocateModal';
import CollectionLogModal from '../components/receivables/CollectionLogModal';
import { useI18n } from '../i18n/useI18n';

/**
 * 売掛金ワークベンチ。
 *
 * 主視図は「買主別」— 誰が・いくら・いつから欠けているかに最初に答える。
 * 4つのビューと KPI は同じ母数（/payments/receivable-shipments の全量）から
 * 前端で計算する — 一覧と合計が別々の口径で食い違った旧構造（検索窓300件）の根治。
 */
type ViewMode = 'customers' | 'schedule' | 'invoices' | 'history';

export default function ReceivablesPage() {
  const { t } = useI18n();
  const views: { value: ViewMode; label: string }[] = [
    { value: 'customers', label: t('receivables.view.customers') },
    { value: 'schedule', label: t('receivables.view.schedule') },
    { value: 'invoices', label: t('receivables.view.invoices') },
    { value: 'history', label: t('receivables.view.history') },
  ];
  const [view, setView] = useState<ViewMode>('customers');
  const [rows, setRows] = useState<ReceivableShipmentRow[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [latestLogs, setLatestLogs] = useState<Map<number, CollectionLog>>(new Map());
  const [buyers, setBuyers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [logsVersion, setLogsVersion] = useState(0);

  // 入金履歴の期間（既定は今月 — 全量は LIMIT 500 の兜底があるだけなので絞って見せる）
  const [period, setPeriod] = useState<HistoryPeriod>('thisMonth');
  const [customFrom, setCustomFrom] = useState<string | null>(null);
  const [customTo, setCustomTo] = useState<string | null>(null);

  // モーダル編成
  const [paymentModal, setPaymentModal] = useState<{ preset: PaymentPreset | null; revised: Payment | null } | null>(null);
  const [allocateTarget, setAllocateTarget] = useState<Payment | null>(null);
  const [logTarget, setLogTarget] = useState<{ customerId: number; customerName: string } | null>(null);
  const [voidTarget, setVoidTarget] = useState<Payment | null>(null);
  const [reviseTarget, setReviseTarget] = useState<Payment | null>(null);
  const [detailCustomerId, setDetailCustomerId] = useState<number | null>(null);

  /* ===== 重なる層の帳簿（`utils/layerStack`）=====
     この画面自身は document へ Escape を張っていないので、**今日の見た目は 1 mm も変わらない**。
     それでも積むのは、載っていない層は「無い」のと同じで、
     顧客ページ（子）が「自分が最前面か」を判定できなくなるから。
     ⚠️ 今はこの 5 つが顧客ページの上に重なる導線は無い（顧客ページが表を覆うので
     背後の行は押せない）。将来そういう導線が生えた瞬間に、
     載せていなければ「Escape 1 回で 2 段閉じる」が黙って復活する。
     ⚠️ `ui/Modal`・`ConfirmDialog` は自前で Escape を持つが、**帳簿には自分で載らない**。
     閉じ方はそちらに任せ、ここは「奥を守る」ためだけに積む。 */
  useLayer('receivables:payment', paymentModal !== null);
  useLayer('receivables:allocate', allocateTarget !== null);
  useLayer('receivables:log', logTarget !== null);
  useLayer('receivables:void', voidTarget !== null);
  useLayer('receivables:revise', reviseTarget !== null);
  useLayer('receivables:customer', detailCustomerId !== null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [r, p, l] = await Promise.all([
        paymentApi.receivableShipments(),
        paymentApi.list(),
        paymentApi.latestCollectionLogs(),
      ]);
      setRows(r.data ?? []);
      setPayments(p.data ?? []);
      setLatestLogs(new Map((l.data ?? []).map((x) => [x.customerId, x])));
    } catch (err) {
      setLoadError(getApiErrorMessage(err, t('receivables.loadFailed')));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  // 買い手一覧（入金登録の相手選択と、履歴の買主名解決）
  useEffect(() => {
    customerApi
      .listSalesPartners()
      .then((r) => setBuyers(r.data ?? []))
      .catch(() => {
        /* 取れなくても未収行の名前から補えるので黙る */
      });
  }, []);

  // ---- 派生（すべて同一母数から） ----
  const summaries = useMemo(() => buildCustomerSummary(rows), [rows]);
  const kpi = useMemo(() => buildKpi(rows), [rows]);
  /** 未充当 KPI はサーバー集計（LIMIT なし）を正、一覧由来はサーバー不通時のフォールバック。
      一覧 GET /payments は直近 500 件打ち切りで、古い未充当ほど KPI から静かに消えていた（F-15④） */
  const [unallocServer, setUnallocServer] = useState<{ count: number; total: number } | null>(null);
  const [unallocFailed, setUnallocFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    paymentApi.unallocatedSummary()
      .then((r) => { if (alive) { setUnallocServer(r.data); setUnallocFailed(false); } })
      .catch(() => { if (alive) setUnallocFailed(true); /* 一覧が有ればフォールバックへ */ });
    return () => { alive = false; };
  }, [payments]);
  const unallocLocal = useMemo(() => unallocatedTotal(payments), [payments]);
  const unalloc = unallocServer != null
    ? { amount: unallocServer.total, count: unallocServer.count }
    : unallocLocal;
  const schedule = useMemo(() => buildSchedule(rows), [rows]);

  /** 買主名の解決: 売り先マスタ → 未収行のスナップショット名 → #id */
  const nameOf = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of rows) {
      if (r.customerId != null && r.customerName) map.set(r.customerId, r.customerName);
    }
    for (const b of buyers) map.set(b.id, b.name);
    return (id: number) => map.get(id) ?? t('receivables.customer.fallback', { id });
  }, [rows, buyers, t]);

  /** 入金モーダルの買主候補: 売り先マスタ ∪ 未収行の distinct 買主 */
  const buyerOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of buyers) map.set(b.id, b.name);
    for (const r of rows) {
      if (r.customerId != null && !map.has(r.customerId)) {
        map.set(r.customerId, r.customerName ?? t('receivables.customer.fallback', { id: r.customerId }));
      }
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }, [buyers, rows, t]);

  const historyRange = useMemo(() => {
    if (period === 'custom') return { from: customFrom, to: customTo };
    return periodRange(period);
  }, [period, customFrom, customTo]);

  const filteredPayments = useMemo(
    () => filterPaymentsByRange(payments, historyRange.from, historyRange.to),
    [payments, historyRange]
  );

  // ---- 操作 ----
  /** void 系の実行中ガード（ConfirmDialog の確定ボタン連打で二重送信させない） */
  const voidInFlight = useRef(false);

  const doVoid = async () => {
    if (!voidTarget || voidInFlight.current) return;
    voidInFlight.current = true;
    try {
      await paymentApi.void(voidTarget.id);
      toast.success(t('receivables.void.success'));
      setVoidTarget(null);
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.void.failed')));
    } finally {
      voidInFlight.current = false;
    }
  };

  /** 訂正 = 取消 + 元値を引き継いだ再登録（監査は VOIDED 行として残る） */
  const doRevise = async () => {
    if (!reviseTarget || voidInFlight.current) return;
    voidInFlight.current = true;
    const target = reviseTarget;
    try {
      await paymentApi.void(target.id);
      setReviseTarget(null);
      load();
      setPaymentModal({ preset: null, revised: target });
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.revise.failed')));
    } finally {
      voidInFlight.current = false;
    }
  };

  const exportCsv = () => {
    let csv: string;
    let name: string;
    if (view === 'customers') {
      csv = customerSummaryToCsv(summaries);
      name = '売掛_買主別';
    } else if (view === 'schedule') {
      csv = scheduleToCsv(schedule);
      name = '回収予定表';
    } else {
      csv = paymentsToCsv(filteredPayments, nameOf);
      name = '入金履歴';
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const listSkeleton = (
    <div className="p-4 space-y-2.5">
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-11 rounded-lg" />
      ))}
    </div>
  );

  // 実心の主ボタンは「入金登録」の1つだけ（配色憲法）
  const headerActions = (
    <>
      {view !== 'invoices' && (
        <button
          type="button"
          onClick={exportCsv}
          className="system-action inline-flex items-center gap-1.5 px-3 rounded-lg border border-line bg-surface-card text-sm font-medium text-content-secondary hover:bg-surface-hover min-h-[40px]"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
            />
          </svg>
          CSV
        </button>
      )}
      <Button
        variant="primary"
        onClick={() => setPaymentModal({ preset: null, revised: null })}
        className="text-sm"
      >
        {t('receivables.action.recordPayment')}
      </Button>
    </>
  );

  return (
    <div className="system-page" data-system-page="ReceivablesPage">
      <PageHeader
        title={t('receivables.title')}
        subtitle={<>{t('receivables.subtitle')} <span className="system-number font-bold text-content tabular-nums">{loadError && rows.length === 0 ? <UnknownValue prefix="¥" /> : formatYen(kpi.openTotal)}</span></>}
        actions={headerActions}
      />
      <div className="px-4 pb-4 md:px-6 md:pb-6 space-y-4">
      {/* KPI 4枚 */}
      <SummaryCards
        kpi={loading && rows.length === 0 ? null : kpi}
        // 集計も一覧も読めないときは ¥0 と言わない（一覧 0 件からの計算は「無い」の証拠にならない）
        unallocated={unallocServer == null && unallocFailed && payments.length === 0 ? null : unalloc}
        loading={loading}
        failed={!!loadError && rows.length === 0}
        onGoOverdue={() => setView('customers')}
        onGoUnallocated={() => {
          setView('history');
          setPeriod('all');
        }}
      />

      {/* ビュー切替（選択態は青 = 一屏一主色） */}
      <div className="system-tab-track system-panel items-center bg-surface-card border border-line rounded-lg">
        {views.map((v) => (
          <button
            key={v.value}
            type="button"
            onClick={() => setView(v.value)}
            className={`system-action px-3 py-1.5 text-sm font-medium min-h-[40px] ${
              view === v.value ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-hover'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      <Card className="overflow-hidden">
        {loadError ? (
          <div className="p-6">
            <Alert variant="error">{loadError}</Alert>
            <div className="mt-3">
              <Button variant="secondary" onClick={load} className="text-sm">
                {t('receivables.reload')}
              </Button>
            </div>
          </div>
        ) : loading && rows.length === 0 && view !== 'invoices' ? (
          listSkeleton
        ) : (
          <>
            {view === 'customers' && (
              <CustomerSummaryView
                summaries={summaries}
                latestLogs={latestLogs}
                logsVersion={logsVersion}
                onRecordPayment={(preset) => setPaymentModal({ preset, revised: null })}
                onRecordLog={(customerId, customerName) => setLogTarget({ customerId, customerName })}
                onOpenCustomer={(id) => setDetailCustomerId(id)}
                onRowsChanged={load}
              />
            )}
            {view === 'schedule' && (
              <ScheduleView
                schedule={schedule}
                onRecordPayment={(preset) => setPaymentModal({ preset, revised: null })}
              />
            )}
            {view === 'invoices' && <InvoicesView />}
            {view === 'history' && payments.length >= 500 && (
              // GET /payments は 500 件で打ち切られる。ちょうど 500 件返ってきたときだけ
              // 「これが全部ではない」と明示（未充当 KPI 自体はサーバー集計なので正確）
              <div className="system-caption text-xs text-content-tertiary mb-2">
                ⓘ {t('receivables.history.recentLimit')}
              </div>
            )}
            {view === 'history' && (
              <PaymentHistoryView
                payments={filteredPayments}
                period={period}
                from={historyRange.from}
                to={historyRange.to}
                onPeriodChange={(p) => {
                  setPeriod(p);
                  setCustomFrom(null);
                  setCustomTo(null);
                }}
                onCustomChange={(f, t) => {
                  setPeriod('custom');
                  setCustomFrom(f);
                  setCustomTo(t);
                }}
                nameOf={nameOf}
                onVoid={setVoidTarget}
                onRevise={setReviseTarget}
                onAllocate={setAllocateTarget}
              />
            )}
          </>
        )}
      </Card>

      {/* ---- モーダル編成 ---- */}
      {paymentModal && (
        <RecordPaymentModal
          buyers={buyerOptions}
          rows={rows}
          preset={paymentModal.preset}
          revised={paymentModal.revised}
          onClose={() => setPaymentModal(null)}
          onSaved={load}
        />
      )}

      {allocateTarget && (
        <AllocateModal
          payment={allocateTarget}
          buyerName={nameOf(allocateTarget.customerId)}
          rows={rows}
          onClose={() => setAllocateTarget(null)}
          onSaved={load}
        />
      )}

      {logTarget && (
        <CollectionLogModal
          customerId={logTarget.customerId}
          customerName={logTarget.customerName}
          onClose={() => setLogTarget(null)}
          onSaved={() => {
            setLogsVersion((v) => v + 1);
            load();
          }}
        />
      )}

      {detailCustomerId != null && (
        <CustomerDetailModal
          allowIdDocumentImages
          customerId={detailCustomerId}
          // 上の `useLayer('receivables:customer', …)` と<b>同じトークン</b>
          layerToken="receivables:customer"
          onClose={() => setDetailCustomerId(null)}
        />
      )}

      {voidTarget && (
        <ConfirmDialog
          open
          variant="warning"
          title={t('receivables.void.title')}
          message={t('receivables.void.message', { date: (voidTarget.paymentDate ?? '').replace(/-/g, '/'), amount: formatYen(voidTarget.amount) })}
          confirmText={t('receivables.void.confirm')}
          onConfirm={doVoid}
          onCancel={() => setVoidTarget(null)}
        />
      )}

      {reviseTarget && (
        <ConfirmDialog
          open
          variant="warning"
          title={t('receivables.revise.title')}
          message={t('receivables.revise.message', { date: (reviseTarget.paymentDate ?? '').replace(/-/g, '/'), amount: formatYen(reviseTarget.amount) })}
          confirmText={t('receivables.revise.confirm')}
          onConfirm={doRevise}
          onCancel={() => setReviseTarget(null)}
        />
      )}
      </div>
    </div>
  );
}
