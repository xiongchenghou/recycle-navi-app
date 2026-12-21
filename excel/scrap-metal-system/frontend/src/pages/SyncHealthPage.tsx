import UnattachedScansPanel from '../components/UnattachedScansPanel';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import type { SyncHealth, SyncHealthRangeRow, SyncHealthStatus } from '../types';
import { syncHealthApi } from '../api/syncHealth';
import { getApiErrorMessage, isEndpointUnavailable } from '../api/client';
import { createEpochGuard } from '../utils/epochGuard';
import {
  type SyncHealthTone,
  type SyncRange,
  statusLabel,
  statusTone,
  gapKindLabel,
  gapKindTone,
  canRecoverGap,
  formatSlipNo,
  formatStaleness,
  formatHeartbeat,
  resolveStaleThresholds,
  resolveGapCardState,
  resolveGapOverflow,
  resolveScanRange,
  resolveChannelCopy,
  defaultRange,
  validateRange,
  sameRange,
  shouldApplyRangeResponse,
  toDateStr,
} from '../utils/syncHealth';
import { useAuthStore } from '../stores/useAuthStore';
import { AccessDenied } from '../components/RequireRole';
import { useIsMobile } from '../hooks/useIsMobile';
import { Badge, Skeleton } from '../components/ui';
import SlipRecoveryModal from '../components/sync/SlipRecoveryModal';
import PageHeader from '../components/PageHeader';
import LoadGate from '../components/ui/LoadGate';
import LoadNoticeSlot from '../components/ui/LoadNoticeSlot';
import ReservedSlot from '../components/ui/ReservedSlot';
import LoadCheckFailed from '../components/ui/LoadCheckFailed';
import { useI18n } from '../i18n/useI18n';
import type { Locale, TranslateParams, TranslationKey } from '../i18n';
import { DateField } from '../components/ui';

type SyncHealthTranslate = (key: TranslationKey, params?: TranslateParams) => string;

// ========== Helpers ==========

const TONE_TEXT: Record<SyncHealthTone, string> = {
  green: 'accent-green',
  amber: 'accent-amber',
  red: 'accent-red',
  muted: 'text-content-tertiary',
};

const TONE_BG: Record<SyncHealthTone, string> = {
  green: 'accent-green-bg',
  amber: 'accent-amber-bg',
  red: 'accent-red-bg',
  muted: 'bg-surface-alt',
};

const TONE_BORDER: Record<SyncHealthTone, string> = {
  green: 'accent-green-border',
  amber: 'accent-amber-border',
  red: 'accent-red-border',
  muted: 'border-line',
};

const TONE_DOT: Record<SyncHealthTone, string> = {
  green: 'bg-green-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  muted: 'bg-gray-400',
};

const TONE_BADGE: Record<SyncHealthTone, 'gray' | 'emerald' | 'orange' | 'red'> = {
  green: 'emerald',
  amber: 'orange',
  red: 'red',
  muted: 'gray',
};

/** 'YYYY-MM-DD' → '7/30(木)' */
function fmtDay(s: string, locale: Locale): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [y, m, d] = s.split('-').map(Number);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(
    new Date(y, m - 1, d),
  );
  return `${m}/${d}(${weekday})`;
}

/** ISO 日時 → 'YYYY-MM-DD HH:mm'（null は '—'） */
function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  return s.replace('T', ' ').slice(0, 16);
}

/** ISO 日時 → 'M/D HH:mm'（チップ内の狭い場所用。読めなければ空） */
function fmtSnapshotAt(s: string | null | undefined): string {
  if (!s) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(s);
  if (!m) return '';
  return `${Number(m[2])}/${Number(m[3])} ${m[4]}`;
}

// ========== 小物 ==========

function StatusPill({ status, t }: { status: SyncHealthStatus | null; t: SyncHealthTranslate }) {
  const tone = statusTone(status);
  return (
    <span
      className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl border text-xl font-extrabold ${TONE_BG[tone]} ${TONE_TEXT[tone]} ${TONE_BORDER[tone]}`}
    >
      <span className={`w-2.5 h-2.5 rounded-full ${TONE_DOT[tone]}`} aria-hidden="true" />
      {statusLabel(status, t)}
    </span>
  );
}

function SignalCard({
  title,
  tone = 'muted',
  children,
}: {
  title: string;
  tone?: SyncHealthTone;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`bg-surface-card rounded-xl shadow-sm border p-4 flex flex-col gap-2 ${
        tone === 'red' ? 'border-red-500/40' : tone === 'amber' ? 'border-amber-500/40' : 'border-line'
      }`}
    >
      <h3 className="text-2xs font-semibold uppercase tracking-[0.08em] text-content-secondary">
        {title}
      </h3>
      {children}
    </div>
  );
}

// ========== Main Component ==========

export default function SyncHealthPage() {
  const { locale, t } = useI18n();
  const role = useAuthStore((s) => s.role);
  const canView = role === 'ADMIN' || role === 'OPERATOR';
  /** 補完入力（POST /slips/recover）は後端も ADMIN 限定 */
  const canRecover = role === 'ADMIN';
  const isMobile = useIsMobile();

  const today = useMemo(() => toDateStr(new Date()), []);

  // ---- 対象日 ----
  const [date, setDate] = useState(today);
  const [data, setData] = useState<SyncHealth | null>(null);
  const [loading, setLoading] = useState(true);
  /** 後端未デプロイ（404 / 接続不能）— エラーではなく中立の空表示にする */
  const [unavailable, setUnavailable] = useState(false);

  // 日付切替のエポックガード: 切替中に届いた前の日の応答を
  // 新しい日付の見出しの下に描いてしまう事故（過去フェーズで2度発生）を防ぐ
  const dateEpochRef = useRef(createEpochGuard());
  // 裁定 120 ⑥⑦: 開いた直後に問題が無ければ行を残さない。「確認中…／✓問題なし」は表示後の再読込だけ
  const dateLoadedOnce = useRef(false);
  const [dateReloaded, setDateReloaded] = useState(false);

  const loadDate = useCallback(async () => {
    const epoch = dateEpochRef.current.current();
    if (dateLoadedOnce.current) setDateReloaded(true);
    setLoading(true);
    try {
      const res = await syncHealthApi.getByDate(date);
      if (!dateEpochRef.current.isCurrent(epoch)) return; // 陳腐化した応答は破棄
      setData(res.data);
      setUnavailable(false);
    } catch (err) {
      if (!dateEpochRef.current.isCurrent(epoch)) return;
      setData(null);
      if (isEndpointUnavailable(err)) {
        setUnavailable(true); // まだ後端が無い — 騒がない
      } else {
        setUnavailable(false);
        toast.error(getApiErrorMessage(err, t('syncHealth.toast.loadFailed')));
      }
    } finally {
      if (dateEpochRef.current.isCurrent(epoch)) {
        dateLoadedOnce.current = true;
        setLoading(false);
      }
    }
  }, [date, t]);

  useEffect(() => {
    if (!canView) return;
    dateEpochRef.current.next(); // 旧日付の未着レスポンスを無効化してから読む
    loadDate();
  }, [loadDate, canView]);

  // ---- 推移（期間） ----
  // rangeInput = 入力欄の見た目（途中入力もそのまま保持）
  // range      = 実際に取りに行く期間（両端が日付として読めたときだけ更新）
  const [rangeInput, setRangeInput] = useState<SyncRange>(() => defaultRange(new Date()));
  const [range, setRange] = useState<SyncRange>(rangeInput);
  const [rangeHint, setRangeHint] = useState<string | null>(null);
  const [rangeRows, setRangeRows] = useState<SyncHealthRangeRow[]>([]);
  const [rangeLoading, setRangeLoading] = useState(true);
  const rangeEpochRef = useRef(createEpochGuard());

  // 再計算のような「期間を変えない」経路から常に最新の期間を読むための鏡。
  // クリック時点のクロージャを使うと、期間を変えた直後の再計算が古い期間を読み直す。
  const rangeRef = useRef(range);
  useEffect(() => {
    rangeRef.current = range;
  }, [range]);

  /** 期間を明示的に受け取って読む。エポックは進めない（進めるのは期間変更だけ） */
  const fetchRange = useCallback(async (target: SyncRange) => {
    const epoch = rangeEpochRef.current.current();
    const accepts = () =>
      shouldApplyRangeResponse(target, rangeRef.current, rangeEpochRef.current.isCurrent(epoch));
    setRangeLoading(true);
    try {
      const res = await syncHealthApi.getRange(target.from, target.to);
      if (!accepts()) return;
      setRangeRows(res.data);
    } catch {
      if (!accepts()) return;
      setRangeRows([]); // 推移は補助情報 — 失敗しても通知しない
    } finally {
      if (accepts()) setRangeLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canView) return;
    rangeEpochRef.current.next(); // 期間が変わった — 前の期間の未着レスポンスを無効化
    rangeRef.current = range;
    fetchRange(range);
  }, [range, canView, fetchRange]);

  /** 値が同じなら参照を保つ（無意味な再フェッチを起こさない） */
  const commitRange = useCallback((next: SyncRange) => {
    setRange((prev) => (sameRange(prev, next) ? prev : next));
  }, []);

  /**
   * 期間入力。読める日付が両端そろうまでリクエストは投げない —
   * 途中入力を投げると後端が 400 を返し、画面には「データなし」と出てしまう。
   */
  const applyRange = useCallback(
    (from: string, to: string) => {
      setRangeInput({ from, to });
      const v = validateRange(from, to, today, t);
      setRangeHint(v.hint);
      if (!v.valid || !v.range) return;
      if (v.clamped) setRangeInput(v.range); // 実際に読む期間と入力欄をそろえる
      commitRange(v.range);
    },
    [today, commitRange, t]
  );

  // ---- 再計算 ----
  const [recalculating, setRecalculating] = useState(false);
  const [dateError, setDateError] = useState('');
  const recalcRef = useRef(false);

  const handleRecalculate = useCallback(async () => {
    if (recalcRef.current) return; // 二重送信防止（state 更新を待たない同期ガード）
    recalcRef.current = true;
    const epoch = dateEpochRef.current.current();
    setRecalculating(true);
    try {
      const res = await syncHealthApi.snapshot(date);
      if (!dateEpochRef.current.isCurrent(epoch)) return; // 日付が変わっていたら書き込まない
      setData(res.data);
      setUnavailable(false);
      toast.success(
        t('syncHealth.toast.recalculated', {
          date: fmtDay(res.data.businessDate, locale),
        }),
      );
      // 常に「今の期間」を読み直す。エポックは進めない —
      // 進めると、この間に操作者が変えた新しい期間の応答を巻き添えで捨てる
      fetchRange(rangeRef.current);
    } catch (err) {
      if (!dateEpochRef.current.isCurrent(epoch)) return;
      toast.error(getApiErrorMessage(err, t('syncHealth.toast.recalculateFailed')));
    } finally {
      recalcRef.current = false;
      setRecalculating(false);
    }
  }, [date, fetchRange, locale, t]);

  // ---- 補完入力（欠番の復旧） ----
  const [recoverTarget, setRecoverTarget] = useState<number | null>(null);

  /** 補完成功 — 当日レポートと推移を読み直して、埋まった欠番を画面から消す */
  const handleRecovered = useCallback(() => {
    setRecoverTarget(null);
    dateEpochRef.current.next(); // 補完前の未着レスポンスで上書きされないように
    loadDate();
    fetchRange(rangeRef.current);
  }, [loadDate, fetchRange]);

  // ---- 派生表示 ----
  const isToday = date === today;
  const staleness = useMemo(
    () =>
      formatStaleness(data?.staleMinutes, {
        inBusinessHours: data?.inBusinessHours ?? false,
        isToday,
        judgedMinutes: data?.syncLagMinutes,
        lagBaselineIsFloor: data?.lagBaselineIsFloor,
        warnMinutes: data?.staleWarnMinutes,
        alertMinutes: data?.staleAlertMinutes,
      }, t),
    [
      data?.staleMinutes,
      data?.inBusinessHours,
      data?.lagBaselineIsFloor,
      data?.syncLagMinutes,
      data?.staleWarnMinutes,
      data?.staleAlertMinutes,
      isToday,
      t,
    ]
  );
  const staleThresholds = useMemo(
    () => resolveStaleThresholds(data?.staleWarnMinutes, data?.staleAlertMinutes),
    [data?.staleWarnMinutes, data?.staleAlertMinutes]
  );
  // 補助信号。後端が既に status に織り込んでいるため、色調（tone）には一切効かせない
  const heartbeat = useMemo(
    () => formatHeartbeat(data?.lastVbaHeartbeatAt, data?.heartbeatMinutes, t),
    [data?.lastVbaHeartbeatAt, data?.heartbeatMinutes, t]
  );
  const gapCard = useMemo(
    () =>
      resolveGapCardState(data?.gapCount ?? 0, data?.scanSkipped, {
        // 伝票0件の日に「連番でつながっています」と言わせない。
        // 件数は内訳の合計で判る（slipNoMin/Max より確実 — 番号を持たない日でもゼロと判る）
        hasSlips: (data?.vbaSyncedCount ?? 0) + (data?.webCreatedCount ?? 0) > 0,
        zeroSlipBusinessDay: data?.zeroSlipBusinessDay,
      }, t),
    [
      data?.gapCount,
      data?.scanSkipped,
      data?.vbaSyncedCount,
      data?.webCreatedCount,
      data?.zeroSlipBusinessDay,
      t,
    ]
  );
  const scanRange = useMemo(
    () =>
      resolveScanRange({
        scanFrom: data?.scanFrom,
        scanTo: data?.scanTo,
        slipNoMin: data?.slipNoMin,
        slipNoMax: data?.slipNoMax,
      }, t),
    [data?.scanFrom, data?.scanTo, data?.slipNoMin, data?.slipNoMax, t]
  );
  // Excel 連携の在/不在で画面の文言をまとめて切り替える（判断は純関数に集約）
  const copy = useMemo(
    () => resolveChannelCopy(data?.vbaChannelRetired, t),
    [data?.vbaChannelRetired, t],
  );
  const errorTone: SyncHealthTone = (data?.vbaErrorCount ?? 0) > 0 ? 'red' : 'muted';
  const maxGapChips = isMobile ? 12 : 40;
  const gapOverflow = useMemo(
    () => resolveGapOverflow(data?.gapCount ?? 0, data?.gaps?.length ?? 0, maxGapChips, t),
    [data?.gapCount, data?.gaps?.length, maxGapChips, t]
  );

  // ========== 権限ガード ==========
  if (!canView) {
    return <AccessDenied />;
  }

  // ========== Render ==========

  return (
    <div className="system-page" data-system-page="SyncHealthPage">
      <PageHeader title={t('syncHealth.title')} subtitle={copy.headerNote} />
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1200px] space-y-5">
      {/* 裁定 120 ④ 等齐再画: 対象日と推移の両方が返るまで骨架。半分だけ先に画かない */}
      <LoadGate settled={!loading && !rangeLoading} testId="sync-health-skeleton" skeleton={
        <div className="space-y-5">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      }>
      {/* 緊急 Excel 書込みの件数は対象日ごとに決まる。場所は取ったまま（裁定 111）で、開いた直後に問題が無ければ空（裁定 120 ⑥）。
          表示後に日付を変えたり読み直したりしたときだけ「確認中…」→ 警告か「問題なし」（裁定 120 ⑦） */}
      {!dateReloaded && !loading && data && (data.emergencyExcelWriteCount ?? 0) === 0 ? (
        <ReservedSlot heightClass="h-20" testId="sync-health-emergency-slot" />
      ) : (
      <LoadNoticeSlot loading={loading} heightClass="h-20" testId="sync-health-emergency-slot">
        {/* 取れなかった日に「問題なし」と出さない。後端未配備は騒がず中立の一行、それ以外の失敗は再確認の口 */}
        {!loading && !data && unavailable && (
          <p data-no-jump="reserved" className="flex h-10 items-center rounded-lg bg-surface-alt px-3 text-sm text-content-secondary">
            {t('syncHealth.unavailable.title')}
          </p>
        )}
        {!loading && !data && !unavailable && <LoadCheckFailed onRetry={() => void loadDate()} />}
        {!loading && data && (data.emergencyExcelWriteCount ?? 0) > 0 && (
          <div role="alert" data-no-jump="reserved" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
            <p className="font-semibold accent-amber">
              {t('syncHealth.emergencyExcel.title', { count: data.emergencyExcelWriteCount ?? 0 })}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-content-secondary">
              {t('syncHealth.emergencyExcel.body', {
                date: data.webPrimarySince ?? '—',
                time: fmtDateTime(data.lastEmergencyExcelWriteAt),
              })}
            </p>
          </div>
        )}
      </LoadNoticeSlot>
      )}
      {/* ===== なぜこの画面があるか ===== */}
      <div className="bg-surface-alt border border-line rounded-xl px-4 py-3">
        <p className="system-note text-xs text-content-secondary leading-relaxed">
          {copy.intro ?? t('syncHealth.intro.active')}
        </p>
      </div>

      {/* ===== ステータスヘッダー ===== */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line p-4">
        <div className="flex flex-wrap items-center gap-3">
          {loading ? (
            <Skeleton className="h-12 w-32 rounded-xl" />
          ) : (
            <StatusPill status={data?.status ?? null} t={t} />
          )}
          <div className="min-w-0">
            <div className="text-sm font-bold text-content">
              {fmtDay(data?.businessDate ?? date, locale)}
              {isToday && <span className="system-caption ml-1.5 text-xs font-normal text-content-tertiary">{t('syncHealth.today')}</span>}
            </div>
            <div className="system-caption system-number text-2xs text-content-tertiary tabular-nums">
              {t('syncHealth.generatedAt', { value: fmtDateTime(data?.generatedAt) })}
            </div>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label htmlFor="sh-date" className="system-label text-xs text-content-secondary">
              {t('syncHealth.targetDate')}
            </label>
            <DateField id="sh-date" size="l" required value={date} max={today} onChange={(v) => { if (v) setDate(v); }} onErrorChange={setDateError} />
            <button
              onClick={handleRecalculate}
              disabled={recalculating || !!dateError}
              className="system-action px-4 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
            >
              {recalculating ? t('syncHealth.recalculating') : t('syncHealth.recalculate')}
            </button>
          </div>
        </div>
      </div>

      {/* ===== 後端未デプロイ時の中立表示 ===== */}
      {unavailable && !loading && (
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line py-12 text-center">
          <h3 className="text-base font-medium text-content-secondary mb-2">
            {t('syncHealth.unavailable.title')}
          </h3>
          <p className="text-sm text-content-tertiary max-w-md mx-auto">
            {t('syncHealth.unavailable.note')}
          </p>
          <button
            onClick={loadDate}
            className="system-action mt-4 px-4 py-2.5 rounded-xl text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[44px]"
          >
            {t('syncHealth.reload')}
          </button>
        </div>
      )}

      {/* ===== 証件の挂け漏れ（大王 2026-10-12）—— 次回また読ませる受付を当日見つける ===== */}
      <UnattachedScansPanel />

      {/* ===== 3つのシグナル ===== */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* ── 1. 伝票番号の欠番 ── */}
          <SignalCard title={t('syncHealth.gaps.title')} tone={gapCard.tone}>
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className={`system-number text-3xl font-extrabold tabular-nums ${TONE_TEXT[gapCard.tone]}`}>
                {/* 確認していない日に「0 件」と出すと、確認済みの0と見分けが付かない */}
                {gapCard.state === 'skipped' || gapCard.state === 'no-slips' ? '—' : data.gapCount}
              </span>
              {gapCard.state === 'skipped' ? (
                <Badge variant="orange" size="sm">
                  {t('syncHealth.gaps.unchecked')}
                </Badge>
              ) : gapCard.state === 'no-slips' ? (
                <Badge variant={data.zeroSlipBusinessDay ? 'orange' : 'gray'} size="sm">
                  {t('syncHealth.gaps.noSlips')}
                </Badge>
              ) : (
                <span className="system-caption text-xs text-content-tertiary">
                  {t('syncHealth.countUnit')}
                </span>
              )}
            </div>
            <div className="system-caption system-number text-2xs text-content-tertiary tabular-nums">{scanRange.text}</div>
            {scanRange.dayText && (
              <div className="system-caption system-number text-2xs text-content-tertiary tabular-nums opacity-80">
                {scanRange.dayText}
              </div>
            )}

            {data.gaps.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1">
                {data.gaps.slice(0, gapOverflow.shownCount).map((g) => {
                  const tone = gapKindTone(g.kind);
                  const rec = canRecoverGap(g.kind, t);
                  return (
                    <span
                      key={g.slipNo}
                      // 無効化されたボタンの title は表示されないブラウザがあるため、
                      // 「なぜ押せないか」はチップ側に持たせる
                      title={canRecover && !rec.allowed ? (rec.reason ?? undefined) : undefined}
                      className={`system-caption inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-2xs font-medium ${TONE_BG[tone]} ${TONE_TEXT[tone]} ${TONE_BORDER[tone]}`}
                    >
                      <span className="system-number font-mono font-bold tabular-nums">
                        {formatSlipNo(g.slipNo)}
                      </span>
                      <span className="opacity-80">{gapKindLabel(g.kind, t)}</span>
                      {canRecover && (
                        <button
                          type="button"
                          onClick={() => setRecoverTarget(g.slipNo)}
                          disabled={!rec.allowed}
                          title={
                            rec.allowed
                              ? t('syncHealth.recovery.openTitle', {
                                  slipNo: formatSlipNo(g.slipNo),
                                })
                              : undefined
                          }
                          aria-label={
                            rec.allowed
                              ? t('syncHealth.recovery.openAria', {
                                  slipNo: formatSlipNo(g.slipNo),
                                })
                              : t('syncHealth.recovery.disabledAria', {
                                  slipNo: formatSlipNo(g.slipNo),
                                })
                          }
                          className="system-action ml-0.5 px-1.5 py-0.5 min-h-[28px] rounded-md border border-current bg-surface-card/70 font-semibold hover:bg-surface-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {t('syncHealth.recovery.action')}
                        </button>
                      )}
                    </span>
                  );
                })}
                {gapOverflow.label && (
                  <span className="system-caption text-2xs text-content-tertiary self-center">
                    {gapOverflow.label}
                  </span>
                )}
              </div>
            )}

            <p
              className={`system-note text-2xs leading-relaxed mt-1 ${
                gapCard.state === 'clear' ? 'text-content-tertiary' : 'text-content-secondary'
              }`}
            >
              {gapCard.message}
            </p>
            {gapCard.hint && (
              <p className="system-note text-2xs accent-amber leading-relaxed">{gapCard.hint}</p>
            )}
            {canRecover && data.gaps.some((g) => !canRecoverGap(g.kind, t).allowed) && (
              <p className="system-note text-2xs text-content-tertiary leading-relaxed">
                {t('syncHealth.recovery.recycledSummary', {
                  kind: gapKindLabel('RECYCLED_OR_MISSING', t),
                })}
              </p>
            )}
          </SignalCard>

          {/* ── 2. 同期の新しさ ── */}
          {!copy.showVbaSignals ? (
            <SignalCard title={t('syncHealth.excel.title')} tone="muted">
              <div className="text-xl font-extrabold text-content-secondary">
                {t('syncHealth.excel.notUsed')}
              </div>
              <p className="system-note text-2xs text-content-secondary leading-relaxed">{copy.notice}</p>
            </SignalCard>
          ) : (
          <SignalCard title={t('syncHealth.freshness.title')} tone={staleness.tone}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className={`system-number text-3xl font-extrabold tabular-nums ${TONE_TEXT[staleness.tone]}`}>
                {staleness.text}
              </span>
              {staleness.reference && (
                <Badge variant="gray" size="sm">
                  {t('syncHealth.freshness.reference')}
                </Badge>
              )}
              {!staleness.reference && !data.inBusinessHours && (
                <Badge variant="gray" size="sm">
                  {t('syncHealth.freshness.outsideHours')}
                </Badge>
              )}
            </div>
            <div className="system-caption system-number text-2xs text-content-tertiary tabular-nums">
              {t('syncHealth.freshness.lastSync', { value: fmtDateTime(data.lastVbaSyncAt) })}
            </div>
            {data.syncLagMinutes != null && (
              <div className="system-caption system-number text-2xs text-content-tertiary tabular-nums">
                {t('syncHealth.freshness.judgedLag', { minutes: data.syncLagMinutes })}
              </div>
            )}
            {/* 補助信号。色調は変えない — 状態判定は後端が済ませている */}
            {heartbeat && (
              <div className="mt-1 pt-1.5 border-t border-line/60">
                <div className="system-caption system-number text-2xs text-content-secondary tabular-nums">
                  {heartbeat.text}
                  <span className="ml-1.5 text-content-tertiary">
                    {fmtDateTime(data.lastVbaHeartbeatAt)}
                  </span>
                </div>
                <p className="system-note text-2xs text-content-tertiary leading-relaxed">{heartbeat.note}</p>
              </div>
            )}
            <p className="system-note text-2xs text-content-secondary leading-relaxed mt-1">
              {staleness.reference
                ? t('syncHealth.freshness.pastNote')
                : data.inBusinessHours
                  ? t('syncHealth.freshness.businessHoursNote', {
                      minutes: staleThresholds.alert,
                    })
                  : t('syncHealth.freshness.outsideHoursNote')}
            </p>
          </SignalCard>
          )}

          {/* ── 3. 件数 ── */}
          <SignalCard
            title={
              isToday
                ? t('syncHealth.volume.todayTitle')
                : t('syncHealth.volume.dayTitle', { date: fmtDay(date, locale) })
            }
            tone={errorTone}
          >
            {copy.showVbaSignals ? (
              <>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="system-number text-2xl font-extrabold tabular-nums text-content">
                      {data.vbaSyncedCount}
                    </div>
                    <div className="system-caption text-2xs text-content-secondary mt-0.5">
                      {t('syncHealth.volume.excel')}
                    </div>
                  </div>
                  <div>
                    <div className="system-number text-2xl font-extrabold tabular-nums text-content">
                      {data.webCreatedCount}
                    </div>
                    <div className="system-caption text-2xs text-content-secondary mt-0.5">
                      {t('syncHealth.volume.web')}
                    </div>
                  </div>
                  <div>
                    <div className={`system-number text-2xl font-extrabold tabular-nums ${TONE_TEXT[errorTone]}`}>
                      {data.vbaErrorCount}
                    </div>
                    <div className="system-caption text-2xs text-content-secondary mt-0.5">
                      {t('syncHealth.volume.errors')}
                    </div>
                  </div>
                </div>
                <p className="system-note text-2xs text-content-secondary leading-relaxed mt-1">
                  {data.vbaErrorCount > 0
                    ? t('syncHealth.volume.errorNote')
                    : t('syncHealth.volume.noErrors')}
                </p>
              </>
            ) : (
              <>
                <div className="text-center">
                  <div className="system-number text-3xl font-extrabold tabular-nums text-content">
                    {data.vbaSyncedCount + data.webCreatedCount}
                  </div>
                  <div className="system-caption text-2xs text-content-secondary mt-0.5">
                    {t('syncHealth.volume.slips')}
                  </div>
                </div>
                <p className="system-note text-2xs text-content-secondary leading-relaxed mt-1">
                  {t('syncHealth.volume.webOnlyNote')}
                </p>
              </>
            )}
          </SignalCard>
        </div>
      ) : null}

      {/* ===== 後端からの注記 ===== */}
      {!loading && data && data.notes.length > 0 && (
        <ul className="list-disc pl-5 space-y-1">
          {data.notes.map((note, i) => (
            <li key={i} className="text-2xs text-content-tertiary leading-relaxed">
              {note}
            </li>
          ))}
        </ul>
      )}

      {/* ===== 推移 ===== */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex flex-wrap items-center gap-2">
          <h3 className="system-section-title text-sm font-bold text-content">
            {t('syncHealth.trend.title')}
          </h3>
          <span className="system-caption system-number text-xs text-content-tertiary tabular-nums">
            {t('syncHealth.trend.days', { count: rangeRows.length })}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2 max-md:w-full">
            <DateField kind="range" size="l" from={rangeInput.from} to={rangeInput.to} max={today}
              ariaLabelFrom={t('syncHealth.trend.from')} ariaLabelTo={t('syncHealth.trend.to')}
              onChange={r => applyRange(r.from, r.to)} />
            <button
              onClick={() => {
                const d = defaultRange(new Date());
                setRangeInput(d);
                commitRange(d);
                setRangeHint(null);
              }}
              className="system-action px-3 py-2 rounded-lg text-xs font-medium text-content-secondary bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[44px]"
            >
              {t('syncHealth.trend.recent14')}
            </button>
          </div>
        </div>

        {rangeHint && (
          <div className="px-4 py-2 bg-surface-alt border-b border-line">
            <p className="system-note text-2xs accent-amber">{rangeHint}</p>
          </div>
        )}

        {rangeLoading ? (
          <div className="p-4 space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-9 rounded-lg" />
            ))}
          </div>
        ) : rangeRows.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-content-secondary">{t('syncHealth.trend.empty')}</p>
          </div>
        ) : (
          <>
            {/* ── バーストリップ（一目で悪い日を探す） ── */}
            <div className="px-4 py-3 border-b border-line flex flex-wrap gap-1">
              {rangeRows.map((r) => {
                const tone = statusTone(r.status);
                const selected = r.businessDate === date;
                const gapText = r.scanSkipped
                  ? t('syncHealth.trend.gapUnchecked')
                  : t('syncHealth.trend.gapCount', { count: r.gapCount });
                return (
                  <button
                    key={r.businessDate}
                    onClick={() => setDate(r.businessDate)}
                    title={`${fmtDay(r.businessDate, locale)} ${statusLabel(r.status, t)} / ${gapText}`}
                    aria-label={`${r.businessDate} ${statusLabel(r.status, t)} ${gapText}`}
                    className={`system-action system-number w-8 h-8 rounded-md border text-2xs font-bold tabular-nums transition-all ${TONE_BG[tone]} ${TONE_TEXT[tone]} ${TONE_BORDER[tone]} ${
                      selected ? 'ring-2 ring-blue-500 ring-offset-1 ring-offset-transparent' : ''
                    }`}
                  >
                    {Number(r.businessDate.slice(8, 10))}
                  </button>
                );
              })}
            </div>

            {/* ── 日別の内訳 ── */}
            <ul className="divide-y t-divide">
              {rangeRows.map((r) => {
                const tone = statusTone(r.status);
                const selected = r.businessDate === date;
                return (
                  <li key={r.businessDate}>
                    <button
                      onClick={() => setDate(r.businessDate)}
                      className={`system-action w-full text-left px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 hover:bg-surface-hover transition-colors min-h-[44px] ${
                        selected ? 'bg-surface-alt' : ''
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full shrink-0 ${TONE_DOT[tone]}`} aria-hidden="true" />
                      <span className="system-number text-sm font-medium text-content w-20 tabular-nums">
                        {fmtDay(r.businessDate, locale)}
                      </span>
                      <Badge variant={TONE_BADGE[tone]} size="sm">
                        {statusLabel(r.status, t)}
                      </Badge>
                      {r.scanSkipped ? (
                        // 走査していない日に「欠番 0件」と書くと検査済みに見える
                        <span className="system-caption text-xs accent-amber font-semibold">
                          {t('syncHealth.trend.gapUnchecked')}
                        </span>
                      ) : (
                        <span
                          className={`system-caption system-number text-xs tabular-nums ${r.gapCount > 0 ? 'accent-red font-semibold' : 'text-content-tertiary'}`}
                        >
                          {t('syncHealth.trend.gapCount', { count: r.gapCount })}
                        </span>
                      )}
                      {r.fromSnapshot && (
                        <Badge
                          variant="gray"
                          size="sm"
                          title={t('syncHealth.trend.snapshotTitle', {
                            value: fmtDateTime(r.snapshotAt),
                          })}
                        >
                          {t('syncHealth.trend.snapshot')}
                          {r.snapshotAt ? ` ${fmtSnapshotAt(r.snapshotAt)}` : ''}
                        </Badge>
                      )}
                      <span className="system-caption system-number ml-auto text-2xs text-content-secondary tabular-nums">
                        {t('syncHealth.trend.rowCounts', {
                          excel: r.vbaSyncedCount,
                          web: r.webCreatedCount,
                        })}{' '}
                        <span className={r.vbaErrorCount > 0 ? 'accent-red font-semibold' : ''}>
                          {t('syncHealth.trend.errors', { count: r.vbaErrorCount })}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      </LoadGate>

      {/* ===== 補完入力（欠番の復旧・ADMIN 限定） ===== */}
      {canRecover && recoverTarget != null && (
        <SlipRecoveryModal
          slipNo={recoverTarget}
          businessDate={data?.businessDate ?? date}
          today={today}
          onClose={() => setRecoverTarget(null)}
          onRecovered={handleRecovered}
        />
      )}
      </div>
    </div>
  );
}
