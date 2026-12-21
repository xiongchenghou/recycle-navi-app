import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { productApi } from '../api/products';
import {
  retentionApi, type RetentionAbsentCustomer, type RetentionMonthStats, type RetentionOverview, type ReviewDecision,
} from '../api/retention';
import { Button, Skeleton } from '../components/ui';
import Segmented from '../components/ui/Segmented';
import DateField from '../components/ui/DateField';
import LoadFailedPanel from '../components/ui/LoadFailedPanel';
import PageHeader from '../components/PageHeader';
import PageShortcutDialog from '../components/PageShortcutDialog';
import FollowDrawer, { FOLLOW_DRAWER_LAYER } from '../components/customerFollow/FollowDrawer';
import RetentionWatchCard from '../components/customerFollow/RetentionWatchCard';
import ContactSection from '../components/customerFollow/ContactSection';
import { useI18n } from '../i18n/useI18n';
import { useIsMobile } from '../hooks/useIsMobile';
import { useBackClosesLayer } from '../hooks/useBackClosesLayer';
import { usePageShortcuts } from '../hooks/usePageShortcuts';
import { useAuthStore } from '../stores/useAuthStore';
import { formatYen } from '../utils/money';
import { CUSTOMER_FOLLOW_SHORTCUTS } from '../utils/customerFollowShortcuts';
import {
  awayCounts, awayRows, candidateRows, cheaperText, competitorName, focusProductOptions, hhmm, largestGapToday, largestMaxGap,
  pendingCandidateCount, ratioText, returnRate, shortDate, shortDateTime, telHref, usualDays,
  resultLabelKey, type AwayRow, type AwayScope, type ReviewAnswer,
} from '../utils/customerFollow';

type Tab = 'candidates' | 'away';
interface OpenCustomer { id: number; name: string; phone?: string | null; absent?: RetentionAbsentCustomer }

const ANSWER_KEY = {
  YES: 'customerFollow.answer.yes',
  NO: 'customerFollow.answer.no',
  LATER: 'customerFollow.answer.later',
} as const;

/**
 * お客様フォロー（裁定 306〔仮番〕第①便・D 稿 3xwu2Rnk・大王 11-21 点頭）。
 * 来る間隔が延びた常連と、その間の新栄との価格差を並べ、電話・記録・札付けをする画面。
 * 🔴 単価は動かさない（提示だけ）。候補は毎朝システムが選ぶが、札は人が「はい」と答えた時だけ付く。
 */
export default function CustomerFollowPage() {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const myName = useAuthStore(s => s.operatorName);

  const [overview, setOverview] = useState<RetentionOverview | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ok' | 'failed'>('loading');
  /** 開いた時点で固めた候補（答えても行は消えない・次に開いた時に消える） */
  const [candidates, setCandidates] = useState<RetentionAbsentCustomer[]>([]);
  const [answers, setAnswers] = useState<Map<number, ReviewAnswer>>(new Map());
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ id: number; text: string } | null>(null);

  const [month, setMonth] = useState<string>('');
  const [stats, setStats] = useState<RetentionMonthStats | null>(null);
  const [statsState, setStatsState] = useState<'loading' | 'ok' | 'failed'>('loading');

  const [products, setProducts] = useState<Array<{ id: number; name: string }>>([]);
  const [tab, setTab] = useState<Tab>('candidates');
  const [scope, setScope] = useState<AwayScope>('watched');
  const [open, setOpen] = useState<OpenCustomer | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const contactNoteRef = useRef<HTMLInputElement | null>(null);

  const loadOverview = useCallback(async (freeze: boolean) => {
    if (freeze) setLoadState('loading');
    try {
      const r = await retentionApi.overview();
      setOverview(r.data);
      if (freeze) {
        setCandidates(candidateRows(r.data));
        setAnswers(new Map());
        setRowError(null);
      }
      setLoadState('ok');
      setMonth(m => m || r.data.today.slice(0, 7));
    } catch {
      if (freeze) setLoadState('failed');
    }
  }, []);

  const loadStats = useCallback(async (m: string) => {
    setStatsState('loading');
    try {
      const r = await retentionApi.stats(m || undefined);
      setStats(r.data);
      setStatsState('ok');
    } catch {
      setStatsState('failed');
    }
  }, []);

  useEffect(() => { void loadOverview(true); }, [loadOverview]);
  useEffect(() => { if (month) void loadStats(month); }, [month, loadStats]);
  useEffect(() => {
    productApi.getAll().then(r => setProducts((r.data ?? []).map(p => ({ id: p.id, name: p.name })))).catch(() => setProducts([]));
  }, []);

  const reloadAll = () => { void loadOverview(true); if (month) void loadStats(month); };
  /** 札・記録・答えの後: 一覧と数を裏で読み直す（候補の行は固めたまま） */
  const refreshQuietly = () => { void loadOverview(false); if (month) void loadStats(month); };

  const answer = async (row: RetentionAbsentCustomer, decision: ReviewDecision) => {
    setBusyId(row.customerId);
    setRowError(null);
    try {
      const r = await retentionApi.review(row.customerId, decision);
      setAnswers(prev => new Map(prev).set(row.customerId, {
        decision, reviewId: r.data.id, at: hhmm(new Date()), by: r.data.decidedBy ?? myName,
      }));
      refreshQuietly();
    } catch (e) {
      setRowError({ id: row.customerId, text: getApiErrorMessage(e, t('customerFollow.saveFailed')) });
    } finally {
      setBusyId(null);
    }
  };
  const undo = async (row: RetentionAbsentCustomer) => {
    const a = answers.get(row.customerId);
    if (!a) return;
    setBusyId(row.customerId);
    try {
      await retentionApi.undoReview(row.customerId, a.reviewId);
      setAnswers(prev => { const next = new Map(prev); next.delete(row.customerId); return next; });
      refreshQuietly();
    } catch (e) {
      // 409（後から別の答え・札が直された）は後端の文をそのまま出す
      toast.error(getApiErrorMessage(e, t('customerFollow.saveFailed')));
    } finally {
      setBusyId(null);
    }
  };

  const copyPhone = (phone: string | null | undefined) => {
    if (!phone) { toast.info(t('customerFollow.phone.none')); return; }
    // clipboard が無い（http の別端末など）ときも黙らない：番号は画面に大きく出ているので読み上げで足りる
    if (!navigator.clipboard) { toast.error(t('customerFollow.phone.copyFailed')); return; }
    navigator.clipboard.writeText(phone).then(
      () => toast.success(t('customerFollow.phone.copied')),
      () => toast.error(t('customerFollow.phone.copyFailed')),
    );
  };

  const shortcuts = usePageShortcuts(CUSTOMER_FOLLOW_SHORTCUTS, {
    tabCandidates: () => setTab('candidates'),
    tabAway: () => setTab('away'),
    scopeWatched: () => { setTab('away'); setScope('watched'); },
    scopeAll: () => { setTab('away'); setScope('all'); },
    reload: reloadAll,
    copyPhone: () => { if (!open) { toast.info(t('customerFollow.shortcut.pickPerson')); return; } copyPhone(open.phone); },
    focusContact: () => { if (!open) { toast.info(t('customerFollow.shortcut.pickPerson')); return; } contactNoteRef.current?.focus(); },
  });

  const pending = pendingCandidateCount(candidates, answers);
  const counts = awayCounts(overview);
  const rows = useMemo(() => awayRows(overview, scope), [overview, scope]);
  const focusOptions = useMemo(() => focusProductOptions(products, overview), [products, overview]);
  const shop = competitorName(overview?.competitorCode);
  const today = overview?.today ?? '';
  const closeDrawer = useCallback(() => setOpen(null), []);
  useBackClosesLayer({ isOpen: open !== null, onClose: closeDrawer, token: FOLLOW_DRAWER_LAYER });

  const headerActions = (
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="sm" onClick={() => setShowShortcuts(true)} className="max-md:hidden" data-testid="follow-shortcuts-open">
        {t('customerFollow.shortcuts.open')}
      </Button>
      <Button variant="secondary" size="sm" onClick={reloadAll} data-testid="follow-reload">{t('customerFollow.reload')}</Button>
    </div>
  );

  return (
    <div className="system-page" data-system-page="CustomerFollowPage">
      <PageHeader title={t('customerFollow.title')} subtitle={t('customerFollow.subtitle')} actions={headerActions} />
      <div className="max-w-[1600px] space-y-4 px-4 pb-4 md:px-6 md:pb-6">
        <StatsRow stats={stats} statsState={statsState} month={month} onMonth={setMonth} onRetry={() => void loadStats(month)}
          pending={loadState === 'ok' ? pending : null} overview={overview} shop={shop} />

        <Segmented<Tab>
          value={tab}
          ariaLabel={t('customerFollow.tab.aria')}
          testId="follow-tab"
          touch
          options={[
            { value: 'candidates', label: t('customerFollow.tab.candidates', { n: loadState === 'ok' ? pending : '…' }) },
            { value: 'away', label: t('customerFollow.tab.away', { n: loadState === 'ok' ? counts.all : '…' }) },
          ]}
          onChange={setTab}
        />

        {loadState === 'loading' && (
          <div className="space-y-2" aria-busy="true">{[1, 2, 3].map(i => <Skeleton key={i} className="h-[88px] rounded-xl" />)}</div>
        )}
        {loadState === 'failed' && (
          <LoadFailedPanel onRetry={reloadAll} message={t('customerFollow.loadFailed')} testId="follow-load-failed" />
        )}

        {loadState === 'ok' && tab === 'candidates' && (
          <section className="space-y-2" data-testid="follow-candidates">
            {candidates.length === 0 && (
              <div className="rounded-xl border border-line bg-surface-card p-6 text-center text-sm text-content-secondary">{t('customerFollow.candidates.empty')}</div>
            )}
            {candidates.map(row => (
              <CandidateRow key={row.customerId} row={row} shop={shop} since={overview?.since ?? ''}
                answer={answers.get(row.customerId) ?? null} busy={busyId === row.customerId}
                error={rowError?.id === row.customerId ? rowError.text : null}
                onAnswer={d => void answer(row, d)} onUndo={() => void undo(row)}
                onOpen={() => setOpen({ id: row.customerId, name: row.name, phone: row.phone, absent: row })} />
            ))}
            <p className="pt-1 text-xs text-content-tertiary">{t('customerFollow.candidates.footer')}</p>
          </section>
        )}

        {loadState === 'ok' && tab === 'away' && (
          <section className="space-y-3" data-testid="follow-away">
            <Segmented<AwayScope>
              value={scope}
              ariaLabel={t('customerFollow.scope.aria')}
              testId="follow-scope"
              touch
              options={[
                { value: 'watched', label: t('customerFollow.scope.watched', { n: counts.watched }) },
                { value: 'all', label: t('customerFollow.scope.all', { n: counts.all }) },
              ]}
              onChange={setScope}
            />
            {rows.length === 0 ? (
              <div className="rounded-xl border border-line bg-surface-card p-6 text-center text-sm text-content-secondary">{t('customerFollow.away.empty')}</div>
            ) : isMobile ? (
              <AwayCards rows={rows} onOpen={setOpen} />
            ) : (
              <AwayTable rows={rows} onOpen={setOpen} />
            )}
          </section>
        )}
      </div>

      {open && (
        <FollowDrawer title={open.name} mobile={isMobile} onClose={closeDrawer}>
          <div className="space-y-4 p-3 md:p-4">
            <PhoneBlock phone={open.phone} onCopy={() => copyPhone(open.phone)} />
            {open.absent && <GapsSinceLast row={open.absent} shop={shop} />}
            {today && overview && (
              <RetentionWatchCard key={open.id} customerId={open.id} competitorCode={overview.competitorCode} today={today}
                focusOptions={focusOptions} onChanged={refreshQuietly} />
            )}
            <ContactSection key={`c-${open.id}`} customerId={open.id} noteRef={contactNoteRef} onChanged={refreshQuietly} />
          </div>
        </FollowDrawer>
      )}

      {showShortcuts && (
        <PageShortcutDialog spec={CUSTOMER_FOLLOW_SHORTCUTS} bindings={shortcuts.bindings}
          onChange={shortcuts.save} onClose={() => setShowShortcuts(false)} />
      )}
    </div>
  );
}

function StatsRow({ stats, statsState, month, onMonth, onRetry, pending, overview, shop }: {
  stats: RetentionMonthStats | null;
  statsState: 'loading' | 'ok' | 'failed';
  month: string;
  onMonth: (m: string) => void;
  onRetry: () => void;
  pending: number | null;
  overview: RetentionOverview | null;
  shop: string;
}) {
  const { t } = useI18n();
  const failed = statsState === 'failed';
  const ready = statsState === 'ok' && stats != null;
  const rate = returnRate(stats);
  const top = largestGapToday(overview?.gaps);
  /** 読めなかった・読んでいる最中は 0 を出さない（D 稿: 「読み込めませんでした」） */
  const val = (v: number | null | undefined) => (failed ? t('customerFollow.stats.failed') : ready && v != null ? String(v) : '…');
  return (
    <section className="space-y-2" data-testid="follow-stats">
      <div className="flex items-center gap-2">
        <span className="text-sm font-bold text-content">{t('customerFollow.stats.title')}</span>
        <DateField kind="month" required value={month} onChange={m => { if (m) onMonth(m); }} testId="follow-month" />
        {/* 再読み込みの席は常に取ってある（出たり消えたりで横を押さない・111） */}
        <span className={failed ? '' : 'invisible'} aria-hidden={!failed}>
          <Button size="sm" variant="secondary" onClick={onRetry} data-testid="follow-stats-retry" tabIndex={failed ? 0 : -1}>
            {t('customerFollow.stats.retry')}
          </Button>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <StatCard testId="follow-stat-entered" label={t('customerFollow.stats.entered')} value={val(stats?.entered)}
          sub={ready ? t('customerFollow.stats.enteredWatched', { n: stats!.enteredWatched }) : ''} />
        <StatCard testId="follow-stat-returned" label={t('customerFollow.stats.returned')} value={val(stats?.returned)}
          sub={ready ? (rate == null ? t('customerFollow.stats.rateNone') : t('customerFollow.stats.rate', { n: rate })) : ''} />
        <StatCard testId="follow-stat-contacts" label={t('customerFollow.stats.contacts')} value={val(stats?.contactedCustomers)}
          sub={ready ? t('customerFollow.stats.contactTimes', { n: stats!.contacts }) : ''} />
        <StatCard testId="follow-stat-pending" label={t('customerFollow.stats.pending')} value={pending == null ? '…' : String(pending)}
          sub={t('customerFollow.stats.pendingSub')} />
        <StatCard testId="follow-stat-gap" label={t('customerFollow.stats.gap', { shop })}
          value={overview == null ? '…' : top ? `${top.productName} ${cheaperText(top.gap) ?? ''}` : t('customerFollow.gap.notCheaper')}
          sub={overview == null ? '' : overview.officialFetchedToday ? t('customerFollow.stats.fetched') : t('customerFollow.stats.notFetched')} />
      </div>
    </section>
  );
}

function StatCard({ label, value, sub, testId }: { label: string; value: string; sub: string; testId: string }) {
  return (
    <div className="h-[84px] rounded-xl border border-line bg-surface-card px-3 py-2" data-testid={testId}>
      <div className="truncate text-xs text-content-secondary">{label}</div>
      <div className="truncate text-xl font-bold tabular-nums text-content">{value}</div>
      <div className="truncate text-xs text-content-tertiary">{sub}</div>
    </div>
  );
}

function CandidateRow({ row, shop, since, answer, busy, error, onAnswer, onUndo, onOpen }: {
  row: RetentionAbsentCustomer;
  shop: string;
  since: string;
  answer: ReviewAnswer | null;
  busy: boolean;
  error: string | null;
  onAnswer: (d: ReviewDecision) => void;
  onUndo: () => void;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const usual = usualDays(row.medianGapDays);
  const best = largestMaxGap(row.gapsSinceLast);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-card px-3 py-2 md:h-[88px] md:flex-row md:items-center"
      data-testid={`follow-candidate-${row.customerId}`}>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={onOpen} className="truncate text-left text-base font-bold text-content hover:underline max-md:min-h-touch"
            data-testid={`follow-candidate-open-${row.customerId}`}>{row.name}</button>
          {(row.topProducts ?? []).slice(0, 3).map(p => (
            <span key={p} className="shrink-0 rounded-full bg-surface-alt px-2 py-0.5 text-xs text-content-secondary">{p}</span>
          ))}
        </div>
        <div className="truncate text-xs text-content-secondary">
          {usual != null
            ? t('customerFollow.reason.interval', { usual, days: row.daysAbsent, last: shortDate(row.lastVisit) })
            : t('customerFollow.reason.intervalNoUsual', { days: row.daysAbsent, last: shortDate(row.lastVisit) })}
        </div>
        <div className="truncate text-xs text-content-secondary">
          {best
            ? t('customerFollow.reason.gap', { product: best.productName, shop, gap: formatYen(best.maxGap) })  /* 文が「安かった」と言うので符号は付けない */
            : t('customerFollow.reason.noGap', { shop })}
          {' · '}
          {t('customerFollow.reason.history', { since: shortDate(since), visits: row.visits, amount: formatYen(row.totalAmount ?? 0) })}
        </div>
      </div>
      {/* 釦の席は答えた後もそのまま（中身だけ文に替わる・行は動かない・111） */}
      <div className="flex shrink-0 flex-col items-stretch gap-0.5 md:w-[380px] md:items-end">
        {answer ? (
          <div className="flex min-h-[36px] items-center justify-end gap-2 text-sm text-content" data-testid={`follow-answered-${row.customerId}`}>
            <span className="truncate">{t(ANSWER_KEY[answer.decision], { at: answer.at, by: answer.by ?? '' })}</span>
            <button type="button" onClick={onUndo} disabled={busy} data-testid={`follow-undo-${row.customerId}`}
              className="shrink-0 rounded px-2 py-1 text-sm font-medium text-blue-600 hover:bg-surface-hover disabled:opacity-50 dark:text-blue-300 max-md:min-h-touch">
              {t('customerFollow.answer.undo')}
            </button>
          </div>
        ) : (
          <div className="flex min-h-[36px] items-center justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAnswer('LATER')} data-testid={`follow-later-${row.customerId}`}>
              {t('customerFollow.candidates.later')}
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAnswer('NO')} data-testid={`follow-no-${row.customerId}`}>
              {t('customerFollow.candidates.no')}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => onAnswer('YES')} data-testid={`follow-yes-${row.customerId}`}>
              {t('customerFollow.candidates.yes')}
            </Button>
          </div>
        )}
        <p className="h-4 truncate text-right text-xs text-red-600" role={error ? 'alert' : undefined}>{error ?? ''}</p>
      </div>
    </div>
  );
}

function lastContactText(t: ReturnType<typeof useI18n>['t'], at?: string | null, result?: string | null): string {
  if (!at) return '—';
  const k = result ? resultLabelKey(result) : null;
  return `${shortDate(at.slice(0, 10))} ${k ? t(k) : (result ?? '')}`.trim();
}

function AwayTable({ rows, onOpen }: { rows: AwayRow[]; onOpen: (c: OpenCustomer) => void }) {
  const { t } = useI18n();
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface-card">
      <table className="w-full whitespace-nowrap text-sm" data-testid="follow-away-table">
        <thead className="bg-surface-alt text-xs text-content-secondary">
          <tr>
            {(['rank', 'name', 'phone', 'usual', 'absent', 'ratio', 'amount', 'products', 'last', 'contact'] as const).map(c => (
              <th key={c} className={`px-3 py-2 font-normal ${['usual', 'absent', 'ratio', 'amount'].includes(c) ? 'text-right' : 'text-left'}`}>
                {t(`customerFollow.away.col.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const returned = r.kind === 'returned';
            const usual = usualDays(r.row.medianGapDays);
            const open = () => onOpen({ id: r.row.customerId, name: r.row.name, phone: r.row.phone, absent: r.kind === 'absent' ? r.row : undefined });
            return (
              <tr key={`${r.kind}-${r.row.customerId}`} onClick={open} data-testid={`follow-away-row-${r.row.customerId}`}
                className={`cursor-pointer border-t border-line hover:bg-surface-hover ${returned ? 'text-content-tertiary' : 'text-content'}`}>
                <td className="px-3 py-2 tabular-nums">{i + 1}</td>
                <td className="px-3 py-2 font-medium">
                  {r.row.name}
                  {r.row.watched && <span className="ml-1 rounded bg-blue-600 px-1 text-[10px] text-white">{t('customerFollow.away.watchedTag')}</span>}
                </td>
                <td className="px-3 py-2 tabular-nums">{r.row.phone ?? '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{usual == null ? '—' : t('customerFollow.away.days', { n: usual })}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.kind === 'absent' ? t('customerFollow.away.days', { n: r.row.daysAbsent }) : t('customerFollow.away.returnedOn', { date: shortDate(r.row.returnedOn) })}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.kind === 'absent' ? ratioText(r.row.absenceRatio) : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatYen(r.row.totalAmount ?? 0)}</td>
                <td className="max-w-[180px] truncate px-3 py-2">{(r.row.topProducts ?? []).slice(0, 3).join('・') || '—'}</td>
                <td className="px-3 py-2 tabular-nums">{r.kind === 'absent' ? shortDate(r.row.lastVisit) : shortDate(r.row.returnedOn)}</td>
                <td className="px-3 py-2">{lastContactText(t, r.row.lastContactAt, r.row.lastContactResult)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AwayCards({ rows, onOpen }: { rows: AwayRow[]; onOpen: (c: OpenCustomer) => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2" data-testid="follow-away-cards">
      {rows.map(r => {
        const returned = r.kind === 'returned';
        const href = telHref(r.row.phone);
        const usual = usualDays(r.row.medianGapDays);
        return (
          <div key={`${r.kind}-${r.row.customerId}`} className={`rounded-xl border border-line bg-surface-card p-3 ${returned ? 'opacity-60' : ''}`}
            data-testid={`follow-away-card-${r.row.customerId}`}>
            <button type="button" className="block w-full text-left min-h-touch"
              onClick={() => onOpen({ id: r.row.customerId, name: r.row.name, phone: r.row.phone, absent: r.kind === 'absent' ? r.row : undefined })}>
              <div className="text-base font-bold text-content">{r.row.name}</div>
              <div className="text-xs text-content-secondary">
                {r.kind === 'absent'
                  ? (usual != null
                    ? t('customerFollow.reason.interval', { usual, days: r.row.daysAbsent, last: shortDate(r.row.lastVisit) })
                    : t('customerFollow.reason.intervalNoUsual', { days: r.row.daysAbsent, last: shortDate(r.row.lastVisit) }))
                  : t('customerFollow.away.returnedOn', { date: shortDate(r.row.returnedOn) })}
              </div>
              <div className="text-xs text-content-tertiary">{t('customerFollow.away.col.contact')}{t('common.colon')}{lastContactText(t, r.row.lastContactAt, r.row.lastContactResult)}</div>
            </button>
            {href && (
              <a href={href} className="mt-2 flex min-h-[56px] items-center justify-center rounded-xl bg-blue-600 text-lg font-bold text-white"
                data-testid={`follow-away-tel-${r.row.customerId}`}>
                📞 {r.row.phone}
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PhoneBlock({ phone, onCopy }: { phone?: string | null; onCopy: () => void }) {
  const { t } = useI18n();
  const href = telHref(phone);
  return (
    <section className="flex items-center gap-3" data-testid="follow-phone">
      {href ? (
        <a href={href} className="min-w-0 flex-1 truncate text-2xl font-bold tabular-nums text-content">{phone}</a>
      ) : (
        <span className="min-w-0 flex-1 text-sm text-content-tertiary">{t('customerFollow.phone.none')}</span>
      )}
      <Button size="sm" variant="secondary" disabled={!href} onClick={onCopy} data-testid="follow-phone-copy">{t('customerFollow.phone.copy')}</Button>
    </section>
  );
}

function GapsSinceLast({ row, shop }: { row: RetentionAbsentCustomer; shop: string }) {
  const { t } = useI18n();
  const gaps = row.gapsSinceLast ?? [];
  return (
    <section data-testid="follow-gaps-since">
      <div className="mb-1 text-sm font-bold text-content">{t('customerFollow.gapsSince.title', { shop })}</div>
      {gaps.length === 0 ? (
        <div className="text-xs text-content-tertiary">{t('customerFollow.gapsSince.none')}</div>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {gaps.map(g => {
            const gt = cheaperText(g.maxGap);
            return (
              <li key={g.productName} className="rounded-full bg-surface-alt px-2.5 py-1 text-xs text-content">
                {g.productName} {gt ? t('customerFollow.gapsSince.max', { gap: gt }) : t('customerFollow.gap.notCheaper')}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-1 text-xs text-content-tertiary">{t('customerFollow.gapsSince.lastContact')}{t('common.colon')}{shortDateTime(row.lastContactAt)}</div>
    </section>
  );
}
